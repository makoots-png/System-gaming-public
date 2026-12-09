// build.ts: the GM's keystone switch (`rulesOverrides.fight.keystone.on`), the room's `rules` doc (`roomRulesOf`,
// `withRoomRules`) carrying sparse table-owned overrides (`RULE_OWNER`), and the rule-edit `DOC_MAX` guard and
// daily-reward sync (`roomRulesFits`, `rulesSaved`, `rulesWritten`). Pure.
import { EMPTY_ITEM_BOOK, RULE_OWNER, rulesOf, saveRuleNumbers } from '../rules.ts';
import type { Rank, Rules } from '../rules.ts';
import type { Save } from '../save.ts';
import { parseOverrides, tableOverrides } from '../overrides.ts';
import { DOC_MAX } from '../protocol.ts';
import type { RoomRules } from '../protocol.ts';
import { isRefused, refuse } from '../save-step.ts';
import type { Refused } from '../save-step.ts';
import { dailiesFollow } from './quests.ts';

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The save with the GM's keystone switch (`fight.keystone.on`) set to `on`, keeping all other overrides. */
export function keystoneSwitched<S extends Pick<Save, 'rulesOverrides'>>(save: S, on: boolean): S {
  const ov = isObj(save.rulesOverrides) ? save.rulesOverrides : {};
  const fight = isObj(ov.fight) ? ov.fight : {};
  const ks = isObj(fight.keystone) ? fight.keystone : {};
  return { ...save, rulesOverrides: { ...ov, fight: { ...fight, keystone: { ...ks, on } } } };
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

/** Refusal copy for saving rule overrides when the resulting room `rules` doc would pass `DOC_MAX`. */
export const RULE_SAVE_WORDS = {
  'too-big': `Those table rules are too large for a room (limit ${DOC_MAX.toLocaleString('en-US')} characters). Trim custom lists or daily rewards and try again.`,
} as const;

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
