// /stats: overall level, per-topic edge bars, streak, weakest topics, 30-day activity, the ladder.

import { api } from './api.js';
import { $, h, svg } from './dom.js';
import { edgeBarSvg, setEdgeBar } from './art.js';
import type { StatsResponse } from '../shared/types.js';

async function load(): Promise<void> {
  let s: StatsResponse;
  try {
    s = await api<StatsResponse>('GET', '/api/stats');
  } catch (e) {
    $('#overall').textContent = `Could not load stats: ${(e as Error).message}`;
    return;
  }
  $('#overall').textContent = `${s.overall.label} · ${s.overall.xp} XP total`;

  const grid = $('#stat-grid');
  const last30 = s.last30.reduce((a, d) => a + d.count, 0);
  grid.append(
    h('div', { class: 'stat' }, h('b', {}, `${s.streak}`), h('span', {}, 'day streak')),
    h('div', { class: 'stat' }, h('b', {}, `${last30}`), h('span', {}, 'answered, last 30 days')),
    h('div', { class: 'stat' }, h('b', {}, s.weakest.join(', ') || '—'), h('span', {}, 'weakest topics')),
  );

  const topics = $('#topics');
  s.topics.forEach((t, i) => {
    const bar = h('div', { class: 'edgebar' });
    bar.append(svg(edgeBarSvg(t.pct, `t${i}`)));
    setEdgeBar(bar, t.pct);
    const acc = t.accuracy === null ? '' : ` · ${Math.round(t.accuracy * 100)}%`;
    topics.append(
      h(
        'div',
        { class: 'topic-row' },
        h('span', {}, t.enabled ? t.topic : `${t.topic} (off)`),
        bar,
        h('span', { class: 'lv' }, `Lv ${t.level} · ${t.rank}${acc}`),
      ),
    );
  });

  const max = Math.max(1, ...s.last30.map((d) => d.count));
  const row = $('#last30');
  for (const d of s.last30) {
    const bar = h('span', { title: `${d.day}: ${d.count}` });
    bar.style.height = `${Math.max(2, (d.count / max) * 100)}%`;
    row.append(bar);
  }

  const ladder = $('#ladder');
  for (const r of s.ladder) {
    const cls = r.level === Math.min(19, s.overall.level) ? 'current' : r.level < s.overall.level ? 'reached' : '';
    ladder.append(h('div', { class: cls }, `Lv ${r.level} · ${r.name}`));
  }
}

void load();
