import { describe, expect, test } from '@jest/globals';
import {
  levelFor,
  ladder,
  pickTier,
  progressFor,
  rankFor,
  snapScore,
  tierForLevel,
  xpFor,
  OVERALL_DIVISOR,
  TOPIC_DIVISOR,
} from '../src/server/levels.js';
import type { Tier } from '../src/shared/types.js';

describe('levels', () => {
  test.each([
    [0, 0],
    [49, 0],
    [50, 1],
    [200, 2],
    [450, 3],
    [5000, 10],
  ])('topic level curve floor(sqrt(xp / 50)): %i xp → Lv %i', (xp, level) => {
    expect(levelFor(xp, TOPIC_DIVISOR)).toBe(level);
  });

  test('Keen Katana thresholds match the design doc', () => {
    expect(levelFor(18_050, TOPIC_DIVISOR)).toBe(19);
    expect(levelFor(18_049, TOPIC_DIVISOR)).toBe(18);
    expect(levelFor(54_150, OVERALL_DIVISOR)).toBe(19);
    expect(rankFor(19).name).toBe('Keen Katana');
    // The rank caps at Keen Katana while levels keep counting.
    expect(rankFor(40)).toMatchObject({ name: 'Keen Katana', level: 40 });
  });

  test('20-rank ladder: 5 blades × 4 sharpness tiers', () => {
    const l = ladder();
    expect(l).toHaveLength(20);
    expect(l[0]?.name).toBe('Dull Knife');
    expect(l[3]?.name).toBe('Keen Knife');
    expect(l[4]?.name).toBe('Dull Dagger');
    expect(l[13]?.name).toBe('Sharp Longsword');
    expect(l[8]?.blade).toBe('Short Sword');
  });

  test('progressFor reports position inside the level', () => {
    const p = progressFor(125, TOPIC_DIVISOR); // level 1: 50..200
    expect(p).toMatchObject({ level: 1, intoLevel: 75, levelSpan: 150, pct: 0.5, label: 'Lv 1 · Sharp Knife' });
    expect(p.next.name).toBe('Razor Knife');
  });

  test('tier bands by level', () => {
    expect([0, 2, 3, 5, 6, 9, 10, 14, 15, 30].map(tierForLevel)).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
  });

  test.each<[Tier, number, Tier]>([
    [3, 0.0, 3],
    [3, 0.69, 3],
    [3, 0.7, 4],
    [3, 0.89, 4],
    [3, 0.9, 2],
    [5, 0.8, 5], // clamped at the top
    [1, 0.95, 1], // clamped at the bottom
  ])('adaptive tier (70%% T, 20%% T+1, 10%% T-1): pickTier(%i, %f) = %i', (tier, roll, expected) => {
    expect(pickTier(tier, roll)).toBe(expected);
  });

  test('xp = tier base × score, halved after a learn card', () => {
    expect(xpFor(1, 1)).toBe(10);
    expect(xpFor(3, 0.75)).toBe(15);
    expect(xpFor(5, 1)).toBe(40);
    expect(xpFor(4, 1, true)).toBe(15);
    expect(xpFor(2, 0)).toBe(0);
  });

  test.each<[unknown, number]>([
    [0.8, 0.75],
    [0.6, 0.5],
    [1.7, 1],
    [-3, 0],
    ['0.25', 0.25],
    ['nope', 0],
  ])('model scores snap to quarters within [0, 1]: %p → %p', (raw, snapped) => {
    expect(snapScore(raw)).toBe(snapped);
  });
});
