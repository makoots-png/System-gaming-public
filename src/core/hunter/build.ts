// build.ts: the one rule writer (`ruleSet`), the GM's table switches (`keystoneSwitched`, `tradeRuleSet`,
// `primerRuleSet`, `tutorialRuleSet`, `featsRuleSet`), roll-table steps (`rollTableSaved`, `rollTableReset`), bulk
// rule save/reset (`rulesSaved`, `rulesReset`), the room's `rules` doc (`roomRulesOf`, `withRoomRules`), and the
// rule-edit `DOC_MAX` guard and daily-reward sync (`roomRulesFits`, `rulesWritten`). Pure.
import {
  EMPTY_ITEM_BOOK,
  RULE_OWNER,
  RULES,
  resetRuleNumbers,
  resetTable,
  rulesOf,
  saveRuleNumbers,
  writeTable,
} from '../rules.ts';
import type { Rank, Rules } from '../rules.ts';
import type { Save } from '../save.ts';
import { parseOverrides, sameVal, tableOverrides } from '../overrides.ts';
import { DOC_MAX } from '../protocol.ts';
import type { RoomRules } from '../protocol.ts';
import { isRefused, refuse } from '../save-step.ts';
import type { Refused } from '../save-step.ts';
import { dailiesFollow } from './quests.ts';

type Rec = Record<string, unknown>;
const isObj = (v: unknown): v is Rec => v !== null && typeof v === 'object' && !Array.isArray(v);
const FORBIDDEN_KEY = (k: string): boolean => !k || k === '__proto__' || k === 'constructor' || k === 'prototype';

/** Reads the value at dotted `keys` inside `root`, or `{ found: false }` when any segment is absent. */
function getAtPath(root: unknown, keys: readonly string[]): { readonly found: true; readonly value: unknown } | { readonly found: false } {
  let at: unknown = root;
  for (const k of keys) {
    if (!isObj(at) || !Object.hasOwn(at, k)) return { found: false };
    at = at[k];
  }
  return { found: true, value: at };
}

/** Whether dotted `keys` names an entry inside an open rule map (`fight.damageTypes`, `gateSpawn.regulars`, `rarities`). */
function isOpenMapPath(keys: readonly string[]): boolean {
  if (keys.length === 3 && keys[0] === 'fight' && keys[1] === 'damageTypes') return true;
  if (keys.length === 3 && keys[0] === 'gateSpawn' && keys[1] === 'regulars') return true;
  if (keys.length >= 2 && keys[0] === 'rarities') return true;
  return false;
}

/** Immutably sets `value` at dotted `keys` inside `obj`. */
function setAtPath(obj: Rec, keys: readonly string[], value: unknown): Rec {
  const [head, ...tail] = keys;
  if (!head) return obj;
  if (tail.length === 0) return { ...obj, [head]: value };
  const child = Object.hasOwn(obj, head) && isObj(obj[head]) ? obj[head] : {};
  return { ...obj, [head]: setAtPath(child, tail, value) };
}

/** Immutably removes dotted `keys` from `obj` and prunes any parent objects that become empty. */
function deleteAtPath(obj: Rec, keys: readonly string[]): Rec {
  const [head, ...tail] = keys;
  if (!head || !Object.hasOwn(obj, head)) return obj;
  if (tail.length === 0) {
    const { [head]: _gone, ...rest } = obj;
    return rest;
  }
  const child = obj[head];
  if (!isObj(child)) return obj;
  const nextChild = deleteAtPath(child, tail);
  if (Object.keys(nextChild).length === 0) {
    const { [head]: _empty, ...rest } = obj;
    return rest;
  }
  return { ...obj, [head]: nextChild };
}

/**
 * The room's `rules` doc the GM's phone publishes from its `rulesOverrides`: sparse table-owned overrides only
 * (`RULE_OWNER[k] === 'table'`, with rarity colors stripped and defaults pruned). A default table sends `{ ov: {} }`.
 */
export const roomRulesOf = (ov: unknown): RoomRules => ({
  ov: tableOverrides(parseOverrides(ov).overrides),
});

