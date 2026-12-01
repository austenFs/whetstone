#!/usr/bin/env node
// Whetstone daemon entry point. One instance per machine, bound to 127.0.0.1.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { DEFAULT_PORT, P, ensureDirs, getToken, log, readJSON, writeJSONAtomic } from '../shared/store.js';
import { Daemon } from './daemon.js';
import { SseHub } from './http.js';
import { createRouter } from './routes.js';
import { openBrowser } from './browser.js';
import { pidAlive, waitForDaemon } from '../hooks/client.js';
const IDLE_EXIT_MS = 30 * 60 * 1000;
async function alreadyRunning() {
    const d = readJSON(P.daemon, null);
    if (!d || d.pid === process.pid || !pidAlive(d.pid))
        return false;
    return (await waitForDaemon(500)) !== null;
}
function listen(server, port) {
    return new Promise((resolve, reject) => {
        const onError = (e) => {
            server.off('listening', onListening);
            reject(e);
        };
        const onListening = () => {
            server.off('error', onError);
            resolve(server.address().port);
        };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(port, '127.0.0.1');
    });
}
async function main() {
    ensureDirs();
    if (await alreadyRunning())
        return;
    const token = getToken();
    const hub = new SseHub();
    let port = 0;
    const pageUrl = (sessionId) => `http://127.0.0.1:${port}/?t=${token}&s=${encodeURIComponent(sessionId)}`;
    const daemon = new Daemon((id) => broadcast(id), (sessionId) => openBrowser(pageUrl(sessionId)), () => hub.count());
    // Each tab either pins a session (?s=) or follows the active one.
    function broadcast(id) {
        const active = daemon.activeSessionId();
        hub.forEach((key, res) => {
            const target = key ?? active;
            if (id === null || key === null || target === id)
                SseHub.write(res, 'state', daemon.view(target));
        });
    }
    let server = null;
    const shutdown = () => {
        daemon.flush();
        const d = readJSON(P.daemon, null);
        if (d?.pid === process.pid)
            fs.rmSync(P.daemon, { force: true });
        server?.close();
        process.exit(0);
    };
    const router = createRouter({ daemon, hub, port: () => port, shutdown, broadcastAll: () => broadcast(null) });
    server = http.createServer((req, res) => {
        router.handle(req, res).catch((e) => {
            log('daemon', 'unhandled', e);
            if (!res.headersSent)
                res.writeHead(500).end();
        });
    });
    server.keepAliveTimeout = 5000;
    try {
        port = await listen(server, DEFAULT_PORT);
    }
    catch (e) {
        if (e.code !== 'EADDRINUSE')
            throw e;
        port = await listen(server, 0); // fall back to any free port
    }
    writeJSONAtomic(P.daemon, { port, pid: process.pid, token, startedAt: Date.now() });
    fs.rmSync(P.lock, { force: true });
    log('daemon', `listening on 127.0.0.1:${port} (pid ${process.pid})`);
    // Replay events queued by hooks while the daemon was down.
    try {
        const files = fs.readdirSync(P.inbox).sort();
        for (const f of files) {
            const full = path.join(P.inbox, f);
            const ev = readJSON(full, null);
            fs.rmSync(full, { force: true });
            if (!ev || Date.now() - ev.ts > 10 * 60 * 1000)
                continue;
            const handler = router.routes[`POST ${ev.path}`];
            if (!handler)
                continue;
            try {
                await handler({
                    body: ev.body,
                    url: new URL(`http://127.0.0.1${ev.path}`),
                    req: null,
                    res: null,
                });
            }
            catch (e) {
                log('daemon', `inbox replay ${ev.path} failed`, e);
            }
        }
    }
    catch (e) {
        log('daemon', 'inbox replay failed', e);
    }
    void daemon.init().then(() => broadcast(null));
    setInterval(() => hub.ping(), 25_000).unref();
    setInterval(() => daemon.checkAskingFallback(), 5_000).unref();
    setInterval(() => {
        const idle = Date.now() - daemon.lastActivity > IDLE_EXIT_MS;
        const openOn = [...daemon.sessions.values()].some((s) => s.mode === 'on' && !s.closed);
        if (idle && (!openOn || hub.count() === 0)) {
            log('daemon', 'idle for 30 min; exiting');
            shutdown();
        }
    }, 60_000);
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
}
main().catch((e) => {
    log('daemon', 'fatal', e);
    fs.rmSync(P.lock, { force: true });
    process.exit(1);
});
