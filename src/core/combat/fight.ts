// fight.ts: the reworked fight as one pure reducer (docs/agent-handoff/rw/design.md sections 1, 3, 4 and 5). Every change
// goes through `reduce`, which never mutates its input, never rolls and never throws: dice arrive inside commands, and
// what happens outside the fight comes back as effects. The fight's states are one table, `TABLE`, the typecheck checks
// cell by cell; a channel's is fight-channel.ts. Stagger, shields and threat are data with one rule each in resolve.ts
// (rules 13, 15 and 16) and fight-turn.ts (expiry and decay by time), not machines. Types: fight-types.ts. Turns:
// fight-turn.ts. Stored or received fights: fight-parse.ts. A new command is a member of `Command` and its cell in every
// row of `TABLE`, with a test in tests/fight.test.ts.
import { tallied } from './row-tally.ts';
import type { Rules } from '../rules.ts';
import { diceOf } from '../formula.ts';
import type { Dice } from '../formula.ts';
import { covered, covers, defaultPlace, dist, dodgeOptions, filled, fits, GRID_SIDE, ONE, openGrid, pathCost, place, reach, straightCost, TERRAIN, tiles } from './space.ts';
import type { Foot, Place, Shape, Tiles } from './space.ts';
import { acted, cost, interval, opening, paceCost, tick, walkCost } from './timeline.ts';
import type { Tick } from './timeline.ts';
import { isUp, rowHp } from './row-hp.ts';
import { applyStatus, modified, removeStatus, statusOn, statusShield, withMoved, withStatuses, withThreat } from './effect-ops.ts';
import { atTier } from './op-amount.ts';
import type { Body, MonsterRow, Origin, Status, StatusKey } from './effect-ops.ts';
import { actionTime, diceFor, landUse, leftZone, placeOf, ready, resolve } from './resolve.ts';
import { alive, drainWords, landedWords, putBy, stealthAfter } from './land.ts';
import type { DodgeAsked, DodgePick, Resolved, Rolls } from './resolve.ts';
import { react, reactorsFor, reactState, reactStep, withReact } from './fight-react.ts';
import { harmful, hides, hideStarts, holds } from './standing.ts';
import { watched } from './sight.ts';
import { counted, usesGates } from './uses.ts';
import type { Aim } from './resolve.ts';
import { isDamage } from './damage-type.ts';
import { combatantId } from './ability-types.ts';
import type { Ability, CombatantId, Outcome } from './ability-types.ts';
import { channelCan, channelStep, released } from './fight-channel.ts';
import { armyKillOf, eventsOf, raised } from './triggers.ts';
import type { Raised } from './triggers.ts';
import { usurpCopy } from './usurp.ts';
import { burstsOf, consequences, D20, ended, held, holdsSide, logged, marked, omenMove, overIf, partyView, phasedRow, giverOf, payDue, retaunted, rowOf, sentAway, sheetBacks, spreadTo, startTurn, triggered, unscriptedRow, untaunted, unwarded, withRow, zoneEnds } from './fight-turn.ts';
import { refilledRow, rowLifeAfter, rowLifeTakes } from './row-life.ts';
import { mythicJoined, mythicStepped, playsScript, scriptOf } from './mythic.ts';
import { isRefused } from '../save-step.ts';
import { summonRow } from './rows.ts';
import { itemOfAbility } from '../registry/abilities.ts';
import { crowded } from './summons.ts';
import { canRiseFor, riseBonus, riseDc, risenRow, risePassed, riseState, riseStep } from './rise.ts';
import { FORCED_FACES, line, useLog, MAX_ROWS, MAX_STATUSES, pendingKey, shadowFieldCap } from './fight-types.ts';
import { clipForAbility, figureCanRecolor, figureFitsFootprint, isSpritePngId } from '../registry/sprites/figure-sheet.ts';
import { isMonsterFigureColor } from '../registry/sprites/palettes.ts';
import { NPC_SKILLS } from '../registry/npcs.ts';
import { partyHeadcount, partyScaleFactor, scaleTweak } from './party-scale.ts';
import { forcesRead, fudgeStep, NO_FUDGE } from './fudge.ts';
import { attemptsLeft, extractAttemptsMax, extractionStep, UNTRIED } from './extraction.ts';
import { adjustRollStep, bloodExtractionCheck, clearRollAdjust, extractionCheck, plainRollCheckText, rollCheckText, validExtractRoll, validForcedFace, validRollAdjust } from './roll-adjust.ts';
import { entryKey, MAX_ZONE_TILES, MAX_ZONES, oldEnough, placeZone, pricedZones, zoneActed, zonesErased, zoneStep } from './zones.ts';
import type { Zone } from './zones.ts';
import { useSentence } from './use-line.ts';
import type { UseHead } from './use-line.ts';
import type { Command, CommandType, Ctx, DodgeWait, Effect, Fight, HeldUse, LogLine, NewRow, Opening, Refusal, Result, Running, Setup } from './fight-types.ts';

export * from './fight-types.ts';
export { channelCan, channelStep } from './fight-channel.ts';

type Fx = Effect[];
const refused = (fight: Fight | null, reason: Refusal): Result => ({ fight, effects: [{ type: 'refused', reason }] });
const done = (fight: Fight | null, fx: Fx): Result => ({ fight, effects: fx });

// ── the table ──
/** The fight's states: no fight, and each phase. */
export const FIGHT_STATES = ['none', 'setup', 'running', 'ended'] as const;
export type FightState = (typeof FIGHT_STATES)[number];
export const stateOf = (f: Fight | null): FightState => f?.phase ?? 'none';
type In<S extends FightState> = S extends 'none' ? null : Extract<Fight, { phase: S }>;
type Step<S extends FightState, T extends CommandType> = (f: In<S>, cmd: Extract<Command, { type: T }>, ctx: Ctx) => Result;
/** For one state: what each command does there. `null` means it does not apply: the command is refused and nothing changes. */
type Row<S extends FightState> = { readonly [T in CommandType]: Step<S, T> | null };

// ── who is where ──
const freeAt = (f: Fight, p: Place, except: string | null, foot: Foot = ONE): boolean =>
  fits(f.grid, p, foot, filled(f.rows.filter(r => r.id !== except && alive(r))));
const offGrid = (f: Fight, p: Place, foot: Foot = ONE): boolean =>
  p.x < 0 || p.y < 0 || p.x + foot.w > f.grid.w || p.y + foot.h > f.grid.h;
const placeRefusal = (f: Fight, p: Place, id: string, foot: Foot = ONE): Refusal | null =>
  offGrid(f, p, foot) ? 'offGrid' : freeAt(f, p, id, foot) ? null : 'taken';
/** An aim is a row of the fight or a tile of its grid (a wall too: a blast may be centred on one). */
const aimRefusal = (f: Fight, aim: Aim): Refusal | null =>
  typeof aim === 'string' ? (rowOf(f, aim) ? null : 'noTarget') : offGrid(f, aim) ? 'offGrid' : null;

// ── add, remove, start, end ──
/** A row as it stands in the fight: its sheet worked out from its origin and statuses, at `place`, waiting from `at`. */
function rowFrom(nr: NewRow, place: Place, at: Tick, tie: number, R: Rules): Body {
  const { stats, sheet } = modified(nr.origin, nr.statuses, R);
  return { ...nr, place, stats, sheet, speed: sheet.speed, at, tie };
}
/**
 * Scales a gate foe row (monster or foe NPC) to weighted party headcount `head` using `partyScaleFactor`, updating
 * `origin.tweak`, recomputing `stats`/`sheet`, and adjusting HP through `rowLifeAfter`. Party rows, ally NPCs, shadows,
 * and summons return unchanged.
 */
function scaleRowForParty(r: Body, head: number, R: Rules): Body {
  if (r.side !== 'foe' || r.origin.kind !== 'monster') return r;
  const kind = r.kind === 'monster' ? r.origin.monsterKind : r.kind === 'hunter' && r.npc ? 'normal' : null;
  if (!kind) return r;
  const s = partyScaleFactor(head, kind, r.origin.rank, R);
  if (s.hp === 1 && s.dealt === 1) return r;
  const origin = { ...r.origin, tweak: scaleTweak(r.origin.tweak, s) };
  const { stats, sheet } = modified(origin, r.statuses, R);
  const scaled: Body = { ...r, origin, stats, sheet, speed: sheet.speed };
  if (!isUp(r)) return scaled;
  const curHp = rowHp(r), oldMax = Math.max(1, r.sheet.hpMax);
  const nextHp = curHp >= oldMax ? sheet.hpMax : Math.max(1, Math.min(sheet.hpMax, Math.round(curHp * (sheet.hpMax / oldMax))));
  return rowLifeAfter(scaled, { type: 'setHp', hp: nextHp });
}
const openingOf = (b: { speed: number; sheet: Body['sheet'] }, o: Opening, now: Tick, R: Rules): Tick => opening(now, b.speed, o.d20 + b.sheet.opening, R.fight);

/**
 * A row as it joins at `now`: its statuses' times, its shield's end and a mythic's phase clock are from its joining
 * (rows.ts builds them from tick 0), so each moves to the fight's now. The one place a joining row's clock starts.
 */
const joined = (nr: NewRow, now: Tick): NewRow => now === 0 ? nr : mythicJoined({
  ...nr, statuses: nr.statuses.map(s => ({ ...s, since: tick(s.since + now), settledAt: tick(s.settledAt + now), until: s.until === null ? null : tick(s.until + now) })),
  shield: nr.shield === null ? null : { ...nr.shield, until: tick(nr.shield.until + now) },
}, now);
/**
 * Rows join, all or none, their statuses from the fight's now (`joined`; 0 in setup). A row without a free place takes
 * its side's next free start (a map's), else its side's default place. While running each needs its opening.
 * Mid-fight joins never change `sizedFor` or resize existing rows; gate foes added into a running `sizedFor` fight
 * (`cmd.partyScaled: true`) enter scaled to that locked `sizedFor`.
 */
function add<F extends Setup | Running>(f: F, cmd: Extract<Command, { type: 'add' }>, ctx: Ctx): Result | F {
  const R = ctx.rules;
  let g: F = f.phase === 'setup' && cmd.partyScaled && !f.partyScaled ? { ...f, partyScaled: true as const } as F : f;
  if (g.phase === 'running' && cmd.partyScaled && g.sizedFor === undefined) {
    g = { ...g, sizedFor: Math.max(1, partyHeadcount([...g.rows, ...cmd.rows], R)) } as F;
  }
  if (f.rows.length + cmd.rows.length > MAX_ROWS) return refused(f, 'tooMany');
  for (const nr of cmd.rows) {
    if (rowOf(g, nr.id)) return refused(f, 'duplicate');
    if (nr.kind === 'shadow') {
      const owner = rowOf(g, nr.owner);
      if (!owner || owner.kind !== 'hunter') return refused(f, 'ownerOut');
      const fielded = g.rows.filter(r => r.kind === 'shadow' && r.owner === owner.id).length;
      if (fielded >= shadowFieldCap(owner.sheet.shadows)) return refused(f, 'shadowCap');
    }
    const asked = nr.place && freeAt(g, nr.place, null, nr.foot) ? nr.place : null;
    const start = asked ? null : cmd.starts?.[nr.side].find(p => freeAt(g, p, null, nr.foot)) ?? null;
    const place = asked ?? start ?? defaultPlace(nr.side, filled(g.rows.filter(alive)), g.grid, R.fight, nr.foot);
    if (!place) return refused(f, 'noPlace');
    const o = cmd.openings.find(x => x.id === nr.id);
    if (g.phase === 'running' && !o) return refused(f, 'needsRoll');
    let base = rowFrom(joined(nr, g.phase === 'running' ? g.now : tick(0)), place, tick(0), 0, R);
    if (g.phase === 'running' && cmd.partyScaled && g.sizedFor !== undefined) {
      base = scaleRowForParty(base, g.sizedFor, R);
    }
    const row = g.phase === 'running' && o ? { ...base, at: openingOf(base, o, g.now, R), tie: o.tie } : base;
    g = { ...g, rows: [...g.rows, row] };
  }
  return logged(g, line(`${cmd.rows.map(r => r.name).join(', ')} ${cmd.rows.length === 1 ? 'joins' : 'join'}.`, [...cmd.rows.map(r => r.id)]), R);
}
const addTo = <F extends Setup | Running>(f: F, cmd: Extract<Command, { type: 'add' }>, ctx: Ctx): Result => {
  const r = add(f, cmd, ctx);
  if ('effects' in r) return r;
  // a row that joins on a zone stands in it from now
  return r.phase === 'running' ? after(f as Running, r as Running, '', null, ctx, []) : done(r, []);
};
const create: Step<'none', 'add'> = (_f, cmd, ctx) => {
  const grid = cmd.grid ?? openGrid(ctx.rules.fight.grid.w, ctx.rules.fight.grid.h);
  const setup: Setup = {
    phase: 'setup', id: cmd.fightId, grid, zones: cmd.zones ?? [], fog: cmd.fog ?? null, rows: [], log: [], banked: 0, had: {}, fudge: NO_FUDGE,
    ...(cmd.partyScaled ? { partyScaled: true as const } : {}),
  };
  const r = add(setup, cmd, ctx);
  return 'effects' in r ? { fight: null, effects: r.effects } : done(r, []);
};