/** Whether the room `rules` doc built from overrides `ov` fits within `max` characters (`DOC_MAX`). */
export const roomRulesFits = (ov: unknown, max: number = DOC_MAX): boolean =>
  JSON.stringify(roomRulesOf(ov)).length <= max;

/** Refusal copy for saving rule overrides when a value is invalid or the room `rules` doc would pass `DOC_MAX`. */
export const RULE_SAVE_WORDS = {
  invalid: 'That rule value is not valid.',
  'too-big': `Those table rules are too large for a room (limit ${DOC_MAX.toLocaleString('en-US')} characters). Trim custom lists or daily rewards and try again.`,
} as const;

/**
 * The one writer for a single rule path on `save.rulesOverrides`: builds the sparse override (pruning values equal to
 * shipped `RULES`), validates through `parseOverrides`, checks `roomRulesFits` on additions/updates (skipping it on
 * deletions), returns `save` itself on a no-op, and syncs uncompleted System dailies via `dailiesFollow`. Passing
 * `null` removes the override at `path` so the rule returns to its shipped default.
 */
export function ruleSet<S extends Pick<Save, 'rulesOverrides' | 'hunters'>>(
  save: S,
  path: string,
  value: unknown,
  max: number = DOC_MAX,
): S | Refused<'invalid' | 'too-big'> {
  const keys = path.split('.');
  if (keys.length === 0 || keys.some(FORBIDDEN_KEY)) return refuse('invalid');
  const shipped = getAtPath(RULES, keys);
  if (!shipped.found && !isOpenMapPath(keys)) return refuse('invalid');

  const cur = isObj(save.rulesOverrides) ? save.rulesOverrides : {};
  if (value === null || value === undefined) {
    if (!getAtPath(cur, keys).found) return save;
    const nextRaw = deleteAtPath(cur, keys);
    const { overrides } = parseOverrides(nextRaw);
    if (sameVal(overrides, cur)) return save;
    return dailiesFollow({ ...save, rulesOverrides: overrides }, rulesOf(overrides));
  }

  const candidate = setAtPath(cur, keys, value);
  const { overrides, refused } = parseOverrides(candidate);
  if (refused.length > 0) return refuse('invalid');
  const written = getAtPath(overrides, keys);
  const sparse = shipped.found && written.found && sameVal(written.value, shipped.value)
    ? deleteAtPath(overrides, keys)
    : overrides;
  if (sameVal(sparse, cur)) return save;
  if (getAtPath(sparse, keys).found && !roomRulesFits(sparse, max)) return refuse('too-big');
  return dailiesFollow({ ...save, rulesOverrides: sparse }, rulesOf(sparse));
}

/** The save with the GM's keystone switch (`fight.keystone.on`) set to `on`, keeping all other overrides. */
export const keystoneSwitched = <S extends Pick<Save, 'rulesOverrides' | 'hunters'>>(
  save: S,
  on: boolean,
): S | Refused<'invalid' | 'too-big'> => ruleSet(save, 'fight.keystone.on', on);

/** The save with the GM's feats switch (`feats.on`) set to `on`, keeping all other overrides. */
export const featsRuleSet = <S extends Pick<Save, 'rulesOverrides' | 'hunters'>>(
  save: S,
  on: boolean,
): S | Refused<'invalid' | 'too-big'> => ruleSet(save, 'feats.on', on);

/** The save with the GM's trading switch (`trade.on`) set to `on`, keeping all other overrides. */
export const tradeRuleSet = <S extends Pick<Save, 'rulesOverrides' | 'hunters'>>(
  save: S,
  on: boolean,
): S | Refused<'invalid' | 'too-big'> => ruleSet(save, 'trade.on', on);

/** The save with the GM's world primer switch (`primer.on`) set to `on`, keeping all other overrides. */
export const primerRuleSet = <S extends Pick<Save, 'rulesOverrides' | 'hunters'>>(
  save: S,
  on: boolean,
): S | Refused<'invalid' | 'too-big'> => ruleSet(save, 'primer.on', on);

/** The save with the GM's Practice Gate switch (`tutorial.on`) set to `on`, keeping all other overrides. */
export const tutorialRuleSet = <S extends Pick<Save, 'rulesOverrides' | 'hunters'>>(
  save: S,
  on: boolean,
): S | Refused<'invalid' | 'too-big'> => ruleSet(save, 'tutorial.on', on);

