// Validate a PUT /api/config body. Unknown keys and bad types are rejected, never stored.
export class ConfigError extends Error {
}
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
function int(v, key, lo, hi) {
    if (typeof v !== 'number' || !Number.isFinite(v))
        throw new ConfigError(`${key} must be a number`);
    return clamp(Math.round(v), lo, hi);
}
function oneOf(v, key, allowed) {
    if (typeof v !== 'string' || !allowed.includes(v))
        throw new ConfigError(`${key} must be one of ${allowed.join(', ')}`);
    return v;
}
function topicName(s) {
    if (typeof s !== 'string' || !/^[\w .+#-]{1,60}$/.test(s))
        throw new ConfigError(`invalid topic name: ${String(s)}`);
    return s.trim();
}
export function sanitizeConfigPatch(body) {
    if (typeof body !== 'object' || body === null || Array.isArray(body))
        throw new ConfigError('config must be an object');
    const b = body;
    const out = {};
    for (const [k, v] of Object.entries(b)) {
        switch (k) {
            case 'batchSize':
                out.batchSize = int(v, k, 1, 20);
                break;
            case 'diffQuestions':
                out.diffQuestions = int(v, k, 0, 10);
                break;
            case 'dailyGenerationCap':
                out.dailyGenerationCap = int(v, k, 0, 1000);
                break;
            case 'diffTokenBudget':
                out.diffTokenBudget = int(v, k, 1000, 50000);
                break;
            case 'askingFallbackSec':
                out.askingFallbackSec = int(v, k, 0, 3600);
                break;
            case 'openBrowser':
                out.openBrowser = oneOf(v, k, ['first-turn', 'every-turn', 'never']);
                break;
            case 'animation':
                out.animation = oneOf(v, k, ['full', 'reduced', 'off']);
                break;
            case 'sound':
                if (typeof v !== 'boolean')
                    throw new ConfigError('sound must be boolean');
                out.sound = v;
                break;
            case 'models': {
                const m = v;
                const name = /^[\w.:-]{1,80}$/;
                const models = { generate: 'small', grade: 'small' };
                for (const key of ['generate', 'grade']) {
                    if (typeof m?.[key] !== 'string' || !name.test(m[key]))
                        throw new ConfigError(`models.${key} invalid`);
                    models[key] = m[key];
                }
                out.models = models;
                break;
            }
            case 'topics': {
                const topics = {};
                for (const [name, t] of Object.entries((v ?? {}))) {
                    const tc = t;
                    if (typeof tc?.enabled !== 'boolean')
                        throw new ConfigError(`topics.${name}.enabled must be boolean`);
                    const ratio = typeof tc.freeTextRatio === 'number' ? clamp(tc.freeTextRatio, 0, 1) : 0;
                    topics[topicName(name)] = { enabled: tc.enabled, freeTextRatio: ratio };
                }
                out.topics = topics;
                break;
            }
            case 'learn':
                if (!Array.isArray(v))
                    throw new ConfigError('learn must be a list');
                out.learn = v.slice(0, 50).map(topicName);
                break;
            case 'sources': {
                if (!Array.isArray(v))
                    throw new ConfigError('sources must be a list');
                out.sources = v.slice(0, 50).map((s) => {
                    const o = s;
                    const src = { topic: topicName(o.topic) };
                    if (typeof o.url === 'string') {
                        const u = new URL(o.url);
                        if (u.protocol !== 'https:' && u.protocol !== 'http:')
                            throw new ConfigError('source urls must be http(s)');
                        src.url = u.toString();
                    }
                    else if (typeof o.path === 'string' && o.path.length < 1000)
                        src.path = o.path;
                    else
                        throw new ConfigError('each source needs a url or a path');
                    if (typeof o.weight === 'number')
                        src.weight = clamp(o.weight, 0.1, 10);
                    return src;
                });
                break;
            }
            case 'exclude':
                if (!Array.isArray(v) || !v.every((x) => typeof x === 'string'))
                    throw new ConfigError('exclude must be a list of patterns');
                out.exclude = v.slice(0, 100);
                break;
            default:
                throw new ConfigError(`unknown config key: ${k}`);
        }
    }
    return out;
}
