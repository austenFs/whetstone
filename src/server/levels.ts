// XP, levels, the 20-rank blade ladder and adaptive tiers. Pure functions.

import type { LevelProgress, RankInfo, Tier } from '../shared/types.js';

export const TIER_BASE: Record<Tier, number> = { 1: 10, 2: 15, 3: 20, 4: 30, 5: 40 };
export const BLADES = ['Knife', 'Dagger', 'Short Sword', 'Longsword', 'Katana'] as const;
export const EDGES = ['Dull', 'Sharp', 'Razor', 'Keen'] as const;
export const TOPIC_DIVISOR = 50;
export const OVERALL_DIVISOR = 150;
export const MAX_RANK_LEVEL = BLADES.length * EDGES.length - 1; // 19

/** level = floor(sqrt(xp / divisor)) */
export function levelFor(xp: number, divisor: number): number {
  return Math.floor(Math.sqrt(Math.max(0, xp) / divisor));
}

export function xpForLevel(level: number, divisor: number): number {
  return level * level * divisor;
}

export function rankFor(level: number): RankInfo {
  const l = Math.min(Math.max(0, level), MAX_RANK_LEVEL);
  const bladeIndex = Math.floor(l / EDGES.length);
  const edgeIndex = l % EDGES.length;
  const blade = BLADES[bladeIndex] as string;
  const edge = EDGES[edgeIndex] as string;
  return { level, name: `${edge} ${blade}`, blade, edge, bladeIndex, edgeIndex };
}

export function ladder(): RankInfo[] {
  return Array.from({ length: MAX_RANK_LEVEL + 1 }, (_, i) => rankFor(i));
}

export function progressFor(xp: number, divisor: number): LevelProgress {
  const level = levelFor(xp, divisor);
  const lo = xpForLevel(level, divisor);
  const hi = xpForLevel(level + 1, divisor);
  const rank = rankFor(level);
  return {
    xp,
    level,
    rank,
    next: rankFor(level + 1),
    intoLevel: xp - lo,
    levelSpan: hi - lo,
    pct: hi > lo ? (xp - lo) / (hi - lo) : 0,
    label: `Lv ${level} · ${rank.name}`,
  };
}

/** Tier used for a topic at a given level. */
export function tierForLevel(level: number): Tier {
  if (level <= 2) return 1;
  if (level <= 5) return 2;
  if (level <= 9) return 3;
  if (level <= 14) return 4;
  return 5;
}

/** Adaptive difficulty: 70% at T, 20% at T+1 (max 5), 10% at T-1 (min 1). */
export function pickTier(base: Tier, rnd: number = Math.random()): Tier {
  if (rnd < 0.7) return base;
  if (rnd < 0.9) return Math.min(5, base + 1) as Tier;
  return Math.max(1, base - 1) as Tier;
}

/** XP per answer = tier base × score, halved when answered after a learn card. */
export function xpFor(tier: Tier, score: number, afterLearnCard = false): number {
  const raw = TIER_BASE[tier] * Math.max(0, Math.min(1, score));
  return Math.round(afterLearnCard ? raw / 2 : raw);
}

/** Snap a model-produced score to the nearest quarter in [0, 1]. */
export function snapScore(score: unknown): number {
  const n = typeof score === 'number' ? score : Number(score);
  if (!Number.isFinite(n)) return 0;
  return Math.round(Math.max(0, Math.min(1, n)) * 4) / 4;
}