function removeFrom<F extends Setup | Running>(f: F, id: string, R: Rules): F | Refusal {
  const row = rowOf(f, id);
  if (!row) return 'unknown';
  if (f.rows.some(r => r.kind === 'shadow' && r.owner === row.id)) return 'shadowsIn';
  const rows = f.rows.filter(r => r.id !== id).map(r => (r.threat && id in r.threat ? withThreat(r, t => Object.fromEntries(Object.entries(t).filter(([k]) => k !== id))) : r));
  // A foe removed while down keeps the XP it earned the party; the GM's weight on it goes with it.
  const g = { ...f, rows, banked: row.side === 'foe' && !isUp(row) ? f.banked + row.xp : f.banked, fudge: fudgeStep(f.fudge, { kind: 'left', id: row.id }) };
  return logged(g.phase === 'running' ? { ...g, pending: g.pending.filter(p => p.id !== id) } : g, line(`${row.name} leaves the fight.`, [row.id]), R);
}
const removeInSetup: Step<'setup', 'remove'> = (f, cmd, ctx) => { const g = removeFrom(f, cmd.id, ctx.rules); return typeof g === 'string' ? refused(f, g) : done(g, []); };
const removeRunning: Step<'running', 'remove'> = (f, cmd, ctx) => {
  const g = removeFrom(f, cmd.id, ctx.rules);
  if (typeof g === 'string') return refused(f, g);
  const fx: Fx = [];
  // a zone that ends with the row that left is gone
  const h = consequences(g.rows, g, ctx, fx);
  // the row that left, or a summon of it (kits table 2.4), may have been the current one
  return done(cmd.id === f.currentId || !rowOf(h, h.currentId) ? startTurn(h, ctx, fx) : overIf(h, fx, ctx.rules) ?? h, fx);
};

/** Every row's first turn from its opening roll; then the first turn starts. Both sides need someone up who holds the side. Gate fights (`partyScaled`) size foes here from the party rows present and lock `sizedFor`. */
const start: Step<'setup', 'start'> = (f, cmd, ctx) => {
  const R = ctx.rules;
  if (!f.rows.some(r => r.side === 'party' && holdsSide(r, f.rows)) || !f.rows.some(r => r.side === 'foe' && holdsSide(r, f.rows))) return refused(f, 'needBothSides');
  const sizedFor = f.partyScaled ? Math.max(1, partyHeadcount(f.rows, R)) : undefined;
  const rows: Body[] = [];
  for (const r of f.rows) {
    const o = cmd.openings.find(x => x.id === r.id);
    if (!o) return refused(f, 'needsRoll');
    const base = !R.fight.mythic.scripts && playsScript(r) ? unscriptedRow(r, R) : r;
    const row = sizedFor !== undefined ? scaleRowForParty(base, sizedFor, R) : base;
    // a surprised side's openings come `kit.surprise` rounds later, but an alert row's (kits design 8.7.5)
    const late = cmd.surprised === row.side && !holds(row, 'alert') ? R.fight.kit.surprise * R.fight.round : 0;
    rows.push({ ...row, at: tick(openingOf(row, o, tick(0), R) + late), tie: o.tie });
  }
  const { partyScaled: _ps, ...restSetup } = f;
  const running: Running = {
    ...restSetup, phase: 'running', rows, now: tick(0), currentId: rows[0]!.id, pending: [],
    ...(sizedFor !== undefined ? { sizedFor } : {}),
  };
  const fx: Fx = [];
  // who stands in a zone as the fight begins holds it from time 0
  const begins = cmd.surprised ? `The fight begins. The ${cmd.surprised === 'party' ? 'party is' : 'foes are'} surprised.` : 'The fight begins.';
  return done(startTurn(consequences(rows, logged(running, line(begins), R), ctx, fx), ctx, fx), fx);
};

const end = (f: Setup | Running, ctx: Ctx): Result => {
  const fx: Fx = [];
  const up = (['party', 'foe'] as const).filter(side => f.rows.some(r => r.side === side && holdsSide(r, f.rows)));
  return done(ended(f, up.length === 1 ? up[0]! : null, fx, ctx.rules), fx);
};

// ── a turn's actions ──
/** Whether `by` may take this turn's action: in the fight, up, and the current one (or the GM forcing it). */
function actor(f: Running, by: string, force: boolean): Body | Refusal {
  const u = rowOf(f, by);
  if (!u) return 'unknown';
  if (!isUp(u)) return 'down';
  if (!force && by !== f.currentId) return 'notYourTurn';
  return u;
}

/**
 * After `by`'s action: the effects of what changed, then the next turn when it was `by`'s turn, or when the current row
 * can no longer take this one (down, held, or its turn pushed past now by a use out of turn).
 */
function after(before: Running, g: Running, by: string, said: LogLine | null, ctx: Ctx, fx: Fx, forced?: ReadonlySet<string>): Result {
  let x = said ? logged(g, said, ctx.rules) : g;
  // a turn's action spent: its bearer's turn ends (rule 19b's turnEnd, kits design 1.3); and the batch always fires, so
  // the damage no batch has read yet (an `after` reaction's, a settled roll's, a zone price's end) meets the triggers
  // before the command ends: a fall under the low share (triggers.ts `readHurt`)
  x = triggered(x, by && by === g.currentId ? [raised(g.currentId, 'turnEnd')] : [], ctx);
  const h = consequences(before.rows, x, ctx, fx, forced);
  const over = overIf(h, fx, ctx.rules);
  if (over) return done(over, fx);
  const cur = rowOf(h, h.currentId);
  const lost = !cur || !isUp(cur) || held(cur, h.now) || cur.at > h.now;
  return done(by === h.currentId || lost ? startTurn(h, ctx, fx) : h, fx);
}

/** A row about to act or move: a holding or broken channel ends without going off. */
const dropChannel = (u: Body): Body => u.channel && channelCan(u.channel, 'drop') ? { ...u, channel: channelStep(u.channel, { type: 'drop' }) } : u;

/** Strips the open dodge wait from `f`, keeping `dodges` so the next prompt's counter stays monotonic. */
const clearDodge = (f: Running): Running => { const { dodge: _, ...rest } = f; return rest; };
/** Holds `use` on `f` while hunter `ask.who` picks a dodge tile, raising `dodges` so every prompt has a fresh `n`. */
function askDodge(f: Running, use: HeldUse, to: DodgePick, ask: DodgeAsked): Result {
  const n = (f.dodges ?? 0) + 1;
  return done({ ...f, dodges: n, dodge: { n, use, to } }, [{ type: 'dodgeAsked', n, who: ask.who, mode: ask.mode, reach: ask.reach, left: ask.left }]);
}

/** The tiles `id` walked free this turn, which the action that ends the turn is charged for (`actionTime`): the current row's `turnMoved`, and 0 for any other row (a forced act or a release out of turn). */
const walkedBy = (f: Running, id: string): Tiles => tiles(id === f.currentId ? f.turnMoved ?? 0 : 0);

/** The `itemSpent` effect for a resolved use of `a` by `u`: emitted only for a bag item used by a local or remote hunter row. */
function itemSpendEffect(u: Body, a: Ability): Extract<Effect, { type: 'itemSpent' }> | null {
  const item = itemOfAbility(a), h = u.holder;
  if (!item || !h) return null;
  if (h.kind === 'local') return { type: 'itemSpent', by: u.id, item, kind: 'local', hunterId: h.hunterId };
  if (h.kind === 'remote') return { type: 'itemSpent', by: u.id, item, kind: 'remote', remote: h.remote };
  return null;
}

function actWith(f: Running, cmd: Extract<Command, { type: 'act' }>, picks: DodgePick, ctx: Ctx): Result {
  const R = ctx.rules, who = actor(f, cmd.by, cmd.force === true);
  if (typeof who === 'string') return refused(f, who);
  const a = who.abilities.find(x => x.id === cmd.ability);
  if (!a) return refused(f, 'unknownAbility');
  const badAim = aimRefusal(f, cmd.aim);
  if (badAim) return refused(f, badAim);
  const u = { ...dropChannel(who), intent: null };
  const rows = f.rows.map(r => r.id === u.id ? u : r);
  // Rule 4's zone price (kits design 1.4.3): the user must hold a zone of each price's name
  const at = placeOf(cmd.aim, rows, u, f.grid)!, zonePrices = (a.prices ?? []).flatMap(p => (p.kind === 'zone' ? [p] : []));
  if (zonePrices.some(p => !pricedZones(f.zones, u.id, p, at, rows, f.grid, f.now, R).length)) return refused(f, 'zone');
  const taken = [...new Set(zonePrices.flatMap(p => pricedZones(f.zones, u.id, p, at, rows, f.grid, f.now, R)))];
  // the stealth machine (notes-7-stealth.md section 4): a hide that starts out of sight, while a foe that is up has its
  // user in sight, leaves a seen user seen, refused; a channel's at its begin, since its release is never refused
  if (!hideLands(a, u, f, R)) return refused(f, 'seen');
  // rules 2 to 5 (`ready`), plus zone-price `spent` (`taken.length`): a channel pays once at begin; a use lands with the sum
  const ok = ready(a, u, rows, cmd.aim, f.grid, f.now, R, f.fog);
  if (typeof ok === 'string') return refused(f, ok);
  const spend = itemSpendEffect(u, a);
  if (a.channel) {
    const c = acted({ ...counted(ok.paid, a, R), channel: channelStep(null, { type: 'begin', ability: a.id, aim: cmd.aim, spent: ok.spent + taken.length }) }, f.now, actionTime(a, walkedBy(f, u.id), R), R.fight);
    const begun = logged({ ...withRow(f, c), zones: f.zones.filter(z => !taken.includes(z)) }, line(`${u.name} begins to channel ${a.name}.`, [u.id]), R);
    return after(f, zoneEnds(begun, landingOf(taken, f.now, R), rows, ctx), u.id, null, ctx, spend ? [spend] : []);
  }
  const resolved = landUse(a, u, { ...ok, spent: ok.spent + taken.length }, rows, cmd.aim, f.grid, cmd.rolls, f.now, R, f.fog, picks, walkedBy(f, u.id));
  if ('ask' in resolved) return askDodge(f, cmd, picks, resolved);
  if (resolved.ok === false) return refused(f, resolved.reason);
  // table 2.3: a use that resolved is one more spent of an ability limited a fight or a gate
  const r = { ...resolved, bodies: resolved.bodies.map(b => b.id === u.id ? counted(b, a, R) : b) };
  const forced = cmd.force === true && cmd.by !== f.currentId;
  return landed(f, { a, u, rows, aim: cmd.aim, at, rolls: cmd.rolls, r, taken, head: { user: u.name, ability: a.name, how: forced ? 'forced' : 'used' }, by: u.id, spend }, ctx);
}
const act: Step<'running', 'act'> = (f, cmd, ctx) => actWith(f, cmd, {}, ctx);

