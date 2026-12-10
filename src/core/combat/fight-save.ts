// fight-save.ts: what one fight command writes to the save, as one step (implicit audit row 13): the fight the reducer
// answered, what it came from (`fightRefs`), each write-back the reducer asked for on this phone (a hunter's totals
// through `sheetEdit`, a shadow's HP), and each player's totals put in the outbox. gates/world.ts `gateFought` wraps
// `fought` to mark a gate when the command starts that gate's fight (row 85), and combat.js `send` is its one caller,
// through `store.apply`, so a command is written whole or not at all, and a tab that may not write refuses the fight as
// it refuses the rest. What reaches outside the save comes after the write, from what was written: the outbox's send,
// the news, and the dice the fight still waits for (`owed` in fight.ts), which a reload reads from the stored fight again.
//
// An item used in the fight leaves its bag in the same write as the use (implicit audit 2, N1, and 3, C1): the reducer
// emits one `itemSpent` effect per resolved item `act` by a hunter's row, and `fought` takes one from this phone's
// hunter for each local effect or posts the room's `spent` message for each remote effect (single commands and batches
// alike). A use the fight refuses emits no `itemSpent` and writes nothing, so it costs nothing.
//
// A grant to a hunter this phone's fight holds (an award, a quest's reward, XP) puts what the sheet does not hold while
// the fight does (grant.ts `Granted.fight`) on the hunter's row in the grant's own write: `heldCommands` are the fight's
// commands for those parts, reduced as one (fight.ts `reduceAll`) and written by `fought` with the grant's step as its
// `also` (combat.js `held`, hunter.js `grantWrite`). The reward is paid with its statuses on the rows, or not at all.
import { rankSeen, rowFacts } from './fight-facts.ts';
import { record } from '../hunter/chronicle.ts';
import type { Save } from '../save.ts';
import type { Rank, Rules } from '../rules.ts';
import type { Command, Effect, Ended, Fight, Result } from './fight-types.ts';
import { statusKey } from './effect-ops.ts';
import type { StatusDef } from './effect-ops.ts';
import { grantLines, newRewards } from '../rewards.ts';
import type { Rewards } from '../rewards.ts';
import { statusGrant } from './fight-view.ts';
import type { StatusIn } from '../hunter/conditions.ts';
import { isStateChip } from '../hunter/chips.ts';
import type { Seat } from '../role.ts';
import { standsFor } from '../protocol.ts';
import type { RoomCode, RoomEvent } from '../protocol.ts';
import { gmHolds } from '../sync/fight-heard.ts';
import type { TableSeen } from '../sync/fight-heard.ts';
import { atHunter, isRefused, refuse } from '../save-step.ts';
import type { Refused, Step } from '../save-step.ts';
import { sheetEdit, statusGiven } from '../hunter/grant.ts';
import { setShadowHp } from '../hunter/shadows.ts';
import { atOutbox, post } from '../sync/outbox.ts';
import { spendItem } from '../hunter/use.ts';
import { heardStep } from '../item-refs.ts';
import type { GateId, MonsterId, SheetKey } from '../ids.ts';
import type { CombatantId } from './ability-types.ts';

/** What a command links the fight to when it is taken: the gate it was started from, each new monster row's bestiary entry. */
export type Links = { readonly gate?: GateId | null; readonly monsters?: Readonly<Record<CombatantId, MonsterId>> };
/**
 * A player's totals as the room event the view made for them, posted under what it stands for (protocol.ts `standsFor`)
 * so only the latest waits.
 */
export type Totals = RoomEvent;
/**
 * What a command writes beside the fight: its links (null for none), the room the players' totals go to (null when
 * this phone is in none), those totals (one for each `sendRemote` or `sendRemoteShadow` effect), `spent` (one room
 * `spent` event per remote `itemSpent` effect in `r.effects`, in order), and `also`, a step of another module the
 * command's write carries (a gate's start mark, or a shadow risen from a corpse joining its army), or none.
 */
export type Beside = {
  readonly links: Links | null; readonly room: RoomCode | null; readonly totals: readonly Totals[];
  readonly also?: Step<Save> | null;
  /** The room `spent` events matching each remote `itemSpent` effect in `r.effects`, in order, or none. */
  readonly spent?: readonly RoomEvent[];
  /** The `shadow` or `bloodExtract` message for a player's hunter whose extraction this command records succeeded (shadows.js), or none. */
  readonly risen?: RoomEvent | null;
  /** The `noted` messages of the players' hunters in a fight this command ended (fight-facts.ts `remoteFacts`), or none. */
  readonly noted?: readonly RoomEvent[];
};

