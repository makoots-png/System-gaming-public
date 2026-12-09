// The battle map's scene: the tokens, where a move can go and the way it goes, an ability's reach, targets, splash and
// ring, what a tap does, and the hotbar. Expected tiles come from the design's rules, drawn as rows of characters: the
// 5-10-5 distance and the stride of 4.6 (a walk of ceil(move / 2) around bodies), the dash of 4.6 (the whole move in the
// centre line a line ability uses, a half rounding up, with nothing on it), rule 5 (range) and rule 6 (the shape).
import { fightId } from '../src/core/ids.ts';
import { describe, expect, test } from 'bun:test';
import { RULES } from '../src/core/rules.ts';
import { baseStats } from '../src/core/stats.ts';
import { kitGear } from '../src/core/hunter/derive.ts';
import { TERRAIN, dist, openGrid, percent, place, tiles } from '../src/core/combat/space.ts';
import type { Grid, Place, Side, Terrain } from '../src/core/combat/space.ts';
import { tick } from '../src/core/combat/timeline.ts';
import { abilityId, combatantId, hunterId } from '../src/core/combat/ability-types.ts';
import type { Ability, AbilityKind, CombatantId } from '../src/core/combat/ability-types.ts';
import { abilityOf } from '../src/core/registry/ability-kinds.ts';
import { ATTACK_ID, itemAbilityId } from '../src/core/registry/abilities.ts';
import { modified, statusKey } from '../src/core/combat/effect-ops.ts';
import type { Body, CombatantKind, Origin, Status } from '../src/core/combat/effect-ops.ts';
import { reduce } from '../src/core/combat/fight.ts';
import type { Fight, NewRow } from '../src/core/combat/fight.ts';
import type { FightDocRow } from '../src/core/combat/fight-doc.ts';
import { aims } from '../src/core/combat/fight-view.ts';
import { mythicScriptOf } from '../src/core/registry/mythics.ts';
import type { MythicScriptId, OmenKey } from '../src/core/combat/mythic-types.ts';
import { EVERYTHING, HELD_WORDS, NO_CHOICE, PINS, REACH_WORDS, canDropAt, choose, docBodies, docDodge, docGround, dropPlace, eyesChoices, fightBodies, fightDodge, fightGround, focusOnlyChange, frameOf, hotbar, labelOf, mapScene, outline, packLetter, platesOf, shortOf, tapOn, tapTile, topMarginOf, reachLeft, viewAsOf } from '../src/core/combat/map-view.ts';
import { zoneId } from '../src/core/combat/zones.ts';
import { tokenTipData } from '../src/views/tooltip.ts';
import { fightDoc, fightWire } from '../src/core/combat/fight-doc.ts';
import type { FightDoc } from '../src/core/combat/fight-doc.ts';
import { DOCS } from '../src/core/protocol.ts';
import type { DeviceId } from '../src/core/ids.ts';
import type { IconKey } from '../src/core/registry/icons.ts';
import { iid } from './fixtures/ids.ts';
import type { Choice, ChoiceEvent, ChoiceFx, HotbarKit, MapBody, MapDodge, MapScene, Selection, ViewAs } from '../src/core/combat/map-view.ts';
import { rng } from './models/fight-play.ts';
import { lifeAt } from './fixtures/life.ts';

const id = combatantId;
const ability = (kind: AbilityKind, name: string = kind, o: Partial<Ability> = {}): Ability => ({ ...abilityOf(kind, { id: abilityId(name), name }, RULES), ...o });
/** A strike as the kind makes it: range 1, a touch of reach 1. */
const STRIKE = ability('strike');
/** A blast of radius 1 and an outer ring of 2, thrown up to 6 tiles. */
const BLAST = ability('blast', 'blast', { range: tiles(6), shape: { kind: 'radius', radius: tiles(1), ring: { outer: tiles(2), share: percent(50) } } });

type Drawn = { grid: Grid; bodies: MapBody[] };
/**
 * A map drawn as rows: a terrain's character is that terrain; `@` is the hunter whose turn it is, an upper-case letter a
 * hunter of the party, a lower-case one a foe; anything else is floor. Each body is named by its letter.
 */
function draw(rows: readonly string[], o: { stride?: number; dash?: number } = {}): Drawn {
  const chars = (Object.keys(TERRAIN) as Terrain[]).map(t => [TERRAIN[t].char, t] as const);
  const cells = rows.flatMap(r => [...r]), w = rows[0]!.length;
  const grid: Grid = { w, h: rows.length, tiles: cells.map(c => chars.find(([ch]) => ch === c)?.[1] ?? 'floor') };
  const bodies = cells.flatMap((c, i): MapBody[] => {
    if (!/[@A-Za-z]/.test(c)) return [];
    const party = c === '@' || c === c.toUpperCase(), me = c === '@';
    return [body(c, party ? 'party' : 'foe', i % w, Math.floor(i / w), me ? { stride: o.stride ?? 3, dash: o.dash ?? 6, mine: true } : {})];
  });
  return { grid, bodies };
}
function body(name: string, side: Side, x: number, y: number, o: { stride?: number; dash?: number; mine?: boolean; down?: boolean; kind?: CombatantKind; pack?: boolean } = {}): MapBody {
  const kind = o.kind ?? (side === 'party' ? 'hunter' : 'monster');
  return {
    id: id(name), side, kind, place: place(x, y), down: o.down ?? false, name,
    ring: { share: 1, band: null }, statuses: false, mine: o.mine ?? false, stride: tiles(o.stride ?? 0), dash: tiles(o.dash ?? 0), bars: null,
    extras: { shield: null, shieldHp: null, stagger: null, channel: null, taunted: false, reacted: false }, aim: null, summon: null, unseen: false, word: null, icon: null,
    pack: o.pack ?? kind === 'monster',
  };
}
const scene = (d: Drawn, sel: Selection = { kind: 'none' }, actor: string | null = '@'): MapScene =>
  mapScene({ bodies: d.bodies, grid: d.grid, currentId: actor === null ? null : id(actor), actor: actor === null ? null : id(actor) }, sel, RULES);
const same = (a: Place, b: Place): boolean => a.x === b.x && a.y === b.y;
const on = (list: readonly Place[], p: Place): boolean => list.some(q => same(q, p));
/**
 * The scene's selection drawn back as rows: `S` a stride tile, `d` a dash tile, `*` the chosen way, `r` a tile in reach,
 * `x` the splash, `o` its ring; a body as its letter; walls as drawn; `.` the rest. The splash and the way win over the area.
 */
function picture(s: MapScene, d: Drawn): string[] {
  const f = s.focus;
  return Array.from({ length: s.h }, (_, y) => Array.from({ length: s.w }, (_, x) => {
    const p = place(x, y), who = s.tokens.find(t => same(t.place, p));
    if (who) return who.id;
    if (d.grid.tiles?.[y * s.w + x] === 'wall') return TERRAIN.wall.char;
    if (f.kind === 'move') return f.path && on(f.path.tiles, p) ? '*' : on(f.stride, p) ? 'S' : on(f.dash, p) ? 'd' : '.';
    if (f.kind === 'aim') return f.aim && on(f.aim.splash, p) ? 'x' : f.aim && on(f.aim.ring, p) ? 'o' : on(f.reach, p) ? 'r' : '.';
    return '.';
  }).join(''));
}

describe('moving on the map', () => {
  test('on its turn a body sees its stride, and lighter the tiles past it a dash reaches in a clear straight line', () => {
    // stride 1 and a dash of 2: the walk reaches the eight tiles around but the foe's; a dash runs 2 tiles by 5-10-5, and
    // its line to the right (and up-right, whose first tile rounds onto the foe) passes through the foe
    const d = draw([
      '.......',
      '.......',
      '...@g..',
      '.......',
      '.......',
    ], { stride: 1, dash: 2 });
    expect(picture(scene(d), d)).toEqual([
      '..ddd..',
      '.dSSS..',
      '.dS@g..',
      '.dSSSd.',
      '..ddd..',
    ]);
  });

  test('a move on its way to the GM\'s phone keeps its way drawn while nobody acts on this phone, and nothing else', () => {
    const d = draw(['@....'], { stride: 3, dash: 4 }), way = [place(1, 0), place(2, 0)];
    const s = mapScene({ bodies: d.bodies, grid: d.grid, currentId: id('@'), actor: null, sent: { by: id('@'), way } }, { kind: 'none' }, RULES);
    expect(s.shades).toEqual([{ kind: 'way', tone: 'move', loops: outline(way) }]);
    expect(mapScene({ bodies: d.bodies, grid: d.grid, currentId: id('@'), actor: null, sent: null }, { kind: 'none' }, RULES).shades).toEqual([]);
  });

  test('a walk goes round a wall, and a dash never crosses one', () => {
    const d = draw([
      '.....',
      '.###.',
      '..@..',
    ], { stride: 3, dash: 4 });
    // the tiles above the wall are 4 steps or more round it, past the stride of 3, and every line to them meets the wall
    expect(picture(scene(d), d)).toEqual([
      'S...S',
      'S###S',
      'SS@SS',
    ]);
  });

  test('a rooted hunter has no area', () => {
    const d = draw(['.....', '..@..', '.....'], { stride: 0, dash: 0 });
    expect(scene(d).focus).toEqual({ kind: 'move', stride: [], dash: [], path: null });
  });

  test('a tile in the stride draws the walk to it and its cost in words; a tile only a dash reaches draws the dash', () => {
    const d = draw(['.......', '...@...', '.......'], { stride: 3, dash: 6 });
    const walk = scene(d, { kind: 'move', to: place(5, 1) }).focus;
    // two tiles of the turn's free walk: it costs no time, so the words say the hunter can still act
    expect(walk.kind === 'move' && walk.path).toEqual({ to: place(5, 1), tiles: [place(4, 1), place(5, 1)], steps: 2, dash: false, words: 'Move 2 tiles. You can still act.' });
    const dash = scene(d, { kind: 'move', to: place(0, 1) }).focus;
    expect(dash.kind === 'move' && dash.path && [dash.path.dash, dash.path.steps, dash.path.tiles.length]).toEqual([false, 3, 3]);
    const far = draw(['........', '@.......', '........'], { stride: 3, dash: 6 });
    const run = scene(far, { kind: 'move', to: place(6, 1) }).focus;
    expect(run.kind === 'move' && run.path).toMatchObject({ dash: true, steps: 6, words: `Dash 6 tiles. Ends your turn. ${RULES.fight.dashFatigue} fatigue.` });
  });

  test('a tile outside the area cannot be chosen: it draws no way, and a tap on it does not pick it', () => {
    const d = draw(['..........', '@.........'], { stride: 1, dash: 2 });
    const s = scene(d, { kind: 'move', to: place(9, 1) });
    expect(s.focus.kind === 'move' && s.focus.path).toBeNull();
    expect(tapOn(scene(d), place(9, 1)).kind).not.toBe('moveTo');
    expect(tapOn(scene(d), place(1, 1))).toEqual({ kind: 'moveTo', to: place(1, 1) });
  });

  test('a phone that is not playing the turn sees no area, and a tap on a token opens its card', () => {
    const d = draw(['@..g']);
    const s = scene(d, { kind: 'none' }, null);
    expect([s.actor, s.focus.kind]).toEqual([null, 'none']);
    expect(tapOn(s, place(3, 0))).toEqual({ kind: 'card', id: id('g') });
    expect(tapOn(s, place(1, 0))).toEqual({ kind: 'nothing' });
  });

  test('a path\'s words say that a walk keeps the turn and a dash ends it, one tile in the singular, with the rules\' fatigue', () => {
    const one = draw(['@....'], { stride: 3, dash: 4 }), walk = scene(one, { kind: 'move', to: place(1, 0) }).focus;
    expect(walk.kind === 'move' && walk.path?.words).toBe('Move 1 tile. You can still act.');
    // after a walk the stride is gone and the dash is what is left: a single tile of it is one tile
    const left = draw(['@....'], { stride: 0, dash: 2 }), run = scene(left, { kind: 'move', to: place(1, 0) }).focus;
    expect(run.kind === 'move' && run.path).toMatchObject({ dash: true, steps: 1, words: `Dash 1 tile. Ends your turn. ${RULES.fight.dashFatigue} fatigue.` });
  });

  test('after a move only the dash is drawn, for what is left: no stride, and every tile of the dash within the rest of the move', () => {
    const d = draw(['.......', '...@...', '.......'], { stride: 0, dash: 2 });
    expect(picture(scene(d), d)).toEqual([
      '.ddddd.',
      '.dd@dd.',
      '.ddddd.',
    ]);
    const f = scene(d).focus;
    expect(f.kind === 'move' && [f.stride.length, f.dash.length > 0]).toEqual([0, true]);
    expect(tapOn(scene(d), place(5, 1))).toEqual({ kind: 'moveTo', to: place(5, 1) });
    expect(tapOn(scene(d), place(6, 1)).kind).not.toBe('moveTo');
  });

  test('a body with no stride and no dash left draws nothing, and a rooted body draws nothing whether or not it walked', () => {
    const none = draw(['.....', '..@..', '.....'], { stride: 0, dash: 0 });
    expect(scene(none).focus).toEqual({ kind: 'move', stride: [], dash: [], path: null });
    expect(scene(none).shades).toEqual([]);
    // the helper: a rooted body (stride 0) keeps neither reach, on any turn; a body whose walk used all of its move has no dash
    expect([reachLeft(0, 6, false, 0), reachLeft(0, 6, true, 3), reachLeft(3, 6, true, 6), reachLeft(3, 6, true, 9)]).toEqual([
      { stride: tiles(0), dash: tiles(0) }, { stride: tiles(0), dash: tiles(0) }, { stride: tiles(0), dash: tiles(0) }, { stride: tiles(0), dash: tiles(0) },
    ]);
  });

  test('the helper gives the full reach before a walk and to a row that is not the current one, and the rest of the move after it', () => {
    expect([reachLeft(3, 6.9, true, 0), reachLeft(3, 6, false, 3), reachLeft(3, 6, true, 3), reachLeft(3, 6.9, true, 1)]).toEqual([
      { stride: tiles(3), dash: tiles(6) }, { stride: tiles(3), dash: tiles(6) }, { stride: tiles(0), dash: tiles(3) }, { stride: tiles(0), dash: tiles(5) },
    ]);
  });

  describe('the reach left on the two phones', () => {
    const origin: Origin = { kind: 'hunter', build: { stats: baseStats(RULES.fight), level: 1, gear: kitGear('light', RULES), perks: {} } };
    const hunter = (name: string, side: Side): NewRow => ({
      id: id(name), name, side, ...lifeAt(side === 'party' ? 'hunter' : 'monster', 20), origin, tier: 0, place: null, mana: 0, fatigue: 0, shield: null, stagger: null,
      channel: null, threat: side === 'foe' ? {} : null, statuses: [], readyAt: {}, abilities: [STRIKE], intent: null,
      holder: side === 'party' ? { kind: 'remote', remote: `d-1:${name}` } : null, xp: 0, mythic: null,
    } as NewRow);
    const begun = (): Fight => {
      const added = reduce(null, { type: 'add', fightId: fightId('f'), rows: [hunter('A', 'party'), hunter('B', 'party'), hunter('M', 'foe')], openings: [] }, { rules: RULES }).fight as Fight;
      return reduce(added, { type: 'start', openings: [['A', 20], ['B', 15], ['M', 10]].map(([n, d20]) => ({ id: id(n as string), d20: d20 as number, tie: 0 })) }, { rules: RULES }).fight as Fight;
    };
    /** The reach of every party row as each phone's builder gives it: [id, stride, dash]. */
    const reaches = (f: Fight): { gm: (readonly [string, number, number])[]; doc: (readonly [string, number, number])[] } => {
      const doc = fightDoc(f, RULES, { by: 'd-gm' as DeviceId, at: 'now', was: null, keyOf: () => null });
      const read = DOCS.fight(JSON.parse(JSON.stringify(fightWire(doc!)))) as FightDoc;
      if (read.ended) throw new Error('not a live doc');
      const party = (list: readonly MapBody[]) => list.filter(b => b.side === 'party').map(b => [b.id, b.stride, b.dash] as const);
      return { gm: party(fightBodies(f, RULES, () => false, EVERYTHING)), doc: party(docBodies(read.rows, () => false, openGrid(20, 14), [], read.currentId, read.turnMoved ?? 0)) };
    };

    test('the doc builder and the fight builder agree on stride and dash, before and after a walk', () => {
      const f = begun(), before = reaches(f);
      expect(before.doc).toEqual(before.gm);
      expect(before.gm).toEqual([['A', 3, 6], ['B', 3, 6]]);
      const walked = reduce(f, { type: 'move', by: id('A'), to: place(0, 5) }, { rules: RULES });
      expect(walked.effects.some(e => e.type === 'refused')).toBe(false);
      const after = reaches(walked.fight as Fight);
      expect(after.doc).toEqual(after.gm);
      // the row that walked has only the rest of its move as a dash (6 less 3); the other party row keeps its whole reach
      expect(after.gm).toEqual([['A', 0, 3], ['B', 3, 6]]);
    });
  });
});