/** The zones a zone price took whose end lands: those a round old or more (table 2.6). */
const landingOf = (taken: readonly Zone[], now: Tick, R: Rules): Zone[] => taken.filter(z => zoneStep({ at: 'laid' }, { type: 'price', old: oldEnough(z, now, R) }).lands);

/**
 * A use that landed, as `act` and a channel's `release` hand it on: the ability, its user and the rows as the use found
 * them, its aim (a body it picked, or a tile) and the tile that is, its rolls, what `landUse` answered (with what the command does to its user: a use counted, a channel
 * gone off; and the reactions it set off), the zones its price takes now, who used what and how (its log line's subject, use-line.ts), and who acted (none
 * for a broken channel going off out of its user's turn, which is no turn's action).
 */
type Landed = {
  readonly a: Ability; readonly u: Body; readonly rows: readonly Body[]; readonly aim: Aim; readonly at: Place;
  readonly rolls: Rolls; readonly r: Extract<Resolved, { readonly ok: true }>; readonly taken: readonly Zone[];
  readonly head: UseHead; readonly by: string;
  readonly spend?: Extract<Effect, { type: 'itemSpent' }> | null;
};
/**
 * What follows a use that landed, the one path of `act` and `release`, so a rule added here holds for both: acting on a
 * foe or a place ends its user's untargetable ward (kits design 8.1); its stealth events (`useStealth`); one log line
 * naming each target's outcome and what the user's lifesteal and damage to shield gave it (rule 20, `drainWords`); the zones its price took end and its own goes down (rule 18b); a summon (18d); a corpse rise (`risen`); a zone act (kits 8.5.4),
 * whose bodies, as a shove's, pay no entry (8.3.4, 8.5.5); the tally; its triggers (19b); the `after` reactions (19c);
 * then the next turn.
 */
function landed(f: Running, use: Landed, ctx: Ctx): Result {
  const R = ctx.rules, { a, u, rows, aim, at, taken } = use, reacted = use.r.reacted;
  // acting on a foe or a place ends the user's untargetable ward, after the use (kits design 8.1)
  const ends = (a.aim === 'foe' || a.aim === 'place') && !hides(a);
  const warded = ends ? use.r.bodies.map(b => b.id === u.id ? unwarded(b, f.now, R) : b) : use.r.bodies;
  const r = { ...use.r, bodies: useStealth(a, u, aim, use.r.outcomes, warded, f.now, R) };
  const drank = drainWords({ healed: r.drained, stored: r.stored });
  const quietCorpse = a.aim === 'corpse' && !a.effect && !a.ops.length;
  const told = quietCorpse ? [] : r.outcomes.map(o => ({ target: rowOf(f, o.target)?.name ?? o.target, self: o.target === u.id, avoid: o.avoid, crit: o.crit, dealt: o.dealt, type: o.type }));
  const said = [
    ...reacted.said, ...reacted.lethal,
    ...(drank ? [`${u.name} ${drank}`] : []),
    ...r.bursts.map(b => { const p = landedWords(b.landed, id => rowOf(f, id)?.name ?? id); return `${rowOf(f, b.bearer)?.name ?? b.bearer}'s ${b.label} goes off${p.length ? ` (${p.join(', ')})` : ''}`; }),
  ];
  // the zones its price ends land their ends when old enough (table 2.6), then its own zone goes down (rule 18b, the cap per owner)
  const rest = f.zones.filter(z => !taken.includes(z));
  const left = leftZone(a, u, at, f.grid, f.now, rest, R);
  const placed = left ? placeZone(rest, left, R) : { zones: rest, evicted: [] };
  const useLine = `${useSentence(use.head, told, a.aim !== 'self' && a.aim !== 'corpse')}${said.map(x => ` ${x}.`).join('')}${left ? ` ${left.name} covers the ground.` : ''}${placed.evicted.length ? ` ${placed.evicted.map(z => z.name).join(', ')} ends.` : ''}`;
  const about = [u.id, ...reacted.about, ...r.outcomes.map(o => o.target), ...r.bursts.flatMap(b => [b.bearer, ...b.landed.map(l => l.target)])];
  const useCue = { by: u.id, kind: clipForAbility(a, R), to: a.aim === 'self' ? null : at };
  const used0 = risen(summoned(zoneEnds(logged({ ...f, rows: r.bodies, zones: placed.zones }, useLog(useLine, about, [...(left ? [left.id] : []), ...placed.evicted.map(z => z.id)], useCue), R), landingOf(taken, f.now, R), rows, ctx), a, u.id, ctx), a, u.id, aim, use.rolls, ctx);
  // a zone act (kits design 8.5.4): erase removes foe fields without triggering their end or moving anyone; shift/grow onto a body pays it no entry (8.5.5)
  let used = used0, zoneMoved = false;
  if (a.zoneAct?.act === 'erase') {
    const e = zonesErased(used0.zones, u.side, { act: 'erase', name: a.zoneAct.name, by: a.zoneAct.by }, at, used0.rows, used0.grid, used0.now, R);
    if (e.erased.length) used = logged({ ...used0, zones: e.zones }, line(`${e.erased.map(x => x.name).join(', ')} erased.`, [], e.erased.map(x => x.id)), R);
  } else if (a.zoneAct) {
    const z = zoneActed(used0.zones, u.id, { act: a.zoneAct.act, name: a.zoneAct.name, by: a.zoneAct.by }, at, used0.rows, used0.grid, used0.now, R);
    if (z.acted) {
      used = logged({ ...used0, zones: z.zones }, line(`${z.acted.name} ${a.zoneAct.act === 'shift' ? 'moves' : 'widens'}.`, [], [z.acted.id]), R);
      zoneMoved = true;
    }
  }
  const pushedIn = new Set<string>(zoneMoved ? used.rows.map(b => b.id) : r.shoved);
  const usurpEvents: Raised[] = [];
  if (a.usurp) {
    for (const o of r.outcomes) {
      if (o.avoid !== 'caught' || o.target === u.id) continue;
      const actorNow = rowOf(used, u.id), t = rowOf(used, o.target);
      if (!actorNow || !isUp(actorNow) || !t || !isUp(t) || t.side === actorNow.side) continue;
      const res = usurpCopy(actorNow, t, a.usurp.amp, used.now, R);
      if (!res) continue;
      used = logged(withRow(used, res.target), line(`${actorNow.name} usurps ${res.copied.name} (${t.name} ${res.dealt}).`, [actorNow.id, t.id]), R);
      if (res.down) {
        usurpEvents.push(raised(actorNow.id, 'kill', t.id));
        const ak = armyKillOf(actorNow, res.target);
        if (ak) usurpEvents.push(ak);
        usurpEvents.push(raised(t.id, 'down', actorNow.id));
      }
      for (const k of res.gained) {
        if (res.target.statuses.some(s => s.key === k && harmful(s.def))) usurpEvents.push(raised(actorNow.id, 'imposed', t.id, [], k));
        usurpEvents.push(raised(t.id, 'statusGained', actorNow.id, [], k));
      }
    }
  }
  const scored = { ...used, rows: tallied(used.rows, { type: 'used', by: u.id, ability: a, outcomes: r.outcomes }) };
  const fired = triggered(scored, [...eventsOf(a, u.id, r.outcomes, rows, scored.rows), ...usurpEvents], ctx);
  const fx: Fx = [{ type: 'used', by: u.id, ability: a.id, line: useLine }, ...(use.spend ? [use.spend] : []), ...critsOf(r.outcomes), ...burstsOf([...r.bursts, ...reacted.bursts])];
  return after(f, afterReactions(fired, u.id, r.outcomes, R, reacted.count, fx), use.by, null, ctx, fx, pushedIn);
}

/**
 * Rule 18d (kits design 1.9): an ability that summons calls a row to its user's side, at the first free tile nearest the
 * user (by distance, then `y`, then `x`), its first turn a standard interval from now with no opening die. A summon of
 * an owner who already holds `kit.summons` sends the oldest away first. With no free tile, or `MAX_ROWS` in the fight,
 * nobody comes.
 */
function summoned(f: Running, a: Ability, by: CombatantId, ctx: Ctx): Running {
  const R = ctx.rules, u = rowOf(f, by);
  if (!a.summon || !u || !isUp(u)) return f;
  const g = sentAway(f, crowded(f.rows, u.id, 'timed', R.fight.kit.summons), 'leaves because a newer summon took its place', ctx);
  if (g.rows.length >= MAX_ROWS) return g;
  const d = Math.max(g.grid.w, g.grid.h), spots: Place[] = [];
  for (let y = 0; y < g.grid.h; y++) for (let x = 0; x < g.grid.w; x++) if (Math.max(Math.abs(x - u.place.x), Math.abs(y - u.place.y)) <= d) spots.push(place(x, y));
  const at = spots.filter(p => freeAt(g, p, null)).sort((p, q) => reach(u, p) - reach(u, q) || p.y - q.y || p.x - q.x)[0];
  if (!at) return g;
  let n = 1;
  while (rowOf(g, `${u.id}~${g.now}-${n}`)) n++;
  const nr = summonRow(u, a.summon, combatantId(`${u.id}~${g.now}-${n}`), g.now, R);
  const base = rowFrom(nr, at, tick(0), 0, R), row = { ...base, at: tick(g.now + interval(base.speed, paceCost('standard', R.fight), R.fight)) };
  return logged({ ...g, rows: [...g.rows, row] }, line(`${u.name} calls ${row.name}.`, [u.id, row.id]), R);
}

/**
 * Mid-fight corpse raising (Arise, Wave 2 PR 2): rolls Presence check + `raise.bonus` against `riseDc` using the
 * trailing d20 in `rolls.dice[corpse.id]`. On fail, logs the miss without changing `corpse.rose` or `corpse.extraction`.
 * On pass, evicts the oldest risen row past `maxRisen`, places the risen row on the corpse's tile if free else nearest
 * free tile to it, and marks `corpse.rose = true`.
 */
function risen(f: Running, a: Ability, by: CombatantId, aim: Aim, rolls: Rolls, ctx: Ctx): Running {
  const R = ctx.rules;
  if (!a.raise || typeof aim !== 'string') return f;
  const u = rowOf(f, by), corpse = rowOf(f, aim);
  if (!u || !isUp(u) || !corpse || !canRiseFor(corpse, f.rows, a.raise)) return f;
  const d20 = rolls.dice[corpse.id]?.[diceFor(a, u.tier, R).length - 1];
  if (d20 === undefined) return f;
  const forced = corpse.force ?? null;
  const natural = forced ?? d20;
  const adj = forced !== null ? 0 : (corpse.adjust ?? 0);
  const dc = riseDc(u, corpse, R), bonus = riseBonus(u, a.raise, R);
  const ok = risePassed(natural, bonus, dc, adj, forced);
  const gmCheck = rollCheckText(natural, bonus, adj, dc, forced);
  const plainCheck = plainRollCheckText(natural, bonus, dc);
  const cleared = withRow(f, clearRollAdjust(corpse));
  const nextState = riseStep(riseState(corpse), { type: ok ? 'succeed' : 'fail' });
  if (!ok || nextState !== 'risen') {
    const gmText = `${u.name}'s ${a.name} fails on ${corpse.name} (rolled ${gmCheck}).`;
    const tableText = forced !== null
      ? `${u.name}'s ${a.name} fails on ${corpse.name} (rolled ${plainCheck}).`
      : adj !== 0 ? `${u.name}'s ${a.name} fails on ${corpse.name}.` : undefined;
    return logged(cleared, line(gmText, [u.id, corpse.id], [], tableText), R);
  }
  const g = sentAway(cleared, crowded(cleared.rows, u.id, 'risen', a.raise.maxRisen), 'leaves because a newer risen took its place', ctx);
  if (g.rows.length >= MAX_ROWS) return g;
  const at = freeAt(g, corpse.place, null) ? corpse.place : nearestFreeTile(g, corpse.place);
  if (!at) return g;
  let n = 1;
  while (rowOf(g, `${u.id}~r${g.now}-${n}`)) n++;
  const nr = risenRow(u, corpse, combatantId(`${u.id}~r${g.now}-${n}`), R);
  const base = rowFrom(nr, at, tick(0), 0, R), row = { ...base, at: tick(g.now + interval(base.speed, paceCost('standard', R.fight), R.fight)) };
  const markedRows = g.rows.map(r => r.id === corpse.id && r.kind === 'monster' ? { ...r, rose: true as const } : r);
  const gmText = `${u.name} raises ${row.name} (rolled ${gmCheck}).`;
  const tableText = forced !== null
    ? `${u.name} raises ${row.name} (rolled ${plainCheck}).`
    : adj !== 0 ? `${u.name} raises ${row.name}.` : undefined;
  return logged({ ...g, rows: [...markedRows, row] }, line(gmText, [u.id, corpse.id, row.id], [], tableText), R);
}

