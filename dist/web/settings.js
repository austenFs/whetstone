// /settings: topic toggles, format mix, batch size, motion and sound, models, custom docs.
import { api } from './api.js';
import { $, clear, h } from './dom.js';
const num = (id) => Number($(`#${id}`).value);
const val = (id) => $(`#${id}`).value;
const setVal = (id, v) => ($(`#${id}`).value = String(v));
function renderTopics(cfg) {
    const box = $('#topics');
    clear(box);
    for (const [name, t] of Object.entries(cfg.topics)) {
        const enabled = h('input', { type: 'checkbox', id: `t-${name}`, 'data-topic': name, checked: t.enabled });
        const ratio = h('input', {
            type: 'range',
            min: 0,
            max: 100,
            step: 10,
            value: Math.round(t.freeTextRatio * 100),
            'data-ratio': name,
            'aria-label': `${name} free-text share`,
        });
        const label = h('span', {}, `${Math.round(t.freeTextRatio * 100)}% free text`);
        ratio.addEventListener('input', () => (label.textContent = `${ratio.value}% free text`));
        box.append(h('div', { class: 'field' }, h('label', { for: `t-${name}` }, enabled, ` ${name}`), h('span', {}, ratio, ' ', label)));
    }
}
function parseSources(text) {
    return text
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => {
        const [topic, ...rest] = l.split('|');
        const target = rest.join('|').trim();
        const src = { topic: (topic ?? '').trim() || 'custom' };
        if (/^https?:\/\//i.test(target))
            src.url = target;
        else
            src.path = target;
        return src;
    });
}
async function load() {
    const cfg = await api('GET', '/api/config');
    renderTopics(cfg);
    setVal('batchSize', cfg.batchSize);
    setVal('diffQuestions', cfg.diffQuestions);
    setVal('openBrowser', cfg.openBrowser);
    setVal('animation', cfg.animation);
    $('#sound').checked = cfg.sound;
    setVal('model-generate', cfg.models.generate);
    setVal('model-grade', cfg.models.grade);
    setVal('dailyGenerationCap', cfg.dailyGenerationCap);
    setVal('learn', cfg.learn.join('\n'));
    setVal('sources', cfg.sources.map((s) => `${s.topic} | ${s.url ?? s.path ?? ''}`).join('\n'));
}
$('#form').addEventListener('submit', (e) => {
    e.preventDefault();
    const status = $('#status');
    const topics = {};
    document.querySelectorAll('[data-topic]').forEach((el) => {
        const name = el.dataset.topic;
        const ratio = document.querySelector(`[data-ratio="${CSS.escape(name)}"]`);
        topics[name] = { enabled: el.checked, freeTextRatio: Number(ratio?.value ?? 0) / 100 };
    });
    const patch = {
        topics,
        batchSize: num('batchSize'),
        diffQuestions: num('diffQuestions'),
        openBrowser: val('openBrowser'),
        animation: val('animation'),
        sound: $('#sound').checked,
        models: { generate: val('model-generate').trim(), grade: val('model-grade').trim() },
        dailyGenerationCap: num('dailyGenerationCap'),
        learn: val('learn')
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean),
        sources: parseSources(val('sources')),
    };
    api('PUT', '/api/config', patch).then(() => {
        status.className = 'saved';
        status.textContent = 'Saved.';
    }, (err) => {
        status.className = 'error';
        status.textContent = err.message;
    });
});
void load().catch((e) => {
    $('#status').textContent = `Could not load settings: ${e.message}`;
});