describe('aiming from the map', () => {
  test('a strike reaches the tiles within its range, and only a foe beside the user can be hit; a tap on a far foe chooses a walk into reach, or with the walk spent is refused', () => {
    const d = draw([
      '.....',
      '.@g..',
      '....h',
    ]);
    const s = scene(d, { kind: 'aim', ability: STRIKE, at: null });
    expect(picture(s, d)).toEqual([
      'rrr..',
      'r@g..',
      'rrr.h',
    ]);
    expect(s.focus.kind === 'aim' && s.focus.targets).toEqual([id('g')]);
    // around g by (2, 2): one step, then one to (3, 2) beside h
    expect(tapOn(s, place(4, 2))).toEqual({ kind: 'reachTo', target: id('h'), to: place(3, 2) });
    const spent = draw(['.....', '.@g..', '....h'], { stride: 0, dash: 6 });
    expect(tapOn(scene(spent, { kind: 'aim', ability: STRIKE, at: null }), place(4, 2))).toEqual({ kind: 'refuse', reason: 'range' });
    expect(tapOn(s, place(2, 1))).toEqual({ kind: 'aimAt', at: place(2, 1) });
    const aimed = scene(d, { kind: 'aim', ability: STRIKE, at: place(2, 1) }).focus;
    expect(aimed.kind === 'aim' && aimed.aim).toMatchObject({ target: id('g'), hit: [id('g')], ok: true, send: id('g') });
    expect(tapOn(s, place(4, 0))).toEqual({ kind: 'cancel' });
  });

  test('the map offers the targets the card offers (fight-view aims in range and in shape) for a foe, an ally and a self ability; one aimed at a tile offers tiles', () => {
    const d = draw([
      '.A...',
      '.@g..',
      '....h',
    ]);
    const mend = ability('support', 'mend', { range: tiles(2) });
    const guard = ability('support', 'self', { aim: 'self', shape: { kind: 'self' }, range: tiles(0) });
    for (const a of [STRIKE, mend, guard]) {
      const s = scene(d, { kind: 'aim', ability: a, at: null });
      const offered = aims(d.bodies, id('@'), a, d.grid).filter(x => x.inRange && x.inShape).map(x => x.target.id);
      expect([a.name, s.focus.kind === 'aim' && [...s.focus.targets].sort()]).toEqual([a.name, [...offered].sort()]);
    }
  });

  test('a blast aimed at a tile marks its splash and ring and every body inside each, before it is used', () => {
    const d = draw([
      '.........',
      '....a..b.',
      '@.c......',
      '.........',
      '.........',
    ]);
    const s = scene(d, { kind: 'aim', ability: BLAST, at: place(5, 2) });
    // reach 6 by 5-10-5 from the user; radius 1 is the 3 by 3 square around the aim (a diagonal of 1 costs 1), and the
    // ring to 2 the tiles at distance 2
    expect(picture(s, d)).toEqual([
      'rrrrooo..',
      'rrroaxxb.',
      '@rcoxxxo.',
      'rrroxxxo.',
      'rrrrooo..',
    ]);
    expect(s.focus.kind === 'aim' && s.focus.aim).toMatchObject({ target: null, hit: [id('a')], ringed: [id('b')], ok: true, send: place(5, 2) });
  });

  test('a blast past its range can be seen but not used', () => {
    const d = draw(['@.......']);
    const s = scene(d, { kind: 'aim', ability: BLAST, at: place(7, 0) });
    expect(tapOn(scene(d, { kind: 'aim', ability: BLAST, at: null }), place(7, 0))).toEqual({ kind: 'cancel' });
    expect(s.focus.kind === 'aim' && s.focus.aim && [s.focus.aim.ok, s.focus.aim.send]).toEqual([false, null]);
  });
});

describe('an area as one shape', () => {
  /** The tiles drawn `#` in rows. */
  const tilesOf = (rows: readonly string[]): Place[] => rows.flatMap((r, y) => [...r].flatMap((c, x) => (c === '#' ? [place(x, y)] : [])));
  const c = (x: number, y: number) => ({ x, y });

  test('a single tile is one square loop, clockwise from its top left corner', () => {
    expect(outline(tilesOf(['...', '.#.']))).toEqual([[c(1, 1), c(2, 1), c(2, 2), c(1, 2)]]);
  });
  test('tiles side by side make one loop with corners only where the edge turns, so no seam shows between them', () => {
    expect(outline(tilesOf(['##', '#.']))).toEqual([[c(0, 0), c(2, 0), c(2, 1), c(1, 1), c(1, 2), c(0, 2)]]);
    expect(outline(tilesOf(['###']))).toEqual([[c(0, 0), c(3, 0), c(3, 1), c(0, 1)]]);
  });
  test('a ring of tiles is a loop round the outside and a loop the other way round the hole', () => {
    expect(outline(tilesOf(['###', '#.#', '###']))).toEqual([
      [c(0, 0), c(3, 0), c(3, 3), c(0, 3)],
      [c(1, 1), c(1, 2), c(2, 2), c(2, 1)],
    ]);
  });
  test('two tiles that touch only at a corner are two shapes', () => {
    expect(outline(tilesOf(['#.', '.#']))).toEqual([[c(0, 0), c(1, 0), c(1, 1), c(0, 1)], [c(1, 1), c(2, 1), c(2, 2), c(1, 2)]]);
  });
  test('no tiles draw nothing', () => {
    expect(outline([])).toEqual([]);
  });
  test('a body\'s stride is one shape and its dash another, under the way it picked', () => {
    const d = draw(['.......', '.......', '...@...', '.......', '.......'], { stride: 1, dash: 2 });
    const s = scene(d, { kind: 'move', to: place(4, 2) });
    // the dash of 2 is the ring at distance 2 (5-10-5): a row of three above and below, three down each side, which meet
    // the rows only at corners, so four shapes
    expect(s.shades.map(x => [x.kind, x.tone, x.loops.length])).toEqual([['dash', 'move', 4], ['stride', 'move', 2], ['way', 'move', 1]]);
    // the stride of 1 is the eight tiles round the body: one loop round them, one round the body's own tile
    expect(s.shades[1]!.loops).toEqual([[c(2, 1), c(5, 1), c(5, 4), c(2, 4)], [c(3, 2), c(3, 3), c(4, 3), c(4, 2)]]);
  });
  test('an ability aimed at a foe or a place shades warm, one aimed at an ally or the user cool', () => {
    const d = draw(['@.a.']);
    const tones = (a: Ability) => scene(d, { kind: 'aim', ability: a, at: null }).shades.map(x => x.tone);
    expect(tones(STRIKE)).toEqual(['hostile']);
    expect(tones(BLAST)).toEqual(['hostile']);
    expect(tones(ability('support', 'mend', { aim: 'ally' }))).toEqual(['helpful']);
  });
});

