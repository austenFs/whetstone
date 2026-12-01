// Paths, atomic JSON persistence, config and the per-install token.
// Hooks import this module, so it stays small and dependency-free.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { Config } from './types.js';

/** Plugin root: dist/shared/store.js -> ../.. */
export const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const HOME = process.env.WHETSTONE_HOME ?? path.join(os.homedir(), '.claude', 'whetstone');

export const P = {
  home: HOME,
  config: path.join(HOME, 'config.json'),
  progress: path.join(HOME, 'progress.json'),
  sessions: path.join(HOME, 'sessions.json'),
  daemon: path.join(HOME, 'daemon.json'),
  lock: path.join(HOME, 'daemon.lock'),
  token: path.join(HOME, 'token'),
  docs: path.join(HOME, 'docs'),
  skills: path.join(HOME, 'skills'),
  repos: path.join(HOME, 'repos'),
  custom: path.join(HOME, 'custom'),
  cache: path.join(HOME, 'cache'),
  inbox: path.join(HOME, 'inbox'),
  logs: path.join(HOME, 'logs'),
  backups: path.join(HOME, 'backups'),
} as const;

export const DEFAULT_PORT = 47821;

export const DEFAULT_CONFIG: Config = {
  batchSize: 5,
  diffQuestions: 2,
  models: { generate: 'small', grade: 'small' },
  topics: {
    databases: { enabled: true, freeTextRatio: 0.5 },
    microservices: { enabled: true, freeTextRatio: 0.5 },
    algorithms: { enabled: true, freeTextRatio: 0 },
    networking: { enabled: true, freeTextRatio: 0 },
    'system-design': { enabled: true, freeTextRatio: 0 },
    security: { enabled: true, freeTextRatio: 0 },
    repo: { enabled: true, freeTextRatio: 0.3 },
    diff: { enabled: true, freeTextRatio: 0.3 },
  },
  learn: [],
  sources: [{ path: '~/.claude/whetstone/docs/', topic: 'custom' }],
  openBrowser: 'first-turn',
  animation: 'full',
  sound: false,
  dailyGenerationCap: 60,
  diffTokenBudget: 12000,
  exclude: ['.env*', '*.pem', '*.key', 'secrets/', 'id_rsa*', '*.p12', '*.pfx'],
  askingFallbackSec: 0,
};

export function ensureDirs(): void {
  for (const dir of [P.home, P.docs, P.skills, P.repos, P.custom, P.cache, P.inbox, P.logs, P.backups]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function readJSON<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').trimStart()) as T; // trimStart also strips a BOM
  } catch {
    return fallback;
  }
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Write to a temp file in the same directory, then rename over the target. */
export function writeJSONAtomic(file: string, data: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  let lastErr: unknown;
  for (let i = 0; i < 5; i++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (e) {
      lastErr = e; // Windows can briefly refuse a rename while a reader holds the file.
      sleepSync(20 * (i + 1));
    }
  }
  fs.rmSync(tmp, { force: true });
  throw lastErr;
}

export function log(name: string, ...parts: unknown[]): void {
  try {
    fs.mkdirSync(P.logs, { recursive: true });
    const text = parts
      .map((p) => (p instanceof Error ? (p.stack ?? p.message) : typeof p === 'string' ? p : JSON.stringify(p)))
      .join(' ');
    fs.appendFileSync(path.join(P.logs, `${name}.log`), `[${new Date().toISOString()}] ${text}\n`);
  } catch {
    // Logging must never break the caller.
  }
}

export function expandHome(p: string): string {
  if (p === '~') return os.homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(os.homedir(), p.slice(2));
  return p;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

export function deepMerge<T>(base: T, over: unknown): T {
  if (!isObj(base) || !isObj(over)) return (over === undefined ? base : over) as T;
  const out: Obj = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = isObj(v) && isObj(out[k]) ? deepMerge(out[k], v) : v;
  return out as T;
}

export function userConfig(): Partial<Config> {
  return readJSON<Partial<Config>>(P.config, {});
}

/** defaults <- ~/.claude/whetstone/config.json <- <repo>/.whetstone.json */
export function loadConfig(repoRoot?: string | null): Config {
  let cfg = deepMerge(DEFAULT_CONFIG, userConfig());
  if (repoRoot) {
    const repoCfg = readJSON<Partial<Config> | null>(path.join(repoRoot, '.whetstone.json'), null);
    if (repoCfg) cfg = deepMerge(cfg, repoCfg);
  }
  return cfg;
}

export function saveUserConfig(patch: Partial<Config>): Partial<Config> {
  const next = deepMerge(userConfig(), patch);
  writeJSONAtomic(P.config, next);
  return next;
}

export function getToken(): string {
  try {
    const t = fs.readFileSync(P.token, 'utf8').trim();
    if (t.length >= 32) return t;
  } catch {
    // first run
  }
  ensureDirs();
  const t = crypto.randomBytes(24).toString('hex');
  fs.writeFileSync(P.token, t, { mode: 0o600 });
  return t;
}

export function sha1(s: string): string {
  return crypto.createHash('sha1').update(s).digest('hex');
}

export function todayStr(d = new Date()): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

export interface DaemonInfo {
  port: number;
  pid: number;
  token: string;
  startedAt: number;
}

export interface SessionRecord {
  id: string;
  cwd: string;
  root: string | null;
  mode: 'on' | 'off';
  lastSeen: number;
  closed: boolean;
  openedTab: boolean;
}

export interface SessionsFile {
  sessions: Record<string, SessionRecord>;
}