/** Nearest walkable free tile to `anchor` on `f.grid` (distance, then `y`, then `x`), or null when none is free. */
function nearestFreeTile(f: Fight, anchor: Place): Place | null {
  const spots: Place[] = [];
  for (let y = 0; y < f.grid.h; y++) for (let x = 0; x < f.grid.w; x++) {
    const p = place(x, y);
    if (freeAt(f, p, null)) spots.push(p);
  }
  return spots.sort((p, q) => dist(p, anchor) - dist(q, anchor) || p.y - q.y || p.x - q.x)[0] ?? null;
}

/**
 * Rule 19c (kits design 8.4.1): after a foe's use and its triggers, each body it landed on (caught or in its ring) sets
 * off the armed `after` reactions that protect it, aimed at the user, within the use's `reactionsPerUse`. Whether one
 * fires at a user already down is the reaction table's (`react`). The thresholds they set off go into `fx`.
 */
function afterReactions(f: Running, by: CombatantId, outcomes: readonly Outcome[], R: Rules, count: { n: number }, fx: Fx): Running {
  const user = rowOf(f, by);
  if (!user) return f;
  const map = new Map(f.rows.map(b => [b.id, b] as const)), said: string[] = [], about: CombatantId[] = [];
  for (const o of outcomes) {
    const t = map.get(o.target);
    if (!t || t.side === user.side || (o.avoid !== 'caught' && o.avoid !== 'ring')) continue;
    for (const r of reactorsFor(map, t, 'after', by, f.now, R)) {
      if (count.n >= R.fight.kit.reactionsPerUse) break;
      const fired = react(map, r.id, by, f.now, R);
      if (!fired) continue;
      count.n++;
      said.push(fired.said);
      about.push(...fired.about);
      fx.push(...burstsOf(fired.bursts));
    }
  }
  return said.length ? logged({ ...f, rows: f.rows.map(b => map.get(b.id)!) }, line(`Then: ${said.join(', ')}.`, [by, ...about]), R) : f;
}

/**
 * The fight's `arm` (kits design 8.4.2): a row arms one of its reactions, or disarms with null; a `turn` reaction names a
 * row of the fight. No time passes, and nothing is logged: a monster's armed reaction is the GM's secret.
 */
function arm<F extends Setup | Running>(f: F, cmd: Extract<Command, { type: 'arm' }>, _ctx: Ctx): Result {
  const u = rowOf(f, cmd.by);
  if (!u) return refused(f, 'unknown');
  if (cmd.ability === null) return u.armed ? done(withRow(f, withReact(u, reactStep(reactState(u), { type: 'disarm' }))), []) : refused(f, 'noChange');
  const a = u.abilities.find(x => x.id === cmd.ability);
  if (!a?.react) return refused(f, 'unknownAbility');
  const on = a.react.when === 'turn' ? cmd.on ?? null : null;
  if (a.react.when === 'turn' && (on === null || on === u.id || !rowOf(f, on))) return refused(f, 'noTarget');
  if (u.armed?.ability === a.id && u.armed.on === on) return refused(f, 'noChange');
  const s = reactStep(reactState(u), { type: 'arm', up: isUp(u) });
  if (s === 'unarmed') return refused(f, 'down');
  return done(withRow(f, withReact(u, s, { ability: a.id, on })), []);
}

/**
 * Whether each hide a use of `a` on its user puts on lands on `u` as it stands now (standing.ts `hideStarts`: where each
 * may start, and whether a foe that is up has `u` in sight, sight.ts `watched`), so a hide on oneself in a foe's sight
 * is refused before anything is paid. A use aimed at another body, or that hides nobody, lands: a hide it puts on a
 * watched body is refused on that body as the use lands (land.ts `landStatus`).
 */
function hideLands(a: Ability, u: Body, f: Running, R: Rules): boolean {
  if (a.aim !== 'self' || !hides(a)) return true;
  const seen = watched(u, f, R);
  return a.ops.every(o => o.op !== 'applyStatus' || hideStarts(u, o.key, o.def, u.tier, seen));
}
/**
 * The stealth events a use raises (notes-7-stealth.md section 4, with the owner's rulings), on `bodies` as it left them:
 * `dealt` on its user when it dealt HP damage to a body of the other side (ruling 6: its own use; a zone or a status it
 * left is not), on each hide but one the use itself put on; and `revealed` on each body of the other side it hit,
 * ruling 2 and the owner's ruling of Nov 21, but the one body a single-target use was aimed at by id. Eyes found that
 * picked body (resolve.ts `pickable`), so a hit on it shows nothing a foe did not see; an area (`isArea`) finds every
 * body it hits on its tile, the one it was aimed at too, and so does any use aimed at a place, a strike at a tile too.
 * A use that only slows or curses a foe gives its user away to nobody.
 */
function useStealth(a: Ability, u: Body, aim: Aim, outcomes: readonly Outcome[], bodies: readonly Body[], now: Tick, R: Rules): Body[] {
  const side = (id: CombatantId) => bodies.find(b => b.id === id)?.side ?? u.side;
  const dealt = outcomes.some(o => isDamage(o.type) && o.dealt > 0 && side(o.target) !== u.side);
  const picked = (id: CombatantId) => !isArea(a.shape) && id === aim;
  const hit = new Set(outcomes.filter(o => o.avoid !== 'out' && !picked(o.target) && side(o.target) !== u.side).map(o => o.target));
  return bodies.map(b => b.id === u.id && dealt ? stealthAfter(b, { type: 'dealt' }, now, R, putBy(a.ops)) : hit.has(b.id) ? stealthAfter(b, { type: 'revealed' }, now, R) : b);
}

/**
 * Whether a shape is an area, which reveals every hidden body it hits (the owner, Nov 21): a radius (of any size, its
 * ring too) or a line that pierces covers tiles, whoever stands on them; a touch, a self and a line that stops at its
 * first body land on one body.
 */
const isArea = (shape: Shape): boolean => shape.kind === 'radius' || (shape.kind === 'line' && shape.pierce);

/** The `crit` effects of a use's outcomes: one per target a critical hit landed on. */
const critsOf = (outcomes: readonly Outcome[]): Fx => outcomes.filter(o => o.crit).map(o => ({ type: 'crit', id: o.target }));

/**
 * A channel goes off: what it costs is read from the state it is released from and whose turn it is (fight-channel.ts
 * `released`): a holding one on its user's turn, costing the ability's time; a broken one at once, out of its user's
 * turn costing no time. It lands what its begin paid (`landUse`), where it was aimed however far that is now; nothing is asked again
 * but its dice. What follows is a use's (`landed`), the same as `act`'s. One that can land nothing (its aim gone, a
 * blink with nowhere to stand) goes off at nothing and ends, so a broken one is never owed for good.
 */
function releaseWith(f: Running, cmd: Extract<Command, { type: 'release' }>, picks: DodgePick, ctx: Ctx): Result {
  const R = ctx.rules, u = rowOf(f, cmd.by);
  if (!u) return refused(f, 'unknown');
  if (!isUp(u)) return refused(f, 'down');
  const c = u.channel;
  if (!c || !channelCan(c, 'release')) return refused(f, 'noChannel');
  const off = released(c, cmd.by === f.currentId ? 'own' : 'other');
  if (!off) return refused(f, 'notYourTurn');
  const a = u.abilities.find(x => x.id === c.ability);
  if (!a) return refused(f, 'unknownAbility');
  const turn = off.costs === 'turn';
  const nothing = (): Result => {
    const done = { ...(turn ? acted(u, f.now, actionTime(a, walkedBy(f, u.id), R), R.fight) : u), channel: off.channel };
    const useCue = { by: u.id, kind: clipForAbility(a, R), to: null };
    return after(f, logged(withRow(f, done), useLog(useSentence({ user: u.name, ability: a.name, how: { charge: c.charge } }, [], true), [u.id], [], useCue), R), turn ? u.id : '', null, ctx, []);
  };
  const at = placeOf(c.aim, f.rows, u, f.grid);
  if (!at) return nothing();
  const r = landUse(a, u, { at, paid: u, spent: c.spent }, f.rows, c.aim, f.grid, cmd.rolls, f.now, R, f.fog, picks, walkedBy(f, u.id));
  if ('ask' in r) return askDodge(f, cmd, picks, r);
  if (r.ok === false) return r.reason === 'needsRoll' ? refused(f, r.reason) : nothing();
  const fired = (b: Body): Body => b.id !== u.id ? b : { ...b, channel: off.channel, ...(turn ? {} : { at: u.at }) };
  return landed(f, { a, u, rows: f.rows, aim: c.aim, at, rolls: cmd.rolls, r: { ...r, bodies: r.bodies.map(fired) }, taken: [], head: { user: u.name, ability: a.name, how: { charge: c.charge } }, by: turn ? u.id : '' }, ctx);
}
const release: Step<'running', 'release'> = (f, cmd, ctx) => releaseWith(f, cmd, {}, ctx);

/**
 * A turn is one free walk, then one action that ends it. The walk is at most a stride, around bodies and walls, and it
 * costs no time and does not end the turn: `at`, `now` and the current row stay, and `turnMoved` records the tiles (a
 * second walk is refused `alreadyMoved`). It goes through `after` with nobody's turn spent, as the GM's drag does, so a
 * row it downs or holds still passes the turn. A dash (design 4.6) is the action: a straight line with no body or wall on
 * it, up to the whole `move` less the tiles already walked this turn, for a standard action's time and `dashFatigue`,
 * and it ends the turn: a charge is how a heavy body closes on an archer, and it costs breath.
 */
const move: Step<'running', 'move'> = (f, cmd, ctx) => {
  const R = ctx.rules, who = actor(f, cmd.by, false);
  if (typeof who === 'string') return refused(f, who);
  if (who.sheet.stride <= 0) return refused(f, 'rooted');
  const dash = cmd.dash === true, walked = f.turnMoved ?? 0;
  if (!dash && walked > 0) return refused(f, 'alreadyMoved');
  if (who.place.x === cmd.to.x && who.place.y === cmd.to.y) return refused(f, 'noMove');
  const bad = placeRefusal(f, cmd.to, who.id, who.foot);
  if (bad) return refused(f, bad);
  const others = filled(f.rows.filter(r => r.id !== who.id && alive(r)));
  const steps = dash ? straightCost(who.place, cmd.to, f.grid, others, who.foot) : pathCost(who.place, cmd.to, f.grid, others, who.foot);
  if (steps === null) return refused(f, 'blocked');
  if (steps > (dash ? Math.floor(who.sheet.move) - walked : who.sheet.stride)) return refused(f, 'tooFar');
  const moved = { ...dropChannel(who), place: cmd.to };
  const u = withMoved(
    dash ? acted({ ...moved, fatigue: Math.min(who.sheet.fatigueMax, who.fatigue + R.fight.dashFatigue) }, f.now, cost(R.fight.dashTime), R.fight) : moved,
    steps,
  );
  const said = logged(withRow(dash ? f : { ...f, turnMoved: steps }, u), line(`${u.name} ${dash ? 'dashes' : 'moves'} ${steps} tile${steps === 1 ? '' : 's'}.`, [u.id]), R);
  return after(f, triggered(said, [raised(u.id, 'moved')], ctx), dash ? u.id : '', null, ctx, []);
};