describe('tokens', () => {
  test('a token shows the name\'s first letters, and a pack\'s letter after the first initial', () => {
    expect(['Brakk Ironhide', 'Cave Rat B', 'Goblin', 'Mira'].map(labelOf)).toEqual(['BI', 'CB', 'GO', 'MI']);
  });

  test('the name under a token is a player hunter\'s first name and a monster or NPC pack body\'s last word with its pack letter', () => {
    expect([shortOf('Brakk Ironhide', false), shortOf('Mira', false), shortOf('Cave Rat B', true), shortOf('Ice Warden', true), shortOf('Ash Hound', true), shortOf('Devon Cho', false), shortOf('Goblin', true), shortOf('Rival Vance A', true), shortOf('Rival Vance B', true)])
      .toEqual(['Brakk', 'Mira', 'Rat B', 'Warden', 'Hound', 'Devon', 'Goblin', 'Vance A', 'Vance B']);
  });

  test('a free short plate of 5+ chars widens to span 3, leans to span 2 away from a melee neighbor, and stays span 1 when sandwiched', () => {
    const solo = draw(['.....', '..g..', '.....']);
    solo.bodies[0] = { ...solo.bodies[0]!, name: 'Ash Hound', pack: true };
    const soloPlate = scene(solo, { kind: 'none' }, null).tokens[0]!.plate;
    expect(soloPlate).toEqual({ side: 'below', text: 'Hound', span: 3 });

    const sideBySide = draw(['.....', '.ag..', '.....']);
    sideBySide.bodies[0] = { ...sideBySide.bodies[0]!, name: 'Devon Cho', pack: false };
    sideBySide.bodies[1] = { ...sideBySide.bodies[1]!, name: 'Ash Hound', pack: true };
    const pair = scene(sideBySide, { kind: 'none' }, null).tokens;
    expect(pair[0]!.plate).toEqual({ side: 'below', text: 'Devon', span: 2, align: 'end' });
    expect(pair[1]!.plate).toEqual({ side: 'below', text: 'Hound', span: 2, align: 'start' });

    const sandwiched = draw(['.....', '.agc.', '.....']);
    sandwiched.bodies[1] = { ...sandwiched.bodies[1]!, name: 'Ash Hound', pack: true };
    const mid = scene(sandwiched, { kind: 'none' }, null).tokens[1]!.plate;
    expect(mid).toEqual({ side: 'below', text: 'Hound', span: 1 });
  });

  /** Each token's name as `side text`, or `none`, by its id. */
  const names = (s: MapScene): Record<string, string> =>
    Object.fromEntries(s.tokens.map(t => [t.id, t.plate ? `${t.plate.side} ${t.plate.text}` : 'none']));

  test('of two bodies one above the other, the upper\'s name is written over it and the lower\'s under it', () => {
    const s = scene(draw([
      '...',
      '.a.',
      '.b.',
      '...',
    ]), { kind: 'none' }, null);
    expect(names(s)).toEqual({ a: 'above a', b: 'below b' });
  });

  test('a row of three each has its name under it, one tile wide, short even on its turn', () => {
    const d = draw([
      '.....',
      '.a@c.',
      '.....',
    ]);
    d.bodies[1] = { ...d.bodies[1]!, name: 'Brakk Ironhide' };
    const s = scene(d);
    expect(names(s)).toEqual({ a: 'below a', '@': 'below Brakk', c: 'below c' });
    expect(s.tokens.map(t => t.plate?.span)).toEqual([1, 1, 1]);
  });

  test('in a full 3 by 3 block the top row is named over, the bottom row under, and the middle row not at all', () => {
    const s = scene(draw([
      '.....',
      '.abc.',
      '.def.',
      '.ghi.',
      '.....',
    ]), { kind: 'none' }, null);
    expect(names(s)).toEqual({
      a: 'above a', b: 'above b', c: 'above c',
      d: 'none', e: 'none', f: 'none',
      g: 'below g', h: 'below h', i: 'below i',
    });
  });

  test('a name is never written off the map: a body on the bottom row is named over, one alone in a one-row map not at all', () => {
    expect(names(scene(draw(['...', '.a.']), { kind: 'none' }, null))).toEqual({ a: 'above a' });
    expect(names(scene(draw(['.a.']), { kind: 'none' }, null))).toEqual({ a: 'none' });
  });

  test('the body aimed at is named whole, three tiles wide, where those tiles are free, and short where another name is beside', () => {
    const d = draw([
      '.....',
      '..@..',
      '..g..',
      '.....',
    ]);
    d.bodies[1] = { ...d.bodies[1]!, name: 'Cave Rat A' };
    const aimed = scene(d, { kind: 'aim', ability: STRIKE, at: place(2, 2) });
    expect(names(aimed)).toEqual({ '@': 'above @', g: 'below Cave Rat A' });
    expect(aimed.tokens.find(t => t.id === 'g')!.plate!.span).toBe(3);
    expect(names(scene(d))).toEqual({ '@': 'above @', g: 'below Rat A' });
    const crowded = draw([
      '.....',
      '..@..',
      '..gh.',
      '.....',
    ]);
    crowded.bodies[1] = { ...crowded.bodies[1]!, name: 'Cave Rat A' };
    expect(names(scene(crowded, { kind: 'aim', ability: STRIKE, at: place(2, 2) }))).toEqual({ '@': 'above @', g: 'below Rat A', h: 'below h' });
  });

  test('from the room doc a hunter\'s ring is exact and a monster\'s is its band; a monster down leaves the map and a hunter down lies there', () => {
    const base = { key: null, at: tick(0), speed: 100, statuses: [], shield: null, shieldLeft: null, channel: null, taunt: null, icon: null } as const;
    const rows = [
      { ...base, id: id('k'), name: 'Kai', side: 'party', place: { x: 0, y: 0 }, band: 'wounded', life: { at: 'up' }, kind: 'hunter', hp: 15, hpMax: 20, stride: 3, move: 6 },
      { ...base, id: id('m'), name: 'Rat', side: 'foe', place: { x: 1, y: 0 }, band: 'bloodied', life: { at: 'up' }, kind: 'monster', intent: null, stagger: null, suggest: null },
      { ...base, id: id('dead'), name: 'Rat B', side: 'foe', place: { x: 2, y: 0 }, band: 'down', life: { at: 'dead' }, kind: 'monster', intent: null, stagger: null, suggest: null },
      { ...base, id: id('fell'), name: 'Mira', side: 'party', place: { x: 3, y: 0 }, band: 'down', life: { at: 'dead' }, kind: 'hunter', hp: 0, hpMax: 20, stride: 3, move: 6 },
    ] satisfies FightDocRow[];
    const s = mapScene({ bodies: docBodies(rows, r => r.id === 'k', openGrid(4, 1)), grid: openGrid(4, 1), currentId: id('m'), actor: null }, { kind: 'none' }, RULES);
    expect(s.tokens.map(t => [t.id, t.ring.band ?? t.ring.share, t.current, t.down, t.mine])).toEqual([
      ['k', 0.75, false, false, true],
      ['m', 'bloodied', true, false, false],
      ['fell', 0, false, true, false],
    ]);
  });

  test('on the GM\'s phone a party row\'s ring is exact and a foe\'s shows only its band, as a player sees it', () => {
    const origin: Origin = { kind: 'hunter', build: { stats: baseStats(RULES.fight), level: 1, gear: kitGear('light', RULES), perks: {} } };
    const hpMax = modified(origin, [], RULES).sheet.hpMax;
    const row = (name: string, side: Side, hp: number): NewRow => ({
      id: id(name), name, side, ...lifeAt(side === 'party' ? 'hunter' : 'monster', hp), origin, tier: 0, place: null, mana: 0, fatigue: 0, shield: null, stagger: null,
      channel: null, threat: side === 'foe' ? {} : null, statuses: [], readyAt: {}, abilities: [STRIKE], intent: null,
      holder: side === 'party' ? { kind: 'local', hunterId: hunterId(name) } : null, xp: 0, mythic: null,
    } as NewRow);
    const f = reduce(null, { type: 'add', fightId: fightId('f'), rows: [row('A', 'party', hpMax / 2), row('M', 'foe', hpMax / 2)], openings: [] }, { rules: RULES }).fight as Fight;
    const [a, m] = fightBodies(f, RULES, b => b.id === 'A', EVERYTHING);
    expect([a!.ring, a!.mine, a!.stride, a!.dash]).toEqual([{ share: 0.5, band: null }, true, Math.ceil(RULES.fight.moveBase * RULES.fight.strideShare), RULES.fight.moveBase]);
    expect(m!.ring.band).toBe('bloodied');
  });

  describe('a token\'s picture (icons design 5, ruling 1)', () => {
    const build: Origin = { kind: 'hunter', build: { stats: baseStats(RULES.fight), level: 1, gear: kitGear('light', RULES), perks: {} } };
    const beast = (o: { icon?: IconKey } = {}): Origin => ({ kind: 'monster', name: 'Rat', rank: 'E', archetype: 'brute', monsterKind: 'normal', tweak: { hp: 1, dealt: 1, stats: {}, traits: [] }, type: 'Beast', ...o });
    const row = (name: string, side: Side, origin: Origin, x: number): NewRow => ({
      id: id(name), name, side, ...lifeAt(side === 'party' ? 'hunter' : 'monster', 20), origin, tier: 0, place: place(x, 0), mana: 0, fatigue: 0, shield: null, stagger: null,
      channel: null, threat: side === 'foe' ? {} : null, statuses: [], readyAt: {}, abilities: [STRIKE], intent: null,
      holder: side === 'party' ? { kind: 'remote', remote: `d-1:${name}` } : null, xp: 0, mythic: null,
    } as NewRow);
    /** Brakk wears a crown, Mira picked no emblem; a pack of two Beasts and a boss its GM gave a raven. */
    const f = reduce(null, { type: 'add', fightId: fightId('f'), rows: [
      row('Brakk', 'party', build, 0), row('Mira Vale', 'party', build, 1), row('Cave Rat A', 'foe', beast(), 3), row('Cave Rat B', 'foe', beast(), 4),
      row('Old Crow', 'foe', beast({ icon: 'raven' }), 5),
    ], openings: [] }, { rules: RULES }).fight as Fight;
    const sheets: Record<string, { emblem: string }> = { Brakk: { emblem: 'crown' }, 'Mira Vale': { emblem: '' } };
    const hunterOf = (b: Body) => sheets[b.name] ?? null;
    const drawn = (bodies: readonly MapBody[]) => mapScene({ bodies, grid: openGrid(6, 1), currentId: null, actor: null }, { kind: 'none' }, RULES).tokens
      .map(t => [t.name, t.icon, t.letter, t.label]);
    const PICTURE = [
      ['Brakk', 'crown', null, 'BR'], ['Mira Vale', null, null, 'MV'], ['Cave Rat A', 'wolf', 'A', 'CA'], ['Cave Rat B', 'wolf', 'B', 'CB'], ['Old Crow', 'raven', null, 'OC'],
    ];

    test('the GM\'s map draws a hunter\'s emblem, a monster\'s type\'s picture with its pack letter and a pick; a hunter with no emblem keeps its initials', () => {
      expect(drawn(fightBodies(f, RULES, () => false, EVERYTHING, hunterOf))).toEqual(PICTURE);
    });
    test('a player\'s map, from the doc on the wire, draws every token with the GM\'s picture', () => {
      const doc = fightDoc(f, RULES, { by: 'd-gm' as DeviceId, at: 'now', was: null, keyOf: () => null, hunterOf });
      const read = DOCS.fight(JSON.parse(JSON.stringify(fightWire(doc!)))) as FightDoc;
      if (read.ended) throw new Error('not a live doc');
      expect(drawn(docBodies(read.rows, () => false, openGrid(6, 1)))).toEqual(PICTURE);
    });
    test('a pack\'s letter is the last word of two or more when it is one character', () => {
      expect(['Cave Rat B', 'Rat C', 'Goblin', 'Ice Warden', 'Rat  D ', ''].map(packLetter)).toEqual(['B', 'C', null, null, 'D', null]);
    });
  });
});

describe('the hotbar', () => {
  const skill = (n: string) => ability('blast', n);
  const potion = { ...ability('support', 'Potion'), id: itemAbilityId(iid('i1')), item: iid('i1') };
  const attack = { ...STRIKE, id: ATTACK_ID, name: 'Sword' };

  test('the attack comes first, then the first four of the hunter\'s own abilities; the rest and every item go in the drawer', () => {
    const list = [attack, skill('a'), skill('b'), potion, skill('c'), skill('d'), skill('e')];
    const h = hotbar(list, {}, tick(0), 0, null, RULES);
    expect(h.bar.map(s => s.name)).toEqual(['Sword', 'a', 'b', 'c', 'd']);
    expect(h.more.map(s => [s.name, s.item])).toEqual([['e', false], ['Potion', true]]);
  });

  test('pinned abilities replace the first four, in the order pinned, and a pin the body does not have is skipped', () => {
    const list = [attack, skill('a'), skill('b'), skill('c')];
    expect(hotbar(list, {}, tick(0), 0, ['c', 'gone', 'a'], RULES).bar.map(s => [s.name, s.pinned])).toEqual([['Sword', false], ['c', true], ['a', true]]);
  });

  test('the bar is full at PINS pinned, so the drawer offers no more Pin, and one fewer leaves room (implicit audit 3, P1)', () => {
    const own = Array.from({ length: PINS + 1 }, (_, i) => skill(String.fromCharCode(97 + i)));
    const ids = own.map(a => a.id as string);
    expect(hotbar([attack, ...own], {}, tick(0), 0, ids.slice(0, PINS), RULES).full).toBe(true);
    expect(hotbar([attack, ...own], {}, tick(0), 0, ids.slice(0, PINS - 1), RULES).full).toBe(false);
  });

  test('a slot shows its cost after the cost cut (rule 4, rounded up) and the rounds until it is ready', () => {
    const costly = { ...skill('a'), cost: { ...skill('a').cost, fatigue: 10, mana: 5 } };
    const [, s] = hotbar([attack, costly], { a: tick(RULES.fight.round * 1.5) }, tick(0), 0.25, null, RULES).bar;
    expect([s!.fatigue, s!.mana, s!.wait]).toEqual([8, 4, 2]);
  });

  test('a reaction says Arm, Armed or Spent (kits table 8.9.1), and an ability limited in uses says how many are left', () => {
    const parry = { ...skill('parry'), react: { when: 'before' as const, reach: tiles(0) } };
    const bar = (kit: HotbarKit) => hotbar([attack, parry, skill('a')], {}, tick(0), 0, null, RULES, kit).bar.map(s => [s.name, s.react, s.left]);
    expect(bar({})).toEqual([['Sword', null, null], ['parry', 'arm', null], ['a', null, null]]);
    expect(bar({ armed: { ability: 'parry', spent: false } })[1]).toEqual(['parry', 'armed', null]);
    expect(bar({ armed: { ability: 'parry', spent: true } })[1]).toEqual(['parry', 'spent', null]);
    expect(bar({ armed: { ability: 'other', spent: false } })[1]).toEqual(['parry', 'arm', null]);
    expect(bar({ left: { a: 0 } })[2]).toEqual(['a', null, 0]);
  });

  test('each slot shows its kind\'s picture, and a bag item\'s use the item\'s from the user\'s bag, its kind\'s with no bag to look in', () => {
    const shot = { ...ability('shot', 'Aimed Shot') }, hex = ability('curse', 'Hex'), aid = ability('support', 'Mend');
    const h = (kit: HotbarKit) => hotbar([attack, skill('Nova'), shot, hex, aid, potion], {}, tick(0), 0, null, RULES, kit);
    expect(h({}).bar.map(s => [s.name, s.icon])).toEqual([['Sword', 'strike'], ['Nova', 'burst'], ['Aimed Shot', 'arrow'], ['Hex', 'hex'], ['Mend', 'aid']]);
    expect(h({ itemOf: i => (i === iid('i1') ? { type: 'consumable', slot: null, revive: true } : null) }).more.map(s => [s.name, s.icon])).toEqual([['Potion', 'crystal']]);
    expect(h({}).more.map(s => [s.name, s.icon])).toEqual([['Potion', 'aid']]);
  });
});

describe('a summon and an unseen body on the map', () => {
  test('a summon\'s token names its owner and its rounds left; a body the other side does not perceive is drawn dimmed', () => {
    const { grid, bodies } = draw(['A.b', '...']);
    const sprite: MapBody = { ...body('Sprite', 'party', 1, 1, { kind: 'summon' }), summon: { owner: id('A'), left: 1.5 } };
    const sly: MapBody = { ...body('Sly', 'foe', 2, 1), unseen: true };
    const scene = mapScene({ bodies: [...bodies, sprite, sly], grid, currentId: null, actor: null }, { kind: 'none' }, RULES);
    expect(scene.tokens.find(t => t.name === 'Sprite')!.summon).toEqual({ owner: 'A', left: 1.5 });
    expect(scene.tokens.find(t => t.name === 'A')!.summon).toBeNull();
    expect(scene.tokens.find(t => t.name === 'Sly')!.hidden).toBe(true);
    expect(scene.tokens.find(t => t.name === 'b')!.hidden).toBe(false);
  });
});

