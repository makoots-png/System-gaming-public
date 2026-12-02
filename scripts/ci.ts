// Local CI entry point. `bun run ci` runs everything a push must pass, and .githooks/pre-push runs it before each push.
// All decision logic lives in scripts/ci-plan.ts (pure) and scripts/ci-run.ts (orchestration); this file only wires real effects.
//
// How it chooses a path (printed as `== CI path: <path> ...`):
//   - no unit or browser tests needed: only docs/agent-handoff/ or tests/e2e/shots/*.png changed (typecheck only).
//   - green CI reused: public repo has a completed green run for the pushed tree (or one differing only by tests/e2e/shots/*.png).
//   - waited for CI: a matching public run is queued or in progress; polls every 60 s up to CI_WAIT_MIN (default 30 min).
//   - dispatched CI: with CI_PUBLISH=1 and no matching run, runs `sh scripts/ci-public.sh rerun` and waits for the new run.
//   - stopped: matching public run failed, wait timed out, or dispatch failed (exits 1).
//   - local fallback: no matching run (default), first API lookup failed, CI_LOCAL=1, or pushed tree differs from HEAD by more than shots.
//
// Environment variables:
//   CI_CHANGED     newline-separated changed paths from .githooks/pre-push (unset when run by hand)
//   CI_PUSHED      pushed commit sha from .githooks/pre-push (or 'many')
//   CI_LOCAL=1     skip public CI lookup and run every required pass locally (unit-postgres still only runs on the public repo)
//   CI_PUBLISH=1   when no public run exists and HEAD is pushed with a local public clone, send via ci-public.sh rerun and wait
//   CI_WAIT_MIN    max minutes to wait for an in-progress or dispatched run (default 30)
//   CI_DRY=1       print the chosen path and steps without running any command or publishing, and always exit 2
//   GH_TOKEN       optional GitHub API token (falls back to GITHUB_TOKEN); sent as Authorization header, never logged
//   CI_PUBLIC_DIR  path to the local clone of System-gaming-public (default ../system-gaming-public)
// No environment variable can name a run or vouch that one passed.

import { statSync } from 'node:fs';
import { join } from 'node:path';
import { runCi, type GitResult, type PauseTracker } from './ci-run.ts';

// The dev box this runs on is sometimes paused for minutes. A step that fails across a pause proves nothing,
// so it is run again (up to 3 attempts), and only then. A 500 ms tick that arrives over 5 s late is a pause:
// load alone does not hold an idle timer that long, and anything shorter cannot use up a 15 s Playwright wait by itself.
const TICK_MS = 500;
const FREEZE_MS = 5000;

function makePauseTracker(): PauseTracker {
  let pauses: number[] = [];
  let last = Date.now();
  const timer = setInterval(() => {
    const now = Date.now();
    if (now - last > FREEZE_MS) pauses.push(now - last);
    last = now;
  }, TICK_MS);
  return {
    reset() {
      pauses = [];
    },
    async drain() {
      await new Promise(resolve => setTimeout(resolve, 2 * TICK_MS));
      return pauses;
    },
    stop() {
      clearInterval(timer);
    },
  };
}

function git(...args: string[]): GitResult {
  const res = Bun.spawnSync(['git', ...args]);
  return { ok: res.exitCode === 0, stdout: res.stdout.toString() };
}

async function fetchJson(url: string, headers: Record<string, string>): Promise<unknown> {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res.json();
}

async function spawnStep(cmd: string[], extraEnv?: Record<string, string>): Promise<number> {
  const env = extraEnv ? { ...process.env, ...extraEnv } : process.env;
  return Bun.spawn(cmd, { stdout: 'inherit', stderr: 'inherit', env }).exited;
}

function publicCloneExists(dir: string): boolean {
  try {
    return statSync(join(dir, '.git')).isDirectory();
  } catch {
    return false;
  }
}

const code = await runCi({
  fetchJson,
  git,
  spawn: spawnStep,
  sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
  now: () => Date.now(),
  env: process.env,
  log: line => console.log(line),
  error: line => console.error(line),
  pauses: makePauseTracker(),
  publicCloneExists,
});
process.exit(code);
