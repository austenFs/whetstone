// End-to-end: a real daemon on 127.0.0.1 with a temp WHETSTONE_HOME.
// Tests in this file share one daemon and run in order; later tests build on earlier state.

import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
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

beforeAll(async () => {
  home = tempHome();
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ openBrowser: 'never' }));
  d = await startDaemon(home);
});

afterAll(async () => {
  await stopDaemon(d);
});

const state = async (): Promise<ViewState> => (await request(d, 'GET', `/api/state?s=${S}`)).json() as ViewState;
const pending = (v: ViewState) => v.items.filter((i) => i.status === 'pending');

describe('security', () => {
  test('rejects missing tokens, foreign hosts and cross-site origins', async () => {
    expect((await request(d, 'GET', '/health', undefined, { token: null })).status).toBe(401);
    expect((await request(d, 'GET', '/health', undefined, { token: 'wrong'.padEnd(48, '0') })).status).toBe(401);
    expect((await request(d, 'GET', '/health', undefined, { host: `evil.example:${d.port}` })).status).toBe(403);
    expect((await request(d, 'GET', '/health', undefined, { origin: 'https://evil.example' })).status).toBe(403);
    const ok = await request(d, 'GET', '/health');
    expect(ok.status).toBe(200);
    expect(ok.headers['access-control-allow-origin']).toBeUndefined(); // no CORS
  });

  test('page load with a token sets a strict HttpOnly cookie that authenticates assets', async () => {
    const page = await request(d, 'GET', `/?t=${d.token}`, undefined, { token: null });
    expect(page.status).toBe(200);
    const cookie = String(page.headers['set-cookie']);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(String(page.headers['content-security-policy'])).toMatch(/script-src 'self'/);
    const js = await request(d, 'GET', '/js/app.js', undefined, {
      token: null,
      cookie: cookie.split(';')[0] as string,
    });
    expect(js.status).toBe(200);
    const traversal = await request(d, 'GET', '/static/..%2f..%2fpackage.json');
    expect(traversal.status).toBe(404);
  });
});