describe('seen through one foe\'s eyes (notes-7-stealth.md section 6)', () => {
  // One row of ten tiles, a wall at 2, a fog whose eyes look 3 tiles. Kai at 0, Mira at 4, Sly at 7 hiding at stealth
  // level 2, the Goblin at 5 and a Rat at 9, each with sight 0 (the rules' `sightBase`). The party sees every tile: Kai 0 to 2 (the wall stops
  // the line to 3), Mira 2 to 7, Sly 4 to 9. The Goblin's own eyes reach 2 to 8. It perceives Mira, 1 tile off; not Kai, 5
  // off; not Sly, 2 off but hidden at a level above its sight (sight.ts `perceives`, the owner's ruling 1).
  const origin: Origin = { kind: 'hunter', build: { stats: baseStats(RULES.fight), level: 1, gear: kitGear('light', RULES), perks: {} } };
  const veil: Status = { key: statusKey('veil'), def: { label: 'Veiled', desc: '', ops: [{ op: 'hidden', level: 2, start: 'anywhere', ends: { hurt: true, revealed: true, dealt: true } }] }, source: { id: null, tier: 0 }, until: null, since: tick(0), settledAt: tick(0) };
  const row = (name: string, side: Side, x: number, o: { statuses?: Status[]; hp?: number } = {}): NewRow => ({
    id: id(name), name, side, ...lifeAt(side === 'party' ? 'hunter' : 'monster', o.hp ?? 20), origin, tier: 0, place: place(x, 0), mana: 0, fatigue: 0, shield: null, stagger: null,
    channel: null, threat: side === 'foe' ? {} : null, statuses: o.statuses ?? [], readyAt: {}, abilities: [STRIKE], intent: null,
    holder: side === 'party' ? { kind: 'local', hunterId: hunterId(name) } : null, xp: 0, mythic: null,
  } as NewRow);
  const grid: Grid = { w: 10, h: 1, tiles: [...'..#.......'].map(c => (c === '#' ? 'wall' : 'floor')) };
  const room = (goblinHp = 20): Fight => reduce(null, {
    type: 'add', fightId: fightId('f-eyes'), openings: [], grid, fog: { sight: tiles(3), seen: '0'.repeat(10) },
    rows: [row('Kai', 'party', 0), row('Mira', 'party', 4), row('Sly', 'party', 7, { statuses: [veil] }), row('Goblin', 'foe', 5, { hp: goblinHp }), row('Rat', 'foe', 9)],
  }, { rules: RULES }).fight as Fight;
  const GOBLIN: ViewAs = { kind: 'row', id: id('Goblin') };
  const sceneAs = (f: Fight, as: ViewAs) => mapScene({
    bodies: fightBodies(f, RULES, () => false, as), grid: f.grid, currentId: null, actor: null,
    eyes: as.kind === 'row' ? eyesChoices(f).find(c => c.id === as.id) ?? null : null, ...fightGround(f, RULES, as),
  }, { kind: 'none' }, RULES);
  const at = (...xs: number[]) => xs.map(x => place(x, 0));

  test('as the Goblin sees it, the hidden hunter it cannot see is no token, nor the hunter out of its sight; the fog is its own', () => {
    const s = sceneAs(room(), GOBLIN);
    expect(s.tokens.map(t => [t.id, t.hidden])).toEqual([['Mira', false], ['Goblin', false], ['Rat', false]]);
    expect(s.fog).toEqual({ dim: outline(at(0, 1, 9)), dark: [], gm: true });
    expect(s.eyes).toEqual({ name: 'Goblin', down: false });
  });

  test('under everything the hidden hunter is there, dimmed, as is the hunter no foe has in sight; the fog is the party\'s', () => {
    const s = sceneAs(room(), EVERYTHING);
    expect(s.tokens.map(t => [t.id, t.hidden])).toEqual([['Kai', true], ['Mira', false], ['Sly', true], ['Goblin', false], ['Rat', false]]);
    expect(s.fog).toEqual({ dim: [], dark: [], gm: true });
    expect(s.eyes).toBeNull();
  });

  test('as a Goblin that is down, the map shows only its own side (it has left the map itself), every tile dimmed, and says it is down', () => {
    const s = sceneAs(room(0), GOBLIN);
    expect(s.tokens.map(t => t.id)).toEqual(['Rat']);
    expect(s.fog).toEqual({ dim: outline(at(0, 1, 2, 3, 4, 5, 6, 7, 8, 9)), dark: [], gm: true });
    expect(s.eyes).toEqual({ name: 'Goblin', down: true });
  });

  test('the choice kept on the phone reads as that foe only in its own fight while the row is in it; anything else is everything', () => {
    const f = room(), kept = (fight: string, as: unknown) => viewAsOf({ fight, as }, f);
    expect(eyesChoices(f)).toEqual([{ id: id('Goblin'), name: 'Goblin' }, { id: id('Rat'), name: 'Rat' }]);
    expect(kept('f-eyes', GOBLIN)).toEqual(GOBLIN);
    expect([kept('f-other', GOBLIN), kept('f-eyes', { kind: 'row', id: 'Gone' }), kept('f-eyes', { kind: 'row', id: 'Mira' }), kept('f-eyes', EVERYTHING), viewAsOf(null, f), viewAsOf('Goblin', f)])
      .toEqual([EVERYTHING, EVERYTHING, EVERYTHING, EVERYTHING, EVERYTHING, EVERYTHING]);
  });
});

describe('lines from a monster: its intent, or the target its threat suggests', () => {
  const base = { key: null, at: tick(0), speed: 100, statuses: [], shield: null, shieldLeft: null, channel: null, taunt: null, icon: null, band: 'healthy', life: { at: 'up' } } as const;
  const kai = { ...base, id: id('k'), name: 'Kai', side: 'party', place: { x: 1, y: 1 }, kind: 'hunter', hp: 20, hpMax: 20, stride: 3, move: 6 } as const;
  const boss = (o: Partial<Extract<FightDocRow, { kind: 'monster' }>>): FightDocRow => ({ ...base, id: id('b'), name: 'Boss', side: 'foe', place: { x: 5, y: 1 }, kind: 'monster', intent: null, stagger: null, suggest: null, ...o });
  const lines = (b: FightDocRow) => mapScene({ bodies: docBodies([kai, b], () => false, openGrid(9, 5)), grid: openGrid(9, 5), currentId: null, actor: null }, { kind: 'none' }, RULES).lines;

  test('an intent not yet revealed draws a line to its target and no area', () => {
    expect(lines(boss({ intent: { name: 'Slam', target: id('k'), reveal: null } }))).toEqual([{ from: id('b'), at: place(5, 1), to: place(1, 1), kind: 'intent', revealed: false, loops: [], words: null, nth: 0, of: 1 }]);
  });
  test('once revealed the line\'s end says the ability and what it does; before, it says nothing a player may not know', () => {
    const [l] = lines(boss({ intent: { name: 'Slam', target: id('k'), reveal: { lines: ['Physical damage 2d6', 'Range 1 tile'], radius: null, outer: null } } }));
    expect(l!.words).toEqual({ name: 'Slam', what: 'Physical damage 2d6' });
  });
  test('two lines that end on the same body are numbered, so the map draws them apart', () => {
    const b2 = { ...boss({ intent: { name: 'Bite', target: id('k'), reveal: null } }), id: id('b2'), place: { x: 1, y: 4 } } as FightDocRow;
    const ls = mapScene({ bodies: docBodies([kai, boss({ suggest: id('k') }), b2], () => false, openGrid(9, 5)), grid: openGrid(9, 5), currentId: null, actor: null }, { kind: 'none' }, RULES).lines;
    expect(ls.map(l => [l.from, l.nth, l.of])).toEqual([['b', 0, 2], ['b2', 1, 2]]);
  });
  test('a revealed area intent draws its splash and ring as one outline round the aimed tile', () => {
    const [l] = lines(boss({ intent: { name: 'Breath', target: { x: 1, y: 1 }, reveal: { lines: [], radius: 1, outer: null } } }));
    // radius 1 by 5-10-5 is the 3 by 3 square round (1, 1)
    expect([l!.revealed, l!.loops]).toEqual([true, [[{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 3 }, { x: 0, y: 3 }]]]);
  });
  describe('a mythic\'s omen (unit MY7)', () => {
    const script = mythicScriptOf('angel-of-the-last-trumpet');
    const standing = (key: string, aim: CombatantId | { x: number; y: number } | null, state: 'omen' | 'faltering' = 'omen') =>
      ({ state, script: 'angel-of-the-last-trumpet' as MythicScriptId, phase: 0, beat: 2, since: tick(0), omen: key as OmenKey, aim, band: 'healthy' as const });
    test('an area omen marks the tiles round its aim in the danger kind, and says its name and when it lands', () => {
      const move = script.moves[script.omens['stars' as OmenKey]!.full]!;
      if (move.kind !== 'blast' || move.reach === 'field') throw new Error('Stars Fall is a blast with a reach');
      const [l] = lines(boss({ standing: standing('stars', { x: 3, y: 2 }) }));
      expect(l!.kind).toBe('omen');
      expect(l!.words).toEqual({ name: script.omens['stars' as OmenKey]!.name, what: 'Lands on its next turn' });
      // the tiles are the reach's square round the aimed tile (5-10-5 distance), as an intent's splash is
      const r = move.reach;
      const inReach = Array.from({ length: 45 }, (_, i) => place(i % 9, Math.floor(i / 9))).filter(t => dist(place(3, 2), t) <= r);
      expect(l!.loops).toEqual(outline(inReach));
    });
    test('an omen on a hunter draws a line to its token and no tiles', () => {
      const [l] = lines(boss({ standing: standing('weighed', id('k')) }));
      expect([l!.kind, l!.to, l!.loops]).toEqual(['omen', place(1, 1), []]);
    });
    test('a weakened omen says so', () => {
      expect(lines(boss({ standing: standing('breath', id('b'), 'faltering') }))[0]!.words!.what).toBe('Weakened. Lands on its next turn');
    });
    test('a move on the whole field, an aim the doc left out, and a calm mythic draw no line', () => {
      expect(lines(boss({ standing: standing('note', id('b')) }))).toEqual([]);
      expect(lines(boss({ standing: standing('stars', null) }))).toEqual([]);
      expect(lines(boss({ standing: { state: 'calm', script: 'angel-of-the-last-trumpet' as MythicScriptId, phase: 0, beat: 1, since: tick(0) } }))).toEqual([]);
    });
  });
  test('with no intent the suggested target is a quieter line, and a channel, a shield, a stagger bar and a taunt reach the token', () => {
    expect(lines(boss({ suggest: id('k') })).map(l => l.kind)).toEqual(['suggest']);
    const b = boss({ shield: 5, stagger: { fill: 10, max: 40, staggered: 1.5 }, channel: { ability: abilityId('x'), name: 'X', charge: 2, max: 5, state: 'holding', factor: 2.1 }, taunt: { by: id('k'), left: 1 } });
    const t = mapScene({ bodies: docBodies([kai, b], () => false, openGrid(9, 5)), grid: openGrid(9, 5), currentId: null, actor: null }, { kind: 'none' }, RULES).tokens.find(x => x.id === 'b')!;
    expect(t.extras).toEqual({ shield: 1, shieldHp: null, stagger: { share: 0.25, staggered: true }, channel: { charge: 2, max: 5, state: 'holding' }, taunted: true, reacted: false });
    // a row the doc names as spent has reacted since its turn began (kits table 8.9.1)
    expect(docBodies([kai, b], () => false, openGrid(9, 5), [kai.id]).map(x => [x.id, x.extras.reacted])).toEqual([[kai.id, true], ['b', false]]);
  });
});


describe('what the map opens framed on', () => {
  test('the bodies, with the walls and zones within three tiles of them; a wall across an empty map does not pull the frame out', () => {
    const d = draw([
      '..........#',
      '..@...a...#',
      '.....#....#',
      '..........#',
      '..........#',
      '..........#',
      '..........#',
    ]);
    // the wall at x 10 is four tiles from the foe at x 6, so it is out; the one at (5, 2) is between them, so in
    expect(frameOf(d.grid, d.bodies.map(b => b.place), (d.grid.tiles ?? []).flatMap((t, i) => t === 'floor' ? [] : [place(i % 11, Math.floor(i / 11))]))).toEqual({ x0: 2, y0: 1, x1: 6, y1: 2 });
    const s = mapScene({ bodies: d.bodies, grid: d.grid, currentId: id('a'), actor: null, zones: [{ id: 'z' as never, name: 'Fire', tone: 'harm', left: null, tiles: [place(8, 4), place(9, 4)], anchor: null }] }, { kind: 'none' }, RULES);
    // nobody acts on this phone: the frame keeps the viewer's own body (@) in sight before the one whose turn it is (a)
    expect([s.frame, s.anchor]).toEqual([{ x0: 2, y0: 1, x1: 9, y1: 4 }, place(2, 1)]);
    expect(mapScene({ bodies: d.bodies.map(b => ({ ...b, mine: false })), grid: d.grid, currentId: id('a'), actor: null }, { kind: 'none' }, RULES).anchor).toEqual(place(6, 1));
  });
  test('a run of wall tiles is one outline, so the map draws it as one block', () => {
    const d = draw(['@.#', '..#', '.##']);
    expect(scene(d).walls).toEqual([[{ x: 2, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 3 }, { x: 1, y: 3 }, { x: 1, y: 2 }, { x: 2, y: 2 }]]);
  });
  test('with no body the map opens on the whole grid', () => {
    expect(frameOf(openGrid(7, 4), [], [])).toEqual({ x0: 0, y0: 0, x1: 6, y1: 3 });
  });
});

