// A small, safe Markdown subset for model and bank text. This module only parses
// into plain data; dom.ts turns that into elements with textContent, so nothing
// is ever interpreted as HTML. No DOM APIs here, so Jest can test it under Node.
//
// Blocks: paragraphs, # headings, - / * / + / • bullet lists, 1. / 1) numbered
// lists, ``` fenced code. Inline: `code`, **bold** / __bold__, *italic* / _italic_.
// Links, images, tables and raw HTML stay as plain text.

export type Inline =
  { t: 'text'; v: string } | { t: 'code'; v: string } | { t: 'strong'; c: Inline[] } | { t: 'em'; c: Inline[] };

export type Block =
  | { t: 'p'; lines: Inline[][] }
  | { t: 'h'; level: number; c: Inline[] }
  | { t: 'ul'; items: Inline[][] }
  | { t: 'ol'; start: number; items: Inline[][] }
  | { t: 'pre'; lang: string; v: string };

const INLINE_RULES: { re: RegExp; make: (m: RegExpExecArray) => Inline }[] = [
  { re: /`([^`\n]+)`/, make: (m) => ({ t: 'code', v: m[1]! }) },
  { re: /\*\*(?=\S)([^\n]*?\S)\*\*/, make: (m) => ({ t: 'strong', c: parseInline(m[1]!) }) },
  { re: /(?<![\w_])__(?=\S)([^\n]*?\S)__(?![\w_])/, make: (m) => ({ t: 'strong', c: parseInline(m[1]!) }) },
  { re: /(?<![\w*])\*(?=[^\s*])([^*\n]*?[^\s*])?\*(?![\w*])/, make: (m) => ({ t: 'em', c: parseInline(emText(m)) }) },
  { re: /(?<![\w_])_(?=[^\s_])([^_\n]*?[^\s_])?_(?![\w_])/, make: (m) => ({ t: 'em', c: parseInline(emText(m)) }) },
];

/** The em rules allow one-character spans like *a*, where the optional group is empty. */
function emText(m: RegExpExecArray): string {
  return m[0].slice(1, -1);
}

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let rest = text;
  while (rest) {
    let best: { m: RegExpExecArray; make: (m: RegExpExecArray) => Inline } | null = null;
    for (const r of INLINE_RULES) {
      const m = r.re.exec(rest);
      if (m && (!best || m.index < best.m.index)) best = { m, make: r.make };
    }
    if (!best) {
      out.push({ t: 'text', v: rest });
      break;
    }
    if (best.m.index > 0) out.push({ t: 'text', v: rest.slice(0, best.m.index) });
    out.push(best.make(best.m));
    rest = rest.slice(best.m.index + best.m[0].length);
  }
  return out;
}

const FENCE = /^\s*```\s*([\w+-]*)\s*$/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const BULLET = /^\s*[-*+•]\s+(.*)$/;
const NUMBERED = /^\s*(\d{1,9})[.)]\s+(.*)$/;

export function parseBlocks(text: string): Block[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const out: Block[] = [];
  let para: string[] = [];
  // Initialised via `as` so TypeScript keeps the union: closures below reassign it.
  let list = null as { t: 'ul' | 'ol'; start: number; items: string[] } | null;

  const flushPara = () => {
    if (para.length) out.push({ t: 'p', lines: para.map((l) => parseInline(l.trim())) });
    para = [];
  };
  const flushList = () => {
    if (!list) return;
    const items = list.items.map(parseInline);
    out.push(list.t === 'ul' ? { t: 'ul', items } : { t: 'ol', start: list.start, items });
    list = null;
  };
  const flush = () => {
    flushPara();
    flushList();
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const code: string[] = [];
      for (i++; i < lines.length && !FENCE.test(lines[i]!); i++) code.push(lines[i]!);
      out.push({ t: 'pre', lang: fence[1] ?? '', v: code.join('\n') });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      out.push({ t: 'h', level: heading[1]!.length, c: parseInline(heading[2]!) });
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    if (bullet || numbered) {
      flushPara();
      const kind = bullet ? 'ul' : 'ol';
      if (list?.t !== kind) {
        flushList();
        list = { t: kind, start: numbered ? Number(numbered[1]) : 1, items: [] };
      }
      list.items.push((bullet ? bullet[1]! : numbered![2]!).trim());
      continue;
    }
    // An indented line right after a list item continues that item.
    if (list && /^\s+\S/.test(line) && !para.length) {
      const items: string[] = list.items;
      items[items.length - 1] += ` ${line.trim()}`;
      continue;
    }
    flushList();
    para.push(line);
  }
  flush();
  return out;
}
