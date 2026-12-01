// Smaller pure units: exclusions, evidence, HTML cleaning, chunking, config patches, question schema.

import { describe, expect, test } from '@jest/globals';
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

describe('repo', () => {
  test.each([
    ['.env', true],
    ['config/.env.production', true],
    ['certs/server.pem', true],
    ['secrets/db.txt', true],
    ['app/secrets/x.json', true],
    ['src/environment.ts', false],
    ['src/secretsManager.ts', false],
  ])('secret paths are excluded before any model call: %s → %p', (file, excluded) => {
    expect(isExcluded(file, EXCLUDE)).toBe(excluded);
  });

  test('tree text is depth-limited', () => {
    const t = treeText(['a.ts', 'src/b.ts', 'src/x/y/z/deep.ts', 'src/x/y/z/deeper.ts'], 3);
    expect(t).toMatch(/src\/x\/y\/ \(2 more files\)/);
    expect(t).toMatch(/src\/b\.ts/);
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
    expect(ev).toEqual([
      { path: 'src/a.ts', lines: '1-2' },
      { path: 'src/a.ts', lines: '2-4' },
    ]);
    const kept = enforceEvidence(
      [makeQuestion({ evidence: [{ path: 'src/a.ts', lines: '1' }] }), makeQuestion()],
      root,
      EXCLUDE,
    );
    expect(kept).toHaveLength(1); // uncited questions are dropped
  });
});

describe('sources', () => {
  test('htmlToText keeps the article and drops nav, footer, scripts and "next steps"', () => {
    const html = `<html><body><nav>Menu</nav><main><h1>What is Kafka?</h1><p>Kafka is a log &amp; more.</p>
    <script>alert(1)</script><h2>How does Kafka work?</h2><ul><li>Partitions</li></ul>
    <h2>Next steps</h2><p>Sign up now</p></main><footer>©</footer></body></html>`;
    const t = htmlToText(html);
    expect(t).toMatch(/# What is Kafka\?/);
    expect(t).toMatch(/Kafka is a log & more\./);
    expect(t).toMatch(/- Partitions/);
    expect(t).not.toMatch(/Menu|alert|Sign up|©/);
  });

  test('decodeEntities handles named and numeric entities', () => {
    expect(decodeEntities('&lt;a&gt; &#39;x&#39; &#x41;')).toBe("<a> 'x' A");
  });

  test('chunks stay within ~300–800 words and hash deterministically', () => {
    const para = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
    const text = ['# A', para(120), '# B', para(250), '# C', para(1500), '# D', para(40)].join('\n\n');
    const chunks = chunkText(text, { url: 'https://example.com' });
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    for (const c of chunks.slice(0, -1)) {
      const words = c.text.split(/\s+/).filter(Boolean).length;
      expect({ heading: c.heading, inRange: words >= 150 && words <= 1000 }).toEqual({
        heading: c.heading,
        inRange: true,
      });
    }
    expect(chunkText(text, { url: 'https://example.com' }).map((c) => c.hash)).toEqual(chunks.map((c) => c.hash));
    expect(chunks[0]?.origin.url).toBe('https://example.com');
  });
});

describe('config patches', () => {
  test.each<[string, unknown]>([
    ['unknown keys', { evil: true }],
    ['a bad enum value', { animation: 'wild' }],
    ['a non-http source url', { sources: [{ topic: 'x', url: 'file:///etc/passwd' }] }],
    ['a shell-ish model name', { models: { generate: 'haiku; rm -rf /', grade: 'x' } }],
  ])('rejects %s', (_label, patch) => {
    expect(() => sanitizeConfigPatch(patch)).toThrow(ConfigError);
  });

  test('clamps numbers and keeps valid values', () => {
    expect(sanitizeConfigPatch({ batchSize: 99, animation: 'off' })).toEqual({ batchSize: 20, animation: 'off' });
  });
});

describe('questions', () => {
  test('schema: bans "all of the above", checks answer range and rubric size', () => {
    expect(questionProblems(makeQuestion())).toEqual([]);
    expect(questionProblems(makeQuestion({ options: ['a', 'b', 'All of the above'] }))).not.toHaveLength(0);
    expect(questionProblems(makeQuestion({ answer: 4 }))).not.toHaveLength(0);
    expect(questionProblems(makeQuestion({ kind: 'free', rubric: ['only one'] }))).not.toHaveLength(0);
  });

  test('toPublic strips the answer and explanation', () => {
    const pub = toPublic(makeQuestion()) as unknown as Record<string, unknown>;
    expect(pub.answer).toBeUndefined();
    expect(pub.explanation).toBeUndefined();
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
    expect(qs).toHaveLength(2);
    expect(qs[1]?.tier).toBe(2); // an out-of-range tier falls back
    expect(dedupeByClaim(qs)).toHaveLength(1);
    expect(coerceQuestion(null, { topic: 't', source: 'custom', id: 'x' })).toBeNull();
  });

  test('the bundled bank loads and every question is valid', () => {
    const bank = loadBank(path.resolve('bank'));
    expect(bank.length).toBeGreaterThanOrEqual(48);
    // Keyed by id so a failure names the broken question.
    const problems = Object.fromEntries(bank.map((q) => [q.id, questionProblems(q)]));
    expect(problems).toEqual(Object.fromEntries(bank.map((q) => [q.id, []])));
    const topics = [...new Set(bank.map((q) => q.topic))];
    expect(topics).toEqual(
      expect.arrayContaining(['databases', 'microservices', 'algorithms', 'networking', 'system-design', 'security']),
    );
  });
});