describe('the ground on the map: zones and the fog', () => {
  const fire = { id: 'z1' as never, name: 'Fire', tone: 'harm' as const, left: 2, tiles: [place(3, 0), place(4, 0)], anchor: null };

  test('a zone is drawn as one outline in its tone, and a tap on it alone says which zone it is', () => {
    const d = draw(['@....']);
    const s = mapScene({ bodies: d.bodies, grid: d.grid, currentId: null, actor: null, zones: [fire] }, { kind: 'none' }, RULES);
    expect(s.zones.map(z => [z.name, z.tone, z.loops, z.at])).toEqual([['Fire', 'harm', [[{ x: 3, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 1 }, { x: 3, y: 1 }]], place(3, 0)]]);
    expect(tapOn(s, place(4, 0))).toEqual({ kind: 'zone', id: 'z1' });
    expect(tapOn(s, place(1, 0))).toEqual({ kind: 'nothing' });
  });

  test('an aura\'s name is written above its body, not under the token or its name plate', () => {
    const d = draw(['.....', '.....', '..@..', '.....', '.....']);
    const all = [0, 1, 2, 3, 4].flatMap(y => [0, 1, 2, 3, 4].map(x => place(x, y)));
    const aura = { ...fire, tiles: all.filter(p => Math.abs(p.x - 2) + Math.abs(p.y - 2) <= 2), anchor: id('@') };
    const s = mapScene({ bodies: d.bodies, grid: d.grid, currentId: null, actor: null, zones: [aura] }, { kind: 'none' }, RULES);
    expect(s.zones[0]!.at).toEqual(place(2, 1));
  });

  test('a field that grew where it lay shows the tiles it gained as its new edge; an aura that moved with its body did not grow', () => {
    const d = draw(['@....']), at = (...xs: number[]) => xs.map(x => place(x, 0));
    const scene = (now: number[], was: number[]) => mapScene({ bodies: d.bodies, grid: d.grid, currentId: null, actor: null, zones: [{ ...fire, tiles: at(...now) }], before: [{ ...fire, tiles: at(...was) }] }, { kind: 'none' }, RULES);
    expect(scene([1, 2, 3], [2]).zones[0]!.grew).toEqual(outline(at(1, 3)));
    expect(scene([2, 3, 4], [1, 2]).zones[0]!.grew).toEqual([]);
    expect(scene([2], [2]).zones[0]!.grew).toEqual([]);
  });

  test('a tile in the movement area moves there even when a zone is on it', () => {
    const d = draw(['@....']);
    const s = mapScene({ bodies: d.bodies, grid: d.grid, currentId: id('@'), actor: id('@'), zones: [fire] }, { kind: 'none' }, RULES);
    expect(tapOn(s, place(3, 0))).toEqual({ kind: 'moveTo', to: place(3, 0) });
  });

  test('the fog dims what the party does not see now and darkens what it never saw, and lighter on the GM\'s map', () => {
    const d = draw(['@..a']);
    const sight = { lit: new Set([0, 1]), known: new Set([0, 1, 2]), gm: false };
    const s = mapScene({ bodies: d.bodies, grid: d.grid, currentId: null, actor: null, sight }, { kind: 'none' }, RULES);
    expect(s.fog).toEqual({ dim: outline([place(2, 0)]), dark: outline([place(3, 0)]), gm: false });
    const gm = mapScene({ bodies: d.bodies, grid: d.grid, currentId: null, actor: null, sight: { lit: new Set([0, 1]), known: null, gm: true } }, { kind: 'none' }, RULES);
    expect(gm.fog).toEqual({ dim: outline([place(2, 0), place(3, 0)]), dark: [], gm: true });
  });

  test('a player\'s map reads the doc: walls it saw, an unseen tile as floor, zones from their runs, and what is lit', () => {
    const doc = { ended: false, grid: { w: 4, h: 1, tiles: '#.?~', lit: '0110' }, zones: [{ id: 'z1', name: 'Fire', tiles: '1+2', tone: 'harm', left: null }] } as never;
    const g = docGround(doc);
    expect(g.grid.tiles).toEqual(['wall', 'floor', 'floor', 'rough']);
    expect(g.zones[0]!.tiles).toEqual([place(1, 0), place(2, 0)]);
    expect([[...g.sight!.lit], [...g.sight!.known!], g.sight!.gm]).toEqual([[1, 2], [0, 1, 3], false]);
  });
});

describe('what the map has chosen (select, pick, aim, confirm)', () => {
  const MAP = draw([
    '..........',
    '...@...g..',
    '.....h....',
    '..A.......',
  ], { stride: 3, dash: 6 });
  const WARD = ability('support', 'ward', { aim: 'self' });
  const KIT: readonly Ability[] = [STRIKE, BLAST, WARD];
  /** The choice after `events`, every effect in order, from a turn of `@` just begun with KIT. */
  function run(events: readonly ((c: Choice) => ChoiceEvent)[], from: Choice = choose(NO_CHOICE, { kind: 'seen', actor: id('@'), kit: KIT, waiting: false }).choice): { c: Choice; fx: ChoiceFx[] } {
    let c = from;
    const fx: ChoiceFx[] = [];
    for (const e of events) { const r = choose(c, e(c)); c = r.choice; fx.push(...r.fx); }
    return { c, fx };
  }
  const tap = (x: number, y: number) => (c: Choice): ChoiceEvent => ({ kind: 'tap', scene: scene(MAP, c.now), at: place(x, y) });
  const go = (c: Choice): ChoiceEvent => ({ kind: 'go', scene: scene(MAP, c.now) });
  const pick = (a: Ability) => (c: Choice): ChoiceEvent => ({ kind: 'pick', scene: scene(MAP, c.now), ability: a });

  test('a tile tapped in the stride is chosen, Move sends it once, and a second press before the map redraws sends nothing', () => {
    const chosen = run([tap(5, 1)]);
    expect(chosen.c.now).toEqual({ kind: 'move', to: place(5, 1) });
    const stale = scene(MAP, chosen.c.now);
    const sent = run([() => ({ kind: 'go', scene: stale }), () => ({ kind: 'go', scene: stale })], chosen.c);
    expect(sent.fx).toEqual([{ kind: 'move', to: place(5, 1), dash: false }]);
    expect(sent.c.now).toEqual({ kind: 'none' });
    expect(sent.c.sent).toEqual({ by: id('@'), way: [place(4, 1), place(5, 1)] });
  });

  test('a sent move\'s way stays drawn while it waits, and when the answer comes the token goes along it once', () => {
    const sent = run([tap(5, 1), go]);
    const waiting = run([() => ({ kind: 'seen', actor: id('@'), kit: KIT, waiting: true })], sent.c);
    expect([waiting.fx, waiting.c.sent !== null]).toEqual([[], true]);
    const answered = run([() => ({ kind: 'seen', actor: id('@'), kit: KIT, waiting: false }), () => ({ kind: 'seen', actor: id('@'), kit: KIT, waiting: false })], waiting.c);
    expect(answered.fx).toEqual([{ kind: 'along', id: id('@'), tiles: [place(4, 1), place(5, 1)] }]);
  });

  test('a double tap puts back what its two taps chose', () => {
    const r = run([pick(STRIKE), tap(5, 1), tap(5, 1), () => ({ kind: 'double' })]);
    expect(r.c.now).toEqual({ kind: 'aim', ability: STRIKE, at: null });
    expect(run([tap(5, 1), tap(5, 1), () => ({ kind: 'double' })]).c.now).toEqual({ kind: 'none' });
  });

  test('a new turn puts the choice down and closes More', () => {
    const r = run([pick(BLAST), () => ({ kind: 'more' }), () => ({ kind: 'seen', actor: id('A'), kit: KIT, waiting: false })]);
    expect([r.c.now, r.c.drawer]).toEqual([{ kind: 'none' }, false]);
  });

  test('an aimed ability that leaves the kit is put down; one that changed is used as the kit has it now', () => {
    expect(run([pick(BLAST), () => ({ kind: 'seen', actor: id('@'), kit: [STRIKE], waiting: false })]).c.now).toEqual({ kind: 'none' });
    const sharper = { ...STRIKE, name: 'Sharper strike' };
    const r = run([pick(STRIKE), () => ({ kind: 'seen', actor: id('@'), kit: [sharper], waiting: false }), tap(4, 2), go]);
    expect(r.fx).toEqual([]);
    const near = draw(['.@g..'], { stride: 3, dash: 6 }), seen: ChoiceEvent = { kind: 'seen', actor: id('@'), kit: [sharper], waiting: false };
    const used = [
      (c: Choice): ChoiceEvent => ({ kind: 'pick', scene: scene(near, c.now), ability: STRIKE }), () => seen,
      (c: Choice): ChoiceEvent => ({ kind: 'tap', scene: scene(near, c.now), at: place(2, 0) }),
      (c: Choice): ChoiceEvent => ({ kind: 'go', scene: scene(near, c.now) }),
    ];
    expect(run(used).fx).toEqual([{ kind: 'use', ability: sharper, aim: id('g'), at: place(2, 0) }]);
  });

  test('Use from a scene drawn before the last tap sends nothing: what is sent is what was last drawn', () => {
    const near = draw(['.@g', '..h'], { stride: 3, dash: 6 });
    const picked = run([(c: Choice): ChoiceEvent => ({ kind: 'pick', scene: scene(near, c.now), ability: STRIKE }), (c: Choice): ChoiceEvent => ({ kind: 'tap', scene: scene(near, c.now), at: place(2, 0) })]);
    const drawnAtG = scene(near, picked.c.now);
    const moved = run([(c: Choice): ChoiceEvent => ({ kind: 'tap', scene: scene(near, c.now), at: place(2, 1) }), () => ({ kind: 'go', scene: drawnAtG })], picked.c);
    expect(moved.fx).toEqual([]);
    expect(run([(c: Choice): ChoiceEvent => ({ kind: 'go', scene: scene(near, c.now) })], moved.c).fx).toEqual([{ kind: 'use', ability: STRIKE, aim: id('h'), at: place(2, 1) }]);
  });

  test('off the turn, an ability tapped on the hotbar or End turn says so and chooses nothing', () => {
    const off = choose(NO_CHOICE, { kind: 'seen', actor: null, kit: KIT, waiting: false }).choice;
    const r = run([(c: Choice): ChoiceEvent => ({ kind: 'pick', scene: scene(MAP, c.now, null), ability: STRIKE }), (c: Choice): ChoiceEvent => ({ kind: 'pass', scene: scene(MAP, c.now, null) })], off);
    expect([r.fx, r.c.now]).toEqual([[{ kind: 'offTurn' }, { kind: 'offTurn' }], { kind: 'none' }]);
  });

  test('a tile chosen that the scene no longer offers (a body now stands on it) is put down when the map draws', () => {
    const chosen = run([tap(4, 1)]).c;
    const blocked = draw(['..........', '...@g..g..', '.....h....', '..A.......'], { stride: 3, dash: 6 });
    expect(choose(chosen, { kind: 'drawn', scene: scene(blocked, chosen.now) }).choice.now).toEqual({ kind: 'none' });
    expect(choose(chosen, { kind: 'drawn', scene: scene(MAP, chosen.now) }).choice.now).toEqual(chosen.now);
  });

  /**
   * Random taps, picks, Moves, Uses and walks with a use (from the scene drawn last, or one drawn up to three events
   * before), double taps, Cancel, End turn, More, and draws with the turn coming and going, the kit changing and the
   * phone waiting on its last command. The scene the map has drawn is
   * the one from the choice as it is (`fresh`). Checked: a move or a use sent is exactly what that scene offered for the
   * choice; between two commands the viewer chose again (a tap or a pick); a new turn starts with nothing chosen; an aimed
   * ability is always the kit's own.
   */
  test('no sequence sends a move or a use twice, or one the scene did not offer', () => {
    const TILES = Array.from({ length: 40 }, (_, i) => place(i % 10, Math.floor(i / 10)));
    for (let seed = 1; seed <= 300; seed++) {
      const r = rng(seed);
      let actor: string | null = '@', kit: readonly Ability[] = KIT, c = choose(NO_CHOICE, { kind: 'seen', actor: id('@'), kit, waiting: false }).choice;
      let chosenSince = true;
      const old: MapScene[] = [];
      for (let step = 0; step < 50; step++) {
        const fresh = scene(MAP, c.now, actor), roll = r.next();
        const given = old.length && r.chance(0.4) ? r.pick(old) : fresh;
        let e: ChoiceEvent;
        if (roll < 0.3) e = { kind: 'tap', scene: fresh, at: r.pick(TILES) };
        else if (roll < 0.45) e = { kind: 'pick', scene: fresh, ability: r.pick(kit.length ? kit : KIT) };
        else if (roll < 0.65) e = { kind: 'go', scene: given };
        else if (roll < 0.7) e = { kind: 'double' };
        else if (roll < 0.75) e = { kind: 'cancel' };
        else if (roll < 0.8) e = { kind: 'pass', scene: fresh };
        else if (roll < 0.85) e = { kind: 'more' };
        else {
          actor = r.chance(0.8) ? '@' : null;
          kit = r.pick([KIT, [STRIKE], [{ ...STRIKE }, BLAST, WARD]]);
          e = { kind: 'seen', actor: actor === null ? null : id(actor), kit, waiting: r.chance(0.2) };
        }
        const was = c, out = choose(c, e), where = `seed ${seed} step ${step} ${e.kind} with ${JSON.stringify(was.now)}`;
        c = out.choice;
        if (e.kind === 'seen' && e.actor !== was.actor) expect([c.now.kind, c.drawer], `${where}: a new turn starts with nothing chosen`).toEqual(['none', false]);
        if (e.kind === 'seen' && c.now.kind === 'aim') expect(kit, `${where}: the aimed ability is the kit's own`).toContain(c.now.ability);
        for (const f of out.fx) {
          const offer = fresh.focus;
          if (f.kind === 'move') {
            const walkIn = offer.kind === 'reach' && offer.path && offer.aim && offer.aim.ok && was.now.kind === 'reach';
            expect(offer.kind === 'move' && offer.path && was.now.kind === 'move' ? { kind: 'move', to: offer.path.to, dash: offer.path.dash } : walkIn ? { kind: 'move', to: offer.to, dash: false } : null, `${where}: the move sent is the one drawn`).toEqual(f);
            if (walkIn) expect(c.held && [c.held.at, c.held.to], `${where}: a walk and a use holds its use`).toEqual(['sent', offer.to]);
          }
          if (f.kind === 'use') {
            expect(offer.kind === 'aim' && offer.aim && offer.aim.ok && was.now.kind === 'aim' ? { kind: 'use', ability: was.now.ability, aim: offer.aim.send, at: offer.aim.at } : null, `${where}: the use sent is the one drawn`).toEqual(f);
          }
          if (f.kind === 'move' || f.kind === 'use') { expect(chosenSince, `${where}: chosen again since the last command`).toBe(true); chosenSince = false; }
        }
        if ((e.kind === 'tap' || e.kind === 'pick' || e.kind === 'double') && c.now !== was.now && c.now.kind !== 'none') chosenSince = true;
        if (e.kind === 'seen') {
          // the map draws after each change: a use held for a walk goes only when the hunter stands on the walk's end, which it never does here
          const d = choose(c, { kind: 'drawn', scene: scene(MAP, c.now, actor) });
          expect(d.fx.filter(f => f.kind === 'use'), `${where}: a held use goes only after its walk was taken`).toEqual([]);
          c = d.choice;
        }
        old.push(fresh); if (old.length > 3) old.shift();
      }
    }
  });
});

