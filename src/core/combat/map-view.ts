// map-view.ts: the battle map as plain data (docs/agent-handoff/map/brief-m3-map.md). `mapScene` turns the bodies of a
// fight (the GM's phone, `fightBodies`) or of the room's fight doc (a player's phone, `docBodies`) and what the viewer has
// picked into a `MapScene`: the grid, each token, and the selection's tiles (where a move can go and the way it goes,
// or an ability's reach, who it can hit and where its splash and ring land). `tapOn` says what a tap on a tile does, and
// `hotbar` which abilities sit in the bar. Pure, and no new rule: every tile set comes from space.ts and every legality
// from charge.ts (rule 4), resolve.ts (rules 5 to 6) or fight-view.ts (`aims`). src/views/map.js draws the scene and
// converts tiles to pixels; nothing else. A new thing drawn on the map is a field here with its case in
// tests/map-view.test.ts.
import type { Rules } from '../rules.ts';
import { ATTACK_ID, itemOfAbility } from '../registry/abilities.ts';
import { aimTile, covered, covers, dist, filled, fits, nearest, ONE, percent, place, reachable, seenBy, straightPath, tiles, tilesOf, walkPath } from './space.ts';
import type { Dodge, DodgeTile, Foot, Grid, Place, MoveReach, Shape, Side, Stand, Terrain, Tiles } from './space.ts';
import { roundsOf, tick } from './timeline.ts';
import type { Tick } from './timeline.ts';
import { costOf, hpPriceTotal } from './charge.ts';
import { inRange, whoIsIn } from './resolve.ts';
import type { Ability, CombatantId } from './ability-types.ts';
import type { Body, Op } from './effect-ops.ts';
import { band, docDodgeOptions, DOC_LOG, gridOfDoc, tilesOfRuns, UNSEEN } from './fight-doc.ts';
import type { Band, DocUseCue, FightDoc, FightDocRow } from './fight-doc.ts';
import { lineRound, partyView } from './fight-turn.ts';
import { eyesOf, figureOf, perceivedBy, perceives, rangeOf } from './sight.ts';
import { isUp } from './row-hp.ts';
import { lifeWord } from './row-life.ts';
import { anchorOf, zoneTiles, zoneTone } from './zones.ts';
import type { ZoneId, ZoneTone } from './zones.ts';
import { aims, cardOf, mythicSeenOf, mythicSeenOfDoc, omenMoveOf, onMap, readyIn, spotOf } from './fight-view.ts';
import type { MythicSeen } from './fight-view.ts';
import type { Aiming, Spot } from './fight-view.ts';
import type { Fight, UseCue } from './fight-types.ts';
import { dodgeAsk } from './fight.ts';
import { rowIcon } from './row-icon.ts';
import type { HunterOf } from './row-icon.ts';
import { rowFigure } from './row-figure.ts';
import { FIGURE_CHEVRON_ABOVE_HEAD, FIGURE_TOP_PAD, figureSheetById, type SpritePngId } from '../registry/sprites/figure-sheet.ts';
import type { IconKey } from '../registry/icons.ts';
import { abilityIcon } from '../registry/icon-defaults.ts';
import type { IconItem } from '../registry/icon-defaults.ts';
import type { FightId, ItemId } from '../ids.ts';

// ── what the map is drawn from ──

/** A token's HP ring: the share of HP left, and the band when the viewer sees only that (a foe), else null (exact). */
export type Ring = { readonly share: number; readonly band: Band | null };
/** Bars a viewer may see of a body, as now and most: the GM's of every row, a player's of their own hunter. */
export type Bars = { readonly hp: readonly [number, number]; readonly mana: readonly [number, number] | null; readonly fatigue: readonly [number, number] | null };
/**
 * A body as the map reads it, from the fight or from the room doc. `stride` is the tiles one move may walk and `dash` the
 * tiles a dash may run (the sheet's `move`, whole), both 0 when rooted and when the viewer does not know them. On the
 * current row's turn after its free walk (`reachLeft`) `stride` is 0 and `dash` is what the walk left of `move`.
 */
export type MapBody = Spot & {
  readonly name: string;
  readonly ring: Ring;
  readonly statuses: boolean;
  readonly mine: boolean;
  readonly stride: Tiles;
  readonly dash: Tiles;
  readonly bars: Bars | null;
  readonly extras: Extras;
  /** Where a monster's intent aims, or else the target its threat suggests; null for neither. */
  readonly aim: MapAimLine | null;
  /** A summon (kits design 1.9): the row that owns it and its rounds left (null: it stays); null for any other body. */
  readonly summon: { readonly owner: CombatantId; readonly left: number | null } | null;
  /**
   * No body of the other side perceives it (sight.ts `perceives`: out of every foe's sight, or hidden from it), so the GM's
   * map seen as everything draws it dimmed. Always false on a player's, which holds only what the party perceives.
   */
  readonly unseen: boolean;
  /** The word for its life while it is not up (row-life.ts `lifeWord`: Dead, Defeated), else null. */
  readonly word: string | null;
  /** Its picture (row-icon.ts `rowIcon`; on a player's phone the doc's, which is the GM's answer), or null: its initials show. */
  readonly icon: IconKey | null;
  /** Its PNG map figure id (row-figure.ts `rowFigure`; on a player's phone the doc's), or null for a disc token. */
  readonly figure?: SpritePngId | null;
  /** The hunter's team-color hex for its PNG map figure, or null for the default palette. */
  readonly figureColor?: string | null;
  /** Whether this body may belong to a lettered group (monsters and NPCs): shortens by last word with its letter and shows a pack letter on its disc. */
  readonly pack: boolean;
};
/**
 * What a token draws of design 4: its shield as a share of its max HP (1 when the viewer sees only a band), its stagger
 * bar's share and whether a break holds it back, its channel's charge of max and state, and whether a taunt holds it.
 */
export type Extras = {
  readonly shield: number | null;
  /** Exact shield HP when the viewer may see this body's HP (null when unshielded or when the viewer sees only a band). */
  readonly shieldHp: number | null;
  readonly stagger: { readonly share: number; readonly staggered: boolean } | null;
  readonly channel: { readonly charge: number; readonly max: number; readonly state: 'holding' | 'broken' | 'fired' } | null;
  readonly taunted: boolean;
  /** Its armed reaction fired since its turn began (kits table 8.9.1, `spent`): a token that turns so is a reaction firing. */
  readonly reacted: boolean;
};
/**
 * A line from a monster's token: its intent (to its target, with the tiles of an area ability's splash and ring when the
 * viewer may know them), or, quieter, the target its threat suggests while no intent is set.
 */
export type MapAimLine = {
  readonly kind: 'intent' | 'suggest' | 'omen'; readonly to: Place; readonly area: readonly Place[] | null; readonly revealed: boolean;
  /** What is coming, said at the line's end once revealed: the ability's name and what it does (null before, and for a suggestion). */
  readonly words: { readonly name: string; readonly what: string | null } | null;
};
const footOf = (s: { readonly foot?: Foot }): Foot => s.foot ?? ONE;
const isLargeFoot = (f: Foot | undefined): boolean => !!f && (f.w > 1 || f.h > 1);
const centerOf = (s: Stand): Place => {
  const f = footOf(s);
  return f.w === 1 && f.h === 1 ? s.place : place(s.place.x + (f.w - 1) / 2, s.place.y + (f.h - 1) / 2);
};
function footUnion(anchors: readonly Place[], foot?: Foot): Place[] {
  if (!isLargeFoot(foot) || !anchors.length) return [...anchors];
  const seen = new Set<number>(), out: Place[] = [];
  for (const a of anchors) {
    for (const p of covered({ place: a, ...(foot ? { foot } : {}) })) {
      const k = (p.y + 2) * 65536 + p.x + 2;
      if (!seen.has(k)) { seen.add(k); out.push(p); }
    }
  }
  return out;
}
/**
 * A mythic's standing omen as a line from its token (B.5, "The map"): to the body or tile it is aimed at, with the tiles of
 * an area move's reach around it, its name and when it lands said at the end. A move on the whole field, or an aim the
 * phone may not know (the doc left it out), draws none.
 */
function omenLine(m: MythicSeen | null, from: Stand, at: (aim: CombatantId | Place) => Stand | null, grid: Grid): MapAimLine | null {
  const aimed = m?.omen?.aim, found = m && omenMoveOf(m);
  if (!m || !found || !aimed || found.move.reach === 'field') return null;
  const toStand = at(typeof aimed === 'string' ? aimed : place(aimed.x, aimed.y));
  if (!toStand) return null;
  const toTile = aimTile(from, toStand, grid);
  const area = found.move.kind === 'blast' ? (({ hit, ring }) => [...hit, ...ring])(tilesOf({ kind: 'radius', radius: tiles(found.move.reach), ring: null }, nearest(from, toTile), toTile, grid)) : null;
  return { kind: 'omen', to: centerOf(toStand), area, revealed: true, words: { name: found.omen.name, what: m.omen!.faltering ? 'Weakened. Lands on its next turn' : 'Lands on its next turn' } };
}
const NO_EXTRAS: Extras = { shield: null, shieldHp: null, stagger: null, channel: null, taunted: false, reacted: false };

/** The band's share of a ring: the middle of the band (fight-doc.ts `band`), so a ring never claims more than a player may know. */
const BAND_SHARE: { readonly [B in Band]: number } = { healthy: 0.875, wounded: 0.625, bloodied: 0.375, critical: 0.125, down: 0 };
const ringOf = (exact: boolean, hp: number, hpMax: number): Ring => {
  const b = band(hp, hpMax);
  return exact ? { share: hpMax > 0 ? Math.max(0, Math.min(1, hp / hpMax)) : 0, band: null } : { share: BAND_SHARE[b], band: b };
};

// ── whose eyes the GM's map shows ──

/**
 * Whose eyes the GM's map shows (notes-7-stealth.md section 6): every body, each dimmed that the other side does not
 * perceive (`everything`), or one foe row's, which leaves out what that row does not perceive (`row`). The GM picks it in
 * the Fight tools' See as row and it stays there until the GM picks again (the owner's ruling 9).
 */
export type ViewAs = { readonly kind: 'everything' } | { readonly kind: 'row'; readonly id: CombatantId };
export const EVERYTHING: ViewAs = { kind: 'everything' };
/** What a phone keeps of the choice (combat.js, `store.device('map-eyes', 'tab')`): the fight it was made in, and the choice. */
export type KeptEyes = { readonly fight: FightId; readonly as: ViewAs };
/** The rows whose eyes the GM may take: the foe rows, summons of the foe side included, in the fight's order. */
export const eyesChoices = (f: Pick<Fight, 'rows'>): { id: CombatantId; name: string }[] =>
  f.rows.filter(r => r.side === 'foe').map(r => ({ id: r.id, name: r.name }));
/**
 * The kept choice as it reads in fight `f`, parsed from the phone's memory: a row of `f`'s foes stays itself; anything
 * else (nothing kept, another fight's choice, a row gone from the fight, a value this build cannot read) is everything.
 */
export function viewAsOf(kept: unknown, f: Pick<Fight, 'id' | 'rows'>): ViewAs {
  if (!kept || typeof kept !== 'object') return EVERYTHING;
  const k = kept as { fight?: unknown; as?: { kind?: unknown; id?: unknown } };
  if (k.fight !== f.id || !k.as || k.as.kind !== 'row') return EVERYTHING;
  const row = eyesChoices(f).find(c => c.id === k.as!.id);
  return row ? { kind: 'row', id: row.id } : EVERYTHING;
}
/** The row whose eyes `as` takes in `f`, or null for everything. */
const viewerOf = (f: Pick<Fight, 'rows'>, as: ViewAs): Body | null => (as.kind === 'row' ? f.rows.find(r => r.id === as.id) ?? null : null);
const otherSide = (s: Side): Side => (s === 'party' ? 'foe' : 'party');

/**
 * The reach a body has left this turn, the one rule both map builders use. Before its turn's free walk it has its `stride`
 * and, as a dash, its whole `move` (whole tiles). On the current row after the walk (`turnMoved` above 0) it has no stride,
 * and a dash reaches only `move` less the tiles walked, never below 0 (fight.ts `move`). A rooted body (`stride` 0) has
 * neither, and a row that is not the current one keeps its full reach.
 */
export function reachLeft(stride: number, move: number, current: boolean, turnMoved: number): { stride: Tiles; dash: Tiles } {
  if (stride <= 0) return { stride: tiles(0), dash: tiles(0) };
  if (current && turnMoved > 0) return { stride: tiles(0), dash: tiles(Math.max(0, Math.floor(move) - turnMoved)) };
  return { stride: tiles(stride), dash: tiles(Math.floor(move)) };
}

/**
 * The GM's phone: the rows of the fight that `as` shows (all under everything; under a row, those it perceives), each
 * `unseen` under everything when the other side has a body up and none of its bodies perceives it (sight.ts
 * `perceivedBy`). A party row's HP ring is exact, a foe's shows its band (as players see it). `hunterOf` finds the sheet
 * behind a hunter's row, for its emblem (row-icon.ts); absent, a hunter's token shows its initials.
 */
