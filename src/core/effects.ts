// effects.ts: what an item does when it is used, as the ops of the fight (src/core/combat/effect-ops.ts), and its card's
// words. Pure. What an item adds while worn is its stats and gear numbers, which src/core/hunter/sheet.ts reads.
// src/views/effects.js rolls and applies the ops to a hunter: `amountDice` says what to roll, `amountOn` what it comes to.
import { DAMAGE_WORD } from './combat/damage-type.ts';
import type { DamageType } from './combat/damage-type.ts';
import { FULL_HEAL, healsFully, opLines } from './combat/effect-ops.ts';
import { atTier } from './combat/op-amount.ts';
import type { DescribeRules, Op, Source } from './combat/effect-ops.ts';
import { diceOf, evaluate } from './formula.ts';
import type { FormulaBody, Dice } from './formula.ts';
import { TIERS, rankIdx } from './rules.ts';
import { REVIVE_HP } from './hunter/vitals.ts';
import type { Rank } from './rules.ts';
import type { GateKey, Grade } from './registry/items.ts';

export { FULL_HEAL, healsFully };

/** What this file reads of an item. */
export type ItemEffects = { readonly rar: string; readonly grade?: Grade; readonly damageType?: DamageType; readonly effects?: readonly Op[]; readonly revive?: true; readonly rankCap?: true; readonly key?: GateKey };
/** What an item that revives says it does (src/core/hunter/use.ts `useItem`). */
export const REVIVE_TEXT = `Revives a dead hunter at ${REVIVE_HP} HP (outside a fight).`;
/** What a rank-capped consumable says on its detail card (src/core/hunter/use.ts `usableAtRank`). */
export const RANK_CAP_TEXT = 'For hunters of this rarity\'s rank or lower.';
/** The reward-cap shape printed in keyed personal gate lines (`solo.ts` `keyCeiling`). */
export type GateKeyCapValues = { readonly xp: number; readonly gold: number; readonly crystal: number; readonly maxItems: number };
/** The keyed personal gate settlement sentence, with exact cap values when supplied (`solo.ts` `keyCeiling`). */
export const gateKeyCapText = (rank: Rank, cap?: GateKeyCapValues): string => (cap
  ? `Rewards settle right away (up to ${cap.xp.toLocaleString('en-US')} XP, ${cap.gold.toLocaleString('en-US')} gold, ${cap.crystal.toLocaleString('en-US')} mana crystal, and ${cap.maxItems} ${cap.maxItems === 1 ? 'item' : 'items'}).`
  : `Rewards settle right away within the ${rank}-rank cap.`);
/** What a Gate Key says on its detail card and maker preview (src/core/gates/solo.ts `keyUsed`). */
export const gateKeyText = (rank: Rank): string =>
  `Opens one ${rank}-rank personal gate. ${gateKeyCapText(rank)}`;
/** What the Gate Key confirm dialog says before spending one (`inventory.js`). */
export const gateKeyConfirmText = (name: string, rank: Rank, hours: number, cap?: GateKeyCapValues): string =>
  `Spend 1 ${name} to open one ${rank}-rank personal gate. It stays open for ${hours} ${hours === 1 ? 'hour' : 'hours'}. ${gateKeyCapText(rank, cap)}`;

/** Every op an item does when used. */
export const effectsOf = (item: ItemEffects): Op[] => [...(item.effects ?? [])];

/**
 * What an item does at `when`: its ops when used, none when worn (a worn item's stats are its fields). Kept for the views
 * that still ask for `equip` until W6 moves them.
 */
export const itemOps = (item: ItemEffects, when: 'use' | 'equip'): Op[] => (when === 'use' ? effectsOf(item) : []);

/** An item's tier: its rarity's place in the rules' rarities, common 0 to mythic 5. */
const rarityTier = (rar: string): number => Math.max(0, Math.min(5, TIERS.indexOf(rar)));

/** An item as the source of a status it applies: no combatant, at its rarity's tier. */
export const itemSource = (item: Pick<ItemEffects, 'rar'>): Source => ({ id: null, tier: rarityTier(item.rar) });

/** A status the GM or the player puts on a hunter by hand: no combatant, at the hunter's rank's tier (E 0 to S 5). */
export const gmSource = (rank: Rank): Source => ({ id: null, tier: rankIdx(rank) });

/** The sign a grade adds to its rarity's word: Epic−, Epic, Epic+ (economy design 2.1). */
const GRADE_SIGN: Readonly<Record<Grade, string>> = { [-1]: '−', 0: '', 1: '+' };
/** An item's tier and grade in words, its rarity's word with the grade's sign: `gradeLabel('epic', 1)` is Epic+. */
export const gradeLabel = (rar: string, grade: Grade): string => `${rar[0]!.toUpperCase()}${rar.slice(1)}${GRADE_SIGN[grade]}`;

/**
 * What an item's card says it does: its grade's label when it is a minus or a plus (a middle item's rarity says it all),
 * that it revives, then its ops (all of them, or `ops`), each number at the item's rarity tier. With a `wearer` (the
 * hunter who holds it), an amount that reads the wearer's numbers says what it comes to on them: "Shield: 10 + 20% of max
 * HP (now 34)".
 */
export function describeItem(R: DescribeRules, item: ItemEffects, ops: readonly Op[] = effectsOf(item), wearer: FormulaBody | null = null): string[] {
  return [
    ...(item.grade ? [gradeLabel(item.rar, item.grade)] : []),
    ...(item.damageType ? [DAMAGE_WORD[item.damageType]] : []),
    ...(item.revive ? [REVIVE_TEXT] : []),
    ...(item.rankCap && !item.revive ? [RANK_CAP_TEXT] : []),
    ...(item.key ? [gateKeyText(item.key.rank)] : []),
    ...opLines(ops, itemSource(item).tier, R, wearer),
  ];
}

/** An op with an amount: what a use outside a fight rolls and applies to a hunter. */
export type AmountOp = Extract<Op, { readonly op: 'damage' | 'heal' | 'mana' | 'fatigue' }>;
/** The dice one use of `o` rolls at `tier`, in reading order. */
export const amountDice = (o: AmountOp, tier: number): Dice[] => diceOf(atTier(o.amount, tier));
/**
 * What `o` comes to outside a fight, rounded: its formula at `tier` with the dice `amountDice` asked for, the hunter both
 * user and target (an item or a skill used on oneself; a damage op that goes to another reads the user's numbers too).
 */
export const amountOn = (o: AmountOp, tier: number, body: FormulaBody, dice: readonly number[]): number =>
  Math.round(evaluate(atTier(o.amount, tier), { user: body, target: body, charge: 0, dice }));
