// What a push's CI runs, by the files the push changes (scripts/ci-plan.ts).
import { describe, expect, test } from 'bun:test';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  planOf,
  goldenOf,
  changedFrom,
  trustRemote,
  testedTree,
  FULL,
  runsFrom,
  jobsFrom,
  jobsOfWorkflow,
  runOfTree,
  judgeRun,
  isShot,
  shotsOnly,
  treeOfMessage,
  runUrl,
  decide,
  awaitVerdict,
  type CiDecision,
  type PublicRun,
  type RemoteVerdict,
} from '../scripts/ci-plan.ts';

describe('which passes a push needs', () => {
  test('a push whose files are not known runs everything', () => {
    expect(planOf(null)).toEqual(FULL);
    expect(planOf(changedFrom(undefined))).toEqual(FULL);
  });
  test('the lead\'s notes alone run the typecheck and no test, unit or browser', () => {
    const p = planOf(['docs/agent-handoff/handoff.md', 'docs/agent-handoff/decisions.tsv', 'docs/agent-handoff/features/enemies/check.ts']);
    expect([p.unit, p.browser, p.lag]).toEqual([false, 'none', false]);
  });
  test('notes beside any other file keep the unit tests', () => {
    for (const f of ['tests/solo.test.ts', 'AGENTS.md', 'docs/guide/combat.md', 'tests/e2e/maps.e2e.ts', 'src/app.js', 'docs/agent-handoff-old.md']) {
      expect([f, planOf([f, 'docs/agent-handoff/handoff.md']).unit]).toEqual([f, true]);
    }
  });
  test('a unit test, a model, a generator script, the guide, guard files, or the CI\'s own scripts run no browser test', () => {
    for (const f of ['tests/solo.test.ts', 'tests/guards.test.ts', 'tests/lint.test.ts', 'tests/skips.tsv', 'tests/unit-timings.json', 'tests/models/room-world.ts', 'scripts/charts/solo.ts', 'scripts/statecharts.ts', 'scripts/deps.ts', 'scripts/qd.ts', 'scripts/golden-paths.ts', 'scripts/golden.ts', 'docs/agent-handoff/questionable-decisions.md', 'AGENTS.md', 'docs/guide/combat.md', 'docs/audit/2026-11-19-neon-audit.md', '.githooks/pre-push', 'scripts/ci.ts', 'scripts/ci-plan.ts', 'scripts/ci-run.ts', '.claude/settings.json', '.claude/hooks/no-bypass.py', '.claude/agents/writer.md', '.github/workflows/ci.yml', 'scripts/ci-public.sh', 'scripts/publish-clean.ts', '.private/scrub-terms.tsv']) {
      const p = planOf([f, 'docs/agent-handoff/handoff.md']);
      expect([f, p.unit, p.browser, p.lag]).toEqual([f, true, 'none', false]);
    }
  });
  test('browser test files alone run only themselves, and the lag test only when it is one of them', () => {
    expect(planOf(['tests/e2e/maps.e2e.ts', 'tests/e2e/solo.e2e.ts', 'tests/solo.test.ts'])).toMatchObject({ unit: true, browser: ['tests/e2e/maps.e2e.ts', 'tests/e2e/solo.e2e.ts'], lag: false });
    expect(planOf(['tests/e2e/feel.e2e.ts'])).toMatchObject({ browser: [], lag: true });
    expect(planOf(['tests/e2e/feel.e2e.ts', 'tests/e2e/maps.e2e.ts'])).toMatchObject({ browser: ['tests/e2e/maps.e2e.ts'], lag: true });
  });
  test('anything a browser test can see runs everything, and golden path owners are named on plan.golden and plan.why', () => {
    for (const f of ['src/app.js', 'src/core/rules.ts', 'src/views/map.js', 'src/sw.js', 'public/app.css', 'server.ts', 'scripts/build.ts', 'scripts/e2e-shard.ts', 'tests/e2e-timings.json', 'tests/e2e/helpers.ts', 'tests/fixtures/saves/main.json', 'playwright.config.ts', 'package.json', 'bun.lock', 'tsconfig.json', 'types/bun.d.ts', 'a-file-nobody-listed.txt']) {
      const p = planOf([f, 'tests/e2e/maps.e2e.ts', 'docs/agent-handoff/handoff.md']);
      expect([f, p.unit, p.browser, p.lag]).toEqual([f, FULL.unit, FULL.browser, FULL.lag]);
    }
    expect(goldenOf(['src/views/guild.js'])).toEqual([]);
    expect(planOf(['src/views/guild.js'])).toEqual(FULL);

    const solo = planOf(['src/core/gates/solo.ts']);
    expect([solo.unit, solo.browser, solo.lag]).toEqual([true, 'all', true]);
    expect(solo.golden).toEqual(['GP-04']);
    expect(solo.why).toBe('Touches golden paths: GP-04.');

    const multi = planOf(['src/views/map.js', 'src/core/tutorial-gate.ts']);
    expect(multi.golden).toEqual(['GP-03', 'GP-06']);
    expect(multi.why).toBe('Touches golden paths: GP-03, GP-06.');
  });
  test('the hook\'s list is one path a line; an empty list is a push that changes nothing', () => {
    expect(changedFrom('src/app.js\n\n tests/e2e/maps.e2e.ts \n')).toEqual(['src/app.js', 'tests/e2e/maps.e2e.ts']);
    expect(planOf(changedFrom(''))).toMatchObject({ unit: true, browser: 'none', lag: false });
  });
  test('isShot and shotsOnly match only PNGs under tests/e2e/shots/', () => {
    expect(isShot('tests/e2e/shots/a.png')).toBe(true);
    expect(isShot('tests/e2e/shots/ledger/cannery.png')).toBe(true);
    expect(isShot('tests/e2e/shots/notes.txt')).toBe(false);
    expect(isShot('tests/e2e/shots/a.jpg')).toBe(false);
    expect(isShot('tests/e2e/shots/a.PNG')).toBe(false);
    expect(isShot('public/icon.png')).toBe(false);
    expect(isShot('tests/e2e/shots-extra/a.png')).toBe(false);
    expect(shotsOnly([])).toBe(false);
    expect(shotsOnly(['tests/e2e/shots/a.png', 'tests/e2e/shots/ledger/b.png'])).toBe(true);
    expect(shotsOnly(['tests/e2e/shots/a.png', 'src/app.js'])).toBe(false);
  });
  test('screenshots alone (or beside notes) run only the typecheck, and non-pngs under shots run everything', () => {
    const shots = planOf(['tests/e2e/shots/ledger/cannery.png', 'tests/e2e/shots/ledger/hall.png']);
    expect([shots.unit, shots.browser, shots.lag]).toEqual([false, 'none', false]);
    expect(shots.why).toContain('tests/e2e/shots/');

    const mixed = planOf(['docs/agent-handoff/handoff.md', 'tests/e2e/shots/ledger/cannery.png']);
    expect([mixed.unit, mixed.browser, mixed.lag]).toEqual([false, 'none', false]);

    const withUnit = planOf(['tests/solo.test.ts', 'tests/e2e/shots/ledger/cannery.png']);
    expect([withUnit.unit, withUnit.browser, withUnit.lag]).toEqual([true, 'none', false]);

    expect(planOf(['tests/e2e/shots/notes.txt'])).toEqual(FULL);
  });
});