export function fightBodies(f: Fight, R: Rules, mine: (b: Body) => boolean, as: ViewAs, hunterOf?: HunterOf): MapBody[] {
  const at = (aim: Place | CombatantId): Stand | null => typeof aim === 'string' ? f.rows.find(r => r.id === aim) ?? null : { place: aim };
  const viewer = viewerOf(f, as), range = rangeOf(f);
  const shown = viewer ? f.rows.filter(b => perceives(eyesOf(viewer), figureOf(b), f.grid, range)) : f.rows;
  const unseen = (b: Body): boolean => !viewer && f.rows.some(o => o.side !== b.side && isUp(o)) && !perceivedBy(otherSide(b.side), b, f);
  const moved = f.phase === 'running' && f.dodge ? f.dodge.to : null;
  const ask = f.phase === 'running' && f.dodge ? dodgeAsk(f, R) : null;
  const walked = f.phase === 'running' ? f.turnMoved ?? 0 : 0;
  const askPlaces = ask ? new Map(ask.bodies.map(b => [b.id, b.place] as const)) : null;
  return shown.map(b => {
    const sp = spotOf(b), atPlace = askPlaces?.get(b.id) ?? (moved && Object.hasOwn(moved, b.id) ? moved[b.id]! : sp.place);
    const selfStand: Stand = { place: atPlace, ...(sp.foot ? { foot: sp.foot } : {}) };
    const k = cardOf(f, b, R), i = k.intent, toStand = i ? at(i.target) : k.threat?.suggest ? at(k.threat.suggest) : null;
    const toTile = toStand ? aimTile(selfStand, toStand, f.grid) : null;
    const a = i && b.abilities.find(x => x.id === (i.channel ? i.channel.ability : b.intent?.ability));
    const area = i && toTile && a && a.shape.kind === 'radius' ? (({ hit, ring }) => [...hit, ...ring])(tilesOf(a.shape, nearest(selfStand, toTile), toTile, f.grid)) : null;
    const holder = hunterOf ? hunterOf(b) : null;
    const fig = rowFigure(b, holder);
    return {
      id: sp.id, side: sp.side, kind: sp.kind, place: atPlace, ...(sp.foot ? { foot: sp.foot } : {}), down: sp.down, name: b.name, ring: ringOf(b.side === 'party', k.hp, k.hpMax), statuses: k.statuses.length > 0, mine: mine(b),
      ...reachLeft(b.sheet.stride, b.sheet.move, f.phase === 'running' && f.currentId === b.id, walked),
      bars: { hp: [k.hp, k.hpMax], mana: k.manaMax > 0 ? [k.mana, k.manaMax] : null, fatigue: k.fatigueMax > 0 ? [k.fatigue, k.fatigueMax] : null },
      extras: {
        shield: k.shield !== null && k.hpMax > 0 ? Math.min(1, k.shield / k.hpMax) : null,
        shieldHp: k.shield,
        stagger: k.stagger && { share: k.stagger.max > 0 ? Math.min(1, k.stagger.fill / k.stagger.max) : 0, staggered: k.stagger.staggered !== null },
        channel: k.channel && { charge: k.channel.charge, max: k.channel.max, state: k.channel.state }, taunted: k.taunt !== null,
        reacted: b.armed?.spent === true,
      },
      aim: omenLine(mythicSeenOf(b), selfStand, at, f.grid) ?? (toStand ? { kind: i ? 'intent' : 'suggest', to: centerOf(toStand), area, revealed: i ? i.revealed : false, words: i && i.revealed ? { name: i.name, what: i.lines[0] ?? null } : null } : null),
      summon: b.kind === 'summon' ? { owner: b.owner, left: k.summon } : null,
      unseen: unseen(b), word: lifeWord(b), icon: rowIcon(b, holder),
      figure: fig?.figure ?? null, figureColor: fig?.color ?? null,
      pack: b.kind === 'monster' || (b.kind === 'hunter' && b.origin.kind === 'monster'),
    };
  });
}

/** An open dodge prompt for the map (GM's `fightDodge` or player's `docDodge`). */
export type MapDodge = {
  readonly n: number; readonly who: CombatantId; readonly ability: string | null; readonly mode: Dodge;
  readonly reach: Tiles; readonly left: Tiles; readonly max: Tiles;
  readonly tiles: readonly DodgeTile[]; readonly auto: Place; readonly hit: readonly Place[]; readonly ring: readonly Place[];
};
/** The GM's open dodge prompt for fight `f`, or null when no dodge waits. */
export function fightDodge(f: Fight, R: Rules): MapDodge | null {
  if (f.phase !== 'running' || !f.dodge) return null;
  const ask = dodgeAsk(f, R);
  if (!ask) return null;
  const dodger = f.rows.find(r => r.id === ask.who);
  const max = tiles(dodger ? Math.floor(dodger.sheet.move) : ask.left);
  return { n: f.dodge.n, who: ask.who, ability: ask.ability.name, mode: ask.mode, reach: ask.reach, left: ask.left, max, tiles: ask.tiles, auto: ask.auto.place, hit: ask.hit, ring: ask.ring };
}
/** A player's open dodge prompt derived from the room's fight doc via `docDodgeOptions`, or null when none is open. */
export function docDodge(e: Extract<FightDoc, { ended: false }>): MapDodge | null {
  const d = e.dodge;
  if (!d) return null;
  const { w, h } = e.grid, size = w * h, at = (i: number): Place => place(i % w, Math.floor(i / w));
  const hit = tilesOfRuns(d.hit, size).map(at), ring = tilesOfRuns(d.ring, size).map(at);
  const opts = docDodgeOptions(e.grid, e.rows, d.who, tiles(d.reach), { hit, ring });
  if (!opts) return null;
  const row = e.rows.find(r => r.id === d.who);
  const max = tiles(row && 'move' in row && row.move !== undefined ? row.move : d.left);
  const visibleBlast = d.hit.length > 0 || d.ring.length > 0;
  return {
    n: d.n, who: d.who, ability: d.ability, mode: visibleBlast ? opts.auto.avoid : d.mode,
    reach: tiles(d.reach), left: tiles(d.left), max,
    tiles: opts.tiles, auto: visibleBlast ? opts.auto.place : place(d.auto.x, d.auto.y),
    hit, ring,
  };
}

/**
 * A player's phone: the room doc's rows on `grid`. A hunter's or shadow's HP is exact; a monster's is its band, and its
 * shield a full pale ring (its share of a max HP the player does not see). An intent's area is drawn only once revealed.
 * `spent`: the doc's party rows whose reaction fired since their turn began. `currentId` and `turnMoved` are the doc's: the
 * current row's reach after its free walk is `reachLeft`'s, the same as `fightBodies` gives it.
 */
export function docBodies(
  rows: readonly FightDocRow[], mine: (r: FightDocRow) => boolean, grid: Grid, spent: readonly CombatantId[] = [],
  currentId: CombatantId | null = null, turnMoved = 0,
): MapBody[] {
  const at = (aim: CombatantId | { readonly x: number; readonly y: number }): Stand | null => {
    if (typeof aim !== 'string') return { place: place(aim.x, aim.y) };
    const r = rows.find(x => x.id === aim);
    return r ? { place: place(r.place.x, r.place.y), ...(r.foot ? { foot: r.foot } : {}) } : null;
  };
  return rows.map(r => {
    const from = place(r.place.x, r.place.y);
    const fromStand: Stand = { place: from, ...(r.foot ? { foot: r.foot } : {}) };
    const extras: Extras = {
      shield: r.shield === null ? null : r.kind === 'monster' || r.hp === undefined ? 1 : Math.min(1, r.shield / Math.max(1, r.hpMax)),
      shieldHp: r.shield === null || r.kind === 'monster' || r.hp === undefined ? null : r.shield,
      stagger: (r.kind === 'monster' || (r.kind === 'hunter' && r.hp === undefined)) && r.stagger ? { share: r.stagger.max > 0 ? Math.min(1, r.stagger.fill / r.stagger.max) : 0, staggered: r.stagger.staggered !== null } : null,
      channel: r.channel && { charge: r.channel.charge, max: r.channel.max, state: r.channel.state }, taunted: r.taunt !== null,
      reacted: spent.includes(r.id),
    };
    const base = { id: r.id, side: r.side, kind: r.kind, place: from, ...(r.foot ? { foot: r.foot } : {}), down: !isUp(r), word: lifeWord(r), name: r.name, statuses: r.statuses.length > 0, mine: mine(r), extras, summon: r.kind === 'summon' ? { owner: r.owner, left: r.left } : null, unseen: false, icon: r.icon, figure: r.figure ?? null, figureColor: r.figureColor ?? null, pack: r.kind === 'monster' || (r.kind === 'hunter' && r.key === null) };
    if (r.kind === 'monster') {
      const i = r.intent, toStand = i ? at(i.target) : r.suggest ? at(r.suggest) : null, v = i?.reveal ?? null;
      const toTile = toStand ? aimTile(fromStand, toStand, grid) : null;
      const shape: Shape | null = v && v.radius !== null ? { kind: 'radius', radius: tiles(v.radius), ring: v.outer === null ? null : { outer: tiles(v.outer), share: percent(50) } } : null;
      const area = shape && toTile ? (({ hit, ring }) => [...hit, ...ring])(tilesOf(shape, nearest(fromStand, toTile), toTile, grid)) : null;
      const aim: MapAimLine | null = omenLine(mythicSeenOfDoc(r, {}), fromStand, at, grid) ?? (toStand ? { kind: i ? 'intent' : 'suggest', to: centerOf(toStand), area, revealed: v !== null, words: i && v ? { name: i.name, what: v.lines[0] ?? null } : null } : null);
      return { ...base, ring: { share: BAND_SHARE[r.band], band: r.band }, stride: tiles(0), dash: tiles(0), bars: null, aim };
    }
    if (r.hp === undefined) {
      return { ...base, ring: { share: BAND_SHARE[r.band], band: r.band }, stride: tiles(0), dash: tiles(0), bars: null, aim: null };
    }
    return { ...base, ring: ringOf(true, r.hp, r.hpMax), ...reachLeft(r.stride, r.move, r.id === currentId, turnMoved), bars: { hp: [r.hp, r.hpMax], mana: null, fatigue: null }, aim: null };
  });
}

// ── what the viewer picked ──

/**
 * Nothing (on the actor's turn its movement area shows), a tile to move to, or an ability with the tile it is aimed at.
 * An ability aimed at a foe or an ally is aimed at the tile its target stands on.
 */
export type Selection =
  | { readonly kind: 'none' }
  | { readonly kind: 'move'; readonly to: Place }
  | { readonly kind: 'aim'; readonly ability: Aiming; readonly at: Place | null }
  /** An ability aimed at a body out of its reach, with the tile of the free walk the actor goes to first to reach it. */
  | { readonly kind: 'reach'; readonly ability: Aiming & Pick<Ability, 'name'>; readonly target: CombatantId; readonly to: Place }
  | { readonly kind: 'dodge'; readonly to: Place };

// ── the scene ──

/** Stateless horizontal facing of a map figure: `1` right (party default), `-1` left (foe default). */
export type FigureFacing = 1 | -1;

/**
 * A token: a body on the map. On its disc, its picture (`icon`) with a pack's letter in the corner (`letter`, "B" of
 * "Rat B"), or with no picture its name's first letters (`label`); `figure` and `figureColor` when a PNG figure draws
 * on its footprint; `facing` its stateless default side facing; `plate` where its name is written (`platesOf`);
 * `bars` what the viewer may see of its numbers.
 */
export type MapToken = {
  readonly id: CombatantId; readonly place: Place; readonly foot?: Foot; readonly side: MapBody['side']; readonly kind: MapBody['kind'];
  readonly name: string; readonly label: string; readonly icon: IconKey | null; readonly letter: string | null;
  readonly figure: SpritePngId | null; readonly figureColor: string | null; readonly facing: FigureFacing;
  readonly plate: Plate | null; readonly ring: Ring; readonly bars: Bars | null;
  readonly current: boolean; readonly down: boolean; readonly statuses: boolean; readonly mine: boolean;
  /** `MapBody.word`: what its label says of its life while it is not up. */
  readonly word: string | null;
  readonly extras: Extras;
  /** On the GM's map seen as everything: a body no body of the other side perceives (`MapBody.unseen`), drawn dimmed. Never on a player's. */
  readonly hidden: boolean;
  /** A summon's owner's name and its rounds left (`MapBody.summon`); null for any other body. */
  readonly summon: { readonly owner: string; readonly left: number | null } | null;
};
/**
 * A line the map draws from a token (`MapAimLine`), with the outline of its area when it has one and the words at its end.
 * `nth` of `of` is its place among the lines that end on the same tile, so two that meet there are drawn apart.
 */
