// Quiz page: minimal focus mode. One question on screen; state streams over SSE.

import { api, eventsUrl, pinnedSession } from './api.js';
import { $, clear, h, richText, svg } from './dom.js';
import { edgeBarSvg, faviconSvg, pandaSvg, sceneSvg, setEdgeBar } from './art.js';
import { playCrack, playWhet } from './sound.js';
import type { AnswerResult, BatchItem, LearnResponse, ViewState } from '../shared/types.js';

const DOZE_AFTER_MS = 10 * 60 * 1000;
const TOPIC_LABEL: Record<string, string> = {
  databases: 'Databases',
  microservices: 'Microservices',
  algorithms: 'Algorithms',
  networking: 'Networking',
  'system-design': 'System design',
  security: 'Security',
  repo: 'This repo',
  diff: 'This change',
};

interface LearnState extends LearnResponse {
  qid: string;
}

const ui = {
  view: null as ViewState | null,
  session: pinnedSession,
  feedbackFor: null as string | null,
  selected: null as number | null,
  learn: null as LearnState | null,
  tryNow: new Set<string>(),
  drafts: new Map<string, string>(),
  prevStatus: new Map<string, BatchItem['status']>(),
  skipArmedUntil: 0,
  dismissedEnd: false,
  busy: false,
  error: '',
  mainSig: '',
  sceneSig: '',
  bladeIndex: -1,
  cracked: false,
};

const main = $('#main');
const buddyEl = $('#buddy');
const sceneEl = $('#scene');
const edgebarEl = $('#edgebar');
const toastEl = $('#toast');
const sheetEl = $('#sheet');
const switchEl = $('#session-switch') as HTMLSelectElement;

buddyEl.append(svg(pandaSvg()));
edgebarEl.append(svg(edgeBarSvg(0, 'bar')));

// ---------- helpers ----------

const topicLabel = (t: string) =>
  TOPIC_LABEL[t] ?? t.replace(/(^|[-_ ])(\w)/g, (_m, s: string, c: string) => `${s ? ' ' : ''}${c.toUpperCase()}`);
const pending = (v: ViewState) => v.items.filter((i) => i.status === 'pending');
const current = (v: ViewState): BatchItem | undefined => {
  if (ui.feedbackFor) {
    const fb = v.items.find((i) => i.q.id === ui.feedbackFor);
    if (fb) return fb;
    ui.feedbackFor = null;
  }
  return pending(v)[0];
};

let toastTimer = 0;
function toast(text: string, action?: { label: string; run: () => void }, ms = 4000): void {
  clear(toastEl);
  toastEl.append(h('span', {}, text));
  if (action) toastEl.append(h('button', { type: 'button', onclick: () => (action.run(), hideToast()) }, action.label));
  toastEl.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(hideToast, ms);
}
function hideToast(): void {
  toastEl.hidden = true;
}

function restartClass(el: Element, cls: string, ms: number): void {
  el.classList.remove(cls);
  void (el as HTMLElement).offsetWidth; // restart the CSS animation
  el.classList.add(cls);
  window.setTimeout(() => el.classList.remove(cls), ms);
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: Record<string, unknown>): Promise<T | null> {
  try {
    ui.error = '';
    return await api<T>(method, path, body === undefined ? undefined : { session: ui.view?.session, ...body });
  } catch (e) {
    ui.error = (e as Error).message;
    toast(`Something went wrong: ${ui.error}`);
    return null;
  }
}

// ---------- animation ----------

