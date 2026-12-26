// CI runner: decides the path (green CI reused, waited for CI, dispatched CI, local fallback, stopped,
// or no unit or browser tests needed) and executes the remaining local steps with pause retries.
// All side effects are injected through CiDeps so scripts/ci.ts only wires real effects and tests stay pure.

import {
  awaitVerdict,
  changedFrom,
  decide,
  jobsFrom,
  jobsOfWorkflow,
  planOf,
  runOfTree,
  runsFrom,
  runUrl,
  shotsOnly,
  testedTree,
  treeOfMessage,
  trustRemote,
  type CiDecision,
  type CiPlan,
  type PublicRun,
  type TreeEquiv,
} from './ci-plan.ts';
import { playwrightArgsFor } from './golden-paths.ts';

export const PUBLIC_RUNS = 'https://api.github.com/repos/the-owner/System-gaming-public/actions/runs';
export const WORKFLOW = '.github/workflows/ci.yml';

// The browser step starts its own server on this port so it never tests a dev server someone left running on 3217.
export const E2E_PORT = '3218';

// Lock file and wrapper shared across full local unit and browser runs so two full suites do not overlap on this box.
// Applied only to the local runner (package.json and scripts/ci-run.ts), never to public GitHub Actions jobs.
export const SUITE_LOCK = '/tmp/sg-suite.lock';
export const SUITE_LOCK_WRAPPER = ['sh', 'scripts/suite-lock.sh'] as const;

// The unit tests run their files in eight worker processes locally, ordered by tests/unit-timings.json,
// with a 60 s default per-test timeout (simulation tests keep their own 600 s wall hang guard via simTest).
// Measured locally: 4 workers 629 s; 8 workers with timings 331 s; refreshed Dec 25 at 268.5 s with 9111 pass.
// `bun run test` (package.json) carries the same flags.
export const UNIT = ['bun', 'test', '--parallel=8', '--timeout=60000', '--timings=tests/unit-timings.json'];

export const DEFAULT_WAIT_MIN = 30;
export const DEFAULT_POLL_MS = 60_000;
export const DEFAULT_APPEAR_MS = 120_000;
export const DEFAULT_APPEAR_POLL_MS = 10_000;
const MAX_TRIES = 3;
const POSTGRES_NOTE = 'the Postgres room tests only run on the public repository';
const HEX40 = /^[0-9a-f]{40}$/;

export type Step = {
  readonly name: string;
  readonly cmd: string[];
  readonly retry: string[];
  readonly env?: Record<string, string>;
};

export type GitResult = { readonly ok: boolean; readonly stdout: string };
export type GitRunner = (...args: string[]) => GitResult;

/** Tracks VM pauses during a step so a failure across a box freeze is retried (up to 3 attempts). */
export type PauseTracker = {
  reset(): void;
  drain(): Promise<number[]>;
  stop(): void;
};

export type CiDeps = {
  readonly fetchJson: (url: string, headers: Record<string, string>) => Promise<unknown>;
  readonly git: GitRunner;
  readonly spawn: (cmd: string[], env?: Record<string, string>) => Promise<number>;
  readonly sleep: (ms: number) => Promise<void>;
  readonly now: () => number;
  readonly env: Record<string, string | undefined>;
  readonly log: (line: string) => void;
  readonly error: (line: string) => void;
  readonly pauses: PauseTracker;
  readonly publicCloneExists: (dir: string) => boolean;
  readonly pollMs?: number;
  readonly appearMs?: number;
  readonly appearPollMs?: number;
};

/**
 * Lists the repo-relative paths that differ between two git trees via `git diff-tree -r --no-renames --name-only -z`.
 * Returns null on any failed git call (never an empty list).
 */
export function diffTreePaths(git: GitRunner, a: string, b: string): string[] | null {
  const res = git('diff-tree', '-r', '--no-renames', '--name-only', '-z', a, b);
  if (!res.ok) return null;
  return res.stdout.split('\0').filter(p => p.length > 0);
}

