// ci-plan.ts: which of the CI's passes a push needs, from the files it changes. Pure; scripts/ci.ts runs the plan and
// .githooks/pre-push gives it the files. A pass is skipped only where no changed file can change its result; anything
// this file does not know runs everything.

import { touchedGoldenPaths, type GoldenPathId } from './golden-paths.ts';

/** What a push runs: the typecheck always; the unit tests or not; the browser tests all, some files, or none; the lag test or not; and which golden paths it touches. */
export type CiPlan = {
  readonly unit: boolean;
  readonly browser: 'all' | 'none' | readonly string[];
  readonly lag: boolean;
  /** One sentence for the push's log: what is skipped and why, plus any touched golden paths. Empty when everything runs and no golden path is touched. */
  readonly why: string;
  /** Golden paths whose owner files this push changes (empty when none or unknown). */
  readonly golden: readonly GoldenPathId[];
};

export const FULL: CiPlan = { unit: true, browser: 'all', lag: true, why: '', golden: [] };

/**
 * The lead's notes: nothing is built from them, and no test opens one (the lint "no test opens a file under
 * docs/agent-handoff/" holds that), so a push of notes alone cannot change a unit test's result.
 * `questionable-decisions.md` is the one exception: `tests/qd-rows.test.ts` checks its date-slug IDs and legacy aliases, so edits to it run
 * unit tests via `isUnitOnly`. A `.ts` file under `docs/agent-handoff/` is still typechecked (`tsconfig.json`).
 */
const isNotes = (f: string): boolean => f.startsWith('docs/agent-handoff/') && f !== 'docs/agent-handoff/questionable-decisions.md';
/** A screenshot PNG under tests/e2e/shots/: no test reads it (enforced in tests/lint.test.ts). */
export const isShot = (f: string): boolean => f.startsWith('tests/e2e/shots/') && f.endsWith('.png');
/** True when `files` is non-empty and every path is a screenshot PNG under tests/e2e/shots/. */
export const shotsOnly = (files: readonly string[]): boolean => files.length > 0 && files.every(isShot);
/**
 * Files only the typecheck and the unit tests read: a unit test and its models, the charts and dependency-map scripts,
 * the guide, and the CI's own scripts. No browser test imports any of them (the
 * browser tests import `src/` and `tests/e2e/helpers.ts`, and read `tests/fixtures/`, which is not in this list).
 */
const isUnitOnly = (f: string): boolean =>
  /^tests\/[^/]+\.test\.ts$/.test(f) || f.startsWith('tests/models/') || f.startsWith('scripts/charts/')
  || ['tests/unit-timings.json', 'tests/skips.tsv', 'scripts/statecharts.ts', 'scripts/deps.ts', 'scripts/ci.ts', 'scripts/ci-plan.ts', 'scripts/ci-run.ts', 'scripts/golden-paths.ts', 'scripts/golden.ts', 'scripts/qd.ts', 'docs/agent-handoff/questionable-decisions.md', 'AGENTS.md', 'README.md'].includes(f)
  || f.startsWith('.githooks/')
  // the guide's area files: read by coding agents and by the lint that checks AGENTS.md names them, never served or read by a browser test
  || f.startsWith('docs/guide/')
  // an audit's findings: read by people and coding agents, never served or read by a test
  || f.startsWith('docs/audit/')
  // the CI mirror's workflow and the script that sends it a snapshot: neither is served nor read by a test
  || f.startsWith('.github/') || f === 'scripts/ci-public.sh'
  // what makes the public copy, and the private words it takes out: neither is served nor read by a test
  || f === 'scripts/publish-clean.ts' || f.startsWith('.private/')
  // Claude Code's own settings, skills and agents: the typecheck and the tests leave `.claude/` out (tsconfig.json, bunfig.toml)
  || f.startsWith('.claude/');
/** One browser test file (not the helpers every file imports). */
const isBrowserTest = (f: string): boolean => /^tests\/e2e\/[^/]+\.e2e\.ts$/.test(f);
const LAG_TEST = 'tests/e2e/feel.e2e.ts';

/** Golden path IDs touched by the changed files (matched against each path's owners in scripts/golden-paths.ts). */
export const goldenOf = (files: readonly string[] | null): readonly GoldenPathId[] => touchedGoldenPaths(files);

