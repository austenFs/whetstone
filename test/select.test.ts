import { describe, expect, test } from '@jest/globals';
import { selectQuestions, weightedPick, enabledTopics } from '../src/server/select.js';
import type { SelectInput } from '../src/server/select.js';
import { emptyProgress } from '../src/server/progress.js';
import { config, makeQuestion, rng } from './helpers.js';
import type { Question, Tier } from '../src/shared/types.js';

function bank(): Question[] {
  const out: Question[] = [];
  for (const topic of ['databases', 'algorithms', 'networking']) {
    for (let tier = 1; tier <= 5; tier++) {
      for (let k = 0; k < 4; k++)
        out.push(makeQuestion({ topic, tier: tier as Tier, kind: k % 2 ? 'free' : 'mc', rubric: ['a', 'b'] }));
    }
  }
  return out;
}

/** selectQuestions with neutral defaults, so each test states only what it varies. */
function select(over: Partial<SelectInput> = {}): Question[] {
  return selectQuestions({
    progress: emptyProgress(),
    config: config(),
    pool: bank(),
    repoQuestions: [],
    carried: 0,
    exclude: new Set(),
    rng: rng(),
    ...over,
  });
}

describe('selectQuestions', () => {
  test('fills the batch to batchSize with repo slots first', () => {
    const repo = [1, 2, 3].map(() => makeQuestion({ topic: 'repo', source: 'repo' }));
    const picks = select({ repoQuestions: repo, rng: rng(1) });
    expect(picks).toHaveLength(5);
    expect(picks.filter((q) => q.source === 'repo')).toHaveLength(2);
    expect(new Set(picks.map((q) => q.id)).size).toBe(5); // no duplicates
  });

  test('carried questions take slots first', () => {
    expect(select({ carried: 3, rng: rng(2) })).toHaveLength(2);
    expect(select({ carried: 7, rng: rng(2) })).toHaveLength(0);
  });

  test('due review questions come before new topic picks', () => {
    const pool = bank();
    const p = emptyProgress();
    p.batches = 10;
    const due = pool[7] as Question;
    const notDue = pool[8] as Question;
    p.review[due.id] = { box: 1, due: 9 };
    p.review[notDue.id] = { box: 1, due: 20 };
    const picks = select({ progress: p, config: config({ batchSize: 1 }), pool, rng: rng(3) });
    expect(picks.map((q) => q.id)).toEqual([due.id]);
  });

  test('flagged and excluded questions are never picked; disabled topics are skipped', () => {
    const pool = bank();
    const p = emptyProgress();
    const cfg = config({ batchSize: 50 });
    cfg.topics = { ...cfg.topics, networking: { enabled: false, freeTextRatio: 0 } };
    p.flagged = pool
      .filter((q) => q.topic === 'databases')
      .slice(0, 10)
      .map((q) => q.id);
    const excluded = new Set([pool[15]?.id as string]);
    const picks = select({ progress: p, config: cfg, pool, exclude: excluded, rng: rng(4) });
    for (const q of picks) {
      expect(p.flagged).not.toContain(q.id);
      expect(excluded.has(q.id)).toBe(false);
      expect(q.topic).not.toBe('networking');
    }
  });

  test('difficulty follows topic level', () => {
    const pool = bank();
    const p = emptyProgress();
    p.xp.databases = 50 * 12 * 12; // Lv 12 → tier 4
    p.xp.algorithms = 50 * 12 * 12;
    const cfg = config({ batchSize: 1, diffQuestions: 0 });
    cfg.topics = { ...cfg.topics, networking: { enabled: false, freeTextRatio: 0 } };
    const r = rng(5);
    const tiers: number[] = [];
    for (let i = 0; i < 200; i++) {
      const [q] = select({ progress: p, config: cfg, pool, rng: r });
      if (q) tiers.push(q.tier);
    }
    const atT = tiers.filter((t) => t === 4).length / tiers.length;
    expect(atT).toBeGreaterThan(0.5); // most picks at tier 4
    expect(Math.min(...tiers)).toBeGreaterThanOrEqual(3);
    expect(Math.max(...tiers)).toBeLessThanOrEqual(5);
  });

  test('free text ratio steers the format mix', () => {
    const pool = bank();
    const cfg = config({ batchSize: 1, diffQuestions: 0 });
    cfg.topics = {
      databases: { enabled: true, freeTextRatio: 1 },
      algorithms: { enabled: false, freeTextRatio: 0 },
      networking: { enabled: false, freeTextRatio: 0 },
    };
    const r = rng(6);
    let free = 0;
    for (let i = 0; i < 100; i++) {
      const [q] = select({ config: cfg, pool, rng: r });
      if (q?.kind === 'free') free++;
    }
    expect(free).toBeGreaterThan(60); // mostly free text
  });
});

describe('helpers', () => {
  test('weightedPick ignores non-positive weights', () => {
    expect(weightedPick(['a', 'b'], (x) => (x === 'a' ? 0 : 1), rng(7))).toBe('b');
    expect(weightedPick(['a'], () => 0, rng(7))).toBeUndefined();
  });

  test('repo and diff are not regular topics', () => {
    const pool = [makeQuestion({ topic: 'repo', source: 'repo' }), makeQuestion({ topic: 'databases' })];
    expect(enabledTopics(config(), pool)).toEqual(['databases']);
  });
});
