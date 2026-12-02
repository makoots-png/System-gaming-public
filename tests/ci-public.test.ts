// End-to-end tests for scripts/ci-public.sh against a temporary source repo and a temporary local bare repo named
// System-gaming-public.git. Never touches the real ../system-gaming-public clone or the real .private/ directory:
// every path lives under the OS temp dir and every invocation requires CI_PUBLIC_DIR under tmpBase.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const repoRoot = join(import.meta.dir, '..');
const tmpBase = join(process.env.TMPDIR || '/tmp', `sg-ci-public-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
const sourceDir = join(tmpBase, 'source');
const bareDir = join(tmpBase, 'System-gaming-public.git');
const cloneDir = join(tmpBase, 'clone');
const otherBareDir = join(tmpBase, 'other-repo.git');
const otherCloneDir = join(tmpBase, 'other-clone');

function pathExists(p: string): boolean {
  try {
    statSync(p);
    return true;
  } catch {
    return false;
  }
}

function cleanGitEnv(extra: Record<string, string> = {}): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env };
  for (const k of Object.keys(env)) {
    if (k.startsWith('GIT_')) delete env[k];
  }
  return { ...env, ...extra };
}

function runGit(cwd: string, ...args: string[]): string {
  const res = Bun.spawnSync(['git', '-C', cwd, ...args], { env: cleanGitEnv() });
  expect(res.exitCode, `git -C ${cwd} ${args.join(' ')}: ${res.stderr.toString()}`).toBe(0);
  return res.stdout.toString().trim();
}

function runCiPublic(
  args: readonly string[],
  pubDir: string | undefined,
  extraEnv: Record<string, string> = {},
): { exitCode: number; stdout: string; stderr: string } {
  const normalizedPub = pubDir ? join(pubDir) : '';
  if (!pubDir || !normalizedPub.startsWith(`${tmpBase}/`) || normalizedPub.includes('..')) {
    throw new Error(`CI_PUBLIC_DIR must be set inside ${tmpBase} (got ${pubDir ?? 'unset'})`);
  }
  const res = Bun.spawnSync(
    [
      'sh', '-c', 'cd "$1" && shift && exec sh "$@"', '--',
      sourceDir,
      join(sourceDir, 'scripts', 'ci-public.sh'),
      ...args,
    ],
    { env: cleanGitEnv({ CI_PUBLIC_DIR: pubDir, ...extraEnv }) },
  );
  return {
    exitCode: res.exitCode,
    stdout: res.stdout.toString(),
    stderr: res.stderr.toString(),
  };
}

let headCommit = '';
let headTree = '';

beforeAll(() => {
  mkdirSync(join(sourceDir, 'scripts'), { recursive: true });
  mkdirSync(join(sourceDir, '.private'), { recursive: true });

  // Small self-contained source repo holding only the two scripts under test, a one-rule scrub table and fixture files.
  writeFileSync(join(sourceDir, 'scripts', 'ci-public.sh'), readFileSync(join(repoRoot, 'scripts', 'ci-public.sh')));
  writeFileSync(join(sourceDir, 'scripts', 'publish-clean.ts'), readFileSync(join(repoRoot, 'scripts', 'publish-clean.ts')));
  writeFileSync(join(sourceDir, '.private', 'scrub-terms.tsv'), 'zzfoo\tbar\n');
  writeFileSync(join(sourceDir, 'README.md'), '# Sample repo\n');
  writeFileSync(join(sourceDir, 'notes.txt'), 'hello zzfoo world\n');
  writeFileSync(join(sourceDir, 'plain.txt'), 'unchanged line\n');

  let r = Bun.spawnSync(['git', 'init', '-q', '-b', 'main', sourceDir], { env: cleanGitEnv() });
  expect(r.exitCode, r.stderr.toString()).toBe(0);
  const sourceGitDir = runGit(sourceDir, 'rev-parse', '--absolute-git-dir');
  const realTmpBase = realpathSync(tmpBase);
  if (!sourceGitDir.startsWith(`${realTmpBase}/`)) {
    throw new Error(`temp source repo git dir must be under ${realTmpBase} (got ${sourceGitDir})`);
  }
  runGit(sourceDir, 'add', '-A');
  runGit(sourceDir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'initial');
  headCommit = runGit(sourceDir, 'rev-parse', 'HEAD');
  headTree = runGit(sourceDir, 'rev-parse', `${headCommit}^{tree}`);

  // Primary local bare origin named System-gaming-public.git with an initial main commit.
  r = Bun.spawnSync(['git', 'init', '--bare', '-q', '-b', 'main', bareDir], { env: cleanGitEnv() });
  expect(r.exitCode, r.stderr.toString()).toBe(0);
  r = Bun.spawnSync(['git', 'clone', '-q', bareDir, cloneDir], { env: cleanGitEnv() });
  expect(r.exitCode, r.stderr.toString()).toBe(0);
  writeFileSync(join(cloneDir, 'seed.txt'), 'initial seed\n');
  runGit(cloneDir, 'add', '-A');
  runGit(cloneDir, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-q', '-m', 'initial');
  runGit(cloneDir, 'push', '-q', 'origin', 'HEAD:main');

  // Second bare origin whose URL does not name System-gaming-public.
  r = Bun.spawnSync(['git', 'init', '--bare', '-q', '-b', 'main', otherBareDir], { env: cleanGitEnv() });
  expect(r.exitCode, r.stderr.toString()).toBe(0);
  r = Bun.spawnSync(['git', 'clone', '-q', otherBareDir, otherCloneDir], { env: cleanGitEnv() });
  expect(r.exitCode, r.stderr.toString()).toBe(0);
  writeFileSync(join(otherCloneDir, 'keep-me.txt'), 'do not wipe\n');
}, 30_000);

afterAll(() => {
  rmSync(tmpBase, { recursive: true, force: true });
});

describe('scripts/ci-public.sh against a temp System-gaming-public.git bare repo', () => {
  test('refuses a clone whose origin does not name System-gaming-public without touching it', () => {
    const res = runCiPublic([], otherCloneDir);
    expect(res.exitCode).toBe(1);
    expect(res.stderr).toContain('System-gaming-public');
    expect(pathExists(join(otherCloneDir, 'keep-me.txt'))).toBe(true);
    expect(pathExists(join(otherCloneDir, '.git', 'ci-public.lock'))).toBe(false);
  });

  test('send commits one Copy of <tree> and cleans up its lock', () => {
    const beforeCount = Number(runGit(bareDir, 'rev-list', '--count', 'main'));
    const res = runCiPublic([], cloneDir);
    expect(res.exitCode, res.stderr).toBe(0);
    expect(res.stdout).toContain(`commit ${headCommit}`);
    expect(res.stdout).toContain(`tree   ${headTree}`);
    expect(Number(runGit(bareDir, 'rev-list', '--count', 'main'))).toBe(beforeCount + 1);
    expect(runGit(bareDir, 'log', '-1', '--format=%s', 'main')).toBe(`Copy of ${headTree}`);
    expect(readFileSync(join(cloneDir, 'notes.txt'), 'utf8')).toBe('hello bar world\n');
    expect(pathExists(join(cloneDir, '.private'))).toBe(false);
    expect(runGit(cloneDir, 'status', '--porcelain')).toBe('');
    expect(pathExists(join(cloneDir, '.git', 'ci-public.lock'))).toBe(false);
  }, 15_000);

  test('running again without rerun pushes nothing and says the public copy already holds the tree', () => {
    const beforeSha = runGit(bareDir, 'rev-parse', 'main');
    const res = runCiPublic([], cloneDir);
    expect(res.exitCode, res.stderr).toBe(0);
    expect(res.stderr).toContain('The public copy already holds this tree');
    expect(res.stderr).toContain('sh scripts/ci-public.sh rerun');
    expect(res.stdout).toContain(`commit ${headCommit}`);
    expect(runGit(bareDir, 'rev-parse', 'main')).toBe(beforeSha);
  }, 15_000);

  test('rerun adds an empty Copy of <tree> commit when the tree already matches', () => {
    const beforeSha = runGit(bareDir, 'rev-parse', 'main');
    const beforeTree = runGit(bareDir, 'rev-parse', 'main^{tree}');
    const res = runCiPublic(['rerun'], cloneDir);
    expect(res.exitCode, res.stderr).toBe(0);
    const afterSha = runGit(bareDir, 'rev-parse', 'main');
    expect(afterSha).not.toBe(beforeSha);
    expect(runGit(bareDir, 'rev-parse', 'main^')).toBe(beforeSha);
    expect(runGit(bareDir, 'rev-parse', 'main^{tree}')).toBe(beforeTree);
    expect(runGit(bareDir, 'log', '-1', '--format=%s', 'main')).toBe(`Copy of ${headTree}`);
  }, 15_000);

  test('a refused push resets and recopies, ending with one correct commit and a clean clone', () => {
    const hookPath = join(bareDir, 'hooks', 'pre-receive');
    const sentinel = join(bareDir, 'reject-once');
    const dirtyMarker = join(cloneDir, 'stale-untracked.tmp');
    writeFileSync(sentinel, '1\n');
    writeFileSync(
      hookPath,
      [
        '#!/bin/sh',
        `if [ -f "${sentinel}" ]; then`,
        `  rm -f "${sentinel}"`,
        `  printf 'dirty\\n' > "${dirtyMarker}"`,
        '  echo "remote: [rejected] main -> main (non-fast-forward)" >&2',
        '  exit 1',
        'fi',
        'exit 0',
        '',
      ].join('\n'),
    );
    expect(Bun.spawnSync(['chmod', '+x', hookPath]).exitCode).toBe(0);

    const beforeCount = Number(runGit(bareDir, 'rev-list', '--count', 'main'));
    try {
      const res = runCiPublic(['rerun'], cloneDir);
      expect(res.exitCode, res.stderr).toBe(0);
      expect(res.stderr).toContain('retrying (1/3)');
      expect(pathExists(sentinel)).toBe(false);
      expect(pathExists(dirtyMarker)).toBe(false);
      expect(Number(runGit(bareDir, 'rev-list', '--count', 'main'))).toBe(beforeCount + 1);
      expect(runGit(bareDir, 'log', '-1', '--format=%s', 'main')).toBe(`Copy of ${headTree}`);
      expect(runGit(cloneDir, 'status', '--porcelain')).toBe('');
      expect(runGit(cloneDir, 'rev-parse', 'HEAD')).toBe(runGit(bareDir, 'rev-parse', 'main'));
    } finally {
      rmSync(hookPath, { force: true });
      rmSync(sentinel, { force: true });
      rmSync(dirtyMarker, { force: true });
    }
  }, 15_000);

  test('a dead-pid lock is stolen and cleaned up on exit', () => {
    const dead = Bun.spawnSync(['sh', '-c', 'echo $$'], { env: cleanGitEnv() });
    const deadPid = dead.stdout.toString().trim();
    expect(deadPid).toMatch(/^\d+$/);
    const lockDir = join(cloneDir, '.git', 'ci-public.lock');
    mkdirSync(lockDir, { recursive: true });
    writeFileSync(join(lockDir, 'pid'), `${deadPid}\n`);

    const res = runCiPublic([], cloneDir);
    expect(res.exitCode, res.stderr).toBe(0);
    expect(res.stderr).toContain(`removing stale lock from dead pid ${deadPid}`);
    expect(pathExists(lockDir)).toBe(false);
    expect(pathExists(`${lockDir}.steal`)).toBe(false);
  }, 15_000);

  test('a live-pid lock owned by another process times out and the trap leaves that lock alone', () => {
    const sleeper = spawn('sleep', ['30'], { env: cleanGitEnv(), stdio: 'ignore' });
    const sleeperPid = sleeper.pid;
    expect(sleeperPid).toBeDefined();
    const lockDir = join(cloneDir, '.git', 'ci-public.lock');
    const pidFile = join(lockDir, 'pid');
    mkdirSync(lockDir, { recursive: true });
    writeFileSync(pidFile, `${sleeperPid}\n`);

    try {
      const res = runCiPublic([], cloneDir, { CI_PUBLIC_LOCK_WAIT_S: '1' });
      expect(res.exitCode).toBe(1);
      expect(res.stderr).toContain(`timed out after 1s waiting for lock ${lockDir}`);
      expect(res.stderr).toContain(`held by pid ${sleeperPid}`);
      expect(res.stderr).toContain(`rm -rf "${lockDir}" "${lockDir}.steal"`);
      // Trap must not remove another process's lock.
      expect(pathExists(lockDir)).toBe(true);
      expect(readFileSync(pidFile, 'utf8').trim()).toBe(String(sleeperPid));
    } finally {
      try { process.kill(sleeperPid!, 'SIGTERM'); } catch { /* already exited */ }
      rmSync(lockDir, { recursive: true, force: true });
    }
  }, 15_000);
});
