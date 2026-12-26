# The Hunter System: guide for coding agents

A phone-first tabletop RPG companion. A GM phone and player phones share a room. Served by `bun server.ts`.

This file is the index of the guide. It is loaded into every session, so it stays at most 150 lines. The long parts are in `docs/guide/`, one file for each area.

## Who owns this

the owner (Nov 19): "You own the repo, same as the other one. They're yours and will be maintained by you for a long time." Both repositories, `the-owner/systemgaming` (private, the working one) and `the-owner/System-gaming-public` (the public clean copy, where the browser tests run), are owned and managed by Claude sessions from now on. Change whatever they need as you see fit. Two things stay his: only the clean copy that `scripts/ci-public.sh` makes ever goes to the public repository, and the skills in `.claude/skills/` are not edited. His standing rules are in `docs/agent-handoff/START-HERE.md`.

## Set up once

```
bun install
bunx playwright install chromium
git config core.hooksPath .githooks
```

The last line turns on the pre-push hook. Without it, pushes are not checked.

On a machine that ships its own Chromium (a cloud box), skip the Playwright install and set `E2E_CHROMIUM` to that browser's path for every Playwright or CI run. Set it also where Playwright's default headless shell refuses notifications (`tests/e2e/used.e2e.ts`, "a GM who allowed notifications", then reads "Blocked in this browser's settings"): point it at a full browser, the machine's own (`/opt/google/chrome/chrome` on the cloud box) or the Chromium Playwright installed beside the shell (`~/.cache/ms-playwright/chromium-*/chrome-linux/chrome`).

## Run, test, check

| What | Command |
|---|---|
| Run the app | `bun start` (port 3000). The server bundles the app once at start, so restart it after a change |
| Build for a static host | `bun run build` (writes `dist/`) |
| Typecheck | `bun run typecheck` |
| Typecheck, unit tests (eight workers; one full suite runs at a time on the box) and lint checks | `bun run test` |
| One browser test file | `bunx playwright test tests/e2e/<file> --workers=1 --output=/tmp/pw-<name>` (starts its own server on 3217; set `E2E_PORT` when two runs overlap) |
| Everything a push must pass | `bun run ci`. The unit and browser passes are taken from the public repository's run for the pushed tree when the hook finds it finished and green in every job (steps in `docs/guide/tests-ci.md`) |
| The room API against Postgres, the store the deploy uses | `DATABASE_URL=postgres://... bun test tests/server-rooms.test.ts tests/server-handshake.test.ts` (an empty database; without the variable the same tests use the memory store) |
| Redraw the state charts | `bun run charts` (writes a local, gitignored `docs/state-machines.md`) |

## Layout

```
src/app.js     entry: view registry, routing, header. Lists every module it registers
src/core/      pure logic. No DOM, no storage, no network, no imports from edge or views
src/edge/      the store (localStorage), the room link (network), edge/rules.ts (the current rules for views), edge/roll.ts (every die a fight asks for)
src/views/     DOM modules: one per screen or panel, and the room pill in the header
src/sw.js      service worker source
public/        files served as they are (index.html, app.css, manifest, icons)
scripts/build.ts   bundles src/ and public/. The build id is a hash of the inputs
server.ts      serves the built files and the room API
```

## Finding what depends on what

`AppEvents` in `src/core/events.ts` and `AppApi` in `src/core/api.ts` are the two typed tables between modules. `tsconfig.views.json` checks the views as loose JavaScript against the `App` of `src/views/app.ts` (no null checks). A choice read from the page goes through `oneOf` in `src/core/one-of.ts`. `bun run deps` builds the dependency map from the source (`bun run deps -- <name>` prints one entry: a file, an API, a member such as `combat.add`, or an event, and `bun run deps -- --write` writes a local, gitignored `docs/dependency-map.md`). The map follows literal event names and `app.api.<name>.<member>` or a declared alias (`const A = () => app.api`).

## Where to look

Read only the guide file for the area a change touches. Each has "Where things live" (a question, the one place that answers it, a test to copy) and "Recipes" (the steps to add one kind of thing).

