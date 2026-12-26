// Tests for scripts/suite-lock.sh and its wiring in package.json.
// Kept out of tests/ci-run.test.ts so the shots-write-only lint allows reading package.json and scripts/suite-lock.sh.
import { describe, expect, test } from 'bun:test';
import { rmSync } from 'node:fs';
import { SUITE_LOCK, SUITE_LOCK_WRAPPER, UNIT } from '../scripts/ci-run.ts';

const LOCK_PREFIX = SUITE_LOCK_WRAPPER.join(' ');
const LOCKED_UNIT = `${LOCK_PREFIX} ${UNIT.join(' ')}`;

describe('suite-lock wrapper', () => {
  test('package.json pins scripts.test and scripts.e2e to the suite-lock wrapper and UNIT flags', async () => {
    const pkg = JSON.parse(await Bun.file('package.json').text()) as { scripts: Record<string, string> };
    expect(pkg.scripts.test).toContain(LOCK_PREFIX);
    expect(pkg.scripts.test).toContain(UNIT.join(' '));
    expect(pkg.scripts.test).toContain(LOCKED_UNIT);
    expect(pkg.scripts.e2e).toContain(LOCK_PREFIX);
    const lockScript = await Bun.file('scripts/suite-lock.sh').text();
    expect(lockScript).toContain(SUITE_LOCK);
  });

  test('scripts/suite-lock.sh passes exit codes through, warns when held, and runs directly without flock', async () => {
    const tmpLock = `/tmp/sg-suite-lock-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.lock`;
    try {
      // Unlocked: exit code passes through without warning.
      const ok = Bun.spawnSync([...SUITE_LOCK_WRAPPER, process.execPath, '-e', 'process.exit(0)'], {
        env: { ...process.env, SG_SUITE_LOCK: tmpLock },
      });
      expect(ok.exitCode).toBe(0);
      expect(ok.stderr.toString()).toBe('');

      const fail = Bun.spawnSync([...SUITE_LOCK_WRAPPER, process.execPath, '-e', 'process.exit(17)'], {
        env: { ...process.env, SG_SUITE_LOCK: tmpLock },
      });
      expect(fail.exitCode).toBe(17);
      expect(fail.stderr.toString()).toBe('');

      // Missing flock (empty PATH): runs command directly and passes exit code through.
      const noFlock = Bun.spawnSync(['/bin/sh', 'scripts/suite-lock.sh', process.execPath, '-e', 'process.exit(9)'], {
        env: { PATH: '', SG_SUITE_LOCK: tmpLock },
      });
      expect(noFlock.exitCode).toBe(9);
      expect(noFlock.stderr.toString()).toBe('');

      // Held lock: prints one waiting line to stderr, waits until holder exits, then runs and returns its exit code.
      const holder = Bun.spawn(
        ['/bin/sh', '-c', 'exec 9>>"$1"; flock 9; echo locked; sleep 2', '_', tmpLock],
        { stdout: 'pipe', stderr: 'pipe' },
      );
      try {
        const reader = holder.stdout.getReader();
        let seen = '';
        while (!seen.includes('locked')) {
          const chunk = await reader.read();
          if (chunk.done) break;
          seen += new TextDecoder().decode(chunk.value);
        }
        reader.releaseLock();
        expect(seen).toContain('locked');

        const waiter = Bun.spawn([...SUITE_LOCK_WRAPPER, process.execPath, '-e', 'process.exit(5)'], {
          env: { ...process.env, SG_SUITE_LOCK: tmpLock },
          stdout: 'pipe',
          stderr: 'pipe',
        });
        const errReader = waiter.stderr.getReader();
        let errText = '';
        while (true) {
          const chunk = await errReader.read();
          if (chunk.done) break;
          errText += new TextDecoder().decode(chunk.value);
        }
        errReader.releaseLock();
        expect(await waiter.exited).toBe(5);
        expect(errText.trim()).toBe(`another full suite holds ${tmpLock}; waiting`);
      } finally {
        await holder.exited;
      }
    } finally {
      rmSync(tmpLock, { force: true });
    }
  });
});