/**
 * A pass: a standard action's time, or after a free walk only that walk's share of it (`walkCost` of `turnMoved`). A
 * holding channel keeps charging unless it is full, when it ends unspent.
 */
const endTurn: Step<'running', 'endTurn'> = (f, cmd, ctx) => {
  const R = ctx.rules, who = actor(f, cmd.by, false);
  if (typeof who === 'string') return refused(f, who);
  const max = who.abilities.find(a => a.id === who.channel?.ability)?.channel?.max ?? R.fight.channelMax;
  const keeps = who.channel?.state === 'holding' && who.channel.charge < max, walked = f.turnMoved ?? 0;
  const u = acted(keeps ? who : dropChannel(who), f.now, walked > 0 ? walkCost(tiles(walked), R.fight) : paceCost('standard', R.fight), R.fight);
  return after(f, withRow(f, u), u.id, line(keeps ? `${u.name} keeps channeling.` : `${u.name} waits.`, [u.id]), ctx, []);
};

// ── the GM's own moves ──
function setIntent<F extends Setup | Running>(f: F, cmd: Extract<Command, { type: 'setIntent' }>, ctx: Ctx): Result {
  const u = rowOf(f, cmd.by);
  if (!u) return refused(f, 'unknown');
  if (u.kind !== 'monster') return refused(f, 'notMonster');
  if (!isUp(u)) return refused(f, 'down');
  // a mythic's omen is its intent while it stands (fight-view.ts reads it from the standing), so the GM announces no other
  if (u.mythic && u.mythic.at !== 'calm') return refused(f, 'omenStands');
  const a = u.abilities.find(x => x.id === cmd.ability);
  if (!a) return refused(f, 'unknownAbility');
  const badAim = aimRefusal(f, cmd.aim);
  if (badAim) return refused(f, badAim);
  const target = typeof cmd.aim === 'string' ? rowOf(f, cmd.aim)?.name : `(${cmd.aim.x}, ${cmd.aim.y})`;
  return done(logged(withRow(f, { ...u, intent: { ability: a.id, aim: cmd.aim, revealed: false } }), line(`${u.name} will use ${a.name} on ${target}.`, [u.id, ...(typeof cmd.aim === 'string' ? [cmd.aim] : [])]), ctx.rules), []);
}

/** The GM shows an announced intent's numbers. Nothing announced, or shown already, is refused. */
function reveal<F extends Setup | Running>(f: F, cmd: Extract<Command, { type: 'reveal' }>, ctx: Ctx): Result {
  const u = rowOf(f, cmd.by);
  if (!u) return refused(f, 'unknown');
  if (u.kind !== 'monster' || !u.intent) return refused(f, 'noIntent');
  if (u.intent.revealed) return refused(f, 'noChange');
  const a = u.abilities.find(x => x.id === u.intent!.ability);
  return done(logged(withRow(f, { ...u, intent: { ...u.intent, revealed: true } }), line(`${u.name}'s ${a?.name ?? 'intent'} is revealed.`, [u.id]), ctx.rules), []);
}

/** The GM's drag: no time, no path. While running the ground answers it as any move (a zone it leaves or enters). */
function placeRow<F extends Setup | Running>(f: F, cmd: Extract<Command, { type: 'place' }>, ctx: Ctx): Result {
  const u = rowOf(f, cmd.id);
  if (!u) return refused(f, 'unknown');
  if (u.place.x === cmd.to.x && u.place.y === cmd.to.y) return refused(f, 'noMove');
  const bad = placeRefusal(f, cmd.to, u.id, u.foot);
  if (bad) return refused(f, bad);
  const g = withRow(f, { ...u, place: cmd.to });
  if (g.phase === 'running') return after(f as Running, g as Running, '', null, ctx, []);
  return done(g, [{ type: 'moved', id: u.id, to: cmd.to }]);
}

/**
 * A GM's change to one row that takes no time: while running it follows as any change does (a row down, the fight over,
 * the current row's turn lost when it is down or held). The sheet hears of it as of any command's (`reduce`).
 */
function gmChange<F extends Setup | Running>(f: F, row: Body, said: LogLine, ctx: Ctx): Result {
  const was = rowOf(f, row.id)!, g = withRow(f, row);
  // A monster or shadow brought back from 0 returns to the map on its own tile, which another body may hold by now.
  if (!alive(was) && alive(row) && !freeAt(f, row.place, row.id, row.foot)) return refused(f, 'taken');
  if (g.phase === 'running') return after(f as Running, g as Running, '', said, ctx, []);
  return done(logged(g, said, ctx.rules), []);
}

const signed = (n: number): string => n < 0 ? `${n}` : `+${n}`;
/**
 * The GM's hand edit: HP set through the row's life to its HP plus the change (row-life.ts, `setHp`: a dead row stays
 * dead and a defeated monster comes back only by Revive; a set is no damage of the fight, so it fires no `lowHp`), mana
 * and fatigue each added and kept within 0 and its maximum. Nothing
 * to change is refused, and so is a price (`pay`) of more mana than the row holds.
 */
function adjust<F extends Setup | Running>(f: F, cmd: Extract<Command, { type: 'adjust' }>, ctx: Ctx): Result {
  const u = rowOf(f, cmd.id);
  if (!u) return refused(f, 'unknown');
  if (cmd.pay && u.mana < -Math.min(0, cmd.mana ?? 0)) return refused(f, 'mana');
  const to = (v: number, d: number | undefined, max: number): number => Math.max(0, Math.min(max, v + (d ?? 0)));
  const limited = cmd.used && u.abilities.find(a => a.id === cmd.used!.ability && !a.item && usesGates(a).length);
  if (cmd.used && !limited) return refused(f, 'unknownAbility');
  const spent = limited ? Math.max(0, Math.min(ctx.rules.fight.kit.fightUses, Math.round(cmd.used!.spent))) : 0;
  const used = limited && spent !== (u.used?.[limited.id] ?? 0) ? { used: { ...u.used, [limited.id]: spent } } : {};
  const lived = cmd.hp ? rowLifeAfter(u, { type: 'setHp', hp: rowHp(u) + cmd.hp }) : u;
  const row = { ...lived, mana: to(u.mana, cmd.mana, u.sheet.manaMax), fatigue: to(u.fatigue, cmd.fatigue, u.sheet.fatigueMax), ...used };
  const said = ([['HP', rowHp(u), rowHp(row)], ['mana', u.mana, row.mana], ['fatigue', u.fatigue, row.fatigue]] as const).filter(([, a, b]) => a !== b).map(([k, a, b]) => `${k} ${signed(b - a)}`);
  if (limited && 'used' in used) said.push(`${limited.name} uses spent ${spent}`);
  if (!said.length) return refused(f, 'noChange');
  return gmChange(f, row, line(`${u.name}: ${said.join(', ')} (GM).`, [u.id]), ctx);
}

/**
 * A level-up's refill of a hunter's row: the sheet's refill (row-life.ts `refilledRow`) from the row's life, at the
 * maxima the row has now. A dead hunter's row stays at 0 HP, as its sheet does. A row already full changes nothing, and
 * is not refused, so the grant that asks for it is paid.
 */
function refill<F extends Setup | Running>(f: F, cmd: Extract<Command, { type: 'refill' }>, ctx: Ctx): Result {
  const u = rowOf(f, cmd.id);
  if (!u) return refused(f, 'unknown');
  if (u.kind !== 'hunter') return refused(f, 'notHunter');
  const row = refilledRow(u);
  if (rowHp(row) === rowHp(u) && row.mana === u.mana) return done(f, []);
  return gmChange(f, row, line(`${u.name} is refilled: HP ${signed(rowHp(row) - rowHp(u))}, mana ${signed(row.mana - u.mana)} (level up).`, [u.id]), ctx);
}

/**
 * The GM's Revive: dead row `id` stood up at the revive HP through its kind's table (row-life.ts), and every status taken
 * off (the owner, Nov 21: "when a res crystal is used, you cleanse all status effects. Like a poison doesn't immediately
 * re-kill you"). A row that is not dead is refused (`lifeCannot`). No time passes; what follows is any change's
 * (`gmChange`): a row stood up rejoins the turns, and a hunter's sheet hears its new life and its statuses gone.
 */
function revive<F extends Setup | Running>(f: F, cmd: Extract<Command, { type: 'revive' }>, ctx: Ctx): Result {
  const u = rowOf(f, cmd.id);
  if (!u) return refused(f, 'unknown');
  if (!rowLifeTakes(u, 'revive')) return refused(f, 'lifeCannot');
  const row = withStatuses(rowLifeAfter(u, { type: 'revive' }), [], f.phase === 'running' ? f.now : tick(0), ctx.rules);
  return gmChange(f, row, line(`${u.name} is revived (GM).`, [u.id]), ctx);
}

/** The GM's Status window: a status taken off, then one put on with the GM as its source. Nothing to change is refused. */
function status<F extends Setup | Running>(f: F, cmd: Extract<Command, { type: 'status' }>, ctx: Ctx): Result {
  const u = rowOf(f, cmd.id);
  if (!u) return refused(f, 'unknown');
  const now = f.phase === 'running' ? f.now : tick(0), said: string[] = [];
  let list: readonly Status[] = u.statuses;
  const gone = cmd.remove === undefined ? undefined : list.find(s => s.key === cmd.remove);
  if (gone) { list = removeStatus(list, gone.key); said.push(`${gone.def.label} removed`); }
  if (cmd.add) {
    const a = cmd.add, until = a.duration === null ? null : tick(now + a.duration);
    list = applyStatus(list, statusOn(a.def, { key: a.key, source: { id: null, tier: a.tier }, until, since: now, settledAt: now }));
    said.push(`${a.def.label} added`);
  }
  if (!said.length) return refused(f, 'noChange');
  if (list.length > MAX_STATUSES) return refused(f, 'tooMany');
  let row = withStatuses(u, list, now, ctx.rules);
  if (cmd.add) {
    const until = cmd.add.duration === null ? null : tick(now + cmd.add.duration), self = { stats: row.stats, sheet: row.sheet };
    row = { ...row, shield: statusShield(cmd.add.def, row, { user: self, target: self, charge: 0 }, null, now, until, ctx.rules) };
  }
  return gmChange(f, row, line(`${u.name}: ${said.join(', ')} (GM).`, [u.id]), ctx);
}

