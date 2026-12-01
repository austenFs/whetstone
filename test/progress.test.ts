import { describe, expect, test } from '@jest/globals';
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

describe('recordAnswer', () => {
  test('wrong answers cost nothing and enter review box 1', () => {
    const p = emptyProgress();
    p.xp.databases = 100;
    const q = makeQuestion({ topic: 'databases', tier: 2 });
    const out = recordAnswer(p, q, 0);
    expect(out.xp).toBe(0);
    expect(p.xp.databases).toBe(100);
    expect(p.review[q.id]).toEqual({ box: 1, due: p.batches + 2 });
  });

  test('Leitner: box 1 → box 2 → graduate; a miss resets to box 1', () => {
    const p = emptyProgress();
    const q = makeQuestion();
    recordAnswer(p, q, 0);
    expect(p.review[q.id]?.box).toBe(1);
    p.batches = 5;
    recordAnswer(p, q, 1);
    expect(p.review[q.id]).toEqual({ box: 2, due: 11 });
    recordAnswer(p, q, 0);
    expect(p.review[q.id]).toEqual({ box: 1, due: 7 });
    recordAnswer(p, q, 1);
    recordAnswer(p, q, 1);
    expect(p.review[q.id]).toBeUndefined(); // graduated
  });

  test("a correct answer to a never-missed question doesn't enter review", () => {
    const p = emptyProgress();
    const q = makeQuestion();
    recordAnswer(p, q, 1);
    expect(p.review[q.id]).toBeUndefined();
  });

  test('learn card: half XP and the question joins review either way', () => {
    const p = emptyProgress();
    const q = makeQuestion({ tier: 3 });
    const out = recordAnswer(p, q, 1, { afterLearnCard: true });
    expect(out.xp).toBe(10);
    expect(p.review[q.id]?.box).toBe(1);
  });

  test('revealed answers give 0 XP and record score 0', () => {
    const p = emptyProgress();
    const q = makeQuestion();
    const out = recordAnswer(p, q, 1, { revealed: true });
    expect(out.xp).toBe(0);
    expect(p.answered[0]?.score).toBe(0);
    expect(p.review[q.id]?.box).toBe(1);
  });

  test('overall rank up and topic level up are reported separately', () => {
    const p = emptyProgress();
    p.xp.algorithms = 140; // topic Lv 1, overall Lv 0 (needs 150)
    const out = recordAnswer(p, makeQuestion({ topic: 'algorithms', tier: 1 }), 1);
    expect(out.rankUp?.name).toBe('Sharp Knife');
    expect(out.topicLevelUp).toBeNull(); // the topic stays Lv 1 at 150 XP

    const p2 = emptyProgress();
    p2.xp.networking = 45;
    const out2 = recordAnswer(p2, makeQuestion({ topic: 'networking', tier: 1 }), 1);
    expect(out2.topicLevelUp).toEqual({ topic: 'networking', level: 1, rank: 'Sharp Knife' });
    expect(out2.rankUp).toBeNull();
  });

  test('answered log is capped', () => {
    const p = emptyProgress();
    const q = makeQuestion();
    for (let i = 0; i < ANSWERED_CAP + 10; i++) recordAnswer(p, q, 1);
    expect(p.answered).toHaveLength(ANSWERED_CAP);
  });
});

describe('streaks', () => {
  test('streak counts consecutive days', () => {
    const p = emptyProgress();
    touchStreak(p, new Date('2026-11-01T10:00:00'));
    touchStreak(p, new Date('2026-11-01T22:00:00'));
    expect(p.streak.count).toBe(1);
    touchStreak(p, new Date('2026-11-02T09:00:00'));
    expect(p.streak.count).toBe(2);
    expect(currentStreak(p, new Date('2026-11-03T09:00:00'))).toBe(2); // still alive the next day
    expect(currentStreak(p, new Date('2026-11-05T09:00:00'))).toBe(0); // broken after a missed day
    touchStreak(p, new Date('2026-11-05T09:00:00'));
    expect(p.streak.count).toBe(1);
  });
});

describe('migrate and budgets', () => {
  test('migrate fills missing fields and keeps data', () => {
    const p = migrate({ xp: { databases: 7 } } as never);
    expect(p.version).toBe(1);
    expect(p.xp.databases).toBe(7);
    expect(p.review).toEqual({});
    expect(p.streak.count).toBe(0);
  });

  test('daily generation cap', () => {
    const p = emptyProgress();
    expect(takeGenerationBudget(p, 2)).toBe(true);
    expect(takeGenerationBudget(p, 2)).toBe(true);
    expect(takeGenerationBudget(p, 2)).toBe(false);
  });
});
