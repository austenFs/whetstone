# whetstone

> Sharpen while Claude works.

`whetstone` is a [Claude Code](https://claude.com/claude-code) plugin that turns agent wait time into software engineering practice. After `/whetstone:whetstone on`, each prompt you send opens a short quiz batch in your browser, and you answer while Claude works. **Nothing ever blocks your next prompt.**

Correct answers hone your rank from **Dull Knife** to **Keen Katana**. A status indicator in the top bar shows what Claude Code is doing (working, needs you, or ready), so you know when to go back to the terminal.

- **Topics:** databases, microservice architecture, algorithms, networking, system design and security, plus questions on **this repo's architecture** and on **the diff Claude just produced**.
- **Formats:** multiple choice (instant feedback) and free text (graded against a rubric by `claude -p` in the background).
- **Adaptive:** a level per topic and an overall level, with difficulty that follows your level and a Leitner review queue for misses.
- **Extendable:** list topics or point at docs and URLs in config, and the quiz covers them.
- **Local:** no accounts, no cloud sync. Data stays in `~/.claude/whetstone/`.

## Requirements

- Claude Code with plugin support
- Node.js **20+** on your `PATH`
- No npm install needed at runtime: zero runtime dependencies, and the compiled JS ships in `dist/`.

## Install

```text
/plugin marketplace add austenFs/whetstone
/plugin install whetstone@whetstone-local
```

Or, from a local clone:

```text
/plugin marketplace add /path/to/whetstone
/plugin install whetstone@whetstone-local
```

## Use

Claude Code names plugin commands `plugin:command`, so the command is `/whetstone:whetstone`. Plain `/whetstone` is not registered and reports "Unknown command".

| Command                       | What it does                                                                |
| ----------------------------- | --------------------------------------------------------------------------- |
| `/whetstone:whetstone on`     | Start quiz mode for this session. The daemon starts and your browser opens. |
| `/whetstone:whetstone off`    | Stop quiz mode for this session.                                            |
| `/whetstone:whetstone skip`   | Clear the current batch (no XP for skipped questions).                      |
| `/whetstone:whetstone status` | Mode, unanswered count, rank and the quiz URL.                              |
| `/whetstone:whetstone open`   | Open the quiz tab.                                                          |
| `/whetstone:whetstone topics` | Topics, levels and format mix.                                              |
| `/whetstone:whetstone stop`   | Stop the background daemon.                                                 |

One turn, start to finish:

1. Submit a prompt. The `UserPromptSubmit` hook tells the daemon a turn started and returns fast.
2. The daemon picks 5 questions (about 3 topic questions and 2 repo questions) and pushes them to the tab. Unanswered questions from earlier turns come first.
3. You answer while Claude works. Multiple choice gives instant feedback; free text is graded in the background.
4. When Claude finishes, the `Stop` hook triggers 2 questions about the diff it just made.
5. Prompt again whenever you like.

**Stuck?** "I don't know" opens a learn card with an **Ask Claude** chat under it. Ask follow-up questions until the concept clicks. Before you answer, Claude explains but never gives away the answer, and answering after the card or a chat earns half XP. After you answer, "Learn more" opens the same chat with the answer on the table.

**Tune the mix as you go.** The ☰ menu at the top left opens a settings drawer that sets questions per turn, which topics are on and each topic's share of free-text questions. These are the same settings as the `/settings` page. After a change, **Refresh questions** (a dot on ☰ means it is waiting) replaces every unanswered question, including the one on screen, with a fresh set that matches. **Skip** drops a single question with no XP.

**Keyboard:** `1`–`4` select, `Enter` submit / next, `Ctrl/⌘+Enter` submit free text, `i` I don't know, `l` learn more, `s s` skip batch, `?` help.

## How it works

```
┌──────────── Claude Code ────────────┐       ┌──────── daemon (Node, 127.0.0.1) ────────┐       ┌── browser tab ──┐
│ SessionStart  UserPromptSubmit      │ POST  │ sessions · turns · batches · XP/levels   │  SSE  │ one question    │
│ PreToolUse(AskUserQuestion)         │──────▶│ question pool (bank + repo + diff +      │──────▶│ status · ticks  │
│ Notification  PostToolUse  Stop     │ <500ms│ custom) · grader · generators            │◀──────│ rank badge      │
│ SessionEnd   (thin hooks, exit 0)   │       │ spawns `claude -p` (WHETSTONE_INTERNAL=1) │ /api  │                 │
└─────────────────────────────────────┘       └──────────────────────────────────────────┘       └─────────────────┘
```

- **Hooks** (`src/hooks/`) are thin clients. They post one event and exit 0, never call a model and never print. If the daemon is down, they queue the event in `~/.claude/whetstone/inbox/` and respawn it.
- **The daemon** (`src/server/`) owns all state and every model call. It binds to `127.0.0.1` only, requires a per-install token, checks `Host` and `Origin`, sends no CORS headers, and serves a strict CSP.
- **The page** (`web/`, `src/web/`) is vanilla TypeScript, compiled with no bundler and no framework. Model text is never parsed as HTML.
- **No recursion:** every headless call runs with `WHETSTONE_INTERNAL=1`, `--tools ""` and no session persistence, and every hook exits immediately when that variable is set.

### Question sources

| Source                       | Generated                                                        | Validation                                     |
| ---------------------------- | ---------------------------------------------------------------- | ---------------------------------------------- |
| Bundled bank (`bank/*.json`) | Shipped, hand-written, with learn cards and deep dives           | `npm run validate:bank`                        |
| Repo map                     | `claude -p` from a repo map, cached per HEAD sha                 | Evidence rule: must cite real `path:lines`     |
| Turn diff                    | `claude -p` at `Stop`, from `git diff HEAD` plus untracked files | Evidence rule                                  |
| Custom docs and URLs         | `claude -p` per heading chunk, cached by chunk hash              | A blind second pass must reach the same answer |
| Custom learn topics          | `claude -p` per topic                                            | Schema and dedupe by claim                     |

Generation instructions live in [`skills/question-gen/SKILL.md`](skills/question-gen/SKILL.md). Drop your own copy into `~/.claude/whetstone/skills/` to override it.

### Leveling

- XP per answer = tier base (10/15/20/30/40) × score. Answering after "I don't know" gives half XP; revealing the answer gives 0.
- Topic level = `floor(sqrt(xp / 50))`. Overall level = `floor(sqrt(total / 150))`.
- 20 ranks: Knife, Dagger, Short Sword, Longsword, Katana, each in Dull, Sharp, Razor and Keen.
- Wrong answers never cost XP. Misses go to Leitner box 1 (due again after 2 batches), then box 2 (after 6), then graduate.

## Configuration

`~/.claude/whetstone/config.json` (or the `/settings` page). A repo can override it with `.whetstone.json` at its root.

```json
{
  "batchSize": 5,
  "diffQuestions": 2,
  "models": { "generate": "small", "grade": "small" },
  "topics": {
    "databases": { "enabled": true, "freeTextRatio": 0.5 },
    "microservices": { "enabled": true, "freeTextRatio": 0.5 },
    "algorithms": { "enabled": true, "freeTextRatio": 0 }
  },
  "learn": ["Kafka consumer groups", "Rust ownership"],
  "sources": [
    { "url": "https://aws.amazon.com/what-is/apache-kafka/", "topic": "kafka" },
    { "path": "~/notes/postgres-internals.md", "topic": "databases", "weight": 2 },
    { "path": "~/.claude/whetstone/docs/", "topic": "custom" }
  ],
  "openBrowser": "first-turn",
  "animation": "full",
  "dailyGenerationCap": 60,
  "exclude": [".env*", "*.pem", "*.key", "secrets/"]
}
```

- `models`: `small`, `medium` and `large` map to haiku, sonnet and opus. Any id that `claude --model` accepts also works.
- `openBrowser`: `first-turn` (default), `every-turn` (only if no tab is connected) or `never` (use `/whetstone:whetstone open`).
- `askingFallbackSec`: if set, mid-turn silence of this many seconds shows "Claude needs you". Off by default, since the hooks report it directly.
- PDF sources need `pdftotext` (poppler) on `PATH`. Markdown, text files and URLs need nothing extra.

## Privacy

Code snippets and diffs go to `claude -p` on **your existing Claude account**, the same as normal Claude Code use. Nothing goes anywhere else, apart from fetching the URL sources you list. Paths matching `exclude` are stripped from repo maps and diffs before any model call. Progress, docs and caches stay in `~/.claude/whetstone/`:

```
config.json   progress.json   sessions.json   queues.json
docs/  skills/  repos/<id>/  custom/  cache/  logs/  backups/
```

## Development

```bash
npm ci
npm run build        # src/ → dist/ (commit dist/: plugins install straight from git)
npm run build:watch  # rebuild dist/ on change (daemon, hooks, CLI and web)
npm test             # Jest: unit + integration (real daemon, real hook processes)
npm run check        # version, typecheck, lint, format, test, bank validation
```

| Script                  | What it does                                                                     |
| ----------------------- | -------------------------------------------------------------------------------- |
| `npm run build`         | Clean `dist/`, then compile the Node and web TypeScript projects into it.        |
| `npm run build:watch`   | Both projects in `tsc --watch` mode. Restart the daemon to pick up server edits. |
| `npm run check:dist`    | Build, then fail if `dist/` differs from what is committed. CI runs this.        |
| `npm run check:version` | Fail unless `package.json` and `.claude-plugin/plugin.json` versions match.      |
| `npm run check`         | Everything CI runs on each OS, apart from the `dist/` check.                     |
| `npm run daemon`        | Start the daemon in the foreground.                                              |

- Tests use [Jest](https://jestjs.io/). `npm test` builds `dist/`, compiles `test/` with `tsc` into `.test-build/`, then runs Jest on the compiled ESM. Pass Jest options after `--`, for example `npm test -- levels` or `npm test -- -t "Leitner"`.
- TypeScript strict mode, ESM, Node 20+, zero runtime dependencies.
- `dist/` is committed on purpose, and CI fails if it is stale.
- Run the daemon by hand with `WHETSTONE_HOME=/tmp/ws npm run daemon`.

See [CONTRIBUTING.md](CONTRIBUTING.md) for adding bank questions and topics.

## UI

Minimal focus mode: one question per screen, no answer animations. The top bar has a status indicator (what Claude is doing), segmented XP ticks toward the next rank, and a static rank badge (a flat blade silhouette per blade type). `animation` in config only controls the status indicator. Graphics live in `src/web/art.ts`.

## Status

v0.1. Every milestone in the [design doc](docs/design.md) has a first implementation. Still open:

- The bank has 8 questions per topic; the target is 40.
- Windows support is tested but best-effort.

## License

[MIT](LICENSE)
