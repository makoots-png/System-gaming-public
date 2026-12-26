// sheet.ts: what a hunter's sheet is built from, a check's bonus and Auto's placement of free points
// (docs/agent-handoff/rw/m2-plan.md section 4.2, unit P2; design.md sections 2.2 and 2.3). Pure. `buildOf` is the one
// place that sums a hunter's bonuses: the active title, the worn gear, the passive skills, the keystones
// (the `keystone` source) and the GM's `hpAdj` and `manaAdj`. A new source of bonuses is a field of `SheetHunter` and a line in `buildOf`, with a case
// in tests/sheet.test.ts. The numbers themselves are derive.ts's.

import { RANKS } from '../rules.ts';
import type { Rank, Rules } from '../rules.ts';
import { STAT_KEYS, above, baseStats } from '../stats.ts';
import type { StatKey, Stats } from '../stats.ts';
import { SHEET_LABELS } from './derive.ts';
import type { Bonus, SheetBasis, DeriveRules, GearPiece, Sheet, SheetNumber } from './derive.ts';
import { modified, statusOn } from '../combat/effect-ops.ts';
import type { Source, Status, StatusDef, StatusKey } from '../combat/effect-ops.ts';
import { tick } from '../combat/timeline.ts';
import { checkPenalty } from './penalty.ts';
import { weightOf } from '../registry/items.ts';
import type { Slot } from '../registry/items.ts';
import { resolveItem } from '../registry/item-book.ts';
import type { HeldItem, ResolvedItem } from '../registry/item-book.ts';
import type { ItemId } from '../ids.ts';
import { fitWorn } from './inventory.ts';
import type { StatWeights } from '../registry/jobs.ts';
import { keystoneOf } from '../registry/keystones.ts';
import type { Keystone } from '../registry/keystones.ts';
import { classPowers } from '../registry/class-powers.ts';
import type { ClassLocker } from './class-locker.ts';
import type { Powers } from '../registry/powers.ts';
import { keystoneBasis, keystonesOf } from './keystones.ts';
import type { Penalty } from './penalty.ts';
import { allocated, available } from './progress.ts';
import { fatiguePast, vitalStep } from './vitals.ts';
import type { Vitals } from './vitals.ts';
import type { Progress } from './progress.ts';

/** The rules this file reads: a worn item is read from its def (`R.items`, inventory.ts `bagOf`). */
export type SheetRules = DeriveRules & Pick<Rules, 'rankBonus' | 'fatigue' | 'rest' | 'penaltyCheck' | 'dice' | 'items' | 'conditions'>;
/** A skill as the sheet reads it: only a passive one carries a bonus. */
export type SheetSkill = { readonly type: 'active' } | { readonly type: 'passive'; readonly bonus: Bonus };
/** A status on a hunter outside a fight. It has no fight time; what it does to the sheet is its def at its source's tier. */
export type SheetCondition = { readonly key: StatusKey; readonly def: StatusDef; readonly source: Source; readonly stacks?: number };

/** The fields of a schema 4 hunter this file reads. `stats` holds the points spent, 10 each on a new hunter. */
export type SheetHunter = {
  /** The confirmed stats; `pending` the points on them not yet confirmed (progress.ts). The sheet is built from both. */
  readonly stats: Stats;
  readonly pending?: Partial<Stats>;
  readonly level: number;
  readonly rank: Rank;
  readonly fatigue: number;
  readonly penalty: Penalty | null;
  readonly hpAdj: number;
  readonly manaAdj: number;
  readonly titleId: string | null;
  readonly titles: readonly { readonly id: string; readonly bonus: Bonus }[];
  readonly items: readonly HeldItem[];
  readonly equipped: Readonly<Record<Slot, ItemId | null>>;
  readonly skills: readonly SheetSkill[];
  readonly conditions: readonly SheetCondition[];
  /**
   * What the hunter's keystones are read from besides its points and rank (keystones.ts `keystoneBasis`): its job, and the job
   * whose Job Change it finished. Absent: no job and none finished, so no confluence leans to a job and none awakens.
   */
  readonly job?: string | null;
  readonly jobDone?: string | null;
  /** Earned class locker read only through `classPowers` when present. */
  readonly classes?: ClassLocker;
};

/** A keystone a hunter holds, and the powers its job's Job Change adds to it (a confluence's `awakened`, once the chain is done); null for none. */
export type HeldKeystone = { readonly keystone: Keystone; readonly awakened: Powers | null };
/**
 * The keystones a hunter holds, in `keystonesOf`'s order, each made under the rules the fight is read with. Its
 * allocated stats, rank, job and finished Job Change are the only things read; none held while `RULES.fight.keystone.on` is off.
 */
