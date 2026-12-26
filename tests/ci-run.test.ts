// Tests for scripts/ci-run.ts: real-git screenshot equivalence and full runCi orchestration with injected effects.
import { describe, expect, test } from 'bun:test';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  diffTreePaths,
  githubHeaders,
  makeGitEquiv,
  PUBLIC_RUNS,
  runCi,
  SUITE_LOCK_WRAPPER,
  UNIT,
  WORKFLOW,
  type CiDeps,
  type GitResult,
  type GitRunner,
  type PauseTracker,
} from '../scripts/ci-run.ts';

const isUnitCmd = (cmd: readonly string[]): boolean => cmd.includes('bun') && cmd.includes('test');
const LOCK_PREFIX = SUITE_LOCK_WRAPPER.join(' ');
const LOCKED_UNIT = `${LOCK_PREFIX} ${UNIT.join(' ')}`;
const LOCKED_BROWSER = `${LOCK_PREFIX} bunx playwright test`;

const WORKFLOW_YAML = readFileSync(WORKFLOW, 'utf8');

// Real Nov 20, 2026 runs and jobs fixtures (same as tests/ci-plan.test.ts).
const TREE_RED = 'dc581e1abcc39180cd70992da688f2972959a4b3';
const TREE_GREEN = '27582aee3285200c761215137cb570fbf49ae704';
const TREE_SHOTS = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const TREE_OTHER = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const COMMIT_HEAD = '1111111111111111111111111111111111111111';
const COMMIT_OTHER = '2222222222222222222222222222222222222222';

const mkJob = (name: string, conclusion: string) => ({ name, status: 'completed', conclusion });
const REAL_RUNS = {
  total_count: 2,
  workflow_runs: [
    { id: 44760395495, path: WORKFLOW, status: 'completed', conclusion: 'failure', head_commit: { message: `Copy of ${TREE_RED}` } },
    { id: 44757307967, path: WORKFLOW, status: 'completed', conclusion: 'success', head_commit: { message: `Copy of ${TREE_GREEN}` } },
  ],
};
const RED_JOBS = {
  total_count: 15,
  jobs: [
    mkJob('unit-postgres', 'success'),
    mkJob('unit (1)', 'success'),
    mkJob('unit (2)', 'success'),
    mkJob('browser (2)', 'success'),
    mkJob('browser (1)', 'success'),
    mkJob('browser (3)', 'success'),
    mkJob('browser (5)', 'success'),
    mkJob('browser (4)', 'success'),
    mkJob('browser (6)', 'failure'),
    mkJob('browser (7)', 'success'),
    mkJob('browser (8)', 'success'),
    mkJob('browser (9)', 'success'),
    mkJob('browser (10)', 'success'),
    mkJob('browser (11)', 'success'),
    mkJob('browser (12)', 'success'),
  ],
};
const GREEN_JOBS = {
  total_count: 15,
  jobs: [
    mkJob('unit (1)', 'success'),
    mkJob('unit (2)', 'success'),
    mkJob('browser (1)', 'success'),
    mkJob('unit-postgres', 'success'),
    mkJob('browser (5)', 'success'),
    mkJob('browser (6)', 'success'),
    mkJob('browser (3)', 'success'),
    mkJob('browser (4)', 'success'),
    mkJob('browser (2)', 'success'),
    mkJob('browser (7)', 'success'),
    mkJob('browser (8)', 'success'),
    mkJob('browser (9)', 'success'),
    mkJob('browser (10)', 'success'),
    mkJob('browser (11)', 'success'),
    mkJob('browser (12)', 'success'),
  ],
};
const POSTGRES_RED_JOBS = {
  total_count: 15,
  jobs: [
    mkJob('unit-postgres', 'failure'),
    mkJob('unit (1)', 'success'),
    mkJob('unit (2)', 'success'),
    mkJob('browser (1)', 'success'),
    mkJob('browser (2)', 'success'),
    mkJob('browser (3)', 'success'),
    mkJob('browser (4)', 'success'),
    mkJob('browser (5)', 'success'),
    mkJob('browser (6)', 'success'),
    mkJob('browser (7)', 'success'),
    mkJob('browser (8)', 'success'),
    mkJob('browser (9)', 'success'),
    mkJob('browser (10)', 'success'),
    mkJob('browser (11)', 'success'),
    mkJob('browser (12)', 'success'),
  ],
};

