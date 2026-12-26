// golden.ts: CLI runner for `bun run golden`.
// Runs the unit/model tests and designated browser tests for all golden paths, or for selected IDs (e.g. `bun run golden GP-04`).
// Subcommands & flags: `pin` (recompute GOLDEN_MACHINE_PINS in scripts/golden-paths.ts), --unit, --browser, --list, --dry.

import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  GOLDEN_PATH_IDS,
  KNOWN_GOLDEN_BUGS,
  goldenMachineNames,
  goldenPathById,
  playwrightArgsFor,
  unitTestsFor,
  type GoldenPathId,
} from './golden-paths.ts';
import { MACHINES, alphabetPin, build, machineAlphabet } from './statecharts.ts';

export type GoldenMode = 'both' | 'unit' | 'browser';

export type ParsedGoldenArgs =
  | { readonly ok: true; readonly list: boolean; readonly dry: boolean; readonly pin: boolean; readonly mode: GoldenMode; readonly ids: readonly GoldenPathId[] }
  | { readonly ok: false; readonly error: string };

export type GoldenStep = {
  readonly name: string;
  readonly cmd: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
};

export const GOLDEN_E2E_PORT = '3218';
export const DEFAULT_CHROMIUM = '/opt/google/chrome/chrome';

function defaultChromiumPath(): string | null {
  try {
    return statSync(DEFAULT_CHROMIUM).isDirectory() ? null : DEFAULT_CHROMIUM;
  } catch {
    return null;
  }
}

/** Parses CLI arguments passed to `scripts/golden.ts`. Pure. */
export function parseGoldenArgs(argv: readonly string[]): ParsedGoldenArgs {
  let list = false;
  let dry = false;
  let pin = false;
  let wantUnit = false;
  let wantBrowser = false;
  const ids: GoldenPathId[] = [];
  const seen = new Set<GoldenPathId>();

  for (const arg of argv) {
    if (arg === 'pin') { pin = true; continue; }
    if (arg === '--list') { list = true; continue; }
    if (arg === '--dry') { dry = true; continue; }
    if (arg === '--unit') { wantUnit = true; continue; }
    if (arg === '--browser') { wantBrowser = true; continue; }
    if (arg.startsWith('-')) {
      return { ok: false, error: `Unknown flag "${arg}". Use pin, --unit, --browser, --list, --dry, or golden path IDs (${GOLDEN_PATH_IDS.join(', ')}).` };
    }
    const normalized = arg.toUpperCase();
    const row = goldenPathById(normalized);
    if (!row) {
      return { ok: false, error: `Unknown golden path "${arg}". Valid IDs: ${GOLDEN_PATH_IDS.join(', ')}.` };
    }
    if (!seen.has(row.id)) {
      seen.add(row.id);
      ids.push(row.id);
    }
  }

  const mode: GoldenMode = wantUnit && !wantBrowser
    ? 'unit'
    : wantBrowser && !wantUnit
      ? 'browser'
      : 'both';
  return { ok: true, list, dry, pin, mode, ids: ids.length > 0 ? ids : [...GOLDEN_PATH_IDS] };
}

/** Builds the ordered unit and designated browser steps for `ids` and `mode`. Pure when `defaultChromium` is passed. */
export function goldenSteps(
  ids: readonly GoldenPathId[],
  mode: GoldenMode,
  env: Readonly<Record<string, string | undefined>> = {},
  defaultChromium: string | null = defaultChromiumPath(),
): GoldenStep[] {
  const steps: GoldenStep[] = [];
  if (mode === 'both' || mode === 'unit') {
    const unitFiles = ['tests/guards.test.ts', ...unitTestsFor(ids)];
    const uniqueUnits = [...new Set(unitFiles)];
    steps.push({
      name: `golden unit and model tests (${ids.join(', ')})`,
      cmd: ['bun', 'test', '--parallel=8', '--timeout=60000', ...uniqueUnits],
    });
  }
  if (mode === 'both' || mode === 'browser') {
    const pw = playwrightArgsFor(ids);
    if (pw) {
      const port = env.E2E_PORT || GOLDEN_E2E_PORT;
      const browserEnv: Record<string, string> = { E2E_PORT: port, E2E_FEEL: 'skip' };
      const chromium = env.E2E_CHROMIUM || defaultChromium;
      if (chromium) browserEnv.E2E_CHROMIUM = chromium;
      steps.push({
        name: `golden designated browser tests (${ids.join(', ')})`,
        cmd: ['bunx', 'playwright', 'test', ...pw.files, '-g', pw.grep],
        env: browserEnv,
      });
    }
  }
  return steps;
}

