# Whetstone: Claude Code Plugin Design Doc

Nov 30, 2026 · @Austen

## Summary and goals

`whetstone` is a Claude Code plugin that turns agent wait time into software engineering practice. After `/whetstone on`, each turn opens a minimal quiz in your default browser, and you answer while Claude works. Nothing ever blocks your next prompt.

The theme is sharpening. Correct answers hone your blade from Dull Knife to Keen Katana, and a low-poly red panda in the corner shows what Claude Code is doing.

**Goals**

- Use the minutes Claude Code spends working to practice SWE topics.
- Track a level per topic and an overall level, with difficulty that adapts to you.
- Quiz on this repo's architecture and on the diff Claude just produced, so you understand what shipped before you keep prompting.
- Databases and microservice architecture questions come as multiple choice or free text.
- Extendable: drop docs or topic names into a config file and the quiz covers them.

**Non-goals (v1)**

- No accounts, cloud sync or leaderboards. All data stays on your machine.
- Not a code review tool. Questions test comprehension, they do not approve changes.
- No mobile app. The UI is responsive but built for a laptop browser.

**Targets**

- Hook overhead under 200 ms per prompt.
- First question visible within 2 s of prompt submit (bank questions need no model call).
- Free-text grading returns within 10 s.

## Decisions and assumptions

Scoping answers and later review set the design. Rows marked **assumed** are my reading and need your confirmation.

| Topic               | Decision                                                                                                                                                       | Status                                           |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| UI                  | Minimal focus mode: one question per screen, small level indicator, no chrome. DEVMAX is unknown to me, so no direct match is attempted                        | You chose; share a link to match DEVMAX later    |
| Activation          | Opt-in with `/whetstone on`. After that it runs for the rest of the session                                                                                    | You chose                                        |
| Gating              | No gate. You can prompt Claude at any time. Unanswered questions roll into the next turn's batch                                                               | You chose                                        |
| Question engine     | Bundled bank plus live repo and diff questions via headless `claude -p`; free text graded the same way                                                         | You chose                                        |
| Topics              | Databases, microservice architecture, repo architecture and current diff, algorithms, networking, system design, security, plus custom topics from your config | You chose                                        |
| Batch size          | 5 questions per turn: about 3 from the bank, 2 repo or diff. Configurable                                                                                      | **Assumed**                                      |
| Answered means      | Submitted. Free-text grading may finish after you move on                                                                                                      | **Assumed**                                      |
| Manual exit         | `/whetstone skip` clears this batch with no XP. `/whetstone off` ends quiz mode. A button in the UI does the same                                              | **Assumed**                                      |
| Name                | Whetstone. Command /whetstone, data in \~/.claude/whetstone/                                                                                                   | You chose                                        |
| Ranks and progress  | 20 ranks: Knife, Dagger, Short Sword, Longsword, Katana, each Dull, Sharp, Razor, Keen. Edge bar for progress, blade-on-stone animation for each answer        | You chose. Short Sword and Longsword are assumed |
| Status buddy        | Low-poly N64 red panda, reused from Panda Shorts. Writes while Claude works, looks up with "?" when Claude needs you, chills when idle                         | You chose. Top-left placement is assumed         |
| Learning help       | I don't know (learn card) before answering, Learn more (deep dive) after                                                                                       | You chose                                        |
| Question generation | A shipped SKILL.md turns docs, URLs and your repo activity into validated questions                                                                            | You chose                                        |

## User flow

One turn of use, start to finish:

1. Run `/whetstone on` once. The daemon starts and your browser opens to the quiz home page.
2. Submit a prompt to Claude Code. The `UserPromptSubmit` hook tells the daemon a turn started and returns in under 200 ms.
3. The daemon picks 5 questions and pushes them to the open tab. If no tab is connected it opens one in your default browser.
4. Claude works. You answer questions one at a time. MC shows feedback instantly. Free text is graded in the background.
5. Claude finishes. The `Stop` hook tells the daemon, which generates 2 diff questions from `git diff` and what Claude edited. They are appended to the batch.
6. The tab shows "Claude finished, 2 left". Once all 5 to 7 are answered it shows "Back to terminal".
7. You prompt again whenever you like. Unanswered questions stay queued and lead the next turn's batch.