export type MapLine = {
  readonly from: CombatantId; readonly at: Place; readonly to: Place; readonly kind: MapAimLine['kind']; readonly revealed: boolean;
  readonly loops: readonly (readonly Corner[])[]; readonly words: MapAimLine['words']; readonly nth: number; readonly of: number;
};
/** The way a move goes: its tiles without the start, its steps, whether it is a dash, and its cost as words. */
export type MapPath = { readonly to: Place; readonly tiles: readonly Place[]; readonly steps: Tiles; readonly dash: boolean; readonly words: string };
/**
 * Where an aimed ability lands: the tile, the body it is aimed at (null for a place or an empty tile), the tiles of its
 * shape in full and in its ring, the bodies in each, whether a Use is allowed, and the aim a command names.
 */
export type MapAim = {
  readonly at: Place; readonly target: CombatantId | null;
  readonly splash: readonly Place[]; readonly ring: readonly Place[];
  readonly hit: readonly CombatantId[]; readonly ringed: readonly CombatantId[];
  readonly ok: boolean; readonly send: CombatantId | Place | null;
};
/**
 * What the selection draws: nothing, the actor's movement area (stride, and lighter the dash) with a chosen way, an
 * ability's aim, or a walk and then a use (`reach`): the stride, the tiles of it from which the ability reaches the body
 * (`ends`), the way to the end tile `to` and what the use covers from there (both null when `to` is not one of `ends`),
 * the bodies it can hit from where the actor stands now (`targets`), and the words of the choice.
 */
export type MapFocus =
  | { readonly kind: 'none' }
  | { readonly kind: 'move'; readonly stride: readonly Place[]; readonly dash: readonly Place[]; readonly path: MapPath | null }
  | { readonly kind: 'aim'; readonly ability: Aiming; readonly reach: readonly Place[]; readonly targets: readonly CombatantId[]; readonly aim: MapAim | null }
  | {
    readonly kind: 'reach'; readonly ability: Aiming & Pick<Ability, 'name'>; readonly target: CombatantId; readonly at: Place;
    readonly stride: readonly Place[]; readonly ends: readonly Place[]; readonly to: Place;
    readonly path: MapPath | null; readonly aim: MapAim | null; readonly targets: readonly CombatantId[]; readonly words: string;
  }
  | {
    readonly kind: 'dodge'; readonly n: number; readonly who: CombatantId; readonly ability: string | null; readonly mode: Dodge;
    readonly reach: Tiles; readonly left: Tiles; readonly max: Tiles;
    readonly tiles: readonly Place[]; readonly hit: readonly Place[]; readonly ring: readonly Place[];
    readonly picked: Place; readonly staying: boolean;
    readonly steps: Tiles; readonly avoid: Dodge | null; readonly path: readonly Place[];
  };
/** A tile that is not floor, for the drawing (a fight with no map has none). */
export type MapTerrain = { readonly place: Place; readonly terrain: Terrain };

// ── the shaded areas, as outlines ──

/** A corner of the grid, in tiles: (x, y) is the top left corner of tile (x, y). */
export type Corner = { readonly x: number; readonly y: number };
/**
 * Which area a shade is: the stride, the dash past it, the tiles of the stride a walk and a use may end on (`ends`), the
 * chosen way, an ability's reach, its splash and its outer ring.
 * `tone` is the area's colour family: `move` for a body's own movement, `hostile` for an ability aimed at a foe or a place
 * (warm), `helpful` for one aimed at an ally or the user (cool).
 */
export const SHADE_KINDS = ['dash', 'stride', 'ends', 'way', 'reach', 'ring', 'splash'] as const;
export type ShadeKind = (typeof SHADE_KINDS)[number];
export type Tone = 'move' | 'hostile' | 'helpful';
/** One area to shade: its kind and tone, and its outline as closed loops of corners (a hole is a loop the other way round). */
export type Shade = { readonly kind: ShadeKind; readonly tone: Tone; readonly loops: readonly (readonly Corner[])[] };

/**
 * The outline of a set of tiles: one closed loop per edge of the union, clockwise round a region and anticlockwise round a
 * hole, corners only where the edge turns, each loop starting at its top left corner. Two tiles that touch only at a
 * corner are two regions. The map draws each area as one shape from these, so the area has no seams between its tiles.
 */
export function outline(list: readonly Place[]): Corner[][] {
  // a corner or a tile as one number (a tile's neighbour may be at -1): the map draws this on every change, on a phone
  const key = (x: number, y: number): number => (y + 2) * 65536 + x + 2;
  const inSet = new Set(list.map(p => key(p.x, p.y)));
  // every edge of a tile with no tile across it, directed so the tile is on its right (clockwise on a screen, y down)
  const out = new Map<number, Corner[]>(), corners: Corner[] = [];
  const edge = (ax: number, ay: number, bx: number, by: number): void => {
    const k = key(ax, ay), l = out.get(k);
    if (l) l.push({ x: bx, y: by }); else { out.set(k, [{ x: bx, y: by }]); corners.push({ x: ax, y: ay }); }
  };
  for (const p of list) {
    const { x, y } = p;
    if (!inSet.has(key(x, y - 1))) edge(x, y, x + 1, y);
    if (!inSet.has(key(x + 1, y))) edge(x + 1, y, x + 1, y + 1);
    if (!inSet.has(key(x, y + 1))) edge(x + 1, y + 1, x, y + 1);
    if (!inSet.has(key(x - 1, y))) edge(x, y + 1, x, y);
  }
  const loops: Corner[][] = [];
  // each loop starts at the top left corner that still has an edge leaving it; a corner with none left never gets one back
  const starts = corners.sort((a, b) => a.y - b.y || a.x - b.x);
  for (let n = 0; ; ) {
    while (n < starts.length && out.get(key(starts[n]!.x, starts[n]!.y))!.length === 0) n++;
    const s = starts[n];
    if (!s) break;
    const loop: Corner[] = [s];
    let at = s, dx = 0, dy = 0;
    for (;;) {
      const next = out.get(key(at.x, at.y))!;
      // where two regions touch at a corner, turn right first, so each region keeps its own loop
      const turn = (c: Corner): number => { const ex = c.x - at.x, ey = c.y - at.y; return ex === -dy && ey === dx ? 0 : ex === dx && ey === dy ? 1 : 2; };
      next.sort((a, b) => turn(a) - turn(b));
      const to = next.shift()!;
      dx = to.x - at.x; dy = to.y - at.y; at = to;
      if (at.x === s.x && at.y === s.y) break;
      loop.push(at);
    }
    // a corner only where the edge turns
    const bends = loop.filter((c, i) => {
      const a = loop[(i + loop.length - 1) % loop.length]!, b = loop[(i + 1) % loop.length]!;
      return (c.x - a.x) * (b.y - c.y) !== (c.y - a.y) * (b.x - c.x);
    });
    loops.push(bends);
  }
  return loops;
}

/** The shades of a focus, under the tokens in the order drawn: the dash, the stride and the way; or the reach, the ring and the splash. */
function shadesOf(f: MapFocus, foot?: Foot): Shade[] {
  const shade = (kind: ShadeKind, tone: Tone, list: readonly Place[]): Shade[] => list.length ? [{ kind, tone, loops: outline(list) }] : [];
  switch (f.kind) {
    case 'none': return [];
    case 'move': {
      if (!isLargeFoot(foot)) return [...shade('dash', 'move', f.dash), ...shade('stride', 'move', f.stride), ...shade('way', 'move', f.path ? f.path.tiles : [])];
      const stride = footUnion(f.stride, foot);
      const strideSet = new Set(stride.map(p => (p.y + 2) * 65536 + p.x + 2));
      const dash = footUnion(f.dash, foot).filter(p => !strideSet.has((p.y + 2) * 65536 + p.x + 2));
      const way = f.path ? footUnion(f.path.tiles, foot) : [];
      return [...shade('dash', 'move', dash), ...shade('stride', 'move', stride), ...shade('way', 'move', way)];
    }
    case 'aim': {
      const tone: Tone = f.ability.aim === 'ally' || f.ability.aim === 'self' ? 'helpful' : 'hostile';
      return [...shade('reach', tone, f.reach), ...shade('ring', tone, f.aim ? f.aim.ring : []), ...shade('splash', tone, f.aim ? f.aim.splash : [])];
    }
    case 'reach': {
      const tone: Tone = f.ability.aim === 'ally' || f.ability.aim === 'self' ? 'helpful' : 'hostile';
      return [...shade('stride', 'move', footUnion(f.stride, foot)), ...shade('ends', tone, footUnion(f.ends, foot)), ...shade('way', 'move', f.path ? footUnion(f.path.tiles, foot) : [])];
    }
    case 'dodge':
      return [...shade('ring', 'hostile', f.ring), ...shade('splash', 'hostile', f.hit), ...shade('stride', 'move', footUnion(f.tiles, foot)), ...shade('way', 'move', footUnion(f.path.length ? f.path : [f.picked], foot))];
    default: return f satisfies never;
  }
}

/** A zone as the map gets it: from the fight on the GM's phone (`fightGround`), from the doc on a player's (`docGround`). */
export type MapZoneIn = {
  readonly id: ZoneId; readonly name: string; readonly tone: ZoneTone; readonly left: number | null; readonly tiles: readonly Place[];
  /** The body an aura moves with (design 4.8), or null for a zone that lies still. */
  readonly anchor: CombatantId | null;
  /** What it does and the tier it is read at, on the GM's phone (a player's doc carries its tone): its detail's lines. */
  readonly ops?: readonly Op[];
  readonly tier?: number;
};
/**
 * A zone as the map draws it: its outline as loops, its tone, its name and rounds left for a tap, the tile its name sits
 * on (`at`), and `grew`: the outline of the tiles it gained where it lay since the zones the map drew before
 * (`MapInput.before`; design 4.8), else none.
 */
export type DrawnZone = MapZoneIn & { readonly loops: readonly (readonly Corner[])[]; readonly at: Place; readonly grew: readonly (readonly Corner[])[] };
/**
 * What the viewer knows of the eyes the map shows: the tiles they see now (`lit`: the party's, or on the GM's map seen as
 * one row that row's own), the tiles the party has ever seen (`known`, null on the GM's phone, which knows the whole map)
 * and whether this is the GM's map (what the eyes cannot see is then dimmed, not hidden).
 */
export type MapSight = { readonly lit: ReadonlySet<number>; readonly known: ReadonlySet<number> | null; readonly gm: boolean };
/** The fog the map draws: the outline of the tiles the party does not see now, and of those it never saw (dark). */
export type MapFog = { readonly dim: readonly (readonly Corner[])[]; readonly dark: readonly (readonly Corner[])[]; readonly gm: boolean };

/**
 * The ground of the GM's fight: its zones and, with a fog, what the eyes `as` shows see: the party's (fight-turn.ts
 * `partyView`) under everything, one row's own (space.ts `seenBy`, nothing while it is down) under a row.
 */
export function fightGround(f: Fight, R: Pick<Rules, 'fight'>, as: ViewAs): { zones: MapZoneIn[]; sight: MapSight | null } {
  const now = f.phase === 'setup' ? 0 : f.now, viewer = viewerOf(f, as);
  const lit = viewer ? f.fog && seenBy(viewer.side, [{ place: viewer.place, ...(viewer.foot ? { foot: viewer.foot } : {}), side: viewer.side, up: isUp(viewer) }], f.grid, f.fog.sight) : partyView(f);
  return {
    zones: f.zones.map(z => ({ id: z.id, name: z.name, tone: zoneTone(z.ops), tiles: zoneTiles(z, f.rows, f.grid, tick(now), R), anchor: anchorOf(z), left: z.until === null ? null : Math.max(0, roundsOf(z.until - now, R, 'up')), ops: z.ops, tier: z.tier })),
    sight: lit && { lit, known: null, gm: true },
  };
}
/** The ground of a player's table from the room's doc: its map (an unseen tile is floor), its zones and what the party sees. */
export function docGround(e: Extract<FightDoc, { ended: false }>): { grid: Grid; zones: MapZoneIn[]; sight: MapSight | null } {
  const { w, h, tiles: text, lit } = e.grid;
  const grid: Grid = gridOfDoc(e.grid);
  const at = (i: number): Place => place(i % w, Math.floor(i / w));
  const zones = (e.zones ?? []).map(z => ({ id: z.id, name: z.name, tone: z.tone, left: z.left, tiles: tilesOfRuns(z.tiles, w * h).map(at), anchor: z.anchor ?? null }));
  if (!lit) return { grid, zones, sight: null };
  const set = (pred: (i: number) => boolean) => new Set(Array.from({ length: w * h }, (_, i) => i).filter(pred));
  return { grid, zones, sight: { lit: set(i => lit[i] === '1'), known: set(i => text?.[i] !== UNSEEN), gm: false } };
}

// ── what the fight said: its log, and the uses the map says over it as they come ──

