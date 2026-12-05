// publish-clean.ts: makes the copy of this repository that may be public. `bun scripts/publish-clean.ts <out dir>`
// writes the tree at HEAD into <out dir> with no history, without `.private/`, and with every rule of
// `.private/scrub-terms.tsv` applied to file contents and to file names (the owner's name, email and other personal
// words). Under protected sprite paths (`public/sprites/`, `docs/sprites/`), any private-term match fails cleanly
// instead of rewriting so upstream art, notices, and verbatim credits are never silently altered.
// It pushes nothing: the caller commits and pushes the folder.
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** Path prefixes that must never be rewritten by the private-term scrubber (fail loudly instead). */
export const PROTECTED_SPRITE_PREFIXES = ['public/sprites/', 'docs/sprites/'] as const;

/** Returns true when a repo-relative path lies under a protected sprite directory (`public/sprites/` or `docs/sprites/`). */
export function isProtectedSpritePath(relPath: string): boolean {
  const clean = relPath.replace(/\\/g, '/').replace(/^\.\//, '');
  return PROTECTED_SPRITE_PREFIXES.some(prefix => clean.startsWith(prefix));
}

/** One scrub rule parsed from `.private/scrub-terms.tsv`. */
export type ScrubRule = { readonly find: RegExp; readonly to: string };

/** Parses tab-separated scrub rules, ignoring blank lines and `#` comments. */
export function parseScrubRules(tsv: string): ScrubRule[] {
  return tsv
    .split('\n')
    .filter(l => l.trim() !== '' && !l.startsWith('#'))
    .map(l => {
      const [find, to = ''] = l.split('\t');
      return { find: new RegExp(find!, 'g'), to };
    });
}

/** The text with every rule applied, and "the owner" capitalized where it now starts a sentence, a line or a list item. */
export const scrubbed = (text: string, rules: readonly ScrubRule[]): string =>
  rules
    .reduce((t, r) => t.replace(r.find, r.to), text)
    .replace(
      /(^|[.!?]["')]?\s+|\n[ \t]*(?:[-*]|\d+\.)[ \t]+|\n[ \t]*\|[ \t]*|\n#+[ \t]+)the owner/g,
      (_, lead: string) => `${lead}The owner`,
    );

const listAllFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap(n => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? listAllFiles(p) : [p];
  });

/** A file is text when it holds no zero byte in its leading bytes. */
const isText = (buf: Uint8Array): boolean => !buf.subarray(0, 8000).includes(0);

/**
 * Applies `rules` across `outDir`, refusing without rewriting if any file under `public/sprites/` or `docs/sprites/`
 * matches a private term in its path or contents.
 */
export function scrubTree(
  outDir: string,
  rules: readonly ScrubRule[],
): { readonly totalFiles: number; readonly changed: number; readonly renamed: number } {
  const allPaths = listAllFiles(outDir);

  // Pass 1: fail loudly if any protected sprite path matches a private term — never rewrite upstream art or credits.
  const protectedHits: string[] = [];
  for (const path of allPaths) {
    const rel = path.slice(outDir.length + 1).replace(/\\/g, '/');
    if (!isProtectedSpritePath(rel)) continue;
    const buf = readFileSync(path);
    const text = isText(buf) ? buf.toString('utf8') : null;
    for (const r of rules) {
      r.find.lastIndex = 0;
      if (r.find.test(rel)) protectedHits.push(`${rel}: path matches /${r.find.source}/`);
      r.find.lastIndex = 0;
      if (text !== null && r.find.test(text)) protectedHits.push(`${rel}: text matches /${r.find.source}/`);
    }
  }
  if (protectedHits.length > 0) {
    throw new Error(
      `publish-clean: refusing to rewrite ${protectedHits.length} protected sprite path(s) matching private scrub terms:\n${protectedHits.slice(0, 20).join('\n')}`,
    );
  }

  // Pass 2: scrub all non-protected files.
  let changed = 0;
  let renamed = 0;
  for (const path of allPaths) {
    const rel = path.slice(outDir.length + 1).replace(/\\/g, '/');
    if (isProtectedSpritePath(rel)) continue;
    const to = join(outDir, scrubbed(rel, rules));
    const buf = readFileSync(path);
    if (isText(buf)) {
      const text = buf.toString('utf8');
      const next = scrubbed(text, rules);
      if (next !== text) {
        writeFileSync(path, next);
        changed += 1;
      }
    }
    if (to !== path) {
      mkdirSync(dirname(to), { recursive: true });
      renameSync(path, to);
      renamed += 1;
    }
  }

  // Pass 3: verify nothing any rule finds is left in any text or file name.
  const finalPaths = listAllFiles(outDir);
  const left: string[] = [];
  for (const path of finalPaths) {
    const rel = path.slice(outDir.length + 1).replace(/\\/g, '/');
    const buf = readFileSync(path);
    for (const r of rules) {
      r.find.lastIndex = 0;
      if (r.find.test(rel)) left.push(`${rel}: its name`);
      r.find.lastIndex = 0;
      if (isText(buf) && r.find.test(buf.toString('utf8'))) left.push(`${rel}: its text`);
    }
  }
  if (left.length > 0) {
    throw new Error(`publish-clean: ${left.length} places still match a rule:\n${left.slice(0, 20).join('\n')}`);
  }
  return { totalFiles: finalPaths.length, changed, renamed };
}

if (import.meta.main) {
  const out = process.argv[2];
  if (!out) {
    console.error('usage: bun scripts/publish-clean.ts <out dir>');
    process.exit(2);
  }
  const rules = parseScrubRules(readFileSync('.private/scrub-terms.tsv', 'utf8'));
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const tar = Bun.spawnSync(['sh', '-c', `git archive HEAD | tar -x -C "${out}"`]);
  if (tar.exitCode !== 0) {
    console.error('git archive failed');
    process.exit(1);
  }
  rmSync(join(out, '.private'), { recursive: true, force: true });

  try {
    const res = scrubTree(out, rules);
    console.log(
      `publish-clean: ${res.totalFiles} files written to ${out}; ${res.changed} texts changed, ${res.renamed} files renamed; no rule matches what was written.`,
    );
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