describe('quiz flow', () => {
  test('a full turn: on, start, answer, asking, end', async () => {
    expect((await request(d, 'POST', '/session/start', { session: S, cwd })).status).toBe(200);
    expect((await request(d, 'POST', '/turn/start', { session: S, cwd, prompt: 'x' })).status).toBe(200);
    expect((await state()).items).toHaveLength(0); // quiz off: no batch

    await request(d, 'POST', '/on', { session: S, cwd });
    const sessions = JSON.parse(fs.readFileSync(path.join(home, 'sessions.json'), 'utf8')) as {
      sessions: Record<string, { mode: string }>;
    };
    expect(sessions.sessions[S]?.mode).toBe('on'); // mode mirrored for hooks

    await request(d, 'POST', '/turn/start', { session: S, cwd, prompt: 'add a feature' });
    let v = await state();
    expect(v.items).toHaveLength(5);
    expect(v.buddy).toBe('writing');
    for (const item of v.items) {
      // The answer never reaches the browser before submit.
      const q = item.q as unknown as Record<string, unknown>;
      expect(q.answer).toBeUndefined();
      expect(q.explanation).toBeUndefined();
      expect(q.rubric).toBeUndefined();
    }

    const mc = v.items.find((i) => i.q.kind === 'mc');
    expect(mc).toBeDefined();
    const res = (
      await request(d, 'POST', '/api/answer', { session: S, qid: mc!.q.id, choice: 0 })
    ).json() as AnswerResult;
    expect(typeof res.answerIndex).toBe('number');
    expect(res.score).toBe(res.answerIndex === 0 ? 1 : 0);
    const again = await request(d, 'POST', '/api/answer', { session: S, qid: mc!.q.id, choice: 0 });
    expect(again.status).toBe(409); // no double answers
    const badChat = await request(d, 'POST', '/api/learn/chat', { session: S, qid: mc!.q.id, messages: [] });
    expect(badChat.status).toBe(400); // a chat must end with the learner's message

    const other = v.items.find((i) => i.status === 'pending' && i.q.id !== mc!.q.id);
    expect(other).toBeDefined();
    const card = (await request(d, 'POST', '/api/learn', { session: S, qid: other!.q.id, kind: 'card' })).json() as {
      text: string;
    };
    expect(card.text.length).toBeGreaterThan(20); // bank questions ship a learn card
    const revealed = (await request(d, 'POST', '/api/reveal', { session: S, qid: other!.q.id })).json() as AnswerResult;
    expect(revealed.xp).toBe(0);
    expect(revealed.revealed).toBe(true);

    await request(d, 'POST', '/turn/asking', { session: S, reason: 'AskUserQuestion' });
    expect((await state()).buddy).toBe('asking');
    await request(d, 'POST', '/turn/event', { session: S, tool: 'AskUserQuestion' });
    expect((await state()).buddy).toBe('writing');
    await request(d, 'POST', '/turn/end', { session: S, cwd });
    v = await state();
    expect(v.buddy).toBe('idle');
    expect(v.turn.running).toBe(false);
    await request(d, 'POST', '/turn/asking', { session: S, reason: 'idle_prompt' });
    expect((await state()).buddy).toBe('idle'); // idle prompts after Stop do not show "?"

    // Next turn: unanswered questions carry over and lead the batch.
    const unanswered = pending(v).map((i) => i.q.id);
    await request(d, 'POST', '/turn/start', { session: S, cwd, prompt: 'next' });
    v = await state();
    expect(v.items.slice(0, unanswered.length).map((i) => i.q.id)).toEqual(unanswered);
    expect(pending(v)).toHaveLength(5);

    await request(d, 'POST', '/skip', { session: S });
    expect(pending(await state())).toHaveLength(0); // skip clears the batch

    const stats = (await request(d, 'GET', '/api/stats')).json() as StatsResponse;
    expect(stats.totalAnswered).toBe(2);
    expect(stats.ladder).toHaveLength(20);
  });

  test('config: validated writes only', async () => {
    expect((await request(d, 'PUT', '/api/config', { nope: 1 })).status).toBe(400);
    expect((await request(d, 'PUT', '/api/config', { batchSize: 'five' })).status).toBe(400);
    const ok = await request(d, 'PUT', '/api/config', { batchSize: 3, animation: 'reduced' });
    expect(ok.status).toBe(200);
    const cfg = JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')) as Record<string, unknown>;
    expect(cfg.batchSize).toBe(3);
    expect(cfg.openBrowser).toBe('never'); // unrelated keys are kept
  });

  test('skip one question, then refresh the batch with new topic settings', async () => {
    await request(d, 'POST', '/turn/start', { session: S, cwd, prompt: 'more' });
    let v = await state();
    const before = pending(v);
    expect(before.length).toBeGreaterThan(1);

    const first = before[0]!.q.id;
    expect((await request(d, 'POST', '/api/skip-question', { session: S, qid: first })).status).toBe(200);
    v = await state();
    expect(pending(v).map((i) => i.q.id)).not.toContain(first);
    expect(pending(v)).toHaveLength(before.length - 1);
    expect((await request(d, 'POST', '/api/skip-question', { session: S, qid: first })).status).toBe(404);

    // Open the learn card on the current question: Refresh still replaces it.
    const current = pending(v)[0]!.q.id;
    expect((await request(d, 'POST', '/api/learn', { session: S, qid: current, kind: 'card' })).status).toBe(200);

    // Only databases on, then refresh: every unanswered question is replaced with a databases one.
    const cfg = (await request(d, 'GET', '/api/config')).json() as {
      topics: Record<string, { freeTextRatio: number }>;
    };
    const topics = Object.fromEntries(
      Object.entries(cfg.topics).map(([name, t]) => [name, { ...t, enabled: name === 'databases' }]),
    );
    expect((await request(d, 'PUT', '/api/config', { topics })).status).toBe(200);
    const refreshed = (await request(d, 'POST', '/api/refresh', { session: S })).json() as { added: number };
    expect(refreshed.added).toBeGreaterThan(0);
    v = await state();
    expect(new Set(pending(v).map((i) => i.q.topic))).toEqual(new Set(['databases']));
    expect(v.items.map((i) => i.q.id)).not.toContain(current); // the question on screen was replaced
  });

  test('off stops new batches but keeps unanswered questions', async () => {
    const queued = pending(await state()).map((i) => i.q.id);
    await request(d, 'POST', '/off', { session: S });
    await request(d, 'POST', '/turn/start', { session: S, cwd, prompt: 'x' });
    const v = await state();
    expect(v.mode).toBe('off');
    expect(pending(v).map((i) => i.q.id)).toEqual(queued); // no new batch was added
    expect((await request(d, 'POST', '/api/refresh', { session: S })).status).toBe(409); // nothing to refresh while off
  });
});