/** One use line's action cue paired with its index in `SaidLog.log`. */
export type SaidCue = DocUseCue;
/** The newest lines of a fight's log as this phone may read them, newest first, which tell a use, and any action cues. */
export type SaidLog = { readonly log: readonly string[]; readonly uses: readonly number[]; readonly cues?: readonly SaidCue[] };
/** The GM's phone: the newest `DOC_LOG` lines of the fight's log in the GM's words. */
export const saidOfFight = (f: Pick<Fight, 'log'>): SaidLog => {
  const top = f.log.slice(0, DOC_LOG);
  const cues: SaidCue[] = [];
  for (let i = 0; i < top.length; i++) {
    const u = top[i]!.use;
    if (u && u !== true) cues.push({ i, by: u.by, kind: u.kind, to: u.to ? { x: u.to.x, y: u.to.y } : null });
  }
  return { log: top.map(l => l.text), uses: top.flatMap((l, i) => (l.use ? [i] : [])), ...(cues.length ? { cues } : {}) };
};
/** A player's phone: the room doc's log, in the party's words, and its uses and action cues. */
export const saidOfDoc = (e: Pick<Extract<FightDoc, { ended: false }>, 'log' | 'uses' | 'cues'>): SaidLog =>
  ({ log: e.log, uses: e.uses ?? [], ...(e.cues?.length ? { cues: e.cues } : {}) });
function freshCount(before: SaidLog | null, now: SaidLog): number {
  if (!before) return 0;
  const n = now.log.length;
  let k = 0;
  while (k < n && !now.log.slice(k).every((l, i) => l === before.log[i])) k++;
  return k;
}
/**
 * The uses told since `before` (the log as this phone last read it), oldest first, each without its round: the lines
 * on top of `now` that `before` does not hold, as the log grows at its top and loses its bottom. With nothing read before
 * nothing is new, so a reload or a fight just opened tells nothing again. After a log read empty (a fight whose log the GM
 * emptied, or a doc put again without it, sync.ts `shorter`) every line is new.
 */
export function freshUses(before: SaidLog | null, now: SaidLog): string[] {
  const k = freshCount(before, now);
  return k === 0 ? [] : now.uses.filter(i => i < k).sort((a, b) => b - a).map(i => lineRound(now.log[i]!).words);
}
/** Action cues from uses added since `before`, oldest first; empty on the first read so reloads play nothing stale. */
export function freshUseCues(before: SaidLog | null, now: SaidLog): UseCue[] {
  const k = freshCount(before, now);
  if (k === 0 || !now.cues?.length) return [];
  return now.cues
    .filter(c => c.i < k)
    .sort((a, b) => b.i - a.i)
    .map(c => ({ by: c.by, kind: c.kind, to: c.to ? place(c.to.x, c.to.y) : null }));
}
/** A line of the log as the map's Log shows it: its round in words ("Round 2: ...") where the log has one. */
export function logWords(text: string): string {
  const { round, words } = lineRound(text);
  return round === null ? words : `Round ${round}: ${words}`;
}

/** An in-flight free walk from which the player may aim and queue one follow-up cast in the 1-slot buffer. */
export type MapBuffer = { readonly by: CombatantId; readonly to: Place };
/** Optimistic frame-1 visual hints while a player command waits for the GM's confirming doc. */
export type MapPending = {
  /** Destination ghost of the moving token (free walk, dash, or dodge). */
  readonly ghost: { readonly by: CombatantId; readonly to: Place } | null;
  /** Target lock ring on an aimed combatant or tile (`queued`: buffered behind an in-flight walk). */
  readonly target: { readonly aim: CombatantId | Place; readonly name: string; readonly queued: boolean } | null;
};

/** Everything the map draws. `actor` is the body whose turn this viewer plays (null: the viewer only watches). */
export type MapScene = {
  readonly w: number; readonly h: number;
  readonly terrain: readonly MapTerrain[];
  /** The walls' outline, so a run of wall tiles draws as one solid block with one edge. */
  readonly walls: readonly (readonly Corner[])[];
  readonly tokens: readonly MapToken[];
  readonly actor: CombatantId | null;
  /** Active 1-slot buffer origin while a free walk is in flight (null when not buffering). */
  readonly buffer: MapBuffer | null;
  /** Optimistic destination ghost and/or target lock while a player command waits for confirmation. */
  readonly pending: MapPending | null;
  readonly focus: MapFocus;
  /** The focus's areas as outlines, in the order drawn. */
  readonly shades: readonly Shade[];
  /** Each monster's intent, or the target its threat suggests. */
  readonly lines: readonly MapLine[];
  /** The zones on the ground, under the areas. */
  readonly zones: readonly DrawnZone[];
  /** The fog over what the party does not see, or null with no fog. */
  readonly fog: MapFog | null;
  /** What the map opens framed on (`frameOf`): the bodies and the walls and zones near them; the whole grid with no body. */
  readonly frame: Box;
  /** The body the view keeps in sight when the frame does not fit the screen: the one acting, else the viewer's own, else whose turn it is. */
  readonly anchor: Place | null;
  /** The row whose eyes the GM's map shows (`MapInput.eyes`) and whether it is down (it then sees nothing of the other side); null for everything. */
  readonly eyes: { readonly name: string; readonly down: boolean } | null;
  /** The grid the scene is drawn on, so a tap can ask what an ability reaches from a tile (`tapOn`). */
  readonly grid: Grid;
  /**
   * The tiles the actor's free walk reaches, in the order space.ts `reachable` gives (fewest steps, then top to bottom,
   * then left to right); none when this viewer plays no row, the walk is taken this turn, or the actor is rooted.
   */
  readonly walk: readonly MoveReach[];
  /** Top world-pixel margin above row 0 (`DEFAULT_MAP_TOP_MARGIN` = 20, or larger when a row-0 figure overhangs it). */
  readonly topMargin: number;
};
/** A box of tiles, both ends inside. */
export type Box = { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number };
/**
 * What the scene is made from: the bodies, the grid, whose turn it is and whose turn this viewer plays, the zones on the
 * ground and what the party sees (`fightGround`, `docGround`).
 */
export type MapInput = {
  readonly bodies: readonly MapBody[]; readonly grid: Grid; readonly currentId: CombatantId | null; readonly actor: CombatantId | null;
  readonly zones?: readonly MapZoneIn[]; readonly sight?: MapSight | null;
  /** The row whose eyes the scene shows, named on the map so the GM knows it is not everything; null for everything and on a player's phone. */
  readonly eyes?: { readonly id: CombatantId; readonly name: string } | null;
  /** The zones the map drew before, so a field that grew in place shows its new edge (`DrawnZone.grew`). */
  readonly before?: readonly MapZoneIn[];
  /** A move this phone sent that the GM's phone has not answered: the way it asked for stays drawn until the answer. */
  readonly sent?: { readonly by: CombatantId; readonly way: readonly Place[] } | null;
  /** Active 1-slot buffer origin while a free walk waits for the GM's confirming doc; allows aiming one follow-up cast. */
  readonly buffer?: MapBuffer | null;
  /** Optimistic frame-1 destination ghost and/or target lock while a player command waits for confirmation. */
  readonly pending?: MapPending | null;
  /** An open dodge prompt this viewer can answer (GM, or the dodging hunter's phone); null otherwise. */
  readonly dodge?: MapDodge | null;
};
type MapRules = Pick<Rules, 'fight'>;

const same = (a: Place, b: Place): boolean => a.x === b.x && a.y === b.y;
const has = (list: readonly Place[], p: Place): boolean => list.some(q => same(q, p));

/**
 * A token's name on the map: on a strip of the tile under it (`below`) or over it (`above`), `span` tiles wide centred on
 * the token, so it never covers another token or another name. `text` is `shortOf`, or the whole name three tiles wide.
 */
export type Plate = { readonly side: 'below' | 'above' | 'foot'; readonly text: string; readonly span: 1 | 2 | 3; readonly align?: 'start' | 'end' };
/** The strip a plate takes: the top of the tile row under its token, or the bottom of the row over it, columns `x0` to `x1`. */
type Strip = { readonly row: number; readonly half: 'top' | 'bottom'; readonly x0: number; readonly x1: number };
const stripOf = (p: Place, side: 'below' | 'above', span: Plate['span'], foot: Foot = ONE, align?: 'start' | 'end'): Strip => {
  const left = span === 3 ? 1 : span === 2 && align === 'end' ? 1 : 0;
  const right = span === 3 ? 1 : span === 2 && align === 'start' ? 1 : 0;
  return side === 'below'
    ? { row: p.y + foot.h, half: 'top', x0: p.x - left, x1: p.x + foot.w - 1 + right }
    : { row: p.y - 1, half: 'bottom', x0: p.x - left, x1: p.x + foot.w - 1 + right };
};
/** Default map edge margin in world pixels (`0.5` tiles at `40 px` a tile, matching `EDGE * TILE` in `map.js`). */
export const DEFAULT_MAP_TOP_MARGIN = 20;

/**
 * Base z-index offset for token name plates, target marks, and turn chevrons inside `.mp-tokens`, keeping them
 * above every token disc and standing figure (even on the max 30x30 grid where token depth reaches 1,800).
 */
export const TOKEN_LABEL_BASE = 2000;
/** Z-index for a token lifted during GM drag inside `.mp-tokens`, above every token and label. */
export const TOKEN_LIFT_Z = 10000;

/**
 * Paint depth key for a map token on a grid of width `gridW`: larger bottom row (`place.y + foot.h - 1`) paints
 * in front; on the same bottom row, the current turn paints in front, then larger `x` breaks ties deterministically
 * independent of DOM order. Absent `foot` is treated as 1x1.
 */
export function tokenDepth(
  t: { readonly place: Place; readonly foot?: Foot; readonly current?: boolean },
  gridW: number,
): number {
  const bottom = t.place.y + (t.foot ? t.foot.h : 1) - 1;
  const stride = Math.max(1, gridW);
  return bottom * (stride * 2) + (t.current ? stride : 0) + t.place.x + 1;
}

/**
 * Computes the top world-pixel margin above row 0 from every figure's standing overhang plus turn chevron room
 * (or attack-frame overhang when taller) plus 2 px clear air, offset by the token's row (`t.place.y * 40`), so a tall
 * figure on row 0 or row 1 never clips the top frame.
 */
export function topMarginOf(tokens: readonly Pick<MapToken, 'place' | 'figure'>[]): number {
  let margin = DEFAULT_MAP_TOP_MARGIN;
  for (const t of tokens) {
    if (!t.figure) continue;
    const sheet = figureSheetById(t.figure);
    if (!sheet) continue;
    const need = Math.max(sheet.fullTopOverhang, sheet.topOverhang + FIGURE_CHEVRON_ABOVE_HEAD) + FIGURE_TOP_PAD - t.place.y * 40;
    if (need > margin) margin = need;
  }
  return margin;
}

/**
 * Resolves the tile a tap hits on `scene`: when a token DOM element `tokId` was touched, keeps the finger's actual
 * covered tile if it lies inside that token's footprint (so a place-aimed ability lands on that tile), else falls back
 * to the token's top-left anchor (so tapping an overhanging figure head still picks that token).
 */
export function tapTile(scene: Pick<MapScene, 'w' | 'h' | 'tokens'>, tokId: CombatantId | null, finger: Place | null): Place | null {
  if (!tokId) return finger;
  const tok = scene.tokens.find(t => t.id === tokId);
  if (!tok) return finger;
  return finger && covers(tok, finger) ? finger : tok.place;
}

/**
 * Snaps a carried token's footprint center at `worldPt` (world pixels) to its top-left tile on `grid`, clamped so the
 * full footprint stays inside the grid.
 */
export function dropPlace(foot: Foot | undefined, worldPt: { readonly x: number; readonly y: number }, grid: Pick<Grid, 'w' | 'h'>, tilePx = 40): Place {
  const f = foot ?? ONE;
  const x = Math.max(0, Math.min(Math.max(0, grid.w - f.w), Math.round(worldPt.x / tilePx - f.w / 2)));
  const y = Math.max(0, Math.min(Math.max(0, grid.h - f.h), Math.round(worldPt.y / tilePx - f.h / 2)));
  return place(x, y);
}

/**
 * Whether a GM drag of `tokId` may drop at top-left `to` on `scene`: every covered tile is on the grid, walkable, and
 * holds no other standing body (matching `fight.ts` `freeAt`).
 */
export function canDropAt(scene: Pick<MapScene, 'grid' | 'tokens'>, tokId: CombatantId, to: Place): boolean {
  const tok = scene.tokens.find(t => t.id === tokId);
  if (!tok) return false;
  const blocked = filled(scene.tokens.filter(t => t.id !== tokId && (!t.down || t.kind === 'hunter')));
  return fits(scene.grid, to, footOf(tok), blocked);
}

/**
 * Where each token's name is written. Under the token when that strip is on the map and holds no token and no other name,
 * else over it, else nowhere: the initials on its disc still say who. When `opts.figuresBelow` is true, figure tokens
 * prefer below their feet (including the bottom margin on the last row), fall back to above their head when a token sits
 * directly below, and fall back to a compact `foot` plate on their own ground ring when sandwiched above and below so a
 * figure never ends up with neither a name nor initials. Every name is first placed short, across the token's footprint
 * columns, so the side depends only on where the bodies stand; then the whole name, widening by one tile each side, is
 * written on the bodies in `whole` (the one aimed at), in that order, where its wider strip is free too.
 */
