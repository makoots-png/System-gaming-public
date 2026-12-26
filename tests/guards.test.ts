// guards.test.ts: enforces the golden path registry (scripts/golden-paths.ts), the dated skip list (tests/skips.tsv),
// the comment suppression ban, and the agent-only no-bypass hook (.claude/hooks/no-bypass.py).
// Stays unit-only in scripts/ci-plan.ts (pinned by tests/ci-plan.test.ts).
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  GOLDEN_MACHINE_PINS,
  GOLDEN_PATHS,
  GOLDEN_PATH_IDS,
  KNOWN_GOLDEN_BUGS,
  designatedE2eFor,
  escapeRegex,
  goldenMachineNames,
  playwrightArgsFor,
  touchedGoldenPaths,
} from '../scripts/golden-paths.ts';
import { DEFAULT_CHROMIUM, goldenSteps, parseGoldenArgs } from '../scripts/golden.ts';
import { lex } from '../scripts/deps.ts';
import { MACHINES } from '../scripts/statecharts.ts';

const ROOT = join(import.meta.dir, '..');

type CommentSpan = { readonly line: number; readonly text: string };
type SkipHit = { readonly file: string; readonly line: number; readonly kind: string; readonly title: string };
type SkipRow = { readonly file: string; readonly title: string; readonly reason: string; readonly date: string; readonly line: number };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Uses scripts/deps.ts `lex()` to extract (1) real comment spans and (2) code skeleton with comments/strings/regexes blanked. */
function scanSource(source: string): { comments: CommentSpan[]; codeOnly: string } {
  const { code, skel } = lex(source);
  const comments: CommentSpan[] = [];
  let line = 1;
  let i = 0;
  const n = source.length;

  while (i < n) {
    if (source[i] === '\n') {
      line++;
      i++;
      continue;
    }
    // lex() blanks only comments in `code`, so every diff starts at `//` or `/*`.
    if (code[i] !== source[i]) {
      const start = i;
      const startLine = line;
      if (source[i] === '/' && source[i + 1] === '/') {
        const nl = source.indexOf('\n', i);
        i = nl < 0 ? n : nl;
      } else if (source[i] === '/' && source[i + 1] === '*') {
        const end = source.indexOf('*/', i + 2);
        const to = end < 0 ? n : end + 2;
        for (let k = i; k < to; k++) if (source[k] === '\n') line++;
        i = to;
      } else {
        i++;
      }
      comments.push({ line: startLine, text: source.slice(start, i) });
      continue;
    }
    i++;
  }

  return { comments, codeOnly: skel };
}