describe('what a green run on the public repository stands in for', () => {
  const tree = '0123456789abcdef0123456789abcdef01234567';
  const green: RemoteVerdict = { trusted: true, run: 44757307967 };
  const red: RemoteVerdict = { trusted: false, why: 'Public run 1 did not pass: browser (6) failure.' };
  test('an untrusted run leaves the passes to run here and says why', () => {
    const p = trustRemote(FULL, red, tree);
    expect([p.unit, p.browser, p.lag]).toEqual([true, 'all', true]);
    expect(p.why).toBe('Public run 1 did not pass: browser (6) failure. The unit tests and the browser tests run here.');
  });
  test('a trusted run skips the unit and browser passes and keeps the lag test, and the sentence names the tree and the run', () => {
    const p = trustRemote(FULL, green, tree);
    expect([p.unit, p.browser, p.lag]).toEqual([false, 'none', true]);
    expect(p.why).toBe('The unit tests and the browser tests passed on the public repository for this commit\'s tree (0123456789ab), run 44757307967.');
  });
  test('a pass the plan already skips is neither claimed nor explained', () => {
    const notes = planOf(['docs/agent-handoff/handoff.md']);
    expect(trustRemote(notes, green, tree)).toEqual(notes);
    expect(trustRemote(notes, red, tree)).toEqual(notes);
    const unitOnly = planOf(['tests/solo.test.ts']);
    expect(trustRemote(unitOnly, green, tree).why).toContain('The unit tests passed on the public repository');
    expect(trustRemote(unitOnly, green, tree).why).not.toContain('browser tests passed');
  });
  test('the plan\'s own sentence stays before the trusted one', () => {
    const p = trustRemote(planOf(['tests/solo.test.ts']), green, tree);
    expect(p.why.startsWith('Only unit tests')).toBe(true);
    expect(p.why.endsWith('run 44757307967.')).toBe(true);
  });
});