/**
 * Builds a TreeEquiv predicate backed by git.
 * `runTree` stands for `pushedTree` only when both are 40 lowercase hex chars, `git cat-file -t runTree` is `tree`,
 * and either `runTree === pushedTree` or `diffTreePaths` succeeds with a non-empty list of screenshot PNGs (`shotsOnly`).
 */
export function makeGitEquiv(git: GitRunner): TreeEquiv {
  const cache = new Map<string, boolean>();
  return (runTree: string, pushedTree: string): boolean => {
    if (!HEX40.test(runTree) || !HEX40.test(pushedTree)) return false;
    const key = `${runTree}:${pushedTree}`;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const kind = git('cat-file', '-t', runTree);
    if (!kind.ok || kind.stdout.trim() !== 'tree') {
      cache.set(key, false);
      return false;
    }
    if (runTree === pushedTree) {
      cache.set(key, true);
      return true;
    }
    const paths = diffTreePaths(git, runTree, pushedTree);
    const same = paths !== null && shotsOnly(paths);
    cache.set(key, same);
    return same;
  };
}

/** Builds GitHub API headers, attaching GH_TOKEN (or GITHUB_TOKEN when GH_TOKEN is unset) as Bearer auth. */
export function githubHeaders(env: Record<string, string | undefined>): Record<string, string> {
  const headers: Record<string, string> = { accept: 'application/vnd.github+json' };
  const token = env.GH_TOKEN || env.GITHUB_TOKEN;
  if (token) headers.authorization = `Bearer ${token}`;
  return headers;
}

/** Parses CI_WAIT_MIN into minutes (non-negative finite number, defaulting to 30). */
export function parseWaitMinutes(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_WAIT_MIN;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_WAIT_MIN;
}

/** Local commands that run for `plan`. In local fallback on a full browser pass, touched golden paths run first. */
export function stepsOf(plan: CiPlan): Step[] {
  const browserFiles = plan.browser === 'all' || plan.browser === 'none' ? [] : [...plan.browser];
  const goldenBrowser = plan.browser === 'all' && plan.golden.length > 0 ? playwrightArgsFor(plan.golden) : null;
  const locked = (cmd: readonly string[]): string[] => [...SUITE_LOCK_WRAPPER, ...cmd];
  const all: (Step & { readonly run: boolean })[] = [
    { run: true, name: 'typecheck', cmd: ['bunx', 'tsc', '--noEmit'], retry: ['bunx', 'tsc', '--noEmit'] },
    { run: true, name: 'typecheck of the views', cmd: ['bunx', 'tsc', '-p', 'tsconfig.views.json', '--noEmit'], retry: ['bunx', 'tsc', '-p', 'tsconfig.views.json', '--noEmit'] },
    { run: true, name: 'strict null check of opted-in views', cmd: ['bunx', 'tsc', '-p', 'tsconfig.views.strict.json', '--noEmit'], retry: ['bunx', 'tsc', '-p', 'tsconfig.views.strict.json', '--noEmit'] },
    { run: plan.unit, name: 'unit tests and lint checks', cmd: locked(UNIT), retry: locked(UNIT) },
    ...(goldenBrowser
      ? [{
          run: true,
          name: `golden browser tests (${plan.golden.join(', ')})`,
          cmd: ['bunx', 'playwright', 'test', ...goldenBrowser.files, '-g', goldenBrowser.grep],
          retry: ['bunx', 'playwright', 'test', ...goldenBrowser.files, '-g', goldenBrowser.grep, '--last-failed'],
          env: { CI: '1', E2E_PORT, E2E_FEEL: 'skip' },
        }]
      : []),
    {
      run: plan.browser === 'all' || browserFiles.length > 0,
      name: plan.browser === 'all' ? 'browser tests' : 'the browser test files this push changes',
      cmd: plan.browser === 'all' ? locked(['bunx', 'playwright', 'test']) : ['bunx', 'playwright', 'test', ...browserFiles],
      retry: plan.browser === 'all' ? locked(['bunx', 'playwright', 'test', '--last-failed']) : ['bunx', 'playwright', 'test', ...browserFiles, '--last-failed'],
      env: { CI: '1', E2E_PORT, E2E_FEEL: 'skip' },
    },
    // The lag test alone, one worker. Its bounds are this box's, so it runs here whatever ran on the public repository.
    // Beside four busy loops neither of its checks moved (docs/agent-handoff/audit/notes-lag-measure.md, part 3);
    // beside a second browser worker it is not measured, so it does not share the machine with the browser pass.
    {
      run: plan.lag,
      name: 'the lag test, alone',
      cmd: ['bunx', 'playwright', 'test', 'tests/e2e/feel.e2e.ts', '--workers=1'],
      retry: ['bunx', 'playwright', 'test', 'tests/e2e/feel.e2e.ts', '--workers=1'],
      env: { CI: '1', E2E_PORT },
    },
  ];
  return all.filter(s => s.run).map(({ run: _run, ...step }) => step);
}

