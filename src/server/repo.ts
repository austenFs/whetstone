// Repo map and turn diff. Excluded paths (secrets) are stripped before any model call.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { sha1 } from '../shared/store.js';
import type { Evidence } from '../shared/types.js';

const MANIFESTS = [
  'package.json',
  'go.mod',
  'pyproject.toml',
  'Cargo.toml',
  'pom.xml',
  'build.gradle',
  'Gemfile',
  'requirements.txt',
  'docker-compose.yml',
  'docker-compose.yaml',
  'compose.yaml',
  'Dockerfile',
];
const ENTRY_RE = /(^|\/)(main|index|app|server|cli|__main__)\.(ts|tsx|js|mjs|py|go|rs|java|rb)$/;
const CODE_RE = /\.(ts|tsx|js|mjs|cjs|py|go|rs|java|kt|rb|cs|cpp|c|h|swift|php|scala|sql)$/;
const K8S_RE = /(^|\/)(k8s|kubernetes|helm|deploy)\/.*\.ya?ml$/;
const MAP_BUDGET = 60_000; // chars
const CHARS_PER_TOKEN = 4;

function git(root: string, args: string[], maxBuffer = 32 * 1024 * 1024): string {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

export function gitRoot(cwd: string): string | null {
  try {
    return path.resolve(git(cwd, ['rev-parse', '--show-toplevel']).trim());
  } catch {
    return null;
  }
}

export function headSha(root: string): string {
  try {
    return git(root, ['rev-parse', 'HEAD']).trim();
  } catch {
    return 'no-head';
  }
}

export function repoId(root: string): string {
  return sha1(path.resolve(root).toLowerCase()).slice(0, 12);
}

/** Glob-lite matcher for exclude patterns: `*` wildcards; a trailing `/` matches a directory anywhere. */
export function isExcluded(file: string, patterns: string[]): boolean {
  const norm = file.replace(/\\/g, '/');
  const parts = norm.split('/');
  const base = parts[parts.length - 1] ?? '';
  return patterns.some((pat) => {
    if (pat.endsWith('/')) return parts.slice(0, -1).includes(pat.slice(0, -1));
    const re = new RegExp(
      `^${pat
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '.*')
        .replace(/\?/g, '.')}$`,
    );
    return re.test(base) || re.test(norm);
  });
}

export function listFiles(root: string, exclude: string[]): string[] {
  try {
    return git(root, ['ls-files'])
      .split('\n')
      .map((s) => s.trim())
      .filter((f) => f && !isExcluded(f, exclude));
  } catch {
    return [];
  }
}

function readHead(root: string, rel: string, maxLines: number, maxChars: number): string {
  try {
    const text = fs.readFileSync(path.join(root, rel), 'utf8');
    if (text.includes('\u0000')) return '';
    return text
      .split('\n')
      .slice(0, maxLines)
      .map((l, i) => `${String(i + 1).padStart(4)}| ${l}`)
      .join('\n')
      .slice(0, maxChars);
  } catch {
    return '';
  }
}

export function treeText(files: string[], maxDepth = 3, maxEntries = 300): string {
  const dirs = new Map<string, number>();
  const shown: string[] = [];
  for (const f of files) {
    const parts = f.split('/');
    if (parts.length <= maxDepth) shown.push(f);
    else {
      const d = parts.slice(0, maxDepth).join('/') + '/';
      dirs.set(d, (dirs.get(d) ?? 0) + 1);
    }
  }
  const lines = [...shown.slice(0, maxEntries), ...[...dirs].map(([d, n]) => `${d} (${n} more files)`).slice(0, 80)];
  return lines.sort().join('\n');
}

export interface RepoMap {
  root: string;
  sha: string;
  files: string[];
  text: string;
  builtAt: number;
}

export function buildRepoMap(root: string, exclude: string[], rng: () => number = Math.random): RepoMap {
  const files = listFiles(root, exclude);
  const sections: string[] = [`# Repository: ${path.basename(root)}`, '', '## Tree (depth 3)', treeText(files)];
  const add = (title: string, rel: string, lines: number, chars: number) => {
    const body = readHead(root, rel, lines, chars);
    if (body) sections.push('', `## ${title}: ${rel}`, body);
  };
  const readme = files.find((f) => /^readme(\.md|\.txt|\.rst)?$/i.test(f));
  if (readme) add('README', readme, 120, 5000);
  for (const f of files
    .filter((f) => MANIFESTS.includes(path.posix.basename(f)) && f.split('/').length <= 2)
    .slice(0, 6))
    add('Manifest', f, 80, 3000);
  for (const f of files.filter((f) => K8S_RE.test(f)).slice(0, 3)) add('Deploy manifest', f, 60, 2000);
  const entries = files.filter((f) => ENTRY_RE.test(f)).sort((a, b) => a.split('/').length - b.split('/').length);
  for (const f of entries.slice(0, 4)) add('Entry point', f, 150, 6000);
  const code = files.filter(
    (f) => CODE_RE.test(f) && !entries.includes(f) && !/(^|\/)(test|tests|__tests__|vendor|dist|build)\//.test(f),
  );
  for (let i = 0; i < 4 && code.length; i++) {
    const f = code.splice(Math.floor(rng() * code.length), 1)[0] as string;
    add('Sampled file', f, 150, 6000);
  }
  let text = sections.join('\n');
  if (text.length > MAP_BUDGET) text = text.slice(0, MAP_BUDGET) + '\n[truncated]';
  return { root, sha: headSha(root), files, text, builtAt: Date.now() };
}

interface FileDiff {
  file: string;
  text: string;
}

function splitDiff(diff: string): FileDiff[] {
  const out: FileDiff[] = [];
  for (const chunk of diff.split(/^(?=diff --git )/m)) {
    const m = /^diff --git a\/(.+?) b\/(.+)$/m.exec(chunk);
    if (m) out.push({ file: m[2] as string, text: chunk });
  }
  return out;
}

/** Split one file diff into hunks (keeping the file header on each). */
function hunks(fd: FileDiff): FileDiff[] {
  const idx = fd.text.indexOf('\n@@');
  if (idx < 0) return [fd];
  const header = fd.text.slice(0, idx + 1);
  return fd.text
    .slice(idx + 1)
    .split(/^(?=@@)/m)
    .map((h) => ({ file: fd.file, text: header + h }));
}

/**
 * `git diff HEAD` plus untracked files, minus excluded paths, trimmed to the
 * token budget with the largest hunks first.
 */
export function buildTurnDiff(root: string, exclude: string[], tokenBudget: number, journal: string[] = []): string {
  let diff = '';
  try {
    diff = git(root, ['diff', 'HEAD', '--no-color', '--unified=3']);
  } catch {
    try {
      diff = git(root, ['diff', '--no-color', '--unified=3']); // no commits yet
    } catch {
      diff = '';
    }
  }
  const parts = splitDiff(diff).filter((d) => !isExcluded(d.file, exclude));
  let untracked: string[] = [];
  try {
    untracked = git(root, ['ls-files', '--others', '--exclude-standard'])
      .split('\n')
      .map((s) => s.trim())
      .filter((f) => f && !isExcluded(f, exclude));
  } catch {
    untracked = [];
  }
  for (const f of untracked.slice(0, 20)) {
    const body = readHead(root, f, 200, 8000);
    if (body) parts.push({ file: f, text: `diff --git a/${f} b/${f}\nnew file (untracked)\n${body}\n` });
  }
  const touched = new Set(journal.map((j) => path.relative(root, j).replace(/\\/g, '/')));
  const all = parts.flatMap(hunks).sort((a, b) => {
    const ja = touched.has(a.file) ? 1 : 0;
    const jb = touched.has(b.file) ? 1 : 0;
    return jb - ja || b.text.length - a.text.length; // edited this turn first, then largest
  });
  const budget = tokenBudget * CHARS_PER_TOKEN;
  const kept: FileDiff[] = [];
  let used = 0;
  for (const h of all) {
    if (used + h.text.length > budget) continue;
    kept.push(h);
    used += h.text.length;
  }
  if (!kept.length && all.length) {
    // Diff too large for even one hunk: fall back to a file-level summary.
    return `Changed files (diff too large to include):\n${[...new Set(all.map((h) => h.file))].join('\n')}`;
  }
  return kept.map((h) => h.text).join('\n');
}

/** Evidence rule: every citation must point at a real, non-excluded file and a plausible line range. */
export function validEvidence(root: string, ev: Evidence[] | undefined, exclude: string[]): Evidence[] {
  if (!ev?.length) return [];
  const out: Evidence[] = [];
  for (const e of ev) {
    const rel = e.path.replace(/^\.?\//, '');
    if (!rel || rel.includes('..') || isExcluded(rel, exclude)) continue;
    let lineCount = 0;
    try {
      lineCount = fs.readFileSync(path.join(root, rel), 'utf8').split('\n').length;
    } catch {
      continue;
    }
    const m = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(e.lines.trim());
    if (!m) continue;
    const a = Number(m[1]);
    const b = Number(m[2] ?? m[1]);
    if (a < 1 || b < a || a > lineCount) continue;
    out.push({ path: rel, lines: `${a}-${Math.min(b, lineCount)}` });
  }
  return out;
}