**Extras**

- Answered everything while Claude is still working? Optional bonus round, no gate.
- Quiz and diff questions use the same screen. Only the tag differs.

## Architecture

Three runtime parts: thin hook scripts inside Claude Code, one local Node daemon that owns state and every model call, and the browser tab as a plain view. Hooks never call a model or the browser directly.

&#91;embedded content: whetstone architecture · 3 runtime parts, 5 of 7 hooks shown\]

Hooks post events to the daemon. The accented `UserPromptSubmit` hook starts each batch. No hook ever blocks a prompt. The question and notification hooks are left out of the drawing; see Hooks. The daemon reads the repo, spawns headless `claude -p` for generation and grading, and streams results to the tab.

**Plugin layout**

```
whetstone/
  .claude-plugin/plugin.json
  commands/whetstone.md   /whetstone slash command, runs dist/cli/whetstone.js
  hooks/hooks.json        7 hooks, each runs dist/hooks/hook.js <Event>
  src/cli/                the /whetstone CLI
  src/hooks/              thin clients, exit 0 within 500 ms (route.ts maps events)
  src/server/             daemon: http, SSE, routes, selection, grader, generators, repo map
  src/shared/             types and on-disk store shared by hooks and daemon
  src/web/                browser code: app, stats, settings, art (no framework)
  web/                    index.html, stats.html, settings.html, style.css
  dist/                   compiled JS, committed because plugins install from git
  skills/question-gen/    SKILL.md for question generation
  bank/*.json             bundled questions by topic and tier
  test/                   Jest suites: units, hook loop, real-daemon flow, grader fixtures
```

**Runtime.** Node 20 or newer on PATH and zero npm dependencies. If Node is missing, `/whetstone status` says so and the hooks do nothing.

## Hooks

Seven hooks, all thin Node scripts that POST to the daemon and exit 0 fast. None of them blocks Claude Code. They report events that drive the quiz and the status buddy.

| Hook                           | Fires                                        | Action                                                                                          | Buddy      |
| ------------------------------ | -------------------------------------------- | ----------------------------------------------------------------------------------------------- | ---------- |
| `SessionStart`                 | Session opens                                | Register session id and cwd. Build the repo map in the background if the HEAD sha changed       | Idle       |
| `UserPromptSubmit`             | You submit a prompt                          | Quiz off or a `/whetstone` prompt: exit 0. Otherwise start a new turn and its batch             | Writing    |
| `PreToolUse` (AskUserQuestion) | Claude asks you a question                   | Mark the turn as waiting on you                                                                 | Asking (?) |
| `Notification`                 | Claude Code needs your input or a permission | Mark the turn as waiting on you                                                                 | Asking (?) |
| `PostToolUse` (all tools)      | Any tool finishes                            | Clear the waiting flag. For Edit, Write and MultiEdit, also append the path to the turn journal | Writing    |
| `Stop`                         | Claude finishes the turn                     | Mark the turn done. Generate diff questions                                                     | Idle       |
| `SessionEnd`                   | Session closes                               | Mark session closed. Daemon exits after 30 min idle                                             | Idle       |

Matcher names (`AskUserQuestion`, `Notification` event types) need checking against the current Claude Code hooks docs before build.

**No recursion.** The daemon runs `claude -p` with `WHETSTONE_INTERNAL=1`. Every hook exits immediately when that variable is set, so headless calls never trigger quizzes or buddy updates.

**Speed.** Hooks never wait on a model call. Bank questions are served from disk. Generation runs in the daemon and streams to the tab when ready.

## Question engine

Three sources feed one queue. Every question uses the same JSON shape, so the UI does not care where it came from.