function makeHarness(opts: {
  env?: Record<string, string | undefined>;
  headTree?: string;
  pushedTree?: string;
  headCommit?: string;
  pushedCommit?: string;
  dirty?: boolean;
  diffs?: Record<string, GitResult>;
  objectTypes?: Record<string, string>;
  fetchJson?: (url: string, headers: Record<string, string>) => Promise<unknown>;
  spawnCode?: (cmd: string[], env?: Record<string, string>) => number;
  publicCloneExists?: boolean;
  pauses?: PauseTracker;
  pollMs?: number;
  appearMs?: number;
  appearPollMs?: number;
} = {}) {
  const headTree = opts.headTree ?? TREE_GREEN;
  const pushedTree = opts.pushedTree ?? headTree;
  const headCommit = opts.headCommit ?? COMMIT_HEAD;
  const pushedCommit = opts.pushedCommit ?? headCommit;
  const logs: string[] = [];
  const errors: string[] = [];
  const spawns: { cmd: string[]; env: Record<string, string> | undefined }[] = [];
  const fetches: { url: string; headers: Record<string, string> }[] = [];
  const sleeps: number[] = [];
  let clock = 0;

  const git: GitRunner = (...args: string[]): GitResult => {
    const joined = args.join(' ');
    if (joined === 'status --porcelain') return { ok: true, stdout: opts.dirty ? ' M src/app.js\n' : '' };
    if (joined === 'rev-parse --show-toplevel') return { ok: true, stdout: '/tmp/fake-repo\n' };
    if (joined === 'rev-parse HEAD') return { ok: true, stdout: `${headCommit}\n` };
    if (joined === 'rev-parse HEAD^{tree}') return { ok: true, stdout: `${headTree}\n` };
    if (args[0] === 'rev-parse' && args[1]?.endsWith('^{tree}')) return { ok: true, stdout: `${pushedTree}\n` };
    if (args[0] === 'rev-parse' && args[1] === opts.env?.CI_PUSHED) return { ok: true, stdout: `${pushedCommit}\n` };
    if (args[0] === 'show' && args[1]?.endsWith(`:${WORKFLOW}`)) return { ok: true, stdout: WORKFLOW_YAML };
    if (args[0] === 'cat-file' && args[1] === '-t') {
      const obj = args[2] ?? '';
      const kind = opts.objectTypes?.[obj] ?? (obj === headTree || obj === pushedTree || obj === TREE_GREEN || obj === TREE_RED || obj === TREE_SHOTS ? 'tree' : '');
      return kind ? { ok: true, stdout: `${kind}\n` } : { ok: false, stdout: '' };
    }
    if (args[0] === 'diff-tree') {
      const a = args[args.length - 2] ?? '';
      const b = args[args.length - 1] ?? '';
      const hit = opts.diffs?.[`${a}..${b}`] ?? opts.diffs?.[`${b}..${a}`];
      if (hit) return hit;
      return { ok: true, stdout: 'src/app.js\0' };
    }
    return { ok: false, stdout: '' };
  };

  let pauseStopped = false;
  const pauses: PauseTracker = opts.pauses ?? {
    reset() {},
    async drain() { return []; },
    stop() { pauseStopped = true; },
  };

  const deps: CiDeps = {
    fetchJson: async (url, headers) => {
      fetches.push({ url, headers });
      if (opts.fetchJson) return opts.fetchJson(url, headers);
      if (url.includes('/jobs')) return GREEN_JOBS;
      return REAL_RUNS;
    },
    git,
    spawn: async (cmd, env) => {
      spawns.push({ cmd, env });
      return opts.spawnCode ? opts.spawnCode(cmd, env) : 0;
    },
    sleep: async ms => {
      sleeps.push(ms);
      clock += ms;
    },
    now: () => clock,
    env: opts.env ?? {},
    log: line => logs.push(line),
    error: line => errors.push(line),
    pauses,
    publicCloneExists: () => opts.publicCloneExists ?? true,
    pollMs: opts.pollMs ?? 60_000,
    appearMs: opts.appearMs ?? 120_000,
    appearPollMs: opts.appearPollMs ?? 10_000,
  };

  return { deps, logs, errors, spawns, fetches, sleeps, wasPauseStopped: () => pauseStopped };
}

function cleanGitEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env };
  for (const k of Object.keys(env)) {
    if (k.startsWith('GIT_')) delete env[k];
  }
  return env;
}

