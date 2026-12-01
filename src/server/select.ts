// Per-turn question selection. Pure apart from the injectable RNG.
//
// Order of filling: carried unanswered items, then repo slots, then topic slots.
// Topic slots take due review questions first, then weighted picks that favour
// the weakest topics, at an adaptive tier.

import type { Config, Question, Tier } from '../shared/types.js';
import type { Progress } from './progress.js';
import { topicLevel } from './progress.js';
import { pickTier, tierForLevel } from './levels.js';

export type Rng = () => number;

export interface SelectInput {
  progress: Progress;
  config: Config;
  pool: Question[];
  /** Repo-architecture questions for the session's repo. */
  repoQuestions: Question[];
  /** Number of unanswered items already carried into this batch. */
  carried: number;
  /** Question ids already in the batch (carried) — never picked twice. */
  exclude: Set<string>;
  rng?: Rng;
}

const NON_TOPIC = new Set(['repo', 'diff']);

export function enabledTopics(config: Config, pool: Question[]): string[] {
  const inPool = new Set(pool.filter((q) => q.source === 'bank' || q.source === 'custom').map((q) => q.topic));
  return [...inPool].filter((t) => !NON_TOPIC.has(t) && config.topics[t]?.enabled !== false);
}

/** Weighted random choice; weights <= 0 are never chosen. */
export function weightedPick<T>(items: T[], weight: (t: T) => number, rng: Rng): T | undefined {
  const ws = items.map((i) => Math.max(0, weight(i)));
  const total = ws.reduce((a, b) => a + b, 0);
  if (total <= 0) return undefined;
  let r = rng() * total;
  for (let i = 0; i < items.length; i++) {
    r -= ws[i] as number;
    if (r < 0) return items[i];
  }
  return items[items.length - 1];
}

function recentAccuracy(p: Progress, topic: string): number | null {
  const recent = p.answered.filter((a) => a.topic === topic).slice(-20);
  if (!recent.length) return null;
  return recent.reduce((a, b) => a + b.score, 0) / recent.length;
}

/** Weakest topics weigh more: lower level and lower recent accuracy. */
export function topicWeight(p: Progress, topic: string, config: Config): number {
  const level = topicLevel(p, topic);
  const acc = recentAccuracy(p, topic);
  const custom = config.sources.find((s) => s.topic === topic)?.weight ?? 1;
  return (1 / (1 + level)) * (acc === null ? 1.2 : 1.5 - acc) * custom;
}

function bestScores(p: Progress): Map<string, { score: number; ts: number }> {
  const m = new Map<string, { score: number; ts: number }>();
  for (const a of p.answered) {
    const prev = m.get(a.qid);
    m.set(a.qid, { score: Math.max(prev?.score ?? 0, a.score), ts: a.ts });
  }
  return m;
}

/** Pick one question in a topic near the target tier, preferring unseen ones and the configured format mix. */
export function pickInTopic(
  topic: string,
  target: Tier,
  pool: Question[],
  p: Progress,
  config: Config,
  exclude: Set<string>,
  rng: Rng,
): Question | undefined {
  const flagged = new Set(p.flagged);
  const seen = bestScores(p);
  const all = pool.filter((q) => q.topic === topic && !exclude.has(q.id) && !flagged.has(q.id) && !p.review[q.id]);
  if (!all.length) return undefined;
  // Prefer fresh questions at the closest available tier; fall back to seen ones.
  const fresh = all.filter((q) => (seen.get(q.id)?.score ?? 0) < 0.75);
  const base = fresh.length ? fresh : all;
  const closest = Math.min(...base.map((q) => Math.abs(q.tier - target)));
  const cands = base.filter((q) => Math.abs(q.tier - target) === closest);

  const ratio = config.topics[topic]?.freeTextRatio ?? 0;
  const wantKind = rng() < ratio ? 'free' : 'mc';

  const score = (q: Question): number => {
    const s = seen.get(q.id);
    let w = 1;
    w *= q.kind === wantKind ? 1 : 0.35;
    if (s) w *= s.score >= 0.75 ? 0.05 : 0.4; // mastered questions rarely return
    return w;
  };
  return weightedPick(cands, score, rng);
}

/** Returns the new questions to add to a batch (carried items are kept by the caller). */
export function selectQuestions(input: SelectInput): Question[] {
  const { progress: p, config, pool, repoQuestions, exclude } = input;
  const rng = input.rng ?? Math.random;
  const picks: Question[] = [];
  const taken = new Set(exclude);
  const take = (q: Question) => {
    picks.push(q);
    taken.add(q.id);
  };

  let free = Math.max(0, config.batchSize - input.carried);
  if (free === 0) return picks;

  // Repo slots: up to diffQuestions, from repo questions not yet answered well.
  if (config.topics.repo?.enabled !== false) {
    const seen = bestScores(p);
    const flagged = new Set(p.flagged);
    const repoSlots = Math.min(config.diffQuestions, free);
    const fresh = repoQuestions.filter(
      (q) => !taken.has(q.id) && !flagged.has(q.id) && (seen.get(q.id)?.score ?? 0) < 0.75,
    );
    for (let i = 0; i < repoSlots && fresh.length; i++) {
      const q = fresh.splice(Math.floor(rng() * fresh.length), 1)[0];
      if (q) take(q);
    }
    free -= picks.length;
  }

  const topics = enabledTopics(config, pool);
  const byId = new Map(pool.map((q) => [q.id, q] as const));

  // Due reviews fill topic slots first, oldest due first.
  const due = Object.entries(p.review)
    .filter(([id, r]) => r.due <= p.batches && !taken.has(id))
    .sort((a, b) => a[1].due - b[1].due)
    .map(([id]) => byId.get(id))
    .filter((q): q is Question => !!q && (topics.includes(q.topic) || q.source === 'repo' || q.source === 'diff'));
  while (free > 0 && due.length) {
    take(due.shift() as Question);
    free--;
  }

  // Weighted topic picks.
  let guard = 0;
  while (free > 0 && topics.length && guard++ < 50) {
    const topic = weightedPick(topics, (t) => topicWeight(p, t, config), rng);
    if (!topic) break;
    const tier = pickTier(tierForLevel(topicLevel(p, topic)), rng());
    const q = pickInTopic(topic, tier, pool, p, config, taken, rng);
    if (q) {
      take(q);
      free--;
    } else {
      topics.splice(topics.indexOf(topic), 1); // topic exhausted for this batch
    }
  }
  return picks;
}