function animate(result: AnswerResult): void {
  const v = ui.view;
  const svgEl = sceneEl.querySelector('svg');
  if (!svgEl || !v || v.animation === 'off') return;
  const xpEl = $('#xp-float');
  if (result.revealed) return;
  if (result.score >= 0.75) {
    restartClass(svgEl, 'anim-correct', 1000);
    if (v.sound) playWhet(3);
    restartClass(edgebarEl, 'flash', 700);
    edgebarEl.classList.remove('nicked');
  } else if (result.score >= 0.5) {
    restartClass(svgEl, 'anim-partial', 700);
    if (v.sound) playWhet(1);
    edgebarEl.classList.remove('nicked');
  } else {
    restartClass(svgEl, 'anim-wrong', 1300);
    if (v.sound) playCrack();
    edgebarEl.classList.add('nicked');
    ui.cracked = true;
    window.setTimeout(() => sceneEl.querySelector('svg')?.classList.toggle('cracked', ui.cracked), 1250);
  }
  // The "+XP" label floats via a sibling selector on the scene's animation class.
  xpEl.textContent = result.xp > 0 ? `+${result.xp} XP` : '';
  if (result.rankUp) {
    window.setTimeout(() => {
      ui.sceneSig = ''; // force the blade swap
      renderTop();
      const s = sceneEl.querySelector('svg');
      if (s) restartClass(s, 'anim-rankup', 1300);
      restartClass(edgebarEl, 'rankup', 1300);
      toast(`Rank up: ${result.rankUp?.name}`);
    }, 950);
  } else if (result.topicLevelUp) {
    toast(
      `${topicLabel(result.topicLevelUp.topic)} is now Lv ${result.topicLevelUp.level} · ${result.topicLevelUp.rank}`,
    );
  }
}

// ---------- top bar ----------

function renderTop(): void {
  const v = ui.view;
  if (!v) return;
  const dozing = v.buddy === 'idle' && Date.now() - v.buddySince > DOZE_AFTER_MS;
  buddyEl.className = `buddy buddy--${v.buddy}${dozing ? ' buddy--dozing' : ''}`;
  buddyEl.setAttribute(
    'aria-label',
    v.buddy === 'writing'
      ? 'Claude is working'
      : v.buddy === 'asking'
        ? 'Claude needs you in the terminal'
        : 'Claude is idle',
  );

  $('#rank-label').textContent = v.overall.label;
  $('#rank-xp').textContent = `${v.overall.intoLevel} / ${v.overall.levelSpan} XP`;
  $('#rank-heel').textContent = v.overall.rank.name;
  $('#rank-tip').textContent = v.overall.next.name;
  setEdgeBar(edgebarEl, v.overall.pct);

  const answered = v.items.filter((i) => i.status !== 'pending').length;
  const sig = `${v.overall.rank.bladeIndex}:${v.overall.rank.edgeIndex}:${answered}`;
  if (sig !== ui.sceneSig) {
    ui.sceneSig = sig;
    const xp = $('#xp-float');
    clear(sceneEl);
    const s = svg(sceneSvg(v.overall.rank.bladeIndex, answered));
    s.classList.add(`edge-${v.overall.rank.edgeIndex}`);
    if (ui.cracked) s.classList.add('cracked');
    sceneEl.append(s, xp);
  }

  document.body.classList.toggle('anim-off', v.animation === 'off');
  document.body.classList.toggle('anim-reduced', v.animation === 'reduced');

  const left = pending(v).length;
  document.title = `${v.buddy === 'asking' ? '? ' : ''}${left ? `(${left}) ` : ''}whetstone`;
  const fav = document.getElementById('favicon') as HTMLLinkElement | null;
  if (fav) fav.href = `data:image/svg+xml,${encodeURIComponent(faviconSvg(dozing ? 'dozing' : v.buddy))}`;

  // Session switcher: shown only when several sessions have the quiz on.
  const others = v.sessions;
  switchEl.hidden = others.length < 2;
  if (!switchEl.hidden) {
    clear(switchEl);
    for (const s of others)
      switchEl.append(
        h('option', { value: s.id, selected: s.id === v.session }, `${s.label}${s.buddy === 'asking' ? ' ?' : ''}`),
      );
  }
  $('#pause-btn').textContent = v.mode === 'on' ? 'pause quiz' : 'resume quiz';
}