export function platesOf(
  bodies: readonly Pick<MapBody, 'id' | 'place' | 'foot' | 'name' | 'pack' | 'figure'>[],
  grid: Grid,
  whole: readonly CombatantId[],
  opts: { readonly figuresBelow?: boolean } = {},
): Map<CombatantId, Plate | null> {
  const strips = new Map<CombatantId, Strip>();
  const free = (s: Strip, self: CombatantId, allowBottomEdge = false): boolean =>
    s.row >= 0 && (allowBottomEdge ? s.row <= grid.h : s.row < grid.h) && s.x0 >= 0 && s.x1 < grid.w
    && !bodies.some(b => {
      const f = footOf(b);
      return s.row >= b.place.y && s.row < b.place.y + f.h && b.place.x <= s.x1 && b.place.x + f.w - 1 >= s.x0;
    })
    && ![...strips].some(([who, o]) => who !== self && o.row === s.row && o.half === s.half && o.x0 <= s.x1 && s.x0 <= o.x1);
  const plates = new Map<CombatantId, Plate | null>();
  for (const b of bodies) {
    const f = footOf(b);
    const isFig = Boolean(opts.figuresBelow && b.figure);
    const sides = ['below', 'above'] as const;
    const side = sides.find(sd => free(stripOf(b.place, sd, 1, f), b.id, isFig && sd === 'below')) ?? null;
    if (side) {
      strips.set(b.id, stripOf(b.place, side, 1, f));
      plates.set(b.id, { side, text: shortOf(b.name, b.pack), span: 1 });
    } else if (isFig) {
      plates.set(b.id, { side: 'foot', text: shortOf(b.name, b.pack), span: 1 });
    } else {
      plates.set(b.id, null);
    }
  }
  for (const who of whole) {
    const b = bodies.find(x => x.id === who), at = plates.get(who);
    const isFig = Boolean(opts.figuresBelow && b?.figure);
    if (!b || !at || at.side === 'foot' || b.name === at.text || !free(stripOf(b.place, at.side, 3, footOf(b)), who, isFig && at.side === 'below')) continue;
    strips.set(who, stripOf(b.place, at.side, 3, footOf(b)));
    plates.set(who, { side: at.side, text: b.name, span: 3 });
  }
  // Widen longer short plates (5+ chars) onto free flanking tiles (3 tiles centered, or 2 tiles leaning away from a melee neighbor) so names like Devon or Hound never clip.
  for (const b of bodies) {
    const at = plates.get(b.id);
    const isFig = Boolean(opts.figuresBelow && b.figure);
    if (!at || at.side === 'foot' || at.span === 3 || at.text.length < 5) continue;
    const side = at.side, f = footOf(b), allow = isFig && side === 'below';
    const fits3 = stripOf(b.place, side, 3, f);
    if (free(fits3, b.id, allow)) {
      strips.set(b.id, fits3);
      plates.set(b.id, { side, text: at.text, span: 3 });
      continue;
    }
    const lean = (['start', 'end'] as const).find(a => free(stripOf(b.place, side, 2, f, a), b.id, allow));
    if (!lean) continue;
    strips.set(b.id, stripOf(b.place, side, 2, f, lean));
    plates.set(b.id, { side, text: at.text, span: 2, align: lean });
  }
  return plates;
}

/**
 * The name under a token: a player hunter's or shadow's first name; a pack body's (monster or NPC) last word, with its
 * pack letter ("Cave Rat B" is "Rat B", "Rival Vance A" is "Vance A", "Ice Warden" is "Warden"). The map shows it whole
 * on the body aimed at where there is room (`platesOf`), this elsewhere.
 */
export function shortOf(name: string, pack: boolean): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return words[0] ?? '?';
  if (!pack) return words[0]!;
  const last = words[words.length - 1]!;
  return last.length === 1 ? `${words[words.length - 2]!} ${last}` : last;
}

/** How far from the bodies a wall, cover, a pit or a zone still counts for the frame the map opens on: a move's reach. */
const NEAR = 3;
/**
 * The box the map opens framed on: every body on the map, and every tile of terrain or of a zone within `NEAR` tiles of
 * that box, so a wall or a field beside the fight shows and one across an empty map does not pull the view out.
 */
export function frameOf(grid: Grid, bodies: readonly Place[], ground: readonly Place[]): Box {
  if (!bodies.length) return { x0: 0, y0: 0, x1: grid.w - 1, y1: grid.h - 1 };
  const xs = bodies.map(p => p.x), ys = bodies.map(p => p.y);
  const b = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  const box = { ...b };
  for (const p of ground) {
    if (p.x < b.x0 - NEAR || p.x > b.x1 + NEAR || p.y < b.y0 - NEAR || p.y > b.y1 + NEAR) continue;
    box.x0 = Math.min(box.x0, p.x); box.x1 = Math.max(box.x1, p.x); box.y0 = Math.min(box.y0, p.y); box.y1 = Math.max(box.y1, p.y);
  }
  return box;
}

/**
 * The tile of `list` nearest its middle where a zone's name is written, leaving out the tiles a token or its name plate
 * covers (`covered`): an aura's middle is its body's own tile. Distance across counts double, as a name is wider than a
 * tile, so it goes above or below the middle before beside it. The plain middle when every tile is covered.
 */
function middleOf(list: readonly Place[], covered: (p: Place) => boolean): Place {
  const mx = list.reduce((n, p) => n + p.x, 0) / list.length, my = list.reduce((n, p) => n + p.y, 0) / list.length;
  const far = (p: Place): number => (2 * (p.x - mx)) ** 2 + (p.y - my) ** 2, free = list.filter(p => !covered(p));
  let best = (free.length ? free : list)[0]!;
  for (const p of free.length ? free : list) if (far(p) < far(best)) best = p;
  return best;
}

/** A pack's letter: the last word of a name of two words or more when it is one character ("Cave Rat B" is B), else null. */
export function packLetter(name: string): string | null {
  const words = name.trim().split(/\s+/).filter(Boolean), last = words[words.length - 1];
  return words.length > 1 && last !== undefined && [...last].length === 1 ? last : null;
}

/** A name's first letters: the first two words' initials, or a pack's letter after the first initial ("Cave Rat B" is CB). */
export function labelOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  const first = words[0]!, last = words[words.length - 1]!;
  if (words.length === 1) return first.slice(0, 2).toUpperCase();
  return (first[0]! + (last.length === 1 ? last : words[1]![0]!)).toUpperCase();
}

/**
 * The words under a chosen way. A walk is the turn's free move, so the hunter still acts. A dash is the action: it ends the
 * turn and costs the rules' `dashFatigue`.
 */
const pathWords = (steps: number, dash: boolean, R: MapRules): string => dash
  ? `Dash ${steps} tile${steps === 1 ? '' : 's'}. Ends your turn. ${R.fight.dashFatigue} fatigue.`
  : `Move ${steps} tile${steps === 1 ? '' : 's'}. You can still act.`;

/**
 * Where the actor can go (design 4.6): the tiles a walk reaches in at most its stride around walls and the other bodies
 * on the map, and, lighter, the tiles past them a dash reaches (its `move` in a straight line with nothing on it). After
 * the turn's walk the stride is 0, so only the dash is drawn, for the tiles it has left. The tile it stands on is in
 * neither. A rooted body has neither.
 */
function area(user: MapBody, others: readonly Place[], grid: Grid): { walks: MoveReach[]; stride: Place[]; dash: Place[] } {
  if (user.stride <= 0 && user.dash <= 0) return { walks: [], stride: [], dash: [] };
  const foot = footOf(user);
  const walks = user.stride > 0 ? reachable(user.place, user.stride, grid, others, foot).filter(r => r.steps > 0) : [], stride = walks.map(r => r.place);
  const walked = new Set(stride.map(p => p.y * grid.w + p.x)), dash: Place[] = [];
  for (let y = Math.max(0, user.place.y - user.dash); y <= Math.min(grid.h - foot.h, user.place.y + user.dash); y++) {
    for (let x = Math.max(0, user.place.x - user.dash); x <= Math.min(grid.w - foot.w, user.place.x + user.dash); x++) {
      const p = place(x, y);
      if (dist(user.place, p) <= user.dash && !same(p, user.place) && !walked.has(y * grid.w + x) && straightPath(user.place, p, grid, others, foot)) dash.push(p);
    }
  }
  return { walks, stride, dash };
}

/** The scene for `input` with `sel` picked. A selection the actor cannot make (no actor, a tile outside the area) draws as none. */
export function mapScene(input: MapInput, sel: Selection, R: MapRules): MapScene {
  const { bodies, grid } = input, shown = bodies.filter(onMap);
  const terrain: MapTerrain[] = [];
  if (grid.tiles) grid.tiles.forEach((t, i) => { if (t !== 'floor') terrain.push({ place: place(i % grid.w, Math.floor(i / grid.w)), terrain: t }); });
  const sight = input.sight ?? null;
  const user = shown.find(b => b.id === input.actor && !b.down) ?? null;
  const dg = input.dodge ?? null, dodger = dg ? shown.find(b => b.id === dg.who) ?? null : null;
  const buf = !user && !dg && input.buffer ? input.buffer : null;
  const bufUser = buf ? shown.find(b => b.id === buf.by && !b.down) ?? null : null;
  const focus: MapFocus = dg && sel.kind === 'dodge'
    ? (() => {
      const places = dg.tiles.map(t => t.place);
      const picked = has(places, sel.to) ? sel.to : dg.auto;
      const pickedTile = dg.tiles.find(t => same(t.place, picked)) ?? { place: picked, steps: tiles(0), avoid: dg.mode };
      const staying = !!dodger && same(picked, dodger.place);
      const hiddenBlast = dg.hit.length === 0 && dg.ring.length === 0;
      const unlit = !!sight && !sight.gm && !sight.lit.has(picked.y * grid.w + picked.x);
      const avoid: Dodge | null = hiddenBlast || unlit ? null : pickedTile.avoid;
      const others = filled(shown.filter(b => b.id !== dg.who));
      const path = !staying && dodger ? (walkPath(dodger.place, picked, grid, others, footOf(dodger)) ?? [picked]) : [];
      return {
        kind: 'dodge', n: dg.n, who: dg.who, ability: dg.ability, mode: dg.mode,
        reach: dg.reach, left: dg.left, max: dg.max,
        tiles: places, hit: dg.hit, ring: dg.ring, picked, staying,
        steps: pickedTile.steps, avoid, path,
      };
    })()
    : user && sel.kind !== 'dodge'
      ? focusOf(user, shown, grid, sel, R)
      : bufUser && buf && sel.kind === 'aim'
        ? (() => {
          const there: MapBody = { ...bufUser, place: buf.to };
          const moved = shown.map(b => (b.id === bufUser.id ? there : b));
          return aimFocus(there, moved, grid, sel.ability, sel.at);
        })()
        : { kind: 'none' };
  const walk = user && !dg ? area(user, filled(shown.filter(b => b.id !== user.id)), grid).walks : [];
  const aimedAt = focus.kind === 'aim' && focus.aim ? focus.aim.target : null;
  const plates = platesOf(shown, grid, aimedAt ? [aimedAt] : [], { figuresBelow: true });
  const tokens: MapToken[] = shown.map(b => {
    const figure = b.figure ?? null;
    const figureColor = figure ? (b.figureColor ?? null) : null;
    const facing: FigureFacing = b.side === 'party' ? 1 : -1;
    return {
      id: b.id, place: b.place, ...(b.foot ? { foot: b.foot } : {}), side: b.side, kind: b.kind, name: b.name, label: labelOf(b.name), icon: b.icon, letter: (b.icon || figure) && b.pack ? packLetter(b.name) : null,
      figure, figureColor, facing,
      plate: plates.get(b.id) ?? null, ring: b.ring, bars: b.bars,
      current: b.id === input.currentId, down: b.down, word: b.word, statuses: b.statuses, mine: b.mine, extras: b.extras,
      hidden: b.unseen,
      summon: b.summon && { owner: bodies.find(x => x.id === b.summon!.owner)?.name ?? '', left: b.summon.left },
    };
  });
  // a token covers its footprint tiles, and its name the tiles its plate's strip is on
  const onStrip = (s: Strip, p: Place): boolean => p.y === s.row && p.x >= s.x0 && p.x <= s.x1;
  const isCovered = (p: Place): boolean => tokens.some(t => covers(t, p) || (!!t.plate && t.plate.side !== 'foot' && onStrip(stripOf(t.place, t.plate.side, t.plate.span, footOf(t), t.plate.align), p)));
  const zones: DrawnZone[] = (input.zones ?? []).filter(z => z.tiles.length).map(z => {
    // it grew where it lay when every tile it had is still its own and it has more: an aura that moved did not grow
    const was = input.before?.find(x => x.id === z.id), grew = was && z.tiles.length > was.tiles.length && was.tiles.every(p => has(z.tiles, p))
      ? z.tiles.filter(p => !has(was.tiles, p)) : [];
    return { ...z, loops: outline(z.tiles), at: middleOf(z.tiles, isCovered), grew: outline(grew) };
  });
  const tilesWhere = (pred: (i: number) => boolean): Place[] => {
    const out: Place[] = [];
    for (let i = 0; i < grid.w * grid.h; i++) if (pred(i)) out.push(place(i % grid.w, Math.floor(i / grid.w)));
    return out;
  };
  const fog: MapFog | null = sight && {
    dim: outline(tilesWhere(i => !sight.lit.has(i) && (!sight.known || sight.known.has(i)))),
    dark: sight.known ? outline(tilesWhere(i => !sight.known!.has(i))) : [], gm: sight.gm,
  };
  const aimed = shown.filter(b => b.aim && !b.down), ends = (p: Place) => aimed.filter(b => same(b.aim!.to, p));
  const lines: MapLine[] = aimed.map(b => {
    const a = b.aim!, meet = ends(a.to);
    return { from: b.id, at: centerOf(b), to: a.to, kind: a.kind, revealed: a.revealed, loops: a.area ? outline(a.area) : [], words: a.words, nth: meet.indexOf(b), of: meet.length };
  });
  const framePoints = focus.kind === 'dodge' ? [...(dodger ? covered(dodger) : []), ...covered({ place: focus.picked, ...(dodger?.foot ? { foot: dodger.foot } : {}) }), ...focus.hit, ...focus.ring] : filled(tokens);
  const frame = frameOf(grid, framePoints, [...terrain.map(t => t.place), ...zones.flatMap(z => z.tiles)]);
  const dodgeAnchor = focus.kind === 'dodge' && dodger
    ? (() => { const a = centerOf(dodger), b = centerOf({ place: focus.picked, ...(dodger.foot ? { foot: dodger.foot } : {}) }); return place(Math.round((a.x + b.x) / 2), Math.round((a.y + b.y) / 2)); })()
    : null;
  const anchorBody = dodger ?? user ?? shown.find(b => b.mine) ?? shown.find(b => b.id === input.currentId) ?? null;
  const anchor = dodgeAnchor ?? (anchorBody ? centerOf(anchorBody) : null);
  const walls = outline(terrain.filter(t => t.terrain === 'wall').map(t => t.place));
  const eyes = input.eyes ? { name: input.eyes.name, down: bodies.find(b => b.id === input.eyes!.id)?.down ?? false } : null;
  const sentFoot = input.sent ? shown.find(b => b.id === input.sent!.by)?.foot : undefined;
  const shades = focus.kind === 'none' && input.sent && input.sent.way.length
    ? [{ kind: 'way' as const, tone: 'move' as const, loops: outline(footUnion(input.sent.way, sentFoot)) }]
    : shadesOf(focus, focus.kind === 'dodge' ? dodger?.foot : (user ?? bufUser)?.foot);
  return { w: grid.w, h: grid.h, terrain, walls, tokens, actor: user ? user.id : null, buffer: bufUser ? buf : null, pending: input.pending ?? null, focus, shades, lines, zones, fog, frame, anchor, eyes, grid, walk, topMargin: topMarginOf(tokens) };
}