/** The dice for a waiting per-round op: paid now, the first one waiting for that row and status. */
const settleDue: Step<'running', 'settle'> = (f, cmd, ctx) => {
  const i = f.pending.findIndex(p => p.id === cmd.id && pendingKey(p) === cmd.key);
  const p = f.pending[i];
  if (!p) return refused(f, 'nothingDue');
  const rest = f.pending.filter((_, k) => k !== i);
  if ('spread' in p) {
    if (cmd.dice.length !== p.spread.targets.length || cmd.dice.some(d => !Number.isInteger(d) || d < 1 || d > D20.sides)) return refused(f, 'needsRoll');
    return after(f, spreadTo({ ...f, pending: rest }, p.spread, cmd.dice, ctx.rules), '', null, ctx, []);
  }
  if (cmd.dice.length !== diceOf(atTier(p.due.op.amount, p.due.tier)).length) return refused(f, 'needsRoll');
  const row = rowOf(f, cmd.id)!;
  const paid = payDue(row, p.due, cmd.dice, f.now, ctx.rules, giverOf(f, row.statuses, p.due.key));
  let g: Running = { ...withRow(f, paid), pending: rest };
  const st = row.statuses.find(s => s.key === cmd.key || entryKey(s.key) === cmd.key);
  const what = st?.def.label ?? cmd.key;
  if (isUp(row) && !isUp(paid)) {
    const srcId = p.due.sourceId ?? st?.source.id ?? null, src = srcId === null ? undefined : rowOf(g, srcId);
    const killEvents = [
      ...(srcId === null ? [] : [raised(srcId, 'kill', paid.id)]),
      ...(armyKillOf(src, paid) ? [armyKillOf(src, paid)!] : []),
      raised(paid.id, 'down', srcId),
    ];
    g = triggered(g, killEvents, ctx);
  }
  return after(f, g, '', line(`${row.name}: ${what} takes effect.`, [row.id]), ctx, []);
};

/**
 * The GM's hidden weight on the fight's dice (notes-8-fudge.md section 2), through `fudgeStep`: a side's or a row's
 * weight, or a row's forced next roll. A weight that is not a whole number, or a forced face that is not 1 or 20, is
 * refused, and so is a row not in the fight. What is set already leaves the fight as it was, unrefused, so a replay or
 * a double tap changes nothing. No time passes and nothing is logged: the weight is the GM's secret.
 */
function fudge<F extends Setup | Running>(f: F, cmd: Extract<Command, { type: 'fudge' }>, _ctx: Ctx): Result {
  const s = cmd.set;
  if (s.kind === 'weight' ? !Number.isSafeInteger(s.n) : s.face !== null && !FORCED_FACES.includes(s.face)) return refused(f, 'fudgeValue');
  const id = s.kind === 'force' ? s.id : s.scope.kind === 'row' ? s.scope.id : null;
  if (id !== null && !rowOf(f, id)) return refused(f, 'unknown');
  const next = { ...f, fudge: fudgeStep(f.fudge, s) };
  return done(next.fudge === f.fudge ? f : next, []);
}

// ── a mythic's script (notes-11-keystones.md, design B.3 and B.4) ──
const sameAim = (x: Aim, y: Aim): boolean => typeof x === 'string' || typeof y === 'string' ? x === y : x.x === y.x && x.y === y.y;
/**
 * The `act` of the fight's `landing` state (design B.3, "The fight's own table gains a running state"): the mythic whose
 * omen stands lands it, taking only its landing move (`omenMove`) at the aim it was announced at; any other ability or
 * aim is refused `omenDue`. No taunt binds it (`untaunted`): a taunt answers an omen only where the omen names it. A
 * move that cannot reach its aim (its body gone, down, hidden, or out of range: `noTarget`, `range`) fizzles: nothing
 * lands, the turn is spent. A move that lands puts its `self` status on the mythic (a doom's Crescendo), and what follows
 * is any use's (`landed`). A forced act of another row is `act`'s.
 */
function landOmenWith(f: Running, cmd: Extract<Command, { type: 'act' }>, picks: DodgePick, ctx: Ctx): Result {
  const state = runningState(f);
  if (state.at !== 'landing' || cmd.by !== state.id) return actWith(f, cmd, picks, ctx);
  const R = ctx.rules, u = rowOf(f, state.id)!, m = omenMove(u, R);
  if (!m) return actWith(f, cmd, picks, ctx);
  if (cmd.ability !== m.ability.id || !sameAim(cmd.aim, m.aim)) return refused(f, 'omenDue');
  const free = untaunted(u), rows = f.rows.map(r => r.id === u.id ? free : r);
  const r = resolve(m.ability, free, rows, m.aim, f.grid, cmd.rolls, f.now, R, f.fog, picks);
  if ('ask' in r) return askDodge(f, cmd, picks, r);
  if (r.ok === false && r.reason !== 'noTarget' && r.reason !== 'range') return refused(f, r.reason);
  const used = r.ok ? retaunted(r.bodies.find(b => b.id === u.id)!, u, f.now, R) : u;
  if (!playsScript(used)) return refused(f, 'notMythic');
  const stood = mythicStepped<Body>({ ...used, intent: null }, { type: r.ok ? 'land' : 'fizzle' });
  if (isRefused(stood)) return refused(f, stood.why);
  if (r.ok === false) {
    const spent = acted(stood, f.now, m.ability.cost.time, R.fight);
    return after(f, withRow(f, spent), u.id, line(`${m.ability.name} hits no one.`, [u.id]), ctx, []);
  }
  const self = m.move.self;
  const me = self ? withStatuses(stood, applyStatus(stood.statuses, statusOn(self.def, { key: self.key, source: { id: u.id, tier: u.tier }, until: null, since: f.now, settledAt: f.now })), f.now, R) : stood;
  const at = placeOf(m.aim, f.rows, u, f.grid)!;
  return landed(f, { a: m.ability, u, rows: f.rows, aim: m.aim, at, rolls: cmd.rolls, r: { ...r, bodies: r.bodies.map(b => b.id === u.id ? me : b) }, taken: [], head: { user: u.name, ability: m.ability.name, how: 'used' }, by: u.id }, ctx);
}
const landOmen: Step<'running', 'act'> = (f, cmd, ctx) => landOmenWith(f, cmd, {}, ctx);

/** Re-runs the held use of `Running.dodge` with `picks` once a dodge choice is made. */
function runHeld(base: Running, use: HeldUse, picks: DodgePick, ctx: Ctx): Result {
  if (use.type === 'release') return releaseWith(base, use, picks, ctx);
  return runningState(base).at === 'landing' ? landOmenWith(base, use, picks, ctx) : actWith(base, use, picks, ctx);
}

/**
 * Derives who is currently asked to dodge in `f` and their legal tiles by re-running the held use in ask mode.
 * Never stored on the fight; null when no dodge is open or the held use asks nobody.
 */
export function dodgeAsk(f: Running, R: Rules): DodgeAsked | null {
  const wait = f.dodge;
  if (!wait) return null;
  const base = clearDodge(f), use = wait.use, picks = wait.to;
  if (use.type === 'release') {
    const u = rowOf(base, use.by), c = u?.channel, a = c && u.abilities.find(x => x.id === c.ability), at = u && c && placeOf(c.aim, base.rows, u, base.grid);
    if (!u || !isUp(u) || !c || !channelCan(c, 'release') || !released(c, use.by === base.currentId ? 'own' : 'other') || !a || !at) return null;
    const r = landUse(a, u, { at, paid: u, spent: c.spent }, base.rows, c.aim, base.grid, use.rolls, base.now, R, base.fog, picks);
    return 'ask' in r ? r : null;
  }
  const st = runningState(base);
  if (st.at === 'landing' && use.by === st.id) {
    const u = rowOf(base, st.id), m = u && omenMove(u, R);
    if (u && m && use.ability === m.ability.id && sameAim(use.aim, m.aim)) {
      const free = untaunted(u), rows = base.rows.map(r => r.id === u.id ? free : r);
      const r = resolve(m.ability, free, rows, m.aim, base.grid, use.rolls, base.now, R, base.fog, picks);
      return 'ask' in r ? r : null;
    }
  }
  const who = actor(base, use.by, use.force === true);
  if (typeof who === 'string') return null;
  const a = who.abilities.find(x => x.id === use.ability);
  if (!a || a.channel || aimRefusal(base, use.aim)) return null;
  const u = { ...dropChannel(who), intent: null }, rows = base.rows.map(r => r.id === u.id ? u : r);
  // Harmless without zone-price `spent`: `landUse` asks every dodge (Pass 1) before reading `ok.spent`.
  const r = resolve(a, u, rows, use.aim, base.grid, use.rolls, base.now, R, base.fog, picks);
  return 'ask' in r ? r : null;
}

/**
 * Answers the fight's open dodge prompt: `id` is the dodging hunter (or null for the GM's override), `to` is the tile
 * picked (or null for the automatic nearest tile `tiles[0]`). Re-runs the held step with the pick recorded.
 */
const pickDodge: Step<'running', 'dodge'> = (f, cmd, ctx) => {
  const wait = f.dodge;
  if (!wait) return refused(f, 'noDodge');
  const ask = dodgeAsk(f, ctx.rules);
  if (!ask) return runHeld(clearDodge(f), wait.use, wait.to, ctx);
  if (cmd.id !== null && cmd.id !== ask.who) return refused(f, 'noDodge');
  let chosen: Place;
  if (cmd.to === null) {
    chosen = ask.auto.place;
  } else if (ask.tiles.some(o => o.place.x === cmd.to!.x && o.place.y === cmd.to!.y)) {
    chosen = cmd.to;
  } else {
    const dodger = ask.bodies.find(b => b.id === ask.who);
    const foot = dodger?.foot;
    if (offGrid(f, cmd.to, foot)) return refused(f, 'offGrid');
    if (covered({ place: cmd.to, ...(foot ? { foot } : {}) }).some(p => ask.bodies.some(b => b.id !== ask.who && alive(b) && covers(b, p)))) return refused(f, 'taken');
    const open = dodger ? dodgeOptions(dodger.place, ask.reach, { hit: ask.hit, ring: ask.ring }, openGrid(f.grid.w, f.grid.h), [], foot) : null;
    if (open && open.tiles.some(o => o.place.x === cmd.to!.x && o.place.y === cmd.to!.y)) return refused(f, 'blocked');
    return refused(f, 'tooFar');
  }
  return runHeld(clearDodge(f), wait.use, { ...wait.to, [ask.who]: chosen }, ctx);
};

/**
 * The GM's hand on a mythic's script (design B.4, "The GM's hand"), the same events its turns raise: `drop`, the omen
 * standing goes and nothing lands; `next`, it enters its next phase now (`phasedRow`, its HP brought down to the phase's
 * start). Refused on a row that plays no script (`notMythic`) or is down, and with the machine's reasons (`noOmen`,
 * `lastPhase`). No time passes; both are logged.
 */
function mythic(f: Running, cmd: Extract<Command, { type: 'mythic' }>, ctx: Ctx): Result {
  const u = rowOf(f, cmd.by);
  if (!u) return refused(f, 'unknown');
  if (!playsScript(u)) return refused(f, 'notMythic');
  if (!isUp(u)) return refused(f, 'down');
  const s = u.mythic, script = scriptOf(s);
  if (cmd.step === 'drop') {
    const x = mythicStepped<Body>(u, { type: 'drop' });
    if (isRefused(x)) return refused(f, x.why);
    const omen = s.at === 'calm' ? '' : script.omens[s.omen]?.name ?? '';
    return gmChange(f, x, line(`The GM drops ${omen}. Nothing lands.`, [u.id]), ctx);
  }
  const x = phasedRow(u, 'gm', f.now, ctx.rules);
  if (isRefused(x)) return refused(f, x.why);
  const r = gmChange(f, x, line(`${u.name} enters ${script.phases[s.phase + 1]!.name} (GM).`, [u.id]), ctx);
  return { ...r, effects: [...r.effects, { type: 'phased', id: u.id, phase: s.phase + 1 }] };
}

// ── the ground ──
/** A GM's change to the map or its zones, which takes no time: while running it follows as any change does. */
function groundChange<F extends Setup | Running>(f: F, g: F, said: LogLine, ctx: Ctx): Result {
  if (g.phase === 'running') return after(f as Running, g as Running, '', said, ctx, []);
  return done(logged(g, said, ctx.rules), []);
}