- `docs/guide/combat.md`: the fight reducer and its commands, abilities, statuses and their ops, formulas and dice, rules and numbers, the battle map, the fight doc, odds and the balance simulation, the kits.
- `docs/guide/room-sync.md`: room messages and their appliers, the outbox, the room server, the link and its pill, seats and roles, trades and offers, what each phone gets, the build handshake.
- `docs/guide/hunters.md`: stats, the sheet, level and points, vitals, inventory, shadows, quests, the day's clock, the session log, the coin call, first-run setup, identity and settings.
- `docs/guide/gates-solo.md`: gates and the world day, what a fight's end pays, loot, solo runs, personal gates, a world gate opened to solo runs.
- `docs/guide/feats-stories.md`: facts, feats and the Chronicle, awards for roleplay, stories and chapters, The Ledger mission.
- `docs/guide/makers.md`: the Workshop, the makers and their kit parts, rewards, packs, the library, the codex, views, windows, motion, more info, failures, a view's write to the save.
- `docs/guide/save-store.md`: what a save holds, the store and its life, device memory, imports and exports, the app update, ids, saves and roles.
- `docs/guide/tests-ci.md`: test conventions, the local CI and the push hook, screen looks, copy and words.
- `docs/guide/voice.md`: how every player- and GM-facing word is written. Read it before writing any.
- `docs/guide/machines.md`: the list of every state machine and how its chart is drawn.
- `docs/audit/2026-11-19-neon-audit.md`: architecture, implicit state-machine and bug audit of `a11b6a5d` (154 findings, ordered by importance).
- `docs/audit/2026-11-20-neon-reaudit.md`: the re-audit of those findings at `9ef33bd6` (PR 43) with evidence: each finding's status (fixed, open, new), the steps a person takes, what shows and what should, and whether it was run or read. Read this one first, by a finding's ID, never whole.
- `docs/audit/2026-11-20-neon-state-machines.md`: Neon's hunt for implicit state machines at `1732d2d1` (38 machines by importance, the rule calls that need the owner). Read by a machine's ID, never whole; its scores under the owner's rule of 6 are in `docs/audit/2026-11-20-state-machines-scored.md`.

## Rules and what enforces them

