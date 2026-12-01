import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import type { DaemonInfo } from '../src/shared/store.js';

export const SERVER = path.resolve('dist', 'server', 'index.js');

export function tempHome(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'whetstone-test-'));
}

export interface Res {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
  json: () => unknown;
}

export function request(
  d: DaemonInfo,
  method: string,
  urlPath: string,
  body?: unknown,
  opts: { token?: string | null; host?: string; origin?: string; cookie?: string } = {},
): Promise<Res> {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
    const headers: Record<string, string> = {
      host: opts.host ?? `127.0.0.1:${d.port}`,
      'content-type': 'application/json',
    };
    const token = opts.token === undefined ? d.token : opts.token;
    if (token) headers['x-whetstone-token'] = token;
    if (opts.origin) headers.origin = opts.origin;
    if (opts.cookie) headers.cookie = opts.cookie;
    if (data) headers['content-length'] = String(data.length);
    const req = http.request({ host: '127.0.0.1', port: d.port, method, path: urlPath, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: text, json: () => JSON.parse(text) });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

export async function waitForDaemonAt(home: string, ms: number): Promise<DaemonInfo | null> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      const d = JSON.parse(fs.readFileSync(path.join(home, 'daemon.json'), 'utf8')) as DaemonInfo;
      const r = await request(d, 'GET', '/health');
      if (r.status === 200) return d;
    } catch {
      // not up yet
    }
    await new Promise((res) => setTimeout(res, 100));
  }
  return null;
}

export async function startDaemon(home: string): Promise<DaemonInfo> {
  const env: NodeJS.ProcessEnv = { ...process.env, WHETSTONE_HOME: home };
  delete env.WHETSTONE_INTERNAL;
  const child = spawn(process.execPath, [SERVER], { env, stdio: 'ignore', detached: false });
  child.unref();
  const d = await waitForDaemonAt(home, 10_000);
  if (!d) throw new Error('daemon did not start');
  return d;
}

export async function stopDaemon(d: DaemonInfo | null): Promise<void> {
  if (!d) return;
  await request(d, 'POST', '/shutdown', {}).catch(() => undefined);
  await new Promise((res) => setTimeout(res, 150));
}