// ---------- main column ----------

function stateScreen(title: string, text: string, ...actions: (HTMLElement | null)[]): HTMLElement {
  return h(
    'div',
    { class: 'state' },
    h('h2', {}, title),
    text ? h('p', {}, text) : null,
    h('div', { class: 'actions' }, ...actions),
  );
}

function meta(item: BatchItem): HTMLElement {
  const q = item.q;
  return h(
    'div',
    { class: 'meta' },
    h('span', {}, `${topicLabel(q.topic)} · T${q.tier}`),
    q.source !== 'bank' ? h('span', { class: `tag ${q.source}` }, q.source) : null,
    q.kind === 'free' ? h('span', { class: 'tag' }, 'free text') : null,
  );
}

function questionView(item: BatchItem): HTMLElement {
  const q = item.q;
  const wrap = h('article', { 'aria-labelledby': 'q-prompt' }, meta(item));
  const prompt = h('div', { class: 'prompt', id: 'q-prompt' });
  prompt.append(richText(q.prompt));
  wrap.append(prompt);
  if (ui.tryNow.has(q.id) || item.learnedFirst)
    wrap.append(h('p', { class: 'notice' }, 'Answering after the learn card earns half XP.'));

  const idk = h(
    'button',
    { type: 'button', class: 'link', onclick: () => void openLearn(q.id, 'card') },
    "I don't know",
  );
  if (q.kind === 'mc' && q.options) {
    const list = h('ul', { class: 'options', role: 'listbox', 'aria-label': 'Options' });
    q.options.forEach((opt, i) => {
      const btn = h(
        'button',
        {
          type: 'button',
          class: 'option',
          'aria-pressed': String(ui.selected === i),
          onclick: () => {
            ui.selected = i;
            render(true);
          },
          ondblclick: () => {
            ui.selected = i;
            void submit();
          },
        },
        h('span', { class: 'key' }, String(i + 1)),
        h('span', {}, richText(opt)),
      );
      list.append(h('li', {}, btn));
    });
    wrap.append(
      list,
      h(
        'div',
        { class: 'actions' },
        h(
          'button',
          { type: 'button', class: 'btn', disabled: ui.selected === null || ui.busy, onclick: () => void submit() },
          'Submit',
        ),
        idk,
        h('span', { class: 'hint' }, '1–4 · Enter'),
      ),
    );
  } else {
    const ta = h('textarea', {
      class: 'free',
      id: 'free-answer',
      'aria-label': 'Your answer',
      placeholder: 'Your answer…',
      oninput: (e: Event) => {
        const t = e.target as HTMLTextAreaElement;
        ui.drafts.set(q.id, t.value);
        grow(t);
      },
    });
    ta.value = ui.drafts.get(q.id) ?? '';
    wrap.append(
      ta,
      h(
        'div',
        { class: 'actions' },
        h('button', { type: 'button', class: 'btn', disabled: ui.busy, onclick: () => void submit() }, 'Submit'),
        idk,
        h('span', { class: 'hint' }, 'Ctrl/⌘ + Enter'),
      ),
    );
    requestAnimationFrame(() => {
      grow(ta);
      ta.focus();
    });
  }
  return wrap;
}

function grow(t: HTMLTextAreaElement): void {
  t.style.height = 'auto';
  t.style.height = `${Math.max(120, t.scrollHeight + 2)}px`;
}

function scoreLine(r: AnswerResult, kind: 'mc' | 'free'): HTMLElement {
  if (r.revealed) return h('p', { class: 'result bad' }, 'Answer revealed · back in review soon');
  if (kind === 'mc')
    return h('p', { class: `result ${r.correct ? 'ok' : 'bad'}` }, r.correct ? 'Correct' : 'Not quite');
  const cls = r.score >= 0.75 ? 'ok' : r.score >= 0.5 ? 'partial' : 'bad';
  return h('p', { class: `result ${cls}` }, `Score ${r.score}`);
}

