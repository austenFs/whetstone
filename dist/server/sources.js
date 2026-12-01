// Custom study sources: files, folders and URLs → cleaned text → heading chunks.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { P, expandHome, readJSON, sha1, writeJSONAtomic, log } from '../shared/store.js';
const WEEK_MS = 7 * 24 * 3600 * 1000;
const MIN_WORDS = 300;
const MAX_WORDS = 800;
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
export function decodeEntities(s) {
    return s.replace(/&(#x?[0-9a-f]+|[a-z]+|#39);/gi, (m, e) => {
        const lower = e.toLowerCase();
        if (lower in ENTITIES)
            return ENTITIES[lower];
        if (lower.startsWith('#x'))
            return String.fromCodePoint(parseInt(lower.slice(2), 16));
        if (lower.startsWith('#'))
            return String.fromCodePoint(parseInt(lower.slice(1), 10));
        return m;
    });
}
const DROP_SECTION = /^(next steps|related (articles|content|resources)|see also|further reading|get started with|how can aws help)/i;
/** Keep the main article text as markdown-ish lines; drop nav, footers and "next steps" blocks. */
export function htmlToText(html) {
    let h = html;
    const main = /<(main|article)\b[^>]*>([\s\S]*?)<\/\1>/i.exec(h);
    if (main)
        h = main[2];
    h = h
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<(script|style|noscript|svg|nav|footer|header|aside|form|iframe|button)\b[\s\S]*?<\/\1>/gi, '')
        .replace(/<h([1-4])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, n, t) => `\n\n${'#'.repeat(Number(n))} ${t.replace(/<[^>]+>/g, '').trim()}\n\n`)
        .replace(/<li\b[^>]*>/gi, '\n- ')
        .replace(/<(br|\/p|\/div|\/li|\/tr|\/pre|\/blockquote)\b[^>]*>/gi, '\n')
        .replace(/<[^>]+>/g, '');
    h = decodeEntities(h)
        .replace(/[ \t]+/g, ' ')
        .replace(/\n[ \t]+/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    // Drop trailing promo/"next steps" sections.
    const lines = h.split('\n');
    const cut = lines.findIndex((l) => /^#{1,4} /.test(l) && DROP_SECTION.test(l.replace(/^#+ /, '')));
    return (cut > 0 ? lines.slice(0, cut) : lines).join('\n').trim();
}
const words = (s) => s.split(/\s+/).filter(Boolean).length;
/** Split by heading into 300–800 word chunks. Small sections merge forward; big ones split by paragraph. */
export function chunkText(text, origin) {
    const sections = [];
    let cur = { heading: 'Introduction', body: '' };
    for (const line of text.split('\n')) {
        const m = /^#{1,4}\s+(.*)$/.exec(line);
        if (m) {
            if (cur.body.trim())
                sections.push(cur);
            cur = { heading: m[1].trim(), body: '' };
        }
        else
            cur.body += line + '\n';
    }
    if (cur.body.trim())
        sections.push(cur);
    const out = [];
    let acc = null;
    const flush = () => {
        if (acc && acc.text.trim())
            out.push({ heading: acc.headings.join(', '), text: acc.text.trim() });
        acc = null;
    };
    for (const s of sections) {
        if (words(s.body) > MAX_WORDS) {
            flush();
            let part = '';
            // Paragraphs longer than the cap are cut into ~600-word windows.
            const paras = s.body.split(/\n\s*\n/).flatMap((para) => {
                const ws = para.split(/\s+/).filter(Boolean);
                if (ws.length <= MAX_WORDS)
                    return [para];
                const out = [];
                for (let i = 0; i < ws.length; i += 600)
                    out.push(ws.slice(i, i + 600).join(' '));
                return out;
            });
            for (const para of paras) {
                if (words(part) + words(para) > MAX_WORDS && words(part) >= MIN_WORDS) {
                    out.push({ heading: s.heading, text: part.trim() });
                    part = '';
                }
                part += para + '\n\n';
            }
            if (part.trim())
                acc = { headings: [s.heading], text: part };
            continue;
        }
        if (!acc)
            acc = { headings: [s.heading], text: '' };
        else
            acc.headings.push(s.heading);
        acc.text += `## ${s.heading}\n${s.body}\n`;
        if (words(acc.text) >= MIN_WORDS)
            flush();
    }
    flush();
    // A short trailing chunk merges into the previous one.
    if (out.length > 1 && words(out[out.length - 1].text) < MIN_WORDS / 2) {
        const last = out.pop();
        const prev = out[out.length - 1];
        prev.text += `\n\n${last.text}`;
        prev.heading += `, ${last.heading}`;
    }
    return out.map((c) => ({
        hash: sha1(c.text).slice(0, 16),
        heading: c.heading,
        text: c.text,
        origin: { ...origin, heading: c.heading },
    }));
}
const URL_CACHE = () => path.join(P.cache, 'urls.json');
export async function fetchUrlText(url, force = false) {
    const cache = readJSON(URL_CACHE(), {});
    const hit = cache[url];
    if (hit && !force && Date.now() - hit.checkedAt < WEEK_MS)
        return hit.text;
    try {
        const headers = {
            'user-agent': 'whetstone-study-fetcher/0.1',
            accept: 'text/html,text/plain',
        };
        if (hit?.etag)
            headers['if-none-match'] = hit.etag;
        if (hit?.lastModified)
            headers['if-modified-since'] = hit.lastModified;
        const res = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(20_000) });
        if (res.status === 304 && hit) {
            hit.checkedAt = Date.now();
            writeJSONAtomic(URL_CACHE(), cache);
            return hit.text;
        }
        if (!res.ok)
            throw new Error(`HTTP ${res.status}`);
        const body = await res.text();
        const type = res.headers.get('content-type') ?? '';
        const text = type.includes('html') ? htmlToText(body) : body;
        const entry = { checkedAt: Date.now(), text };
        const etag = res.headers.get('etag');
        const lm = res.headers.get('last-modified');
        if (etag)
            entry.etag = etag;
        if (lm)
            entry.lastModified = lm;
        cache[url] = entry;
        writeJSONAtomic(URL_CACHE(), cache);
        return text;
    }
    catch (e) {
        log('sources', `fetch ${url} failed`, e);
        return hit?.text ?? null; // stale beats nothing
    }
}
function pdfToText(file) {
    try {
        return execFileSync('pdftotext', ['-layout', file, '-'], {
            encoding: 'utf8',
            windowsHide: true,
            maxBuffer: 64 * 1024 * 1024,
        });
    }
    catch {
        log('sources', `skipping ${file}: PDF support needs \`pdftotext\` (poppler) on PATH`);
        return null;
    }
}
export function readPathSources(p) {
    const abs = path.resolve(expandHome(p));
    let st;
    try {
        st = fs.statSync(abs);
    }
    catch {
        return [];
    }
    if (st.isDirectory()) {
        return fs
            .readdirSync(abs)
            .filter((f) => !f.startsWith('.'))
            .sort()
            .flatMap((f) => readPathSources(path.join(abs, f)));
    }
    const ext = path.extname(abs).toLowerCase();
    if (ext === '.md' || ext === '.txt' || ext === '.markdown')
        return [{ path: abs, text: fs.readFileSync(abs, 'utf8') }];
    if (ext === '.pdf') {
        const t = pdfToText(abs);
        return t ? [{ path: abs, text: t }] : [];
    }
    return [];
}
