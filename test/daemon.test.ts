// End-to-end: a real daemon on 127.0.0.1 with a temp WHETSTONE_HOME.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DaemonInfo } from '../src/shared/store.js';
import type { ViewState, AnswerResult, StatsResponse } from '../src/shared/types.js';
import { request, startDaemon, stopDaemon, tempHome } from './integration-helpers.js';

let d: DaemonInfo;
let home: string;
const S = 'sess-1';
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'whetstone-cwd-')); // not a git repo: no repo/diff generation

before(async () => {
  home = tempHome();
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ openBrowser: 'never' }));
  d = await startDaemon(home);
});

after(async () => {
  await stopDaemon(d);
});

const state = async (): Promise<ViewState> => (await request(d, 'GET', `/api/state?s=${S}`)).json() as ViewState;

test('rejects missing tokens, foreign hosts and cross-site origins', async () => {
  assert.equal((await request(d, 'GET', '/health', undefined, { token: null })).status, 401);
  assert.equal((await request(d, 'GET', '/health', undefined, { token: 'wrong'.padEnd(48, '0') })).status, 401);
  assert.equal((await request(d, 'GET', '/health', undefined, { host: `evil.example:${d.port}` })).status, 403);
  assert.equal((await request(d, 'GET', '/health', undefined, { origin: 'https://evil.example' })).status, 403);
  const ok = await request(d, 'GET', '/health');
  assert.equal(ok.status, 200);
  assert.equal(ok.headers['access-control-allow-origin'], undefined, 'no CORS');
});

test('page load with a token sets a strict HttpOnly cookie that authenticates assets', async () => {
  const page = await request(d, 'GET', `/?t=${d.token}`, undefined, { token: null });
  assert.equal(page.status, 200);
  const cookie = String(page.headers['set-cookie']);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  assert.match(String(page.headers['content-security-policy']), /script-src 'self'/);
  const js = await request(d, 'GET', '/js/app.js', undefined, { token: null, cookie: cookie.split(';')[0] as string });
  assert.equal(js.status, 200);
  const traversal = await request(d, 'GET', '/static/..%2f..%2fpackage.json');
  assert.equal(traversal.status, 404);
});

test('a full turn: on, start, answer, asking, end', async () => {
  assert.equal((await request(d, 'POST', '/session/start', { session: S, cwd })).status, 200);
  assert.equal((await request(d, 'POST', '/turn/start', { session: S, cwd, prompt: 'x' })).status, 200);
  assert.equal((await state()).items.length, 0, 'quiz off: no batch');

  await request(d, 'POST', '/on', { session: S, cwd });
  const sessions = JSON.parse(fs.readFileSync(path.join(home, 'sessions.json'), 'utf8')) as {
    sessions: Record<string, { mode: string }>;
  };
  assert.equal(sessions.sessions[S]?.mode, 'on', 'mode mirrored for hooks');

  await request(d, 'POST', '/turn/start', { session: S, cwd, prompt: 'add a feature' });
  let v = await state();
  assert.equal(v.items.length, 5);
  assert.equal(v.buddy, 'writing');
  for (const item of v.items) {
    const q = item.q as unknown as Record<string, unknown>;
    assert.equal(q.answer, undefined, 'answer never reaches the browser before submit');
    assert.equal(q.explanation, undefined);
    assert.equal(q.rubric, undefined);
  }

  const mc = v.items.find((i) => i.q.kind === 'mc');
  assert.ok(mc);
  const res = (await request(d, 'POST', '/api/answer', { session: S, qid: mc.q.id, choice: 0 })).json() as AnswerResult;
  assert.equal(typeof res.answerIndex, 'number');
  assert.equal(res.score, res.answerIndex === 0 ? 1 : 0);
  assert.equal(
    (await request(d, 'POST', '/api/answer', { session: S, qid: mc.q.id, choice: 0 })).status,
    409,
    'no double answers',
  );

  const other = v.items.find((i) => i.status === 'pending' && i.q.id !== mc.q.id);
  assert.ok(other);
  const card = (await request(d, 'POST', '/api/learn', { session: S, qid: other.q.id, kind: 'card' })).json() as {
    text: string;
  };
  assert.ok(card.text.length > 20, 'bank questions ship a learn card');
  const revealed = (await request(d, 'POST', '/api/reveal', { session: S, qid: other.q.id })).json() as AnswerResult;
  assert.equal(revealed.xp, 0);
  assert.equal(revealed.revealed, true);

  await request(d, 'POST', '/turn/asking', { session: S, reason: 'AskUserQuestion' });
  assert.equal((await state()).buddy, 'asking');
  await request(d, 'POST', '/turn/event', { session: S, tool: 'AskUserQuestion' });
  assert.equal((await state()).buddy, 'writing');
  await request(d, 'POST', '/turn/end', { session: S, cwd });
  v = await state();
  assert.equal(v.buddy, 'idle');
  assert.equal(v.turn.running, false);
  await request(d, 'POST', '/turn/asking', { session: S, reason: 'idle_prompt' });
  assert.equal((await state()).buddy, 'idle', 'idle prompts after Stop do not show "?"');

  // Next turn: unanswered questions carry over and lead the batch.
  const unanswered = v.items.filter((i) => i.status === 'pending').map((i) => i.q.id);
  await request(d, 'POST', '/turn/start', { session: S, cwd, prompt: 'next' });
  v = await state();
  assert.deepEqual(
    v.items.slice(0, unanswered.length).map((i) => i.q.id),
    unanswered,
  );
  assert.equal(v.items.filter((i) => i.status === 'pending').length, 5);

  await request(d, 'POST', '/skip', { session: S });
  assert.equal((await state()).items.filter((i) => i.status === 'pending').length, 0, 'skip clears the batch');

  const stats = (await request(d, 'GET', '/api/stats')).json() as StatsResponse;
  assert.equal(stats.totalAnswered, 2);
  assert.equal(stats.ladder.length, 20);
});

test('config: validated writes only', async () => {
  assert.equal((await request(d, 'PUT', '/api/config', { nope: 1 })).status, 400);
  assert.equal((await request(d, 'PUT', '/api/config', { batchSize: 'five' })).status, 400);
  const ok = await request(d, 'PUT', '/api/config', { batchSize: 3, animation: 'reduced' });
  assert.equal(ok.status, 200);
  const cfg = JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')) as Record<string, unknown>;
  assert.equal(cfg.batchSize, 3);
  assert.equal(cfg.openBrowser, 'never', 'unrelated keys are kept');
});

test('off stops new batches', async () => {
  await request(d, 'POST', '/off', { session: S });
  await request(d, 'POST', '/turn/start', { session: S, cwd, prompt: 'x' });
  const v = await state();
  assert.equal(v.mode, 'off');
  assert.equal(v.items.filter((i) => i.status === 'pending').length, 0);
});