describe('a foe tapped with an ability picked: walk into reach, then use it, with one confirm', () => {
  // @ at (3,1) with a stride of 3, the foe g at (7,1): a strike reaches one tile (5-10-5), so it reaches g from (6,0),
  // (6,1) and (6,2), each three steps of the walk (one diagonal); (7,0) and (7,2) are four steps, past the stride
  const MAP = draw([
    '..........',
    '...@...g..',
    '..........',
  ], { stride: 3, dash: 6 });
  const ENDS = [place(6, 0), place(6, 1), place(6, 2)];
  /** The same fight with @ moved to `at`, as the map draws after the walk was taken (its free walk spent). */
  const after = (at: Place, g: Place = place(7, 1)): Drawn => ({ grid: MAP.grid, bodies: [body('@', 'party', at.x, at.y, { stride: 0, dash: 3, mine: true }), body('g', 'foe', g.x, g.y)] });
  const KIT: readonly Ability[] = [STRIKE];
  const begun = choose(NO_CHOICE, { kind: 'seen', actor: id('@'), kit: KIT, waiting: false }).choice;
  function run(events: readonly ((c: Choice) => ChoiceEvent)[], from: Choice = begun): { c: Choice; fx: ChoiceFx[] } {
    let c = from;
    const fx: ChoiceFx[] = [];
    for (const e of events) { const r = choose(c, e(c)); c = r.choice; fx.push(...r.fx); }
    return { c, fx };
  }
  const on = (d: Drawn) => ({
    tap: (x: number, y: number) => (c: Choice): ChoiceEvent => ({ kind: 'tap', scene: scene(d, c.now), at: place(x, y) }),
    go: (c: Choice): ChoiceEvent => ({ kind: 'go', scene: scene(d, c.now) }),
    drawn: (c: Choice): ChoiceEvent => ({ kind: 'drawn', scene: scene(d, c.now) }),
    pick: (c: Choice): ChoiceEvent => ({ kind: 'pick', scene: scene(d, c.now), ability: STRIKE }),
  });
  const seen = (waiting: boolean, actor: string | null = '@') => (): ChoiceEvent => ({ kind: 'seen', actor: actor === null ? null : id(actor), kit: KIT, waiting });
  const m = on(MAP);

  test('a tap on the foe out of reach chooses the walk to the end with the fewest steps, then the topmost, then the leftmost, and the confirm says both', () => {
    const r = run([m.pick, m.tap(7, 1)]);
    expect([r.c.now, r.fx]).toEqual([{ kind: 'reach', ability: STRIKE, target: id('g'), to: place(6, 0) }, []]);
    const f = scene(MAP, r.c.now).focus;
    expect(f.kind === 'reach' ? [f.ends, f.path && f.path.steps, f.words, f.aim && f.aim.ok] : null).toEqual([ENDS, 3, 'Walk 3 tiles, then use strike on g.', true]);
  });

  test('Walk and use sends the walk once and holds the use; when the walk is taken the use goes at the foe, once', () => {
    const chosen = run([m.pick, m.tap(7, 1)]).c, stale = scene(MAP, chosen.now);
    const sent = run([() => ({ kind: 'go', scene: stale }), () => ({ kind: 'go', scene: stale })], chosen);
    expect(sent.fx).toEqual([{ kind: 'move', to: place(6, 0), dash: false }]);
    expect([sent.c.now.kind, sent.c.held && sent.c.held.at]).toEqual(['none', 'sent']);
    const there = on(after(place(6, 0)));
    const waited = run([seen(true, null), m.drawn], sent.c);
    expect([waited.fx, waited.c.held && waited.c.held.at]).toEqual([[], 'sent']);
    const used = run([seen(false), there.drawn, there.drawn, there.drawn], waited.c);
    expect(used.fx).toEqual([{ kind: 'along', id: id('@'), tiles: [place(4, 1), place(5, 1), place(6, 0)] }, { kind: 'use', ability: STRIKE, aim: id('g'), at: place(7, 1) }]);
    expect([used.c.now, used.c.held]).toEqual([{ kind: 'none' }, null]);
  });

  test('a tap on another tile of the walk from which the strike still reaches moves the end there; a tile that does not reach says so and keeps the choice', () => {
    const moved = run([m.pick, m.tap(7, 1), m.tap(6, 2)]);
    expect(moved.c.now).toEqual({ kind: 'reach', ability: STRIKE, target: id('g'), to: place(6, 2) });
    const f = scene(MAP, moved.c.now).focus;
    expect(f.kind === 'reach' && f.path ? f.path.tiles.at(-1) : null).toEqual(place(6, 2));
    const kept = run([m.tap(4, 1)], moved.c);
    expect([kept.c.now, kept.fx]).toEqual([moved.c.now, [{ kind: 'refuse', words: REACH_WORDS.noReach('strike', 'g') }]]);
  });

  test('the held use is dropped, with why, when the walk was refused, the turn moved on, a dodge opened, or the foe went out of reach', () => {
    const sent = run([m.pick, m.tap(7, 1), m.go]).c;
    expect(run([seen(false), m.drawn], sent).fx.filter(f => f.kind === 'dropped')).toEqual([{ kind: 'dropped', words: HELD_WORDS.walk('strike') }]);
    expect(run([seen(false, null)], sent).fx).toEqual([{ kind: 'along', id: id('@'), tiles: [place(4, 1), place(5, 1), place(6, 0)] }, { kind: 'dropped', words: HELD_WORDS.turn('strike') }]);
    const dodged = run([() => ({ kind: 'seen', actor: null, kit: KIT, waiting: false, dodge: { n: 1, auto: place(6, 0) } })], sent);
    expect(dodged.fx).toEqual([{ kind: 'dropped', words: HELD_WORDS.turn('strike') }]);
    const gone = on(after(place(6, 0), place(9, 1)));
    const far = run([seen(false), gone.drawn, gone.drawn], sent);
    expect([far.fx.filter(f => f.kind === 'use' || f.kind === 'dropped'), far.c.held]).toEqual([[{ kind: 'dropped', words: HELD_WORDS.reach('strike', 'g') }], null]);
  });

  test('once the free walk is taken (or the hunter is rooted) a foe out of reach is refused as before, and Move, then Strike, then Use still works', () => {
    const walked: Drawn = { grid: MAP.grid, bodies: [body('@', 'party', 3, 1, { stride: 0, dash: 3, mine: true }), body('g', 'foe', 7, 1)] }, w = on(walked);
    expect(run([w.pick, w.tap(7, 1)]).fx).toEqual([{ kind: 'refuse', words: REACH_WORDS.range }]);
    const near = on(after(place(6, 1)));
    expect(run([near.pick, near.tap(7, 1), near.go]).fx).toEqual([{ kind: 'use', ability: STRIKE, aim: id('g'), at: place(7, 1) }]);
  });
});

describe('dodge picker on the map', () => {
  const MAP = draw([
    '..........',
    '...@...g..',
    '..........',
  ], { stride: 3, dash: 6 });
  const DODGE: MapDodge = {
    n: 1, who: id('@'), mode: 'out', ability: 'Blast', reach: tiles(2), left: tiles(6), max: tiles(6),
    tiles: [
      { place: place(3, 1), steps: tiles(0), avoid: 'caught' },
      { place: place(2, 1), steps: tiles(1), avoid: 'ring' },
      { place: place(1, 1), steps: tiles(2), avoid: 'out' },
      { place: place(2, 0), steps: tiles(1), avoid: 'out' },
      { place: place(2, 2), steps: tiles(1), avoid: 'out' },
    ],
    auto: place(1, 1),
    hit: [place(3, 1)], ring: [place(2, 1), place(4, 1)],
  };
  const RING_DODGE: MapDodge = {
    n: 2, who: id('@'), mode: 'ring', ability: 'Blast', reach: tiles(1), left: tiles(4), max: tiles(6),
    tiles: [
      { place: place(3, 1), steps: tiles(0), avoid: 'ring' },
      { place: place(2, 1), steps: tiles(1), avoid: 'ring' },
    ],
    auto: place(3, 1),
    hit: [place(4, 1)], ring: [place(3, 1), place(2, 1)],
  };
  const dodgeScene = (d: MapDodge, sel: Selection, extra: Partial<Parameters<typeof mapScene>[0]> = {}): MapScene =>
    mapScene({ bodies: MAP.bodies, grid: MAP.grid, currentId: id('g'), actor: null, dodge: d, ...extra }, sel, RULES);

  test('mapScene anchors between the dodger and picked tile, draws the walk path, reports steps/avoid/staying, and hides avoid for unlit or hidden attackers', () => {
    const s = dodgeScene(DODGE, { kind: 'dodge', to: place(1, 1) });
    expect(s.anchor).toEqual(place(2, 1));
    expect(s.focus).toEqual({
      kind: 'dodge', n: 1, who: id('@'), mode: 'out', ability: 'Blast',
      reach: tiles(2), left: tiles(6), max: tiles(6),
      tiles: DODGE.tiles.map(t => t.place), picked: place(1, 1),
      steps: tiles(2), avoid: 'out', path: [place(2, 1), place(1, 1)],
      hit: DODGE.hit, ring: DODGE.ring, staying: false,
    });
    expect(s.shades.map(x => x.kind)).toEqual(['ring', 'splash', 'stride', 'way']);
    // Tapping own token selects staying put with 0 steps and empty path
    const stay = dodgeScene(DODGE, { kind: 'dodge', to: place(3, 1) });
    expect(stay.focus.kind === 'dodge' && [stay.focus.staying, stay.focus.steps, stay.focus.avoid, stay.focus.path]).toEqual([true, tiles(0), 'caught', []]);
    // Ring mode staying vs stepping
    const rs = dodgeScene(RING_DODGE, { kind: 'dodge', to: place(3, 1) });
    expect(rs.focus.kind === 'dodge' && [rs.focus.staying, rs.focus.avoid]).toEqual([true, 'ring']);
    const rsMoved = dodgeScene(RING_DODGE, { kind: 'dodge', to: place(2, 1) });
    expect(rsMoved.focus.kind === 'dodge' && [rsMoved.focus.staying, rsMoved.focus.steps, rsMoved.focus.avoid]).toEqual([false, tiles(1), 'ring']);

    // Unlit fogged tile on a player map gets avoid: null (never claims "Clear of attack" over an unlit blast tile), while a lit tile keeps avoid
    const lit = new Set<number>([1 * 10 + 3, 1 * 10 + 2]); // (3,1) and (2,1) are lit; (1,1) is unlit
    const fogUnlit = dodgeScene(DODGE, { kind: 'dodge', to: place(1, 1) }, { sight: { lit, known: lit, gm: false } });
    expect(fogUnlit.focus.kind === 'dodge' && fogUnlit.focus.avoid).toBeNull();
    const fogLit = dodgeScene(DODGE, { kind: 'dodge', to: place(2, 1) }, { sight: { lit, known: lit, gm: false } });
    expect(fogLit.focus.kind === 'dodge' && fogLit.focus.avoid).toBe('ring');
    // On GM view, avoid stays known even over fog
    const fogGm = dodgeScene(DODGE, { kind: 'dodge', to: place(1, 1) }, { sight: { lit, known: lit, gm: true } });
    expect(fogGm.focus.kind === 'dodge' && fogGm.focus.avoid).toBe('out');
    // Hidden attacker (empty hit and ring) always sets avoid: null even on lit tiles
    const hiddenAttacker = dodgeScene({ ...DODGE, ability: null, hit: [], ring: [] }, { kind: 'dodge', to: place(1, 1) });
    expect(hiddenAttacker.focus.kind === 'dodge' && hiddenAttacker.focus.avoid).toBeNull();
  });

  test('one-tap default confirm and two-tap alternate pick send dodge; off-tile, cancel, double, pick, pass are ignored', () => {
    const opened = choose(NO_CHOICE, { kind: 'seen', actor: null, kit: null, waiting: false, dodge: { n: 1, auto: place(1, 1) } }).choice;
    expect(opened.now).toEqual({ kind: 'dodge', n: 1, to: place(1, 1) });
    // one-tap confirm sends the default nearest tile
    const s1 = dodgeScene(DODGE, opened.now);
    const oneTap = choose(opened, { kind: 'go', scene: s1 });
    expect(oneTap.fx).toEqual([{ kind: 'dodge', to: place(1, 1) }]);
    expect(oneTap.choice.now).toEqual({ kind: 'none' });
    expect(oneTap.choice.dodgeSent).toBe(1);

    // tapping an alternate tile updates picked; tapping own token picks stay; tapping off offered tiles keeps dodge open; cancel/double/pick/pass do nothing
    const alt = choose(opened, { kind: 'tap', scene: s1, at: place(2, 2) });
    expect(alt.choice.now).toEqual({ kind: 'dodge', n: 1, to: place(2, 2) });
    const stayTap = choose(alt.choice, { kind: 'tap', scene: dodgeScene(DODGE, alt.choice.now), at: place(3, 1) });
    expect(stayTap.choice.now).toEqual({ kind: 'dodge', n: 1, to: place(3, 1) });
    const s2 = dodgeScene(DODGE, alt.choice.now);
    expect(choose(alt.choice, { kind: 'tap', scene: s2, at: place(9, 2) }).choice.now).toEqual({ kind: 'dodge', n: 1, to: place(2, 2) });
    expect(choose(alt.choice, { kind: 'cancel' }).choice.now).toEqual({ kind: 'dodge', n: 1, to: place(2, 2) });
    expect(choose(alt.choice, { kind: 'double' }).choice.now).toEqual({ kind: 'dodge', n: 1, to: place(2, 2) });
    expect(choose(alt.choice, { kind: 'pick', scene: s2, ability: STRIKE }).choice.now).toEqual({ kind: 'dodge', n: 1, to: place(2, 2) });
    expect(choose(alt.choice, { kind: 'pass', scene: s2 }).choice.now).toEqual({ kind: 'dodge', n: 1, to: place(2, 2) });
    // tapping a body not on an offered tile opens its card without cancelling dodge
    const bodyTap = choose(alt.choice, { kind: 'tap', scene: s2, at: place(7, 1) });
    expect(bodyTap.fx).toEqual([{ kind: 'card', id: id('g') }]);
    expect(bodyTap.choice.now).toEqual({ kind: 'dodge', n: 1, to: place(2, 2) });
    // confirm sends the alternate tile
    expect(choose(alt.choice, { kind: 'go', scene: s2 }).fx).toEqual([{ kind: 'dodge', to: place(2, 2) }]);
  });

  test('dodgeSent suppresses reopen while waiting and reopens cleanly on refusal', () => {
    const opened = choose(NO_CHOICE, { kind: 'seen', actor: null, kit: null, waiting: false, dodge: { n: 1, auto: place(1, 1) } }).choice;
    const sent = choose(opened, { kind: 'go', scene: dodgeScene(DODGE, opened.now) }).choice;
    // while waiting on the GM, seen keeps choice closed
    const waiting = choose(sent, { kind: 'seen', actor: null, kit: null, waiting: true, dodge: { n: 1, auto: place(1, 1) } }).choice;
    expect(waiting.now).toEqual({ kind: 'none' });
    expect(waiting.dodgeSent).toBe(1);
    // once waiting clears with the same dodge still open (refusal), picker reopens at auto
    const reopened = choose(waiting, { kind: 'seen', actor: null, kit: null, waiting: false, dodge: { n: 1, auto: place(1, 1) } }).choice;
    expect(reopened.now).toEqual({ kind: 'dodge', n: 1, to: place(1, 1) });
    expect(reopened.dodgeSent).toBeNull();
  });

  test('docDodge derives offered tiles from doc grid and rows, and fightDodge returns null when no dodge is open', () => {
    const baseRow = { key: null, at: tick(0), speed: 100, statuses: [], shield: null, shieldLeft: null, channel: null, taunt: null, icon: null, band: 'healthy', life: { at: 'up' } } as const;
    const doc = {
      ended: false, grid: { w: 6, h: 4, tiles: '.'.repeat(24), lit: null },
      rows: [
        { ...baseRow, id: id('@'), name: 'Hero', side: 'party', place: { x: 1, y: 1 }, kind: 'hunter', hp: 20, hpMax: 20, stride: 3, move: 6 },
        { ...baseRow, id: id('g'), name: 'Goblin', side: 'foe', place: { x: 2, y: 1 }, kind: 'monster', intent: null, stagger: null, suggest: null },
      ],
      dodge: { n: 3, who: id('@'), by: id('g'), ability: 'Blast', mode: 'out', reach: 1, left: 4, auto: place(0, 0), hit: '7+1', ring: '6+1' },
    } as unknown as Extract<FightDoc, { ended: false }>;
    const decoded = docDodge(doc)!;
    expect(decoded.n).toBe(3);
    expect(decoded.who).toBe(id('@'));
    expect(decoded.reach).toBe(tiles(1));
    expect(decoded.left).toBe(tiles(4));
    expect(decoded.max).toBe(tiles(6));
    expect(decoded.auto).toEqual(place(0, 0));
    expect(decoded.hit).toEqual([place(1, 1)]);
    expect(decoded.ring).toEqual([place(0, 1)]);
    // Goblin at (2,1) is excluded; staying at (1,1) is included at 0 steps; (0,0) is out at 1 step
    expect(decoded.tiles.some(t => same(t.place, place(2, 1)))).toBe(false);
    expect(decoded.tiles).toContainEqual({ place: place(1, 1), steps: tiles(0), avoid: 'caught' });
    expect(decoded.tiles).toContainEqual({ place: place(0, 0), steps: tiles(1), avoid: 'out' });
    expect(docDodge({ ended: false, rows: [], grid: { w: 6, h: 4, tiles: '.'.repeat(24), lit: null } } as unknown as Extract<FightDoc, { ended: false }>)).toBeNull();
    const origin: Origin = { kind: 'hunter', build: { stats: baseStats(RULES.fight), level: 1, gear: kitGear('light', RULES), perks: {} } };
    const hpMax = modified(origin, [], RULES).sheet.hpMax;
    const row = (rId: string, name: string, side: Side, at: Place): NewRow => ({
      id: id(rId), name, side, ...lifeAt(side === 'party' ? 'hunter' : 'monster', hpMax), origin, tier: 0, place: at, mana: 0, fatigue: 0, shield: null, stagger: null,
      channel: null, threat: side === 'foe' ? {} : null, statuses: [], readyAt: {}, abilities: [STRIKE], intent: null,
      holder: side === 'party' ? { kind: 'local', hunterId: hunterId(rId) } : null, xp: 0, mythic: null,
    } as NewRow);
    const f0 = reduce(null, { type: 'add', fightId: fightId('f1'), rows: [row('h1', 'A', 'party', place(1, 1)), row('m1', 'G', 'foe', place(3, 1))], openings: [] }, { rules: RULES }).fight!;
    const f1 = reduce(f0, { type: 'start', openings: [{ id: id('h1'), d20: 10, tie: 1 }, { id: id('m1'), d20: 5, tie: 2 }] }, { rules: RULES }).fight!;
    expect(fightDodge(f1, RULES)).toBeNull();
  });
});