/** One write-back of `fx` on this phone's save; a hunter or shadow no longer here, or a write its state refuses, is left. */
function wroteBack(save: Save, fx: Effect, R: Rules): Save {
  const next = fx.type === 'vitals'
    ? atHunter(fx.hunterId, h => sheetEdit(h, { type: 'totals', life: fx.life, mana: fx.mana, fatigue: fx.fatigue, statuses: fx.statuses, used: fx.used ?? {} }, R))(save)
    : fx.type === 'shadowHp' ? atHunter(fx.hunterId, h => setShadowHp(h, fx.shadowId, fx.hp))(save) : save;
  return isRefused(next) ? save : next;
}

/**
 * The save after the reducer's answer `r` to the save's fight: the fight, its links merged into what it came from (no
 * fight, no links), the write-backs, the item spent, the players' totals posted, the `shadow` message of a shadow risen
 * for a player's hunter, then `also`. A refused command changes nothing (`refused`), and so does a refused `also`, an
 * item this phone's hunter no longer holds (`no-item`), a player's item use in a room whose `spent` events do not match
 * the reducer's remote spends one for one (`no-spent`), or a risen shadow with no room to send it to (`no-room`); the
 * caller tells the command's reason from `r`.
 */
export function fought(save: Save, r: Result, b: Beside, R: Rules): Save | Refused {
  if (r.effects.some(x => x.type === 'refused')) return refuse('refused');
  const { fightRefs: was, ...rest } = save;
  let s: Save = { ...rest, fight: r.fight };
  if (r.fight) {
    const refs = was ?? { gate: null, monsters: {} }, l = b.links;
    s.fightRefs = l ? { gate: l.gate !== undefined ? l.gate : refs.gate, monsters: { ...refs.monsters, ...(l.monsters ?? {}) } } : refs;
  }
  for (const fx of r.effects) s = wroteBack(s, fx, R);
  // the fight ended: each hunter of this phone in it remembers it (fight-facts.ts), in this write, so the store notices it here
  if (r.fight?.phase === 'ended' && r.effects.some(x => x.type === 'ended')) s = foughtFacts(s, r.fight);
  // reducer-owned item spends: one bag spend per local `itemSpent` effect, and one queued room `spent` per remote effect
  for (const fx of r.effects) {
    if (fx.type === 'itemSpent' && fx.kind === 'local') {
      const t = atHunter(fx.hunterId, h => spendItem(h, fx.item, R))(s);
      if (isRefused(t)) return t;
      s = heardStep(t);
    }
  }
  const remoteSpends = r.effects.filter((fx): fx is Extract<Effect, { type: 'itemSpent'; kind: 'remote' }> => fx.type === 'itemSpent' && fx.kind === 'remote');
  const room = b.room;
  if (room && remoteSpends.length > 0) {
    const events = b.spent ?? [];
    const matched = events.length === remoteSpends.length && remoteSpends.every((fx, i) => {
      const ev = events[i];
      return ev?.type === 'spent' && ev.payload.to.length === 1 && ev.payload.to[0] === fx.remote && ev.payload.item === fx.item;
    });
    if (!matched) return refuse('no-spent');
    s = atOutbox(box => events.reduce((x, ev) => post(x, room, { kind: 'event', event: ev }).box, box))(s);
  }
  // a shadow that rose for a player's hunter reaches it only through the room: with no room the outcome is not kept either
  if (b.risen) { if (!room) return refuse('no-room'); const ev = b.risen; s = atOutbox(box => post(box, room, { kind: 'event', event: ev }).box)(s); }
  if (room && b.noted?.length) { const n = b.noted; s = atOutbox(box => n.reduce((x, ev) => post(x, room, { kind: 'event', event: ev }).box, box))(s); }
  if (room && b.totals.length) s = atOutbox(box => b.totals.reduce((x, t) => post(x, room, { kind: 'event', event: t }, standsFor(t)).box, box))(s);
  return b.also ? b.also(s) : s;
}

/** The name of the gate this phone's fight came from, '' for none (a fight fact's `gate`). */
export const fightGateName = (save: Pick<Save, 'fightRefs' | 'gates'>): string => { const gid = save.fightRefs?.gate ?? null; return gid ? save.gates.find(g => g.id === gid)?.name ?? '' : ''; };
/** `save` with each local hunter row of the ended fight `f` given its facts (`rowFacts`): the gate it came from by name. */
function foughtFacts(save: Save, f: Ended): Save {
  const gate = fightGateName(save);
  let s = save;
  for (const row of f.rows) {
    const holder = row.holder;
    if (row.kind !== 'hunter' || holder?.kind !== 'local') continue;
    s = { ...s, hunters: s.hunters.map(h => (h.id === holder.hunterId ? record(h, ...rowFacts(f, row.id, h.rank, gate)) : h)) };
  }
  return s;
}

