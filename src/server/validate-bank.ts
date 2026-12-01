#!/usr/bin/env node
// Lint the bundled question bank: schema, unique ids, learn content, tier spread.
// Usage: npm run validate:bank

import fs from 'node:fs';
import path from 'node:path';
import { BANK_DIR, questionProblems } from './questions.js';

let errors = 0;
const ids = new Set<string>();
const summary: string[] = [];

for (const f of fs
  .readdirSync(BANK_DIR)
  .filter((x) => x.endsWith('.json'))
  .sort()) {
  const data = JSON.parse(fs.readFileSync(path.join(BANK_DIR, f), 'utf8')) as {
    topic: string;
    questions: Record<string, unknown>[];
  };
  const tiers = [0, 0, 0, 0, 0];
  let free = 0;
  for (const q of data.questions) {
    const full = { ...q, source: 'bank', topic: q.topic ?? data.topic };
    const problems = questionProblems(full);
    const learn = q.learn as { card?: unknown; deepDive?: unknown } | undefined;
    if (typeof learn?.card !== 'string') problems.push('bank questions ship a learn.card');
    if (typeof learn?.deepDive !== 'string') problems.push('bank questions ship a learn.deepDive');
    if (typeof learn?.card === 'string' && learn.card.split(/\s+/).length > 120)
      problems.push('learn.card over 120 words');
    if (ids.has(String(q.id))) problems.push('duplicate id');
    ids.add(String(q.id));
    if (problems.length) {
      errors++;
      console.error(`${f} ${String(q.id)}: ${problems.join('; ')}`);
    }
    const t = Number(q.tier);
    if (t >= 1 && t <= 5) tiers[t - 1]!++;
    if (q.kind === 'free') free++;
  }
  summary.push(
    `${data.topic.padEnd(15)} ${String(data.questions.length).padStart(3)} questions  tiers ${tiers.join('/')}  free ${free}`,
  );
}

console.log(summary.join('\n'));
if (errors) {
  console.error(`\n${errors} invalid question(s)`);
  process.exit(1);
}
console.log('\nbank OK');
