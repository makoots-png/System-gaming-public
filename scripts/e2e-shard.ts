// Time-balanced shard runner for Playwright browser tests in public CI.
// Scans tests/e2e/*.e2e.ts dynamically (skipping feel.e2e.ts when E2E_FEEL=skip), balances files across shards
// by per-file seconds from tests/e2e-timings.json (unknown new files default to the median so none are dropped),
// and spawns `bunx playwright test` on the selected shard's files.
import { readdirSync, readFileSync } from 'node:fs';

export const DEFAULT_E2E_DIR = 'tests/e2e';
export const DEFAULT_TIMINGS_PATH = 'tests/e2e-timings.json';

export type ShardSpec = { readonly index: number; readonly total: number };
export type TimingsMap = Readonly<Record<string, number>>;

/** Parses `--shard=N/M` where 1 <= N <= M. */
export function parseShardSpec(spec: string): ShardSpec {
  const m = /^(\d+)\/(\d+)$/.exec(spec.trim());
  if (!m) throw new Error(`Invalid shard spec "${spec}": expected N/M (for example 1/12).`);
  const index = Number(m[1]);
  const total = Number(m[2]);
  if (!Number.isInteger(index) || !Number.isInteger(total) || total < 1 || index < 1 || index > total) {
    throw new Error(`Invalid shard spec "${spec}": shard index must be between 1 and total.`);
  }
  return { index, total };
}

/** Median of positive finite durations in `timings` (30 s fallback when empty). */
export function medianDuration(timings: TimingsMap): number {
  const vals = Object.values(timings).filter(v => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  if (vals.length === 0) return 30;
  const mid = Math.floor(vals.length / 2);
  return vals.length % 2 === 1 ? vals[mid]! : (vals[mid - 1]! + vals[mid]!) / 2;
}

/** Duration weight (seconds) for one file, falling back to `fallback` when unknown or invalid. */
export function weightOf(file: string, timings: TimingsMap, fallback: number): number {
  const v = timings[file];
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : fallback;
}

/** Discovers all `.e2e.ts` test files under `dir`, excluding `feel.e2e.ts` when `skipFeel` is true. */
export function discoverE2eFiles(dir = DEFAULT_E2E_DIR, skipFeel = true): string[] {
  return readdirSync(dir)
    .filter(f => f.endsWith('.e2e.ts') && (!skipFeel || f !== 'feel.e2e.ts'))
    .sort((a, b) => a.localeCompare(b));
}

/**
 * Simulates Playwright's 2-worker alphabetical file execution order for one shard and returns its estimated wall time (s).
 * Playwright sorts matched test files alphabetically before handing them to workers, so a slow file late in the alphabet
 * can start after earlier files if packed into the same shard.
 */
export function shardMakespan(files: readonly string[], timings: TimingsMap, workers = 2, fallback = medianDuration(timings)): number {
  const ordered = [...files].sort((a, b) => a.localeCompare(b));
  const lanes = Array.from({ length: Math.max(1, workers) }, () => 0);
  for (const file of ordered) {
    let best = 0;
    for (let i = 1; i < lanes.length; i++) {
      if (lanes[i]! < lanes[best]!) best = i;
    }
    lanes[best] = lanes[best]! + weightOf(file, timings, fallback);
  }
  return Number(Math.max(...lanes).toFixed(1));
}

/**
 * Greedy Longest Processing Time (LPT) partition of `files` across `total` shards, minimizing each shard's
 * alphabetical `workers`-worker makespan (tie-breaking by single-worker sum, then shard index).
 * Every input file appears in exactly one shard; unknown files default to the median duration.
 */
export function shardFiles(files: readonly string[], timings: TimingsMap, total: number, workers = 2): string[][] {
  if (!Number.isInteger(total) || total < 1) throw new Error(`Invalid shard total: ${total}`);
  const fallback = medianDuration(timings);
  const weighted = files.map(file => ({ file, weight: weightOf(file, timings, fallback) }));
  weighted.sort((a, b) => (b.weight !== a.weight ? b.weight - a.weight : a.file.localeCompare(b.file)));

  const buckets = Array.from({ length: total }, () => ({ total: 0, files: [] as string[] }));
  for (const item of weighted) {
    let best = 0;
    let bestSpan = Infinity;
    let bestTotal = Infinity;
    for (let i = 0; i < buckets.length; i++) {
      const candidateSpan = shardMakespan([...buckets[i]!.files, item.file], timings, workers, fallback);
      const candidateTotal = buckets[i]!.total + item.weight;
      if (candidateSpan < bestSpan - 1e-6 || (Math.abs(candidateSpan - bestSpan) <= 1e-6 && candidateTotal < bestTotal)) {
        best = i;
        bestSpan = candidateSpan;
        bestTotal = candidateTotal;
      }
    }
    buckets[best]!.files.push(item.file);
    buckets[best]!.total += item.weight;
  }
  return buckets.map(b => b.files);
}

/** Estimated single-worker total seconds for each shard from `timings` (unknown files use the median). */
export function shardTotals(shards: readonly (readonly string[])[], timings: TimingsMap): number[] {
  const fallback = medianDuration(timings);
  return shards.map(shard => Number(shard.reduce((sum, f) => sum + weightOf(f, timings, fallback), 0).toFixed(1)));
}

/** Estimated `workers`-worker alphabetical wall seconds for each shard from `timings`. */
export function shardMakespans(shards: readonly (readonly string[])[], timings: TimingsMap, workers = 2): number[] {
  const fallback = medianDuration(timings);
  return shards.map(shard => shardMakespan(shard, timings, workers, fallback));
}

/** Reads a JSON timings file into a numeric map. */
export function loadTimings(path = DEFAULT_TIMINGS_PATH): TimingsMap {
  const raw: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`Invalid timings file ${path}: expected a JSON object.`);
  }
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) out[k] = v;
  }
  return out;
}

if (import.meta.main) {
  let shardArg = '';
  let listOnly = false;
  let timingsPath = DEFAULT_TIMINGS_PATH;
  const extraArgs: string[] = [];

  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith('--shard=')) shardArg = arg.slice('--shard='.length);
    else if (arg === '--list') listOnly = true;
    else if (arg.startsWith('--timings=')) timingsPath = arg.slice('--timings='.length);
    else extraArgs.push(arg);
  }

  if (!shardArg) {
    console.error('usage: bun scripts/e2e-shard.ts --shard=N/M [--list] [--timings=path] [playwright args...]');
    process.exit(2);
  }

  const { index, total } = parseShardSpec(shardArg);
  const skipFeel = process.env.E2E_FEEL === 'skip';
  const files = discoverE2eFiles(DEFAULT_E2E_DIR, skipFeel);
  const timings = loadTimings(timingsPath);
  const shards = shardFiles(files, timings, total);
  const selected = shards[index - 1] ?? [];
  const paths = selected.map(f => `${DEFAULT_E2E_DIR}/${f}`);

  if (listOnly) {
    for (const p of paths) console.log(p);
    process.exit(0);
  }

  const est = shardTotals(shards, timings)[index - 1] ?? 0;
  const span = shardMakespan(selected, timings);
  console.log(`e2e-shard ${index}/${total}: ${paths.length} files (~${est}s 1w, ~${span}s 2w)`);
  if (paths.length === 0) process.exit(0);

  const proc = Bun.spawn(['bunx', 'playwright', 'test', ...paths, ...extraArgs], {
    stdout: 'inherit',
    stderr: 'inherit',
    env: process.env,
  });
  process.exit(await proc.exited);
}