function feedbackView(item: BatchItem): HTMLElement {
  const q = item.q;
  const r = item.result as AnswerResult;
  const wrap = h('article', {}, meta(item));
  const prompt = h('div', { class: 'prompt' });
  prompt.append(richText(q.prompt));
  wrap.append(prompt);

  if (q.kind === 'mc' && q.options) {
    const list = h('ul', { class: 'options' });
    q.options.forEach((opt, i) => {
      const cls = i === r.answerIndex ? 'correct' : i === r.chosenIndex ? 'wrong' : '';
      list.append(
        h(
          'li',
          {},
          h(
            'button',
            { type: 'button', class: `option ${cls}`, disabled: true },
            h('span', { class: 'key' }, String(i + 1)),
            h('span', {}, richText(opt)),
          ),
        ),
      );
    });
    wrap.append(list);
  } else if (item.userAnswer) {
    wrap.append(h('div', { class: 'yours' }, item.userAnswer));
  }

  wrap.append(scoreLine(r, q.kind));
  if (r.feedback) wrap.append(h('p', { class: 'explain' }, r.feedback));
  if (q.kind === 'free' && r.rubric?.length) {
    const hit = new Set(r.hit ?? []);
    wrap.append(
      h(
        'ul',
        { class: 'rubric' },
        ...r.rubric.map((pt) => h('li', { class: hit.has(pt) ? 'hit' : 'missed' }, `${hit.has(pt) ? '✓' : '·'} ${pt}`)),
      ),
    );
  }
  const ex = h('div', { class: 'explain' });
  ex.append(richText(q.kind === 'free' ? `Reference: ${r.explanation}` : r.explanation));
  wrap.append(ex);
  if (r.evidence.length) {
    wrap.append(
      h(
        'div',
        { class: 'evidence' },
        ...r.evidence.map((e) =>
          h(
            'button',
            {
              type: 'button',
              title: 'Copy path',
              onclick: () =>
                void navigator.clipboard
                  ?.writeText(`${e.path}:${e.lines}`)
                  .then(() => toast(`Copied ${e.path}:${e.lines}`)),
            },
            `${e.path}:${e.lines}`,
          ),
        ),
      ),
    );
  }
  wrap.append(
    h(
      'div',
      { class: 'actions' },
      h('button', { type: 'button', class: 'btn', id: 'next-btn', onclick: next }, 'Next'),
      h('button', { type: 'button', class: 'link', onclick: () => void openLearn(q.id, 'deep') }, 'Learn more'),
      h('button', { type: 'button', class: 'link', onclick: () => void flag(q.id) }, 'Bad question'),
      h('span', { class: 'hint' }, r.xp ? `+${r.xp} XP` : 'Enter'),
    ),
  );
  return wrap;
}

function learnView(l: LearnState, item: BatchItem | undefined): HTMLElement {
  const body = h('div', { class: 'learn-body' });
  body.append(richText(l.text));
  const card = h(
    'section',
    { class: 'learn', 'aria-label': l.kind === 'card' ? 'Learn card' : 'Deep dive' },
    h('h3', {}, l.kind === 'card' ? 'Learn card' : l.depth ? `Deeper · ${l.depth}` : 'Deep dive'),
    body,
  );
  if (l.sources.length) card.append(h('div', { class: 'learn-sources' }, l.sources.join(' · ')));
  const actions = h('div', { class: 'actions' });
  if (l.kind === 'card') {
    actions.append(
      h('button', { type: 'button', class: 'btn', onclick: () => tryNow(l.qid) }, 'Try it now'),
      h('button', { type: 'button', class: 'btn secondary', onclick: () => void reveal(l.qid) }, 'Show answer'),
    );
  } else {
    actions.append(
      h(
        'button',
        { type: 'button', class: 'btn secondary', onclick: () => void openLearn(l.qid, 'deep', l.depth + 1) },
        'Go deeper',
      ),
      h(
        'button',
        {
          type: 'button',
          class: 'btn secondary',
          onclick: () =>
            void navigator.clipboard
              ?.writeText(l.prompt ?? '')
              .then(() => toast('Prompt copied. Paste it into Claude Code.')),
        },
        'Copy as prompt',
      ),
      h('button', { type: 'button', class: 'link', onclick: closeLearn }, 'Back'),
    );
  }
  card.append(actions);
  const wrap = h('div', {});
  if (item) {
    wrap.append(meta(item));
    const prompt = h('div', { class: 'prompt' });
    prompt.append(richText(item.q.prompt));
    wrap.append(prompt);
  }
  wrap.append(card);
  return wrap;
}