// ── a grant's parts on the rows of the hunters it pays (close audit, V2's last row) ──
/** What a grant hands to the fight for row `cid` (grant.ts `Granted.fight`): the statuses to put on it, and a level-up's refill. */
export type HeldParts = { readonly cid: CombatantId; readonly statuses: readonly StatusIn[]; readonly refill: boolean };
/** The statuses of a grant a row takes: each with its def (its own, else the rules' under its key), never a state chip. */
export function rowStatuses(list: readonly StatusIn[], R: { readonly conditions: Readonly<Record<string, StatusDef>> }): (StatusIn & { readonly def: StatusDef })[] {
  return list.flatMap(s => { const def = s.def ?? R.conditions[s.key]; return def && !isStateChip(s.key) ? [{ ...s, def }] : []; });
}
/** The reward window's lines for the statuses a row took (`rowStatuses`), written with the grant (hunter.js `settle`). */
export const heldLines = (list: readonly StatusIn[], R: Rules): string[] =>
  grantLines(R, { ...newRewards(), statuses: rowStatuses(list, R).map(s => ({ key: statusKey(s.key), rounds: s.rounds ?? null, def: s.def })) });
/**
 * The fight's commands that put `parts` on their rows: a `status` for each status the row takes (`rowStatuses`) from the
 * GM at the status's source tier, then a level-up's `refill`, which the reducer works out on the row as those statuses
 * left it and from the hunter's life (fight.ts `refill`), never from the row as it was before them.
 */
export function heldCommands(parts: readonly HeldParts[], R: Rules): Command[] {
  return parts.flatMap(p => {
    const statuses = rowStatuses(p.statuses, R).map((s): Command => ({ type: 'status', id: p.cid, add: statusGrant(s.key, s.def, s.rounds ?? null, s.source?.tier ?? 0, R) }));
    return p.refill ? [...statuses, { type: 'refill', id: p.cid }] : statuses;
  });
}

// ── who a fight holds (implicit audit 3, CU1) ──
/** Whom a question is about: a hunter of this phone, or a player's hunter by its sheet key. */
export type Held = { readonly hid: string } | { readonly key: string };
/** What a grant hands to a fight for one hunter (hunter.js `grantWrite` puts it on the hunter's row when this phone's fight holds it). */
export type HeldFor = { readonly who: Held; readonly statuses: readonly StatusIn[]; readonly refill: boolean };
/**
 * What a reward hands to the rows of the players' hunters `keys` that this phone's fight holds: its statuses, each from
 * the GM at that hunter's rank (grant.ts `statusGiven`, the rank from its sheet in `sheets`, `rankSeen` when the sheet is
 * not on this phone), and no refill. A hunter of this phone gets its parts from `grant` (`Granted.fight`); a player's
 * hunter is granted on its own phone, so the GM's phone makes the row's part here and the message carries the rest.
 */
export const playerHeld = (sheets: readonly { readonly key: SheetKey; readonly data: { readonly rank: Rank } }[], keys: readonly SheetKey[], statuses: Rewards['statuses']): HeldFor[] =>
  keys.map(key => ({ who: { key }, statuses: statuses.map(s => statusGiven(s, rankSeen(sheets.find(x => x.key === key)?.data.rank ?? null))), refill: false }));
/**
 * Where a hunter's HP, mana, fatigue and statuses live while a fight holds it, the one answer to "is this hunter in a
 * fight": a row of this phone's fight, set up or running (`row`, its id), the GM's fight on a player's phone (`gm`:
 * fight-heard.ts `gmHolds` of `key`, this phone's sheet key for the hunter, by the room's fight doc or the fight's last
 * message), or its sheet (null). A hunter of this phone that no row holds is not in a fight, whoever else this phone's
 * fight holds.
 */
export function fightHold(fight: Fight | null, who: Held, room: TableSeen & { readonly seat: Seat; readonly key: SheetKey | null }): { readonly at: 'row'; readonly cid: CombatantId } | { readonly at: 'gm' } | null {
  if (fight && fight.phase !== 'ended') {
    const r = fight.rows.find(x => ('key' in who ? x.holder?.kind === 'remote' && x.holder.remote === who.key : x.holder?.kind === 'local' && x.holder.hunterId === who.hid));
    if (r) return { at: 'row', cid: r.id };
  }
  return 'hid' in who && room.seat === 'player' && room.key !== null && gmHolds(room, room.key) ? { at: 'gm' } : null;
}
