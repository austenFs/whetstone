# Contributing

Thanks for helping sharpen whetstone.

## Setup

```bash
npm ci
npm run check
```

Node 20+ is required to run the plugin; the test script needs Node 20.11 or newer (it passes `--disable-warning`). The plugin itself has **zero runtime dependencies**; keep it that way. Dev dependencies are fine.

## Ground rules

- **TypeScript, strict.** All source lives in `src/`. Run `npm run build` and commit `dist/` with your change, because plugins install straight from git and CI fails if `dist/` is stale.
- **Hooks stay thin.** `src/hooks/` must never call a model, print to stdout, or take longer than about 500 ms. Put the work in the daemon.
- **No HTML from untrusted text.** Question text can come from a model. In `src/web/`, build DOM with `textContent` (see `dom.ts`), never `innerHTML`.
- **No inline styles or scripts.** The page runs under a strict CSP. Use classes, or `element.style` from TypeScript.
- **Local only.** The daemon binds to `127.0.0.1` and checks the token, `Host` and `Origin` on every request. Don't weaken that.
- **Tests.** Pure logic gets unit tests; anything touching hooks or HTTP gets an integration test that uses a temp `WHETSTONE_HOME` (see `test/integration-helpers.ts`).

## Tests

Tests are written in TypeScript under `test/` and run with [Jest](https://jestjs.io/).

- Import the test API explicitly: `import { describe, expect, test } from '@jest/globals';`. The suite is native ESM, so Jest's injected globals are not used.
- Name files `*.test.ts`. Shared builders live in `test/helpers.ts` (`makeQuestion`, `config`, a seeded `rng`).
- Prefer `test.each` over loops of assertions, so a failure names the case that broke.
- There is no ts-jest. `npm test` compiles `test/` with `tsc -p tsconfig.test.json` into `.test-build/` and Jest runs that output (see `jest.config.js`). Type errors therefore fail the build before any test runs.
- Integration tests spawn the real daemon (`dist/server/index.js`) and real hook processes, so `npm test` always rebuilds `dist/` first. The default per-test timeout is 20 s.

```bash
npm test                      # everything
npm test -- hooks             # only files whose path matches "hooks"
npm test -- -t "Leitner"      # only tests whose name matches
```

## Adding bank questions

Bank files live in `bank/<topic>.json`. Every question needs:

- a unique `id`, `tier` 1–5 and `kind` (`mc` or `free`)
- a stand-alone `prompt` with exactly one correct answer, and never "all/none of the above"
- for `mc`: 4 `options`, with distractors that are real misconceptions of similar length, and the `answer` index. Vary the answer position.
- for `free`: a `rubric` of 2–4 checkable points
- an `explanation` of 80 words or fewer
- `learn.summary`, `learn.card` (120 words or fewer, and it must **not** reveal the answer) and `learn.deepDive` (about 150–300 words: why the key is right, why the others are wrong, a small example)

Tiers: 1–2 recall, 3 explain or compare, 4 apply to a scenario, 5 design trade-off.

Then run:

```bash
npm run build && npm run validate:bank
```

Accuracy matters more than volume. Cite well-established behaviour, and say which system you mean when behaviour differs (for example, Postgres vs MySQL).

## Commit and PR

- Small, focused PRs. Describe the user-visible change.
- `npm run check` must pass.
