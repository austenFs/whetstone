#!/usr/bin/env node
// One thin hook client for all seven events: `node dist/hooks/hook.js <EventName>`.
// Reads the hook payload from stdin, posts one event to the daemon, exits 0.
// It never prints, never blocks Claude Code, and never calls a model.
import { parseWhetstoneCommand, routeHookEvent } from './route.js';
if (process.env.WHETSTONE_INTERNAL === '1')
    process.exit(0); // headless claude -p: no recursion
const HARD_LIMIT_MS = 600;
setTimeout(() => process.exit(0), HARD_LIMIT_MS).unref();
process.on('uncaughtException', () => process.exit(0));
process.on('unhandledRejection', () => process.exit(0));
function readStdin() {
    return new Promise((resolve) => {
        let buf = '';
        const t = setTimeout(() => resolve(buf), 250);
        process.stdin.setEncoding('utf8');
        process.stdin.on('data', (c) => (buf += c));
        process.stdin.on('end', () => {
            clearTimeout(t);
            resolve(buf);
        });
        process.stdin.on('error', () => {
            clearTimeout(t);
            resolve(buf);
        });
    });
}
async function main() {
    const raw = await readStdin();
    let input = {};
    try {
        input = JSON.parse(raw || '{}');
    }
    catch {
        // malformed payload: treat as empty
    }
    const route = routeHookEvent(process.argv[2] ?? '', input, parseWhetstoneCommand);
    if (!route)
        return;
    const client = await import('./client.js');
    if (route.requireOn && !client.sessionOn(route.session))
        return;
    await client.send(route.path, route.body, { spawnIfDown: route.spawnIfDown ?? client.sessionOn(route.session) });
}
main().then(() => process.exit(0), () => process.exit(0));
