// DOM helpers. All text goes through textContent: question text can come from a
// model, so it is never parsed as HTML.

import { parseBlocks, parseInline } from './markdown.js';
import type { Block, Inline } from './markdown.js';

type Attrs = Record<string, string | number | boolean | null | undefined | EventListener>;
type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className = String(v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

export function $(sel: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(sel);
  if (!el) throw new Error(`missing element ${sel}`);
  return el;
}

/** Parse a trusted, static SVG string we authored (never user or model text). */
export function svg(markup: string): SVGSVGElement {
  const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
  return document.importNode(doc.documentElement, true) as unknown as SVGSVGElement;
}

function inlineNodes(parts: Inline[]): Node[] {
  return parts.map((p) => {
    switch (p.t) {
      case 'text':
        return document.createTextNode(p.v);
      case 'code':
        return h('code', {}, p.v);
      case 'strong':
        return h('strong', {}, ...inlineNodes(p.c));
      case 'em':
        return h('em', {}, ...inlineNodes(p.c));
    }
  });
}

function blockNode(b: Block): HTMLElement {
  switch (b.t) {
    case 'p': {
      const p = h('p', {});
      b.lines.forEach((line, i) => {
        if (i) p.append(h('br', {}));
        p.append(...inlineNodes(line));
      });
      return p;
    }
    case 'h':
      // Headings in short answers read as emphasis, not document structure.
      return h('p', { class: 'md-h' }, h('strong', {}, ...inlineNodes(b.c)));
    case 'ul':
      return h('ul', {}, ...b.items.map((it) => h('li', {}, ...inlineNodes(it))));
    case 'ol':
      return h('ol', { start: b.start }, ...b.items.map((it) => h('li', {}, ...inlineNodes(it))));
    case 'pre':
      return h('pre', {}, h('code', {}, b.v));
  }
}

/** Safe Markdown (see markdown.ts) for block containers: prompts, explanations, learn text, chat. */
export function richText(text: string): HTMLElement {
  return h('div', { class: 'md' }, ...parseBlocks(text).map(blockNode));
}

/** Inline-only formatting (code, bold, italic) for places that must stay one line, like answer options. */
export function inlineText(text: string): DocumentFragment {
  const frag = document.createDocumentFragment();
  frag.append(...inlineNodes(parseInline(text)));
  return frag;
}

export function clear(el: Element): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}