const shortTree = (t: string): string => t.slice(0, 12);

const matchDetail = (pushedTree: string, matchedTree: string): string =>
  matchedTree && matchedTree !== pushedTree
    ? `tree ${shortTree(pushedTree)} matched ${shortTree(matchedTree)} (differs only by screenshots)`
    : `tree ${shortTree(pushedTree)}`;

const redStopLine = (run: PublicRun, pushedTree: string, matchedTree: string, why: string): string => {
  const hasPostgres = /\bunit-postgres\b/.test(why);
  const lacksPostgres = hasPostgres && /\blacks jobs\b/.test(why);
  const advice = lacksPostgres
    ? `The run lacks unit-postgres; ${POSTGRES_NOTE}, so run sh scripts/ci-public.sh rerun and push again.`
    : hasPostgres
      ? `Fix the failure; ${POSTGRES_NOTE}, so rerun the failed job there.`
      : 'Fix the failure or set CI_LOCAL=1 to run locally.';
  return `== CI path: stopped (run ${run.id}, ${matchDetail(pushedTree, matchedTree)}, ${runUrl(run.id)}): ${why} ${advice}`;
};

const skippedSummary = (before: CiPlan, after: CiPlan): string => {
  const skipped = [before.unit && 'unit', before.browser !== 'none' && 'browser'].filter(Boolean).join(' and ');
  const kept = after.lag ? 'typecheck and lag' : 'typecheck';
  return `Skipping local ${skipped} pass; running ${kept} here.`;
};

const gitText = (git: GitRunner, ...args: string[]): string => {
  const res = git(...args);
  return res.ok ? res.stdout.trim() : '';
};

function publicDirOf(env: Record<string, string | undefined>, git: GitRunner): string {
  if (env.CI_PUBLIC_DIR) return env.CI_PUBLIC_DIR;
  const root = gitText(git, 'rev-parse', '--show-toplevel');
  return root ? `${root}/../system-gaming-public` : '';
}

function publishBlockReason(
  env: Record<string, string | undefined>,
  git: GitRunner,
  dirty: boolean,
  publicCloneExists: (dir: string) => boolean,
): string | null {
  if (dirty) return 'the working tree has uncommitted changes';
  const headCommit = gitText(git, 'rev-parse', 'HEAD');
  if (!headCommit) return 'HEAD could not be resolved';
  if (env.CI_PUSHED) {
    const pushedCommit = gitText(git, 'rev-parse', env.CI_PUSHED);
    if (!pushedCommit || pushedCommit !== headCommit) {
      return `pushed commit (${shortTree(env.CI_PUSHED)}) is not HEAD (${shortTree(headCommit)})`;
    }
  }
  const pubDir = publicDirOf(env, git);
  if (!pubDir || !publicCloneExists(pubDir)) {
    return `no clone of the public repository at ${pubDir || '../system-gaming-public'}`;
  }
  return null;
}

function logDrySteps(log: (line: string) => void, steps: readonly Step[]): void {
  if (steps.length === 0) {
    log('== CI dry run: no local steps would run.');
    return;
  }
  log('== CI dry run: steps that would run:');
  for (const s of steps) log(`   - ${s.name}: ${s.cmd.join(' ')}`);
}

