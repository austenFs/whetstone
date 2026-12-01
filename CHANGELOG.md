# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-11-30

### Added

- Claude Code plugin with `/whetstone on|off|skip|status|open|topics|stop` and seven thin hooks.
- Local daemon: sessions, turns, batches with carry-over, SSE to the browser, token and Host/Origin checks.
- Question engine: bundled bank (6 topics × 8 questions with learn cards and deep dives), repo-map questions cached per HEAD sha, diff questions at `Stop`, custom docs/URLs and learn topics, all following `skills/question-gen/SKILL.md`.
- Free-text grading via `claude -p` with non-blocking scores and self-grade fallback.
- Leveling: per-topic and overall XP, 20-rank blade ladder, adaptive tiers, Leitner review, streaks.
- Minimal focus-mode UI: red panda status buddy, blade-on-stone animation, edge bar, learn cards, deep dives, stats and settings pages, keyboard-first, light/dark, reduced motion.
