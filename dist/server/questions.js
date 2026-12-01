// Question schema validation, public projection and the question pool.
import fs from 'node:fs';
import path from 'node:path';
import { PLUGIN_ROOT, log } from '../shared/store.js';
export const BANK_DIR = path.join(PLUGIN_ROOT, 'bank');
const BANNED_OPTION = /^(all|none) of the above\.?$/i;
/** Returns a list of problems; empty means the question is valid. */
export function questionProblems(q) {
    const out = [];
    if (typeof q !== 'object' || q === null)
        return ['not an object'];
    const o = q;
    const s = (k) => typeof o[k] === 'string' && o[k].trim().length > 0;
    if (!s('id'))
        out.push('id missing');
    if (!s('topic'))
        out.push('topic missing');
    if (!s('prompt'))
        out.push('prompt missing');
    if (!s('explanation'))
        out.push('explanation missing');
    if (![1, 2, 3, 4, 5].includes(o.tier))
        out.push('tier must be 1..5');
    if (o.kind === 'mc') {
        const opts = o.options;
        if (!Array.isArray(opts) ||
            opts.length < 2 ||
            opts.length > 6 ||
            !opts.every((x) => typeof x === 'string' && x.trim()))
            out.push('mc needs 2..6 string options');
        else {
            if (opts.some((x) => BANNED_OPTION.test(x.trim())))
                out.push('no "all/none of the above"');
            if (new Set(opts.map((x) => x.trim().toLowerCase())).size !== opts.length)
                out.push('duplicate options');
        }
        if (!Number.isInteger(o.answer) ||
            o.answer < 0 ||
            o.answer >= (opts?.length ?? 0))
            out.push('answer index out of range');
    }
    else if (o.kind === 'free') {
        const r = o.rubric;
        if (!Array.isArray(r) || r.length < 2 || r.length > 4 || !r.every((x) => typeof x === 'string' && x.trim()))
            out.push('free text needs a rubric of 2..4 points');
    }
    else
        out.push('kind must be mc or free');
    if (typeof o.explanation === 'string' && o.explanation.split(/\s+/).length > 80)
        out.push('explanation over 80 words');
    const learn = o.learn;
    if (!learn || typeof learn.summary !== 'string')
        out.push('learn.summary missing');
    return out;
}
export function isValidQuestion(q) {
    return questionProblems(q).length === 0;
}
/** Normalise loosely-typed model output into a Question, or null. */
export function coerceQuestion(raw, defaults) {
    if (typeof raw !== 'object' || raw === null)
        return null;
    const o = raw;
    const kind = o.kind === 'free' ? 'free' : 'mc';
    const tierNum = Math.round(Number(o.tier));
    const tier = (tierNum >= 1 && tierNum <= 5 ? tierNum : 2);
    const learnRaw = (o.learn ?? {});
    const evidence = Array.isArray(o.evidence)
        ? o.evidence
            .map((e) => e)
            .filter((e) => typeof e?.path === 'string')
            .map((e) => ({ path: String(e.path).replace(/\\/g, '/'), lines: String(e.lines ?? '') }))
        : undefined;
    const q = {
        id: defaults.id,
        topic: typeof o.topic === 'string' && o.topic ? o.topic : defaults.topic,
        tier,
        kind,
        prompt: String(o.prompt ?? '').trim(),
        explanation: String(o.explanation ?? '').trim(),
        source: defaults.source,
        learn: {
            summary: String(learnRaw.summary ?? o.claim ?? '').trim() || String(o.explanation ?? '').slice(0, 200),
            card: typeof learnRaw.card === 'string' ? learnRaw.card : null,
            deepDive: typeof learnRaw.deepDive === 'string' ? learnRaw.deepDive : null,
        },
    };
    if (kind === 'mc') {
        q.options = Array.isArray(o.options) ? o.options.map((x) => String(x)) : [];
        q.answer = Number(o.answer);
    }
    else {
        q.rubric = Array.isArray(o.rubric) ? o.rubric.map((x) => String(x)) : [];
    }
    if (evidence?.length)
        q.evidence = evidence;
    if (typeof o.claim === 'string')
        q.claim = o.claim;
    if (o.origin && typeof o.origin === 'object')
        q.origin = o.origin;
    return isValidQuestion(q) ? q : null;
}
export function toPublic(q) {
    const pub = {
        id: q.id,
        topic: q.topic,
        tier: q.tier,
        kind: q.kind,
        prompt: q.prompt,
        source: q.source,
    };
    if (q.kind === 'mc' && q.options)
        pub.options = [...q.options];
    return pub;
}
export function evidenceList(q) {
    return q.evidence ?? [];
}
/** Load every bank/*.json file. Invalid questions are logged and skipped. */
export function loadBank(dir = BANK_DIR) {
    const out = [];
    let files = [];
    try {
        files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
    }
    catch {
        return out;
    }
    for (const f of files) {
        try {
            const data = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
            for (const raw of data.questions) {
                const q = { ...raw, source: 'bank', topic: raw.topic ?? data.topic };
                const problems = questionProblems(q);
                if (problems.length)
                    log('daemon', `bank ${f}: ${q.id ?? '?'} skipped: ${problems.join('; ')}`);
                else
                    out.push(q);
            }
        }
        catch (e) {
            log('daemon', `bank ${f} unreadable`, e);
        }
    }
    return out;
}
/** All questions known to the daemon, by id. Generated ones are merged in as they arrive. */
export class QuestionPool {
    byId = new Map();
    constructor(initial = []) {
        this.addAll(initial);
    }
    addAll(qs) {
        for (const q of qs)
            this.byId.set(q.id, q);
    }
    remove(id) {
        this.byId.delete(id);
    }
    get(id) {
        return this.byId.get(id);
    }
    all() {
        return [...this.byId.values()];
    }
    bySource(source) {
        return this.all().filter((q) => q.source === source);
    }
}