function printList(ids: readonly GoldenPathId[]): void {
  console.log('Golden paths:');
  for (const id of ids) {
    const p = goldenPathById(id)!;
    console.log(`  ${p.id}  ${p.title} [${p.writes}] (${p.e2e.length} e2e, ${p.unitTests.length} unit, ${p.machines.length} machines)`);
    for (const t of p.e2e) console.log(`         e2e: ${t.file} :: ${t.title}`);
  }
  if (KNOWN_GOLDEN_BUGS.length > 0) {
    console.log('\nKnown open golden-path bugs:');
    for (const b of KNOWN_GOLDEN_BUGS) {
      console.log(`  ${b.path} [${b.id}] ${b.summary}`);
      console.log(`         test: ${b.test.file} :: ${b.test.title}`);
    }
  }
}

/** Formats the `GOLDEN_MACHINE_PINS` object literal for `scripts/golden-paths.ts`. Pure. */
export function formatGoldenPins(pins: Readonly<Record<string, string>>): string {
  const entries = Object.keys(pins).sort().map(name => `  ${JSON.stringify(name)}: '${pins[name]}',`);
  return `export const GOLDEN_MACHINE_PINS: Readonly<Record<string, string>> = {\n${entries.join('\n')}\n};`;
}

/** Computes fresh alphabet pins for every golden machine in `GOLDEN_PATHS` from live reducers. */
export function computeGoldenPins(): Record<string, string> {
  const names = new Set(goldenMachineNames());
  const selected = MACHINES.filter(m => names.has(m.name));
  const built = build(selected);
  const pins: Record<string, string> = {};
  for (const entry of built) {
    pins[entry.machine.name] = alphabetPin(machineAlphabet(entry));
  }
  return pins;
}

const GOLDEN_PATHS_FILE = join(import.meta.dir, 'golden-paths.ts');
const PINS_BLOCK_RE = /export const GOLDEN_MACHINE_PINS: Readonly<Record<string, string>> = \{[\s\S]*?\n\};/;

async function runPin(dry: boolean): Promise<void> {
  const pins = computeGoldenPins();
  const block = formatGoldenPins(pins);
  if (dry) {
    console.log(block);
    return;
  }
  const src = readFileSync(GOLDEN_PATHS_FILE, 'utf8');
  if (!PINS_BLOCK_RE.test(src)) {
    console.error(`Could not locate GOLDEN_MACHINE_PINS block in ${GOLDEN_PATHS_FILE}`);
    process.exit(1);
  }
  const next = src.replace(PINS_BLOCK_RE, block);
  await Bun.write(GOLDEN_PATHS_FILE, next);
  console.log(`Pinned ${Object.keys(pins).length} golden machine alphabets in scripts/golden-paths.ts`);
}

async function main(): Promise<void> {
  const parsed = parseGoldenArgs(process.argv.slice(2));
  if (!parsed.ok) {
    console.error(parsed.error);
    process.exit(1);
  }
  if (parsed.pin) {
    await runPin(parsed.dry);
    process.exit(0);
  }
  if (parsed.list) {
    printList(parsed.ids);
    process.exit(0);
  }
  const steps = goldenSteps(parsed.ids, parsed.mode, process.env);
  if (parsed.dry) {
    for (const s of steps) console.log(`== ${s.name}: ${s.cmd.join(' ')}`);
    process.exit(0);
  }
  for (const s of steps) {
    console.log(`\n== ${s.name}: ${s.cmd.join(' ')}`);
    const env = s.env ? { ...process.env, ...s.env } : process.env;
    const code = await Bun.spawn([...s.cmd], { stdout: 'inherit', stderr: 'inherit', env }).exited;
    if (code !== 0) {
      console.error(`\nGolden check failed at: ${s.name}`);
      process.exit(code);
    }
  }
  console.log('\nGolden paths passed');
}

if (import.meta.main) {
  await main();
}