describe('which public run stands for a tree, from GitHub\'s answers', () => {
  // The fields the hook reads from two real runs of Nov 20, 2026 (GET .../actions/runs and .../runs/<id>/jobs).
  // 44760395495 copied tree dc581e1a and ended `failure` on "browser (6)"; the lead pushed 92cc0de on it with the old
  // variables, which the hook trusted. 44757307967 copied tree 27582aee and was green in every job.
  const job = (name: string, conclusion: string) => ({ name, status: 'completed', conclusion });
  const REAL_RUNS = { total_count: 2, workflow_runs: [
    { id: 44760395495, path: '.github/workflows/ci.yml', status: 'completed', conclusion: 'failure', head_commit: { message: 'Copy of dc581e1abcc39180cd70992da688f2972959a4b3' } },
    { id: 44757307967, path: '.github/workflows/ci.yml', status: 'completed', conclusion: 'success', head_commit: { message: 'Copy of 27582aee3285200c761215137cb570fbf49ae704' } },
  ] };
  const RED_JOBS = { total_count: 8, jobs: [job('unit-postgres', 'success'), job('unit', 'success'), job('browser (2)', 'success'), job('browser (1)', 'success'), job('browser (3)', 'success'), job('browser (5)', 'success'), job('browser (4)', 'success'), job('browser (6)', 'failure')] };
  const GREEN_JOBS = { total_count: 8, jobs: [job('unit', 'success'), job('browser (1)', 'success'), job('unit-postgres', 'success'), job('browser (5)', 'success'), job('browser (6)', 'success'), job('browser (3)', 'success'), job('browser (4)', 'success'), job('browser (2)', 'success')] };
  const WORKFLOW = '.github/workflows/ci.yml';
  const expected = jobsOfWorkflow(readFileSync(WORKFLOW, 'utf8'))!;
  const historicalExpected = ['unit', 'unit-postgres', 'browser (1)', 'browser (2)', 'browser (3)', 'browser (4)', 'browser (5)', 'browser (6)'];

  test('the workflow file names the two unit parts, the Postgres job and the twelve browser parts', () => {
    expect(expected).toEqual([
      'unit (1)', 'unit (2)', 'unit-postgres',
      'browser (1)', 'browser (2)', 'browser (3)', 'browser (4)', 'browser (5)', 'browser (6)',
      'browser (7)', 'browser (8)', 'browser (9)', 'browser (10)', 'browser (11)', 'browser (12)',
    ]);
  });
  test('the run whose browser (6) failed is not trusted, and the reason names that job', () => {
    const run = runOfTree(runsFrom(REAL_RUNS), 'dc581e1abcc39180cd70992da688f2972959a4b3', WORKFLOW)!;
    expect(run.id).toBe(44760395495);
    expect(judgeRun(run, jobsFrom(RED_JOBS), historicalExpected)).toEqual({ trusted: false, why: 'Public run 44760395495 did not pass: browser (6) failure.' });
  });
  test('the run green in every job is trusted', () => {
    const run = runOfTree(runsFrom(REAL_RUNS), '27582aee3285200c761215137cb570fbf49ae704', WORKFLOW)!;
    expect(judgeRun(run, jobsFrom(GREEN_JOBS), historicalExpected)).toEqual({ trusted: true, run: 44757307967 });
  });
  test('a tree with no run has none to trust', () => {
    expect(runOfTree(runsFrom(REAL_RUNS), '0123456789abcdef0123456789abcdef01234567', WORKFLOW)).toBeNull();
  });
  test('an unfinished or cancelled run is not trusted, even when its finished jobs are green', () => {
    const run = runsFrom(REAL_RUNS)[1]!;
    expect(judgeRun({ ...run, status: 'in_progress', conclusion: null }, jobsFrom(GREEN_JOBS), historicalExpected).trusted).toBe(false);
    expect(judgeRun({ ...run, conclusion: 'cancelled' }, jobsFrom(GREEN_JOBS), historicalExpected).trusted).toBe(false);
    const running = { jobs: [...GREEN_JOBS.jobs.slice(1), { name: 'unit', status: 'in_progress', conclusion: null }] };
    expect(judgeRun(run, jobsFrom(running), historicalExpected)).toEqual({ trusted: false, why: 'Public run 44757307967 did not pass: unit in_progress.' });
  });
  test('a run missing a job the workflow defines is not trusted, though all it ran passed', () => {
    const run = runsFrom(REAL_RUNS)[1]!;
    const short = { jobs: GREEN_JOBS.jobs.filter(j => j.name !== 'unit-postgres') };
    expect(judgeRun(run, jobsFrom(short), historicalExpected)).toEqual({ trusted: false, why: 'Public run 44757307967 lacks jobs the workflow defines: unit-postgres.' });
  });
  test('the newest run of a tree decides: a red rerun after a green one is not trusted', () => {
    const tree27 = '27582aee3285200c761215137cb570fbf49ae704';
    const rerun = { ...REAL_RUNS.workflow_runs[0]!, id: 44770000000, head_commit: { message: `Copy of ${tree27}` } };
    const runs = runsFrom({ workflow_runs: [...REAL_RUNS.workflow_runs, rerun] });
    expect(runOfTree(runs, tree27, WORKFLOW)!.conclusion).toBe('failure');
  });
  test('a run of another workflow is not taken for this one', () => {
    expect(runOfTree(runsFrom(REAL_RUNS), '27582aee3285200c761215137cb570fbf49ae704', '.github/workflows/other.yml')).toBeNull();
  });
  test('an answer of another shape is refused with the field named, not read as no runs', () => {
    expect(() => runsFrom({ message: 'API rate limit exceeded' })).toThrow('workflow_runs is not a list');
    expect(() => jobsFrom({ jobs: [{ name: 'unit', status: 'completed', conclusion: 3 }] })).toThrow("job unit's conclusion is not a string");
  });
  test('a workflow form the reader does not know gives no job list, so no run is trusted', () => {
    expect(jobsOfWorkflow('name: ci\njobs:\n  unit:\n    name: Unit tests\n    runs-on: ubuntu-latest\n')).toBeNull();
    expect(jobsOfWorkflow('jobs:\n  browser:\n    strategy:\n      matrix:\n        shard: [1, 2]\n        os: [a, b]\n')).toBeNull();
    expect(jobsOfWorkflow('jobs:\n  browser:\n    strategy:\n      matrix:\n        shard:\n          - 1\n')).toBeNull();
    expect(jobsOfWorkflow('on: push\n')).toBeNull();
  });
  test('treeOfMessage accepts only 40-hex-char trees and runUrl builds the run URL from its id', () => {
    expect(treeOfMessage('Copy of 27582aee3285200c761215137cb570fbf49ae704')).toBe('27582aee3285200c761215137cb570fbf49ae704');
    expect(treeOfMessage('Copy of 27582aee3285200c761215137cb570fbf49ae704\n\ndetails')).toBe('27582aee3285200c761215137cb570fbf49ae704');
    expect(treeOfMessage('Copy of HEAD')).toBeNull();
    expect(treeOfMessage('Copy of 27582aee')).toBeNull();
    expect(treeOfMessage('Not a copy')).toBeNull();
    expect(runUrl(44757307967)).toBe('https://github.com/the-owner/System-gaming-public/actions/runs/44757307967');
  });
  test('runOfTree with an equivalence predicate matches equivalent trees, prefers newer red, and skips cancelled runs', () => {
    const treeA = '27582aee3285200c761215137cb570fbf49ae704';
    const treeB = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const treeMissing = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    const equiv = (t: string, p: string) => (t === treeA && p === treeB) || t === p;

    // Old green run on treeA stands for pushed treeB.
    const greenOnly = runsFrom(REAL_RUNS);
    expect(runOfTree(greenOnly, treeB, WORKFLOW, equiv)!.id).toBe(44757307967);

    // A missing tree (predicate returns false) does not match.
    expect(runOfTree(greenOnly, treeMissing, WORKFLOW, equiv)).toBeNull();

    // A newer red run in the equivalence class beats an older green run.
    const newerRed: PublicRun = { id: 44780000000, workflow: WORKFLOW, status: 'completed', conclusion: 'failure', message: `Copy of ${treeB}` };
    expect(runOfTree([...greenOnly, newerRed], treeB, WORKFLOW, equiv)!.id).toBe(44780000000);

    // A newer cancelled run never hides an older green or red run (A2).
    const newerCancelled: PublicRun = { id: 44790000000, workflow: WORKFLOW, status: 'completed', conclusion: 'cancelled', message: `Copy of ${treeB}` };
    expect(runOfTree([...greenOnly, newerCancelled], treeB, WORKFLOW, equiv)!.id).toBe(44757307967);
    expect(runOfTree([...greenOnly, newerRed, newerCancelled], treeB, WORKFLOW, equiv)!.id).toBe(44780000000);

    // Only when every run in the class is cancelled does runOfTree return null.
    expect(runOfTree([newerCancelled], treeB, WORKFLOW, equiv)).toBeNull();

    // Copy of HEAD never matches and never reaches the predicate.
    let called = 0;
    const headMsg: PublicRun = { id: 44795000000, workflow: WORKFLOW, status: 'completed', conclusion: 'success', message: 'Copy of HEAD' };
    expect(runOfTree([headMsg], treeB, WORKFLOW, () => { called++; return true; })).toBeNull();
    expect(called).toBe(0);
  });
  test('decide waits on any status other than completed, treats cancelled as none, and judges completed runs', () => {
    const base = runsFrom(REAL_RUNS)[1]!;
    expect(decide(null, null, historicalExpected)).toEqual({ kind: 'none' });
    expect(decide({ ...base, conclusion: 'cancelled' }, null, historicalExpected)).toEqual({ kind: 'none' });
    for (const status of ['queued', 'in_progress', 'waiting', 'requested', 'pending', 'brand_new_status']) {
      expect(decide({ ...base, status, conclusion: null }, null, historicalExpected)).toEqual({ kind: 'wait', run: { ...base, status, conclusion: null } });
    }
    expect(decide(base, jobsFrom(GREEN_JOBS), historicalExpected)).toEqual({
      kind: 'green',
      run: base,
      matchedTree: '27582aee3285200c761215137cb570fbf49ae704',
    });
    const redRun = runsFrom(REAL_RUNS)[0]!;
    expect(decide(redRun, jobsFrom(RED_JOBS), historicalExpected)).toEqual({
      kind: 'red',
      run: redRun,
      matchedTree: 'dc581e1abcc39180cd70992da688f2972959a4b3',
      why: 'Public run 44760395495 did not pass: browser (6) failure.',
    });
  });
  test('awaitVerdict handles immediate results, polling, transient errors, timeouts, and post-dispatch appear windows', async () => {
    const greenRun = runsFrom(REAL_RUNS)[1]!;
    const tree = '27582aee3285200c761215137cb570fbf49ae704';
    const mkClock = () => {
      let t = 0;
      const sleeps: number[] = [];
      return {
        now: () => t,
        sleep: async (ms: number) => { sleeps.push(ms); t += ms; },
        sleeps,
      };
    };

    // First lookup error returns error immediately with zero sleeps.
    const c1 = mkClock();
    const errOut = await awaitVerdict({
      look: async () => { throw new Error('offline'); },
      sleep: c1.sleep,
      now: c1.now,
      waitMs: 180_000,
      pollMs: 60_000,
    });
    expect(errOut).toEqual({ kind: 'error', why: 'offline' });
    expect(c1.sleeps).toEqual([]);

    // In-progress -> transient error -> green.
    const c2 = mkClock();
    const seq: (() => Promise<CiDecision>)[] = [
      async () => ({ kind: 'wait', run: { ...greenRun, status: 'in_progress', conclusion: null } }),
      async () => { throw new Error('502 Bad Gateway'); },
      async () => ({ kind: 'green', run: greenRun, matchedTree: tree }),
    ];
    let i = 0;
    const waitedOut = await awaitVerdict({
      look: () => seq[i++]!(),
      sleep: c2.sleep,
      now: c2.now,
      waitMs: 300_000,
      pollMs: 60_000,
    });
    expect(waitedOut).toEqual({ kind: 'green', run: greenRun, matchedTree: tree, waited: true });
    expect(c2.sleeps).toEqual([60_000, 60_000]);

    // Timeout after waitMs.
    const c3 = mkClock();
    const toOut = await awaitVerdict({
      look: async () => ({ kind: 'wait', run: { ...greenRun, status: 'queued', conclusion: null } }),
      sleep: c3.sleep,
      now: c3.now,
      waitMs: 120_000,
      pollMs: 60_000,
    });
    expect(toOut).toEqual({ kind: 'timeout', run: { ...greenRun, status: 'queued', conclusion: null }, waitedMs: 120_000 });
    expect(c3.sleeps).toEqual([60_000, 60_000]);

    // Post-dispatch appear window: none -> none -> wait -> green.
    const c4 = mkClock();
    const appearSeq: CiDecision[] = [
      { kind: 'none' },
      { kind: 'none' },
      { kind: 'wait', run: { ...greenRun, status: 'queued', conclusion: null } },
      { kind: 'green', run: greenRun, matchedTree: tree },
    ];
    let j = 0;
    const appOut = await awaitVerdict({
      look: async () => appearSeq[j++]!,
      sleep: c4.sleep,
      now: c4.now,
      waitMs: 300_000,
      pollMs: 60_000,
      appearMs: 30_000,
      appearPollMs: 10_000,
    });
    expect(appOut).toEqual({ kind: 'green', run: greenRun, matchedTree: tree, waited: true });
    expect(c4.sleeps).toEqual([10_000, 10_000, 60_000]);

    // Post-dispatch appear window expires still none.
    const c5 = mkClock();
    const noAppOut = await awaitVerdict({
      look: async () => ({ kind: 'none' }),
      sleep: c5.sleep,
      now: c5.now,
      waitMs: 300_000,
      pollMs: 60_000,
      appearMs: 25_000,
      appearPollMs: 10_000,
    });
    expect(noAppOut).toEqual({ kind: 'none', waited: true });
    expect(c5.sleeps).toEqual([10_000, 10_000, 5_000]);
  });
});