const withGolden = (base: Omit<CiPlan, 'golden'>, golden: readonly GoldenPathId[]): CiPlan => {
  if (golden.length === 0) return { ...base, golden };
  const note = `Touches golden paths: ${golden.join(', ')}.`;
  return { ...base, golden, why: base.why ? `${base.why} ${note}` : note };
};

/**
 * The plan for a push that changes `files` (paths from the repo's root), or everything when the files are not known
 * (`null`: a new branch, a range git could not read). The app's code, its static files, the server, the build, the
 * browser tests' helpers and fixtures, the Playwright config and the package all run everything: each can change what
 * any browser test sees.
 */
export function planOf(files: readonly string[] | null): CiPlan {
  if (files === null) return FULL;
  const named = files.filter(f => f !== '');
  const golden = goldenOf(named);
  const rest = named.filter(f => !isNotes(f) && !isShot(f));
  // A push that changes no file at all is not a push of notes: it keeps its unit tests.
  if (named.length > 0 && rest.length === 0) {
    const why = named.every(isNotes)
      ? 'Only docs/agent-handoff/ changed: no test reads it, so the typecheck runs alone.'
      : shotsOnly(named)
        ? 'Only screenshots under tests/e2e/shots/ changed: no test reads them, so the typecheck runs alone.'
        : 'Only docs/agent-handoff/ and screenshots under tests/e2e/shots/ changed: no test reads them, so the typecheck runs alone.';
    return withGolden({ unit: false, browser: 'none', lag: false, why }, golden);
  }
  if (rest.every(isUnitOnly)) {
    return withGolden({ unit: true, browser: 'none', lag: false, why: 'Only unit tests, charts, guides or the CI\'s own scripts changed: no browser test reads them.' }, golden);
  }
  if (rest.every(f => isUnitOnly(f) || isBrowserTest(f))) {
    const changed = rest.filter(isBrowserTest);
    return withGolden({ unit: true, browser: changed.filter(f => f !== LAG_TEST), lag: changed.includes(LAG_TEST), why: 'Only these browser test files changed, and the app did not: the others would test what the last push tested.' }, golden);
  }
  return golden.length === 0 ? FULL : withGolden({ unit: true, browser: 'all', lag: true, why: '' }, golden);
}

/** The changed files as the hook hands them over (one path a line in `CI_CHANGED`), or null when it handed none. */
export const changedFrom = (text: string | undefined): readonly string[] | null => (text === undefined ? null : text.split('\n').map(l => l.trim()).filter(Boolean));

/**
 * The verdict on the public repository's run for a tree (.github/workflows/ci.yml runs there, on the clean copy
 * scripts/ci-public.sh sends). Trusted only when the run has finished, ended `success`, and every job the workflow
 * defines is in it and succeeded. Otherwise the sentence says why in plain words, and the passes run here.
 */
export type RemoteVerdict = { readonly trusted: true; readonly run: number } | { readonly trusted: false; readonly why: string };

/** A run of the public repository's Actions, the fields the verdict reads (`runsFrom` parses GitHub's answer). */
export type PublicRun = { readonly id: number; readonly message: string; readonly workflow: string; readonly status: string; readonly conclusion: string | null };
/** One job of a run (`jobsFrom` parses GitHub's answer). */
export type PublicJob = { readonly name: string; readonly status: string; readonly conclusion: string | null };

const record = (v: unknown, what: string): Record<string, unknown> => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error(`${what} is not an object`);
  return v as Record<string, unknown>;
};
const list = (v: unknown, what: string): unknown[] => {
  if (!Array.isArray(v)) throw new Error(`${what} is not a list`);
  return v;
};
const text = (v: unknown, what: string): string => {
  if (typeof v !== 'string') throw new Error(`${what} is not a string`);
  return v;
};
const conclusionOf = (v: unknown, what: string): string | null => (v === null ? null : text(v, what));