describe('real-git screenshot equivalence (makeGitEquiv & diffTreePaths)', () => {
  test('matches trees differing only by shot PNGs, rejects non-shot changes, non-pngs, HEAD, commits, missing trees, and empty/failed diffs', () => {
    const dir = `/tmp/sg-ci-equiv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    mkdirSync(dir, { recursive: true });
    const runGit = (...args: string[]): GitResult => {
      const res = Bun.spawnSync(['git', '-C', dir, ...args], { env: cleanGitEnv() });
      return { ok: res.exitCode === 0, stdout: res.stdout.toString() };
    };
    const mustGit = (...args: string[]): string => {
      const r = runGit(...args);
      expect(r.ok, `git ${args.join(' ')}`).toBe(true);
      return r.stdout.trim();
    };
    const commitAll = (msg: string) => {
      mustGit('add', '-A');
      mustGit('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-q', '-m', msg);
      return {
        commit: mustGit('rev-parse', 'HEAD'),
        tree: mustGit('rev-parse', 'HEAD^{tree}'),
      };
    };

    try {
      mustGit('init', '-q');
      mkdirSync(join(dir, 'src'), { recursive: true });
      writeFileSync(join(dir, 'src', 'app.js'), 'export const v = 1;\n');
      const base = commitAll('base');

      mkdirSync(join(dir, 'tests', 'e2e', 'shots', 'ledger'), { recursive: true });
      writeFileSync(join(dir, 'tests', 'e2e', 'shots', 'ledger', 'cannery.png'), 'png-bytes');
      writeFileSync(join(dir, 'tests', 'e2e', 'shots', 'ledger', 'hall.png'), 'png-bytes-2');
      const withShots = commitAll('add shots');

      writeFileSync(join(dir, 'src', 'app.js'), 'export const v = 2;\n');
      const withCode = commitAll('change code');

      writeFileSync(join(dir, 'src', 'app.js'), 'export const v = 1;\n');
      writeFileSync(join(dir, 'tests', 'e2e', 'shots', 'notes.txt'), 'not a png\n');
      const withNonPng = commitAll('add non-png under shots');

      const equiv = makeGitEquiv(runGit);

      // Exact same tree and trees differing only by shot PNGs match.
      expect(equiv(base.tree, base.tree)).toBe(true);
      expect(equiv(base.tree, withShots.tree)).toBe(true);
      expect(equiv(withShots.tree, base.tree)).toBe(true);

      // Non-shot change and non-png under tests/e2e/shots/ do not match.
      expect(equiv(base.tree, withCode.tree)).toBe(false);
      expect(equiv(withShots.tree, withCode.tree)).toBe(false);
      expect(equiv(base.tree, withNonPng.tree)).toBe(false);
      expect(equiv(withShots.tree, withNonPng.tree)).toBe(false);

      // A3: HEAD, commit id, and missing tree id are all rejected.
      expect(equiv('HEAD', base.tree)).toBe(false);
      expect(equiv(base.commit, base.tree)).toBe(false);
      expect(equiv(base.commit, base.commit)).toBe(false);
      expect(equiv('deadbeefdeadbeefdeadbeefdeadbeefdeadbeef', base.tree)).toBe(false);

      // A3: Failed git call returns null from diffTreePaths (never empty list) and false from makeGitEquiv.
      expect(diffTreePaths(runGit, 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef', base.tree)).toBeNull();

      // A3: Empty diff when T !== P returns false (stubbed git returning valid trees but empty diff output).
      const emptyDiffGit: GitRunner = (...args) => {
        if (args[0] === 'cat-file') return { ok: true, stdout: 'tree\n' };
        if (args[0] === 'diff-tree') return { ok: true, stdout: '' };
        return { ok: false, stdout: '' };
      };
      expect(makeGitEquiv(emptyDiffGit)(TREE_GREEN, TREE_SHOTS)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('runCi orchestration', () => {
  test('green public run reuses CI: skips bun test and full playwright, runs 3 tsc and lag', async () => {
    const h = makeHarness({ headTree: TREE_GREEN });
    const code = await runCi(h.deps);
    expect(code).toBe(0);
    expect(h.wasPauseStopped()).toBe(true);
    const out = h.logs.join('\n');
    expect(out).toContain('== CI path: green CI reused (run 44757307967, tree 27582aee3285, https://github.com/the-owner/System-gaming-public/actions/runs/44757307967).');
    const cmds = h.spawns.map(s => s.cmd.join(' '));
    expect(cmds).toEqual([
      'bunx tsc --noEmit',
      'bunx tsc -p tsconfig.views.json --noEmit',
      'bunx tsc -p tsconfig.views.strict.json --noEmit',
      'bunx playwright test tests/e2e/feel.e2e.ts --workers=1',
    ]);
  });

  test('shots-equivalent green run reuses CI and names both trees and screenshot diff', async () => {
    const h = makeHarness({
      headTree: TREE_SHOTS,
      diffs: { [`${TREE_GREEN}..${TREE_SHOTS}`]: { ok: true, stdout: 'tests/e2e/shots/ledger/cannery.png\0' } },
    });
    const code = await runCi(h.deps);
    expect(code).toBe(0);
    const out = h.logs.join('\n');
    expect(out).toContain('== CI path: green CI reused (run 44757307967, tree aaaaaaaaaaaa matched 27582aee3285 (differs only by screenshots), https://github.com/the-owner/System-gaming-public/actions/runs/44757307967).');
    expect(h.spawns.some(s => isUnitCmd(s.cmd))).toBe(false);
  });

  test('shots-only push prints no unit or browser tests needed, skips GitHub, runs 3 tsc only', async () => {
    const h = makeHarness({ env: { CI_CHANGED: 'tests/e2e/shots/ledger/cannery.png\n' } });
    const code = await runCi(h.deps);
    expect(code).toBe(0);
    expect(h.fetches).toEqual([]);
    expect(h.logs.join('\n')).toContain('== CI path: no unit or browser tests needed');
    expect(UNIT).toEqual(['bun', 'test', '--parallel=8', '--timeout=60000', '--timings=tests/unit-timings.json']);
    expect(h.spawns.map(s => s.cmd.join(' '))).toEqual([
      'bunx tsc --noEmit',
      'bunx tsc -p tsconfig.views.json --noEmit',
      'bunx tsc -p tsconfig.views.strict.json --noEmit',
    ]);
  });

  test('no matching run defaults to local fallback with instructions and Postgres note', async () => {
    const h = makeHarness({ headTree: TREE_OTHER });
    const code = await runCi(h.deps);
    expect(code).toBe(0);
    const out = h.logs.join('\n');
    expect(out).toContain('== CI path: local fallback');
    expect(out).toContain('sh scripts/ci-public.sh rerun');
    expect(out).toContain('CI_PUBLISH=1');
    expect(out).toContain('the Postgres room tests only run on the public repository');
    expect(UNIT).toEqual(['bun', 'test', '--parallel=8', '--timeout=60000', '--timings=tests/unit-timings.json']);
    expect(h.spawns.map(s => s.cmd.join(' '))).toEqual([
      'bunx tsc --noEmit',
      'bunx tsc -p tsconfig.views.json --noEmit',
      'bunx tsc -p tsconfig.views.strict.json --noEmit',
      LOCKED_UNIT,
      LOCKED_BROWSER,
      'bunx playwright test tests/e2e/feel.e2e.ts --workers=1',
    ]);
  });

  test('CI_PUBLISH=1 spawns ci-public.sh rerun, waits for a run with id > known max, and reuses green', async () => {
    const cancelledRun = { id: 44760395500, path: WORKFLOW, status: 'completed', conclusion: 'cancelled', head_commit: { message: `Copy of ${TREE_OTHER}` } };
    const newQueued = { id: 44760395501, path: WORKFLOW, status: 'queued', conclusion: null, head_commit: { message: `Copy of ${TREE_OTHER}` } };
    const newGreen = { id: 44760395501, path: WORKFLOW, status: 'completed', conclusion: 'success', head_commit: { message: `Copy of ${TREE_OTHER}` } };

    let runsCall = 0;
    const h = makeHarness({
      headTree: TREE_OTHER,
      env: { CI_PUBLISH: '1', CI_PUSHED: COMMIT_HEAD },
      fetchJson: async url => {
        if (url.includes('/jobs')) return GREEN_JOBS;
        runsCall++;
        // Call 1 (initial): only a cancelled run -> none -> triggers ci-public.sh rerun.
        if (runsCall === 1) return { workflow_runs: [cancelledRun] };
        // Call 2 (after dispatch): GitHub has not listed the new run yet -> waits appearPollMs.
        if (runsCall === 2) return { workflow_runs: [cancelledRun] };
        // Call 3: new run (id > 44760395500) appeared, queued -> waits pollMs.
        if (runsCall === 3) return { workflow_runs: [newQueued, cancelledRun] };
        // Call 4: completed green.
        return { workflow_runs: [newGreen, cancelledRun] };
      },
    });
    const code = await runCi(h.deps);
    expect(code).toBe(0);
    expect(h.spawns[0]!.cmd).toEqual(['sh', 'scripts/ci-public.sh', 'rerun']);
    expect(h.spawns.some(s => isUnitCmd(s.cmd))).toBe(false);
    expect(h.sleeps).toEqual([10_000, 60_000]);
    const out = h.logs.join('\n');
    expect(out).toContain('== CI path: dispatched CI (run 44760395501, tree bbbbbbbbbbbb, https://github.com/the-owner/System-gaming-public/actions/runs/44760395501).');
  });

  test('CI_PUBLISH=1 falls back to local when public clone is missing or pushed commit is not HEAD', async () => {
    const noClone = makeHarness({ headTree: TREE_OTHER, env: { CI_PUBLISH: '1' }, publicCloneExists: false });
    expect(await runCi(noClone.deps)).toBe(0);
    expect(noClone.spawns.some(s => s.cmd.includes('scripts/ci-public.sh'))).toBe(false);
    expect(noClone.logs.join('\n')).toContain('== CI path: local fallback');
    expect(noClone.logs.join('\n')).toContain('no clone of the public repository');

    const notHead = makeHarness({
      headTree: TREE_OTHER,
      pushedTree: TREE_OTHER,
      headCommit: COMMIT_HEAD,
      pushedCommit: COMMIT_OTHER,
      env: { CI_PUBLISH: '1', CI_PUSHED: COMMIT_OTHER },
    });
    expect(await runCi(notHead.deps)).toBe(0);
    expect(notHead.spawns.some(s => s.cmd.includes('scripts/ci-public.sh'))).toBe(false);
    expect(notHead.logs.join('\n')).toContain('is not HEAD');

    // Non-zero exit from ci-public.sh rerun stops push.
    const pubFail = makeHarness({
      headTree: TREE_OTHER,
      env: { CI_PUBLISH: '1' },
      spawnCode: cmd => (cmd.includes('scripts/ci-public.sh') ? 1 : 0),
    });
    expect(await runCi(pubFail.deps)).toBe(1);
    expect(pubFail.logs.join('\n')).toContain('== CI path: stopped (scripts/ci-public.sh rerun exited 1');

    // Dispatched run that never appears within appearMs stops push.
    const neverAppears = makeHarness({
      headTree: TREE_OTHER,
      env: { CI_PUBLISH: '1' },
      appearMs: 20_000,
      appearPollMs: 10_000,
    });
    expect(await runCi(neverAppears.deps)).toBe(1);
    expect(neverAppears.sleeps).toEqual([10_000, 10_000]);
    expect(neverAppears.logs.join('\n')).toContain('== CI path: stopped (no public run appeared');
  });

  test('red public run stops push at once (exit 1, nothing spawned, names failed job and URL)', async () => {
    const h = makeHarness({
      headTree: TREE_RED,
      fetchJson: async url => (url.includes('/jobs') ? RED_JOBS : REAL_RUNS),
    });
    const code = await runCi(h.deps);
    expect(code).toBe(1);
    expect(h.spawns).toEqual([]);
    const out = h.logs.join('\n');
    expect(out).toContain('== CI path: stopped (run 44760395495, tree dc581e1abcc3, https://github.com/the-owner/System-gaming-public/actions/runs/44760395495)');
    expect(out).toContain('browser (6) failure');
    expect(out).toContain('CI_LOCAL=1');
  });

  test('red unit-postgres run drops CI_LOCAL=1 advice and points to the public repository across dry, immediate, and dispatched paths', async () => {
    // Immediate red on unit-postgres.
    const immediate = makeHarness({
      headTree: TREE_RED,
      fetchJson: async url => (url.includes('/jobs') ? POSTGRES_RED_JOBS : REAL_RUNS),
    });
    expect(await runCi(immediate.deps)).toBe(1);
    expect(immediate.spawns).toEqual([]);
    const immOut = immediate.logs.join('\n');
    expect(immOut).toContain('unit-postgres failure');
    expect(immOut).toContain('the Postgres room tests only run on the public repository, so rerun the failed job there.');
    expect(immOut).not.toContain('CI_LOCAL=1');

    // Dry-run red on unit-postgres.
    const dryPg = makeHarness({
      headTree: TREE_RED,
      env: { CI_DRY: '1' },
      fetchJson: async url => (url.includes('/jobs') ? POSTGRES_RED_JOBS : REAL_RUNS),
    });
    expect(await runCi(dryPg.deps)).toBe(2);
    const dryOut = dryPg.logs.join('\n');
    expect(dryOut).toContain('the Postgres room tests only run on the public repository, so rerun the failed job there.');
    expect(dryOut).not.toContain('CI_LOCAL=1');

    // Dispatched run that ends red on unit-postgres.
    let runsCall = 0;
    const dispatchedPg = makeHarness({
      headTree: TREE_OTHER,
      env: { CI_PUBLISH: '1', CI_PUSHED: COMMIT_HEAD },
      fetchJson: async url => {
        if (url.includes('/jobs')) return POSTGRES_RED_JOBS;
        runsCall++;
        if (runsCall === 1) return { workflow_runs: [] };
        return {
          workflow_runs: [{ id: 50000000001, path: WORKFLOW, status: 'completed', conclusion: 'failure', head_commit: { message: `Copy of ${TREE_OTHER}` } }],
        };
      },
    });
    expect(await runCi(dispatchedPg.deps)).toBe(1);
    const dispOut = dispatchedPg.logs.join('\n');
    expect(dispOut).toContain('unit-postgres failure');
    expect(dispOut).toContain('the Postgres room tests only run on the public repository, so rerun the failed job there.');
    expect(dispOut).not.toContain('CI_LOCAL=1');

    // Run missing unit-postgres says the run lacks that job and names sh scripts/ci-public.sh rerun (not "rerun the failed job").
    const missingPgJobs = { jobs: GREEN_JOBS.jobs.filter(j => j.name !== 'unit-postgres') };
    const missingPg = makeHarness({
      headTree: TREE_GREEN,
      fetchJson: async url => (url.includes('/jobs') ? missingPgJobs : REAL_RUNS),
    });
    expect(await runCi(missingPg.deps)).toBe(1);
    expect(missingPg.spawns).toEqual([]);
    const missOut = missingPg.logs.join('\n');
    expect(missOut).toContain('lacks jobs the workflow defines: unit-postgres.');
    expect(missOut).toContain('The run lacks unit-postgres; the Postgres room tests only run on the public repository, so run sh scripts/ci-public.sh rerun and push again.');
    expect(missOut).not.toContain('rerun the failed job');
    expect(missOut).not.toContain('CI_LOCAL=1');
  });

  test('red public run with CI_PUBLISH=1 stops and does not dispatch', async () => {
    const h = makeHarness({
      headTree: TREE_RED,
      env: { CI_PUBLISH: '1', CI_PUSHED: COMMIT_HEAD },
      fetchJson: async url => (url.includes('/jobs') ? RED_JOBS : REAL_RUNS),
    });
    expect(await runCi(h.deps)).toBe(1);
    expect(h.spawns).toEqual([]);
    expect(h.logs.join('\n')).toContain('== CI path: stopped (run 44760395495');
  });

  test('dispatched run that ends red stops push, and dispatched run that times out stops with run URL', async () => {
    let redCalls = 0;
    const dispRed = makeHarness({
      headTree: TREE_OTHER,
      env: { CI_PUBLISH: '1', CI_PUSHED: COMMIT_HEAD },
      fetchJson: async url => {
        if (url.includes('/jobs')) return RED_JOBS;
        redCalls++;
        if (redCalls === 1) return { workflow_runs: [] };
        if (redCalls === 2) {
          return { workflow_runs: [{ id: 50000000010, path: WORKFLOW, status: 'queued', conclusion: null, head_commit: { message: `Copy of ${TREE_OTHER}` } }] };
        }
        return { workflow_runs: [{ id: 50000000010, path: WORKFLOW, status: 'completed', conclusion: 'failure', head_commit: { message: `Copy of ${TREE_OTHER}` } }] };
      },
    });
    expect(await runCi(dispRed.deps)).toBe(1);
    expect(dispRed.spawns.map(s => s.cmd)).toEqual([['sh', 'scripts/ci-public.sh', 'rerun']]);
    const redOut = dispRed.logs.join('\n');
    expect(redOut).toContain('== CI path: stopped (run 50000000010, tree bbbbbbbbbbbb, https://github.com/the-owner/System-gaming-public/actions/runs/50000000010)');
    expect(redOut).toContain('browser (6) failure');
    expect(redOut).toContain('CI_LOCAL=1');

    let timeoutCalls = 0;
    const dispTimeout = makeHarness({
      headTree: TREE_OTHER,
      env: { CI_PUBLISH: '1', CI_PUSHED: COMMIT_HEAD, CI_WAIT_MIN: '2' },
      fetchJson: async () => {
        timeoutCalls++;
        if (timeoutCalls === 1) return { workflow_runs: [] };
        return { workflow_runs: [{ id: 50000000020, path: WORKFLOW, status: 'in_progress', conclusion: null, head_commit: { message: `Copy of ${TREE_OTHER}` } }] };
      },
    });
    expect(await runCi(dispTimeout.deps)).toBe(1);
    expect(dispTimeout.spawns.map(s => s.cmd)).toEqual([['sh', 'scripts/ci-public.sh', 'rerun']]);
    const toOut = dispTimeout.logs.join('\n');
    expect(toOut).toContain('== CI path: stopped (timed out after 2 min waiting for dispatched run 50000000020');
    expect(toOut).toContain('https://github.com/the-owner/System-gaming-public/actions/runs/50000000020');
  });

  test('in-progress run that turns cancelled while waiting falls to an older result or to none', async () => {
    let callsOlder = 0;
    const toOlderGreen = makeHarness({
      headTree: TREE_GREEN,
      fetchJson: async url => {
        if (url.includes('/jobs')) return GREEN_JOBS;
        callsOlder++;
        const newer = {
          id: 50000000030,
          path: WORKFLOW,
          status: callsOlder === 1 ? 'in_progress' : 'completed',
          conclusion: callsOlder === 1 ? null : 'cancelled',
          head_commit: { message: `Copy of ${TREE_GREEN}` },
        };
        return { workflow_runs: [newer, ...REAL_RUNS.workflow_runs] };
      },
    });
    expect(await runCi(toOlderGreen.deps)).toBe(0);
    expect(toOlderGreen.logs.join('\n')).toContain('== CI path: waited for CI (run 44757307967');
    expect(toOlderGreen.spawns.some(s => isUnitCmd(s.cmd))).toBe(false);

    let callsNone = 0;
    const toNone = makeHarness({
      headTree: TREE_OTHER,
      fetchJson: async () => {
        callsNone++;
        return {
          workflow_runs: [{
            id: 50000000031,
            path: WORKFLOW,
            status: callsNone === 1 ? 'in_progress' : 'completed',
            conclusion: callsNone === 1 ? null : 'cancelled',
            head_commit: { message: `Copy of ${TREE_OTHER}` },
          }],
        };
      },
    });
    expect(await runCi(toNone.deps)).toBe(0);
    const noneOut = toNone.logs.join('\n');
    expect(noneOut).toContain('== CI path: local fallback');
    expect(noneOut).toContain('sh scripts/ci-public.sh rerun');
    expect(toNone.spawns.some(s => isUnitCmd(s.cmd))).toBe(true);
  });

  test('in-progress run polls runs list only until completed, then reuses green (waited for CI)', async () => {
    let calls = 0;
    const h = makeHarness({
      headTree: TREE_GREEN,
      fetchJson: async url => {
        if (url.includes('/jobs')) return GREEN_JOBS;
        calls++;
        const status = calls === 1 ? 'queued' : calls === 2 ? 'in_progress' : 'completed';
        const conclusion = status === 'completed' ? 'success' : null;
        return {
          workflow_runs: [{ id: 44757307967, path: WORKFLOW, status, conclusion, head_commit: { message: `Copy of ${TREE_GREEN}` } }],
        };
      },
    });
    const code = await runCi(h.deps);
    expect(code).toBe(0);
    // Jobs fetched exactly once, only after completion.
    expect(h.fetches.filter(f => f.url.includes('/jobs')).length).toBe(1);
    expect(h.sleeps).toEqual([60_000, 60_000]);
    expect(h.logs.join('\n')).toContain('== CI path: waited for CI (run 44757307967');
  });

  test('in-progress run that ends red stops push with exit 1 and spawns nothing', async () => {
    let calls = 0;
    const h = makeHarness({
      headTree: TREE_RED,
      fetchJson: async url => {
        if (url.includes('/jobs')) return RED_JOBS;
        calls++;
        const done = calls >= 2;
        return {
          workflow_runs: [{ id: 44760395495, path: WORKFLOW, status: done ? 'completed' : 'in_progress', conclusion: done ? 'failure' : null, head_commit: { message: `Copy of ${TREE_RED}` } }],
        };
      },
    });
    expect(await runCi(h.deps)).toBe(1);
    expect(h.spawns).toEqual([]);
    expect(h.logs.join('\n')).toContain('== CI path: stopped (run 44760395495');
  });

  test('timeout while waiting exits 1 with run URL and spawns nothing', async () => {
    const h = makeHarness({
      headTree: TREE_GREEN,
      env: { CI_WAIT_MIN: '2' },
      fetchJson: async () => ({
        workflow_runs: [{ id: 44757307967, path: WORKFLOW, status: 'in_progress', conclusion: null, head_commit: { message: `Copy of ${TREE_GREEN}` } }],
      }),
    });
    expect(await runCi(h.deps)).toBe(1);
    expect(h.spawns).toEqual([]);
    expect(h.sleeps).toEqual([60_000, 60_000]);
    const out = h.logs.join('\n');
    expect(out).toContain('== CI path: stopped (timed out after 2 min waiting for run 44757307967');
    expect(out).toContain('https://github.com/the-owner/System-gaming-public/actions/runs/44757307967');
  });

  test('transient read errors while waiting are neither pass nor fail and recover to green', async () => {
    let calls = 0;
    const h = makeHarness({
      headTree: TREE_GREEN,
      fetchJson: async url => {
        if (url.includes('/jobs')) return GREEN_JOBS;
        calls++;
        if (calls === 1) {
          return { workflow_runs: [{ id: 44757307967, path: WORKFLOW, status: 'in_progress', conclusion: null, head_commit: { message: `Copy of ${TREE_GREEN}` } }] };
        }
        if (calls === 2) throw new Error(`${PUBLIC_RUNS} answered 502`);
        return REAL_RUNS;
      },
    });
    expect(await runCi(h.deps)).toBe(0);
    expect(h.logs.join('\n')).toContain('== CI path: waited for CI (run 44757307967');
  });

  test('cancelled run alone falls back to local, while a newer cancelled run never hides an older green or red run', async () => {
    const onlyCancelled = makeHarness({
      headTree: TREE_OTHER,
      fetchJson: async () => ({
        workflow_runs: [{ id: 900, path: WORKFLOW, status: 'completed', conclusion: 'cancelled', head_commit: { message: `Copy of ${TREE_OTHER}` } }],
      }),
    });
    expect(await runCi(onlyCancelled.deps)).toBe(0);
    expect(onlyCancelled.logs.join('\n')).toContain('== CI path: local fallback');

    const newerCancelledOverGreen = makeHarness({
      headTree: TREE_GREEN,
      fetchJson: async url => {
        if (url.includes('/jobs')) return GREEN_JOBS;
        return {
          workflow_runs: [
            { id: 99999999999, path: WORKFLOW, status: 'completed', conclusion: 'cancelled', head_commit: { message: `Copy of ${TREE_GREEN}` } },
            ...REAL_RUNS.workflow_runs,
          ],
        };
      },
    });
    expect(await runCi(newerCancelledOverGreen.deps)).toBe(0);
    expect(newerCancelledOverGreen.logs.join('\n')).toContain('== CI path: green CI reused (run 44757307967');
  });

  test('first lookup failure (offline or 403 rate limit) falls back locally at once', async () => {
    for (const msg of ['fetch failed: offline', `${PUBLIC_RUNS} answered 403`]) {
      const h = makeHarness({
        headTree: TREE_GREEN,
        fetchJson: async () => { throw new Error(msg); },
      });
      expect(await runCi(h.deps)).toBe(0);
      expect(h.sleeps).toEqual([]);
      expect(h.logs.join('\n')).toContain('== CI path: local fallback');
      expect(h.logs.join('\n')).toContain(msg);
      expect(h.logs.join('\n')).toContain('the Postgres room tests only run on the public repository');
    }
  });

  test('GH_TOKEN and GITHUB_TOKEN are sent in Authorization header and never logged', async () => {
    expect(githubHeaders({})).toEqual({ accept: 'application/vnd.github+json' });
    expect(githubHeaders({ GH_TOKEN: 'tok-gh', GITHUB_TOKEN: 'tok-fallback' })).toEqual({
      accept: 'application/vnd.github+json',
      authorization: 'Bearer tok-gh',
    });
    expect(githubHeaders({ GITHUB_TOKEN: 'tok-fallback' })).toEqual({
      accept: 'application/vnd.github+json',
      authorization: 'Bearer tok-fallback',
    });

    const ghSecret = 'ghp_super_secret_token_value_123';
    const h1 = makeHarness({ headTree: TREE_GREEN, env: { GH_TOKEN: ghSecret } });
    expect(await runCi(h1.deps)).toBe(0);
    expect(h1.fetches[0]!.headers.authorization).toBe(`Bearer ${ghSecret}`);
    expect([...h1.logs, ...h1.errors].join('\n')).not.toContain(ghSecret);

    const ghaSecret = 'ghs_actions_secret_token_value_456';
    const h2 = makeHarness({
      headTree: TREE_GREEN,
      env: { GITHUB_TOKEN: ghaSecret },
      fetchJson: async () => { throw new Error('API rate limit exceeded'); },
    });
    expect(await runCi(h2.deps)).toBe(0);
    expect(h2.fetches[0]!.headers.authorization).toBe(`Bearer ${ghaSecret}`);
    expect([...h2.logs, ...h2.errors].join('\n')).not.toContain(ghaSecret);
  });

  test('CI_LOCAL=1 skips GitHub even when a red run exists and prints tree and Postgres note', async () => {
    const h = makeHarness({ headTree: TREE_RED, env: { CI_LOCAL: '1' } });
    expect(await runCi(h.deps)).toBe(0);
    expect(h.fetches).toEqual([]);
    expect(h.logs.join('\n')).toContain('== CI path: local fallback (CI_LOCAL=1, tree dc581e1abcc3; the Postgres room tests only run on the public repository).');
    expect(h.spawns.some(s => isUnitCmd(s.cmd))).toBe(true);
  });

  test('no-single-committed-tree fallback names HEAD tree for dirty checkouts and multi-commit pushes', async () => {
    const dirty = makeHarness({ headTree: TREE_GREEN, dirty: true });
    expect(await runCi(dirty.deps)).toBe(0);
    expect(dirty.fetches).toEqual([]);
    expect(dirty.logs.join('\n')).toContain('== CI path: local fallback (no single committed tree stands for this run (uncommitted changes over HEAD tree 27582aee3285); the Postgres room tests only run on the public repository).');

    const many = makeHarness({ headTree: TREE_GREEN, env: { CI_PUSHED: 'many' } });
    expect(await runCi(many.deps)).toBe(0);
    expect(many.fetches).toEqual([]);
    expect(many.logs.join('\n')).toContain('== CI path: local fallback (no single committed tree stands for this run (multiple commits pushed, HEAD tree 27582aee3285); the Postgres room tests only run on the public repository).');
  });

  test('CI_DRY=1 prints path and steps and always exits 2 without spawning or sleeping', async () => {
    const cases = [
      makeHarness({ headTree: TREE_GREEN, env: { CI_DRY: '1' } }),
      makeHarness({ headTree: TREE_RED, env: { CI_DRY: '1' }, fetchJson: async url => (url.includes('/jobs') ? RED_JOBS : REAL_RUNS) }),
      makeHarness({ headTree: TREE_OTHER, env: { CI_DRY: '1' } }),
      makeHarness({ headTree: TREE_OTHER, env: { CI_DRY: '1', CI_PUBLISH: '1' } }),
      makeHarness({ headTree: TREE_GREEN, env: { CI_DRY: '1', CI_LOCAL: '1' } }),
      makeHarness({ headTree: TREE_GREEN, env: { CI_DRY: '1', CI_CHANGED: 'tests/e2e/shots/a.png\n' } }),
      makeHarness({
        headTree: TREE_GREEN,
        env: { CI_DRY: '1' },
        fetchJson: async () => ({
          workflow_runs: [{ id: 44757307967, path: WORKFLOW, status: 'in_progress', conclusion: null, head_commit: { message: `Copy of ${TREE_GREEN}` } }],
        }),
      }),
    ];
    for (const h of cases) {
      expect(await runCi(h.deps)).toBe(2);
      expect(h.spawns).toEqual([]);
      expect(h.sleeps).toEqual([]);
      expect(h.logs.join('\n')).toContain('== CI path:');
    }
  });

  test('A4: when CI_PUSHED tree differs from HEAD tree by more than shots, trusts no run and falls back locally', async () => {
    const h = makeHarness({
      headTree: TREE_OTHER,
      pushedTree: TREE_GREEN,
      env: { CI_PUSHED: COMMIT_OTHER },
      diffs: { [`${TREE_OTHER}..${TREE_GREEN}`]: { ok: true, stdout: 'src/app.js\0' } },
    });
    expect(await runCi(h.deps)).toBe(0);
    expect(h.fetches).toEqual([]);
    const out = h.logs.join('\n');
    expect(out).toContain('== CI path: local fallback');
    expect(out).toContain('differs from HEAD tree');
    expect(out).toContain('by more than screenshots');
    expect(out).toContain('the Postgres room tests only run on the public repository');
  });

  test('A4: when HEAD tree differs from pushed tree by shots only, trusts the public run for the pushed tree', async () => {
    const h = makeHarness({
      headTree: TREE_SHOTS,
      pushedTree: TREE_GREEN,
      env: { CI_PUSHED: COMMIT_OTHER },
      diffs: { [`${TREE_SHOTS}..${TREE_GREEN}`]: { ok: true, stdout: 'tests/e2e/shots/ledger/cannery.png\0' } },
    });
    expect(await runCi(h.deps)).toBe(0);
    expect(h.logs.join('\n')).toContain('== CI path: green CI reused (run 44757307967, tree 27582aee3285');
    expect(h.spawns.some(s => isUnitCmd(s.cmd))).toBe(false);
  });

  test('B7: prints notice for legacy CI_BROWSER_REMOTE and CI_UNIT_REMOTE and never trusts them', async () => {
    const h = makeHarness({
      headTree: TREE_RED,
      env: { CI_BROWSER_REMOTE: '44757307967', CI_UNIT_REMOTE: '44757307967' },
      fetchJson: async url => (url.includes('/jobs') ? RED_JOBS : REAL_RUNS),
    });
    expect(await runCi(h.deps)).toBe(1);
    const out = h.logs.join('\n');
    expect(out).toContain('CI_BROWSER_REMOTE is no longer read');
    expect(out).toContain('CI_UNIT_REMOTE is no longer read');
  });

  test('B3: retries a failed step across a VM pause up to 3 attempts and stops immediately without a pause', async () => {
    let tries = 0;
    const h = makeHarness({
      headTree: TREE_GREEN,
      spawnCode: cmd => {
        if (cmd.join(' ') === 'bunx tsc --noEmit') {
          tries++;
          return tries < 3 ? 1 : 0;
        }
        return 0;
      },
      pauses: {
        reset() {},
        async drain() { return [12_000]; },
        stop() {},
      },
    });
    expect(await runCi(h.deps)).toBe(0);
    expect(tries).toBe(3);
    expect(h.logs.join('\n')).toContain('failed while the machine was paused (12 s). Running it again.');

    const noPause = makeHarness({
      headTree: TREE_GREEN,
      spawnCode: cmd => (cmd.join(' ') === 'bunx tsc --noEmit' ? 1 : 0),
    });
    expect(await runCi(noPause.deps)).toBe(1);
    expect(noPause.spawns.length).toBe(1);
    expect(noPause.errors.join('\n')).toContain('CI failed at: typecheck');
  });

  test('F22: local fallback runs touched golden designated browser tests before the full browser sweep, while green CI still skips them', async () => {
    const localGolden = makeHarness({
      headTree: TREE_OTHER,
      env: { CI_CHANGED: 'src/core/tutorial-gate.ts\n' },
    });
    expect(await runCi(localGolden.deps)).toBe(0);
    const out = localGolden.logs.join('\n');
    expect(out).toContain('== CI path: local fallback');
    expect(out).toContain('Touches golden paths: GP-03.');
    const cmds = localGolden.spawns.map(s => s.cmd);
    expect(cmds.length).toBe(7);
    expect(cmds[4]!.slice(0, 5)).toEqual(['bunx', 'playwright', 'test', 'tests/e2e/tutorial-gate.e2e.ts', '-g']);
    expect(cmds[5]).toEqual([...SUITE_LOCK_WRAPPER, 'bunx', 'playwright', 'test']);
    expect(cmds[6]).toEqual(['bunx', 'playwright', 'test', 'tests/e2e/feel.e2e.ts', '--workers=1']);

    // Non-golden src/ file inserts no golden pre-step.
    const localNonGolden = makeHarness({
      headTree: TREE_OTHER,
      env: { CI_CHANGED: 'src/views/guild.js\n' },
    });
    expect(await runCi(localNonGolden.deps)).toBe(0);
    expect(localNonGolden.spawns.map(s => s.cmd.join(' '))).toEqual([
      'bunx tsc --noEmit',
      'bunx tsc -p tsconfig.views.json --noEmit',
      'bunx tsc -p tsconfig.views.strict.json --noEmit',
      LOCKED_UNIT,
      LOCKED_BROWSER,
      'bunx playwright test tests/e2e/feel.e2e.ts --workers=1',
    ]);

    // Green public run skips both the golden step and full browser step.
    const greenGolden = makeHarness({
      headTree: TREE_GREEN,
      env: { CI_CHANGED: 'src/core/tutorial-gate.ts\n' },
    });
    expect(await runCi(greenGolden.deps)).toBe(0);
    expect(greenGolden.spawns.map(s => s.cmd.join(' '))).toEqual([
      'bunx tsc --noEmit',
      'bunx tsc -p tsconfig.views.json --noEmit',
      'bunx tsc -p tsconfig.views.strict.json --noEmit',
      'bunx playwright test tests/e2e/feel.e2e.ts --workers=1',
    ]);
  });
});