export function heldKeystones(h: SheetHunter, R: SheetRules): HeldKeystone[] {
  const basis = keystoneBasis({ stats: h.stats, ...(h.pending ? { pending: h.pending } : {}), rank: h.rank, job: h.job ?? null, jobDone: h.jobDone ?? null });
  return keystonesOf(basis, R.fight).map(key => {
    const keystone = keystoneOf(key, R);
    return { keystone, awakened: key.tier === 'confluence' && basis.awakened ? keystone.awakened : null };
  });
}

/** Every key `sum` adds up: a stat or any number of the sheet. */
const SUMMED: readonly (StatKey | SheetNumber)[] = [...STAT_KEYS, ...(Object.keys(SHEET_LABELS) as SheetNumber[])];

function sum(bonuses: readonly Bonus[]): Bonus {
  const out: Partial<Record<StatKey | SheetNumber, number>> = {};
  for (const b of bonuses) for (const k of SUMMED) { const v = b[k]; if (v) out[k] = (out[k] ?? 0) + v; }
  return out;
}

/** What `h` wears, resolved under `R`: only a worn item adds to the sheet. */
export const worn = (h: SheetHunter, R: SheetRules): ResolvedItem[] => {
  const resolved = new Map<ItemId, ResolvedItem>();
  const slots = fitWorn(s => {
    const id = h.equipped[s];
    if (!id) return undefined;
    let it = resolved.get(id);
    if (!it) {
      const line = h.items.find(i => i.id === id);
      if (!line) return undefined;
      it = resolveItem(line, R);
      resolved.set(id, it);
    }
    return it;
  });
  const out: ResolvedItem[] = [];
  for (const id of Object.values(slots)) if (id) out.push(resolved.get(id)!);
  return out;
};

const gearOf = (i: ResolvedItem): GearPiece =>
  ({ weight: weightOf(i), armor: i.armor ?? 0, resist: i.resist ?? 0 });

const classBonus = (h: SheetHunter, R: SheetRules): Bonus =>
  (h.classes ? classPowers({ job: h.job ?? null, jobDone: h.jobDone ?? null, classes: h.classes }, R).bonus : {});

const classWorn = (h: SheetHunter, R: SheetRules): Status[] => {
  if (!h.classes) return [];
  const worn = classPowers({ job: h.job ?? null, jobDone: h.jobDone ?? null, classes: h.classes }, R).worn;
  if (!worn) return [];
  const tier = Math.max(0, RANKS.indexOf(h.rank));
  return [statusOn(worn.def, { key: worn.key, source: { id: null, tier }, until: null, since: tick(0), settledAt: tick(0), worn: true })];
};

/** What `derive` builds the hunter's sheet from: its spent stats, its level, its worn gear and every bonus it holds. */
export function buildOf(h: SheetHunter, R: SheetRules): SheetBasis {
  const gear = worn(h, R);
  return {
    stats: allocated(h),
    level: h.level,
    gear: gear.map(gearOf),
    perks: sum([
      h.titles.find(t => t.id === h.titleId)?.bonus ?? {},
      ...gear.map(i => i.bonus ?? {}),
      ...h.skills.map(s => s.type === 'passive' ? s.bonus : {}),
      ...heldKeystones(h, R).map(k => k.keystone.bonus),
      classBonus(h, R),
      { hpMax: h.hpAdj, manaMax: h.manaAdj },
    ]),
  };
}

// A condition has no fight time; `modified` reads only its def and its source.
const asStatus = (c: SheetCondition): Status => statusOn(c.def, { key: c.key, source: c.source, until: null, since: tick(0), settledAt: tick(0) }, c.stacks);

/** The hunter's stats (spent, plus bonuses, plus active class worn passive and conditions) and its sheet. */
export const hunterSheet = (h: SheetHunter, R: SheetRules): { stats: Stats; sheet: Sheet } =>
  modified({ kind: 'hunter', build: buildOf(h, R) }, [...classWorn(h, R), ...h.conditions.map(asStatus)], R);

/** Where a part of a sheet number comes from, in the order `explain` adds them. */
export const SOURCES = ['base', 'level', 'stats', 'gear', 'title', 'skills', 'keystone', 'class', 'gm', 'statuses'] as const;
export type SheetSource = (typeof SOURCES)[number];
export const SOURCE_LABELS: { readonly [K in SheetSource]: string } = {
  base: 'Base', level: 'Level', stats: 'Stats', gear: 'Gear', title: 'Title', skills: 'Passive skills', keystone: 'Keystones', class: 'Class', gm: 'GM edit', statuses: 'Statuses',
};
/** One part of a sheet number: where it comes from and how much it adds. */
export type Part = { readonly from: SheetSource; readonly amount: number };