/**
 * Whether a local choice change from `prev` to `next` can use the map's focus-only fast draw (`map.js`):
 * true when token ids match in order and every zone matches in id and label place `at` (picking an ability
 * can widen a token's name plate and shift a nearby zone's label tile via `middleOf`).
 */
export function focusOnlyChange(prev: MapScene, next: MapScene): boolean {
  if (prev.tokens.length !== next.tokens.length) return false;
  for (let i = 0; i < next.tokens.length; i++) {
    if (prev.tokens[i]!.id !== next.tokens[i]!.id) return false;
  }
  if (prev.zones.length !== next.zones.length) return false;
  for (let i = 0; i < next.zones.length; i++) {
    const a = prev.zones[i]!, b = next.zones[i]!;
    if (a.id !== b.id || !same(a.at, b.at)) return false;
  }
  return true;
}

function focusOf(user: MapBody, shown: readonly MapBody[], grid: Grid, sel: Exclude<Selection, { readonly kind: 'dodge' }>, R: MapRules): MapFocus {
  if (sel.kind === 'aim') return aimFocus(user, shown, grid, sel.ability, sel.at);
  const others = filled(shown.filter(b => b.id !== user.id));
  const { walks, stride, dash } = area(user, others, grid);
  if (sel.kind === 'reach') return reachFocus(user, shown, grid, sel, walks, others);
  if (sel.kind === 'none') return { kind: 'move', stride, dash, path: null };
  const foot = footOf(user);
  const walked = walks.find(r => same(r.place, sel.to)), run = !walked && has(dash, sel.to);
  const way = walked ? walkPath(user.place, sel.to, grid, others, foot) : run ? straightPath(user.place, sel.to, grid, others, foot) : null;
  const steps = walked ? walked.steps : dist(user.place, sel.to);
  const path = way ? { to: sel.to, tiles: way, steps, dash: run, words: pathWords(steps, run, R) } : null;
  return { kind: 'move', stride, dash, path };
}

/**
 * An ability picked: its reach (every tile within its range of the user, rule 5; the user's own for a self ability), the
 * bodies it can hit (`aims`: in range and in its shape, rules 5 and 6), and where it lands when aimed at `at`.
 */
function aimFocus(user: MapBody, shown: readonly MapBody[], grid: Grid, a: Aiming, at: Place | null): MapFocus {
  const reach: Place[] = [];
  if (a.aim === 'self') reach.push(...covered(user));
  else for (let y = 0; y < grid.h; y++) for (let x = 0; x < grid.w; x++) { const p = place(x, y); if (inRange(a, user, p)) reach.push(p); }
  const targets = a.aim === 'place' ? [] : hittable(user, shown, grid, a);
  const selfCentered = a.aim === 'place' && a.range === 0;
  const where = a.aim === 'self' || selfCentered ? user.place : at;
  if (!where) return { kind: 'aim', ability: a, reach, targets, aim: null };
  const targetBody = a.aim === 'place' ? null : shown.find(b => covers(b, where) && targets.includes(b.id)) ?? null;
  const target = targetBody?.id ?? null;
  const aimAt = a.aim === 'self' ? user.place : a.aim === 'place' ? where : targetBody ? aimTile(user, targetBody, grid) : where;
  const cover = a.aim === 'self'
    ? { hit: covered(user), ring: [] }
    : a.aim === 'ally'
      ? { hit: targetBody ? covered(targetBody) : [where], ring: [] }
      : tilesOf(a.shape, nearest(user, aimAt), aimAt, grid);
  const inside = whoIsIn(a, user, shown, aimAt, grid);
  const ok = a.aim === 'self' || (a.aim === 'place' ? inRange(a, user, where) : target !== null);
  const send = a.aim === 'self' ? user.id : a.aim === 'place' ? (ok ? where : null) : target;
  return {
    kind: 'aim', ability: a, reach, targets,
    aim: { at: where, target, splash: cover.hit, ring: cover.ring, hit: inside.hit.map(b => b.id), ringed: inside.ring.map(b => b.id), ok, send },
  };
}

/**
 * The tiles of the free walk `walk` (in its order: fewest steps, then top to bottom, then left to right) from which `a`
 * reaches `target`: with the user standing there, the target in the ability's range and in its shape (fight-view.ts
 * `aims`, rules 5 and 6). The first is the end a walk and a use suggests.
 */
function endsFor(spots: readonly Spot[], by: CombatantId, a: Aiming, target: CombatantId, walk: readonly MoveReach[], grid: Grid): MoveReach[] {
  return walk.filter(w => aims(spots.map(s => (s.id === by ? { ...s, place: w.place } : s)), by, a, grid).some(x => x.target.id === target && x.inRange && x.inShape));
}
/** The words of a walk and a use: "Walk 3 tiles, then use Strike on Cave Rat A." */
const reachWords = (steps: number, ability: string, target: string): string =>
  `Walk ${steps} tile${steps === 1 ? '' : 's'}, then use ${ability} on ${target}.`;
/**
 * A walk and then a use (design 4.6's free walk, then the action): the stride, the tiles of it from which the ability
 * reaches the target, the way to the chosen end and what the use covers from there, as `aimFocus` works it out with the
 * user standing on that end. An end that is not one of them draws no way and no aim.
 */
function reachFocus(user: MapBody, shown: readonly MapBody[], grid: Grid, sel: Extract<Selection, { readonly kind: 'reach' }>, walks: readonly MoveReach[], others: readonly Place[]): MapFocus {
  const a = sel.ability, body = shown.find(b => b.id === sel.target);
  const ends = body ? endsFor(shown, user.id, a, sel.target, walks, grid) : [];
  const end = ends.find(e => same(e.place, sel.to)) ?? null, targets = hittable(user, shown, grid, a), stride = walks.map(r => r.place);
  const at = body ? body.place : sel.to;
  if (!end || !body) return { kind: 'reach', ability: a, target: sel.target, at, stride, ends: ends.map(e => e.place), to: sel.to, path: null, aim: null, targets, words: '' };
  const there = { ...user, place: end.place }, moved = shown.map(b => (b.id === user.id ? there : b));
  const f = aimFocus(there, moved, grid, a, aimTile(there, body, grid)), way = walkPath(user.place, end.place, grid, others, footOf(user)) ?? [end.place];
  const words = reachWords(end.steps, a.name, body.name);
  return {
    kind: 'reach', ability: a, target: sel.target, at, stride, ends: ends.map(e => e.place), to: end.place,
    path: { to: end.place, tiles: way, steps: end.steps, dash: false, words }, aim: f.kind === 'aim' ? f.aim : null, targets, words,
  };
}

/** The bodies `a` can hit from where the user stands: fight-view.ts `aims` in range and in its shape, in the order shown. */
function hittable(user: MapBody, shown: readonly MapBody[], grid: Grid, a: Aiming): CombatantId[] {
  const can = new Set(aims(shown, user.id, a, grid).filter(x => x.inRange && x.inShape).map(x => x.target.id));
  return shown.filter(b => can.has(b.id)).map(b => b.id);
}

// ── a tap ──

/**
 * What a tap on tile `p` does in `scene`: open a token's card, pick a tile to move to or a tile to aim at, back out of
 * what is picked, or nothing. A tap on a body an ability cannot reach is refused with the reason, and the aim stays.
 */
export type Tap =
  | { readonly kind: 'card'; readonly id: CombatantId }
  | { readonly kind: 'moveTo'; readonly to: Place }
  | { readonly kind: 'aimAt'; readonly at: Place }
  /** A body out of the ability's reach that the free walk brings into it: walk to `to` (`endsFor`'s first), then use it. */
  | { readonly kind: 'reachTo'; readonly target: CombatantId; readonly to: Place }
  /** Another tile of the walk from which the ability still reaches the body: the walk ends there instead. */
  | { readonly kind: 'endAt'; readonly to: Place }
  | { readonly kind: 'dodgeTo'; readonly to: Place }
  /** A body the ability cannot reach (`range`), or a tile of the walk from which it would not reach the body (`noReach`). */
  | { readonly kind: 'refuse'; readonly reason: 'range' | 'noReach' }
  | { readonly kind: 'cancel' }
  /** A tap on a zone and nothing else: the map says its name. */
  | { readonly kind: 'zone'; readonly id: ZoneId }
  | { readonly kind: 'nothing' };
export function tapOn(scene: MapScene, p: Place): Tap {
  const token = scene.tokens.find(t => covers(t, p)) ?? null, f = scene.focus;
  const actingId = scene.actor ?? scene.buffer?.by ?? null;
  const actorToken = actingId ? scene.tokens.find(t => t.id === actingId) ?? null : null;
  const actorSide = actorToken?.side;
  /** A tap on a body of the side `a` aims at that it cannot reach from here: the walk that brings it into reach, else refused. */
  const outOfReach = (a: Aiming): Tap | null => {
    if (!token || token.id === actingId || (a.aim === 'ally') !== (actorSide === token.side)) return null;
    const end = a.aim === 'foe' && scene.actor ? endsFor(scene.tokens, scene.actor, a, token.id, scene.walk, scene.grid)[0] : undefined;
    return end ? { kind: 'reachTo', target: token.id, to: end.place } : { kind: 'refuse', reason: 'range' };
  };
  const coveringAnchor = (anchors: readonly Place[], foot: Foot, from: Place): Place | null => {
    const hit = anchors.filter(a => covers({ place: a, foot }, p));
    if (!hit.length) return null;
    let best = hit[0]!, bestD = Infinity, bestMove = Infinity;
    for (const a of hit) {
      const c = centerOf({ place: a, foot });
      const d = (c.x - p.x) ** 2 + (c.y - p.y) ** 2;
      const m = (a.x - from.x) ** 2 + (a.y - from.y) ** 2;
      if (d < bestD || (d === bestD && m < bestMove)) { best = a; bestD = d; bestMove = m; }
    }
    return best;
  };
  switch (f.kind) {
    case 'none': case 'move': {
      if (f.kind === 'move' && !token) {
        if (has(f.stride, p)) return { kind: 'moveTo', to: p };
        if (actorToken && isLargeFoot(actorToken.foot)) {
          const picked = coveringAnchor(f.stride, actorToken.foot!, actorToken.place);
          if (picked) return { kind: 'moveTo', to: picked };
        }
        if (has(f.dash, p)) return { kind: 'moveTo', to: p };
        if (actorToken && isLargeFoot(actorToken.foot)) {
          const picked = coveringAnchor(f.dash, actorToken.foot!, actorToken.place);
          if (picked) return { kind: 'moveTo', to: picked };
        }
      }
      if (token) return { kind: 'card', id: token.id };
      if (f.kind === 'move' && f.path) return { kind: 'cancel' };
      const z = scene.zones.find(x => has(x.tiles, p));
      return z ? { kind: 'zone', id: z.id } : { kind: 'nothing' };
    }
    case 'aim':
      if (f.ability.aim === 'self') return token && token.id === actingId ? { kind: 'nothing' } : { kind: 'cancel' };
      if (f.ability.aim === 'place') return has(f.reach, p) ? { kind: 'aimAt', at: p } : { kind: 'cancel' };
      if (token && f.targets.includes(token.id)) return { kind: 'aimAt', at: p };
      return outOfReach(f.ability) ?? { kind: 'cancel' };
    case 'reach':
      if (token && token.id === f.target) return { kind: 'nothing' };
      if (has(f.ends, p)) return { kind: 'endAt', to: p };
      if (has(f.stride, p) || (token && token.id === scene.actor)) return { kind: 'refuse', reason: 'noReach' };
      if (token && f.targets.includes(token.id)) return { kind: 'aimAt', at: p };
      return outOfReach(f.ability) ?? { kind: 'cancel' };
    case 'dodge':
      if (has(f.tiles, p)) return { kind: 'dodgeTo', to: p };
      if (token) return { kind: 'card', id: token.id };
      return { kind: 'nothing' };
    default: return f satisfies never;
  }
}