When a mistake is made, apply `.claude/skills/correct/SKILL.md` (the owner's standing rule) and add its row here. A rule with nothing in the right column is a repeat waiting to happen.

| Rule | What enforces it |
|---|---|
| A helper's launch names its model (a lead runs on Fable; a helper must not inherit it) | `.claude/hooks/agent-model.py`, a hook that refuses an `Agent` call with no `model` and says which to name |
| A session reads the handoff only from a checkout that is up to date | `.claude/hooks/session-start.sh`, which fetches the branch as a session starts and says how far behind it is |
| The server's Postgres path is tested, not only the memory store | the public repository's unit job with a Postgres beside it (`.github/workflows/ci.yml`, being added: `docs/agent-handoff/audit/brief-ci-remote.md`) |
| A lead hands over when it is due (40 turns, or a compaction) | `.claude/hooks/handoff-due.py`: from 40 turns every turn is told the hand-off is due; from 80 a launch of a new helper is refused until the next lead; after a compaction the first turn is told to hand over |
| A push's tested tree is the pushed commit's, not the checkout's | `testedTree` in `scripts/ci-plan.ts`, fed `CI_PUSHED` by `.githooks/pre-push`; its cases in `tests/ci-plan.test.ts` |
| A push trusts a public run only when it finished and every job the workflow defines succeeded (Nov 20: a typed `CI_BROWSER_REMOTE` let red run 44760395495 through) | `judgeRun` and `jobsOfWorkflow` in `scripts/ci-plan.ts`, which `scripts/ci.ts` feeds from GitHub's API (no variable can vouch); the real red and green runs as cases in `tests/ci-plan.test.ts` |
| Screenshot PNGs under `tests/e2e/shots/` are write-only and ignored for public CI tree matching (Dec 2: adding beat screenshots invalidated a green public tree and triggered a 1h50 local run) | `isShot`, `shotsOnly`, `runOfTree` and `decide` in `scripts/ci-plan.ts`, `makeGitEquiv` and `runCi` in `scripts/ci-run.ts`, `--no-renames` in `.githooks/pre-push`, `tests/ci-run.test.ts`, and the shots/snapshot lint in `tests/lint.test.ts` |
| No AI attribution lines in a commit (the owner's rule; a harness may ask for them, and the Nov 20 lead added one) | `.githooks/commit-msg`, which refuses a message with `Co-Authored-By:` or `Claude-Session:` and says to remove it |
| A lead session starts on Fable 5.2 (the owner, Nov 20; one was started on Opus) | `.claude/hooks/lead-model.py`, a hook that refuses a `create_session` whose model is not `claude-fable-5-2` |
| A lead's notes are never left unpushed (Nov 20: the harness's push reminder cost a turn after every turn) | the lead's checkout is `lead-backlog`, pushed after each commit; the harness's stop hook then names any commit that is not |
| A row of the trail carries the machine's time, not a typed one (Nov 21: a lead's rows ran 90 minutes ahead, twice) | `scripts/trail.sh <area> "<text>"`, which stamps the row with `date -u`; a lead appends rows only through it |
| A running helper's branch is always named in the handoff's Now block (Nov 21: a lead's edit cut three helpers' lines) | `scripts/trail.sh`, which at every row names each worktree branch that `handoff.md` does not |
| A helper that moves a rule's number or a screen's words runs the browser files that hold them (Nov 21: two public runs went red on typed copies in `makers.e2e.ts` and `crystal.e2e.ts`) | the public run's browser parts, which stop the push; a browser test reads a number from `RULES`, and a brief says to `grep -rl` the old words in `tests/e2e` and run those files |
| A brief names the files other helpers hold, not a closed list of the helper's own (Nov 22: five helpers stopped or built around the design for a file off the lead's list) | a judgment call, so a written rule: the bullet of that name in the Now block of `docs/agent-handoff/handoff.md`, which every lead reads before it briefs |
| A merge leaves no generated doc stale (Nov 22: two merges that each rewrote `docs/dependency-map.md` joined without a conflict into a stale file, and the public run for fa3ff675 was red in its unit job) | `docs/dependency-map.md` and `docs/state-machines.md` are untracked and listed in `.gitignore`. `tests/deps.test.ts` and `tests/statecharts.test.ts` build and check both directly from the live source |
| A push on a cloud box uses the box's browser (Nov 22: a lead pushed with `E2E_CHROMIUM` unset and every lag test failed at launch) | `.githooks/pre-push`, which sets `E2E_CHROMIUM` to `/opt/google/chrome/chrome` when it is unset and that browser is there, and says so |
| A rule that a fight forbids an act is refused by the step in core, not only by a view's check (Nov 22: the System's raise could be taken while the GM's fight held the hunter, public run 45072456140) | the lint "a view adds no new question of whether a fight holds a hunter" in `tests/lint.test.ts` (`FIGHT_ASKS`: a file's count of `fightOf` calls, which fails at the count from before that unit); `gmHolds` in `src/core/sync/fight-heard.ts` is the one place that says whether the GM's fight holds a hunter, from the doc and from the last `vitals` heard |
| Player- and GM-facing words follow `docs/guide/voice.md` (the owner, Nov 22: "I shouldn't have to guess"; Nov 28: no vague or noun-verb lines) | `scripts/voice-rules.ts`, `bun scripts/voice-check.ts <file>`, the six voice tests plus the `incantation-chain`, `abstract-state`, `possessive-chain`, and self-tests in `tests/lint.test.ts` (covering `src/` and GM markdown), and `tests/voice-exceptions.tsv`. The three new rules found no old text, so there is no baseline file (add `tests/voice-baseline.tsv` only if a later rule finds old text); clever lines and unclear labels by a second reader against voice.md |
| Outcome lines (a cap, gold amount, or class) are built by one function that takes the values so the numbers stay in the sentence, and exposition never goes in a player prompt (the owner, Nov 28) | Judgment, no check: written rule in `docs/guide/voice.md`; run `bun scripts/voice-check.ts` on drafts before showing copy to the owner |
| Every row of `docs/agent-handoff/questionable-decisions.md` before `## Neon review` uses a unique date-slug ID (`YYYY-MM-DD-kebab-slug`) with no reuse of active or retired IDs, and historical rows keep frozen `(row 1)` to `(row 87)` aliases (Nov 22 to 23: parallel branches collided on sequential row numbers at almost every merge) | `scripts/qd.ts` (`bun scripts/qd.ts add` and `check`), `tests/qd-rows.test.ts`, and `scripts/ci-plan.ts` runs unit tests whenever `questionable-decisions.md` or `scripts/qd.ts` changes |
| A push through the hook carries a commit id, never a tree id (a lead pushed the tree id `scripts/ci-public.sh` printed to a branch ref, wasting CI before the remote refused it) | `scripts/ci-public.sh` prints labeled `commit` and `tree` ids (bare tree only with `tree`, fresh run with `rerun`, refusing non-`System-gaming-public` origins; `tests/ci-public.test.ts`); `.githooks/pre-push` refuses any non-commit pushed to a branch before CI runs (`tests/ci-plan.test.ts`) |
| A branch that changes words on screen (`src/views/`, `public/`, or any `*_WORDS` table) is done only after the full browser suite passes (`bunx playwright test` with no file filter), not only the files you touched (Nov 23: the plain-copy lanes ran only touched e2e files and broke 31 browser tests, 30 stale text literals and 1 layout break) | `tests/e2e-copy.test.ts` runs in `bun test` and fails in under a second when a `tests/e2e/*.e2e.ts` text matcher names words absent from `src/` and `public/`. The full Playwright suite catches layout breaks and dynamic text |
| Every test in `tests/fight-sim.test.ts` uses `simTest` from `tests/models/sim-budget.ts`, which fails only on deterministic work counts (`fights`, `steps`, `maxFightSteps`, derived from the seeded model with fail-fast checks, never wall or CPU clocks and with no Worker canary) plus `WALL_TIMEOUT_MS >= 600_000` for true infinite loops, keeping clock times as diagnostic logs only (Nov 23–24: wall time, `process.cpuUsage()`, and even canary-adjusted `process.threadCpuUsage().user` false-failed under concurrent box load when thread-user CPU inflated 19x to 87 s on a 4.5 s row) | `tests/models/sim-budget.ts`, `tests/sim-budget.test.ts`, and the lint "every test in tests/fight-sim.test.ts uses simTest with deterministic work budget and wide wall hang guard" in `tests/lint.test.ts` |
| Every maker, saved-entity editor, `PACK_KINDS` entry, and `maker.open(` caller has a round-trip test row in `tests/fixtures/maker-registry.ts` | the lint "every maker, editor, PACK_KINDS entry, and maker.open( caller has a row in ROUNDTRIP_REGISTRY and round-trip test coverage" in `tests/lint.test.ts` (self-tested against synthetic makers) |
| Every other rule of the code | its test in `tests/lint.test.ts`, named for the rule |