| Source       | Topics                                                                    | Format                                        | Generated                                                                         |
| ------------ | ------------------------------------------------------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------- |
| Bundled bank | databases, microservices, algorithms, networking, system design, security | MC. Free text for databases and microservices | Ahead of time, shipped with the plugin. Target 40 per topic at 5 difficulty tiers |
| Repo map     | repo architecture                                                         | MC or free text                               | By `claude -p` from the repo map, cached per HEAD sha                             |
| Turn diff    | change comprehension                                                      | MC or free text                               | By `claude -p` at `Stop`, from `git diff` and the turn journal                    |
| Custom docs  | your topics                                                               | MC or free text                               | By `claude -p` from your docs, cached per chunk hash                              |

**Format policy.** Databases and microservices default to a 50/50 mix of MC and free text. Other topics default to MC only. All of it is overridable in config.

**Repo map.** Built from `git ls-files`: depth-limited tree, README, manifests (package.json, go.mod, pyproject.toml, docker-compose, k8s manifests), entry points and a few sampled files. The prompt asks for questions answerable from code only.

**Evidence rule.** Generated questions must cite `evidence` as file paths with line ranges. Questions without evidence are dropped. After answering, the UI shows the evidence so you can open the code. A "bad question" button flags and excludes it.

**Diff questions.** Input is `git diff HEAD` plus untracked files, trimmed to 12,000 tokens with the largest hunks first. Prompts target intent ("what does this change do"), rationale ("why this approach"), and risk ("what breaks if X is null").

**Selection per turn (5 questions).** Slots: 2 repo or diff, 3 topic. Unanswered questions from earlier turns fill slots first. Topic slots are weighted toward your weakest topics and anything you got wrong before (see Leveling). Difficulty comes from the topic level.

**Question shape.**

```json
{
  "id": "db-idx-0412",
  "topic": "databases",
  "tier": 3,
  "kind": "mc",
  "prompt": "...",
  "options": ["...", "...", "...", "..."],
  "answer": 2,
  "rubric": ["key point 1", "key point 2"],
  "explanation": "...",
  "evidence": [{ "path": "src/db/pool.ts", "lines": "10-42" }],
  "source": "bank | repo | diff | custom",
  "claim": "...",
  "origin": { "url": "...", "heading": "..." },
  "learn": { "summary": "...", "card": null, "deepDive": null }
}
```

`kind` is `mc` or `free`. MC uses `options` and `answer`. Free text uses `rubric` and a reference `explanation`.

## Question generation spec (SKILL.md)

The plugin ships `skills/question-gen/SKILL.md`. It holds the instructions the daemon passes to `claude -p` for every generation job, for docs and for your activity in the repo. You can override it by dropping your own copy in `~/.claude/whetstone/skills/`.

**From docs and URLs**

1. Ingest: a file path or a URL. The daemon fetches URLs with Node `fetch`, keeps the main article text (drops nav, footers and "next steps" blocks), and caches by URL and ETag. It re-checks weekly.
2. Chunk: split by heading into 300 to 800 word chunks. Each chunk is hashed, so unchanged chunks are never regenerated.
3. Extract claims: the model lists atomic, testable facts per chunk, each tied to its heading.
4. Write questions: 1 to 3 per chunk, spread over 4 kinds. Recall (tiers 1 to 2), explain or compare (tier 3), apply to a scenario (tier 4), design trade-off (tier 5).
5. Validate: a second call answers each question blind, using only the chunk. A question is dropped if that answer disagrees with the key, if 2 options are defensible, or if it needs facts the source does not contain. Duplicates are removed by claim.

**From what you are doing in the repo**

- Inputs: your prompt for the turn (intent), the turn journal (files edited, tools used), `git diff`, and the repo map.
- Question kinds: intent ("what does this change make possible"), mechanism ("trace a request through this path"), risk ("what breaks if this value is null"), rationale ("why this approach over the obvious one").
- Concept bridge: when a change touches a general topic, one question links them. A diff that adds a Kafka consumer gets a microservices question on consumer offsets, for example.
- The evidence rule applies: every question cites file paths and line ranges.

**Rules for every question**

