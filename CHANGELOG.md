# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Question settings drawer on the quiz page, behind a ☰ button at the top left (questions per turn, topics, free-text share), saved to the same config as `/settings`. A **Refresh questions** button (`POST /api/refresh`) replaces every unanswered question, including the current one, with a fresh set after a change.
- **Skip** button for a single question (`POST /api/skip-question`): no XP, no review entry.
- Session switcher labels show status and last activity; sessions idle for 6 hours drop out of it.
- **Ask Claude** chat on learn cards and deep dives (`POST /api/learn/chat`). The browser keeps the history; the daemon sends the last 12 messages to `claude -p` as quoted data. Until the question is answered, the correct option and explanation are kept out of the prompt entirely, and chatting counts as using the learn card (half XP).

### Changed

- Model and bank text render a safe Markdown subset (`src/web/markdown.ts`): paragraphs, headings, bullet and numbered lists, fenced code, `code`, **bold** and _italic_. It still builds DOM nodes with `textContent` only, so nothing is parsed as HTML. Answer options get inline formatting only.
- Tests now run on Jest instead of `node:test`. They use `expect` matchers, are grouped with `describe`, and use `test.each` for table cases. `scripts/run-tests.mjs` is gone. `npm test` still compiles the tests with `tsc` first.
- Build scripts: `build:watch`, `check:dist` (replaces the inline CI shell step, so it also runs on Windows) and `check:version` (package.json and plugin.json must agree; part of `npm run check`).
- Docs: Jest setup in README and CONTRIBUTING, and the plugin layout in the design doc now matches the repo.

## [0.1.0] - 2026-11-30

### Added

- Claude Code plugin with `/whetstone on|off|skip|status|open|topics|stop` and seven thin hooks.
- Local daemon: sessions, turns, batches with carry-over, SSE to the browser, token and Host/Origin checks.
- Question engine: bundled bank (6 topics × 8 questions with learn cards and deep dives), repo-map questions cached per HEAD sha, diff questions at `Stop`, custom docs/URLs and learn topics, all following `skills/question-gen/SKILL.md`.
- Free-text grading via `claude -p` with non-blocking scores and self-grade fallback.
- Leveling: per-topic and overall XP, 20-rank blade ladder, adaptive tiers, Leitner review, streaks.
- Minimal focus-mode UI: status indicator, segmented XP ticks, rank badge, learn cards, deep dives, stats and settings pages, keyboard-first, light/dark, reduced motion.
