import { test } from 'node:test';
import assert from 'node:assert/strict';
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

test('topic level curve: floor(sqrt(xp / 50))', () => {
  assert.equal(levelFor(0, TOPIC_DIVISOR), 0);
  assert.equal(levelFor(49, TOPIC_DIVISOR), 0);
  assert.equal(levelFor(50, TOPIC_DIVISOR), 1);
  assert.equal(levelFor(200, TOPIC_DIVISOR), 2);
  assert.equal(levelFor(450, TOPIC_DIVISOR), 3);
  assert.equal(levelFor(5000, TOPIC_DIVISOR), 10);
});

test('Keen Katana thresholds match the design doc', () => {
  assert.equal(levelFor(18_050, TOPIC_DIVISOR), 19);
  assert.equal(levelFor(18_049, TOPIC_DIVISOR), 18);
  assert.equal(levelFor(54_150, OVERALL_DIVISOR), 19);
  assert.equal(rankFor(19).name, 'Keen Katana');
  assert.equal(rankFor(40).name, 'Keen Katana', 'rank caps at Keen Katana while levels keep counting');
  assert.equal(rankFor(40).level, 40);
});

test('20-rank ladder: 5 blades × 4 sharpness tiers', () => {
  const l = ladder();
  assert.equal(l.length, 20);
  assert.equal(l[0]?.name, 'Dull Knife');
  assert.equal(l[3]?.name, 'Keen Knife');
  assert.equal(l[4]?.name, 'Dull Dagger');
  assert.equal(l[13]?.name, 'Sharp Longsword');
  assert.equal(l[8]?.blade, 'Short Sword');
});

test('progressFor reports position inside the level', () => {
  const p = progressFor(125, TOPIC_DIVISOR); // level 1: 50..200
  assert.equal(p.level, 1);
  assert.equal(p.intoLevel, 75);
  assert.equal(p.levelSpan, 150);
  assert.equal(p.pct, 0.5);
  assert.equal(p.label, 'Lv 1 · Sharp Knife');
  assert.equal(p.next.name, 'Razor Knife');
});

test('tier bands by level', () => {
  assert.deepEqual([0, 2, 3, 5, 6, 9, 10, 14, 15, 30].map(tierForLevel), [1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
});

test('adaptive tier: 70% at T, 20% at T+1, 10% at T-1, clamped', () => {
  assert.equal(pickTier(3, 0.0), 3);
  assert.equal(pickTier(3, 0.69), 3);
  assert.equal(pickTier(3, 0.7), 4);
  assert.equal(pickTier(3, 0.89), 4);
  assert.equal(pickTier(3, 0.9), 2);
  assert.equal(pickTier(5, 0.8), 5);
  assert.equal(pickTier(1, 0.95), 1);
});

test('xp = tier base × score, halved after a learn card', () => {
  assert.equal(xpFor(1, 1), 10);
  assert.equal(xpFor(3, 0.75), 15);
  assert.equal(xpFor(5, 1), 40);
  assert.equal(xpFor(4, 1, true), 15);
  assert.equal(xpFor(2, 0), 0);
});

test('model scores snap to quarters within [0, 1]', () => {
  assert.equal(snapScore(0.8), 0.75);
  assert.equal(snapScore(0.6), 0.5);
  assert.equal(snapScore(1.7), 1);
  assert.equal(snapScore(-3), 0);
  assert.equal(snapScore('0.25'), 0.25);
  assert.equal(snapScore('nope'), 0);
});
