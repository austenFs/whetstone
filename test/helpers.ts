import type { Question } from '../src/shared/types.js';
import { DEFAULT_CONFIG } from '../src/shared/store.js';
import type { Config } from '../src/shared/types.js';

let n = 0;

export function makeQuestion(over: Partial<Question> = {}): Question {
  n++;
  return {
    id: `q-${n}`,
    topic: 'databases',
    tier: 1,
    kind: 'mc',
    prompt: `Question ${n}?`,
    options: ['a', 'b', 'c', 'd'],
    answer: 0,
    explanation: 'Because.',
    source: 'bank',
    learn: { summary: 'concept', card: null, deepDive: null },
    ...over,
  };
}

export function config(over: Partial<Config> = {}): Config {
  return structuredClone({ ...DEFAULT_CONFIG, ...over });
}

/** Deterministic RNG (mulberry32). */
export function rng(seed = 42): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