async function runSteps(deps: CiDeps, steps: readonly Step[]): Promise<number> {
  for (const step of steps) {
    let cmd = step.cmd;
    for (let attempt = 1; ; attempt++) {
      deps.pauses.reset();
      deps.log(`\n== ${step.name}: ${cmd.join(' ')}`);
      const code = await deps.spawn(cmd, step.env);
      if (code === 0) break;
      const pauses = await deps.pauses.drain();
      if (pauses.length === 0 || attempt === MAX_TRIES) {
        deps.error(`\nCI failed at: ${step.name}`);
        return 1;
      }
      deps.log(`\n== ${step.name} failed while the machine was paused (${pauses.map(ms => Math.round(ms / 1000) + ' s').join(', ')}). Running it again.`);
      cmd = step.retry;
    }
  }
  deps.log('\nCI passed');
  return 0;
}

/**
 * Runs CI according to the changed files, pushed tree, public repository run state and environment variables.
 * Returns the process exit code (0 passed, 1 failed or stopped, 2 dry run).
 */
export async function runCi(deps: CiDeps): Promise<number> {
  try {
    const dry = deps.env.CI_DRY === '1';
    for (const old of ['CI_BROWSER_REMOTE', 'CI_UNIT_REMOTE']) {
      if (deps.env[old]) {
        deps.log(`\n== ${old} is no longer read: the hook looks up the public run for this tree itself.`);
      }
    }

    const planned = planOf(changedFrom(deps.env.CI_CHANGED));
    const needsRemote = planned.unit || planned.browser !== 'none';

    const finish = async (plan: CiPlan): Promise<number> => {
      if (needsRemote && planned.why) deps.log(`== ${planned.why}`);
      const steps = stepsOf(plan);
      if (dry) {
        logDrySteps(deps.log, steps);
        return 2;
      }
      return runSteps(deps, steps);
    };

    const stop = (pathLine: string): number => {
      deps.log(`\n${pathLine}`);
      if (dry) {
        logDrySteps(deps.log, []);
        return 2;
      }
      return 1;
    };

    const fallback = async (reason: string): Promise<number> => {
      deps.log(`\n== CI path: local fallback (${reason}; ${POSTGRES_NOTE}).`);
      return finish(planned);
    };

    if (!needsRemote) {
      deps.log(`\n== CI path: no unit or browser tests needed (${planned.why})`);
      return finish(planned);
    }

    const dirty = gitText(deps.git, 'status', '--porcelain') !== '';
    const headTree = gitText(deps.git, 'rev-parse', 'HEAD^{tree}');
    const snapshot = testedTree(deps.env.CI_PUSHED, ref => gitText(deps.git, 'rev-parse', `${ref}^{tree}`), dirty);

    if (deps.env.CI_LOCAL === '1') {
      const treeNote = snapshot
        ? `tree ${shortTree(snapshot)}`
        : headTree
          ? `HEAD tree ${shortTree(headTree)}${dirty ? ' (uncommitted changes)' : ''}`
          : 'tree unknown';
      return fallback(`CI_LOCAL=1, ${treeNote}`);
    }

    if (!snapshot) {
      const headLabel = headTree ? shortTree(headTree) : 'unknown';
      const detail = deps.env.CI_PUSHED === 'many'
        ? `multiple commits pushed, HEAD tree ${headLabel}`
        : dirty
          ? `uncommitted changes over HEAD tree ${headLabel}`
          : `HEAD tree ${headLabel}`;
      return fallback(`no single committed tree stands for this run (${detail})`);
    }

    const sameTree = makeGitEquiv(deps.git);
    if (snapshot !== headTree && !sameTree(headTree, snapshot)) {
      return fallback(
        `pushed tree ${shortTree(snapshot)} differs from HEAD tree ${shortTree(headTree || 'unknown')} by more than screenshots, so no public run is trusted`,
      );
    }

    const wfRes = deps.git('show', `${snapshot}:${WORKFLOW}`);
    const expected = wfRes.ok ? jobsOfWorkflow(wfRes.stdout) : null;
    if (!expected) {
      return fallback(`could not read job names from ${WORKFLOW} for tree ${shortTree(snapshot)}`);
    }

    const headers = githubHeaders(deps.env);
    const waitMs = parseWaitMinutes(deps.env.CI_WAIT_MIN) * 60_000;
    const pollMs = deps.pollMs ?? DEFAULT_POLL_MS;
    const appearMs = deps.appearMs ?? DEFAULT_APPEAR_MS;
    const appearPollMs = deps.appearPollMs ?? DEFAULT_APPEAR_POLL_MS;

    let maxKnownId = 0;
    const makeLook = (afterId: number) => async (): Promise<CiDecision> => {
      const runs = runsFrom(await deps.fetchJson(`${PUBLIC_RUNS}?per_page=100`, headers));
      for (const r of runs) if (r.id > maxKnownId) maxKnownId = r.id;
      const scoped = afterId > 0 ? runs.filter(r => r.id > afterId) : runs;
      const run = runOfTree(scoped, snapshot, WORKFLOW, sameTree);
      if (!run) return decide(null, null, expected);
      if (run.status !== 'completed') return decide(run, null, expected);
      const jobs = jobsFrom(await deps.fetchJson(`${PUBLIC_RUNS}/${run.id}/jobs?per_page=100`, headers));
      return decide(run, jobs, expected);
    };

    const trustedPlan = (run: PublicRun, matchedTree: string): CiPlan =>
      trustRemote(planned, { trusted: true, run: run.id }, matchedTree || snapshot);

    const logWait = (info: { readonly run: PublicRun | null; readonly elapsedMs: number; readonly error?: string }): void => {
      const secs = Math.round(info.elapsedMs / 1000);
      if (info.error) {
        deps.log(`== Public runs lookup failed while waiting (${info.error}); retrying (${secs} s elapsed)...`);
        return;
      }
      if (info.run) {
        deps.log(`== Waiting for public run ${info.run.id} (${info.run.status}, ${secs} s elapsed, ${runUrl(info.run.id)})...`);
        return;
      }
      deps.log(`== Waiting for dispatched public run to appear (${secs} s elapsed)...`);
    };

    if (dry) {
      let firstDecision: CiDecision;
      try {
        firstDecision = await makeLook(0)();
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return fallback(`could not read public runs for tree ${shortTree(snapshot)}: ${msg}`);
      }
      if (firstDecision.kind === 'green') {
        const plan = trustedPlan(firstDecision.run, firstDecision.matchedTree);
        deps.log(
          `\n== CI path: green CI reused (run ${firstDecision.run.id}, ${matchDetail(snapshot, firstDecision.matchedTree)}, ${runUrl(firstDecision.run.id)}). ${skippedSummary(planned, plan)}`,
        );
        return finish(plan);
      }
      if (firstDecision.kind === 'wait') {
        const matchedTree = treeOfMessage(firstDecision.run.message) ?? '';
        const plan = trustedPlan(firstDecision.run, matchedTree);
        deps.log(
          `\n== CI path: waited for CI (dry run: would wait for run ${firstDecision.run.id}, ${matchDetail(snapshot, matchedTree)}, ${runUrl(firstDecision.run.id)}). ${skippedSummary(planned, plan)}`,
        );
        return finish(plan);
      }
      if (firstDecision.kind === 'red') {
        return stop(redStopLine(firstDecision.run, snapshot, firstDecision.matchedTree, firstDecision.why));
      }
      // none in dry run
      if (deps.env.CI_PUBLISH === '1') {
        const blocked = publishBlockReason(deps.env, deps.git, dirty, deps.publicCloneExists);
        if (blocked) {
          return fallback(`no public run for tree ${shortTree(snapshot)}, and CI_PUBLISH=1 could not send: ${blocked}`);
        }
        const plan = trustRemote(planned, { trusted: true, run: 0 }, snapshot);
        deps.log(
          `\n== CI path: dispatched CI (dry run: would run sh scripts/ci-public.sh rerun for tree ${shortTree(snapshot)} and wait). ${skippedSummary(planned, plan)}`,
        );
        return finish(plan);
      }
      return fallback(`no public run for tree ${shortTree(snapshot)}; run sh scripts/ci-public.sh rerun and push again, or set CI_PUBLISH=1`);
    }

    const outcome = await awaitVerdict({
      look: makeLook(0),
      sleep: deps.sleep,
      now: deps.now,
      waitMs,
      pollMs,
      onWait: logWait,
    });

    if (outcome.kind === 'error') {
      return fallback(`could not read public runs for tree ${shortTree(snapshot)}: ${outcome.why}`);
    }
    if (outcome.kind === 'green') {
      const plan = trustedPlan(outcome.run, outcome.matchedTree);
      const label = outcome.waited ? 'waited for CI' : 'green CI reused';
      deps.log(
        `\n== CI path: ${label} (run ${outcome.run.id}, ${matchDetail(snapshot, outcome.matchedTree)}, ${runUrl(outcome.run.id)}). ${skippedSummary(planned, plan)}`,
      );
      return finish(plan);
    }
    if (outcome.kind === 'red') {
      return stop(redStopLine(outcome.run, snapshot, outcome.matchedTree, outcome.why));
    }
    if (outcome.kind === 'timeout') {
      const mins = Math.round(outcome.waitedMs / 60_000);
      if (outcome.run) {
        const matchedTree = treeOfMessage(outcome.run.message) ?? '';
        return stop(
          `== CI path: stopped (timed out after ${mins} min waiting for run ${outcome.run.id}, ${matchDetail(snapshot, matchedTree)}, ${runUrl(outcome.run.id)}). Push again once it finishes to reuse the run.`,
        );
      }
      return stop(`== CI path: stopped (timed out after ${mins} min waiting for public CI for tree ${shortTree(snapshot)}). Push again later or set CI_LOCAL=1.`);
    }

    // outcome.kind === 'none'
    if (deps.env.CI_PUBLISH === '1') {
      const blocked = publishBlockReason(deps.env, deps.git, dirty, deps.publicCloneExists);
      if (blocked) {
        return fallback(`no public run for tree ${shortTree(snapshot)}, and CI_PUBLISH=1 could not send: ${blocked}`);
      }
      const beforeDispatchId = maxKnownId;
      deps.log(`\n== Dispatching public CI for tree ${shortTree(snapshot)}: sh scripts/ci-public.sh rerun`);
      const pubCode = await deps.spawn(['sh', 'scripts/ci-public.sh', 'rerun']);
      if (pubCode !== 0) {
        return stop(`== CI path: stopped (scripts/ci-public.sh rerun exited ${pubCode} for tree ${shortTree(snapshot)}). Fix the clone or set CI_LOCAL=1 to run locally.`);
      }
      const after = await awaitVerdict({
        look: makeLook(beforeDispatchId),
        sleep: deps.sleep,
        now: deps.now,
        waitMs,
        pollMs,
        appearMs,
        appearPollMs,
        onWait: logWait,
      });
      if (after.kind === 'green') {
        const plan = trustedPlan(after.run, after.matchedTree);
        deps.log(
          `\n== CI path: dispatched CI (run ${after.run.id}, ${matchDetail(snapshot, after.matchedTree)}, ${runUrl(after.run.id)}). ${skippedSummary(planned, plan)}`,
        );
        return finish(plan);
      }
      if (after.kind === 'red') {
        return stop(redStopLine(after.run, snapshot, after.matchedTree, after.why));
      }
      if (after.kind === 'timeout') {
        const mins = Math.round(after.waitedMs / 60_000);
        if (after.run) {
          const matchedTree = treeOfMessage(after.run.message) ?? '';
          return stop(
            `== CI path: stopped (timed out after ${mins} min waiting for dispatched run ${after.run.id}, ${matchDetail(snapshot, matchedTree)}, ${runUrl(after.run.id)}). Push again once it finishes to reuse the run.`,
          );
        }
        return stop(`== CI path: stopped (timed out after ${mins} min waiting for dispatched run for tree ${shortTree(snapshot)}). Push again later or set CI_LOCAL=1.`);
      }
      return stop(`== CI path: stopped (no public run appeared for tree ${shortTree(snapshot)} after scripts/ci-public.sh rerun). Push again to check or set CI_LOCAL=1 to run locally.`);
    }

    return fallback(`no public run for tree ${shortTree(snapshot)}; run sh scripts/ci-public.sh rerun and push again, or set CI_PUBLISH=1`);
  } finally {
    deps.pauses.stop();
  }
}
