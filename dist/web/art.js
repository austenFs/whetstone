// Small static graphics: the rank badge blade icon, the segmented XP ticks and the favicon.
import { h } from './dom.js';
const pts = (p) => p.map(([x, y]) => `${x},${y}`).join(' ');
/** One flat silhouette per blade (Knife, Dagger, Short Sword, Longsword, Katana), drawn left to right in a 24×8 box. */
const BLADE_ICONS = [
    {
        handle: [
            [0, 3],
            [8, 3],
            [8, 5],
            [0, 5],
        ],
        blade: [
            [8.5, 2.6],
            [20, 2.6],
            [23, 4.2],
            [8.5, 5.4],
        ],
    },
    {
        handle: [
            [0, 3.2],
            [7, 3.2],
            [7, 4.8],
            [0, 4.8],
        ],
        guard: [
            [7, 1.5],
            [8.2, 1.5],
            [8.2, 6.5],
            [7, 6.5],
        ],
        blade: [
            [8.2, 2.8],
            [21, 3.6],
            [24, 4],
            [21, 4.4],
            [8.2, 5.2],
        ],
    },
    {
        handle: [
            [0, 3.3],
            [6, 3.3],
            [6, 4.7],
            [0, 4.7],
        ],
        guard: [
            [6, 1],
            [7.2, 1],
            [7.2, 7],
            [6, 7],
        ],
        blade: [
            [7.2, 2.9],
            [21.5, 3.3],
            [24, 4],
            [21.5, 4.7],
            [7.2, 5.1],
        ],
    },
    {
        handle: [
            [0, 3.4],
            [5.5, 3.4],
            [5.5, 4.6],
            [0, 4.6],
        ],
        guard: [
            [5.5, 0.5],
            [6.6, 0.5],
            [6.6, 7.5],
            [5.5, 7.5],
        ],
        blade: [
            [6.6, 3.1],
            [22.5, 3.5],
            [24, 4],
            [22.5, 4.5],
            [6.6, 4.9],
        ],
    },
    {
        handle: [
            [0, 3.6],
            [6.5, 3.4],
            [6.5, 4.8],
            [0, 4.6],
        ],
        guard: [
            [6.5, 2.4],
            [7.5, 2.4],
            [7.5, 5.8],
            [6.5, 5.8],
        ],
        blade: [
            [7.5, 3.4],
            [15, 3.1],
            [21, 2.4],
            [24, 1.4],
            [21.5, 3.1],
            [15, 4.4],
            [7.5, 4.8],
        ],
    },
];
/** Static blade silhouette for the rank badge. Trusted markup (no user text). */
export function bladeIconSvg(bladeIndex) {
    const b = BLADE_ICONS[Math.max(0, Math.min(BLADE_ICONS.length - 1, bladeIndex))];
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 8" aria-hidden="true">
    <polygon class="bi-handle" points="${pts(b.handle)}"/>
    ${b.guard ? `<polygon class="bi-guard" points="${pts(b.guard)}"/>` : ''}
    <polygon class="bi-blade" points="${pts(b.blade)}"/>
  </svg>`;
}
export const TICKS = 20;
/** Segmented progress: a row of ticks, the first `round(pct × n)` filled. */
export function ticks(pct, n = TICKS, label) {
    const p = Math.max(0, Math.min(1, pct));
    const filled = Math.round(p * n);
    const row = h('div', {
        class: 'ticks',
        role: 'progressbar',
        'aria-valuemin': 0,
        'aria-valuemax': 100,
        'aria-valuenow': Math.round(p * 100),
        'aria-label': label ?? 'Progress to next rank',
    });
    for (let i = 0; i < n; i++)
        row.append(h('span', { class: i < filled ? 'tick on' : 'tick' }));
    return row;
}
/** Favicon: a plain dot coloured by Claude's state; "?" when Claude needs you. */
export function faviconSvg(state) {
    const fill = state === 'asking' ? '#e86f40' : state === 'writing' ? '#3d7bd9' : '#9a9ea6';
    const mark = state === 'asking'
        ? '<text x="16" y="22" text-anchor="middle" font-family="system-ui,sans-serif" font-size="18" font-weight="800" fill="#fff">?</text>'
        : '';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="${fill}"/>${mark}</svg>`;
}
