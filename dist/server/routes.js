// HTTP routes. Hooks use the bare paths (/turn/start, /on, …); the browser uses /api/*.
import path from 'node:path';
import { PLUGIN_ROOT, getToken, saveUserConfig, loadConfig, log } from '../shared/store.js';
import { HttpError } from './daemon.js';
import { hostAllowed, originAllowed, readBody, safeEqual, send, serveStatic, tokenFrom } from './http.js';
import { sanitizeConfigPatch, ConfigError } from './config-patch.js';
const WEB = path.join(PLUGIN_ROOT, 'web');
const WEB_JS = path.join(PLUGIN_ROOT, 'dist', 'web');
const PAGES = { '/': 'index.html', '/stats': 'stats.html', '/settings': 'settings.html' };
const str = (v) => (typeof v === 'string' ? v : '');
export function createRouter({ daemon, hub, port, shutdown, broadcastAll }) {
    const token = getToken();
    /** Resolve the session a request is about. The CLI has no session id, so it falls back to cwd. */
    const sessionOf = (body, url) => {
        const id = str(body.session) || url?.searchParams.get('s') || '';
        if (id)
            return id;
        const latest = daemon.latestSession(str(body.cwd) || undefined) ?? daemon.latestSession();
        if (!latest)
            throw new HttpError(404, 'no session yet; send a prompt first');
        return latest.id;
    };
    const routes = {
        'GET /health': () => ({ ok: true, pid: process.pid }),
        'POST /shutdown': () => {
            setTimeout(shutdown, 50);
            return { ok: true };
        },
        // ----- hooks -----
        'POST /session/start': ({ body }) => (daemon.sessionStart(str(body.session), str(body.cwd)), { ok: true }),
        'POST /session/end': ({ body }) => (daemon.sessionEnd(str(body.session)), { ok: true }),
        'POST /turn/start': ({ body }) => (daemon.turnStart(str(body.session), str(body.cwd), str(body.prompt)),
            { ok: true }),
        'POST /turn/event': ({ body }) => (daemon.turnEvent(str(body.session), str(body.tool), str(body.file) || null),
            { ok: true }),
        'POST /turn/asking': ({ body }) => (daemon.turnAsking(str(body.session), str(body.reason)), { ok: true }),
        'POST /turn/end': ({ body }) => {
            void daemon.turnEnd(str(body.session), str(body.cwd));
            return { ok: true };
        },
        'POST /on': ({ body }) => {
            const s = daemon.setMode(sessionOf(body), 'on', str(body.cwd) || undefined);
            return { ok: true, session: s.id };
        },
        'POST /off': ({ body }) => (daemon.setMode(sessionOf(body), 'off'), { ok: true }),
        'POST /skip': ({ body }) => (daemon.skip(sessionOf(body)), { ok: true }),
        'POST /open': ({ body }) => {
            const s = daemon.session(sessionOf(body), str(body.cwd) || undefined);
            daemon.maybeOpen(s, true, true); // an explicit open always opens a tab
            return { ok: true };
        },
        'GET /cli/status': ({ url }) => {
            const cwd = url.searchParams.get('cwd') ?? undefined;
            const s = daemon.latestSession(cwd) ?? null;
            const v = daemon.view(s?.id ?? null);
            return {
                url: `http://127.0.0.1:${port()}/?t=${token}${s ? `&s=${encodeURIComponent(s.id)}` : ''}`,
                session: s ? { id: s.id, mode: s.mode, buddy: s.buddy } : null,
                pending: daemon.pendingCount(s),
                streak: v.streak,
                overall: v.overall,
                claudeAvailable: daemon.claudeOk,
            };
        },
        'GET /status': ({ url }) => {
            const v = daemon.view(url.searchParams.get('session') ?? daemon.activeSessionId());
            return { buddy: v.buddy, mode: v.mode, pending: v.items.filter((i) => i.status === 'pending').length };
        },
        // ----- browser -----
        'GET /api/state': ({ url }) => daemon.view(url.searchParams.get('s') || daemon.activeSessionId()),
        'POST /api/answer': ({ body }) => daemon.answer(sessionOf(body), str(body.qid), {
            ...(typeof body.choice === 'number' ? { choice: body.choice } : {}),
            ...(typeof body.text === 'string' ? { text: body.text } : {}),
        }),
        'POST /api/selfgrade': ({ body }) => daemon.selfGrade(sessionOf(body), str(body.qid), Number(body.score)),
        'POST /api/reveal': ({ body }) => daemon.reveal(sessionOf(body), str(body.qid)),
        'POST /api/learn': ({ body }) => daemon.learn(sessionOf(body), str(body.qid), body.kind === 'deep' ? 'deep' : 'card', Number(body.depth) || 0),
        'POST /api/learn/chat': ({ body }) => daemon.learnChat(sessionOf(body), str(body.qid), body.messages),
        'POST /api/flag': ({ body }) => (daemon.flag(sessionOf(body), str(body.qid)), { ok: true }),
        'POST /api/skip-question': ({ body }) => (daemon.skipQuestion(sessionOf(body), str(body.qid)), { ok: true }),
        'POST /api/refresh': ({ body }) => ({ added: daemon.refresh(sessionOf(body)) }),
        'POST /api/skip': ({ body }) => (daemon.skip(sessionOf(body)), { ok: true }),
        'POST /api/bonus': ({ body }) => ({ added: daemon.bonus(sessionOf(body)) }),
        'POST /api/off': ({ body }) => (daemon.setMode(sessionOf(body), 'off'), { ok: true }),
        'POST /api/on': ({ body }) => (daemon.setMode(sessionOf(body), 'on'), { ok: true }),
        'GET /api/stats': () => daemon.stats(),
        'GET /api/config': () => loadConfig(null),
        'PUT /api/config': ({ body }) => {
            const patch = sanitizeConfigPatch(body);
            saveUserConfig(patch);
            if (patch.learn || patch.sources)
                void daemon.syncCustom(true);
            broadcastAll();
            return loadConfig(null);
        },
    };
    async function handle(req, res) {
        const p = port();
        if (!hostAllowed(req, p) || !originAllowed(req, p))
            return send(res, 403, { error: 'forbidden host or origin' });
        const url = new URL(req.url ?? '/', `http://127.0.0.1:${p}`);
        const t = tokenFrom(req, url);
        if (!t || !safeEqual(t, token))
            return send(res, 401, { error: 'missing or bad token' });
        const method = req.method ?? 'GET';
        if (method === 'GET' && PAGES[url.pathname]) {
            // Valid token on a page load: set a strict cookie so the page's own assets and fetches authenticate.
            const cookie = `whetstone=${token}; HttpOnly; SameSite=Strict; Path=/`;
            if (serveStatic(res, [WEB], PAGES[url.pathname], { 'set-cookie': cookie }))
                return;
        }
        if (method === 'GET' && url.pathname.startsWith('/static/')) {
            if (serveStatic(res, [WEB], url.pathname.slice('/static/'.length)))
                return;
            return send(res, 404, { error: 'not found' });
        }
        if (method === 'GET' && url.pathname.startsWith('/js/')) {
            if (serveStatic(res, [WEB_JS], url.pathname.slice('/js/'.length)))
                return;
            return send(res, 404, { error: 'not found' });
        }
        if (method === 'GET' && url.pathname === '/events') {
            const key = url.searchParams.get('s') || null;
            hub.add(res, key, () => undefined);
            hub.send('state', daemon.view(key ?? daemon.activeSessionId()), (k) => k === key);
            return;
        }
        const handler = routes[`${method} ${url.pathname}`];
        if (!handler)
            return send(res, 404, { error: 'not found' });
        daemon.lastActivity = Date.now();
        try {
            const body = method === 'GET' ? {} : await readBody(req);
            const out = await handler({ body, url, req, res });
            send(res, 200, out ?? { ok: true });
        }
        catch (e) {
            if (e instanceof HttpError)
                return send(res, e.status, { error: e.message });
            if (e instanceof ConfigError)
                return send(res, 400, { error: e.message });
            if (e instanceof Error && /body too large|invalid JSON/.test(e.message))
                return send(res, 400, { error: e.message });
            log('daemon', `${method} ${url.pathname} failed`, e);
            send(res, 500, { error: 'internal error' });
        }
    }
    return { handle, routes };
}