/**
 * Applies validated rule overrides `parsed` to `save` (keeping `gmTables`), refusing `'too-big'` when the resulting
 * room `rules` doc would pass `max` (`DOC_MAX`). Nothing is truncated.
 */
export function rulesSaved<S extends Pick<Save, 'rulesOverrides'>>(
  save: S,
  parsed: Record<string, unknown>,
  max: number = DOC_MAX,
): S | Refused<'too-big'> {
  const cur = isObj(save.rulesOverrides) ? save.rulesOverrides : {};
  const next = saveRuleNumbers(cur, parsed);
  if (!roomRulesFits(next, max)) return refuse('too-big');
  return { ...save, rulesOverrides: next };
}

/** Resets every rule override on `save` back to its shipped default while keeping `gmTables`, syncing dailies. */
export function rulesReset<S extends Pick<Save, 'rulesOverrides' | 'hunters'>>(save: S): S {
  const cur = isObj(save.rulesOverrides) ? save.rulesOverrides : {};
  const next = { ...save, rulesOverrides: resetRuleNumbers(cur) };
  return dailiesFollow(next, rulesOf(next.rulesOverrides));
}

/** Writes one GM roll table (or `gateNames` for `'gate'`) onto `save.rulesOverrides`. */
export function rollTableSaved<S extends Pick<Save, 'rulesOverrides'>>(
  save: S,
  table: string,
  tier: string,
  lines: readonly string[],
): S {
  const cur = isObj(save.rulesOverrides) ? save.rulesOverrides : {};
  return { ...save, rulesOverrides: writeTable(cur, table, tier, lines) };
}

/** Resets one GM roll table (or `gateNames` for `'gate'`) back to its shipped seed. */
export function rollTableReset<S extends Pick<Save, 'rulesOverrides'>>(
  save: S,
  table: string,
  tier: string,
): S {
  const cur = isObj(save.rulesOverrides) ? save.rulesOverrides : {};
  return { ...save, rulesOverrides: resetTable(cur, table, tier) };
}

/**
 * Runs a rule-override write `write` on `save` and syncs uncompleted System dailies (`dailiesFollow`) to the
 * resulting `rulesOverrides`. A refused write passes through untouched.
 */
export function rulesWritten<S extends Pick<Save, 'rulesOverrides' | 'hunters'>, W extends string = never>(
  save: S,
  write: (save: S) => S | Refused<W>,
): S | Refused<W> {
  const next = write(save);
  return isRefused(next) ? next : dailiesFollow(next, rulesOf(next.rulesOverrides));
}

/**
 * The rules a player's phone plays by while in a room: shipped `RULES` plus the room's sparse table-owned overrides
 * (`RoomRules.ov`). The player's own table overrides are not read and nothing is written to their save, so their own
 * rules return once the room is left (`room === null`). Phone-owned rules (`RULE_OWNER[k] === 'phone'` and each
 * rarity's color), statuses (`own.conditions`) and items (`own.items`) stay from `own`.
 */
export function withRoomRules(own: Rules, room: RoomRules | null): Rules {
  if (!room) return own;
  const base = rulesOf(tableOverrides(room.ov), {}, EMPTY_ITEM_BOOK);
  const next: Record<string, unknown> = {
    ...base,
    conditions: own.conditions,
    items: own.items,
  };
  for (const k of Object.keys(RULE_OWNER) as (keyof Rules)[]) {
    if (RULE_OWNER[k] === 'phone') next[k] = own[k];
  }
  const rarities: Record<string, { readonly color: string; readonly rank: Rank }> = {};
  for (const r of Object.keys(base.rarities)) {
    const ownRar = (own.rarities as Record<string, { readonly color: string; readonly rank: Rank }>)[r];
    const roomRar = (base.rarities as Record<string, { readonly color: string; readonly rank: Rank }>)[r]!;
    rarities[r] = ownRar ? { ...roomRar, color: ownRar.color } : roomRar;
  }
  next.rarities = rarities;
  return next as Rules;
}
