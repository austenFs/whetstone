// The daemon's state machine: sessions, turns, batches, answers, buddy state and
// background generation. HTTP routing lives in routes.ts; this file has no
// knowledge of requests or responses beyond the SSE broadcast callback.
import path from 'node:path';
import fs from 'node:fs';
import { P, loadConfig, log, readJSON, writeJSONAtomic, todayStr } from '../shared/store.js';
import { QuestionPool, evidenceList, loadBank, toPublic } from './questions.js';
import { loadProgress, saveProgress, recordAnswer, overallProgress, currentStreak, takeGenerationBudget, } from './progress.js';
import { selectQuestions } from './select.js';
import { ladder, progressFor, TOPIC_DIVISOR } from './levels.js';
import { gradeFreeText } from './grader.js';
import { runClaude, claudeAvailable } from './claude.js';
import { buildRepoMap, buildTurnDiff, gitRoot, headSha, repoId } from './repo.js';
import { generateDiffQuestions, generateFromChunk, generateFromLearnTopic, generateRepoQuestions, dedupeByClaim, } from './generate.js';
import { chunkText, fetchUrlText, readPathSources } from './sources.js';
import { getLearn, learnChat, sanitizeChat } from './learn.js';
const IDLE_PROMPT_TYPES = new Set(['idle_prompt', 'auth_success']);
const QUEUES = () => path.join(P.home, 'queues.json');
const repoDir = (root) => path.join(P.repos, repoId(root));
const CUSTOM = () => path.join(P.custom, 'questions.json');
export class Daemon {
    broadcast;
    openTab;
    tabCount;
    pool;
    progress;
    sessions = new Map();
    claudeOk = false;
    lastActivity = Date.now();
    repoMaps = new Map();
    repoBusy = new Set();
    customBusy = false;
    saveTimer = null;
    constructor(broadcast, openTab, tabCount) {
        this.broadcast = broadcast;
        this.openTab = openTab;
        this.tabCount = tabCount;
        this.pool = new QuestionPool(loadBank());
        this.progress = loadProgress();
        this.loadGenerated();
        this.restoreSessions();
    }
    async init() {
        this.claudeOk = await claudeAvailable();
        if (!this.claudeOk)
            log('daemon', '`claude` CLI not found; generation off, free text uses self-grade');
        void this.syncCustom();
    }
    // ---------- persistence ----------
    loadGenerated() {
        try {
            for (const dir of fs.readdirSync(P.repos)) {
                const rc = readJSON(path.join(P.repos, dir, 'questions.json'), null);
                if (rc)
                    this.pool.addAll(rc.questions);
                const dc = readJSON(path.join(P.repos, dir, 'diff.json'), []);
                this.pool.addAll(dc);
            }
        }
        catch {
            // no repos yet
        }
        this.pool.addAll(Object.values(readJSON(CUSTOM(), null)?.questions ?? {}));
    }
    restoreSessions() {
        const sf = readJSON(P.sessions, { sessions: {} });
        const qf = readJSON(QUEUES(), { sessions: {} });
        for (const rec of Object.values(sf.sessions)) {
            const q = qf.sessions[rec.id];
            this.sessions.set(rec.id, {
                ...rec,
                buddy: 'idle',
                buddySince: Date.now(),
                turn: q?.turn ? { ...q.turn, running: false } : this.emptyTurn(),
                items: (q?.items ?? []).filter((i) => this.pool.get(i.q.id)),
                generating: { diff: false, repo: false },
            });
        }
    }
    emptyTurn() {
        return { n: 0, running: false, startedAt: null, finishedAt: null, prompt: '', journal: [], lastToolAt: 0 };
    }
    /** sessions.json is read by hooks, so it is written immediately. */
    saveSessions() {
        const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
        const out = { sessions: {} };
        for (const s of this.sessions.values()) {
            if (s.lastSeen < weekAgo && s.mode === 'off')
                continue;
            out.sessions[s.id] = {
                id: s.id,
                cwd: s.cwd,
                root: s.root,
                mode: s.mode,
                lastSeen: s.lastSeen,
                closed: s.closed,
                openedTab: s.openedTab,
            };
        }
        writeJSONAtomic(P.sessions, out);
    }
    scheduleSave() {
        if (this.saveTimer)
            return;
        this.saveTimer = setTimeout(() => {
            this.saveTimer = null;
            this.flush();
        }, 250);
    }
    flush() {
        try {
            const qf = { sessions: {} };
            for (const s of this.sessions.values())
                qf.sessions[s.id] = { turn: s.turn, items: s.items };
            writeJSONAtomic(QUEUES(), qf);
            saveProgress(this.progress);
        }
        catch (e) {
            log('daemon', 'save failed', e);
        }
    }
    // ---------- sessions ----------
    configFor(s) {
        return loadConfig(s?.root ?? null);
    }
    session(id, cwd) {
        let s = this.sessions.get(id);
        if (!s) {
            const dir = cwd ?? process.cwd();
            s = {
                id,
                cwd: dir,
                root: gitRoot(dir),
                mode: 'off',
                lastSeen: Date.now(),
                closed: false,
                openedTab: false,
                buddy: 'idle',
                buddySince: Date.now(),
                turn: this.emptyTurn(),
                items: [],
                generating: { diff: false, repo: false },
            };
            this.sessions.set(id, s);
        }
        else if (cwd && cwd !== s.cwd) {
            s.cwd = cwd;
            s.root = gitRoot(cwd);
        }
        s.lastSeen = Date.now();
        s.closed = false;
        this.lastActivity = Date.now();
        return s;
    }
    /** Most recently seen session, optionally limited to one cwd. Used by the CLI, which has no session id. */
    latestSession(cwd, onlyOn = false) {
        const norm = (p) => path.resolve(p).toLowerCase();
        let best = null;
        for (const s of this.sessions.values()) {
            if (cwd && norm(s.cwd) !== norm(cwd))
                continue;
            if (onlyOn && s.mode !== 'on')
                continue;
            if (!best || s.lastSeen > best.lastSeen)
                best = s;
        }
        return best;
    }
    /** The session a tab shows when it has not pinned one: latest active "on" session. */
    activeSessionId() {
        return (this.latestSession(undefined, true) ?? this.latestSession())?.id ?? null;
    }
    setBuddy(s, b) {
        if (s.buddy !== b) {
            s.buddy = b;
            s.buddySince = Date.now();
        }
    }
    sessionStart(id, cwd) {
        const s = this.session(id, cwd);
        this.setBuddy(s, 'idle');
        this.saveSessions();
        if (s.root)
            this.ensureRepoMap(s.root);
        this.broadcast(s.id);
    }
    sessionEnd(id) {
        const s = this.sessions.get(id);
        if (!s)
            return;
        s.closed = true;
        s.turn.running = false;
        this.setBuddy(s, 'idle');
        this.saveSessions();
        this.scheduleSave();
        this.broadcast(s.id);
    }
    setMode(id, mode, cwd) {
        const s = this.session(id, cwd);
        s.mode = mode;
        if (mode === 'off') {
            s.turn.running = false;
            this.setBuddy(s, 'idle');
        }
        this.saveSessions();
        this.scheduleSave();
        if (mode === 'on') {
            if (s.root)
                void this.ensureRepoQuestions(s);
            this.maybeOpen(s, true);
        }
        this.broadcast(s.id);
        return s;
    }
    skip(id) {
        const s = this.sessions.get(id);
        if (!s)
            return;
        s.items = s.items.filter((i) => i.status !== 'pending');
        this.scheduleSave();
        this.broadcast(s.id);
    }
    /** Skip one unanswered question: it leaves the batch with no XP and no review entry. */
    skipQuestion(id, qid) {
        const { s, item } = this.findItem(id, qid);
        if (item.status !== 'pending')
            throw new HttpError(409, 'already answered');
        s.items = s.items.filter((i) => i !== item);
        this.scheduleSave();
        this.broadcast(s.id);
    }
    /**
     * Re-pick the untouched unanswered questions with the current config (after a
     * topic or format change). Questions you opened a learn card or chat for stay.
     */
    refresh(id) {
        const s = this.sessions.get(id);
        if (!s || s.mode !== 'on')
            throw new HttpError(409, 'the quiz is off for this session');
        const untouched = (i) => i.status === 'pending' && !i.learnedFirst;
        const keep = s.items.filter((i) => !untouched(i));
        const picks = selectQuestions({
            progress: this.progress,
            config: this.configFor(s),
            pool: this.poolFor(s),
            repoQuestions: this.repoQuestionsFor(s),
            carried: keep.filter((i) => i.status === 'pending').length,
            // Avoid handing back the questions being replaced, as long as there are others.
            exclude: new Set(s.items.map((i) => i.q.id)),
        });
        s.items = [...keep, ...picks.map((q) => this.toItem(q, s.turn.n))];
        this.scheduleSave();
        this.broadcast(s.id);
        return picks.length;
    }
    /** Optional bonus round: everything answered while Claude still works. Never gates anything. */
    bonus(id) {
        const s = this.sessions.get(id);
        if (!s || s.mode !== 'on')
            return 0;
        const picks = selectQuestions({
            progress: this.progress,
            config: this.configFor(s),
            pool: this.poolFor(s),
            repoQuestions: [],
            carried: this.pendingCount(s),
            exclude: new Set(s.items.map((i) => i.q.id)),
        });
        s.items = s.items.filter((i) => i.status !== 'done').concat(picks.map((q) => this.toItem(q, s.turn.n)));
        this.scheduleSave();
        this.broadcast(s.id);
        return picks.length;
    }
    maybeOpen(s, firstOpen = false, force = false) {
        const cfg = this.configFor(s);
        if (!force) {
            if (cfg.openBrowser === 'never')
                return;
            if (this.tabCount() > 0)
                return; // a connected tab follows the active session
            if (cfg.openBrowser === 'first-turn' && s.openedTab && !firstOpen)
                return;
        }
        s.openedTab = true;
        this.saveSessions();
        this.openTab(s.id);
    }
    // ---------- turns ----------
    turnStart(id, cwd, prompt) {
        const s = this.session(id, cwd);
        if (s.mode !== 'on')
            return;
        const cfg = this.configFor(s);
        this.progress.batches++;
        s.turn = {
            n: s.turn.n + 1,
            running: true,
            startedAt: Date.now(),
            finishedAt: null,
            prompt,
            journal: [],
            lastToolAt: Date.now(),
        };
        this.setBuddy(s, 'writing');
        // Unanswered items carry over and lead the batch; answered ones leave.
        const carry = s.items.filter((i) => i.status === 'pending' || i.status === 'grading' || i.status === 'selfgrade');
        const pending = carry.filter((i) => i.status === 'pending').length;
        const picks = selectQuestions({
            progress: this.progress,
            config: cfg,
            pool: this.poolFor(s),
            repoQuestions: this.repoQuestionsFor(s),
            carried: pending,
            exclude: new Set(carry.map((i) => i.q.id)),
        });
        s.items = [...carry, ...picks.map((q) => this.toItem(q, s.turn.n))];
        this.scheduleSave();
        this.saveSessions();
        this.maybeOpen(s);
        this.broadcast(s.id);
        if (s.root)
            void this.ensureRepoQuestions(s);
    }
    turnEvent(id, tool, file) {
        const s = this.sessions.get(id);
        if (!s || s.mode !== 'on')
            return;
        s.lastSeen = Date.now();
        s.turn.lastToolAt = Date.now();
        if (file && !s.turn.journal.includes(file))
            s.turn.journal.push(file);
        if (s.turn.running && s.buddy !== 'writing') {
            this.setBuddy(s, 'writing');
            this.broadcast(s.id);
        }
        void tool;
    }
    turnAsking(id, reason) {
        const s = this.sessions.get(id);
        if (!s || s.mode !== 'on')
            return;
        if (IDLE_PROMPT_TYPES.has(reason) || !s.turn.running)
            return; // not mid-turn: Claude is simply idle
        this.setBuddy(s, 'asking');
        this.broadcast(s.id);
    }
    /** Fallback when hook matchers miss: no tool activity for N seconds mid-turn shows "?". */
    checkAskingFallback() {
        for (const s of this.sessions.values()) {
            const secs = this.configFor(s).askingFallbackSec;
            if (!secs || !s.turn.running || s.buddy !== 'writing')
                continue;
            if (Date.now() - s.turn.lastToolAt > secs * 1000) {
                this.setBuddy(s, 'asking');
                this.broadcast(s.id);
            }
        }
    }
    async turnEnd(id, cwd) {
        const s = this.sessions.get(id);
        if (!s || s.mode !== 'on')
            return;
        s.turn.running = false;
        s.turn.finishedAt = Date.now();
        this.setBuddy(s, 'idle');
        this.scheduleSave();
        this.broadcast(s.id);
        const root = s.root ?? gitRoot(cwd);
        const cfg = this.configFor(s);
        if (!root || !this.claudeOk || cfg.topics.diff?.enabled === false || cfg.diffQuestions <= 0)
            return;
        if (s.generating.diff)
            return;
        s.generating.diff = true;
        this.broadcast(s.id);
        const turnN = s.turn.n;
        try {
            const diff = buildTurnDiff(root, cfg.exclude, cfg.diffTokenBudget, s.turn.journal);
            if (!diff.trim())
                return;
            const map = this.repoMaps.get(root) ?? this.ensureRepoMap(root);
            const qs = await generateDiffQuestions(this.genCtx(cfg), root, { userPrompt: s.turn.prompt, journal: s.turn.journal, diff, mapSummary: map?.text ?? '' }, cfg.diffQuestions);
            if (!qs.length)
                return;
            this.pool.addAll(qs);
            const file = path.join(repoDir(root), 'diff.json');
            const prev = readJSON(file, []);
            writeJSONAtomic(file, [...prev, ...qs].slice(-500));
            if (s.mode === 'on')
                s.items.push(...qs.map((q) => this.toItem(q, turnN)));
        }
        catch (e) {
            log('daemon', 'diff generation failed', e);
        }
        finally {
            s.generating.diff = false;
            this.scheduleSave();
            this.broadcast(s.id);
        }
    }
    // ---------- question sources ----------
    toItem(q, turn) {
        return { q: toPublic(q), status: 'pending', learnedFirst: false, addedAt: Date.now(), turn };
    }
    poolFor(s) {
        // Repo and diff questions only make sense in their own repo.
        const own = new Set(this.repoQuestionsFor(s).map((q) => q.id));
        if (s.root)
            for (const d of readJSON(path.join(repoDir(s.root), 'diff.json'), []))
                own.add(d.id);
        return this.pool.all().filter((q) => q.source === 'bank' || q.source === 'custom' || own.has(q.id));
    }
    repoQuestionsFor(s) {
        if (!s.root)
            return [];
        return readJSON(path.join(repoDir(s.root), 'questions.json'), null)?.questions ?? [];
    }
    genCtx(cfg) {
        return {
            run: runClaude,
            model: cfg.models.generate,
            exclude: cfg.exclude,
            budget: (n) => {
                const ok = takeGenerationBudget(this.progress, cfg.dailyGenerationCap, n);
                this.scheduleSave();
                if (!ok)
                    log('daemon', 'daily generation cap reached');
                return ok;
            },
        };
    }
    ensureRepoMap(root) {
        const sha = headSha(root);
        const cached = this.repoMaps.get(root);
        if (cached?.sha === sha)
            return cached;
        const file = path.join(repoDir(root), 'map.json');
        const disk = readJSON(file, null);
        if (disk?.sha === sha) {
            this.repoMaps.set(root, disk);
            return disk;
        }
        try {
            const map = buildRepoMap(root, this.configFor(null).exclude);
            writeJSONAtomic(file, map);
            this.repoMaps.set(root, map);
            return map;
        }
        catch (e) {
            log('daemon', 'repo map failed', e);
            return null;
        }
    }
    /** Repo questions are generated once per HEAD sha and cached. */
    async ensureRepoQuestions(s) {
        const root = s.root;
        if (!root || !this.claudeOk || this.repoBusy.has(root))
            return;
        const cfg = this.configFor(s);
        if (cfg.topics.repo?.enabled === false)
            return;
        const sha = headSha(root);
        const file = path.join(repoDir(root), 'questions.json');
        if (readJSON(file, null)?.sha === sha)
            return;
        this.repoBusy.add(root);
        s.generating.repo = true;
        this.broadcast(s.id);
        try {
            const map = this.ensureRepoMap(root);
            if (!map)
                return;
            const qs = await generateRepoQuestions(this.genCtx(cfg), root, map.text);
            const prev = readJSON(file, null)?.questions ?? [];
            const merged = dedupeByClaim(qs, [])
                .concat(prev.filter((p) => !qs.some((q) => q.id === p.id)))
                .slice(0, 60);
            writeJSONAtomic(file, { sha, questions: merged });
            this.pool.addAll(merged);
        }
        catch (e) {
            log('daemon', 'repo question generation failed', e);
        }
        finally {
            this.repoBusy.delete(root);
            s.generating.repo = false;
            this.broadcast(s.id);
        }
    }
    /** Sync custom learn topics and doc sources. Unchanged chunks are never regenerated. */
    async syncCustom(force = false) {
        if (this.customBusy || !this.claudeOk)
            return;
        const cfg = this.configFor(null);
        const cache = readJSON(CUSTOM(), { chunks: {}, learnTopics: {}, questions: {}, syncedAt: 0 });
        if (!force && Date.now() - cache.syncedAt < 6 * 3600 * 1000)
            return;
        this.customBusy = true;
        const ctx = this.genCtx(cfg);
        const save = () => writeJSONAtomic(CUSTOM(), cache);
        try {
            const live = new Set();
            for (const src of cfg.sources) {
                const docs = [];
                if (src.url) {
                    const text = await fetchUrlText(src.url, force);
                    if (text)
                        docs.push({ origin: { url: src.url }, text });
                }
                else if (src.path) {
                    for (const d of readPathSources(src.path))
                        docs.push({ origin: { path: d.path }, text: d.text });
                }
                for (const d of docs) {
                    for (const chunk of chunkText(d.text, d.origin)) {
                        live.add(chunk.hash);
                        if (cache.chunks[chunk.hash])
                            continue;
                        try {
                            const existing = Object.values(cache.questions).filter((q) => q.topic === src.topic);
                            const qs = dedupeByClaim(await generateFromChunk(ctx, chunk, src.topic), existing);
                            for (const q of qs)
                                cache.questions[q.id] = q;
                            cache.chunks[chunk.hash] = {
                                topic: src.topic,
                                origin: d.origin.url ?? d.origin.path ?? '',
                                qids: qs.map((q) => q.id),
                                at: Date.now(),
                            };
                            this.pool.addAll(qs);
                            save();
                        }
                        catch (e) {
                            log('daemon', `chunk generation failed (${chunk.heading})`, e);
                        }
                    }
                }
            }
            // Retire questions whose chunk is gone.
            for (const [hash, c] of Object.entries(cache.chunks)) {
                if (live.has(hash))
                    continue;
                for (const id of c.qids) {
                    delete cache.questions[id];
                    this.pool.remove(id);
                }
                delete cache.chunks[hash];
            }
            for (const topic of cfg.learn) {
                if (cache.learnTopics[topic])
                    continue;
                try {
                    const existing = Object.values(cache.questions).filter((q) => q.topic === topic);
                    const qs = await generateFromLearnTopic(ctx, topic, existing);
                    for (const q of qs)
                        cache.questions[q.id] = q;
                    cache.learnTopics[topic] = { qids: qs.map((q) => q.id), at: Date.now() };
                    this.pool.addAll(qs);
                    save();
                }
                catch (e) {
                    log('daemon', `learn topic generation failed (${topic})`, e);
                }
            }
            cache.syncedAt = Date.now();
            save();
        }
        finally {
            this.customBusy = false;
        }
    }
    // ---------- answers ----------
    findItem(sessionId, qid) {
        const s = this.sessions.get(sessionId);
        const item = s?.items.find((i) => i.q.id === qid);
        const q = this.pool.get(qid);
        if (!s || !item || !q)
            throw new HttpError(404, 'question not in this batch');
        return { s, item, q };
    }
    baseResult(q) {
        const r = { explanation: q.explanation, evidence: evidenceList(q) };
        if (q.kind === 'mc' && q.answer !== undefined)
            r.answerIndex = q.answer;
        if (q.kind === 'free') {
            r.reference = q.explanation;
            if (q.rubric)
                r.rubric = q.rubric;
        }
        return r;
    }
    finish(s, item, q, score, extra = {}) {
        const outcome = recordAnswer(this.progress, q, score, {
            afterLearnCard: item.learnedFirst,
            revealed: !!extra.revealed,
        });
        item.status = 'done';
        item.result = {
            ...this.baseResult(q),
            ...extra,
            score,
            correct: score >= 0.75,
            xp: outcome.xp,
            rankUp: outcome.rankUp,
            topicLevelUp: outcome.topicLevelUp,
        };
        this.scheduleSave();
        this.broadcast(s.id);
        return item.result;
    }
    answer(sessionId, qid, body) {
        const { s, item, q } = this.findItem(sessionId, qid);
        if (item.status !== 'pending')
            throw new HttpError(409, 'already answered');
        this.lastActivity = Date.now();
        if (q.kind === 'mc') {
            const choice = Number(body.choice);
            if (!Number.isInteger(choice) || choice < 0 || choice >= (q.options?.length ?? 0))
                throw new HttpError(400, 'bad choice');
            return this.finish(s, item, q, choice === q.answer ? 1 : 0, { chosenIndex: choice });
        }
        const text = String(body.text ?? '').slice(0, 4000);
        item.userAnswer = text;
        item.status = 'grading';
        this.scheduleSave();
        this.broadcast(s.id);
        void this.gradeLater(s, item, q, text);
        return { status: 'grading' };
    }
    async gradeLater(s, item, q, text) {
        const cfg = this.configFor(s);
        try {
            if (!this.claudeOk)
                throw new Error('claude unavailable');
            const g = await gradeFreeText(q, text, cfg.models.grade);
            this.finish(s, item, q, g.score, { feedback: g.feedback, hit: g.hit, missed: g.missed });
        }
        catch (e) {
            log('grader', `grading ${q.id} failed; switching to self-grade`, e);
            item.status = 'selfgrade';
            item.result = { ...this.baseResult(q), score: 0, correct: false, xp: 0 };
            this.scheduleSave();
            this.broadcast(s.id);
        }
    }
    selfGrade(sessionId, qid, score) {
        const { s, item, q } = this.findItem(sessionId, qid);
        if (item.status !== 'selfgrade')
            throw new HttpError(409, 'not awaiting self-grade');
        const snapped = score >= 1 ? 1 : score >= 0.5 ? 0.5 : 0;
        return this.finish(s, item, q, snapped, { feedback: 'Self-graded against the reference.' });
    }
    reveal(sessionId, qid) {
        const { s, item, q } = this.findItem(sessionId, qid);
        if (item.status !== 'pending')
            throw new HttpError(409, 'already answered');
        return this.finish(s, item, q, 0, { revealed: true });
    }
    async learn(sessionId, qid, kind, depth) {
        const { item, q } = this.findItem(sessionId, qid);
        if (kind === 'card' && item.status !== 'pending')
            throw new HttpError(409, 'learn card is for unanswered questions');
        if (kind === 'deep' && item.status === 'pending')
            throw new HttpError(409, 'answer first');
        if (kind === 'card') {
            item.learnedFirst = true;
            this.scheduleSave();
        }
        const cfg = this.configFor(this.sessions.get(sessionId));
        return getLearn(q, kind, Math.max(0, Math.min(5, depth)), this.claudeOk ? runClaude : null, cfg.models.generate);
    }
    /** Follow-up chat from a learn card or deep dive. Asking before answering counts as using the card (half XP). */
    async learnChat(sessionId, qid, rawHistory) {
        const { item, q } = this.findItem(sessionId, qid);
        const history = sanitizeChat(rawHistory);
        if (!history)
            throw new HttpError(400, 'chat history must end with your message');
        if (!this.claudeOk)
            throw new HttpError(503, 'Chat needs the claude CLI, which was not found');
        const answered = item.status !== 'pending';
        if (!answered && !item.learnedFirst) {
            item.learnedFirst = true;
            this.scheduleSave();
            this.broadcast(sessionId);
        }
        const cfg = this.configFor(this.sessions.get(sessionId));
        return { reply: await learnChat(q, answered, history, runClaude, cfg.models.grade) };
    }
    flag(sessionId, qid) {
        if (!this.progress.flagged.includes(qid))
            this.progress.flagged.push(qid);
        delete this.progress.review[qid];
        const s = this.sessions.get(sessionId);
        const item = s?.items.find((i) => i.q.id === qid);
        if (s && item?.status === 'pending')
            s.items = s.items.filter((i) => i !== item);
        this.scheduleSave();
        if (s)
            this.broadcast(s.id);
    }
    // ---------- views ----------
    view(sessionId) {
        const s = sessionId ? this.sessions.get(sessionId) : null;
        const cfg = this.configFor(s);
        return {
            session: s?.id ?? null,
            sessions: [...this.sessions.values()]
                .filter((x) => x.id === s?.id || (!x.closed && x.mode === 'on' && Date.now() - x.lastSeen < SWITCHER_STALE_MS))
                .sort((a, b) => b.lastSeen - a.lastSeen)
                .map((x) => ({
                id: x.id,
                label: path.basename(x.cwd) || x.cwd,
                mode: x.mode,
                buddy: x.buddy,
                lastSeen: x.lastSeen,
            })),
            mode: s?.mode ?? 'off',
            buddy: s?.buddy ?? 'idle',
            buddySince: s?.buddySince ?? Date.now(),
            turn: { n: s?.turn.n ?? 0, running: s?.turn.running ?? false, finishedAt: s?.turn.finishedAt ?? null },
            items: s?.items ?? [],
            generating: s?.generating ?? { diff: false, repo: false },
            overall: overallProgress(this.progress),
            streak: currentStreak(this.progress),
            animation: cfg.animation,
            claudeAvailable: this.claudeOk,
        };
    }
    stats() {
        const cfg = this.configFor(null);
        const p = this.progress;
        const topics = new Set([
            ...Object.keys(cfg.topics),
            ...Object.keys(p.xp),
            ...cfg.learn,
            ...cfg.sources.map((s) => s.topic),
        ]);
        const rows = [...topics].map((topic) => {
            const xp = p.xp[topic] ?? 0;
            const prog = progressFor(xp, TOPIC_DIVISOR);
            const answered = p.answered.filter((a) => a.topic === topic);
            return {
                topic,
                xp,
                level: prog.level,
                rank: prog.rank.name,
                pct: prog.pct,
                progress: prog,
                answered: answered.length,
                accuracy: answered.length ? answered.reduce((a, b) => a + b.score, 0) / answered.length : null,
                enabled: cfg.topics[topic]?.enabled !== false,
            };
        });
        const weakest = rows
            .filter((r) => r.enabled && r.answered > 0)
            .sort((a, b) => a.level - b.level || (a.accuracy ?? 0) - (b.accuracy ?? 0))
            .slice(0, 3)
            .map((r) => r.topic);
        const last30 = [];
        const counts = new Map();
        for (const a of p.answered) {
            const d = todayStr(new Date(a.ts));
            counts.set(d, (counts.get(d) ?? 0) + 1);
        }
        for (let i = 29; i >= 0; i--) {
            const d = new Date();
            d.setDate(d.getDate() - i);
            const day = todayStr(d);
            last30.push({ day, count: counts.get(day) ?? 0 });
        }
        return {
            overall: overallProgress(p),
            topics: rows.sort((a, b) => b.xp - a.xp || a.topic.localeCompare(b.topic)),
            streak: currentStreak(p),
            weakest,
            last30,
            ladder: ladder(),
            totalAnswered: p.answered.length,
        };
    }
    pendingCount(s) {
        return s?.items.filter((i) => i.status === 'pending').length ?? 0;
    }
}
/** Sessions with no activity for this long drop out of the tab's session switcher. */
const SWITCHER_STALE_MS = 6 * 3600 * 1000;
export class HttpError extends Error {
    status;
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}