// ── the choice: select, pick, aim, confirm (docs/state-machines.md, "What the map has chosen") ──

/**
 * What the viewer has chosen: nothing, a tile to move to, an ability of its kit with the tile it is aimed at, a walk to
 * tile `to` and then that ability on `target` (`reach`), or a dodge tile for prompt `n`.
 */
export type Chosen =
  | { readonly kind: 'none' }
  | { readonly kind: 'move'; readonly to: Place }
  | { readonly kind: 'aim'; readonly ability: Ability; readonly at: Place | null }
  | { readonly kind: 'reach'; readonly ability: Ability; readonly target: CombatantId; readonly to: Place }
  | { readonly kind: 'dodge'; readonly n: number; readonly to: Place };
export const CHOSEN_KINDS = ['none', 'move', 'aim', 'reach', 'dodge'] as const satisfies readonly Chosen['kind'][];
/**
 * The use a walk and a use holds back until the walk is taken: its user, ability, target and the walk's end. `sent` while
 * the walk is on its way; `answered` once its answer came with the turn still the user's (the next draw checks the walk
 * was taken and aims the ability at the target); `aimed` once it is aimed (the draw of that aim sends it, or drops it
 * when it no longer reaches).
 */
export type UseAfterWalk = { readonly at: 'sent' | 'answered' | 'aimed'; readonly by: CombatantId; readonly ability: Ability; readonly target: CombatantId; readonly to: Place };
/**
 * The map's choice. `now` is drawn (it is the scene's `Selection`). `taps` is what the last taps changed, oldest first,
 * at most two, so a double tap puts back what its two taps chose. `actor` is whose turn this viewer plays as last
 * drawn: a new one starts with nothing chosen. `drawer`: the hotbar's More is open. `sent`: a move this phone sent
 * that the GM's phone has not answered; its way stays drawn until the answer, and the token then goes along it.
 * `dodgeSent`: prompt id of a dodge this phone just sent while `waiting` is true, so a redraw before the GM answers
 * does not reopen it (and a refusal that clears `waiting` reopens it for another pick). `held`: the use a walk and a use
 * holds back until its walk is taken (`UseAfterWalk`), null when none.
 */
export type Choice = {
  readonly now: Chosen; readonly taps: readonly Chosen[]; readonly actor: CombatantId | null; readonly drawer: boolean;
  readonly sent: { readonly by: CombatantId; readonly way: readonly Place[] } | null;
  readonly dodgeSent: number | null;
  readonly held: UseAfterWalk | null;
};
export const NO_CHOICE: Choice = { now: { kind: 'none' }, taps: [], actor: null, drawer: false, sent: null, dodgeSent: null, held: null };

export const CHOICE_EVENTS = ['seen', 'drawn', 'tap', 'double', 'pick', 'cancel', 'go', 'pass', 'more'] as const;
export type ChoiceEventKind = (typeof CHOICE_EVENTS)[number];
/**
 * `seen`: a draw begins, with whose turn this viewer plays, the actor's kit, whether this phone's last command is
 * still on its way (`MapSource.waiting`), and the open dodge prompt (`dodge`), if any. `drawn`: the scene drawn from
 * `now`. `tap`: a tile tapped (a token's is its tile). `double`: a double tap. `pick`: an ability of the kit tapped on
 * the hotbar. `cancel`: Cancel, or Paint turned on or off. `go`: Move, Dash, Use or Dodge. `pass`: End turn. `more`:
 * the hotbar's More.
 */
export type ChoiceEvent =
  | { readonly kind: 'seen'; readonly actor: CombatantId | null; readonly kit: readonly Ability[] | null; readonly waiting: boolean; readonly buffer?: boolean; readonly dodge?: { readonly n: number; readonly auto: Place } | null }
  | { readonly kind: 'drawn'; readonly scene: MapScene }
  | { readonly kind: 'tap'; readonly scene: MapScene; readonly at: Place }
  | { readonly kind: 'double' }
  | { readonly kind: 'pick'; readonly scene: MapScene; readonly ability: Ability }
  | { readonly kind: 'cancel' }
  | { readonly kind: 'go'; readonly scene: MapScene }
  | { readonly kind: 'pass'; readonly scene: MapScene }
  | { readonly kind: 'more' };
/**
 * What the view carries out. `card`, `zone`: open a body's card or a zone's detail. `refuse`: the body or tile tapped
 * does not reach, and the words that say so. `offTurn`: a turn's control tapped off the turn. `move`, `use`, `pass`,
 * `dodge`: the commands sent. `along`: the answer to a sent move came, and the token goes along the way it asked for.
 * `dropped`: a use held for a walk was not sent, and the words that say why.
 */
export type ChoiceFx =
  | { readonly kind: 'card'; readonly id: CombatantId }
  | { readonly kind: 'zone'; readonly id: ZoneId }
  | { readonly kind: 'refuse'; readonly words: string }
  | { readonly kind: 'dropped'; readonly words: string }
  | { readonly kind: 'offTurn' }
  | { readonly kind: 'move'; readonly to: Place; readonly dash: boolean }
  | { readonly kind: 'use'; readonly ability: Ability; readonly aim: CombatantId | Place; readonly at: Place }
  | { readonly kind: 'queue'; readonly ability: Ability; readonly aim: CombatantId | Place; readonly at: Place }
  | { readonly kind: 'dodge'; readonly to: Place }
  | { readonly kind: 'pass' }
  | { readonly kind: 'along'; readonly id: CombatantId; readonly tiles: readonly Place[] };
export type Chose = { readonly choice: Choice; readonly fx: readonly ChoiceFx[] };

type ChoiceStep<E extends ChoiceEventKind> = (c: Choice, e: Extract<ChoiceEvent, { kind: E }>) => Chose;
type ChoiceRow = { readonly [E in ChoiceEventKind]: ChoiceStep<E> | null };
const NONE: Chosen = { kind: 'none' };
const kept = (choice: Choice, ...fx: ChoiceFx[]): Chose => ({ choice, fx });
/** Nothing chosen, and no tap left for a double tap to put back. */
const cleared = (c: Choice): Choice => ({ ...c, now: NONE, taps: [] });

/** Why a use held for a walk was not sent, in words: the walk refused, the turn moved on (or a dodge came first), the target out of reach. */
export const HELD_WORDS = {
  walk: (ability: string): string => `Your walk was refused, so you did not use ${ability}.`,
  turn: (ability: string): string => `The turn moved on before ${ability}, so you did not use it.`,
  reach: (ability: string, target: string): string => `${ability} cannot reach ${target} from where you stand, so you did not use it.`,
} as const;
/** What a refused tap says: a body out of the ability's reach, or a tile of the walk from which it would not reach its target. */
export const REACH_WORDS = {
  range: 'Out of reach.',
  noReach: (ability: string, target: string): string => `${ability} cannot reach ${target} from that tile.`,
} as const;
/** The choice with its held use dropped, and the words that say why. */
const dropped = (c: Choice, words: string, ...fx: ChoiceFx[]): Chose => kept({ ...c, held: null }, ...fx, { kind: 'dropped', words });

const seen: ChoiceStep<'seen'> = (c, e) => {
  const dodgeSent = !e.waiting || !e.dodge || e.dodge.n !== c.dodgeSent ? null : c.dodgeSent;
  // a held use waits while its walk is on its way; a dodge prompt, or an answer that left the turn to another, drops it
  const held = c.held, lost = held && !e.waiting && (e.dodge || e.actor !== held.by) ? held : null;
  const base = lost ? { ...c, held: null } : held && !e.waiting && held.at === 'sent' ? { ...c, held: { ...held, at: 'answered' as const } } : c;
  const out = (r: Chose): Chose => (lost ? { choice: r.choice, fx: [...r.fx, { kind: 'dropped', words: HELD_WORDS.turn(lost.ability.name) }] } : r);
  if (e.dodge) {
    if (e.waiting && dodgeSent === e.dodge.n) return out(kept({ ...cleared(base), actor: e.actor, drawer: false, sent: null, dodgeSent }));
    if (base.now.kind === 'dodge' && base.now.n === e.dodge.n) return out(kept({ ...base, actor: e.actor, drawer: false, sent: null, dodgeSent }));
    return out(kept({ now: { kind: 'dodge', n: e.dodge.n, to: e.dodge.auto }, taps: [], actor: e.actor, drawer: false, sent: null, dodgeSent, held: base.held }));
  }
  const keepBufferedAim = !e.waiting && !!base.sent && e.actor === base.sent.by && base.now.kind === 'aim';
  const lostBuffer = !e.actor && !e.buffer && base.now.kind !== 'none';
  let next = base.now.kind === 'dodge' || lostBuffer || (e.actor !== base.actor && !keepBufferedAim)
    ? { ...cleared(base), actor: e.actor, drawer: false, dodgeSent }
    : { ...base, actor: e.actor, dodgeSent };
  // an aimed ability is the kit's as it is now; one that left the kit is put down
  if (next.now.kind === 'aim' || next.now.kind === 'reach') {
    const id = next.now.ability.id, a = (e.kit ?? []).find(x => x.id === id);
    next = a ? { ...next, now: { ...next.now, ability: a } } : { ...next, now: NONE };
  }
  if (next.held && !e.waiting) {
    const id = next.held.ability.id, a = (e.kit ?? []).find(x => x.id === id);
    if (!a) return out(dropped(next, HELD_WORDS.turn(next.held.ability.name)));
    next = { ...next, held: { ...next.held, ability: a } };
  }
  if (e.waiting || !next.sent) return out(kept(next));
  return out(kept({ ...next, sent: null }, { kind: 'along', id: next.sent.by, tiles: next.sent.way }));
};
/**
 * A held use as the map draws after its walk's answer: `answered`, the walk was taken (the user stands on its end, still
 * on its turn) and the target is up, so the ability is aimed at it and the next draw shows that aim; `aimed`, the scene
 * drawn from that aim offers the use at the target, which is sent and puts the choice down, as Use does, else it is
 * dropped with why. Null when no held use waits for this draw.
 */
function heldDrawn(c: Choice, scene: MapScene): Chose | null {
  const h = c.held;
  if (!h || h.at === 'sent') return null;
  const target = scene.tokens.find(t => t.id === h.target), name = target ? target.name : 'the target';
  if (h.at === 'answered') {
    const me = scene.tokens.find(t => t.id === h.by);
    if (scene.actor !== h.by || !me) return dropped(c, HELD_WORDS.turn(h.ability.name));
    if (!same(me.place, h.to)) return dropped(c, HELD_WORDS.walk(h.ability.name));
    if (!target || target.down) return dropped(c, HELD_WORDS.reach(h.ability.name, name));
    return kept({ ...c, now: { kind: 'aim', ability: h.ability, at: aimTile(me, target, scene.grid) }, taps: [], held: { ...h, at: 'aimed' } });
  }
  const f = scene.focus, now = c.now;
  if (f.kind === 'aim' && f.aim && f.aim.ok && f.aim.send !== null && f.aim.target === h.target && now.kind === 'aim' && now.ability.id === h.ability.id && f.ability === now.ability) {
    return kept({ ...cleared(c), sent: null, held: null }, { kind: 'use', ability: now.ability, aim: f.aim.send, at: f.aim.at });
  }
  return dropped({ ...cleared(c) }, HELD_WORDS.reach(h.ability.name, name));
}
/** A tile to move to that the scene no longer offers (a body stepped on it, the stride shrank) is put down. */
const drawn: ChoiceStep<'drawn'> = (c, e) => heldDrawn(c, e.scene) ?? (e.scene.focus.kind === 'move' && e.scene.focus.path ? kept(c) : kept({ ...c, now: NONE }));
/** Nothing chosen, or an ability aimed: only a held use moves at a draw. */
const drawnHeld: ChoiceStep<'drawn'> = (c, e) => heldDrawn(c, e.scene) ?? kept(c);
/** A walk and a use whose end the scene no longer offers (a body stepped on it, the target moved) goes back to the ability picked. */
const drawnReach: ChoiceStep<'drawn'> = (c, e) => heldDrawn(c, e.scene)
  ?? (e.scene.focus.kind === 'reach' && e.scene.focus.path || c.now.kind !== 'reach' ? kept(c) : kept({ ...c, now: { kind: 'aim', ability: c.now.ability, at: null } }));
