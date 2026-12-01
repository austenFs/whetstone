// Fetch helpers. The page URL carries the token once (?t=); the server answers
// with a strict HttpOnly cookie, and we also keep the token in memory for headers.

const params = new URLSearchParams(location.search);
const token = params.get('t') ?? sessionStorage.getItem('whetstone-t') ?? '';
if (params.get('t')) {
  try {
    sessionStorage.setItem('whetstone-t', token);
  } catch {
    // storage unavailable: the cookie still authenticates
  }
  params.delete('t');
  const q = params.toString();
  history.replaceState(null, '', `${location.pathname}${q ? `?${q}` : ''}`); // keep the token off screen
}

export const pinnedSession = params.get('s');

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', ...(token ? { 'x-whetstone-token': token } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(res.status, data.error ?? res.statusText);
  return data as T;
}

export function eventsUrl(session: string | null): string {
  const q = new URLSearchParams();
  if (session) q.set('s', session);
  if (token) q.set('t', token);
  return `/events?${q.toString()}`;
}