function selfGradeCard(item: BatchItem): HTMLElement {
  const r = item.result;
  const grade = (score: number) =>
    void call<AnswerResult>('POST', '/api/selfgrade', { qid: item.q.id, score }).then((res) => res && animate(res));
  return h(
    'section',
    { class: 'selfgrade', 'aria-label': 'Self-grade' },
    h('div', { class: 'meta' }, h('span', {}, 'Grader unavailable · grade yourself')),
    h('div', { class: 'ref' }, h('strong', {}, 'Q: '), item.q.prompt),
    h('div', { class: 'yours' }, item.userAnswer || '(no answer)'),
    h('div', { class: 'ref' }, h('strong', {}, 'Reference: '), r?.reference ?? r?.explanation ?? ''),
    r?.rubric?.length ? h('ul', { class: 'rubric' }, ...r.rubric.map((p) => h('li', {}, p))) : null,
    h(
      'div',
      { class: 'actions' },
      h('button', { type: 'button', class: 'btn secondary', onclick: () => grade(0) }, 'Missed it · 0'),
      h('button', { type: 'button', class: 'btn secondary', onclick: () => grade(0.5) }, 'Partly · 0.5'),
      h('button', { type: 'button', class: 'btn secondary', onclick: () => grade(1) }, 'Got it · 1'),
    ),
  );
}

function mainSignature(v: ViewState): string {
  return JSON.stringify([
    v.session,
    v.mode,
    v.turn,
    v.buddy === 'asking',
    v.generating,
    v.items.map((i) => [i.q.id, i.status, i.learnedFirst]),
    ui.feedbackFor,
    ui.selected,
    ui.learn && [ui.learn.qid, ui.learn.kind, ui.learn.depth],
    ui.dismissedEnd,
    ui.busy,
  ]);
}