/** The GM paints tiles. A tile a body stands on takes only terrain a body may stand on; nothing new to paint is refused. */
function paint<F extends Setup | Running>(f: F, cmd: Extract<Command, { type: 'paint' }>, ctx: Ctx): Result {
  if (cmd.tiles.length > f.grid.w * f.grid.h) return refused(f, 'tooMany');
  if (cmd.tiles.some(p => offGrid(f, p))) return refused(f, 'offGrid');
  if (!TERRAIN[cmd.terrain].walk && cmd.tiles.some(p => f.rows.some(r => alive(r) && covers(r, p)))) return refused(f, 'taken');
  const was = f.grid.tiles ?? Array.from({ length: f.grid.w * f.grid.h }, () => 'floor' as const);
  const tiles = [...was];
  for (const p of cmd.tiles) tiles[p.y * f.grid.w + p.x] = cmd.terrain;
  if (tiles.every((t, i) => t === was[i])) return refused(f, 'noChange');
  return groundChange(f, { ...f, grid: { ...f.grid, tiles } }, line(`The GM changes ${cmd.tiles.length} tile${cmd.tiles.length === 1 ? '' : 's'} to ${cmd.terrain}.`), ctx);
}

/** The GM's zone goes on the ground from now. One id once; at most `MAX_ZONES`; its tiles on the grid. */
function zoneAdd<F extends Setup | Running>(f: F, cmd: Extract<Command, { type: 'zoneAdd' }>, ctx: Ctx): Result {
  const z = cmd.zone, now = f.phase === 'running' ? f.now : tick(0);
  if (f.zones.some(x => x.id === z.id)) return refused(f, 'duplicate');
  if (f.zones.length >= MAX_ZONES || z.tiles.length > MAX_ZONE_TILES) return refused(f, 'tooMany');
  if (!z.tiles.length) return refused(f, 'noChange');
  if (z.tiles.some(p => offGrid(f, p))) return refused(f, 'offGrid');
  const { duration, tiles: at, ...rest } = z;
  const zone: Zone = { ...rest, ground: { kind: 'tiles', tiles: at }, owner: null, endsWithOwner: false, until: duration === null ? null : tick(now + duration) };
  return groundChange(f, { ...f, zones: [...f.zones, zone] }, line(`${z.name} covers the ground (GM).`, [], [zone.id]), ctx);
}

/** The GM takes a zone off the ground. */
function zoneRemove<F extends Setup | Running>(f: F, cmd: Extract<Command, { type: 'zoneRemove' }>, ctx: Ctx): Result {
  const z = f.zones.find(x => x.id === cmd.id);
  if (!z) return refused(f, 'unknown');
  return groundChange(f, { ...f, zones: f.zones.filter(x => x.id !== z.id) }, line(`${z.name} is gone (GM).`, [], [z.id]), ctx);
}

/**
 * The GM's new size for the map (design 4.8): each side within `GRID_SIDE`. Growing adds floor at the right and the
 * bottom, so no place moves; shrinking cuts there, and is refused (`cutOff`) when a body on the map, or a tile a channel
 * or an announced intent aims at, would be cut off. A row no longer on the map (a monster or shadow at 0) moves to the
 * nearest tile inside. A fixed zone keeps its tiles inside and is gone with none; a field around a cut-off centre is
 * gone; an aura goes with its body. The fog keeps what it saw inside. Nothing else changes.
 */
function resize<F extends Setup | Running>(f: F, cmd: Extract<Command, { type: 'resize' }>, ctx: Ctx): Result {
  const { w, h } = cmd, [lo, hi] = GRID_SIDE, old = f.grid;
  if (![w, h].every(n => Number.isInteger(n) && n >= lo && n <= hi)) return refused(f, 'offGrid');
  if (w === old.w && h === old.h) return refused(f, 'noChange');
  const inside = (p: Place): boolean => p.x < w && p.y < h;
  const aims = f.rows.flatMap(r => [r.channel?.aim, r.intent?.aim]).filter((a): a is Place => !!a && typeof a !== 'string');
  if (f.rows.some(r => alive(r) && covered(r).some(p => !inside(p))) || aims.some(a => !inside(a))) return refused(f, 'cutOff');
  const at = (i: number): Place => place(i % w, Math.floor(i / w));
  const kept = old.tiles && Array.from({ length: w * h }, (_, i) => { const p = at(i); return inside(p) && p.x < old.w && p.y < old.h ? old.tiles![p.y * old.w + p.x]! : 'floor'; });
  const grid = { w, h, tiles: kept && kept.some(t => t !== 'floor') ? kept : null };
  const rows = f.rows.map(r => {
    const { w: fw, h: fh } = r.foot ?? ONE;
    const x = Math.min(r.place.x, w - fw), y = Math.min(r.place.y, h - fh);
    return x === r.place.x && y === r.place.y ? r : { ...r, place: place(x, y) };
  });
  const zones = f.zones.flatMap((z): Zone[] => {
    const g = z.ground;
    if (g.kind === 'tiles') { const list = g.tiles.filter(inside); return list.length ? [{ ...z, ground: { kind: 'tiles', tiles: list } }] : []; }
    return g.anchor.kind === 'place' && !inside(g.anchor.at) ? [] : [z];
  });
  const fog = f.fog && { ...f.fog, seen: Array.from({ length: w * h }, (_, i) => { const p = at(i); return p.x < old.w && p.y < old.h ? f.fog!.seen[p.y * old.w + p.x] ?? '0' : '0'; }).join('') };
  return groundChange(f, { ...f, grid, rows, zones, fog }, line(`The GM makes the map ${w} by ${h}.`), ctx);
}

// ── a fallen monster's extraction and GM roll adjustment ──
/**
 * An attempt to extract a shadow or blood from fallen monster `id` (extraction.ts, roll-adjust.ts): computes the
 * outcome from `cmd.roll` and `cmd.adjust` (or the corpse's standing `adjust`), records it on the row (`extraction` for
 * `'shadow'`, independent `bled: true` for `'blood'`), clears `corpse.adjust`, and logs the full roll breakdown so
 * attempts outlive a reload. No time passes. Blood extraction is post-fight only (`f.phase === 'ended'`, refused
 * `notNow` otherwise) and one attempt per corpse (never touching `extraction` or `rose`).
 */
function extract<F extends Fight>(f: F, cmd: Extract<Command, { type: 'extract' }>, ctx: Ctx): Result {
  const u = rowOf(f, cmd.id), by = rowOf(f, cmd.by);
  if (!u) return refused(f, 'unknown');
  if (!by || by.kind !== 'hunter') return refused(f, 'notExtractor');
  if (u.kind !== 'monster') return refused(f, 'notMonster');
  if (isUp(u)) return refused(f, 'notNow');
  if (!validExtractRoll(cmd.roll)) return refused(f, 'needsRoll');
  if (cmd.adjust !== undefined && !validRollAdjust(cmd.adjust)) return refused(f, 'adjustValue');
  if (cmd.force !== undefined && cmd.force !== null && !validForcedFace(cmd.force)) return refused(f, 'adjustValue');
  const forced = cmd.force !== undefined ? cmd.force : cmd.adjust !== undefined ? null : (u.force ?? null);
  const adj = forced !== null ? 0 : (cmd.adjust !== undefined ? cmd.adjust : (u.adjust ?? 0));
  if (cmd.what === 'blood') {
    if (f.phase !== 'ended') return refused(f, 'notNow');
    if (u.bled) return refused(f, 'noAttempts');
    const checked = bloodExtractionCheck(cmd.roll, adj, forced);
    const gmCheck = rollCheckText(checked.natural, checked.bonus, checked.adjust, checked.dc, checked.forced);
    const plainCheck = plainRollCheckText(checked.natural, checked.bonus, checked.dc);
    const said = checked.passed
      ? `${by.name} drains blood from ${u.name} for a Crimson Vessel (rolled ${gmCheck}).`
      : `${by.name}'s blood extraction fails on ${u.name} (rolled ${gmCheck}).`;
    const tableText = checked.forced !== null
      ? (checked.passed
          ? `${by.name} drains blood from ${u.name} for a Crimson Vessel (rolled ${plainCheck}).`
          : `${by.name}'s blood extraction fails on ${u.name} (rolled ${plainCheck}).`)
      : checked.adjust !== 0
        ? (checked.passed
            ? `${by.name} drains blood from ${u.name} for a Crimson Vessel.`
            : `${by.name}'s blood extraction fails on ${u.name}.`)
        : undefined;
    const nextRow: MonsterRow = { ...clearRollAdjust(u), bled: true };
    return done(logged(withRow(f, nextRow), line(said, [u.id, by.id], [], tableText), ctx.rules), []);
  }
  const checked = extractionCheck(cmd.roll, adj, forced);
  const max = extractAttemptsMax(ctx.rules.shadow, by);
  const e = extractionStep(u.extraction ?? UNTRIED, checked.outcome, max);
  if (!e) return refused(f, 'noAttempts');
  const gmCheck = rollCheckText(checked.natural, checked.bonus, checked.adjust, checked.dc, checked.forced);
  const plainCheck = plainRollCheckText(checked.natural, checked.bonus, checked.dc);
  const left = attemptsLeft(e, max);
  const said = checked.outcome === 'risen'
    ? `${u.name} rises as a shadow (rolled ${gmCheck}).`
    : checked.outcome === 'crumbled'
      ? `${u.name}'s corpse is destroyed (rolled ${gmCheck}).`
      : `The extraction of ${u.name} fails (rolled ${gmCheck}, ${left} left).`;
  const tableText = checked.forced !== null
    ? (checked.outcome === 'risen'
        ? `${u.name} rises as a shadow (rolled ${plainCheck}).`
        : checked.outcome === 'crumbled'
          ? `${u.name}'s corpse is destroyed (rolled ${plainCheck}).`
          : `The extraction of ${u.name} fails (rolled ${plainCheck}, ${left} left).`)
    : checked.adjust !== 0
      ? (checked.outcome === 'risen'
          ? `${u.name} rises as a shadow.`
          : checked.outcome === 'crumbled'
            ? `${u.name}'s corpse is destroyed.`
            : `The extraction of ${u.name} fails (${left} left).`)
      : undefined;
  const nextRow: MonsterRow = { ...clearRollAdjust(u), extraction: e };
  return done(logged(withRow(f, nextRow), line(said, [u.id, by.id], [], tableText), ctx.rules), []);
}

/**
 * The GM's hidden signed adjustment (any whole number) or forced natural face (20 or 1) for the next extraction or
 * Arise roll on monster `id`, through `adjustRollStep`: set, never added, and 0 / null clears it. Allowed in setup,
 * running, and ended. No time passes and nothing is logged until a roll consumes it.
 */
function adjustRoll<F extends Fight>(f: F, cmd: Extract<Command, { type: 'adjustRoll' }>, _ctx: Ctx): Result {
  const u = rowOf(f, cmd.id);
  if (!u) return refused(f, 'unknown');
  if (u.kind !== 'monster') return refused(f, 'notMonster');
  const next = adjustRollStep(u, { ...(cmd.n !== undefined ? { n: cmd.n } : {}), ...(cmd.force !== undefined ? { force: cmd.force } : {}) });
  if (!next) return refused(f, 'adjustValue');
  return done(next === u ? f : withRow(f, next), []);
}

/**
 * The GM's hidden play skill for NPC `id` (1 Sloppy to 5 Optimal): updates `row.npc.skill` silently with no time
 * passed and no log line. Allowed in setup and running (outside dodging). Setting the same value leaves `f` as it was,
 * unrefused, so a replay or repeat drag changes nothing.
 */
function setNpcSkill<F extends Setup | Running>(f: F, cmd: Extract<Command, { type: 'setNpcSkill' }>, _ctx: Ctx): Result {
  const u = rowOf(f, cmd.id);
  if (!u) return refused(f, 'unknown');
  if (u.kind !== 'hunter' || !u.npc) return refused(f, 'notNpc');
  if (!Number.isInteger(cmd.skill) || !NPC_SKILLS.includes(cmd.skill)) return refused(f, 'npcSkillValue');
  if (u.npc.skill === cmd.skill) return done(f, []);
  return done(withRow(f, { ...u, npc: { ...u.npc, skill: cmd.skill } }), []);
}