describe('multi-tile footprints on the map (unit 8b)', () => {
  const mkBody = (overrides: Partial<MapBody> & { id: CombatantId; place: Place }): MapBody => ({
    side: 'foe', kind: 'monster', down: false, name: 'Gate Troll',
    ring: { share: 1, band: 'healthy' }, statuses: false, mine: false,
    stride: tiles(4), dash: tiles(8), bars: null,
    extras: { shield: null, shieldHp: null, stagger: null, channel: null, taunted: false, reacted: false },
    aim: null, summon: null, unseen: false, word: null, icon: null, figure: null, figureColor: null, pack: true,
    ...overrides,
  });

  test('topMarginOf accounts for row-0 and row-1 tall 3x3 overhang', () => {
    expect(topMarginOf([{ place: place(3, 0), figure: 'enemy-kamish' }])).toBe(60);
    expect(topMarginOf([{ place: place(3, 1), figure: 'enemy-kamish' }])).toBe(20);
    expect(topMarginOf([{ place: place(3, 2), figure: 'enemy-kamish' }])).toBe(20);
    expect(topMarginOf([{ place: place(3, 1), figure: 'hunter-necromancer' }])).toBe(20);
  });

  test('tapTile keeps covered tile under finger and falls back to anchor for overhanging hits', () => {
    const grid = openGrid(12, 10);
    const troll = mkBody({ id: id('troll'), place: place(4, 3), foot: { w: 2, h: 2 } });
    const kamish = mkBody({ id: id('kamish'), place: place(7, 3), foot: { w: 3, h: 3 }, name: 'Kamish' });
    const scene = mapScene({ bodies: [troll, kamish], grid, currentId: null, actor: null }, { kind: 'none' }, RULES);
    expect(tapTile(scene, id('troll'), place(5, 4))).toEqual(place(5, 4));
    expect(tapTile(scene, id('kamish'), place(9, 5))).toEqual(place(9, 5));
    // Overhanging head click outside footprint falls back to top-left anchor so the monster is still selected.
    expect(tapTile(scene, id('kamish'), place(8, 2))).toEqual(place(7, 3));
    expect(tapTile(scene, id('kamish'), null)).toEqual(place(7, 3));
    expect(tapTile(scene, null, place(1, 1))).toEqual(place(1, 1));
  });

  test('dropPlace snaps by footprint center and clamps to grid edges', () => {
    const grid = openGrid(10, 8);
    // 1x1: tile (2, 3) spans [80..120) x [120..160)
    expect(dropPlace(undefined, { x: 100, y: 140 }, grid)).toEqual(place(2, 3));
    expect(dropPlace(undefined, { x: -50, y: 500 }, grid)).toEqual(place(0, 7));
    // 2x2: at (2, 2), center is (3 * 40, 3 * 40) = (120, 120)
    expect(dropPlace({ w: 2, h: 2 }, { x: 120, y: 120 }, grid)).toEqual(place(2, 2));
    expect(dropPlace({ w: 2, h: 2 }, { x: 160, y: 120 }, grid)).toEqual(place(3, 2));
    // Clamped inside [0, 8] x [0, 6]
    expect(dropPlace({ w: 2, h: 2 }, { x: 10, y: 10 }, grid)).toEqual(place(0, 0));
    expect(dropPlace({ w: 2, h: 2 }, { x: 500, y: 400 }, grid)).toEqual(place(8, 6));
    // 3x3: at (2, 2), center is (3.5 * 40, 3.5 * 40) = (140, 140); clamped inside [0, 7] x [0, 5]
    expect(dropPlace({ w: 3, h: 3 }, { x: 140, y: 140 }, grid)).toEqual(place(2, 2));
    expect(dropPlace({ w: 3, h: 3 }, { x: 480, y: 400 }, grid)).toEqual(place(7, 5));
  });

  test('canDropAt checks terrain, other bodies, dead hunters, dead monsters, and allows shifting onto own tiles', () => {
    const tilesArr = Array.from({ length: 10 * 8 }, () => 'floor' as Terrain);
    tilesArr[3 * 10 + 6] = 'wall';
    const grid: Grid = { w: 10, h: 8, tiles: tilesArr };
    const troll = mkBody({ id: id('troll'), place: place(2, 2), foot: { w: 2, h: 2 } });
    const hero = mkBody({ id: id('hero'), side: 'party', kind: 'hunter', place: place(0, 2), name: 'Kai', pack: false });
    const deadHero = mkBody({ id: id('deadH'), side: 'party', kind: 'hunter', place: place(0, 5), down: true, name: 'Vex', pack: false });
    const deadFoe = mkBody({ id: id('deadM'), side: 'foe', kind: 'monster', place: place(5, 5), down: true, name: 'Rat' });
    const scene = mapScene({ bodies: [troll, hero, deadHero, deadFoe], grid, currentId: null, actor: null }, { kind: 'none' }, RULES);
    // 1-tile shift right overlapping own old tiles (3,2)-(3,3) is valid
    expect(canDropAt(scene, id('troll'), place(3, 2))).toBe(true);
    // Overlapping wall at (6, 3) is invalid
    expect(canDropAt(scene, id('troll'), place(5, 2))).toBe(false);
    // Overlapping live hero at (0, 2) is invalid
    expect(canDropAt(scene, id('troll'), place(0, 2))).toBe(false);
    // Overlapping dead hunter at (0, 5) is invalid
    expect(canDropAt(scene, id('troll'), place(0, 4))).toBe(false);
    // Overlapping dead monster corpse (not onMap / not blocking) at (5, 5) is valid
    expect(canDropAt(scene, id('troll'), place(4, 4))).toBe(true);
  });

  test('platesOf spans footprint columns and rejects strips overlapping any covered tile of a large body', () => {
    const grid = openGrid(10, 8);
    const troll = mkBody({ id: id('troll'), place: place(3, 2), foot: { w: 2, h: 2 }, name: 'Gate Troll' });
    // Put a hunter directly below troll's right column at (4, 4): blocks troll's below strip (row 4, x 3..4)
    const blocker = mkBody({ id: id('hero'), side: 'party', kind: 'hunter', place: place(4, 4), name: 'Kai', pack: false });
    const p1 = platesOf([troll, blocker], grid, []);
    expect(p1.get(id('troll'))?.side).toBe('above');
    // Put a hunter directly above troll's right column at (4, 1): its below strip (row 2, x=4) hits troll's covered tile (4,2)
    const above = mkBody({ id: id('above'), side: 'party', kind: 'hunter', place: place(4, 1), name: 'Lina', pack: false });
    const p2 = platesOf([troll, above], grid, []);
    expect(p2.get(id('above'))?.side).toBe('above');
  });

  test('tap on non-top-left tile selects large monster, melee targets via aimTile, place blast hits from far side, and frame includes footprint', () => {
    const grid = openGrid(12, 10);
    const hero = mkBody({ id: id('hero'), side: 'party', kind: 'hunter', place: place(8, 4), name: 'Kai', pack: false, mine: true, stride: tiles(4), dash: tiles(8) });
    const troll = mkBody({ id: id('troll'), place: place(1, 2), foot: { w: 2, h: 2 }, name: 'Gate Troll' });
    const kamish = mkBody({ id: id('kamish'), place: place(5, 3), foot: { w: 3, h: 3 }, name: 'Kamish' });
    // Hero at (8,4) is adjacent to Kamish's right edge (7,4) even though Kamish's top-left is (5,3) (3 tiles away).
    const sceneIdle = mapScene({ bodies: [hero, troll, kamish], grid, currentId: id('hero'), actor: id('hero') }, { kind: 'none' }, RULES);
    // Frame includes Kamish's right/bottom covered tiles (7, 5)
    expect(sceneIdle.frame.x1).toBeGreaterThanOrEqual(8);
    expect(sceneIdle.frame.y1).toBeGreaterThanOrEqual(5);
    // Tapping bottom-right covered tile of 2x2 troll (2,3) and 3x3 kamish (7,5) opens their card
    expect(tapOn(sceneIdle, place(2, 3))).toEqual({ kind: 'card', id: id('troll') });
    expect(tapOn(sceneIdle, place(7, 5))).toEqual({ kind: 'card', id: id('kamish') });

    // Melee strike (range 1) aimed by tapping Kamish's far top-left (5, 3) still targets Kamish via aimTile (7, 4)
    const melee = STRIKE;
    const sceneMelee = mapScene({ bodies: [hero, troll, kamish], grid, currentId: id('hero'), actor: id('hero') }, { kind: 'aim', ability: melee, at: null }, RULES);
    expect(sceneMelee.focus.kind === 'aim' && sceneMelee.focus.targets).toContain(id('kamish'));
    expect(tapOn(sceneMelee, place(5, 3))).toEqual({ kind: 'aimAt', at: place(5, 3) });
    const aimedMelee = mapScene({ bodies: [hero, troll, kamish], grid, currentId: id('hero'), actor: id('hero') }, { kind: 'aim', ability: melee, at: place(5, 3) }, RULES);
    expect(aimedMelee.focus.kind === 'aim' && aimedMelee.focus.aim?.ok).toBe(true);
    expect(aimedMelee.focus.kind === 'aim' && aimedMelee.focus.aim?.send).toBe(id('kamish'));
    expect(aimedMelee.focus.kind === 'aim' && aimedMelee.focus.aim?.hit).toContain(id('kamish'));

    // Place-aimed blast (range 2) from hero at (8,4) aimed at Kamish's near covered tile (7,4) is in range and hits Kamish
    const blastAb = ability('blast', 'bl', { aim: 'place', range: tiles(2), shape: { kind: 'radius', radius: tiles(1), ring: null } });
    const aimedPlace = mapScene({ bodies: [hero, troll, kamish], grid, currentId: id('hero'), actor: id('hero') }, { kind: 'aim', ability: blastAb, at: place(7, 4) }, RULES);
    expect(aimedPlace.focus.kind === 'aim' && aimedPlace.focus.aim?.ok).toBe(true);
    expect(aimedPlace.focus.kind === 'aim' && aimedPlace.focus.aim?.send).toEqual(place(7, 4));
    expect(aimedPlace.focus.kind === 'aim' && aimedPlace.focus.aim?.hit).toContain(id('kamish'));
  });

  test('large actor move shades union its footprint, tapping own non-top-left tile opens card, tapping covered empty tile picks move anchor', () => {
    const grid = openGrid(10, 8);
    const troll = mkBody({ id: id('troll'), place: place(3, 3), foot: { w: 2, h: 2 }, stride: tiles(2), dash: tiles(4) });
    const scene = mapScene({ bodies: [troll], grid, currentId: id('troll'), actor: id('troll') }, { kind: 'none' }, RULES);
    // Own non-top-left tile (4, 3) opens card instead of triggering a 1-tile shift
    expect(tapOn(scene, place(4, 3))).toEqual({ kind: 'card', id: id('troll') });
    // Empty tile (6, 3) is inside the stride footprint of anchor (5, 3) and must prefer stride over dash anchor (6, 3)
    expect(tapOn(scene, place(6, 3))).toEqual({ kind: 'moveTo', to: place(5, 3) });
    // Empty tile (8, 3) is outside stride and not a direct anchor, covered by dash anchor (7, 3)
    expect(tapOn(scene, place(8, 3))).toEqual({ kind: 'moveTo', to: place(7, 3) });
    // Anchor on scene is footprint center (3.5, 3.5)
    expect(scene.anchor).toEqual(place(3.5, 3.5));
  });
});