/** GitHub's answer to `GET /repos/<owner>/<name>/actions/runs` as runs. Throws, naming the field, on any other shape. */
export function runsFrom(json: unknown): PublicRun[] {
  return list(record(json, 'the runs answer').workflow_runs, 'workflow_runs').map((r, i) => {
    const run = record(r, `run ${i}`);
    if (typeof run.id !== 'number') throw new Error(`run ${i}'s id is not a number`);
    return {
      id: run.id,
      message: text(record(run.head_commit, `run ${run.id}'s head_commit`).message, `run ${run.id}'s message`),
      workflow: text(run.path, `run ${run.id}'s path`),
      status: text(run.status, `run ${run.id}'s status`),
      conclusion: conclusionOf(run.conclusion, `run ${run.id}'s conclusion`),
    };
  });
}

/** GitHub's answer to `GET .../actions/runs/<id>/jobs` (the latest attempt's jobs) as jobs. Throws on any other shape. */
export function jobsFrom(json: unknown): PublicJob[] {
  return list(record(json, 'the jobs answer').jobs, 'jobs').map((j, i) => {
    const job = record(j, `job ${i}`);
    const name = text(job.name, `job ${i}'s name`);
    return { name, status: text(job.status, `job ${name}'s status`), conclusion: conclusionOf(job.conclusion, `job ${name}'s conclusion`) };
  });
}

/**
 * The names GitHub gives the jobs of a workflow file: each job's key, and for a job with a one-key matrix written as
 * a list on one line (`shard: [1, 2, 3]`) one job a value, `browser (1)`. Null for any form this does not read (a job's
 * own `name:`, a matrix of several keys or written over several lines): the hook then trusts no run, rather than guess.
 */
export function jobsOfWorkflow(yaml: string): string[] | null {
  const lines = yaml.split('\n').filter(l => l.trim() !== '' && !l.trim().startsWith('#'));
  const at = lines.indexOf('jobs:');
  if (at < 0) return null;
  const body: string[] = [];
  for (const l of lines.slice(at + 1)) {
    if (!l.startsWith(' ')) break;
    body.push(l);
  }
  const names: string[] = [];
  for (let i = 0; i < body.length; i++) {
    const key = /^ {2}([\w-]+):\s*$/.exec(body[i]!);
    if (!key) continue;
    let end = i + 1;
    while (end < body.length && body[end]!.startsWith('   ')) end++;
    const job = body.slice(i + 1, end);
    if (job.some(l => /^ {4}name:/.test(l))) return null;
    const m = job.findIndex(l => /^ {6}matrix:\s*$/.test(l));
    if (m < 0) { names.push(key[1]!); continue; }
    const dims: string[] = [];
    for (let k = m + 1; k < job.length && job[k]!.startsWith('        '); k++) dims.push(job[k]!);
    const one = dims.length === 1 ? /^ {8}[\w-]+:\s*\[([^\]]*)\]\s*$/.exec(dims[0]!) : null;
    if (!one) return null;
    for (const v of one[1]!.split(',')) names.push(`${key[1]} (${v.trim()})`);
  }
  return names.length > 0 ? names : null;
}

export const PUBLIC_RUN_BASE = 'https://github.com/the-owner/System-gaming-public/actions/runs';

/** The public Actions run URL built from its id (no html_url field required from the API). */
export const runUrl = (id: number): string => `${PUBLIC_RUN_BASE}/${id}`;

const TREE_LINE = /^Copy of ([0-9a-f]{40})$/;

/** The 40-hex-char tree id named by a public copy commit message (`Copy of <tree>`), or null. */
export function treeOfMessage(message: string): string | null {
  const first = message.split('\n')[0]?.trim() ?? '';
  const m = TREE_LINE.exec(first);
  return m ? m[1]! : null;
}

/** Predicate that says whether a public run's tree stands for the pushed tree. */
export type TreeEquiv = (runTree: string, pushedTree: string) => boolean;

/**
 * The newest non-cancelled run of `workflow` whose commit is the copy of `tree` or an equivalent tree
 * (`sameTree`, default exact match), or null when none exists (or all matching runs were cancelled).
 */
export function runOfTree(
  runs: readonly PublicRun[],
  tree: string,
  workflow: string,
  sameTree: TreeEquiv = (a, b) => a === b,
): PublicRun | null {
  const sorted = [...runs].sort((a, b) => b.id - a.id);
  for (const r of sorted) {
    if (r.workflow !== workflow) continue;
    if (r.conclusion === 'cancelled') continue;
    const runTree = treeOfMessage(r.message);
    if (!runTree) continue;
    if (runTree === tree || sameTree(runTree, tree)) return r;
  }
  return null;
}

