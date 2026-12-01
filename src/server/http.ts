// Minimal HTTP layer: 127.0.0.1 only, per-install token, Host check, no CORS,
// static files, JSON bodies and SSE.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

export const MAX_BODY = 256 * 1024;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
};

const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'cross-origin-resource-policy': 'same-origin',
  'cache-control': 'no-store',
  'content-security-policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

export function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function cookieToken(req: IncomingMessage): string | null {
  const m = /(?:^|;\s*)whetstone=([a-f0-9]+)/.exec(req.headers.cookie ?? '');
  return m ? (m[1] as string) : null;
}

/** Host must be exactly 127.0.0.1:<port> or localhost:<port> (blocks DNS rebinding). */
export function hostAllowed(req: IncomingMessage, port: number): boolean {
  const host = (req.headers.host ?? '').toLowerCase();
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
}

/** Cross-site requests are refused: an Origin header, when present, must be our own. */
export function originAllowed(req: IncomingMessage, port: number): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  return origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`;
}

export function tokenFrom(req: IncomingMessage, url: URL): string | null {
  const h = req.headers['x-whetstone-token'];
  if (typeof h === 'string' && h) return h;
  return url.searchParams.get('t') ?? cookieToken(req);
}

export function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const data = typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'content-type': typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    ...headers,
  });
  res.end(data);
}

export function readBody<T>(req: IncomingMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('body too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        const txt = Buffer.concat(chunks).toString('utf8');
        resolve((txt ? JSON.parse(txt) : {}) as T);
      } catch {
        reject(new Error('invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

/** Serve a file from one of the allowed roots; refuses path traversal. */
export function serveStatic(
  res: ServerResponse,
  roots: string[],
  rel: string,
  extraHeaders: Record<string, string> = {},
): boolean {
  const clean = path.posix.normalize(`/${rel}`).slice(1);
  if (clean.includes('..')) return false;
  for (const root of roots) {
    const file = path.join(root, clean);
    if (!file.startsWith(path.resolve(root))) continue;
    try {
      const st = fs.statSync(file);
      if (!st.isFile()) continue;
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'content-type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
        ...extraHeaders,
      });
      fs.createReadStream(file).pipe(res);
      return true;
    } catch {
      // try next root
    }
  }
  return false;
}

export class SseHub<K extends string = string> {
  private clients = new Set<{ res: ServerResponse; key: K | null }>();

  add(res: ServerResponse, key: K | null, onClose: () => void): void {
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'content-type': 'text/event-stream; charset=utf-8',
      connection: 'keep-alive',
    });
    res.write('retry: 2000\n\n');
    const c = { res, key };
    this.clients.add(c);
    res.on('close', () => {
      this.clients.delete(c);
      onClose();
    });
  }

  setKey(res: ServerResponse, key: K | null): void {
    for (const c of this.clients) if (c.res === res) c.key = key;
  }

  static write(res: ServerResponse, event: string, data: unknown): void {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  send(event: string, data: unknown, filter?: (key: K | null) => boolean): void {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const c of this.clients) if (!filter || filter(c.key)) c.res.write(payload);
  }

  forEach(fn: (key: K | null, res: ServerResponse) => void): void {
    for (const c of this.clients) fn(c.key, c.res);
  }

  count(filter?: (key: K | null) => boolean): number {
    let n = 0;
    for (const c of this.clients) if (!filter || filter(c.key)) n++;
    return n;
  }

  ping(): void {
    for (const c of this.clients) c.res.write(': ping\n\n');
  }
}