/**
 * A sheet number as the sum of where it comes from (the "more info" of a number on the sheet). The sheet is worked out
 * again with each source added in `SOURCES`'s order, starting from a level 1 body at the base stats with nothing worn, and
 * a part is what that source changed. The curves, the load and the clamps are not linear, so a part is what its source
 * adds after the ones before it: the parts always sum to the number, and a source that changes nothing is a part of 0.
 */
export function explain(h: SheetHunter, key: SheetNumber, R: SheetRules): { total: number; parts: Part[] } {
  const full = buildOf(h, R), gear = worn(h, R);
  const add = (b: SheetBasis, perks: Bonus): SheetBasis => ({ ...b, perks: sum([b.perks, perks]) });
  const base: SheetBasis = { stats: baseStats(R.fight), level: 1, gear: [], perks: {} };
  const level: SheetBasis = { ...base, level: h.level };
  const stats: SheetBasis = { ...level, stats: allocated(h) };
  const geared: SheetBasis = add({ ...stats, gear: gear.map(gearOf) }, sum(gear.map(i => i.bonus ?? {})));
  const title = add(geared, h.titles.find(t => t.id === h.titleId)?.bonus ?? {});
  const skills = add(title, sum(h.skills.map(s => s.type === 'passive' ? s.bonus : {})));
  const keys = add(skills, sum(heldKeystones(h, R).map(k => k.keystone.bonus)));
  const cls = add(keys, classBonus(h, R));
  const clsWorn = classWorn(h, R);
  const steps: readonly (readonly [SheetSource, SheetBasis, readonly Status[]])[] = [
    ['base', base, []], ['level', level, []], ['stats', stats, []], ['gear', geared, []], ['title', title, []],
    ['skills', skills, []], ['keystone', keys, []], ['class', cls, clsWorn], ['gm', full, clsWorn], ['statuses', full, [...clsWorn, ...h.conditions.map(asStatus)]],
  ];
  const values = steps.map(([, b, s]) => modified({ kind: 'hunter', build: b }, s, R).sheet[key]);
  return { total: values[values.length - 1]!, parts: steps.map(([from], i) => ({ from, amount: i === 0 ? values[0]! : values[i]! - values[i - 1]! })) };
}

/** A hunter's d20 checks: the bonus on each stat and what every check reads besides the stat. */
export type Checks = {
  readonly bonus: Readonly<Record<StatKey, number>>;
  /** Taken off every check from `penaltyAt` percent of the fatigue capacity on. */
  readonly tired: number;
  /** A missed daily's penalty, taken off every check. */
  readonly penalty: number;
  /** Every check rolls with disadvantage from `disAt` percent of the fatigue capacity on. */
  readonly dis: boolean;
};

/** The stat's part of a check bonus: half of the points above the base, rounded down. */
export const statBonus = (score: number, F: Parameters<typeof above>[1]): number => Math.floor(above(score, F) / 2);

/**
 * The hunter's checks, from its stats and sheet as `hunterSheet` answers them. A check of a stat is `floor(x(stat) / 2)`
 * plus the rank's bonus, less `tired` and `penalty`. Near the base `x(s)` is close to `s - 10`, so the old DC table keeps
 * its meaning (m2-plan section 2, the row of `mod`).
 */
export function checksOf(h: SheetHunter, at: { stats: Stats; sheet: Sheet }, R: SheetRules): Checks {
  const tired = fatiguePast(h.fatigue, at.sheet, R.fatigue.penaltyAt) ? R.fatigue.penalty : 0;
  const penalty = checkPenalty(h.penalty, R);
  const bonus = Object.fromEntries(STAT_KEYS.map(k => [k, statBonus(at.stats[k], R.fight) + R.rankBonus[h.rank] - tired - penalty]));
  return { bonus: bonus as Record<StatKey, number>, tired, penalty, dis: fatiguePast(h.fatigue, at.sheet, R.fatigue.disAt) };
}

/**
 * The hunter after a change to what its sheet is built from (a stat, a level, worn gear, a title, a passive):
 * HP, mana and fatigue brought down to the maxima its sheet now gives (vitals.ts `vitalStep`'s `maxChanged`).
 */
export const fitted = <H extends SheetHunter & Vitals>(h: H, R: SheetRules): H => ({ ...h, ...vitalStep(h, { type: 'maxChanged' }, hunterSheet(h, R).sheet, R) });