/**
 * The GM's mid-fight map sprite customization for monster `id`: updates `origin.figure` and `origin.figureColor`
 * silently with no time passed and no log line. Allowed in setup and running (outside dodging). Locks `row.foot`
 * so changing a sprite can never overlap walls or other tokens. Setting the same look leaves `f` unchanged.
 */
function setLook<F extends Setup | Running>(f: F, cmd: Extract<Command, { type: 'setLook' }>, _ctx: Ctx): Result {
  const u = rowOf(f, cmd.id);
  if (!u) return refused(f, 'unknown');
  if (u.kind !== 'monster' || u.origin.kind !== 'monster') return refused(f, 'notMonster');
  if (cmd.figure !== null) {
    if (!isSpritePngId(cmd.figure) || !figureFitsFootprint(cmd.figure, u.foot)) return refused(f, 'lookValue');
  }
  if (cmd.color !== null) {
    if (!cmd.figure || !figureCanRecolor(cmd.figure) || !isMonsterFigureColor(cmd.color)) return refused(f, 'lookValue');
  }
  const curFig = u.origin.figure ?? null;
  const curCol = u.origin.figureColor ?? null;
  if (curFig === cmd.figure && curCol === cmd.color) return done(f, []);
  const { figure: _prevFig, figureColor: _prevCol, ...restOrigin } = u.origin;
  const origin: Origin = {
    ...restOrigin,
    ...(cmd.figure ? { figure: cmd.figure } : {}),
    ...(cmd.color ? { figureColor: cmd.color } : {}),
  };
  return done(withRow(f, { ...u, origin }), []);
}

// ── the table ──
const ACTING: Row<'running'> = {
  add: addTo, remove: removeRunning, start: null, act, move, endTurn, release, setIntent, reveal, place: placeRow, adjust, refill, revive, status, settle: settleDue,
  paint, zoneAdd, zoneRemove, resize, arm, extract, adjustRoll, fudge, setNpcSkill, setLook, mythic, dodge: null, end: (f, _cmd, ctx) => end(f, ctx), clear: () => done(null, []),
};
const DODGING: Row<'running'> = {
  add: null, remove: null, start: null, act: null, move: null, endTurn: null, release: null, setIntent: null, reveal: null, place: null, adjust: null, refill: null,
  revive: null, status: null, settle: null, paint: null, zoneAdd: null, zoneRemove: null, resize: null, arm: null, extract: null, adjustRoll: null, fudge: null, setNpcSkill: null, setLook: null, mythic: null,
  dodge: pickDodge, end: (f, _cmd, ctx) => end(f, ctx), clear: () => done(null, []),
};
const TABLE: { readonly [S in Exclude<FightState, 'running'>]: Row<S> } & { readonly running: { readonly [S in RunningState['at']]: Row<'running'> } } = {
  none: {
    add: create, remove: null, start: null, act: null, move: null, endTurn: null, release: null, setIntent: null, reveal: null, place: null, adjust: null, refill: null,
    revive: null, status: null, settle: null, paint: null, zoneAdd: null, zoneRemove: null, resize: null, arm: null, extract: null, adjustRoll: null, fudge: null, setNpcSkill: null, setLook: null, mythic: null, dodge: null, end: null, clear: null,
  },
  setup: {
    add: addTo, remove: removeInSetup, start, act: null, move: null, endTurn: null, release: null, setIntent, reveal, place: placeRow, adjust, refill, revive, status,
    // a mythic's script starts when the fight does, so the GM's hand on it waits for the start
    settle: null, paint, zoneAdd, zoneRemove, resize, arm, extract, adjustRoll, fudge, setNpcSkill, setLook, mythic: null, dodge: null, end: (f, _cmd, ctx) => end(f, ctx), clear: () => done(null, []),
  },
  // a running fight's four states (`runningState`): a hunter picks its dodge tile, its turn's actor acts, the fight owes dice first, or a mythic lands its omen
  running: {
    acting: ACTING,
    // rules-3.2: the owed dice are rolled before a turn can end (the owner, Nov 22: "Yes"). Act and endTurn end the turn
    // and a move is the turn's one free walk or its dash (which ends it), so all three wait here until the dice are
    // paid (`owed`: a settle or a broken channel's release).
    owing: { ...ACTING, act: null, move: null, endTurn: null },
    // design B.3: the turn of a mythic whose omen stands is the omen's: it lands (or fizzles), and nothing else ends it
    landing: { ...ACTING, act: landOmen, move: null, endTurn: null, release: null, setIntent: null },
    dodging: DODGING,
  },
  // The rows of an ended fight are the summary's record: the GM edits the hunters' sheets from here on, and may still
  // extract a shadow from a fallen monster. It holds no weight to set: the GM's fudge ended with the fight.
  ended: {
    add: null, remove: null, start: null, act: null, move: null, endTurn: null, release: null, setIntent: null, reveal: null, place: null, adjust: null, refill: null,
    revive: null, status: null, settle: null, paint: null, zoneAdd: null, zoneRemove: null, resize: null, arm: null, extract, adjustRoll, fudge: null, setNpcSkill: null, setLook: null, mythic: null, dodge: null, end: null, clear: () => done(null, []),
  },
};

/** The row of `TABLE` for `f`: its phase's, and for a running fight its running state's. */
const rowFor = (f: Fight | null): Row<FightState> =>
  (f?.phase === 'running' ? TABLE.running[runningState(f).at] : TABLE[stateOf(f) as Exclude<FightState, 'running'>]) as Row<FightState>;

/** Whether `type` applies to a fight in this state: what a view asks before it shows the button. */
export const can = (f: Fight | null, type: CommandType): boolean => rowFor(f)[type] !== null;

/** What the fight waits on the dice of the phone that runs it for: a `settle` with `dice`, or a broken channel's `release`. */
export type Owed =
  | { readonly kind: 'settle'; readonly id: CombatantId; readonly key: StatusKey; readonly dice: readonly Dice[] }
  | { readonly kind: 'release'; readonly id: CombatantId };
/**
 * What `f` waits for, in the order it is paid: each pending entry's dice (a per-round op, a sickness's pass), then each
 * broken channel of a body still up, which goes off at once (design 4.1). Read from the fight as it stands, not from the
 * effects of the command that left it so (`rollSettle`, `channel`), so a page reloaded before its dice were rolled rolls
 * them at its next look, and a paid entry is gone from the fight and never paid twice.
 */
export function owed(f: Fight | null): Owed[] {
  if (f?.phase !== 'running' || f.dodge) return [];
  return [
    ...f.pending.map((p): Owed => ({ kind: 'settle', id: p.id, key: pendingKey(p), dice: 'due' in p ? diceOf(atTier(p.due.op.amount, p.due.tier)) : p.spread.targets.map(() => D20) })),
    ...f.rows.filter(r => r.channel?.state === 'broken' && isUp(r)).map((r): Owed => ({ kind: 'release', id: r.id })),
  ];
}

/**
 * A running fight's state: `dodging`, a caught hunter picks its dodge tile; `owing`, it waits on dice first (`owed`, in
 * the order they are paid); `landing`, its turn's actor is mythic `id`, whose omen stands and lands now (design B.3);
 * `acting`, its turn's actor may act. Read from the fight as it stands, in that order, so it has no writer of its own.
 */
export type RunningState =
  | { readonly at: 'acting' }
  | { readonly at: 'owing'; readonly owed: readonly [Owed, ...Owed[]] }
  | { readonly at: 'landing'; readonly id: CombatantId }
  | { readonly at: 'dodging'; readonly dodge: DodgeWait };
export const RUNNING_STATES = ['acting', 'owing', 'landing', 'dodging'] as const satisfies readonly RunningState['at'][];
export function runningState(f: Running): RunningState {
  if (f.dodge) return { at: 'dodging', dodge: f.dodge };
  const o = owed(f);
  if (o.length) return { at: 'owing', owed: o as [Owed, ...Owed[]] };
  const cur = rowOf(f, f.currentId);
  return cur && isUp(cur) && cur.mythic && cur.mythic.at !== 'calm' ? { at: 'landing', id: cur.id } : { at: 'acting' };
}

/**
 * The party's fog after a change (design 5.3): every tile the party sees now (fight-doc.ts `partyView`) is marked seen,
 * so the room's doc keeps a wall it saw once. A fight with no fog, or ended, is as it was.
 */
function explored(f: Fight): Fight {
  if (!f.fog || f.phase === 'ended') return f;
  const lit = partyView(f)!, seen = [...f.fog.seen];
  let more = false;
  for (const i of lit) if (seen[i] !== '1') { seen[i] = '1'; more = true; }
  return more ? { ...f, fog: { ...f.fog, seen: seen.join('') } } : f;
}

/**
 * `g`, the fight command `cmd` left, with the forced faces its d20s read on `f` gone (fudge.ts `forcesRead`): a force
 * is the one roll's that read it (notes-8-fudge.md section 2). A fight that ended holds no fudge to spend.
 */
function spent(f: Fight | null, g: Fight, cmd: Command): Fight {
  if (!f || f.phase === 'ended' || g.phase === 'ended') return g;
  const ids = forcesRead(f, cmd);
  return ids.length ? { ...g, fudge: fudgeStep(g.fudge, { kind: 'spent', ids }) } : g;
}

/**
 * `g` with the GM's weight and force on a row it no longer holds gone. A row the GM removes takes its own (`removeFrom`);
 * a summon that fades or leaves does not pass through there, so the check is made once for every command.
 */
function unweighed(g: Fight): Fight {
  if (g.phase === 'ended') return g;
  const gone = [...Object.keys(g.fudge.rows), ...Object.keys(g.fudge.forced)].filter(k => !g.rows.some(r => r.id === k)) as CombatantId[];
  return gone.reduce<Fight>((x, id) => x.phase === 'ended' ? x : { ...x, fudge: fudgeStep(x.fudge, { kind: 'left', id }) }, g);
}

/**
 * Every change to a fight goes through here. A command that does not apply in the fight's state is refused. What the
 * sheets of its rows hear (`sheetBacks`) is read here, once, from the fight the command found and the one it left, so
 * no step and no path inside one can change a row without its sheet hearing it. A command taken spends the forced
 * faces its dice read (`spent`); a refused one leaves the fight as it was, so it spends none.
 */
export function reduce(f: Fight | null, cmd: Command, ctx: Ctx): Result {
  // The table's type pairs each state with its fight and each key with the step for that command.
  const step = rowFor(f)[cmd.type] as Step<FightState, CommandType> | null;
  if (!step) return refused(f, cmd.type === 'dodge' ? 'noDodge' : f?.phase === 'running' && f.dodge ? 'dodging' : 'notNow');
  const r = step(f as never, cmd as never, ctx);
  if (!r.fight || r.fight === f) return r;
  const g = marked(explored(unweighed(spent(f, r.fight, cmd))));
  return { fight: g, effects: [...sheetBacks(f, g, ctx), ...r.effects] };
}

/**
 * Several commands as one answer: each reduced in turn on the fight the one before left, their effects in order. The
 * first one refused refuses them all and leaves the fight as it was, so `fought` writes the batch whole or not at all
 * (a grant's statuses and refill on the rows of the hunters it pays, fight-save.ts `heldCommands`).
 */
export function reduceAll(f: Fight | null, cmds: readonly Command[], ctx: Ctx): Result {
  let at: Result = { fight: f, effects: [] };
  for (const cmd of cmds) {
    const r = reduce(at.fight, cmd, ctx);
    if (r.effects.some(x => x.type === 'refused')) return { fight: f, effects: r.effects.filter(x => x.type === 'refused') };
    at = { fight: r.fight, effects: [...at.effects, ...r.effects] };
  }
  return at;
}

