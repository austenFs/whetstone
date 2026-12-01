#!/usr/bin/env node
// The /whetstone CLI. The UserPromptSubmit hook has already applied on/off/skip
// for the exact session id; this script makes sure the daemon is up and reports.

import type { StatsResponse } from '../shared/types.js';

const major = Number(process.versions.node.split('.')[0]);
if (major < 20) {
  console.log(
    `Whetstone needs Node 20 or newer (found ${process.versions.node}). Its hooks do nothing until Node is upgraded.`,
  );
  process.exit(0);
}

const client = await import('../hooks/client.js');
const { loadConfig } = await import('../shared/store.js');

interface CliStatus {
  url: string;
  session: { id: string; mode: 'on' | 'off'; buddy: string } | null;
  pending: number;
  streak: number;
  overall: { label: string };
  claudeAvailable: boolean;
}

const sub = (process.argv[2] ?? 'status').toLowerCase();
const cwd = process.cwd();

async function ensureDaemon() {
  const up = await client.waitForDaemon(300);
  if (up) return up;
  client.spawnDaemon();
  return client.waitForDaemon(6000);
}

function formatStatus(s: CliStatus): string {
  const on = s.session?.mode === 'on';
  const lines = [`Whetstone ${on ? 'ON' : 'off'} for this session · ${s.overall.label}`];
  if (on && s.session) {
    lines.push(
      `Unanswered: ${s.pending} · buddy: ${s.session.buddy} · streak: ${s.streak} day${s.streak === 1 ? '' : 's'}`,
    );
  }
  if (!s.claudeAvailable) {
    lines.push(
      'Note: `claude` was not found on PATH, so free text falls back to self-grade and repo/diff questions are off.',
    );
  }
  lines.push(`Quiz: ${s.url}`);
  return lines.join('\n');
}

async function topics(): Promise<void> {
  const cfg = loadConfig(cwd);
  const up = await client.waitForDaemon(300);
  const stats = up ? await client.request<StatsResponse>('GET', '/api/stats', undefined, { timeout: 1500 }) : null;
  const rows = Object.entries(cfg.topics).map(([name, t]) => {
    const st = stats?.topics.find((x) => x.topic === name);
    const mark = t.enabled === false ? '·' : '✓';
    const lvl = st ? `Lv ${st.level} · ${st.rank}` : 'Lv 0 · Dull Knife';
    return `${mark} ${name.padEnd(15)} ${lvl.padEnd(26)} free text ${Math.round(t.freeTextRatio * 100)}%`;
  });
  if (cfg.learn.length) rows.push(`Custom learn topics: ${cfg.learn.join(', ')}`);
  if (cfg.sources.length) rows.push(`Sources: ${cfg.sources.map((s) => s.url ?? s.path).join(', ')}`);
  rows.push('Change topics in ~/.claude/whetstone/config.json or on the /settings page.');
  console.log(rows.join('\n'));
}

async function main(): Promise<void> {
  switch (sub) {
    case 'topics':
      return topics();
    case 'off':
    case 'skip': {
      const up = await client.waitForDaemon(300);
      if (up) await client.request('POST', `/${sub}`, { cwd, fromCli: true }, { timeout: 1500 });
      console.log(
        sub === 'off'
          ? 'Whetstone off. Quiz paused for this session.'
          : up
            ? 'Batch skipped. Skipped questions give no XP.'
            : 'Nothing to skip: whetstone is not running.',
      );
      return;
    }
    case 'stop': {
      if (await client.waitForDaemon(300)) await client.request('POST', '/shutdown', {}, { timeout: 1500 });
      console.log('Whetstone daemon stopped.');
      return;
    }
    default:
      break;
  }

  const d = await ensureDaemon();
  if (!d) {
    console.log('The whetstone daemon did not start. See ~/.claude/whetstone/logs/daemon.log');
    return;
  }
  if (sub === 'on') await client.request('POST', '/on', { cwd, fromCli: true }, { timeout: 2000 });
  if (sub === 'open') await client.request('POST', '/open', { cwd, fromCli: true, force: true }, { timeout: 2000 });

  const s = await client.request<CliStatus>('GET', `/cli/status?cwd=${encodeURIComponent(cwd)}`, undefined, {
    timeout: 2000,
  });
  if (sub === 'on')
    console.log('Whetstone on. Each prompt now adds a quiz batch in your browser. Nothing blocks your next prompt.');
  if (sub === 'open') console.log('Opened the quiz tab.');
  console.log(s ? formatStatus(s) : `Whetstone is running at http://127.0.0.1:${d.port}/?t=${d.token}`);
}

await main().catch((e: unknown) => console.log(`whetstone: ${(e as Error).message}`));
