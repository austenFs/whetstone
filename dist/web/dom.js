// DOM helpers. All text goes through textContent: question text can come from a
// model, so it is never parsed as HTML.
export function h(tag, attrs = {}, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
        if (v === null || v === undefined || v === false)
            continue;
        if (k.startsWith('on') && typeof v === 'function')
            el.addEventListener(k.slice(2).toLowerCase(), v);
        else if (k === 'class')
            el.className = String(v);
        else
            el.setAttribute(k, v === true ? '' : String(v));
    }
    for (const c of children)
        if (c !== null && c !== undefined && c !== false)
            el.append(c);
    return el;
}
export function $(sel) {
    const el = document.querySelector(sel);
    if (!el)
        throw new Error(`missing element ${sel}`);
    return el;
}
/** Parse a trusted, static SVG string we authored (never user or model text). */
export function svg(markup) {
    const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
    return document.importNode(doc.documentElement, true);
}
function inline(text) {
    const out = [];
    const parts = text.split(/(`[^`\n]+`)/g);
    for (const p of parts) {
        if (p.startsWith('`') && p.endsWith('`') && p.length > 2)
            out.push(h('code', {}, p.slice(1, -1)));
        else if (p)
            out.push(document.createTextNode(p));
    }
    return out;
}
/** Minimal, safe rich text: ``` fenced blocks and `inline code`. Everything else is plain text. */
export function richText(text) {
    const frag = document.createDocumentFragment();
    const blocks = text.split(/```[a-zA-Z0-9_-]*\n?/);
    blocks.forEach((b, i) => {
        if (i % 2 === 1)
            frag.append(h('pre', {}, h('code', {}, b.replace(/\n$/, ''))));
        else
            frag.append(...inline(b));
    });
    return frag;
}
export function clear(el) {
    while (el.firstChild)
        el.removeChild(el.firstChild);
}
