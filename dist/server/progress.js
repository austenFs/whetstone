// progress.json: XP per topic, answered log, Leitner review boxes, streak, flags.
import fs from 'node:fs';
import path from 'node:path';
import { P, readJSON, writeJSONAtomic, todayStr, log } from '../shared/store.js';
import { levelFor, progressFor, rankFor, xpFor, TOPIC_DIVISOR, OVERALL_DIVISOR } from './levels.js';
export const PROGRESS_VERSION = 1;
export const ANSWERED_CAP = 5000;
export const BOX1_DELAY = 2; // batches
export const BOX2_DELAY = 6;
export function emptyProgress() {
    return {
        version: PROGRESS_VERSION,
        xp: {},
        answered: [],
        review: {},
        streak: { count: 0, last: null },
        flagged: [],
        batches: 0,
        genCalls: { day: todayStr(), n: 0 },
    };
}
export function migrate(raw) {
    const base = emptyProgress();
    if (!raw || typeof raw !== 'object')
        return base;
    return {
        ...base,
        ...raw,
        version: PROGRESS_VERSION,
        streak: { ...base.streak, ...(raw.streak ?? {}) },
        genCalls: { ...base.genCalls, ...(raw.genCalls ?? {}) },
    };
}
export function loadProgress(file = P.progress) {
    return migrate(readJSON(file, null));
}
/** Atomic save plus one backup copy per day (last 7 kept). */
export function saveProgress(p, file = P.progress) {
    writeJSONAtomic(file, p);
    try {
        fs.mkdirSync(P.backups, { recursive: true });
        const bak = path.join(P.backups, `progress-${todayStr()}.json`);
        if (!fs.existsSync(bak)) {
            fs.copyFileSync(file, bak);
            const old = fs
                .readdirSync(P.backups)
                .filter((f) => f.startsWith('progress-'))
                .sort()
                .slice(0, -7);
            for (const f of old)
                fs.rmSync(path.join(P.backups, f), { force: true });
        }
    }
    catch (e) {
        log('daemon', 'backup failed', e);
    }
}
export function totalXp(p) {
    return Object.values(p.xp).reduce((a, b) => a + b, 0);
}
export function overallProgress(p) {
    return progressFor(totalXp(p), OVERALL_DIVISOR);
}
export function topicLevel(p, topic) {
    return levelFor(p.xp[topic] ?? 0, TOPIC_DIVISOR);
}
function yesterday(day) {
    const d = new Date(`${day}T12:00:00`);
    d.setDate(d.getDate() - 1);
    return todayStr(d);
}
export function touchStreak(p, now = new Date()) {
    const today = todayStr(now);
    if (p.streak.last === today)
        return;
    p.streak.count = p.streak.last === yesterday(today) ? p.streak.count + 1 : 1;
    p.streak.last = today;
}
/** Streak as displayed: 0 if the last answered day is older than yesterday. */
export function currentStreak(p, now = new Date()) {
    const today = todayStr(now);
    if (p.streak.last === today || p.streak.last === yesterday(today))
        return p.streak.count;
    return 0;
}
/** Leitner update. A miss (score < 0.5) goes to box 1; hits move up and graduate after box 2. */
export function updateReview(p, qid, score, forceReview = false) {
    const entry = p.review[qid];
    const hit = score >= 0.5 && !forceReview;
    if (!hit) {
        p.review[qid] = { box: 1, due: p.batches + BOX1_DELAY };
    }
    else if (entry?.box === 1) {
        p.review[qid] = { box: 2, due: p.batches + BOX2_DELAY };
    }
    else if (entry?.box === 2) {
        delete p.review[qid];
    }
}
/** Apply one graded answer. Wrong answers never remove XP or levels. */
export function recordAnswer(p, q, score, opts = {}) {
    const now = opts.now ?? new Date();
    const beforeOverall = levelFor(totalXp(p), OVERALL_DIVISOR);
    const beforeTopic = topicLevel(p, q.topic);
    const xp = opts.revealed ? 0 : xpFor(q.tier, score, opts.afterLearnCard);
    p.xp[q.topic] = (p.xp[q.topic] ?? 0) + xp;
    p.answered.push({ qid: q.id, ts: now.getTime(), topic: q.topic, tier: q.tier, score: opts.revealed ? 0 : score });
    if (p.answered.length > ANSWERED_CAP)
        p.answered.splice(0, p.answered.length - ANSWERED_CAP);
    updateReview(p, q.id, opts.revealed ? 0 : score, Boolean(opts.afterLearnCard || opts.revealed));
    touchStreak(p, now);
    const afterOverall = levelFor(totalXp(p), OVERALL_DIVISOR);
    const afterTopic = topicLevel(p, q.topic);
    return {
        xp,
        rankUp: afterOverall > beforeOverall ? rankFor(afterOverall) : null,
        topicLevelUp: afterTopic > beforeTopic ? { topic: q.topic, level: afterTopic, rank: rankFor(afterTopic).name } : null,
    };
}
/** Daily cap on headless generation calls. Returns false when the cap is reached. */
export function takeGenerationBudget(p, cap, n = 1) {
    const today = todayStr();
    if (p.genCalls.day !== today)
        p.genCalls = { day: today, n: 0 };
    if (p.genCalls.n + n > cap)
        return false;
    p.genCalls.n += n;
    return true;
}