function render(force = false): void {
  const v = ui.view;
  renderTop();
  if (!v) return;
  const sig = mainSignature(v);
  if (!force && sig === ui.mainSig) return;
  ui.mainSig = sig;
  clear(main);

  if (!v.session) {
    main.append(
      stateScreen(
        'No session yet',
        'Run /whetstone on in Claude Code, then send a prompt. Questions appear here while Claude works.',
      ),
    );
    return;
  }
  if (v.mode === 'off') {
    main.append(
      stateScreen(
        'Quiz paused',
        'Prompts will not add questions until you resume.',
        h('button', { type: 'button', class: 'btn', onclick: () => void call('POST', '/api/on') }, 'Resume'),
      ),
    );
    return;
  }

  if (v.buddy === 'asking')
    main.append(h('div', { class: 'banner accent', role: 'alert' }, 'Claude needs you in the terminal.'));
  const left = pending(v).length;
  if (!v.turn.running && v.turn.finishedAt && left > 0)
    main.append(h('div', { class: 'banner' }, `Claude finished. ${left} left in this batch.`));
  for (const sg of v.items.filter((i) => i.status === 'selfgrade')) main.append(selfGradeCard(sg));
  const grading = v.items.filter((i) => i.status === 'grading').length;
  if (grading)
    main.append(h('p', { class: 'notice' }, `Grading ${grading} answer${grading > 1 ? 's' : ''} in the background…`));
  if (v.generating.diff) main.append(h('p', { class: 'notice' }, 'Writing questions about this change…'));

  if (ui.learn) {
    main.append(
      learnView(
        ui.learn,
        v.items.find((i) => i.q.id === ui.learn?.qid),
      ),
    );
    return;
  }

  const item = current(v);
  if (item && item.status === 'done' && item.result) {
    main.append(feedbackView(item));
    return;
  }
  if (item && item.status === 'pending') {
    main.append(questionView(item));
    return;
  }

  // Nothing pending.
  const doneThisBatch = v.items.filter((i) => i.status === 'done');
  const xp = doneThisBatch.reduce((a, i) => a + (i.result?.xp ?? 0), 0);
  if (!v.items.length && v.turn.running) {
    main.append(
      h(
        'div',
        { class: 'state' },
        h('p', {}, 'Picking questions'),
        h('div', { class: 'skeleton' }),
        h('div', { class: 'skeleton short' }),
      ),
    );
    return;
  }
  if (v.turn.running && !ui.dismissedEnd) {
    main.append(
      stateScreen(
        'Bonus round?',
        'Everything is answered and Claude is still working.',
        h('button', { type: 'button', class: 'btn', onclick: () => void call('POST', '/api/bonus') }, 'Start'),
        h(
          'button',
          { type: 'button', class: 'btn secondary', onclick: () => ((ui.dismissedEnd = true), render(true)) },
          'Back to terminal',
        ),
      ),
    );
    return;
  }
  const line = doneThisBatch.length
    ? `${doneThisBatch.length} answered · +${xp} XP · ${v.streak}-day streak`
    : v.turn.n
      ? 'Nothing left in this batch.'
      : 'Send a prompt in Claude Code to get your first batch.';
  main.append(stateScreen('Back to terminal', line));
}

// ---------- actions ----------

async function submit(): Promise<void> {
  const v = ui.view;
  const item = v && current(v);
  if (!v || !item || item.status !== 'pending' || ui.busy) return;
  const body: Record<string, unknown> = { qid: item.q.id };
  if (item.q.kind === 'mc') {
    if (ui.selected === null) return;
    body.choice = ui.selected;
  } else {
    body.text = ui.drafts.get(item.q.id) ?? '';
  }
  ui.busy = true;
  const res = await call<AnswerResult | { status: 'grading' }>('POST', '/api/answer', body);
  ui.busy = false;
  ui.selected = null;
  ui.tryNow.delete(item.q.id);
  if (res && 'score' in res) {
    ui.feedbackFor = item.q.id;
    item.status = 'done';
    item.result = res;
    animate(res);
  } else if (res) {
    // Free text: move on immediately; the score lands later over SSE.
    ui.drafts.delete(item.q.id);
    ui.prevStatus.set(item.q.id, 'grading');
    item.status = 'grading';
    toast('Submitted. Grading in the background.');
  }
  render(true);
}

function next(): void {
  ui.feedbackFor = null;
  ui.cracked = false;
  sceneEl.querySelector('svg')?.classList.remove('cracked');
  render(true);
  window.scrollTo({ top: 0 });
}

async function openLearn(qid: string, kind: 'card' | 'deep', depth = 0): Promise<void> {
  const res = await call<LearnResponse>('POST', '/api/learn', { qid, kind, depth });
  if (!res) return;
  ui.learn = { ...res, qid };
  render(true);
}

function closeLearn(): void {
  ui.learn = null;
  render(true);
}

function tryNow(qid: string): void {
  ui.tryNow.add(qid);
  ui.learn = null;
  render(true);
}

async function reveal(qid: string): Promise<void> {
  const res = await call<AnswerResult>('POST', '/api/reveal', { qid });
  ui.learn = null;
  if (res) {
    const item = ui.view?.items.find((i) => i.q.id === qid);
    if (item) {
      item.status = 'done';
      item.result = res;
    }
    ui.feedbackFor = qid;
  }
  render(true);
}