describe('which tree a push is judged by', () => {
  const trees: Record<string, string> = { HEAD: 'tree-of-the-checkout', abc123: 'tree-of-the-pushed-commit' };
  const treeOf = (ref: string): string => trees[ref] ?? '';
  test('a push by id is judged by the pushed commit\'s tree, whatever the checkout holds', () => {
    expect(testedTree('abc123', treeOf, false)).toBe('tree-of-the-pushed-commit');
  });
  test('run by hand, with no push, the checkout\'s commit is the one', () => {
    expect(testedTree(undefined, treeOf, false)).toBe('tree-of-the-checkout');
    expect(testedTree('', treeOf, false)).toBe('tree-of-the-checkout');
  });
  test('run by hand with uncommitted changes, no tree stands for what is tested', () => {
    expect(testedTree(undefined, treeOf, true)).toBe('');
  });
  test('a push of several different commits trusts no tree', () => {
    expect(testedTree('many', treeOf, false)).toBe('');
  });
});

function cleanGitEnv(extra: Record<string, string> = {}): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env };
  for (const k of Object.keys(env)) {
    if (k.startsWith('GIT_')) delete env[k];
  }
  return { ...env, ...extra };
}

describe('the push hook and ci-public.sh', () => {
  test('the pre-push hook refuses a tree id pushed to a branch before running CI', () => {
    const head = Bun.spawnSync(['git', 'rev-parse', 'HEAD'], { env: cleanGitEnv() }).stdout.toString().trim();
    const tree = Bun.spawnSync(['git', 'rev-parse', 'HEAD^{tree}'], { env: cleanGitEnv() }).stdout.toString().trim();
    const res = Bun.spawnSync(['sh', '.githooks/pre-push', 'origin', 'https://example.invalid/repo.git'], {
      stdin: new TextEncoder().encode(`${tree} ${tree} refs/heads/test-branch ${head}\n`),
      env: cleanGitEnv(),
    });
    expect(res.exitCode).toBe(1);
    expect(res.stderr.toString()).toContain(`pre-push: ${tree} is a tree, not a commit`);
  });
  test('the pre-push hook uses --no-renames so a file moved into tests/e2e/shots still lists its old path', () => {
    const dir = `/tmp/sg-hook-rename-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const hook = join(import.meta.dir, '..', '.githooks', 'pre-push');
    mkdirSync(dir, { recursive: true });
    const git = (...args: string[]) => {
      const r = Bun.spawnSync(['git', '-C', dir, ...args], { env: cleanGitEnv() });
      expect(r.exitCode, `git ${args.join(' ')}: ${r.stderr.toString()}`).toBe(0);
      return r.stdout.toString().trim();
    };
    try {
      git('init', '-q', '-b', 'main');
      git('config', 'diff.renames', 'true');
      writeFileSync(join(dir, 'package.json'), JSON.stringify({
        name: 'hook-rename-test',
        scripts: { ci: 'sh -c \'printf "%s" "$CI_CHANGED"\'' },
      }));
      mkdirSync(join(dir, 'public'), { recursive: true });
      const payload = 'identical-png-payload-'.repeat(20);
      writeFileSync(join(dir, 'public', 'icon.png'), payload);
      git('add', '-A');
      git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-q', '-m', 'base');
      const base = git('rev-parse', 'HEAD');

      mkdirSync(join(dir, 'tests', 'e2e', 'shots'), { recursive: true });
      git('mv', 'public/icon.png', 'tests/e2e/shots/icon.png');
      git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-q', '-m', 'move icon into shots');
      const next = git('rev-parse', 'HEAD');

      const res = Bun.spawnSync(
        ['sh', '-c', 'cd "$1" && E2E_CHROMIUM=/bin/true sh "$2" origin https://example.invalid/repo.git', '_', dir, hook],
        {
          stdin: new TextEncoder().encode(`refs/heads/main ${next} refs/heads/main ${base}\n`),
          env: cleanGitEnv(),
        },
      );
      expect(res.exitCode, res.stderr.toString()).toBe(0);
      const changed = changedFrom(res.stdout.toString());
      expect(changed).toContain('public/icon.png');
      expect(changed).toContain('tests/e2e/shots/icon.png');
      expect(planOf(changed)).toEqual(FULL);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  test('the pre-push hook clears GIT_DIR and other local git env vars before exec bun run ci', () => {
    const tmpBase = `/tmp/sg-hook-env-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const mainDir = join(tmpBase, 'main');
    const wtDir = join(tmpBase, 'wt');
    const childDir = join(tmpBase, 'child');
    const hook = join(import.meta.dir, '..', '.githooks', 'pre-push');
    mkdirSync(mainDir, { recursive: true });
    mkdirSync(childDir, { recursive: true });
    const gitIn = (cwd: string, ...args: string[]) => {
      const r = Bun.spawnSync(['git', '-C', cwd, ...args], { env: cleanGitEnv() });
      expect(r.exitCode, `git -C ${cwd} ${args.join(' ')}: ${r.stderr.toString()}`).toBe(0);
      return r.stdout.toString().trim();
    };
    try {
      gitIn(mainDir, 'init', '-q', '-b', 'main');
      writeFileSync(join(mainDir, 'README.md'), 'seed\n');
      gitIn(mainDir, 'add', '-A');
      gitIn(mainDir, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-q', '-m', 'seed');
      gitIn(mainDir, 'worktree', 'add', '-q', '-b', 'wt', wtDir);

      writeFileSync(join(wtDir, 'package.json'), JSON.stringify({
        name: 'hook-env-test',
        scripts: {
          ci: 'sh -c \'printf "GIT_DIR=%s\\nGIT_INDEX_FILE=%s\\nCHILD=%s\\n" "${GIT_DIR:-}" "${GIT_INDEX_FILE:-}" "$(git -C "$CHILD_DIR" rev-parse --absolute-git-dir)"\'',
        },
      }));
      gitIn(wtDir, 'add', '-A');
      gitIn(wtDir, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-q', '-m', 'add ci script');
      const wtHead = gitIn(wtDir, 'rev-parse', 'HEAD');
      const wtGitDir = gitIn(wtDir, 'rev-parse', '--absolute-git-dir');

      gitIn(childDir, 'init', '-q', '-b', 'main');
      const childGitDir = gitIn(childDir, 'rev-parse', '--absolute-git-dir');
      expect(wtGitDir).toContain('/worktrees/');
      expect(childGitDir).not.toBe(wtGitDir);

      const res = Bun.spawnSync(
        ['sh', '-c', 'cd "$1" && E2E_CHROMIUM=/bin/true sh "$2" origin https://example.invalid/repo.git', '_', wtDir, hook],
        {
          stdin: new TextEncoder().encode(`refs/heads/wt ${wtHead} refs/heads/wt ${wtHead}\n`),
          env: cleanGitEnv({
            GIT_DIR: wtGitDir,
            GIT_INDEX_FILE: join(wtGitDir, 'index'),
            GIT_PREFIX: '',
            CHILD_DIR: childDir,
          }),
        },
      );
      expect(res.exitCode, res.stderr.toString()).toBe(0);
      const out = res.stdout.toString();
      expect(out).toContain('GIT_DIR=\n');
      expect(out).toContain('GIT_INDEX_FILE=\n');
      expect(out).toContain(`CHILD=${childGitDir}\n`);
      expect(out).not.toContain(wtGitDir);
    } finally {
      rmSync(tmpBase, { recursive: true, force: true });
    }
  });
  test('sh scripts/ci-public.sh tree prints only the bare tree id of HEAD', () => {
    const tree = Bun.spawnSync(['git', 'rev-parse', 'HEAD^{tree}'], { env: cleanGitEnv() }).stdout.toString().trim();
    const res = Bun.spawnSync(['sh', 'scripts/ci-public.sh', 'tree'], { env: cleanGitEnv() });
    expect(res.exitCode).toBe(0);
    expect(res.stdout.toString()).toBe(`${tree}\n`);
  });
});
