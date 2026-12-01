// Smaller pure units: exclusions, evidence, HTML cleaning, chunking, config patches, question schema.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isExcluded, treeText, validEvidence } from '../src/server/repo.js';
import { chunkText, htmlToText, decodeEntities } from '../src/server/sources.js';
import { sanitizeConfigPatch, ConfigError } from '../src/server/config-patch.js';
import { coerceQuestion, questionProblems, toPublic, loadBank } from '../src/server/questions.js';
import { dedupeByClaim, enforceEvidence, parseQuestions } from '../src/server/generate.js';
import { DEFAULT_CONFIG } from '../src/shared/store.js';
import { makeQuestion } from './helpers.js';

const EXCLUDE = DEFAULT_CONFIG.exclude;

test('secret paths are excluded before any model call', () => {
  assert.ok(isExcluded('.env', EXCLUDE));
  assert.ok(isExcluded('config/.env.production', EXCLUDE));
  assert.ok(isExcluded('certs/server.pem', EXCLUDE));
  assert.ok(isExcluded('secrets/db.txt', EXCLUDE));
  assert.ok(isExcluded('app/secrets/x.json', EXCLUDE));
  assert.ok(!isExcluded('src/environment.ts', EXCLUDE));
  assert.ok(!isExcluded('src/secretsManager.ts', EXCLUDE));
});

test('tree text is depth-limited', () => {
  const t = treeText(['a.ts', 'src/b.ts', 'src/x/y/z/deep.ts', 'src/x/y/z/deeper.ts'], 3);
  assert.match(t, /src\/x\/y\/ \(2 more files\)/);
  assert.match(t, /src\/b\.ts/);
});

test('evidence must name a real file and a plausible line range', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whetstone-ev-'));
  fs.mkdirSync(path.join(root, 'src'));
  fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'one\ntwo\nthree\n');
  fs.writeFileSync(path.join(root, '.env'), 'SECRET=1\n');
  const ev = validEvidence(
    root,
    [
      { path: 'src/a.ts', lines: '1-2' },
      { path: './src/a.ts', lines: '2-99' },
      { path: 'src/missing.ts', lines: '1-2' },
      { path: '.env', lines: '1' },
      { path: '../outside.ts', lines: '1' },
      { path: 'src/a.ts', lines: 'ten' },
    ],
    EXCLUDE,
  );
  assert.deepEqual(ev, [
    { path: 'src/a.ts', lines: '1-2' },
    { path: 'src/a.ts', lines: '2-4' },
  ]);
  const kept = enforceEvidence(
    [makeQuestion({ evidence: [{ path: 'src/a.ts', lines: '1' }] }), makeQuestion()],
    root,
    EXCLUDE,
  );
  assert.equal(kept.length, 1, 'uncited questions are dropped');
});

test('htmlToText keeps the article and drops nav, footer, scripts and "next steps"', () => {
  const html = `<html><body><nav>Menu</nav><main><h1>What is Kafka?</h1><p>Kafka is a log &amp; more.</p>
    <script>alert(1)</script><h2>How does Kafka work?</h2><ul><li>Partitions</li></ul>
    <h2>Next steps</h2><p>Sign up now</p></main><footer>©</footer></body></html>`;
  const t = htmlToText(html);
  assert.match(t, /# What is Kafka\?/);
  assert.match(t, /Kafka is a log & more\./);
  assert.match(t, /- Partitions/);
  assert.doesNotMatch(t, /Menu|alert|Sign up|©/);
  assert.equal(decodeEntities('&lt;a&gt; &#39;x&#39; &#x41;'), "<a> 'x' A");
});

test('chunks stay within ~300–800 words and hash deterministically', () => {
  const para = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
  const text = ['# A', para(120), '# B', para(250), '# C', para(1500), '# D', para(40)].join('\n\n');
  const chunks = chunkText(text, { url: 'https://example.com' });
  assert.ok(chunks.length >= 3);
  for (const c of chunks.slice(0, -1)) {
    const words = c.text.split(/\s+/).filter(Boolean).length;
    assert.ok(words >= 150 && words <= 1000, `chunk ${c.heading} has ${words} words`);
  }
  assert.deepEqual(
    chunkText(text, { url: 'https://example.com' }).map((c) => c.hash),
    chunks.map((c) => c.hash),
  );
  assert.equal(chunks[0]?.origin.url, 'https://example.com');
});

test('config patches reject unknown keys and bad values', () => {
  assert.throws(() => sanitizeConfigPatch({ evil: true }), ConfigError);
  assert.throws(() => sanitizeConfigPatch({ animation: 'wild' }), ConfigError);
  assert.throws(() => sanitizeConfigPatch({ sources: [{ topic: 'x', url: 'file:///etc/passwd' }] }), ConfigError);
  assert.throws(() => sanitizeConfigPatch({ models: { generate: 'haiku; rm -rf /', grade: 'x' } }), ConfigError);
  assert.deepEqual(sanitizeConfigPatch({ batchSize: 99, animation: 'off' }), { batchSize: 20, animation: 'off' });
});

test('question schema: bans "all of the above", checks answer range and rubric size', () => {
  assert.deepEqual(questionProblems(makeQuestion()), []);
  assert.ok(questionProblems(makeQuestion({ options: ['a', 'b', 'All of the above'] })).length);
  assert.ok(questionProblems(makeQuestion({ answer: 4 })).length);
  assert.ok(questionProblems(makeQuestion({ kind: 'free', rubric: ['only one'] })).length);
  const pub = toPublic(makeQuestion()) as unknown as Record<string, unknown>;
  assert.equal(pub.answer, undefined);
  assert.equal(pub.explanation, undefined);
});

test('model output is coerced, validated and deduplicated by claim', () => {
  const text = JSON.stringify({
    questions: [
      {
        tier: 2,
        kind: 'mc',
        prompt: 'P1?',
        options: ['a', 'b', 'c', 'd'],
        answer: 1,
        explanation: 'e',
        claim: 'Kafka orders per partition',
        learn: { summary: 's' },
      },
      {
        tier: 9,
        kind: 'mc',
        prompt: 'P2?',
        options: ['a', 'b', 'c', 'd'],
        answer: 1,
        explanation: 'e',
        claim: 'kafka ORDERS per partition!',
        learn: { summary: 's' },
      },
      { kind: 'mc', prompt: 'bad', options: ['a'], answer: 3, explanation: 'e' },
    ],
  });
  const qs = parseQuestions(text, 'kafka', 'custom');
  assert.equal(qs.length, 2);
  assert.equal(qs[1]?.tier, 2, 'out-of-range tier falls back');
  assert.equal(dedupeByClaim(qs).length, 1);
  assert.equal(coerceQuestion(null, { topic: 't', source: 'custom', id: 'x' }), null);
});

test('the bundled bank loads and every question is valid', () => {
  const bank = loadBank(path.resolve('bank'));
  assert.ok(bank.length >= 48);
  for (const q of bank) assert.deepEqual(questionProblems(q), [], q.id);
  const topics = new Set(bank.map((q) => q.topic));
  for (const t of ['databases', 'microservices', 'algorithms', 'networking', 'system-design', 'security'])
    assert.ok(topics.has(t), t);
});
