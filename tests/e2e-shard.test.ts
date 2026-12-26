// Partition and balance invariants for scripts/e2e-shard.ts and tests/e2e-timings.json.
import { describe, expect, test } from 'bun:test';
import {
  DEFAULT_E2E_DIR,
  DEFAULT_TIMINGS_PATH,
  discoverE2eFiles,
  loadTimings,
  medianDuration,
  parseShardSpec,
  shardFiles,
  shardMakespans,
  shardTotals,
} from '../scripts/e2e-shard.ts';

describe('e2e shard allocator', () => {
  test('parseShardSpec accepts 1..total and rejects invalid specs', () => {
    expect(parseShardSpec('1/12')).toEqual({ index: 1, total: 12 });
    expect(parseShardSpec('12/12')).toEqual({ index: 12, total: 12 });
    for (const bad of ['', '0/12', '13/12', '1/0', 'abc', '1/2/3', '-1/4']) {
      expect(() => parseShardSpec(bad), bad).toThrow();
    }
  });

  test('shards 1/12 to 12/12 cover every non-feel tests/e2e/*.e2e.ts file exactly once and exclude feel.e2e.ts', () => {
    const files = discoverE2eFiles(DEFAULT_E2E_DIR, true);
    const allFiles = discoverE2eFiles(DEFAULT_E2E_DIR, false);
    const timings = loadTimings(DEFAULT_TIMINGS_PATH);

    expect(files).not.toContain('feel.e2e.ts');
    expect(allFiles).toContain('feel.e2e.ts');
    expect(allFiles.length).toBe(files.length + 1);

    const shards = shardFiles(files, timings, 12);
    expect(shards).toHaveLength(12);

    const assigned = shards.flat();
    expect(assigned).toHaveLength(files.length);
    expect(new Set(assigned).size).toBe(files.length);
    expect([...assigned].sort((a, b) => a.localeCompare(b))).toEqual(files);

    const spans = shardMakespans(shards, timings);
    const min = Math.min(...spans);
    const max = Math.max(...spans);
    expect(max - min, `shard 2w makespans ${spans.join(', ')}`).toBeLessThan(60);
  });

  test('tests/e2e-timings.json parses cleanly with positive durations', () => {
    const timings = loadTimings(DEFAULT_TIMINGS_PATH);
    const entries = Object.entries(timings);
    expect(entries.length).toBeGreaterThan(0);
    for (const [name, sec] of entries) {
      expect(name.endsWith('.e2e.ts'), name).toBe(true);
      expect(Number.isFinite(sec) && sec > 0, `${name}: ${sec}`).toBe(true);
    }
  });

  test('every live non-feel browser test file has a row in tests/e2e-timings.json', () => {
    const files = discoverE2eFiles(DEFAULT_E2E_DIR, true);
    const timings = loadTimings(DEFAULT_TIMINGS_PATH);
    const missing = files.filter(f => !(f in timings));
    expect(missing, "Add a row to tests/e2e-timings.json with each file's seconds from `bunx playwright test <file> --workers=1`").toEqual([]);
  });

  test('unknown new e2e files are assigned using the median duration and never dropped', () => {
    const timings = { 'a.e2e.ts': 100, 'b.e2e.ts': 40, 'c.e2e.ts': 10 };
    expect(medianDuration(timings)).toBe(40);

    const files = ['a.e2e.ts', 'b.e2e.ts', 'c.e2e.ts', 'brand-new.e2e.ts'];
    const shards = shardFiles(files, timings, 2);
    const flat = shards.flat();
    expect(flat).toContain('brand-new.e2e.ts');
    expect(flat.sort()).toEqual([...files].sort());
    // a(100) -> shard 0; b(40) -> shard 1; brand-new(40 median) -> shard 1 (80); c(10) -> shard 1 (90)
    expect(shardTotals(shards, timings)).toEqual([100, 90]);
  });

  test('CLI --list across shards 1/12..12/12 matches the live non-feel files', () => {
    const expected = discoverE2eFiles(DEFAULT_E2E_DIR, true).map(f => `${DEFAULT_E2E_DIR}/${f}`);
    const seen: string[] = [];
    for (let i = 1; i <= 12; i++) {
      const res = Bun.spawnSync([process.execPath, 'scripts/e2e-shard.ts', `--shard=${i}/12`, '--list'], {
        env: { ...process.env, E2E_FEEL: 'skip' },
      });
      expect(res.exitCode, res.stderr.toString()).toBe(0);
      const lines = res.stdout.toString().trim().split('\n').filter(Boolean);
      expect(lines.length).toBeGreaterThan(0);
      seen.push(...lines);
    }
    expect(seen).toHaveLength(expected.length);
    expect(new Set(seen).size).toBe(expected.length);
    expect([...seen].sort((a, b) => a.localeCompare(b))).toEqual(expected);
  });
});
