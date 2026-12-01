// Hook routing (pure) plus the hook loop test: real hook processes, a temp
// WHETSTONE_HOME, and the WHETSTONE_INTERNAL recursion guard.

import { describe, expect, test } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { routeHookEvent, parseWhetstoneCommand } from '../src/hooks/route.js';
import { request, waitForDaemonAt, tempHome, stopDaemon } from './integration-helpers.js';

const HOOK = path.resolve('dist', 'hooks', 'hook.js');

const HOOK_EVENTS = [
  'SessionStart',
  'UserPromptSubmit',
  'PreToolUse',
  'Notification',
  'PostToolUse',
  'Stop',
  'SessionEnd',
];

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

describe('parseWhetstoneCommand', () => {
  test.each([
    ['/whetstone on', 'on'],
    ['  /whetstone:whetstone skip', 'skip'], // plugin-namespaced form
    ['/whetstone', 'status'],
    ['/whetstoneX on', null],
    ['please run /whetstone on', null],
  ])('%p → %p', (prompt, command) => {
    expect(parseWhetstoneCommand(prompt)).toBe(command);
  });
});

describe('routeHookEvent', () => {
  const base = { session_id: 's1', cwd: '/repo' };

  test('session and turn lifecycle events', () => {
    expect(routeHookEvent('SessionStart', base)?.path).toBe('/session/start');
    expect(routeHookEvent('UserPromptSubmit', { ...base, prompt: 'fix the bug' })).toMatchObject({
      path: '/turn/start',
      requireOn: true,
    });
    expect(routeHookEvent('Stop', base)?.path).toBe('/turn/end');
    expect(routeHookEvent('SessionEnd', base)?.spawnIfDown).toBe(false);
    expect(routeHookEvent('Bogus', base)).toBeNull();
  });

  test('/whetstone prompts route to commands and never start a turn', () => {
    expect(routeHookEvent('UserPromptSubmit', { ...base, prompt: '/whetstone on' })).toMatchObject({
      path: '/on',
      spawnIfDown: true,
    });
    expect(routeHookEvent('UserPromptSubmit', { ...base, prompt: '/whetstone status' })).toBeNull();
  });

  test('questions and permission prompts mark the turn as asking', () => {
    expect(routeHookEvent('PreToolUse', { ...base, tool_name: 'AskUserQuestion' })?.path).toBe('/turn/asking');
    expect(routeHookEvent('Notification', { ...base, notification_type: 'permission_prompt' })?.path).toBe(
      '/turn/asking',
    );
  });

  test('tool events carry the edited file, if any', () => {
    const edit = routeHookEvent('PostToolUse', { ...base, tool_name: 'Edit', tool_input: { file_path: '/repo/a.ts' } });
    expect(edit?.body).toEqual({ session: 's1', tool: 'Edit', file: '/repo/a.ts' });
    const bash = routeHookEvent('PostToolUse', { ...base, tool_name: 'Bash', tool_input: { command: 'ls' } });
    expect(bash?.body.file).toBeNull();
  });
});

describe('hook processes', () => {
  test('WHETSTONE_INTERNAL=1 makes every hook exit at once (no recursion from claude -p)', () => {
    const home = tempHome();
    for (const ev of HOOK_EVENTS) {
      const r = runHook(
        ev,
        { session_id: 'x', prompt: '/whetstone on' },
        { ...process.env, WHETSTONE_HOME: home, WHETSTONE_INTERNAL: '1' },
      );
      expect({ ev, status: r.status, stdout: r.stdout }).toEqual({ ev, status: 0, stdout: '' });
    }
    expect(fs.existsSync(path.join(home, 'inbox'))).toBe(false); // no events queued
    expect(fs.existsSync(path.join(home, 'daemon.json'))).toBe(false); // no daemon spawned
  });

  test('hooks for an "off" session do nothing and stay fast', () => {
    const home = tempHome();
    const r = runHook(
      'UserPromptSubmit',
      { session_id: 'off', prompt: 'hello', cwd: os.tmpdir() },
      { ...process.env, WHETSTONE_HOME: home },
    );
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('');
    expect(r.ms).toBeLessThan(1500);
    expect(fs.existsSync(path.join(home, 'daemon.json'))).toBe(false);
  });

  test('/whetstone on with no daemon queues the event and respawns the daemon', async () => {
    const home = tempHome();
    fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ openBrowser: 'never' }));
    const env: NodeJS.ProcessEnv = { ...process.env, WHETSTONE_HOME: home };
    delete env.WHETSTONE_INTERNAL;
    const r = runHook('UserPromptSubmit', { session_id: 'resp', prompt: '/whetstone on', cwd: os.tmpdir() }, env);
    expect(r.status).toBe(0);
    const d = await waitForDaemonAt(home, 8000);
    expect(d).not.toBeNull(); // the daemon came up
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
      expect(on).toBe(true);
      const st = await request(d!, 'GET', '/status?session=resp');
      expect(st.status).toBe(200);
    } finally {
      await stopDaemon(d);
    }
  });
});
