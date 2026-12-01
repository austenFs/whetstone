// Headless `claude -p` runner. Every call sets WHETSTONE_INTERNAL=1 so the
// plugin's own hooks exit immediately (no recursion), has no tools, and keeps
// no session on disk.

import { spawn, type SpawnOptions } from 'node:child_process';
import { P, log } from '../shared/store.js';

const MODEL_ALIASES: Record<string, string> = { small: 'haiku', medium: 'sonnet', large: 'opus' };

export function modelName(alias: string): string {
  return MODEL_ALIASES[alias] ?? alias;
}

export interface RunOptions {
  model: string;
  timeoutMs?: number;
  retries?: number;
  systemPrompt?: string;
}

export class ClaudeUnavailableError extends Error {}

function buildArgs(opts: RunOptions): string[] {
  const args = [
    '-p',
    '--output-format',
    'json',
    '--model',
    modelName(opts.model),
    '--tools',
    '',
    '--no-session-persistence',
    '--strict-mcp-config',
    '--setting-sources',
    'project',
  ];
  if (opts.systemPrompt) args.push('--append-system-prompt', opts.systemPrompt);
  return args;
}

function quoteForCmd(a: string): string {
  if (a === '') return '""';
  return /[\s"&|<>^%]/.test(a) ? `"${a.replace(/"/g, '""')}"` : a;
}

function runOnce(prompt: string, opts: RunOptions, useShell: boolean): Promise<string> {
  return new Promise((resolve, reject) => {
    const args = buildArgs(opts);
    const spawnOpts: SpawnOptions = {
      cwd: P.home,
      env: { ...process.env, WHETSTONE_INTERNAL: '1' },
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    };
    const child = useShell
      ? spawn(['claude', ...args.map(quoteForCmd)].join(' '), { ...spawnOpts, shell: true })
      : spawn('claude', args, spawnOpts);
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`claude -p timed out after ${opts.timeoutMs}ms`));
    }, opts.timeoutMs ?? 30_000);
    child.stdout?.on('data', (c: Buffer) => (out += c.toString('utf8')));
    child.stderr?.on('data', (c: Buffer) => (err += c.toString('utf8')));
    child.on('error', (e: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(e.code === 'ENOENT' ? new ClaudeUnavailableError('claude not found on PATH') : e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (useShell && code !== 0 && /not recognized|not found/i.test(err)) {
        return reject(new ClaudeUnavailableError('claude not found on PATH'));
      }
      try {
        const parsed = JSON.parse(out) as { result?: unknown; is_error?: boolean };
        if (parsed.is_error) return reject(new Error(`claude -p error: ${String(parsed.result).slice(0, 300)}`));
        return resolve(String(parsed.result ?? ''));
      } catch {
        return reject(new Error(`claude -p exited ${code}: ${(err || out).slice(0, 300)}`));
      }
    });
    child.stdin?.end(prompt);
  });
}

let shellMode: boolean | null = null; // learned on first call (Windows .cmd shims need a shell)

export async function runClaude(prompt: string, opts: RunOptions): Promise<string> {
  const attempts = (opts.retries ?? 1) + 1;
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      if (shellMode === null && process.platform === 'win32') {
        try {
          const r = await runOnce(prompt, opts, false);
          shellMode = false;
          return r;
        } catch (e) {
          if (!(e instanceof ClaudeUnavailableError)) throw e;
          shellMode = true;
        }
      }
      return await runOnce(prompt, opts, shellMode ?? false);
    } catch (e) {
      last = e;
      if (e instanceof ClaudeUnavailableError) break;
      log('claude', `attempt ${i + 1} failed`, e);
    }
  }
  throw last;
}

/** Check once whether the claude CLI is reachable. */
export async function claudeAvailable(): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn('claude', ['--version'], {
      windowsHide: true,
      shell: process.platform === 'win32',
      env: { ...process.env, WHETSTONE_INTERNAL: '1' },
    });
    const t = setTimeout(() => {
      child.kill();
      resolve(false);
    }, 8000);
    child.on('error', () => {
      clearTimeout(t);
      resolve(false);
    });
    child.on('close', (code) => {
      clearTimeout(t);
      resolve(code === 0);
    });
  });
}

/** Extract the first JSON object or array from model text (tolerates code fences and prose). */
export function parseJSONLoose<T = unknown>(text: string): T {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const body = (fenced?.[1] ?? text).trim();
  try {
    return JSON.parse(body) as T;
  } catch {
    // fall through to bracket scan
  }
  const start = body.search(/[[{]/);
  if (start < 0) throw new Error('no JSON in model output');
  const open = body[start] as '{' | '[';
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inStr = false;
  for (let i = start; i < body.length; i++) {
    const c = body[i];
    if (inStr) {
      if (c === '\\') i++;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === open) depth++;
    else if (c === close && --depth === 0) return JSON.parse(body.slice(start, i + 1)) as T;
  }
  throw new Error('unterminated JSON in model output');
}
