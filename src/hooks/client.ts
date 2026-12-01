// Tiny HTTP client for the daemon, shared by the hooks and the CLI.
// Every failure resolves to null; nothing here throws to callers.

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { P, PLUGIN_ROOT, readJSON, ensureDirs } from '../shared/store.js';
import type { DaemonInfo, SessionsFile } from '../shared/store.js';

const SERVER_ENTRY = path.join(PLUGIN_ROOT, 'dist', 'server', 'index.js');

export function daemonInfo(): DaemonInfo | null {
  return readJSON<DaemonInfo | null>(P.daemon, null);
}

export interface RequestOptions {
  timeout?: number;
  info?: DaemonInfo | null;
}

export function request<T = Record<string, unknown>>(
  method: 'GET' | 'POST' | 'PUT',
  urlPath: string,
  body?: unknown,
  { timeout = 450, info }: RequestOptions = {},
): Promise<T | null> {
  return new Promise((resolve) => {
    const d = info ?? daemonInfo();
    if (!d?.port || !d.token) return resolve(null);
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    let settled = false;
    const finish = (v: T | null): void => {
      if (!settled) {
        settled = true;
        resolve(v);
      }
    };
    const req = http.request(
      {
        host: '127.0.0.1',
        port: d.port,
        path: urlPath,
        method,
        timeout,
        headers: {
          host: `127.0.0.1:${d.port}`,
          'x-whetstone-token': d.token,
          'content-type': 'application/json',
          ...(data ? { 'content-length': String(data.length) } : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          if ((res.statusCode ?? 500) >= 400) return finish(null);
          try {
            finish(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as T);
          } catch {
            finish({} as T);
          }
        });
        res.on('error', () => finish(null));
      },
    );
    req.on('timeout', () => {
      req.destroy();
      finish(null);
    });
    req.on('error', () => finish(null));
    if (data) req.write(data);
    req.end();
  });
}

export function pidAlive(pid: number | undefined): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Spawn the daemon detached unless another spawn happened in the last 5 s. */
export function spawnDaemon(): boolean {
  try {
    ensureDirs();
    try {
      if (Date.now() - fs.statSync(P.lock).mtimeMs < 5000) return false;
    } catch {
      // no lock yet
    }
    fs.writeFileSync(P.lock, String(Date.now()));
    const env = { ...process.env };
    delete env.WHETSTONE_INTERNAL;
    const child = spawn(process.execPath, [SERVER_ENTRY], { detached: true, stdio: 'ignore', windowsHide: true, env });
    child.unref();
    return true;
  } catch {
    return false;
  }
}

/** Queue an event on disk; the daemon replays the inbox when it starts. */
export function writeInbox(urlPath: string, body: unknown): void {
  try {
    ensureDirs();
    const name = `${Date.now()}-${crypto.randomBytes(3).toString('hex')}.json`;
    fs.writeFileSync(path.join(P.inbox, name), JSON.stringify({ path: urlPath, body, ts: Date.now() }));
  } catch {
    // best effort
  }
}

export interface SendOptions {
  spawnIfDown?: boolean;
  timeout?: number;
}

/** Post an event. If the daemon is down, queue it and respawn the daemon. */
export async function send(urlPath: string, body: unknown, { spawnIfDown = true, timeout = 450 }: SendOptions = {}) {
  const r = await request('POST', urlPath, body, { timeout });
  if (r) return r;
  if (!spawnIfDown) return null;
  writeInbox(urlPath, body);
  spawnDaemon();
  return null;
}

export async function waitForDaemon(ms = 4000): Promise<DaemonInfo | null> {
  const until = Date.now() + ms;
  do {
    const d = daemonInfo();
    if (d && pidAlive(d.pid)) {
      const h = await request<{ ok: boolean }>('GET', '/health', undefined, { timeout: 400, info: d });
      if (h?.ok) return d;
    }
    await new Promise((r) => setTimeout(r, 120));
  } while (Date.now() < until);
  return null;
}

/**
 * Session mode is mirrored to sessions.json, so a hook can skip all work for an
 * off session without contacting (or spawning) the daemon.
 */
export function sessionOn(sessionId: string): boolean {
  const s = readJSON<SessionsFile | null>(P.sessions, null);
  return s?.sessions?.[sessionId]?.mode === 'on';
}