/** What to do based on the newest non-cancelled run for the tree. */
export type CiDecision =
  | { readonly kind: 'none' }
  | { readonly kind: 'wait'; readonly run: PublicRun }
  | { readonly kind: 'green'; readonly run: PublicRun; readonly matchedTree: string }
  | { readonly kind: 'red'; readonly run: PublicRun; readonly matchedTree: string; readonly why: string };

/**
 * Decides what to do from the newest non-cancelled run for the tree.
 * Any status other than `completed` waits (no status list). Cancelled counts as none.
 * Jobs are only read once the run is completed.
 */
export function decide(
  run: PublicRun | null,
  jobs: readonly PublicJob[] | null,
  expected: readonly string[],
): CiDecision {
  if (!run || run.conclusion === 'cancelled') return { kind: 'none' };
  if (run.status !== 'completed') return { kind: 'wait', run };
  const matchedTree = treeOfMessage(run.message) ?? '';
  if (jobs === null) {
    const why = run.conclusion !== 'success'
      ? `Public run ${run.id} ended ${run.conclusion ?? 'with no conclusion'}.`
      : `Public run ${run.id}'s jobs were not read.`;
    return { kind: 'red', run, matchedTree, why };
  }
  const verdict = judgeRun(run, jobs, expected);
  if (verdict.trusted) return { kind: 'green', run, matchedTree };
  return { kind: 'red', run, matchedTree, why: verdict.why };
}

/** Final outcome of polling the public repository for a tree's run. */
export type AwaitOutcome =
  | { readonly kind: 'green'; readonly run: PublicRun; readonly matchedTree: string; readonly waited: boolean }
  | { readonly kind: 'red'; readonly run: PublicRun; readonly matchedTree: string; readonly why: string; readonly waited: boolean }
  | { readonly kind: 'none'; readonly waited: boolean }
  | { readonly kind: 'timeout'; readonly run: PublicRun | null; readonly waitedMs: number }
  | { readonly kind: 'error'; readonly why: string };

/** Progress details passed to `onWait` on each wait poll or transient read error. */
export type WaitNotice = {
  readonly run: PublicRun | null;
  readonly elapsedMs: number;
  readonly error?: string;
};

/** Options for `awaitVerdict` with injected lookup, sleep and clock. */
export type AwaitOptions = {
  readonly look: () => Promise<CiDecision>;
  readonly sleep: (ms: number) => Promise<void>;
  readonly now: () => number;
  readonly waitMs: number;
  readonly pollMs: number;
  readonly appearMs?: number;
  readonly appearPollMs?: number;
  readonly onWait?: (info: WaitNotice) => void;
};

/**
 * Polls `look` until the public run settles (`green`, `red`, or `none`) or the wait budget runs out.
 * On the very first lookup (outside a post-dispatch appear window), an error returns `error` right away for local fallback.
 * Once waiting has started, an unreadable answer is treated as neither pass nor fail and polling continues until the deadline.
 * When `appearMs > 0` (after dispatching via ci-public.sh), `none` waits up to `appearMs` for the new run to appear before returning `none`.
 */
