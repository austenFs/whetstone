// Shared types. Imported with `import type` only, so this file emits no runtime code
// and is safe to include in both the Node and the browser builds.

export type Tier = 1 | 2 | 3 | 4 | 5;
export type QuestionKind = 'mc' | 'free';
export type QuestionSource = 'bank' | 'repo' | 'diff' | 'custom';
export type BuddyState = 'idle' | 'writing' | 'asking';

export interface Evidence {
  path: string;
  lines: string; // "10-42"
}

export interface LearnSeed {
  summary: string;
  card: string | null;
  deepDive: string | null;
}

export interface Question {
  id: string;
  topic: string;
  tier: Tier;
  kind: QuestionKind;
  prompt: string;
  options?: string[];
  answer?: number;
  rubric?: string[];
  explanation: string;
  evidence?: Evidence[];
  source: QuestionSource;
  claim?: string;
  origin?: { url?: string; path?: string; heading?: string };
  learn: LearnSeed;
}

/** The subset of a question that may reach the browser before it is answered. */
export interface PublicQuestion {
  id: string;
  topic: string;
  tier: Tier;
  kind: QuestionKind;
  prompt: string;
  options?: string[];
  source: QuestionSource;
}

export interface AnswerResult {
  score: number; // 0..1
  correct: boolean;
  xp: number;
  /** Correct MC option index, revealed only after submit. */
  answerIndex?: number;
  chosenIndex?: number;
  explanation: string;
  evidence: Evidence[];
  reference?: string;
  rubric?: string[];
  feedback?: string;
  hit?: string[];
  missed?: string[];
  revealed?: boolean;
  rankUp?: RankInfo | null;
  topicLevelUp?: { topic: string; level: number; rank: string } | null;
}

export type ItemStatus = 'pending' | 'grading' | 'selfgrade' | 'done' | 'skipped';

export interface BatchItem {
  q: PublicQuestion;
  status: ItemStatus;
  learnedFirst: boolean;
  addedAt: number;
  turn: number;
  result?: AnswerResult;
  userAnswer?: string;
}

export interface RankInfo {
  level: number;
  name: string; // "Sharp Longsword"
  blade: string;
  edge: string;
  bladeIndex: number; // 0..4
  edgeIndex: number; // 0..3
}

export interface LevelProgress {
  xp: number;
  level: number;
  rank: RankInfo;
  next: RankInfo;
  intoLevel: number;
  levelSpan: number;
  pct: number; // 0..1
  label: string; // "Lv 13 · Sharp Longsword"
}

export interface SessionSummary {
  id: string;
  label: string;
  mode: 'on' | 'off';
  buddy: BuddyState;
  lastSeen: number;
}

export interface ViewState {
  session: string | null;
  sessions: SessionSummary[];
  mode: 'on' | 'off';
  buddy: BuddyState;
  buddySince: number;
  turn: { n: number; running: boolean; finishedAt: number | null };
  items: BatchItem[];
  generating: { diff: boolean; repo: boolean };
  overall: LevelProgress;
  streak: number;
  animation: 'full' | 'reduced' | 'off';
  claudeAvailable: boolean;
}

/** One message in a learn chat. The browser keeps the history and sends it with each question. */
export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface ChatResponse {
  reply: string;
}

export interface LearnResponse {
  kind: 'card' | 'deep';
  depth: number;
  text: string;
  sources: string[];
  prompt?: string;
}

export interface TopicStat {
  topic: string;
  xp: number;
  level: number;
  rank: string;
  pct: number;
  progress: LevelProgress;
  answered: number;
  accuracy: number | null;
  enabled: boolean;
}

export interface StatsResponse {
  overall: LevelProgress;
  topics: TopicStat[];
  streak: number;
  weakest: string[];
  last30: { day: string; count: number }[];
  ladder: RankInfo[];
  totalAnswered: number;
}

export interface TopicConfig {
  enabled: boolean;
  freeTextRatio: number;
}

export interface SourceConfig {
  url?: string;
  path?: string;
  topic: string;
  weight?: number;
}

export interface Config {
  batchSize: number;
  diffQuestions: number;
  models: { generate: string; grade: string };
  topics: Record<string, TopicConfig>;
  learn: string[];
  sources: SourceConfig[];
  openBrowser: 'first-turn' | 'every-turn' | 'never';
  animation: 'full' | 'reduced' | 'off';
  dailyGenerationCap: number;
  diffTokenBudget: number;
  exclude: string[];
  askingFallbackSec: number;
}
