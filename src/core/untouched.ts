// untouched.ts: whether nothing was ever played on a hunter. Pure. The one blank-hunter rule: party.ts (the GM's Add
// party) and src/core/sync/claim.ts (recovering a released seat) both read it. It sits at the top of src/core, not in
// src/core/hunter: hunter/ already loads sync/, so sync/claim.ts loading it from hunter/ would make a peer directory
// cycle that tests/deps.test.ts refuses.
import { newHunter } from './hunter/hunter.ts';
import type { Hunter } from './save.ts';
import type { Rules } from './rules.ts';

/** Two plain values (what a save holds: numbers, strings, lists and objects) are the same, whatever the key order. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const ka = Object.keys(a), kb = Object.keys(b) as (keyof typeof b)[];
  return ka.length === kb.length && ka.every(k => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** What play changes on a hunter: everything but who it is (id, name, emblem, color, figure, the seed mark), when it last changed, its tutorial state, and the daily quest every new hunter gets with its own id and day. */
function played(h: Hunter): unknown {
  const { id: _id, name: _name, emblem: _emblem, color: _color, figure: _figure, seed: _seed, updatedAt: _at, tutorial: _tutorial, quests, daily, ...rest } = h;
  return { ...rest, quests: quests.filter(q => q.kind !== 'daily'), streak: daily.streak, lastCompleteKey: daily.lastCompleteKey };
}

/**
 * Whether nothing was ever played on hunter `h`: all that play changes is as `newHunter` makes it under rules `R` (no
 * level, XP, gold, stat point, item, skill, title, shadow, quest of its own, condition, note, loadout, boon, build, job
 * or lost HP). Its name is not read. The GM's Add party in a room leaves such a hunter of the GM's own phone out
 * (combat.js), and `claimBlock` (sync/claim.ts) uses it to verify a phone is blank before recovering a released seat.
 */
export const untouched = (h: Hunter, R: Rules): boolean => same(played(h), played(newHunter(R)));
