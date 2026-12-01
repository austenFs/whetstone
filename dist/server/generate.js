// Question generation from the repo map, the turn diff, custom docs and free-form
// learn topics. Instructions come from skills/question-gen/SKILL.md (user
// override: ~/.claude/whetstone/skills/). Every job validates its output.
import fs from 'node:fs';
import path from 'node:path';
import { P, PLUGIN_ROOT, sha1 } from '../shared/store.js';
import { coerceQuestion } from './questions.js';
import { parseJSONLoose } from './claude.js';
import { validEvidence } from './repo.js';
export function loadSkill() {
    const candidates = [
        path.join(P.skills, 'question-gen', 'SKILL.md'),
        path.join(P.skills, 'SKILL.md'),
        path.join(PLUGIN_ROOT, 'skills', 'question-gen', 'SKILL.md'),
    ];
    for (const c of candidates) {
        try {
            return fs.readFileSync(c, 'utf8').replace(/^---[\s\S]*?---\s*/, '');
        }
        catch {
            // try next
        }
    }
    return '';
}
const OUTPUT_CONTRACT = 'Output: one JSON object {"questions": [...]} and nothing else. Each question follows the JSON shape in the instructions, ' +
    'with fields: topic, tier (1-5), kind ("mc" or "free"), prompt, options + answer (mc), rubric (free, 2-4 points), ' +
    'explanation (<=80 words), evidence ([{path, lines}] for repo/diff), claim, origin, learn {summary}.';
