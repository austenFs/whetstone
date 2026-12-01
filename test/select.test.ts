import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectQuestions, weightedPick, enabledTopics } from '../src/server/select.js';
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

test('fills the batch to batchSize with repo slots first', () => {
  const pool = bank();
  const repo = [
    makeQuestion({ topic: 'repo', source: 'repo' }),
    makeQuestion({ topic: 'repo', source: 'repo' }),
    makeQuestion({ topic: 'repo', source: 'repo' }),
  ];
  const picks = selectQuestions({
    progress: emptyProgress(),
    config: config(),
    pool,
    repoQuestions: repo,
    carried: 0,
    exclude: new Set(),
    rng: rng(1),
  });
  assert.equal(picks.length, 5);
  assert.equal(picks.filter((q) => q.source === 'repo').length, 2);
  assert.equal(new Set(picks.map((q) => q.id)).size, 5, 'no duplicates');
});

test('carried questions take slots first', () => {
  const picks = selectQuestions({
    progress: emptyProgress(),
    config: config(),
    pool: bank(),
    repoQuestions: [],
    carried: 3,
    exclude: new Set(),
    rng: rng(2),
  });
  assert.equal(picks.length, 2);
  const none = selectQuestions({
    progress: emptyProgress(),
    config: config(),
    pool: bank(),
    repoQuestions: [],
    carried: 7,
    exclude: new Set(),
    rng: rng(2),
  });
  assert.equal(none.length, 0);
});

test('due review questions come before new topic picks', () => {
  const pool = bank();
  const p = emptyProgress();
  p.batches = 10;
  const due = pool[7] as Question;
  const notDue = pool[8] as Question;
  p.review[due.id] = { box: 1, due: 9 };
  p.review[notDue.id] = { box: 1, due: 20 };
  const picks = selectQuestions({
    progress: p,
    config: config({ batchSize: 1 }),
    pool,
    repoQuestions: [],
    carried: 0,
    exclude: new Set(),
    rng: rng(3),
  });
  assert.deepEqual(
    picks.map((q) => q.id),
    [due.id],
  );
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
  const picks = selectQuestions({
    progress: p,
    config: cfg,
    pool,
    repoQuestions: [],
    carried: 0,
    exclude: excluded,
    rng: rng(4),
  });
  for (const q of picks) {
    assert.ok(!p.flagged.includes(q.id));
    assert.ok(!excluded.has(q.id));
    assert.notEqual(q.topic, 'networking');
  }
});

test('difficulty follows topic level', () => {
  const pool = bank();
  const p = emptyProgress();
  p.xp.databases = 50 * 12 * 12; // Lv 12 → tier 4
  p.xp.algorithms = 50 * 12 * 12;
  const cfg = config({ batchSize: 1, diffQuestions: 0 });
  cfg.topics = { ...cfg.topics, networking: { enabled: false, freeTextRatio: 0 } };
  const tiers: number[] = [];
  const r = rng(5);
  for (let i = 0; i < 200; i++) {
    const [q] = selectQuestions({
      progress: p,
      config: cfg,
      pool,
      repoQuestions: [],
      carried: 0,
      exclude: new Set(),
      rng: r,
    });
    if (q) tiers.push(q.tier);
  }
  const atT = tiers.filter((t) => t === 4).length / tiers.length;
  assert.ok(atT > 0.5, `expected most picks at tier 4, got ${atT}`);
  assert.ok(tiers.every((t) => t >= 3 && t <= 5));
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
    const [q] = selectQuestions({
      progress: emptyProgress(),
      config: cfg,
      pool,
      repoQuestions: [],
      carried: 0,
      exclude: new Set(),
      rng: r,
    });
    if (q?.kind === 'free') free++;
  }
  assert.ok(free > 60, `expected mostly free text, got ${free}`);
});

test('weightedPick ignores non-positive weights', () => {
  assert.equal(
    weightedPick(['a', 'b'], (x) => (x === 'a' ? 0 : 1), rng(7)),
    'b',
  );
  assert.equal(
    weightedPick(['a'], () => 0, rng(7)),
    undefined,
  );
});

test('repo and diff are not regular topics', () => {
  const pool = [makeQuestion({ topic: 'repo', source: 'repo' }), makeQuestion({ topic: 'databases' })];
  assert.deepEqual(enabledTopics(config(), pool), ['databases']);
});
