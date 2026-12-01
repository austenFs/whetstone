// Low-poly, N64-style vector art: the red panda buddy, the five blades, the
// whetstone scene, the edge bar and the favicon. Flat-shaded polygons only.
// These are vector stand-ins for pre-rendered sprite sheets; see README "Art".
const pts = (p) => p.map(([x, y]) => `${x},${y}`).join(' ');
const poly = (p, fill, cls = '') => `<polygon class="${cls}" points="${pts(p)}" fill="${fill}"/>`;
const C = {
    fur: '#c8562b',
    furLight: '#e07a45',
    furDark: '#9c3f1d',
    dark: '#3b1f14',
    darker: '#2a150d',
    white: '#f6efe6',
    eye: '#1a0f0a',
    nose: '#1a0f0a',
    page: '#f3ead6',
    pageShade: '#ddd0b4',
    line: '#b9ab8e',
    cover: '#5b3a8c',
    pencil: '#f2c14e',
    pencilTip: '#3a2a22',
    accent: '#e86f40',
};
// ---------- red panda (64×64, 3/4 view facing a notebook to the right) ----------
export function pandaSvg() {
    const tail = [
        poly([
            [22, 46],
            [16, 41],
            [12, 46],
            [18, 51],
        ], C.fur),
        poly([
            [16, 41],
            [11, 35],
            [7, 40],
            [12, 46],
        ], C.dark),
        poly([
            [11, 35],
            [9, 28],
            [4, 32],
            [7, 40],
        ], C.furLight),
        poly([
            [9, 28],
            [11, 22],
            [5, 24],
            [4, 32],
        ], C.dark),
        poly([
            [11, 22],
            [15, 19],
            [9, 19],
            [5, 24],
        ], C.darker),
    ].join('');
    const body = [
        poly([
            [20, 34],
            [34, 32],
            [40, 44],
            [37, 56],
            [22, 56],
            [18, 46],
        ], C.fur),
        poly([
            [20, 34],
            [18, 46],
            [22, 56],
            [26, 45],
        ], C.furDark),
        poly([
            [30, 40],
            [38, 44],
            [36, 54],
            [30, 52],
        ], C.dark),
        poly([
            [21, 55],
            [27, 55],
            [27, 60],
            [20, 60],
        ], C.darker),
        poly([
            [31, 55],
            [36, 54],
            [37, 60],
            [31, 60],
        ], C.darker),
    ].join('');
    const ears = poly([
        [20, 18],
        [19, 9],
        [26, 14],
    ], C.fur) +
        poly([
            [21, 16],
            [20, 11],
            [24, 14],
        ], C.darker) +
        poly([
            [34, 13],
            [40, 7],
            [42, 17],
        ], C.fur) +
        poly([
            [36, 13],
            [40, 9],
            [41, 15],
        ], C.darker);
    const head = [
        poly([
            [18, 22],
            [24, 14],
            [36, 13],
            [44, 20],
            [44, 28],
            [38, 34],
            [24, 34],
            [18, 28],
        ], C.fur),
        poly([
            [24, 14],
            [36, 13],
            [34, 19],
            [26, 19],
        ], C.furLight),
        poly([
            [18, 22],
            [24, 14],
            [26, 19],
            [22, 26],
        ], C.furDark),
        poly([
            [26, 22],
            [32, 20],
            [37, 24],
            [35, 30],
            [28, 30],
            [24, 26],
        ], C.white),
        poly([
            [38, 23],
            [43, 21],
            [44, 27],
            [40, 29],
        ], C.white),
        poly([
            [26, 18],
            [29, 17],
            [29, 19],
        ], C.white),
        poly([
            [35, 17],
            [38, 17],
            [37, 19],
        ], C.white),
        poly([
            [30, 26],
            [31.5, 30],
            [29, 30],
        ], C.furDark),
        poly([
            [38, 27],
            [41, 26],
            [40, 28.5],
        ], C.nose),
    ].join('');
    const eyes = `<g class="p-eyes">${poly([
        [27, 23],
        [29, 22],
        [30, 24],
        [28, 25],
    ], C.eye)}${poly([
        [34, 23],
        [36, 22],
        [37, 24],
        [35, 25],
    ], C.eye)}</g>`;
    const eyesClosed = `<g class="p-eyes-closed">${poly([
        [27, 24],
        [30, 23.6],
        [30, 24.4],
        [27, 24.8],
    ], C.eye)}${poly([
        [34, 24],
        [37, 23.6],
        [37, 24.4],
        [34, 24.8],
    ], C.eye)}</g>`;
    const bookOpen = `<g class="p-book-open">
    ${poly([
        [38, 46],
        [48, 44],
        [49, 54],
        [39, 56],
    ], C.pageShade)}
    <g class="p-page">${poly([
        [48, 44],
        [59, 46],
        [58, 56],
        [49, 54],
    ], C.page)}</g>
    <polyline points="40,48.5 47,47" stroke="${C.line}" stroke-width="0.6" fill="none"/>
    <polyline points="40,51 47,49.5" stroke="${C.line}" stroke-width="0.6" fill="none"/>
    <polyline points="40,53.5 47,52" stroke="${C.line}" stroke-width="0.6" fill="none"/>
    <path class="p-scribble" d="M50,48 l1.5,-1 l1.5,1 l1.5,-1 l1.5,1 l1.5,-1 M50,51 l1.5,-1 l1.5,1 l1.5,-1 l1.5,1 l1.5,-1" stroke="${C.dark}" stroke-width="0.7" fill="none"/>
  </g>`;
    const bookClosed = `<g class="p-book-closed">${poly([
        [40, 51],
        [52, 49],
        [54, 57],
        [42, 59],
    ], C.cover)}${poly([
        [40, 51],
        [42, 59],
        [41, 59.5],
        [39, 52],
    ], C.page)}</g>`;
    const arm = `<g class="p-arm">${poly([
        [33, 37],
        [37, 36],
        [48, 47],
        [45, 50],
    ], C.darker)}${poly([
        [46, 47],
        [52, 41],
        [53.5, 42.5],
        [47.5, 48.5],
    ], C.pencil)}${poly([
        [52, 41],
        [54.5, 39],
        [53.5, 42.5],
    ], C.pencilTip)}</g>`;
    const q = `<text class="p-q" x="46" y="9" font-family="system-ui, sans-serif" font-size="12" font-weight="800" fill="${C.accent}">?</text>`;
    const z = `<text class="p-z" x="45" y="11" font-family="system-ui, sans-serif" font-size="8" font-weight="700" fill="${C.line}">z</text>`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" shape-rendering="crispEdges">
    <g class="p-tail">${tail}</g>
    <g class="p-body-group">${body}</g>
    ${bookClosed}${bookOpen}
    <g class="p-head"><g class="p-ears">${ears}</g>${head}${eyes}${eyesClosed}</g>
    ${arm}${q}${z}
  </svg>`;
}
/** 32 px head for the favicon, by state. */
export function faviconSvg(state) {
    const marker = state === 'asking'
        ? `<text x="22" y="12" font-family="system-ui,sans-serif" font-size="13" font-weight="800" fill="${C.accent}">?</text>`
        : '';
    const tilt = state === 'writing' ? 'rotate(12 16 20)' : state === 'asking' ? 'rotate(-8 16 20)' : '';
    const eyes = state === 'idle' || state === 'dozing'
        ? `${poly([
            [10, 17],
            [14, 16.5],
            [14, 17.5],
            [10, 18],
        ], C.eye)}${poly([
            [18, 17],
            [22, 16.5],
            [22, 17.5],
            [18, 18],
        ], C.eye)}`
        : `${poly([
            [10, 16],
            [13, 15],
            [14, 18],
            [11, 19],
        ], C.eye)}${poly([
            [18, 16],
            [21, 15],
            [22, 18],
            [19, 19],
        ], C.eye)}`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><g transform="${tilt}">
    ${poly([
        [4, 10],
        [6, 2],
        [12, 7],
    ], C.fur)}${poly([
        [20, 7],
        [26, 2],
        [28, 10],
    ], C.fur)}
    ${poly([
        [3, 14],
        [9, 6],
        [23, 6],
        [29, 14],
        [28, 23],
        [21, 29],
        [11, 29],
        [4, 23],
    ], C.fur)}
    ${poly([
        [8, 14],
        [15, 12],
        [16, 22],
        [9, 22],
    ], C.white)}${poly([
        [17, 12],
        [24, 14],
        [23, 22],
        [16, 22],
    ], C.white)}
    ${eyes}${poly([
        [14, 22],
        [18, 22],
        [16, 25],
    ], C.nose)}
  </g>${marker}</svg>`;
}
export const BLADES = [
    {
        // Knife
        length: 62,
        handle: [
            [0, -2.5],
            [20, -3],
            [20, 3],
            [0, 2.5],
        ],
        body: [
            [21, -3],
            [54, -3],
            [62, 0.5],
            [21, 3.5],
        ],
        edge: [
            [21, 2],
            [60, 0.7],
            [62, 0.5],
            [21, 3.5],
        ],
        fuller: [
            [21, -3],
            [54, -3],
            [50, -1.2],
            [21, -1.2],
        ],
        bevel: [
            [21, 2],
            [61, 0.6],
        ],
        nicks: [
            [
                [30, 3.4],
                [31, 2.4],
                [32, 3.3],
            ],
            [
                [44, 2.9],
                [45, 2],
                [46, 2.8],
            ],
        ],
    },
    {
        // Dagger
        length: 66,
        pommel: [
            [-3, -3],
            [0, -3],
            [0, 3],
            [-3, 3],
        ],
        handle: [
            [0, -2],
            [18, -2],
            [18, 2],
            [0, 2],
        ],
        guard: [
            [18, -6],
            [21, -6],
            [21, 6],
            [18, 6],
        ],
        body: [
            [21, -3.5],
            [60, -1],
            [66, 0],
            [60, 1],
            [21, 3.5],
        ],
        edge: [
            [21, 2],
            [60, 0.6],
            [66, 0],
            [60, 1],
            [21, 3.5],
        ],
        fuller: [
            [21, -0.6],
            [56, -0.3],
            [56, 0.3],
            [21, 0.6],
        ],
        bevel: [
            [21, 2],
            [66, 0],
        ],
        nicks: [
            [
                [30, 3.3],
                [31, 2.3],
                [32, 3.2],
            ],
            [
                [46, 2.2],
                [47, 1.4],
                [48, 2],
            ],
        ],
    },
    {
        // Short sword
        length: 76,
        handle: [
            [0, -2],
            [16, -2],
            [16, 2],
            [0, 2],
        ],
        guard: [
            [16, -7],
            [19, -7],
            [19, 7],
            [16, 7],
        ],
        body: [
            [19, -4],
            [70, -3],
            [76, 0],
            [70, 3],
            [19, 4],
        ],
        edge: [
            [19, 2.6],
            [70, 1.8],
            [76, 0],
            [70, 3],
            [19, 4],
        ],
        fuller: [
            [19, -0.7],
            [64, -0.5],
            [64, 0.5],
            [19, 0.7],
        ],
        bevel: [
            [19, 2.6],
            [76, 0],
        ],
        nicks: [
            [
                [32, 3.8],
                [33, 2.8],
                [34, 3.7],
            ],
            [
                [52, 3.3],
                [53, 2.4],
                [54, 3.2],
            ],
        ],
    },
    {
        // Longsword
        length: 86,
        pommel: [
            [-4, -3],
            [0, -3],
            [0, 3],
            [-4, 3],
        ],
        handle: [
            [0, -2],
            [22, -2],
            [22, 2],
            [0, 2],
        ],
        guard: [
            [22, -9],
            [25, -9],
            [25, 9],
            [22, 9],
        ],
        body: [
            [25, -3.5],
            [80, -2.5],
            [86, 0],
            [80, 2.5],
            [25, 3.5],
        ],
        edge: [
            [25, 2.2],
            [80, 1.5],
            [86, 0],
            [80, 2.5],
            [25, 3.5],
        ],
        fuller: [
            [25, -0.6],
            [72, -0.4],
            [72, 0.4],
            [25, 0.6],
        ],
        bevel: [
            [25, 2.2],
            [86, 0],
        ],
        nicks: [
            [
                [38, 3.3],
                [39, 2.3],
                [40, 3.2],
            ],
            [
                [60, 2.9],
                [61, 2],
                [62, 2.8],
            ],
        ],
    },
    {
        // Katana (curved, sori toward the tip)
        length: 88,
        handle: [
            [0, -2.4],
            [22, -2.6],
            [22, 2.6],
            [0, 2.4],
        ],
        guard: [
            [22, -5],
            [24, -6],
            [26, -5],
            [26, 5],
            [24, 6],
            [22, 5],
        ],
        body: [
            [26, -2.5],
            [60, -3.5],
            [82, -6],
            [88, -8],
            [84, -4.8],
            [60, 0.5],
            [26, 2.6],
        ],
        edge: [
            [26, 1.4],
            [60, -0.7],
            [84, -5.4],
            [88, -8],
            [84, -4.8],
            [60, 0.5],
            [26, 2.6],
        ],
        fuller: [
            [26, -2.5],
            [60, -3.5],
            [82, -6],
            [80, -5.4],
            [60, -2.6],
            [26, -1.6],
        ],
        bevel: [
            [26, 1.4],
            [60, -0.7],
            [84, -5.4],
            [88, -8],
        ],
        nicks: [
            [
                [36, 2.3],
                [37, 1.3],
                [38, 2.1],
            ],
            [
                [66, -0.4],
                [67, -1.3],
                [68, -0.5],
            ],
        ],
    },
];
function bladeGroup(i, clipId) {
    const b = BLADES[Math.max(0, Math.min(BLADES.length - 1, i))];
    const handleWrap = Array.from({ length: Math.floor((b.handle[1]?.[0] ?? 20) / 4) }, (_, k) => poly([
        [k * 4 + 1, -2],
        [k * 4 + 3, 0],
        [k * 4 + 1, 2],
        [k * 4 - 1, 0],
    ], '#6b4a3a')).join('');
    return `
    <clipPath id="${clipId}"><polygon points="${pts(b.body)}"/></clipPath>
    ${b.pommel ? poly(b.pommel, '#8d7b57') : ''}
    ${poly(b.handle, 'var(--handle)')}${handleWrap}
    ${b.guard ? poly(b.guard, '#8d7b57') : ''}
    ${poly(b.body, 'var(--steel)')}
    ${poly(b.fuller, 'var(--steel-dark)')}
    ${poly(b.edge, 'var(--steel-dark)', 'b-edge')}
    <polyline class="b-bevel" points="${pts(b.bevel)}" fill="none" stroke="none"/>
    ${b.nicks.map((n) => poly(n, 'var(--bg)', 'b-nick')).join('')}
    <g clip-path="url(#${clipId})"><polygon class="s-glint" points="-8,-12 -2,-12 -10,12 -16,12" fill="#ffffff"/></g>`;
}
// ---------- blade-on-stone scene (96×96) ----------
export function sceneSvg(bladeIndex, scratches) {
    const b = BLADES[Math.max(0, Math.min(BLADES.length - 1, bladeIndex))];
    const scale = 78 / (b.length + 4);
    const scratchLines = Array.from({ length: Math.min(12, scratches) }, (_, k) => {
        const x = 22 + k * 5;
        const y = 61.5 - k * 0.25;
        return `<line x1="${x}" y1="${y}" x2="${x + 3}" y2="${y + 2.5}" stroke="var(--stone-side)" stroke-width="0.9"/>`;
    }).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" shape-rendering="geometricPrecision">
    <g class="s-stone">
      ${poly([
        [12, 60],
        [84, 56],
        [90, 62],
        [18, 67],
    ], 'var(--stone-top)')}
      ${poly([
        [18, 67],
        [90, 62],
        [90, 74],
        [18, 80],
    ], 'var(--stone-front)')}
      ${poly([
        [12, 60],
        [18, 67],
        [18, 80],
        [12, 72],
    ], 'var(--stone-side)')}
      ${scratchLines}
      <path class="s-crack" d="M44,67.5 l4,3 l-2.5,3.5 l4.5,3 l-1.5,2" stroke="var(--fg)" stroke-width="0.9" fill="none"/>
      <path class="s-hairline" d="M60,66 l3,2 l-1,2" stroke="var(--fg)" stroke-width="0.6" fill="none"/>
    </g>
    ${poly([
        [47, 72],
        [50, 71],
        [49.5, 74],
    ], 'var(--stone-front)', 's-chip')}
    ${poly([
        [51, 74],
        [53.5, 73.5],
        [52, 76],
    ], 'var(--stone-side)', 's-chip')}
    <circle class="s-dust" cx="49" cy="79" r="4" fill="var(--stone-top)"/>
    <g class="s-blade" transform="translate(9 53) rotate(-4) scale(${scale.toFixed(3)})">${bladeGroup(bladeIndex, 'scene-clip')}</g>
    <g class="s-sparks">
      ${[0, 1, 2, 3, 4]
        .map(() => poly([
        [62, 56],
        [63, 55],
        [64, 56],
        [63, 57],
    ], '#ffd27a', 's-spark'))
        .join('')}
    </g>
  </svg>`;
}
// ---------- edge bar (heel to tip) ----------
export function edgeBarSvg(pct, id) {
    const x0 = 34;
    const tip = 400;
    const p = Math.max(0, Math.min(1, pct));
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 22" preserveAspectRatio="none">
    <defs><clipPath id="${id}-clip"><polygon points="${x0},13 380,13.5 ${tip},11 380,16 ${x0},18"/></clipPath></defs>
    ${poly([
        [0, 8],
        [26, 8],
        [26, 14],
        [0, 14],
    ], 'var(--handle)')}
    ${poly([
        [26, 4],
        [32, 4],
        [32, 18],
        [26, 18],
    ], '#8d7b57')}
    ${poly([
        [x0, 4],
        [380, 6],
        [tip, 11],
        [380, 16],
        [x0, 18],
    ], 'var(--steel)')}
    ${poly([
        [x0, 13],
        [380, 13.5],
        [tip, 11],
        [380, 16],
        [x0, 18],
    ], 'var(--steel-dark)')}
    <g clip-path="url(#${id}-clip)">
      <rect class="e-polished" x="${x0}" y="10" width="${tip - x0}" height="9" fill="var(--steel-bright)" data-pct="${p}"/>
      <line x1="${x0}" y1="13.2" x2="${tip}" y2="12" stroke="var(--accent)" stroke-width="0.8" class="e-polished" data-pct="${p}"/>
    </g>
    <polygon class="e-glint" points="${x0},4 ${x0 + 8},4 ${x0 + 2},18 ${x0 - 6},18" fill="#ffffff"/>
    <polygon class="e-nick" points="0,18 3,14 6,18" fill="var(--bg)"/>
    <g class="e-spark-group">
      ${[0, 1, 2]
        .map(() => poly([
        [0, 13],
        [1.5, 11.5],
        [3, 13],
        [1.5, 14.5],
    ], '#ffd27a', 'e-spark'))
        .join('')}
    </g>
  </svg>`;
}
/** Position the polished fill, the frontier nick and the sparks after the SVG is in the DOM. */
export function setEdgeBar(root, pct) {
    const x0 = 34;
    const span = 400 - x0;
    const p = Math.max(0, Math.min(1, pct));
    root.querySelectorAll('.e-polished').forEach((el) => {
        el.style.transform = `scaleX(${p})`;
    });
    const fx = x0 + span * p;
    root.querySelector('.e-nick')?.setAttribute('transform', `translate(${fx - 3} 0)`);
    root.querySelector('.e-spark-group')?.setAttribute('transform', `translate(${fx - 1.5} 0)`);
}