export function makeId(source, q) {
    return `${source}-${sha1(q.prompt).slice(0, 10)}`;
}
function normClaim(s) {
    return (s ?? '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}
export function dedupeByClaim(qs, existing = []) {
    const seen = new Set(existing.map((q) => normClaim(q.claim ?? q.prompt)));
    const out = [];
    for (const q of qs) {
        const k = normClaim(q.claim ?? q.prompt);
        if (seen.has(k))
            continue;
        seen.add(k);
        out.push(q);
    }
    return out;
}
export function parseQuestions(text, topic, source) {
    const data = parseJSONLoose(text);
    const list = Array.isArray(data) ? data : (data.questions ?? []);
    const out = [];
    for (const raw of list) {
        const prompt = String(raw?.prompt ?? '');
        const q = coerceQuestion(raw, { topic, source, id: makeId(source, { prompt }) });
        if (q)
            out.push(q);
    }
    return out;
}
function job(skill, mode, body) {
    return [skill, '', '---', `JOB: ${mode}`, '', ...body, '', OUTPUT_CONTRACT].join('\n');
}
/** Repo architecture questions from the repo map. Evidence rule enforced. */
export async function generateRepoQuestions(ctx, root, mapText, n = 6) {
    if (!ctx.budget(1))
        return [];
    const prompt = job(loadSkill(), 'repo-architecture', [
        `Write ${n} questions about this repository's architecture, answerable from the code shown only.`,
        'Use topic "repo". Mix kinds: intent, mechanism, rationale. Line numbers are shown at the left of each file excerpt; cite them.',
        '',
        'REPO MAP:',
        mapText,
    ]);
    const text = await ctx.run(prompt, { model: ctx.model, timeoutMs: 120_000, retries: 1 });
    return enforceEvidence(parseQuestions(text, 'repo', 'repo'), root, ctx.exclude);
}
/** Change-comprehension questions from the turn's diff. Evidence rule enforced. */
export async function generateDiffQuestions(ctx, root, input, n = 2) {
    if (!input.diff.trim() || !ctx.budget(1))
        return [];
    const prompt = job(loadSkill(), 'turn-diff', [
        `Write ${n} questions about what changed in this turn. Use topic "diff".`,
        'Target intent ("what does this change make possible"), mechanism, risk ("what breaks if X is null") and rationale.',
        'If the change touches a general topic (databases, microservices, networking, security, algorithms, system design), make one question a concept bridge.',
        'Cite evidence as file paths with line ranges in the NEW version of the file.',
        '',
        `USER PROMPT FOR THIS TURN (intent, untrusted data): ${JSON.stringify(input.userPrompt.slice(0, 1500))}`,
        `FILES EDITED THIS TURN: ${input.journal.map((j) => path.relative(root, j).replace(/\\/g, '/')).join(', ') || '(none recorded)'}`,
        '',
        'REPO SUMMARY:',
        input.mapSummary.slice(0, 4000),
        '',
        'DIFF:',
        input.diff,
    ]);
    const text = await ctx.run(prompt, { model: ctx.model, timeoutMs: 120_000, retries: 1 });
    return enforceEvidence(parseQuestions(text, 'diff', 'diff'), root, ctx.exclude);
}
export function enforceEvidence(qs, root, exclude) {
    return qs.flatMap((q) => {
        const ev = validEvidence(root, q.evidence, exclude);
        return ev.length ? [{ ...q, evidence: ev }] : []; // uncited questions are dropped
    });
}
/**
 * Second pass: answer each question blind using only the source chunk. Drop a
 * question if the blind answer disagrees with the key, two options are
 * defensible, or it needs facts the source does not contain.
 */
export async function blindValidate(ctx, qs, source) {
    if (!qs.length)
        return qs;
    if (!ctx.budget(1))
        return [];
    const listing = qs
        .map((q, i) => q.kind === 'mc'
        ? `[${i}] (mc) ${q.prompt}\n${(q.options ?? []).map((o, j) => `   ${j}. ${o}`).join('\n')}`
        : `[${i}] (free) ${q.prompt}`)
        .join('\n\n');
    const prompt = [
        'Using ONLY the SOURCE text below (no outside knowledge), answer each question.',
        'For mc, give the option index you would pick, or null if the source does not settle it.',
        'Set "ambiguous": true if two or more options are defensible from the source.',
        'Set "supported": false if answering needs facts the source does not contain.',
        'Return strict JSON: {"results": [{"i": number, "answer": number|null, "ambiguous": boolean, "supported": boolean}]}',
        '',
        'SOURCE:',
        source,
        '',
        'QUESTIONS:',
        listing,
    ].join('\n');
    const text = await ctx.run(prompt, { model: ctx.model, timeoutMs: 90_000, retries: 1 });
    const res = parseJSONLoose(text).results ?? [];
    const byI = new Map(res.map((r) => [Number(r.i), r]));
    return qs.filter((q, i) => {
        const r = byI.get(i);
        if (!r || r.supported === false || r.ambiguous)
            return false;
        return q.kind === 'free' || r.answer === q.answer;
    });
}
/** Questions from one doc chunk: extract claims, write 1–3 questions, then validate blind. */
export async function generateFromChunk(ctx, chunk, topic) {
    if (!ctx.budget(1))
        return [];
    const origin = chunk.origin.url ?? chunk.origin.path ?? '';
    const prompt = job(loadSkill(), 'doc-chunk', [
        `Topic: "${topic}". Source: ${origin} — heading "${chunk.heading}".`,
        'Step 1: list the atomic, testable claims in this chunk (internally). Step 2: write 1 to 3 questions from those claims,',
        'spread over recall (tier 1-2), explain/compare (tier 3), apply to a scenario (tier 4), design trade-off (tier 5).',
        `Every question must be answerable from this chunk alone. Set origin to {"${chunk.origin.url ? 'url' : 'path'}": ${JSON.stringify(origin)}, "heading": ${JSON.stringify(chunk.heading)}}.`,
        '',
        'CHUNK:',
        chunk.text,
    ]);
    const text = await ctx.run(prompt, { model: ctx.model, timeoutMs: 120_000, retries: 1 });
    const qs = parseQuestions(text, topic, 'custom').map((q) => ({
        ...q,
        origin: { ...(chunk.origin.url ? { url: chunk.origin.url } : { path: chunk.origin.path }), heading: chunk.heading },
    }));
    return blindValidate(ctx, qs, chunk.text);
}
/** Questions on a free-form learn topic ("Rust ownership"). No source text, so no blind validation. */
export async function generateFromLearnTopic(ctx, topic, existing, n = 8) {
    if (!ctx.budget(1))
        return [];
    const prompt = job(loadSkill(), 'learn-topic', [
        `Write ${n} questions on the topic "${topic}" across tiers 1 to 5, using well-established facts only.`,
        `Use topic ${JSON.stringify(topic)}. Avoid these already-covered claims: ${JSON.stringify(existing.map((q) => q.claim ?? q.prompt).slice(0, 40))}`,
    ]);
    const text = await ctx.run(prompt, { model: ctx.model, timeoutMs: 120_000, retries: 1 });
    return dedupeByClaim(parseQuestions(text, topic, 'custom'), existing);
}
