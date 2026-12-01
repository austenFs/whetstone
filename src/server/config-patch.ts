// Validate a PUT /api/config body. Unknown keys and bad types are rejected, never stored.

import type { Config, SourceConfig, TopicConfig } from '../shared/types.js';

export class ConfigError extends Error {}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

function int(v: unknown, key: string, lo: number, hi: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new ConfigError(`${key} must be a number`);
  return clamp(Math.round(v), lo, hi);
}

function oneOf<T extends string>(v: unknown, key: string, allowed: readonly T[]): T {
  if (typeof v !== 'string' || !allowed.includes(v as T))
    throw new ConfigError(`${key} must be one of ${allowed.join(', ')}`);
  return v as T;
}

function topicName(s: unknown): string {
  if (typeof s !== 'string' || !/^[\w .+#-]{1,60}$/.test(s)) throw new ConfigError(`invalid topic name: ${String(s)}`);
  return s.trim();
}

export function sanitizeConfigPatch(body: unknown): Partial<Config> {
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    throw new ConfigError('config must be an object');
  const b = body as Record<string, unknown>;
  const out: Partial<Config> = {};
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
        out.openBrowser = oneOf(v, k, ['first-turn', 'every-turn', 'never'] as const);
        break;
      case 'animation':
        out.animation = oneOf(v, k, ['full', 'reduced', 'off'] as const);
        break;
      case 'sound':
        if (typeof v !== 'boolean') throw new ConfigError('sound must be boolean');
        out.sound = v;
        break;
      case 'models': {
        const m = v as Record<string, unknown>;
        const name = /^[\w.:-]{1,80}$/;
        const models: Config['models'] = { generate: 'small', grade: 'small' };
        for (const key of ['generate', 'grade'] as const) {
          if (typeof m?.[key] !== 'string' || !name.test(m[key] as string))
            throw new ConfigError(`models.${key} invalid`);
          models[key] = m[key] as string;
        }
        out.models = models;
        break;
      }
      case 'topics': {
        const topics: Record<string, TopicConfig> = {};
        for (const [name, t] of Object.entries((v ?? {}) as Record<string, unknown>)) {
          const tc = t as Record<string, unknown>;
          if (typeof tc?.enabled !== 'boolean') throw new ConfigError(`topics.${name}.enabled must be boolean`);
          const ratio = typeof tc.freeTextRatio === 'number' ? clamp(tc.freeTextRatio, 0, 1) : 0;
          topics[topicName(name)] = { enabled: tc.enabled, freeTextRatio: ratio };
        }
        out.topics = topics;
        break;
      }
      case 'learn':
        if (!Array.isArray(v)) throw new ConfigError('learn must be a list');
        out.learn = v.slice(0, 50).map(topicName);
        break;
      case 'sources': {
        if (!Array.isArray(v)) throw new ConfigError('sources must be a list');
        out.sources = v.slice(0, 50).map((s): SourceConfig => {
          const o = s as Record<string, unknown>;
          const src: SourceConfig = { topic: topicName(o.topic) };
          if (typeof o.url === 'string') {
            const u = new URL(o.url);
            if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new ConfigError('source urls must be http(s)');
            src.url = u.toString();
          } else if (typeof o.path === 'string' && o.path.length < 1000) src.path = o.path;
          else throw new ConfigError('each source needs a url or a path');
          if (typeof o.weight === 'number') src.weight = clamp(o.weight, 0.1, 10);
          return src;
        });
        break;
      }
      case 'exclude':
        if (!Array.isArray(v) || !v.every((x) => typeof x === 'string'))
          throw new ConfigError('exclude must be a list of patterns');
        out.exclude = v.slice(0, 100) as string[];
        break;
      default:
        throw new ConfigError(`unknown config key: ${k}`);
    }
  }
  return out;
}