async function flag(qid: string): Promise<void> {
  if (await call('POST', '/api/flag', { qid })) {
    toast("Flagged. That question won't come back.");
    next();
  }
}

// ---------- state stream ----------

function applyView(v: ViewState): void {
  // Free-text scores that just landed: toast and animate.
  for (const item of v.items) {
    const before = ui.prevStatus.get(item.q.id);
    if (before === 'grading' && item.status === 'done' && item.result) {
      const r = item.result;
      animate(r);
      toast(
        `Previous answer: ${r.score} · +${r.xp} XP${r.feedback ? ` · ${r.feedback}` : ''}`,
        {
          label: 'View',
          run: () => {
            ui.feedbackFor = item.q.id;
            render(true);
          },
        },
        7000,
      );
    } else if (before === 'grading' && item.status === 'selfgrade') {
      toast('The grader is unavailable. Grade that answer yourself above.');
    }
    ui.prevStatus.set(item.q.id, item.status);
  }
  if (ui.view && ui.view.turn.n !== v.turn.n) ui.dismissedEnd = false;
  ui.view = v;
  render();
}

let es: EventSource | null = null;
function connect(): void {
  es?.close();
  es = new EventSource(eventsUrl(ui.session));
  es.addEventListener('state', (e) => applyView(JSON.parse((e as MessageEvent<string>).data) as ViewState));
}

// ---------- input ----------

switchEl.addEventListener('change', () => {
  ui.session = switchEl.value;
  ui.feedbackFor = null;
  ui.learn = null;
  connect();
});

$('#pause-btn').addEventListener('click', () => void call('POST', ui.view?.mode === 'on' ? '/api/off' : '/api/on'));
$('#help-btn').addEventListener('click', () => (sheetEl.hidden = !sheetEl.hidden));
sheetEl.addEventListener('click', (e) => {
  if (e.target === sheetEl) sheetEl.hidden = true;
});

document.addEventListener('keydown', (e) => {
  const v = ui.view;
  const inText =
    (e.target as HTMLElement | null)?.tagName === 'TEXTAREA' || (e.target as HTMLElement | null)?.tagName === 'INPUT';
  if (e.key === 'Escape') {
    sheetEl.hidden = true;
    if (ui.learn) closeLearn();
    return;
  }
  if (inText) {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void submit();
    }
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey || !v) return;
  const item = current(v);
  const showingFeedback = !!item && item.status === 'done';

  if (e.key === '?') {
    sheetEl.hidden = !sheetEl.hidden;
  } else if (/^[1-6]$/.test(e.key) && item?.status === 'pending' && item.q.kind === 'mc' && !ui.learn) {
    const i = Number(e.key) - 1;
    if (i < (item.q.options?.length ?? 0)) {
      ui.selected = i;
      render(true);
    }
  } else if (e.key === 'Enter') {
    if (ui.learn?.kind === 'card') tryNow(ui.learn.qid);
    else if (showingFeedback) next();
    else if (item?.status === 'pending' && item.q.kind === 'mc') void submit();
    else return;
    e.preventDefault();
  } else if (e.key === 'i' && item?.status === 'pending' && !ui.learn) {
    void openLearn(item.q.id, 'card');
  } else if (e.key === 'l' && showingFeedback && item) {
    void openLearn(item.q.id, 'deep');
  } else if (e.key === 's') {
    if (Date.now() < ui.skipArmedUntil) {
      ui.skipArmedUntil = 0;
      void call('POST', '/api/skip').then(() => toast('Batch skipped. No XP for skipped questions.'));
    } else {
      ui.skipArmedUntil = Date.now() + 3000;
      toast('Press s again to skip this batch (no XP).', undefined, 3000);
    }
  }
});

// Re-check the dozing state now and then even without server events.
window.setInterval(renderTop, 30_000);

connect();
