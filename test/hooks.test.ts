// Hook routing (pure) plus the hook loop test: real hook processes, a temp
// WHETSTONE_HOME, and the WHETSTONE_INTERNAL recursion guard.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { routeHookEvent, parseWhetstoneCommand } from '../src/hooks/route.js';
import { request, waitForDaemonAt, tempHome, stopDaemon } from './integration-helpers.js';

const HOOK = path.resolve('dist', 'hooks', 'hook.js');

test('parses /whetstone commands, including the plugin-namespaced form', () => {
  assert.equal(parseWhetstoneCommand('/whetstone on'), 'on');
  assert.equal(parseWhetstoneCommand('  /whetstone:whetstone skip'), 'skip');
  assert.equal(parseWhetstoneCommand('/whetstone'), 'status');
  assert.equal(parseWhetstoneCommand('/whetstoneX on'), null);
  assert.equal(parseWhetstoneCommand('please run /whetstone on'), null);
});

test('routes every hook event', () => {
  const base = { session_id: 's1', cwd: '/repo' };
  assert.equal(routeHookEvent('SessionStart', base)?.path, '/session/start');
  assert.equal(routeHookEvent('UserPromptSubmit', { ...base, prompt: 'fix the bug' })?.path, '/turn/start');
  assert.equal(routeHookEvent('UserPromptSubmit', { ...base, prompt: 'fix the bug' })?.requireOn, true);
  const on = routeHookEvent('UserPromptSubmit', { ...base, prompt: '/whetstone on' });
  assert.equal(on?.path, '/on');
  assert.equal(on?.spawnIfDown, true);
  assert.equal(
    routeHookEvent('UserPromptSubmit', { ...base, prompt: '/whetstone status' }),
    null,
    'a /whetstone prompt never starts a turn',
  );
  assert.equal(routeHookEvent('PreToolUse', { ...base, tool_name: 'AskUserQuestion' })?.path, '/turn/asking');
  assert.equal(
    routeHookEvent('Notification', { ...base, notification_type: 'permission_prompt' })?.path,
    '/turn/asking',
  );
  const edit = routeHookEvent('PostToolUse', { ...base, tool_name: 'Edit', tool_input: { file_path: '/repo/a.ts' } });
  assert.deepEqual(edit?.body, { session: 's1', tool: 'Edit', file: '/repo/a.ts' });
  const bash = routeHookEvent('PostToolUse', { ...base, tool_name: 'Bash', tool_input: { command: 'ls' } });
  assert.equal(bash?.body.file, null);
  assert.equal(routeHookEvent('Stop', base)?.path, '/turn/end');
  assert.equal(routeHookEvent('SessionEnd', base)?.spawnIfDown, false);
  assert.equal(routeHookEvent('Bogus', base), null);
});

function runHook(event: string, payload: object, env: NodeJS.ProcessEnv) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [HOOK, event], {
    input: JSON.stringify(payload),
    env,
    encoding: 'utf8',
    timeout: 5000,
  });
  return { ...r, ms: Date.now() - t0 };
}

test('WHETSTONE_INTERNAL=1 makes every hook exit at once (no recursion from claude -p)', () => {
  const home = tempHome();
  for (const ev of [
    'SessionStart',
    'UserPromptSubmit',
    'PreToolUse',
    'Notification',
    'PostToolUse',
    'Stop',
    'SessionEnd',
  ]) {
    const r = runHook(
      ev,
      { session_id: 'x', prompt: '/whetstone on' },
      { ...process.env, WHETSTONE_HOME: home, WHETSTONE_INTERNAL: '1' },
    );
    assert.equal(r.status, 0, ev);
    assert.equal(r.stdout, '', `${ev} prints nothing`);
  }
  assert.ok(!fs.existsSync(path.join(home, 'inbox')), 'no events queued');
  assert.ok(!fs.existsSync(path.join(home, 'daemon.json')), 'no daemon spawned');
});

test('hooks for an "off" session do nothing and stay fast', () => {
  const home = tempHome();
  const r = runHook(
    'UserPromptSubmit',
    { session_id: 'off', prompt: 'hello', cwd: os.tmpdir() },
    { ...process.env, WHETSTONE_HOME: home },
  );
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.ok(r.ms < 1500, `hook took ${r.ms} ms`);
  assert.ok(!fs.existsSync(path.join(home, 'daemon.json')));
});

test('/whetstone on with no daemon queues the event and respawns the daemon', async () => {
  const home = tempHome();
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ openBrowser: 'never' }));
  const env: NodeJS.ProcessEnv = { ...process.env, WHETSTONE_HOME: home };
  delete env.WHETSTONE_INTERNAL;
  const r = runHook('UserPromptSubmit', { session_id: 'resp', prompt: '/whetstone on', cwd: os.tmpdir() }, env);
  assert.equal(r.status, 0);
  const d = await waitForDaemonAt(home, 8000);
  assert.ok(d, 'daemon came up');
  try {
    // The inbox was replayed: the session is now on and mirrored to sessions.json for hooks.
    let on = false;
    for (let i = 0; i < 40 && !on; i++) {
      const s = JSON.parse(fs.readFileSync(path.join(home, 'sessions.json'), 'utf8') || '{}') as {
        sessions?: Record<string, { mode: string }>;
      };
      on = s.sessions?.resp?.mode === 'on';
      if (!on) await new Promise((res) => setTimeout(res, 100));
    }
    assert.ok(on, 'session switched on');
    const st = await request(d, 'GET', '/status?session=resp');
    assert.equal(st.status, 200);
  } finally {
    await stopDaemon(d);
  }
});
