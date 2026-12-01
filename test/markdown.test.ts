import { describe, expect, test } from '@jest/globals';
import { parseBlocks, parseInline } from '../src/web/markdown.js';
import type { Block, Inline } from '../src/web/markdown.js';

const text = (v: string): Inline => ({ t: 'text', v });

/** Flatten inline nodes back to a tagged string, so expectations stay readable. */
function show(parts: Inline[]): string {
  return parts
    .map((p) => (p.t === 'text' ? p.v : p.t === 'code' ? `<code>${p.v}</code>` : `<${p.t}>${show(p.c)}</${p.t}>`))
    .join('');
}

describe('parseInline', () => {
  test.each([
    ['plain text', 'plain text'],
    ['**TCP** is reliable', '<strong>TCP</strong> is reliable'],
    ['the **Transmission Control Protocol**.', 'the <strong>Transmission Control Protocol</strong>.'],
    ['use `SELECT *` here', 'use <code>SELECT *</code> here'],
    ['*really* fast and _very_ safe', '<em>really</em> fast and <em>very</em> safe'],
    ['__bold__ too', '<strong>bold</strong> too'],
    ['**a *nested* word**', '<strong>a <em>nested</em> word</strong>'],
    ['`**not bold**` in code', '<code>**not bold**</code> in code'],
    // Things that must stay literal.
    ['snake_case_name and file_path', 'snake_case_name and file_path'],
    ['2 * 3 * 4', '2 * 3 * 4'],
    ['a ** b', 'a ** b'],
    ['<script>alert(1)</script>', '<script>alert(1)</script>'],
  ])('%p', (input, expected) => {
    expect(show(parseInline(input))).toBe(expected);
  });

  test('HTML stays a text node', () => {
    expect(parseInline('<b>x</b>')).toEqual([text('<b>x</b>')]);
  });
});

describe('parseBlocks', () => {
  test('the TCP/UDP chat reply from the bug report renders as paragraphs with bold', () => {
    const reply = [
      "TDP isn't a standard protocol, so I'm guessing you meant TCP.",
      '',
      '**TCP** is the **Transmission Control Protocol**. It is connection-oriented.',
      '',
      '**UDP** is the **User Datagram Protocol**.',
    ].join('\n');
    const blocks = parseBlocks(reply);
    expect(blocks.map((b) => b.t)).toEqual(['p', 'p', 'p']);
    const second = blocks[1] as Extract<Block, { t: 'p' }>;
    expect(show(second.lines[0]!)).toBe(
      '<strong>TCP</strong> is the <strong>Transmission Control Protocol</strong>. It is connection-oriented.',
    );
  });

  test('bullet and numbered lists, with continuation lines', () => {
    const blocks = parseBlocks('Intro:\n- one\n- two\n  continued\n\n3. three\n4) four');
    expect(blocks.map((b) => b.t)).toEqual(['p', 'ul', 'ol']);
    const ul = blocks[1] as Extract<Block, { t: 'ul' }>;
    expect(ul.items.map(show)).toEqual(['one', 'two continued']);
    const ol = blocks[2] as Extract<Block, { t: 'ol' }>;
    expect(ol.start).toBe(3);
    expect(ol.items.map(show)).toEqual(['three', 'four']);
  });

  test('a bold line is not mistaken for a bullet', () => {
    expect(parseBlocks('**Closed:** calls pass')[0]?.t).toBe('p');
  });

  test('fenced code keeps its contents verbatim, markdown included', () => {
    const blocks = parseBlocks('Before\n```python\nif **x**:\n    - y\n```\nAfter');
    expect(blocks).toEqual([
      { t: 'p', lines: [[text('Before')]] },
      { t: 'pre', lang: 'python', v: 'if **x**:\n    - y' },
      { t: 'p', lines: [[text('After')]] },
    ]);
  });

  test('an unclosed fence runs to the end', () => {
    expect(parseBlocks('```\ncode')).toEqual([{ t: 'pre', lang: '', v: 'code' }]);
  });

  test('headings and single line breaks', () => {
    const blocks = parseBlocks('## Why it works\nline one\nline two\r\n');
    expect(blocks[0]).toEqual({ t: 'h', level: 2, c: [text('Why it works')] });
    expect((blocks[1] as Extract<Block, { t: 'p' }>).lines).toHaveLength(2);
  });

  test('plain bank text is unchanged: one paragraph per blank-line block', () => {
    expect(parseBlocks('A B-tree keeps keys sorted.\n\nIt splits full nodes.')).toEqual([
      { t: 'p', lines: [[text('A B-tree keeps keys sorted.')]] },
      { t: 'p', lines: [[text('It splits full nodes.')]] },
    ]);
  });
});