function unescapeJsString(raw: string): string {
  return raw.replace(/\\(['"`\\])/g, '$1');
}

function lineAt(source: string, index: number): number {
  let ln = 1;
  for (let i = 0; i < index; i++) if (source[i] === '\n') ln++;
  return ln;
}

/** Finds every skip/focus/conditional-skip/failing occurrence in real code (never comments/strings). */
function findSkips(file: string, source: string): SkipHit[] {
  const { codeOnly } = scanSource(source);
  const re = /\b(?:(?:test|describe|it)\.(skipIf|todoIf|if|skip|only|fixme|todo|failing|fail)|(xit|xtest|xdescribe))\b/g;
  const lines = source.split('\n');
  const hits: SkipHit[] = [];

  for (const m of codeOnly.matchAll(re)) {
    const idx = m.index!;
    const kind = (m[1] ?? m[2])!;
    const line = lineAt(source, idx);
    const tail = source.slice(idx + m[0].length);

    let title = '';
    if (kind === 'skipIf' || kind === 'todoIf' || kind === 'if') {
      const callMatch = /^\s*\([^)]*\)\s*\(\s*(['"`])((?:\\.|(?!\1)[\s\S])*?)\1/.exec(tail);
      title = callMatch ? unescapeJsString(callMatch[2]!) : (lines[line - 1] ?? '').trim();
    } else {
      const callMatch = /^\s*\(\s*(['"`])((?:\\.|(?!\1)[\s\S])*?)\1/.exec(tail);
      title = callMatch ? unescapeJsString(callMatch[2]!) : (lines[line - 1] ?? '').trim();
    }
    hits.push({ file, line, kind, title });
  }
  return hits;
}

/** Parses tests/skips.tsv rows (`file\ttitle\treason\tYYYY-MM-DD`). */
function parseSkipsTsv(text: string): { rows: SkipRow[]; errors: string[] } {
  const rows: SkipRow[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  const lines = text.split('\n');

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const cols = raw.split('\t');
    if (cols.length !== 4) {
      errors.push(`tests/skips.tsv:${i + 1}: expected 4 tab-separated columns (file, title, reason, date), got ${cols.length}`);
      continue;
    }
    const [file, title, reason, date] = cols.map(c => c.trim()) as [string, string, string, string];
    if (!file || !title || !reason) {
      errors.push(`tests/skips.tsv:${i + 1}: file, title, and reason must be non-empty`);
      continue;
    }
    if (!DATE_RE.test(date)) {
      errors.push(`tests/skips.tsv:${i + 1}: date "${date}" must be YYYY-MM-DD`);
      continue;
    }
    const key = `${file}\0${title}`;
    if (seen.has(key)) {
      errors.push(`tests/skips.tsv:${i + 1}: duplicate skip row for ${file} :: ${title}`);
      continue;
    }
    seen.add(key);
    rows.push({ file, title, reason, date, line: i + 1 });
  }
  return { rows, errors };
}

const BANNED_SUPPRESS = /@(?:ts-ignore|ts-nocheck)\b|\b(?:eslint-disable|biome-ignore)\b/;
const EXPECT_ERROR = /@ts-expect-error\b(.*)$/;

/** Checks all real comments in `source` for forbidden suppressions. */
function findSuppressions(file: string, source: string): string[] {
  const { comments } = scanSource(source);
  const isUnitTest = /^tests\/[^/]+\.test\.ts$/.test(file);
  const hits: string[] = [];

  for (const c of comments) {
    for (const part of c.text.split('\n')) {
      if (BANNED_SUPPRESS.test(part)) {
        hits.push(`${file}:${c.line}: forbidden suppression comment (${part.trim()})`);
        continue;
      }
      const m = EXPECT_ERROR.exec(part);
      if (m) {
        const trailing = m[1]!.replace(/\*\/\s*$/, '').trim();
        if (!isUnitTest) {
          hits.push(`${file}:${c.line}: @ts-expect-error is allowed only in tests/*.test.ts with a trailing reason`);
        } else if (!trailing) {
          hits.push(`${file}:${c.line}: @ts-expect-error in ${file} needs a trailing reason comment on the same line`);
        }
      }
    }
  }
  return hits;
}

function pathExists(absPath: string): boolean {
  try {
    statSync(absPath);
    return true;
  } catch {
    return false;
  }
}

function collectFiles(relDir: string, exts: readonly string[]): string[] {
  const absDir = join(ROOT, relDir);
  if (!pathExists(absDir)) return [];
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(join(ROOT, dir))) {
      const rel = `${dir}/${entry}`;
      const st = statSync(join(ROOT, rel));
      if (st.isDirectory()) walk(rel);
      else if (exts.some(ext => rel.endsWith(ext))) out.push(rel);
    }
  };
  walk(relDir);
  return out.sort();
}

describe('golden path registry (scripts/golden-paths.ts)', () => {
  test('every golden path has unique ID, valid store, existing owners/unitTests/e2e/modelled, real MACHINES names, and non-skipped designated E2E titles', () => {
    expect(GOLDEN_PATHS.map(p => p.id)).toEqual([...GOLDEN_PATH_IDS]);
    const machineNames = new Set(MACHINES.map(m => m.name));
    const missing: string[] = [];

    for (const p of GOLDEN_PATHS) {
      if (p.owners.length === 0) missing.push(`${p.id}: owners is empty`);
      if (p.unitTests.length === 0) missing.push(`${p.id}: unitTests is empty`);
      if (p.e2e.length === 0) missing.push(`${p.id}: e2e is empty`);
      if (!['room-store', 'localStorage', 'none'].includes(p.writes)) {
        missing.push(`${p.id}: invalid writes "${p.writes}"`);
      }

      for (const o of p.owners) {
        const abs = join(ROOT, o.endsWith('/') ? o.slice(0, -1) : o);
        if (!pathExists(abs)) missing.push(`${p.id}: owner does not exist: ${o}`);
      }

      for (const mName of p.machines) {
        if (!machineNames.has(mName)) missing.push(`${p.id}: machine not in scripts/statecharts.ts MACHINES: "${mName}"`);
      }

      for (const u of p.unitTests) {
        if (!pathExists(join(ROOT, u))) missing.push(`${p.id}: unitTest does not exist: ${u}`);
      }

      for (const mod of p.modelled) {
        const abs = join(ROOT, mod.file);
        if (!pathExists(abs)) {
          missing.push(`${p.id}: modelled file does not exist: ${mod.file}`);
          continue;
        }
        const text = readFileSync(abs, 'utf8');
        const symRe = new RegExp(`\\b(?:function|const|let)\\s+${escapeRegex(mod.symbol)}\\b`);
        if (!symRe.test(text)) {
          missing.push(`${p.id}: modelled symbol "${mod.symbol}" not declared in ${mod.file}`);
        }
      }

      for (const t of p.e2e) {
        const abs = join(ROOT, t.file);
        if (!pathExists(abs)) {
          missing.push(`${p.id}: designated e2e file does not exist: ${t.file}`);
          continue;
        }
        const text = readFileSync(abs, 'utf8');
        const skipped = findSkips(t.file, text);
        if (skipped.some(s => s.title === t.title || s.title.startsWith(t.title))) {
          missing.push(`${p.id}: designated e2e test is skipped/fixme/todo in ${t.file}: "${t.title}"`);
        }
        // Check that a live `test(` call in the file holds this title (or static prefix for parameterized tests).
        const liveTestRe = /\btest\s*\(\s*(['"`])((?:\\.|(?!\1)[\s\S])*?)\1/g;
        let found = false;
        for (const m of text.matchAll(liveTestRe)) {
          const prefix = text.slice(Math.max(0, m.index! - 1), m.index!);
          if (prefix === '.') continue;
          const actual = unescapeJsString(m[2]!);
          if (actual === t.title || actual.startsWith(`${t.title} (`)) {
            found = true;
            break;
          }
        }
        if (!found) {
          missing.push(`${p.id}: designated e2e title not found in live test() of ${t.file}: "${t.title}"`);
        }
      }
    }

    expect(missing, 'Fix every missing or mismatched golden path entry in scripts/golden-paths.ts').toEqual([]);
  });

  test('every KNOWN_GOLDEN_BUGS entry points to a real golden path and an existing test title', () => {
    const idSet = new Set<string>(GOLDEN_PATH_IDS);
    const issues: string[] = [];

    for (const b of KNOWN_GOLDEN_BUGS) {
      if (!idSet.has(b.path)) issues.push(`known bug ${b.id}: unknown golden path ${b.path}`);
      const abs = join(ROOT, b.test.file);
      if (!pathExists(abs)) {
        issues.push(`known bug ${b.id}: test file missing: ${b.test.file}`);
        continue;
      }
      const text = readFileSync(abs, 'utf8');
      const unescapedText = unescapeJsString(text);
      if (!unescapedText.includes(b.test.title)) {
        issues.push(`known bug ${b.id}: title not found in ${b.test.file}: "${b.test.title}"`);
      }
    }
    expect(issues, 'Update KNOWN_GOLDEN_BUGS in scripts/golden-paths.ts when a known bug is fixed or renamed').toEqual([]);
  });

  test('registry helpers map changed owners to golden paths and escape Playwright grep patterns', () => {
    expect(touchedGoldenPaths(null)).toEqual([]);
    expect(touchedGoldenPaths(['docs/guide/voice.md', 'tests/guards.test.ts'])).toEqual([]);
    expect(touchedGoldenPaths(['src/core/tutorial-gate.ts'])).toEqual(['GP-03']);
    expect(touchedGoldenPaths(['src/core/gates/solo.ts', 'src/views/map.js'])).toEqual(['GP-04', 'GP-06']);
    expect(touchedGoldenPaths(['src/core/combat/rows.ts', 'src/core/registry/abilities.ts'])).toEqual(['GP-05']);
    expect(designatedE2eFor(['GP-05', 'GP-07']).length).toBe(2); // session-whole deduplicated across GP-05 & GP-07
    const pw = playwrightArgsFor(['GP-04']);
    expect(pw).not.toBeNull();
    expect(pw!.files).toEqual(['tests/e2e/solo.e2e.ts']);
    expect(pw!.grep).toContain('\\(a share of a world gate\'s gold\\)');
  });

  test('GOLDEN_MACHINE_PINS covers the exact set of golden machines with 12-hex-char pins', () => {
    const expected = goldenMachineNames();
    expect(Object.keys(GOLDEN_MACHINE_PINS).sort()).toEqual(expected);
    for (const name of expected) {
      expect(GOLDEN_MACHINE_PINS[name], `pin for ${name}`).toMatch(/^[0-9a-f]{12}$/);
    }
  });

  test('scripts/golden.ts CLI parses flags, pin subcommand, path IDs, and builds unit and browser steps', () => {
    expect(parseGoldenArgs([])).toEqual({ ok: true, list: false, dry: false, pin: false, mode: 'both', ids: [...GOLDEN_PATH_IDS] });
    expect(parseGoldenArgs(['pin'])).toEqual({ ok: true, list: false, dry: false, pin: true, mode: 'both', ids: [...GOLDEN_PATH_IDS] });
    expect(parseGoldenArgs(['pin', '--dry'])).toEqual({ ok: true, list: false, dry: true, pin: true, mode: 'both', ids: [...GOLDEN_PATH_IDS] });
    expect(parseGoldenArgs(['gp-04', '--browser', 'GP-04'])).toEqual({ ok: true, list: false, dry: false, pin: false, mode: 'browser', ids: ['GP-04'] });
    expect(parseGoldenArgs(['--unit', 'GP-03'])).toEqual({ ok: true, list: false, dry: false, pin: false, mode: 'unit', ids: ['GP-03'] });
    expect(parseGoldenArgs(['--bad']).ok).toBe(false);
    expect(parseGoldenArgs(['GP-99']).ok).toBe(false);

    const steps = goldenSteps(['GP-03'], 'both', { E2E_PORT: '3721' }, null);
    expect(steps.map(s => s.cmd[0])).toEqual(['bun', 'bunx']);
    expect(steps[0]!.cmd).toEqual(['bun', 'test', '--parallel=8', '--timeout=60000', 'tests/guards.test.ts', 'tests/tutorial-gate.test.ts']);
    expect(steps[1]!.cmd[0]).toBe('bunx');
    expect(steps[1]!.cmd).toContain('tests/e2e/tutorial-gate.e2e.ts');
    expect(steps[1]!.cmd).toContain('-g');
    expect(steps[1]!.env).toEqual({ E2E_PORT: '3721', E2E_FEEL: 'skip' });

    const withDefaultChrome = goldenSteps(['GP-03'], 'browser', { E2E_PORT: '3721' }, DEFAULT_CHROMIUM);
    expect(withDefaultChrome[0]!.env).toEqual({ E2E_PORT: '3721', E2E_FEEL: 'skip', E2E_CHROMIUM: DEFAULT_CHROMIUM });
    const withExplicitChrome = goldenSteps(['GP-03'], 'browser', { E2E_PORT: '3721', E2E_CHROMIUM: '/custom/chrome' }, DEFAULT_CHROMIUM);
    expect(withExplicitChrome[0]!.env).toEqual({ E2E_PORT: '3721', E2E_FEEL: 'skip', E2E_CHROMIUM: '/custom/chrome' });
  });
});

describe('skip ban and tests/skips.tsv', () => {
  test('self-test: skip detector catches skip/only/fixme/todo/if/failing/fail/x* in code and ignores strings/comments', () => {
    const sample = [
      "// test.skip('commented out', () => {});",
      "const msg = \"test.only('inside a string')\";",
      "test.fixme('broken flow', () => {});",
      "describe.skip('suite off', () => {});",
      "test.only('focused', () => {});",
      "it.todo('later');",
      "test.skipIf(!ENV)('conditional', () => {});",
      "test.if(ENV)('if-guarded', () => {});",
      "test.todoIf(ENV)('todo-if-guarded', () => {});",
      "describe.if(ENV)('suite-if', () => {});",
      "test.failing('known-fail', () => {});",
      "test.fail('pw-fail', () => {});",
      "xit('disabled it', () => {});",
      "xtest('disabled test', () => {});",
      "xdescribe('disabled suite', () => {});",
      "const pgOnly = PG ? describe : describe.skip;",
    ].join('\n');
    const hits = findSkips('tests/sample.test.ts', sample);
    expect(hits.map(h => [h.kind, h.title])).toEqual([
      ['fixme', 'broken flow'],
      ['skip', 'suite off'],
      ['only', 'focused'],
      ['todo', 'later'],
      ['skipIf', 'conditional'],
      ['if', 'if-guarded'],
      ['todoIf', 'todo-if-guarded'],
      ['if', 'suite-if'],
      ['failing', 'known-fail'],
      ['fail', 'pw-fail'],
      ['xit', 'disabled it'],
      ['xtest', 'disabled test'],
      ['xdescribe', 'disabled suite'],
      ['skip', 'const pgOnly = PG ? describe : describe.skip;'],
    ]);
  });

  test('every skip/fixme/todo/if/failing/fail/x* in tests/**/*.ts is listed with reason and date in tests/skips.tsv, no .only exists, and no row is stale', () => {
    const tsvPath = join(ROOT, 'tests', 'skips.tsv');
    expect(pathExists(tsvPath), 'Create tests/skips.tsv with header "# file\\ttitle\\treason\\tdate"').toBe(true);
    const { rows, errors } = parseSkipsTsv(readFileSync(tsvPath, 'utf8'));
    expect(errors, 'Fix malformed rows in tests/skips.tsv').toEqual([]);

    const allowed = new Map<string, SkipRow>(rows.map(r => [`${r.file}\0${r.title}`, r]));
    const used = new Set<string>();
    const testFiles = collectFiles('tests', ['.ts']);

    const violations: string[] = [];
    for (const file of testFiles) {
      const hits = findSkips(file, readFileSync(join(ROOT, file), 'utf8'));
      for (const h of hits) {
        if (h.kind === 'only') {
          violations.push(`${h.file}:${h.line}: never commit .only ("${h.title}"); remove .only so the whole file runs`);
          continue;
        }
        const key = `${h.file}\0${h.title}`;
        if (!allowed.has(key)) {
          violations.push(
            `${h.file}:${h.line}: unapproved .${h.kind} ("${h.title}"); fix the test or add a dated row to tests/skips.tsv`,
          );
          continue;
        }
        used.add(key);
      }
    }

    const stale = rows
      .filter(r => !used.has(`${r.file}\0${r.title}`))
      .map(r => `tests/skips.tsv:${r.line}: stale skip row (no matching skip in ${r.file}): "${r.title}" — remove it`);

    expect(violations, 'Unapproved skips or .only found in tests/').toEqual([]);
    expect(stale, 'Remove stale rows from tests/skips.tsv once the skipped test is enabled or removed').toEqual([]);
  });
});

describe('comment suppression ban', () => {
  test('self-test: catches @ts-ignore, @ts-nocheck, eslint-disable, biome-ignore, bare @ts-expect-error; allows reasoned @ts-expect-error in unit tests only', () => {
    const sample = [
      'const s = "// @ts-ignore inside a string";',
      '// @ts-ignore',
      '// @ts-nocheck',
      '/* eslint-disable no-console */',
      '// biome-ignore lint/suspicious/noExplicitAny: bad',
      '// @ts-expect-error',
      '// @ts-expect-error missing field must not compile',
    ].join('\n');

    const unitHits = findSuppressions('tests/example.test.ts', sample);
    expect(unitHits.length).toBe(5); // all except the string literal and the reasoned directive

    const srcHits = findSuppressions('src/core/example.ts', sample);
    expect(srcHits.length).toBe(6); // reasoned directive also forbidden outside tests/*.test.ts
  });

  test('no forbidden suppression comments exist in src/, scripts/, server.ts, or tests/', () => {
    const files = [
      'server.ts',
      ...collectFiles('src', ['.ts', '.js']),
      ...collectFiles('scripts', ['.ts', '.js']),
      ...collectFiles('tests', ['.ts', '.js']),
    ];
    const hits: string[] = [];
    for (const file of files) {
      hits.push(...findSuppressions(file, readFileSync(join(ROOT, file), 'utf8')));
    }
    expect(hits, 'Remove forbidden suppression comments (or add a trailing reason to @ts-expect-error in tests/*.test.ts)').toEqual([]);
  });
});

describe('agent-only no-bypass hook (.claude/hooks/no-bypass.py)', () => {
  const hookPath = join(ROOT, '.claude', 'hooks', 'no-bypass.py');
  const settingsPath = join(ROOT, '.claude', 'settings.json');

  const runHook = (command: string) => {
    const payload = JSON.stringify({ tool_name: 'Bash', tool_input: { command } });
    return Bun.spawnSync(['python3', hookPath], {
      stdin: new TextEncoder().encode(payload),
    });
  };

  test('hook file exists and is registered in .claude/settings.json as a PreToolUse Bash hook', () => {
    expect(pathExists(hookPath)).toBe(true);
    const settings = JSON.parse(readFileSync(settingsPath, 'utf8')) as {
      hooks?: { PreToolUse?: Array<{ matcher?: string; hooks?: Array<{ command?: string }> }> };
    };
    const bashEntries = (settings.hooks?.PreToolUse ?? []).filter(h => h.matcher === 'Bash');
    const wired = bashEntries.some(e => (e.hooks ?? []).some(h => (h.command ?? '').includes('no-bypass.py')));
    expect(wired, 'Register .claude/hooks/no-bypass.py under PreToolUse matcher "Bash" in .claude/settings.json').toBe(true);
  });

  test('refuses --no-verify, git commit -n, and core.hooksPath mutations with exit code 2', () => {
    const refused = [
      'git push --no-verify',
      'git push origin main --no-verify',
      'git -C /workspace/repo push --no-verify',
      'cd /workspace/repo && git push --no-verify',
      'cd /workspace/repo\ngit push --no-verify',
      'echo start\ngit commit -n -m "x"',
      'git push \\\n  --no-verify',
      '(cd /workspace/repo && git push --no-verify)',
      'if true; then git push --no-verify; fi',
      'timeout -k 5 600 git push --no-verify',
      'export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/dev/null; git push',
      'git commit --no-verify -m "skip"',
      'git commit -n -m "skip"',
      'git commit -an -m "skip"',
      'git config core.hooksPath /dev/null',
      'git config --local core.hooksPath /tmp/empty',
      'git config --unset core.hooksPath',
      'git config set core.hooksPath /dev/null',
      'git -c core.hooksPath=/dev/null push origin main',
      'git -c core.hookspath=/tmp commit -m "x"',
      'GIT_CONFIG_PARAMETERS="\'core.hooksPath=/dev/null\'" git push',
    ];
    for (const cmd of refused) {
      const res = runHook(cmd);
      expect([cmd, res.exitCode], `no-bypass.py should refuse: ${cmd}`).toEqual([cmd, 2]);
      expect(res.stderr.toString().length, `no-bypass.py should explain refusal for: ${cmd}`).toBeGreaterThan(10);
    }
  });

  test('allows normal git commands, git config core.hooksPath .githooks, git push -n dry-run, read-only hooksPath query, and non-git searches', () => {
    const allowed = [
      'git status',
      'git push origin ff-g3',
      'git push -n origin ff-g3',
      'git commit -m "document --no-verify and -n in guard test"',
      'git commit -am "normal commit"',
      'git config core.hooksPath .githooks',
      'git config --get core.hooksPath',
      'git config core.hooksPath',
      'git commit -m "x"\ngit log -n 5',
      'git status\ngit push -n origin ff-g3',
      'rg --no-verify .claude/hooks/',
      'grep -n core.hooksPath AGENTS.md',
      'bun test tests/guards.test.ts',
    ];
    for (const cmd of allowed) {
      const res = runHook(cmd);
      expect([cmd, res.exitCode, res.stderr.toString()], `no-bypass.py should allow: ${cmd}`).toEqual([cmd, 0, '']);
    }
  });
});

describe('frozen save fixtures (F17)', () => {
  const FROZEN_V6_SHA256 = '8fae60bd4c717e99e08dbaf0845a4715d6de40f35c593302ff6897f35e03262a';

  test('tests/fixtures/save-v6.json matches its pinned sha256 and is never edited or regenerated', async () => {
    const bytes = new Uint8Array(readFileSync(join(ROOT, 'tests/fixtures/save-v6.json')));
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const actual = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
    expect(
      actual,
      'tests/fixtures/save-v6.json is a frozen schema-6 save fixture and must never be edited or regenerated; fix the save reader/defaults instead of modifying the fixture',
    ).toBe(FROZEN_V6_SHA256);
  });
});
