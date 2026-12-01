// "I don't know" learn cards and "Learn more" deep dives.
// Bank questions ship with both; generated ones are written lazily and cached.

import path from 'node:path';
import { P, readJSON, writeJSONAtomic } from '../shared/store.js';
import type { LearnResponse, Question } from '../shared/types.js';
import type { Runner } from './generate.js';

const CACHE = () => path.join(P.cache, 'learn.json');

export function sourcesFor(q: Question): string[] {
  const out: string[] = [];
  for (const e of q.evidence ?? []) out.push(`${e.path}:${e.lines}`);
  if (q.origin?.url) out.push(`${q.origin.url}${q.origin.heading ? ` — ${q.origin.heading}` : ''}`);
  if (q.origin?.path) out.push(`${q.origin.path}${q.origin.heading ? ` — ${q.origin.heading}` : ''}`);
  return out;
}

export function copyPrompt(q: Question): string {
  const where = sourcesFor(q);
  return [
    `Explain this concept to me with a small example${where.length ? `, using ${where.join(', ')}` : ''}:`,
    q.learn.summary,
    '',
    `It came up in this question: ${q.prompt}`,
  ].join('\n');
}

function cardPrompt(q: Question): string {
  return [
    'Write a learn card (120 words or fewer) for a learner who does not know the answer to the question below.',
    'Explain what the question is asking and the concept behind it. Do NOT reveal or hint at which option or answer is correct.',
    'Plain prose, no headings.',
    '',
    `QUESTION: ${q.prompt}`,
    `CONCEPT SEED: ${q.learn.summary}`,
  ].join('\n');
}

function deepPrompt(q: Question, depth: number, previous: string): string {
  const key = q.kind === 'mc' ? `Correct option: ${q.options?.[q.answer ?? 0]}` : `Reference answer: ${q.explanation}`;
  const base = [
    `QUESTION: ${q.prompt}`,
    q.kind === 'mc'
      ? `OPTIONS:\n${(q.options ?? []).map((o, i) => `${i}. ${o}`).join('\n')}`
      : `RUBRIC: ${(q.rubric ?? []).join('; ')}`,
    key,
    `EXPLANATION: ${q.explanation}`,
    `CONCEPT SEED: ${q.learn.summary}`,
    `SOURCES: ${sourcesFor(q).join(', ') || 'general knowledge'}`,
  ];
  if (depth === 0) {
    return [
      'Write a deep dive of about 300 words: why the key is right, why each other option is wrong (for multiple choice),',
      'a small concrete example, and the sources. Plain prose with short paragraphs; code in fenced blocks.',
      '',
      ...base,
    ].join('\n');
  }
  return [
    'Go one level deeper on the same concept (about 250 words): internals, edge cases or a worked trade-off that the previous text did not cover.',
    '',
    ...base,
    '',
    'PREVIOUS TEXT:',
    previous,
  ].join('\n');
}

export async function getLearn(
  q: Question,
  kind: 'card' | 'deep',
  depth: number,
  run: Runner | null,
  model: string,
): Promise<LearnResponse> {
  const sources = sourcesFor(q);
  const res = (text: string): LearnResponse => ({ kind, depth, text, sources, prompt: copyPrompt(q) });

  if (kind === 'card' && q.learn.card) return res(q.learn.card);
  if (kind === 'deep' && depth === 0 && q.learn.deepDive) return res(q.learn.deepDive);

  const cache = readJSON<Record<string, string>>(CACHE(), {});
  const key = `${q.id}:${kind}:${depth}`;
  if (cache[key]) return res(cache[key]);

  if (!run) {
    // No model available: fall back to the seed (card) or the explanation (deep).
    return res(kind === 'card' ? q.learn.summary : `${q.explanation}\n\n${q.learn.summary}`);
  }
  let previous = '';
  if (kind === 'deep' && depth > 0) previous = (await getLearn(q, 'deep', depth - 1, run, model)).text;
  const text = (
    await run(kind === 'card' ? cardPrompt(q) : deepPrompt(q, depth, previous), {
      model,
      timeoutMs: 60_000,
      retries: 1,
    })
  ).trim();
  const fresh = readJSON<Record<string, string>>(CACHE(), {});
  fresh[key] = text;
  writeJSONAtomic(CACHE(), fresh);
  return res(text);
}