/** A dodge prompt that closed before draw is put down. */
const drawnDodge: ChoiceStep<'drawn'> = (c, e) => (e.scene.focus.kind === 'dodge' ? kept(c) : kept({ ...c, now: NONE }));
const tapped: ChoiceStep<'tap'> = (c, e) => {
  const t = tapOn(e.scene, e.at), taps = [...c.taps, c.now].slice(-2), was = { ...c, taps };
  const picked = c.now.kind === 'aim' || c.now.kind === 'reach' ? c.now.ability : null;
  switch (t.kind) {
    case 'card': return kept(c.now.kind === 'dodge' ? c : was, { kind: 'card', id: t.id });
    case 'moveTo': return kept({ ...was, now: { kind: 'move', to: t.to } });
    case 'aimAt': return kept(picked ? { ...was, now: { kind: 'aim', ability: picked, at: t.at } } : was);
    case 'reachTo': return kept(picked ? { ...was, now: { kind: 'reach', ability: picked, target: t.target, to: t.to } } : was);
    case 'endAt': return kept(c.now.kind === 'reach' ? { ...was, now: { ...c.now, to: t.to } } : was);
    case 'dodgeTo': return kept(c.now.kind === 'dodge' ? { ...c, now: { ...c.now, to: t.to } } : c);
    case 'refuse': {
      const f = e.scene.focus, target = f.kind === 'reach' ? e.scene.tokens.find(x => x.id === f.target) : null;
      return kept(was, { kind: 'refuse', words: t.reason === 'noReach' && picked && target ? REACH_WORDS.noReach(picked.name, target.name) : REACH_WORDS.range });
    }
    case 'cancel': return kept({ ...was, now: NONE });
    case 'zone': return kept(was, { kind: 'zone', id: t.id });
    case 'nothing': return kept(c.now.kind === 'dodge' ? c : was);
    default: return t satisfies never;
  }
};
const doubled: ChoiceStep<'double'> = c => kept(c.taps.length ? { ...c, now: c.taps[0]!, taps: [] } : c);
/** An ability from the hotbar: its reach and targets show (a self ability is aimed at once); the same again puts it down. */
const picked: ChoiceStep<'pick'> = (c, e) => {
  if (!e.scene.actor && !(e.scene.buffer && !c.held)) return kept(c, { kind: 'offTurn' });
  if ((c.now.kind === 'aim' || c.now.kind === 'reach') && c.now.ability.id === e.ability.id) return kept(cleared(c));
  return kept({ ...c, now: { kind: 'aim', ability: e.ability, at: null }, taps: [], drawer: false });
};
/**
 * Move, Dash, Use, Dodge or a walk and a use sends what the scene offers for what is chosen now, and puts the choice
 * down in the same step, so a second press before the next draw (a stale scene still offers it) sends nothing, and a
 * scene drawn before the last tap or pick sends nothing either. A walk and a use sends the walk and holds the use
 * (`UseAfterWalk`) until the walk is taken.
 */
const went: ChoiceStep<'go'> = (c, e) => {
  const f = e.scene.focus, by = e.scene.actor, now = c.now;
  if (f.kind === 'dodge' && now.kind === 'dodge' && f.n === now.n && same(f.picked, now.to)) {
    return kept({ ...cleared(c), sent: null, dodgeSent: f.n }, { kind: 'dodge', to: f.picked });
  }
  if (!by) {
    const autoSelf = f.kind === 'aim' && (f.ability.aim === 'self' || (f.ability.aim === 'place' && f.ability.range === 0));
    if (e.scene.buffer && !c.held && f.kind === 'aim' && f.aim && f.aim.ok && f.aim.send !== null && now.kind === 'aim' && f.ability === now.ability && (now.at ? same(f.aim.at, now.at) : autoSelf)) {
      return kept(cleared(c), { kind: 'queue', ability: now.ability, aim: f.aim.send, at: f.aim.at });
    }
    return kept(c);
  }
  if (f.kind === 'move' && f.path && now.kind === 'move' && same(f.path.to, now.to)) {
    return kept({ ...cleared(c), sent: { by, way: f.path.tiles } }, { kind: 'move', to: f.path.to, dash: f.path.dash });
  }
  if (f.kind === 'reach' && f.path && f.aim && f.aim.ok && now.kind === 'reach' && f.ability === now.ability && f.target === now.target && same(f.to, now.to)) {
    return kept({ ...cleared(c), sent: { by, way: f.path.tiles }, held: { at: 'sent', by, ability: now.ability, target: now.target, to: f.to } }, { kind: 'move', to: f.to, dash: false });
  }
  // the scene must be the one drawn from this choice: the same ability aimed at the same tile (a self or self-centered place ability at its user)
  const autoSelf = f.kind === 'aim' && (f.ability.aim === 'self' || (f.ability.aim === 'place' && f.ability.range === 0));
  if (f.kind === 'aim' && f.aim && f.aim.ok && f.aim.send !== null && now.kind === 'aim' && f.ability === now.ability && (now.at ? same(f.aim.at, now.at) : autoSelf)) {
    return kept({ ...cleared(c), sent: null }, { kind: 'use', ability: now.ability, aim: f.aim.send, at: f.aim.at });
  }
  return kept(c);
};
const passed: ChoiceStep<'pass'> = (c, e) => (e.scene.actor ? kept({ ...cleared(c), held: null }, { kind: 'pass' }) : kept(c, { kind: 'offTurn' }));
/** Cancel, or Paint turned on or off: the choice goes down, and so does a use held for a walk. */
const cancelled: ChoiceStep<'cancel'> = c => kept({ ...cleared(c), held: null });
const more: ChoiceStep<'more'> = c => kept({ ...c, drawer: !c.drawer });

/** Each kind of choice's answer to each event; null where the event changes nothing. The typecheck asks for every cell. */
const CHOICE_TABLE: { readonly [K in Chosen['kind']]: ChoiceRow } = {
  none: { seen, drawn: drawnHeld, tap: tapped, double: doubled, pick: picked, cancel: cancelled, go: null, pass: passed, more },
  move: { seen, drawn, tap: tapped, double: doubled, pick: picked, cancel: cancelled, go: went, pass: passed, more },
  aim: { seen, drawn: drawnHeld, tap: tapped, double: doubled, pick: picked, cancel: cancelled, go: went, pass: passed, more },
  reach: { seen, drawn: drawnReach, tap: tapped, double: doubled, pick: picked, cancel: cancelled, go: went, pass: passed, more },
  dodge: { seen, drawn: drawnDodge, tap: tapped, double: null, pick: null, cancel: null, go: went, pass: null, more: null },
};
/** The choice after `e`, and what the view carries out. The same choice and nothing to do where `e` does not apply. */
export function choose(c: Choice, e: ChoiceEvent): Chose {
  // The table's type pairs each event with its step, so the cell for `e.kind` takes `e`.
  const step = CHOICE_TABLE[c.now.kind][e.kind] as ChoiceStep<ChoiceEventKind> | null;
  return step ? step(c, e as never) : kept(c);
}

// ── the hotbar ──

/**
 * Whose pinned abilities a hotbar keeps (the prefs' `pins`, by this key): a hunter's by its hunter id on this phone or its
 * sheet key on a player's, any other row's by its kind and its monster's or shadow's own name (`Origin.name`), so the
 * rows of one pack share their pins and a row's letter or a rename of another row never moves them.
 */
export function pinKeyOf(b: Pick<Body, 'kind' | 'holder' | 'origin' | 'name'>): string {
  if (b.holder?.kind === 'local') return `hunter:${b.holder.hunterId}`;
  if (b.holder?.kind === 'remote') return `remote:${b.holder.remote}`;
  return `${b.kind}:${b.origin.kind === 'monster' ? b.origin.name : b.name}`;
}
/** A player's own hunter's pins on its phone: the key `pinKeyOf` gives the same hunter's row on this phone. */
export const myPinKey = (hid: string): string => `hunter:${hid}`;
/**
 * One ability in the hotbar: its cost after the user's cost cut, the rounds until it is ready (0: ready), whether it is
 * an item's and pinned, its uses left when it is limited (null when not; kits table 2.3), and for a reaction (kits design
 * 8.4) where it stands: `arm` (not armed), `armed`, or `spent` (it fired since its user's turn began); null for an
 * ability used on a turn. A reaction's tap arms or disarms it; it is never picked to aim.
 */
export type HotbarSlot = {
  readonly id: Ability['id']; readonly name: string; readonly fatigue: number; readonly mana: number;
  /** Total HP spent by HP prices on this ability for the actor's max HP, 0 when none. */
  readonly hpCost: number;
  /** Its picture (icon-defaults.ts `abilityIcon`): its kind's, or a bag item's use the item's. */
  readonly icon: IconKey;
  readonly wait: number; readonly item: boolean; readonly pinned: boolean;
  readonly left: number | null; readonly react: 'arm' | 'armed' | 'spent' | null;
  /** What it does to the omen standing ("cancels it", "weakens it", fight-view.ts `answersBy`); null when it answers none. */
  readonly answers: string | null;
  /** Plain refusal reason when the actor cannot currently afford this ability; null when affordable. */
  readonly cantAfford: string | null;
};
/**
 * What the hotbar knows of a body's kits: its armed reaction (`Body.armed`, or what a player's phone armed) and its uses
 * left (`usesLeft`, the doc's `left`); and the user's bag, for an item's picture (absent: an item's use shows its kind's).
 */
export type HotbarKit = {
  readonly armed?: { readonly ability: string; readonly spent: boolean } | null; readonly left?: Readonly<Record<string, number>>;
  readonly itemOf?: (id: ItemId) => IconItem | null;
  /** What each ability does to the omen standing, by ability id (`answersBy`); absent: none answers. */
  readonly answers?: Readonly<Record<string, string>>;
  /** Actor's max HP for HP-priced abilities, when known. */
  readonly hpMax?: number;
  /** Plain refusal reason for each unaffordable ability, by ability id. */
  readonly cantAfford?: Readonly<Record<string, string>>;
};
/** The most abilities pinned beside the attack. */
export const PINS = 4;
/**
 * The hotbar of a body with `abilities`: the default attack, then up to `PINS` pinned abilities (the first that are not
 * an item's when `pins` is null), and the rest in the drawer with the items' last. `readyAt` is when each is ready
 * again (a row's `readyAt`, or the room doc's `ready`), `costCut` the user's sheet's. `full`: `PINS` are pinned, so
 * the drawer offers no more Pin.
 */
export function hotbar(abilities: readonly Ability[], readyAt: Readonly<Record<string, Tick>>, now: Tick, costCut: number, pins: readonly string[] | null, R: MapRules, kit: HotbarKit = {}): { bar: HotbarSlot[]; more: HotbarSlot[]; full: boolean } {
  const own = abilities.filter(a => itemOfAbility(a) === null && a.id !== ATTACK_ID);
  const chosen = (pins === null ? own.slice(0, PINS).map(a => a.id as string) : pins.filter(id => own.some(a => a.id === id)).slice(0, PINS));
  const react = (a: Ability): HotbarSlot['react'] => !a.react ? null : kit.armed && kit.armed.ability === a.id ? (kit.armed.spent ? 'spent' : 'armed') : 'arm';
  const slot = (a: Ability): HotbarSlot => ({
    id: a.id, name: a.name, icon: abilityIcon(a, kit.itemOf ?? (() => null)), ...costOf(a, costCut),
    hpCost: kit.hpMax ? hpPriceTotal(a, kit.hpMax) : 0,
    wait: readyIn(readyAt, a.id, now, R), item: itemOfAbility(a) !== null, pinned: chosen.includes(a.id),
    left: kit.left && Object.hasOwn(kit.left, a.id) ? kit.left[a.id]! : null, react: react(a), answers: kit.answers?.[a.id] ?? null,
    cantAfford: kit.cantAfford?.[a.id] ?? null,
  });
  const attack = abilities.filter(a => a.id === ATTACK_ID);
  return {
    bar: [...attack, ...chosen.map(id => own.find(a => a.id === id)!)].map(slot),
    more: [...own.filter(a => !chosen.includes(a.id)), ...abilities.filter(a => itemOfAbility(a) !== null)].map(slot),
    full: chosen.length >= PINS,
  };
}