export async function awaitVerdict(opts: AwaitOptions): Promise<AwaitOutcome> {
  const start = opts.now();
  const appearMs = opts.appearMs ?? 0;
  const appearPollMs = opts.appearPollMs ?? Math.min(opts.pollMs, 10_000);
  let waited = false;
  let lastRun: PublicRun | null = null;
  let first = true;

  for (;;) {
    let decision: CiDecision | null = null;
    let errMsg: string | null = null;
    try {
      decision = await opts.look();
    } catch (e) {
      errMsg = e instanceof Error ? e.message : String(e);
    }

    if (errMsg !== null) {
      if (first && appearMs <= 0) return { kind: 'error', why: errMsg };
      first = false;
      const elapsed = opts.now() - start;
      opts.onWait?.({ run: lastRun, elapsedMs: elapsed, error: errMsg });
      const limit = lastRun === null && appearMs > 0 ? Math.min(appearMs, opts.waitMs) : opts.waitMs;
      if (elapsed >= limit) return { kind: 'timeout', run: lastRun, waitedMs: elapsed };
      const step = lastRun === null && appearMs > 0 ? appearPollMs : opts.pollMs;
      waited = true;
      await opts.sleep(Math.min(step, limit - elapsed));
      continue;
    }

    first = false;
    const d = decision!;
    if (d.kind === 'green') return { kind: 'green', run: d.run, matchedTree: d.matchedTree, waited };
    if (d.kind === 'red') return { kind: 'red', run: d.run, matchedTree: d.matchedTree, why: d.why, waited };

    if (d.kind === 'none') {
      const elapsed = opts.now() - start;
      const appearLimit = Math.min(appearMs, opts.waitMs);
      if (lastRun === null && appearMs > 0 && elapsed < appearLimit) {
        opts.onWait?.({ run: null, elapsedMs: elapsed });
        waited = true;
        await opts.sleep(Math.min(appearPollMs, appearLimit - elapsed));
        continue;
      }
      return { kind: 'none', waited };
    }

    lastRun = d.run;
    const elapsed = opts.now() - start;
    opts.onWait?.({ run: d.run, elapsedMs: elapsed });
    if (elapsed >= opts.waitMs) return { kind: 'timeout', run: lastRun, waitedMs: elapsed };
    waited = true;
    await opts.sleep(Math.min(opts.pollMs, opts.waitMs - elapsed));
  }
}

/** Whether `run` stands for this push: finished, ended `success`, and each job of `expected` in it, with every job succeeded. */
export function judgeRun(run: PublicRun, jobs: readonly PublicJob[], expected: readonly string[]): RemoteVerdict {
  const named = `Public run ${run.id}`;
  if (run.status !== 'completed') return { trusted: false, why: `${named} has not finished (${run.status}).` };
  const failed = jobs.filter(j => j.status !== 'completed' || j.conclusion !== 'success');
  if (failed.length > 0) return { trusted: false, why: `${named} did not pass: ${failed.map(j => `${j.name} ${j.conclusion ?? j.status}`).join(', ')}.` };
  const missing = expected.filter(e => !jobs.some(j => j.name === e));
  if (missing.length > 0) return { trusted: false, why: `${named} lacks jobs the workflow defines: ${missing.join(', ')}.` };
  if (run.conclusion !== 'success') return { trusted: false, why: `${named} ended ${run.conclusion ?? 'with no conclusion'}.` };
  return { trusted: true, run: run.id };
}

/**
 * The plan after the verdict on the public run for this tree. A trusted run takes the unit and browser passes the plan
 * would run as run, and the sentence names the run and the tree; an untrusted one adds its reason and runs them here.
 * Only a pass the plan would run is taken or explained. The typecheck and the lag test (whose bounds are this box's)
 * always run here.
 */
export function trustRemote(plan: CiPlan, verdict: RemoteVerdict, tree: string): CiPlan {
  const takes = plan.unit || plan.browser !== 'none';
  if (!takes) return plan;
  const said = [plan.unit && 'The unit tests', plan.browser !== 'none' && 'the browser tests'].filter(Boolean).join(' and ').replace(/^t/, 'T');
  const why = verdict.trusted
    ? `${said} passed on the public repository for this commit's tree (${tree.slice(0, 12)}), run ${verdict.run}.`
    : `${verdict.why} ${said} run here.`;
  const after = verdict.trusted ? { unit: false, browser: 'none' as const } : {};
  return { ...plan, ...after, why: plan.why ? `${plan.why} ${why}` : why };
}

/**
 * The tree whose green run may be trusted: the tree of the commit a push carries (the hook names it in CI_PUSHED),
 * not of the checkout the hook runs in, so a push by id is right from any checkout. Run by hand there is no push and
 * the checkout's HEAD is the commit, but only when the checkout holds nothing uncommitted (`dirty`): a public run of
 * HEAD's tree did not test those changes. A push of several different commits (the hook says 'many') trusts no tree.
 * `treeOf` maps a commit id or ref to its tree id.
 */
export function testedTree(pushed: string | undefined, treeOf: (ref: string) => string, dirty: boolean): string {
  if (pushed === 'many') return '';
  if (!pushed && dirty) return '';
  return treeOf(pushed || 'HEAD');
}