## Rules

- Dev dependencies are `typescript` and `@playwright/test` only. No CDN, no `@types/*`; ambient types are in `types/`.
- TypeScript is strict. New core code is `.ts`.
- The lint rules are the tests in `tests/lint.test.ts`: each test's name is the rule, and its comment or message says why and what to do instead. They keep `src/core` pure (no edge or view imports, no browser API, no module-level `let`), give each piece of state one writer (the role, a gate's status, the fight, a combatant's place, shield, stagger, channel, threat and statuses, a combatant's life (only `row-life.ts` writes it), room event ids, the save's room fields, a hunter's progress, vitals, penalty and chain, a quest's end time, the coin calls, a story run, which only a tap of `src/views/stories.js` moves), give an item and a monster one parser each, keep the GM's statuses out of the rule overrides, keep the fight's numbers in core (a view rolls no fight die and computes no fight number; a balance number is a rule in `RULES.fight`, not a literal), keep the deleted old fight deleted, keep every module of `src/edge` to the state the lint names with what it holds (sync.ts's at its top too), let a view write the save only through `store.apply` with a step from core, keep the day's clock in `src/core/day.ts`, bound a hunter's level once (`src/core/hunter/level.ts`), name each timer a view sets with its reason, let a view ask `app.seat()` whether the phone is in a room and as what, let only `src/edge/upgrade.ts` listen to the service worker, keep the browser's storage in `src/edge/store.ts` (`store.device` for a view's memory), keep `server.ts` without room state of its own and without `any`, let no catch in `src/` or `server.ts` swallow its error, name each `let` and each Map, Set, list or object a view keeps for the page (none holds a row's, a hunter's or a saved thing's state), give each exported type name one meaning (no list of exceptions), and keep each doc comment directly over what it describes. When a bug class shows up twice, add a test there.
- The user's guess about the cause or what should be done might be wrong. Always verify the actual problem before acting on their suggestion.