describe('1-slot buffer aiming and optimistic pending hints on the map', () => {
  const MAP = draw([
    '..........',
    '...@...g..',
    '..........',
  ], { stride: 3, dash: 6 });

  test('while a free walk to (6,1) is in flight, picking Strike aims from (6,1), lets the player queue on g at (7,1), and preserves aim if the confirming doc keeps the turn', () => {
    const buf = { by: id('@'), to: place(6, 1) };
    const pending = { ghost: { by: id('@'), to: place(6, 1) }, target: null };
    // Start with the free walk sent
    const c0 = choose(NO_CHOICE, { kind: 'seen', actor: id('@'), kit: [STRIKE], waiting: false }).choice;
    const pickedTile = choose(c0, { kind: 'tap', scene: mapScene({ bodies: MAP.bodies, grid: MAP.grid, currentId: id('@'), actor: id('@') }, c0.now, RULES), at: place(6, 1) }).choice;
    const moved = choose(pickedTile, { kind: 'go', scene: mapScene({ bodies: MAP.bodies, grid: MAP.grid, currentId: id('@'), actor: id('@') }, pickedTile.now, RULES) });
    expect(moved.fx).toEqual([{ kind: 'move', to: place(6, 1), dash: false }]);

    // Now waiting on the GM with buffer active at (6, 1)
    const waiting = choose(moved.choice, { kind: 'seen', actor: null, kit: [STRIKE], waiting: true, buffer: true }).choice;
    const sWait = mapScene({ bodies: MAP.bodies, grid: MAP.grid, currentId: id('@'), actor: null, buffer: buf, pending, sent: waiting.sent }, waiting.now, RULES);
    expect(sWait.buffer).toEqual(buf);
    expect(sWait.pending).toEqual(pending);
    expect(sWait.focus).toEqual({ kind: 'none' });

    // Pick Strike while waiting: allowed in buffer mode; reach and targets are projected from (6, 1) so g at (7, 1) is hittable
    const picked = choose(waiting, { kind: 'pick', scene: sWait, ability: STRIKE });
    expect(picked.fx).toEqual([]);
    expect(picked.choice.now).toEqual({ kind: 'aim', ability: STRIKE, at: null });
    const sPick = mapScene({ bodies: MAP.bodies, grid: MAP.grid, currentId: id('@'), actor: null, buffer: buf, pending, sent: picked.choice.sent }, picked.choice.now, RULES);
    expect(sPick.focus.kind === 'aim' && sPick.focus.targets).toEqual([id('g')]);

    // Tap g at (7, 1) and confirm: emits `queue` (never `use`), keeps `sent` path intact
    const aimed = choose(picked.choice, { kind: 'tap', scene: sPick, at: place(7, 1) }).choice;
    const sAimed = mapScene({ bodies: MAP.bodies, grid: MAP.grid, currentId: id('@'), actor: null, buffer: buf, pending, sent: aimed.sent }, aimed.now, RULES);
    expect(sAimed.focus.kind === 'aim' && sAimed.focus.aim?.ok).toBe(true);
    const queued = choose(aimed, { kind: 'go', scene: sAimed });
    expect(queued.fx).toEqual([{ kind: 'queue', ability: STRIKE, aim: id('g'), at: place(7, 1) }]);
    expect(queued.choice.now).toEqual({ kind: 'none' });
    expect(queued.choice.sent).toEqual(moved.choice.sent);

    // If the confirming doc lands BEFORE the player tapped Queue, the in-progress aim stays open when the turn is still theirs
    const kept = choose(aimed, { kind: 'seen', actor: id('@'), kit: [STRIKE], waiting: false, buffer: false });
    expect(kept.choice.now).toEqual(aimed.now);
    expect(kept.choice.actor).toBe(id('@'));

    // If instead the turn moved on when the doc landed, the buffered aim clears cleanly
    const lost = choose(aimed, { kind: 'seen', actor: null, kit: [STRIKE], waiting: false, buffer: false });
    expect(lost.choice.now).toEqual({ kind: 'none' });
  });
});

describe('F10 shield HP in Extras and token tooltips', () => {
  test('a 150 shield on 100 max HP sets extras.shieldHp to 150 where HP is visible and shows Shield 150, while monsters in docBodies keep shieldHp null', () => {
    const grid = openGrid(8, 8);
    const origin: Origin = { kind: 'hunter', build: { stats: baseStats(RULES.fight), level: 1, gear: kitGear('light', RULES), perks: {} } };
    const mkRow = (rId: string, name: string, side: Side, at: Place, shieldAmt: number): NewRow => ({
      id: id(rId), name, side, ...lifeAt(side === 'party' ? 'hunter' : 'monster', 100), origin, tier: 0, place: at, mana: 0, fatigue: 0,
      shield: { amount: shieldAmt, until: tick(5000) }, stagger: null, channel: null,
      threat: side === 'foe' ? {} : null, statuses: [], readyAt: {}, abilities: [STRIKE], intent: null,
      holder: side === 'party' ? { kind: 'local', hunterId: hunterId(rId) } : null, xp: 0, mythic: null,
    } as NewRow);
    const f0 = reduce(null, { type: 'add', fightId: fightId('f-sh'), rows: [mkRow('h1', 'Aria', 'party', place(2, 2), 150), mkRow('m1', 'Goblin', 'foe', place(5, 2), 150)], openings: [] }, { rules: RULES }).fight!;
    const f1 = reduce(f0, { type: 'start', openings: [{ id: id('h1'), d20: 20, tie: 0 }, { id: id('m1'), d20: 5, tie: 0 }] }, { rules: RULES }).fight!;
    if (f1.phase !== 'running') throw new Error('expected running');
    const f100 = {
      ...f1,
      rows: f1.rows.map(r => ({ ...r, sheet: { ...r.sheet, hpMax: 100 }, life: { at: 'up' as const, hp: 100 }, shield: { amount: 150, until: tick(5000) } })),
    };

    const gmBodies = fightBodies(f100, RULES, () => true, EVERYTHING);
    const gmScene = mapScene({ bodies: gmBodies, grid, currentId: id('h1'), actor: id('h1') }, { kind: 'none' }, RULES);
    const gmAria = gmScene.tokens.find(t => t.id === id('h1'))!;
    expect(gmAria.extras.shield).toBe(1);
    expect(gmAria.extras.shieldHp).toBe(150);
    expect(tokenTipData(gmAria).lines).toContain('Shield 150');

    const doc = fightDoc(f100, RULES, { by: 'd1' as DeviceId, at: '2026-12-09T00:00:00Z', was: null, keyOf: () => null });
    if (!doc || doc.ended) throw new Error('expected live doc');
    const plBodies = docBodies(doc.rows, r => r.id === id('h1'), grid);
    const plScene = mapScene({ bodies: plBodies, grid, currentId: id('h1'), actor: id('h1') }, { kind: 'none' }, RULES);
    const plAria = plScene.tokens.find(t => t.id === id('h1'))!;
    const plGoblin = plScene.tokens.find(t => t.id === id('m1'))!;
    expect(plAria.extras.shield).toBe(1);
    expect(plAria.extras.shieldHp).toBe(150);
    expect(tokenTipData(plAria).lines).toContain('Shield 150');
    expect(plGoblin.extras.shield).toBe(1);
    expect(plGoblin.extras.shieldHp).toBeNull();
    expect(tokenTipData(plGoblin).lines).toContain('Shielded');
    expect(tokenTipData(plGoblin).lines.join(' ')).not.toContain('150');
  });
});

describe('MT-1 focusOnlyChange and zone label staleness', () => {
  test('focusOnlyChange is true when token ids and zone label places match, and false when picking an ability moves a zone label', () => {
    const grid = openGrid(8, 8);
    const aria: MapBody = {
      id: id('c1'), side: 'party', kind: 'hunter', place: place(3, 2), down: false, name: 'Aria Vance',
      ring: { share: 1, band: null }, statuses: false, mine: true, stride: tiles(3), dash: tiles(5),
      bars: { hp: [100, 100], mana: [50, 50], fatigue: [0, 100] },
      extras: { shield: null, shieldHp: null, stagger: null, channel: null, taunted: false, reacted: false },
      aim: null, summon: null, unseen: false, word: null, icon: null, pack: false,
    };
    const selfAb: Ability = { ...abilityOf('support', { id: abilityId('ward'), name: 'Ward' }, RULES), aim: 'self' };
    const nearZone = [{ id: zoneId('z1'), name: 'Poison Cloud', tone: 'harm' as const, tiles: [place(4, 3), place(5, 3)], left: 2, anchor: null }];
    const farZone = [{ id: zoneId('z2'), name: 'Far Mist', tone: 'plain' as const, tiles: [place(0, 6), place(1, 6)], left: 2, anchor: null }];

    const farBefore = mapScene({ bodies: [aria], grid, currentId: aria.id, actor: aria.id, zones: farZone }, { kind: 'none' }, RULES);
    const farAfter = mapScene({ bodies: [aria], grid, currentId: aria.id, actor: aria.id, zones: farZone }, { kind: 'aim', ability: selfAb, at: aria.place }, RULES);
    expect(farBefore.zones[0]!.at).toEqual(farAfter.zones[0]!.at);
    expect(focusOnlyChange(farBefore, farAfter)).toBe(true);

    const nearBefore = mapScene({ bodies: [aria], grid, currentId: aria.id, actor: aria.id, zones: nearZone }, { kind: 'none' }, RULES);
    const nearAfter = mapScene({ bodies: [aria], grid, currentId: aria.id, actor: aria.id, zones: nearZone }, { kind: 'aim', ability: selfAb, at: aria.place }, RULES);
    expect(nearBefore.tokens[0]!.plate).toEqual({ side: 'below', text: 'Aria', span: 1 });
    expect(nearAfter.tokens[0]!.plate).toEqual({ side: 'below', text: 'Aria Vance', span: 3 });
    expect(nearBefore.zones[0]!.at).toEqual(place(4, 3));
    expect(nearAfter.zones[0]!.at).toEqual(place(5, 3));
    expect(focusOnlyChange(nearBefore, nearAfter)).toBe(false);

    const emptyScene = mapScene({ bodies: [], grid, currentId: null, actor: null, zones: farZone }, { kind: 'none' }, RULES);
    expect(focusOnlyChange(farBefore, emptyScene)).toBe(false);
  });
});