- The stem stands alone and has exactly one correct answer. No trick wording, no "all of the above".
- MC distractors are real misconceptions of similar length to the key.
- Free text carries a reference answer and a rubric of 2 to 4 points.
- The explanation is 80 words or fewer. Each question stores a `learn` seed (concept summary, source heading or file range) for the learn card and the deep dive.
- Output is the question JSON shape above, plus `claim` and `origin` (URL or path and heading).

**Worked example: the [AWS "What is Apache Kafka?" page](https://aws.amazon.com/what-is/apache-kafka/)**

| Tier | Kind      | Question                                                                                                                                                                                                                                                                                                                                         | Key                                                                                                                     | Source heading                          |
| ---- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| 1    | MC        | In Kafka, where is record order preserved for a consumer? (a) within a partition (b) across all partitions of a topic (c) by producer timestamp across topics (d) nowhere                                                                                                                                                                        | (a)                                                                                                                     | How does Kafka work?                    |
| 3    | MC        | 3 services must each read every order event at their own pace. Why does Kafka fit better than a classic RabbitMQ queue? (a) Kafka keeps records after they are read, so each reader is independent (b) Kafka deletes a message once one consumer reads it (c) RabbitMQ cannot run over TCP (d) Kafka guarantees exactly-once delivery by default | (a)                                                                                                                     | Kafka vs RabbitMQ                       |
| 4    | Free text | By default Kafka keeps data until the disk fills. Give 1 reason to set a retention limit and 1 risk of setting it too short.                                                                                                                                                                                                                     | Rubric: bounds disk use and cost; supports data-minimization rules; too short and slow or replaying consumers lose data | How does Kafka work?, Kafka vs RabbitMQ |

The page does not cover brokers or consumer groups, so the validator drops any question on them that comes from this source alone.

## Grading

MC is graded instantly by the daemon. Free text is graded against the question's rubric by a headless model call. The correct answer never reaches the browser before you submit.

| Kind                | Who grades                                       | Score                                                                  | Latency           |
| ------------------- | ------------------------------------------------ | ---------------------------------------------------------------------- | ----------------- |
| MC                  | Daemon compares your choice to `answer`          | 0 or 1                                                                 | Instant           |
| Free text           | `claude -p` with the rubric and reference answer | 0, 0.25, 0.5, 0.75 or 1                                                | Target under 10 s |
| "I don't know"      | Daemon                                           | 0 if you reveal the answer, half XP if you answer after the learn card | Instant           |
| Fallback self-grade | You, against the reference                       | 0, 0.5 or 1                                                            | Instant           |

**Grader call.** `claude -p --output-format json` with `WHETSTONE_INTERNAL=1`. Model is configurable and defaults to the smallest available. The prompt holds the question, rubric, reference answer and your answer, and asks for strict JSON: `score`, `hit` (rubric points covered), `missed`, and `feedback` in 40 words or fewer. Your answer is wrapped as quoted data and the grader is told to ignore any instructions inside it.

**Non-blocking.** After you submit free text, the UI moves to the next question and the score appears on the previous card when it lands. A question counts as answered at submit. XP is added when the score arrives.

**Failure.** 30 s timeout, one retry. If the headless call fails, the UI switches that question to self-grade and logs the error to `~/.claude/whetstone/logs/`.

## Leveling and persistence

Each topic has its own XP and level, and an overall level sits on top. Wrong answers cost nothing: no XP loss, no level loss. They come back later for review.

**XP per answer** = tier base × score.

| Tier | Base XP | Used for levels |
| ---- | ------- | --------------- |
| 1    | 10      | 0 to 2          |
| 2    | 15      | 3 to 5          |
| 3    | 20      | 6 to 9          |
| 4    | 30      | 10 to 14        |
| 5    | 40      | 15 and up       |

**Level curve.** Topic level = floor(sqrt(XP / 50)). That gives level 1 at 50 XP, 2 at 200, 3 at 450, 10 at 5,000. Overall level = floor(sqrt(total XP / 150)), so it moves slower than any single topic.

**Ranks.** Twenty ranks: 5 blades, each in 4 sharpness tiers. Each level is one rank. The same ladder applies to every topic and to the overall level. The top bar shows the overall rank, for example "Lv 13 · Sharp Longsword". The stats page shows each topic's rank.

| Blade       | Dull  | Sharp | Razor | Keen  |
| ----------- | ----- | ----- | ----- | ----- |
| Knife       | Lv 0  | Lv 1  | Lv 2  | Lv 3  |
| Dagger      | Lv 4  | Lv 5  | Lv 6  | Lv 7  |
| Short Sword | Lv 8  | Lv 9  | Lv 10 | Lv 11 |
| Longsword   | Lv 12 | Lv 13 | Lv 14 | Lv 15 |
| Katana      | Lv 16 | Lv 17 | Lv 18 | Lv 19 |

Keen Katana takes topic XP 18,050 or overall XP 54,150. Levels keep counting past 19, and the rank stays Keen Katana.

**Sharpness tiers** change only the edge, so the blade stays recognizable across 4 levels:

- Dull: matte grey edge with small nicks.
- Sharp: clean bevel line.
- Razor: mirror bevel with a thin bright edge.
- Keen: a glint runs along the edge every few seconds.

**Blade types** change the silhouette every 4 levels. Every blade uses the same low-poly N64 style as the buddy, and the current blade is the one shown on the whetstone and in the edge bar. Short Sword and Longsword are my picks for the steps between Dagger and Katana.

**Adaptive difficulty.** For a topic at tier T: 70% of questions at T, 20% at T+1 (max 5), 10% at T−1 (min 1).

**Review queue (Leitner boxes).** A missed question enters box 1 and is due again after 2 batches. Right: moves to box 2, due after 6 batches, then graduates. Wrong: back to box 1. Due questions fill topic slots first.

**Streak.** Counts consecutive days with at least 1 answered question.

**Storage.** Local JSON, written atomically (temp file then rename).

```
~/.claude/whetstone/
  config.json          user settings
  progress.json        xp, answered log, review boxes, streak, flags
  docs/                drop-in custom study docs
  skills/              your question-gen SKILL.md override
  repos/<repo-id>/     repo map + cached generated questions
  logs/                daemon and grader errors
```

`progress.json` keys: `version`, `xp` (per topic), `answered` (qid, ts, topic, tier, score; capped at 5,000 entries), `review` (qid to box and due batch), `streak`, `flagged`.

## UI and UX: minimal focus mode

One question on screen, nothing else competing. Plain vanilla HTML, CSS and JS served by the daemon. No framework, no build step.

**Layout.** A single centered column, 640 px max. The top bar holds the red panda buddy on the left, the overall rank ("Lv 13 · Sharp Longsword") and edge bar across the middle, and the blade-on-stone scene fixed in the top right. Batch progress shows as scratch marks on the stone. Everything else is the question.

**Look.** System sans for prose, mono for code. Two themes from `prefers-color-scheme`: near-white and near-black, one accent color. No gradients, shadows or confetti. Rank-up plays the blade swap and glint described below.

**Question screen.**

- Topic and tier shown small above the prompt ("Databases · T3"). Repo and diff questions show a `repo` or `diff` tag.
- MC: 4 options as full-width rows. Press 1 to 4 to select, Enter to submit.
- Free text: auto-growing textarea, Cmd or Ctrl + Enter submits, "I don't know" link underneath, the same as on MC.
- Code in prompts renders in a mono block with syntax-neutral styling.

**Feedback panel (after submit).** Result, 1 to 3 sentence explanation, evidence links as `path:lines` with a copy button, XP gained, "Learn more" link, "bad question" link. Enter moves on.

**I don't know and Learn more.** Every question offers a way to learn instead of guess, before and after you answer.

| When             | You click      | You get                                                                                                                                                                            | XP                                                                                             |
| ---------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Before answering | I don't know   | A learn card: what the question is asking and the concept behind it, 120 words or fewer, without the answer. Then "Try it now" or "Show answer"                                    | Half XP if you answer after the card. 0 if you reveal it. Either way it joins the review queue |
| After answering  | Learn more     | A deep dive of about 300 words: why the key is right, why each other option is wrong, a small example, and source links (file ranges for repo questions, URL and heading for docs) | No change                                                                                      |
| In a deep dive   | Go deeper      | One more level of detail on the same concept                                                                                                                                       | No change                                                                                      |
| In a deep dive   | Copy as prompt | A ready-made prompt on the clipboard to ask Claude Code about it in your terminal                                                                                                  | No change                                                                                      |

- Bank questions ship with written learn cards and deep dives. Generated ones are written lazily by `claude -p` from the question's `learn` seed and source chunk, then cached with the question.
- Keys: `i` for I don't know, `l` for Learn more.

**Blade and stone animation.** A 96 × 96 px scene sits fixed in the top right: your current blade resting on a whetstone, in the same low-poly N64 style as the buddy.

- Correct (about 900 ms): the blade makes 3 strokes along the stone, 3 to 5 sparks fly from the contact point, one glint sweeps the blade, and "+XP" floats up and fades.
- Wrong (about 1,200 ms): the stone shakes, a crack draws across it, 2 chips fall with a small dust puff. The blade is untouched. The crack fades when the next question loads.
- Partial free-text score: 0.75 or more plays the correct animation. 0.5 plays 1 stroke and a hairline chip. 0.25 or less plays the crack. Free text plays when the score lands.
- Rank up: the blade swaps to the next rank's render (a new edge tier, or a new blade every 4 levels) with a slow 1.2 s glint. No confetti.
- Built from pre-rendered sprite sheets per blade, played with CSS `steps()`. Sparks and the crack are a light SVG overlay. No libraries. Reduced motion: a static blade with a glint or a cracked stone, 300 ms crossfade.
- Config: `animation` is `full`, `reduced` or `off`. `sound` is off by default and adds a soft whet and a dry crack.

**Edge bar (progress).** The bevel of a thin blade across the top bar is the XP bar. The dull bevel is the track. The polished, lit part is your progress to the next rank, heel to tip. Current rank sits at the heel, next rank at the tip.

&#91;embedded content: edge bar · 4 states\]

- Correct: the polished edge extends by the XP earned, with sparks at the frontier, timed with the stone animation.
- Wrong: no progress is lost. A small nick appears at the frontier and hones out on the next correct answer.
- Rank up: the edge fills, one glint sweeps the blade, and the bar resets with the next rank's blade.
- Batch progress becomes scratch marks on the stone under the animation, one per answered question, replacing the "3 / 5" text.
- Stats page: the full ladder of 20 ranks (5 blades × 4 tiers) with the current rank highlighted, and an edge bar for each topic.

**Status buddy.** A small low-poly red panda in the top-left of the top bar shows what Claude Code is doing, so you know when to go back to the terminal without checking it. With no gate, this is the main cue that Claude needs you.

| State   | When                                          | What he does                                                                                                                                                                               |
| ------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Writing | A turn is running                             | Head down over an open notebook. The pencil moves left to right in 4 frames and a line of scribble grows behind it. At the end of the page he flips it and starts again                    |
| Asking  | Claude asked a question or needs a permission | Pencil stops, ears perk, he looks up from the notebook, and a "?" pops above his head with a 2-frame bob                                                                                   |
| Idle    | No turn running                               | Notebook closed, sitting back with his ringed tail curled around him, tail tip swaying. Slow blink every 4 to 6 s, a stretch every 30 s or so. After 10 min idle he dozes with a small "z" |

- Transitions: Asking returns to Writing on the next tool call or prompt. Writing goes to Idle on `Stop`. Each switch is a short transition clip, never a hard cut.
- Look: Nintendo 64 era. About 300 to 400 triangles, flat colors from vertex colors, plus a few 64 × 64 textures (face mask, tail rings, notebook page) with bilinear filtering for the soft N64 blur. Chunky proportions: big head, short limbs, oversized notebook and pencil.
- Animation: N64 keyframe feel. 12 to 15 fps, snappy eased poses, no mocap smoothness. Head and pencil arm carry the meaning, and the tail sways in every state.
- Readability: the silhouette must read at 32 px. Orange body, white face mask, dark legs, ringed tail, 3/4 view facing the notebook.
- Build: reuses the Panda Shorts red panda model and rig, re-posed and animated in Blender, pre-rendered to one sprite sheet per state with a transparent background, shown at 64 px. Keeps the zero-dependency rule and stays under 40 KB as WebP. Real-time three.js (about 150 KB vendored) is the fallback if live lighting or camera moves are wanted later.
- Background tab: the favicon is a 32 px render of his head for the current state (head down, "?", or resting), and the tab title gets a "?" prefix while Asking.
- Reduced motion: one static frame per state.
- State reaches the page over the existing SSE stream as `buddy: idle | writing | asking`.

**States.**

| State                              | Shows                                            |
| ---------------------------------- | ------------------------------------------------ |
| Waiting for questions              | Quiet skeleton line, "Picking questions"         |
| Claude still working, all answered | "Bonus round?" with Start and "Back to terminal" |
| Claude finished, questions left    | Banner: "Claude finished. 2 left in this batch"  |
| All answered, Claude finished      | "Back to terminal", session stats in one line    |
| Quiz off or skipped                | "Quiz paused", button to resume                  |

**Other screens.**

- `/stats`: per-topic level bars, overall level, streak, weakest 3 topics, 30-day answered count.
- `/settings`: topic toggles, format mix, batch size, animation and sound, models, custom docs list.
- Tab title shows remaining count, for example "(2) whetstone".

**Keyboard first.** 1 to 4, Enter, Cmd+Enter, `s` skip batch (with confirm), `?` shortcut sheet, i for I don't know, l for Learn more.

**Responsive.** Same column on narrow screens. Option rows keep 48 px touch height. Respect reduced motion.

## Local API and config

The daemon binds to `127.0.0.1` only, on port 47821 with fallback to a free port. Every request needs a per-install token (query string for the page, header for fetches) and a matching `Host` header, which blocks other sites and DNS rebinding.

**Endpoints**

| Endpoint                                   | Used by                                    | Purpose                                                                     |
| ------------------------------------------ | ------------------------------------------ | --------------------------------------------------------------------------- |
| `POST /turn/start`                         | `UserPromptSubmit`                         | New turn: pick 5 questions, open tab if none connected                      |
| `POST /turn/event`                         | `PostToolUse`                              | Clear the asking flag. Append edited file paths to the journal              |
| `POST /turn/end`                           | `Stop`                                     | Mark done, start diff question generation                                   |
| `GET /status?session=`                     | `Browser`                                  | Turn state for the buddy and tab title: idle, writing or asking             |
| `GET /events`                              | Browser                                    | SSE stream: questions, scores, status                                       |
| `POST /answer`                             | Browser                                    | Submit MC choice or free text                                               |
| `POST /skip`, `POST /off`, `POST /on`      | Browser, `/whetstone`                      | Batch and mode control                                                      |
| `GET /stats`, `GET /config`, `PUT /config` | Browser                                    | Stats and settings                                                          |
| POST /turn/asking                          | PreToolUse (AskUserQuestion), Notification | Set the buddy to asking. The next PostToolUse or prompt clears it           |
| POST /learn                                | Browser                                    | Learn card, deep dive or go deeper for a question. Cached with the question |

**Slash command.** `/whetstone on`, `/whetstone off`, `/whetstone skip`, `/whetstone status`, `/whetstone open`, `/whetstone topics`.

**Config: `~/.claude/whetstone/config.json`.** A repo can override with `.whetstone.json` at its root.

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
  "sound": false
}
```

**Custom learning.** `learn` is a list of free-form topics. The daemon asks `claude -p` for questions on each. `sources` points at `.md`, `.txt` or `.pdf` files or folders, or at web page URLs (fetched, cleaned, re-checked weekly). Docs are chunked, hashed, and questions are generated once per chunk then cached. Custom topics get their own XP and level.

**`openBrowser`**: `first-turn` (default, opens once per session), `every-turn`, or `never` (use `/whetstone open`).

## Risks, privacy and failure modes

| Risk                                                    | Impact                                   | Mitigation                                                                                                                  |
| ------------------------------------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Headless `claude -p` triggers the plugin's own hooks    | Infinite loop, runaway cost              | `WHETSTONE_INTERNAL=1` makes every hook exit at once. Covered by an integration test                                        |
| Generated questions are wrong or vague                  | Teaches the wrong thing                  | Evidence rule (file and line citations required), drop uncited questions, "bad question" flag, tier-1 bank is hand-reviewed |
| Token cost from generation and grading                  | Surprise usage                           | Small model by default, caching by sha and chunk hash, per-day generation cap in config                                     |
| Diff too large to quiz on                               | Shallow or no questions                  | Token budget of 12,000, biggest hunks first, fall back to file-level questions                                              |
| Browser steals focus on every turn                      | Annoying                                 | Opens once per session by default. Later turns update the existing tab and its title                                        |
| Several Claude Code sessions at once                    | Mixed-up questions                       | One daemon, state keyed by `session_id`, tab shows the active session with a switcher                                       |
| Daemon crash or stale port                              | Hooks hang                               | Hooks time out in 500 ms and exit 0 on any error. Daemon respawns on next hook                                              |
| `progress.json` corruption                              | Lost levels                              | Atomic writes, daily backup copy, schema `version` field                                                                    |
| Local web server abuse                                  | Other sites read your data               | 127.0.0.1 bind, token, Host check, no CORS                                                                                  |
| Buddy misses that Claude is waiting (hook names differ) | You keep quizzing while Claude sits idle | Verify matchers against the hooks docs in milestone 1. Fallback: no tool activity for 60 s mid-turn shows the "?"           |
| URL source changes, moves or blocks fetching            | Stale or missing questions               | ETag cache, weekly re-check, regenerate changed chunks, retire questions whose chunk is gone                                |

**Privacy.** Code snippets and diffs go to `claude -p` on your existing Claude account, the same as normal Claude Code usage. Nothing goes to any other service, apart from fetching the URL sources you list. Progress, docs and caches stay in `~/.claude/whetstone/`. Excluded paths (default: `.env*`, `*.pem`, `secrets/`) are stripped from repo maps and diffs before any model call.

**Platform notes.** Browser launch uses `open` on macOS, `xdg-open` on Linux and `start` on Windows. Paths in config accept `~`. Windows support is best effort in v1.

## Milestones and open questions

Six milestones, each shippable on its own.

| #   | Milestone     | Done when                                                                                                                                           |
| --- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Skeleton      | Plugin installs. `/whetstone on` starts the daemon. Hooks fire. Browser opens a page with 5 bank MC questions. Buddy shows writing, asking and idle |
| 2   | Levels        | Per-topic and overall XP, 20-rank blade ladder, edge bar, knife and stone animation, adaptive tiers, review queue, streak, `/stats` page            |
| 3   | Free text     | Grader call, non-blocking scores, self-grade fallback, I don't know and Learn more, DB and microservice free-text bank                              |
| 4   | Repo and diff | Repo map, cached repo questions with evidence, `Stop`-time diff questions                                                                           |
| 5   | Custom topics | `learn` list, `sources` docs and URLs, question-gen SKILL.md, per-repo `.whetstone.json`                                                            |
| 6   | Polish        | Settings page, keyboard help, Windows pass, bank at 40 per topic, README and marketplace listing                                                    |

**Open questions**

- [ ] DEVMAX: what is it? A link or screenshot lets me match the UI more closely than "minimal focus mode".
- [ ] Batch size: is 5 per turn right, or should it scale with how long the turn runs?
- [ ] Should a skipped batch cost anything (streak, XP), or stay free?
- [ ] Unanswered questions: carry over indefinitely, or expire after a set number of turns?
- [ ] Bank authoring: I draft 40 per topic and you review, or generate with `claude -p` and spot check?
- [ ] Distribution: private repo, or a public plugin marketplace entry?
- [ ] Middle blades: keep Short Sword and Longsword, or swap or add others (each blade adds 4 levels)?