/** The least a maximum can be: the sheet never gives less (derive.ts), so a lower target is that floor. */
const MAX_FLOOR = { hpMax: 1, manaMax: 0 } as const;
/**
 * The GM's edit of max HP or max mana to `n` (at least its floor, `MAX_FLOOR`): its adjustment (`hpAdj`, `manaAdj`)
 * moves by the difference, then `fitted`. The same edit twice moves nothing the second time.
 */
export function setMaximum<H extends SheetHunter & Vitals>(h: H, key: 'hpMax' | 'manaMax', n: number, R: SheetRules): H {
  const adj = key === 'hpMax' ? 'hpAdj' : 'manaAdj', by = Math.max(MAX_FLOOR[key], Math.trunc(n) || 0) - hunterSheet(h, R).sheet[key];
  return fitted({ ...h, [adj]: h[adj] + by }, R);
}
/** The GM's edit of an adjustment of max HP or max mana itself, then `fitted`. */
export const setAdjust = <H extends SheetHunter & Vitals>(h: H, key: 'hpAdj' | 'manaAdj', v: number, R: SheetRules): H => fitted({ ...h, [key]: Math.trunc(v) || 0 }, R);

/** The bonus on a d20 check of `stat` (`checksOf`). */
export const checkBonus = (h: SheetHunter, stat: StatKey, R: SheetRules): number => checksOf(h, hunterSheet(h, R), R).bonus[stat];

/** One stat's confirmed and staged values when pending points change it. */
export type PendingStatChange = { readonly key: StatKey; readonly from: number; readonly to: number; readonly delta: number };
/** One derived sheet number's confirmed and staged values when pending points change it. */
export type PendingSheetChange = { readonly key: SheetNumber; readonly from: number; readonly to: number; readonly delta: number };
/** One d20 check bonus's confirmed and staged values when pending points change it. */
export type PendingCheckChange = { readonly key: StatKey; readonly from: number; readonly to: number; readonly delta: number };
/** What confirming `h.pending` changes on stats, derived sheet numbers, and d20 check bonuses. */
export type PendingSheetDiff = {
  readonly stats: readonly PendingStatChange[];
  readonly sheet: readonly PendingSheetChange[];
  readonly checks: readonly PendingCheckChange[];
};

const SHEET_KEYS = Object.keys(SHEET_LABELS) as SheetNumber[];

/**
 * Compares `h`'s confirmed sheet (`pending: {}`) against its staged sheet (`h.pending`), returning only non-zero
 * changes across stats, derived sheet numbers, and d20 check bonuses. Pure read helper with no rule change.
 */
export function pendingSheetDiff(h: SheetHunter, R: SheetRules): PendingSheetDiff {
  if (!h.pending || !STAT_KEYS.some(k => (h.pending?.[k] ?? 0) !== 0)) {
    return { stats: [], sheet: [], checks: [] };
  }
  const confirmed: SheetHunter = { ...h, pending: {} };
  const before = hunterSheet(confirmed, R);
  const after = hunterSheet(h, R);
  const beforeChecks = checksOf(confirmed, before, R);
  const afterChecks = checksOf(h, after, R);
  const stats: PendingStatChange[] = [];
  for (const key of STAT_KEYS) {
    const from = before.stats[key], to = after.stats[key];
    if (to !== from) stats.push({ key, from, to, delta: to - from });
  }
  const sheet: PendingSheetChange[] = [];
  for (const key of SHEET_KEYS) {
    const from = before.sheet[key], to = after.sheet[key];
    if (to !== from) sheet.push({ key, from, to, delta: to - from });
  }
  const checks: PendingCheckChange[] = [];
  for (const key of STAT_KEYS) {
    const from = beforeChecks.bonus[key], to = afterChecks.bonus[key];
    if (to !== from) checks.push({ key, from, to, delta: to - from });
  }
  return { stats, sheet, checks };
}

/**
 * Where Auto-allocate places free points, one at a time, each to the stat with the fewest placed for its weight; ties go
 * to the higher weight first and then to `STAT_KEYS` order. A stat with no positive weight gets none. Answers the points
 * per stat to preview and then spend; empty when nothing is free or no stat has positive weight.
 */
export function autoSpend(h: Progress, weights: StatWeights, R: Rules): Partial<Record<StatKey, number>> {
  const keys = STAT_KEYS.filter(k => (weights[k] ?? 0) > 0);
  const out: Partial<Record<StatKey, number>> = {};
  if (!keys.length) return out;
  const share = (k: StatKey): number => (out[k] ?? 0) / weights[k]!;
  for (let i = available(h, R); i > 0; i--) {
    const k = keys.reduce((a, b) => {
      const sa = share(a), sb = share(b);
      if (sb !== sa) return sb < sa ? b : a;
      return weights[b]! > weights[a]! ? b : a;
    });
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}
