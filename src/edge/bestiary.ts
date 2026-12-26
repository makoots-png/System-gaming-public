// bestiary.ts: memoized bestiary index (shipped seeds under the rules in force, plus custom monsters marked
// `custom: true`), rebuilt only when the rules object or custom monster array identity changes.
//
// State this file owns (named in tests/lint.test.ts):
//   memo   the cached bestiary seeds, rows and id lookup map keyed on `(R, custom)` identity
import type { Rules } from '../core/rules.ts';
import type { BestiaryMonster } from '../core/api.ts';
import { seedMonsters } from '../core/registry/monsters.ts';
import type { Monster } from '../core/registry/monsters.ts';

type BestiaryMemo = {
  readonly R: Rules;
  readonly custom: readonly Monster[];
  readonly buildSeeds: (R: Rules) => Monster[];
  readonly seeds: readonly Monster[];
  readonly rows: readonly BestiaryMonster[];
  readonly by: ReadonlyMap<string, BestiaryMonster>;
};

let memo: BestiaryMemo | null = null;

/**
 * Builds or reuses the bestiary snapshot for `(R, custom)`: shipped seeds under `R` followed by `custom` entries
 * marked `custom: true`, plus a first-match-wins lookup map by `id`. Reuses `seeds` while `R` is unchanged and
 * reuses the full snapshot while both `R` and `custom` are the same object references.
 */
export function bestiaryOf(
  R: Rules,
  custom: readonly Monster[],
  buildSeeds: (R: Rules) => Monster[] = seedMonsters,
): { readonly seeds: readonly Monster[]; readonly rows: readonly BestiaryMonster[]; readonly by: ReadonlyMap<string, BestiaryMonster> } {
  if (memo && memo.R === R && memo.custom === custom && memo.buildSeeds === buildSeeds) return memo;
  const seeds = memo && memo.R === R && memo.buildSeeds === buildSeeds ? memo.seeds : buildSeeds(R);
  const rows: BestiaryMonster[] = [...seeds, ...custom.map(m => ({ ...m, custom: true as const }))];
  const by = new Map<string, BestiaryMonster>();
  for (const m of rows) if (!by.has(m.id)) by.set(m.id, m);
  memo = { R, custom, buildSeeds, seeds, rows, by };
  return memo;
}

/** Every monster in the bestiary as a fresh array (so callers may sort or mutate it without affecting the cache). */
export const bestiaryList = (R: Rules, custom: readonly Monster[], buildSeeds: (R: Rules) => Monster[] = seedMonsters): BestiaryMonster[] =>
  [...bestiaryOf(R, custom, buildSeeds).rows];

/** One monster in the bestiary by `id` (first match wins, matching `list().find(...)`), or null. */
export const bestiaryGet = (R: Rules, custom: readonly Monster[], id: string, buildSeeds: (R: Rules) => Monster[] = seedMonsters): BestiaryMonster | null =>
  bestiaryOf(R, custom, buildSeeds).by.get(id) ?? null;
