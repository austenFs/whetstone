import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyProgress,
  recordAnswer,
  touchStreak,
  currentStreak,
  migrate,
  takeGenerationBudget,
  ANSWERED_CAP,
} from '../src/server/progress.js';
import { makeQuestion } from './helpers.js';

test('wrong answers cost nothing and enter review box 1', () => {
  const p = emptyProgress();
  p.xp.databases = 100;
  const q = makeQuestion({ topic: 'databases', tier: 2 });
  const out = recordAnswer(p, q, 0);
  assert.equal(out.xp, 0);
  assert.equal(p.xp.databases, 100);
  assert.deepEqual(p.review[q.id], { box: 1, due: p.batches + 2 });
});

test('Leitner: box 1 → box 2 → graduate; a miss resets to box 1', () => {
  const p = emptyProgress();
  const q = makeQuestion();
  recordAnswer(p, q, 0);
  assert.equal(p.review[q.id]?.box, 1);
  p.batches = 5;
  recordAnswer(p, q, 1);
  assert.deepEqual(p.review[q.id], { box: 2, due: 11 });
  recordAnswer(p, q, 0);
  assert.deepEqual(p.review[q.id], { box: 1, due: 7 });
  recordAnswer(p, q, 1);
  recordAnswer(p, q, 1);
  assert.equal(p.review[q.id], undefined, 'graduated');
});

test("a correct answer to a never-missed question doesn't enter review", () => {
  const p = emptyProgress();
  const q = makeQuestion();
  recordAnswer(p, q, 1);
  assert.equal(p.review[q.id], undefined);
});

test('learn card: half XP and the question joins review either way', () => {
  const p = emptyProgress();
  const q = makeQuestion({ tier: 3 });
  const out = recordAnswer(p, q, 1, { afterLearnCard: true });
  assert.equal(out.xp, 10);
  assert.equal(p.review[q.id]?.box, 1);
});

test('revealed answers give 0 XP and record score 0', () => {
  const p = emptyProgress();
  const q = makeQuestion();
  const out = recordAnswer(p, q, 1, { revealed: true });
  assert.equal(out.xp, 0);
  assert.equal(p.answered[0]?.score, 0);
  assert.equal(p.review[q.id]?.box, 1);
});

test('overall rank up and topic level up are reported separately', () => {
  const p = emptyProgress();
  p.xp.algorithms = 140; // topic Lv 1, overall Lv 0 (needs 150)
  const out = recordAnswer(p, makeQuestion({ topic: 'algorithms', tier: 1 }), 1);
  assert.equal(out.rankUp?.name, 'Sharp Knife');
  assert.equal(out.topicLevelUp, null, 'topic stays Lv 1 at 150 XP');

  const p2 = emptyProgress();
  p2.xp.networking = 45;
  const out2 = recordAnswer(p2, makeQuestion({ topic: 'networking', tier: 1 }), 1);
  assert.deepEqual(out2.topicLevelUp, { topic: 'networking', level: 1, rank: 'Sharp Knife' });
  assert.equal(out2.rankUp, null);
});

test('answered log is capped', () => {
  const p = emptyProgress();
  const q = makeQuestion();
  for (let i = 0; i < ANSWERED_CAP + 10; i++) recordAnswer(p, q, 1);
  assert.equal(p.answered.length, ANSWERED_CAP);
});

test('streak counts consecutive days', () => {
  const p = emptyProgress();
  touchStreak(p, new Date('2026-11-01T10:00:00'));
  touchStreak(p, new Date('2026-11-01T22:00:00'));
  assert.equal(p.streak.count, 1);
  touchStreak(p, new Date('2026-11-02T09:00:00'));
  assert.equal(p.streak.count, 2);
  assert.equal(currentStreak(p, new Date('2026-11-03T09:00:00')), 2, 'still alive the next day');
  assert.equal(currentStreak(p, new Date('2026-11-05T09:00:00')), 0, 'broken after a missed day');
  touchStreak(p, new Date('2026-11-05T09:00:00'));
  assert.equal(p.streak.count, 1);
});

test('migrate fills missing fields and keeps data', () => {
  const p = migrate({ xp: { databases: 7 } } as never);
  assert.equal(p.version, 1);
  assert.equal(p.xp.databases, 7);
  assert.deepEqual(p.review, {});
  assert.equal(p.streak.count, 0);
});

test('daily generation cap', () => {
  const p = emptyProgress();
  assert.equal(takeGenerationBudget(p, 2), true);
  assert.equal(takeGenerationBudget(p, 2), true);
  assert.equal(takeGenerationBudget(p, 2), false);
});
