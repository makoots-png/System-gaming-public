// maps.ts: a saved battle map, the GM's place to fight in (docs/agent-handoff/rw/design.md section 5.3). A map is its
// size, one terrain character a tile (space.ts `TERRAIN`), the zones that are always on it (lava, a burning brazier), the
// tiles each side starts on, how far the party sees, and whether the party's view has a fog. One parser, `parseBattleMap`,
// reads a map from the GM's library, a pack or the editor; a wrong field takes its default and only a map with no name is
// refused (the model is `parseItem`). A fight is made from a map by `fightMapOf` (the fight's `add` places rows on its
// starts); a fight with no map named is made from `openArena`, on the same path. A gate names a map by its id (`GateFields.mapId`).
import type { Rules } from '../rules.ts';
import { GRID_SIDE, place, terrainOfChar, tiles, TERRAIN } from '../combat/space.ts';
import type { Grid, Place, Side, Terrain } from '../combat/space.ts';
import type { Op } from '../combat/effect-ops.ts';
import { parseZone } from '../combat/fight-parse.ts';
import { MAX_ZONES, zoneId } from '../combat/zones.ts';
import type { Ground, Zone } from '../combat/zones.ts';
import type { Fog } from '../combat/fight-types.ts';
import { seedId } from '../ids.ts';
import type { MapId } from '../ids.ts';

export type { MapId };
export const mapId = (s: string): MapId => s as MapId;
/** The stable seed id for a shipped battle map (`seed:<slug>`). */
export const seedMapId = (slug: string): MapId => seedId<'mp'>(slug);
/** The shipped seed map id for Mission 1 (`Tidewall Cannery`). */
export const STARTER_MAP_ID: MapId = seedMapId('tidewall-cannery');

/** A map's zone: always on a fixed list of tiles (a map has no body to lay an aura around). */
export type MapZone = Zone & { readonly ground: Extract<Ground, { kind: 'tiles' }> };
/**
 * A saved map. `tiles`: one terrain character a tile, row by row from the top. `zones`: the zones always on it, each
 * owned by nobody and lasting until removed. `starts`: the tiles each side's combatants take, in order, before the
 * default lines. `sight`: how far the party sees, in tiles. `fog`: whether the party's view hides what it cannot see.
 */
export type BattleMap = {
  readonly id: MapId; readonly name: string; readonly w: number; readonly h: number; readonly tiles: string;
  readonly zones: readonly MapZone[]; readonly starts: { readonly party: readonly Place[]; readonly foe: readonly Place[] };
  readonly sight: number; readonly fog: boolean;
};

/**
 * The bounds of a map. 40 by 40 tiles (200 by 200 feet) is twice the default arena each way: a phone pans it, and its
 * tile text (1,600 characters) and the doc's fog line fit the room doc's cap (protocol.ts `DOC_MAX`). 4 by 4 is the
 * smallest room that holds a fight. 12 starts a side is the most a phone shows on one side.
 */
export const MAP_BOUNDS = { size: GRID_SIDE, name: 40, starts: 12, sight: [1, 128] } as const;
/** At most this many maps in the GM's library. */
export const MAX_MAPS = 50;

/**
 * The open arena: the rules' default grid (a GM's override of `fight.grid` included, kept to `GRID_SIDE`), all floor,
 * no zones, no fog. A fight with no map named is fought on it.
 */
export function openArena(R: Pick<Rules, 'fight'>): BattleMap {
  const side = (n: number): number => Number.isFinite(n) ? Math.max(GRID_SIDE[0], Math.min(GRID_SIDE[1], Math.round(n))) : GRID_SIDE[0];
  const w = side(R.fight.grid.w), h = side(R.fight.grid.h);
  return { id: mapId('open'), name: 'Open arena', w, h, tiles: TERRAIN.floor.char.repeat(w * h), zones: [], starts: { party: [], foe: [] }, sight: R.fight.sight, fog: false };
}

/**
 * Shipped tactical map for Mission 1 (`Tidewall Cannery Gate`): a 14 by 10 dock-and-cannery arena with west harbor
 * water pits (`_`), loading-bay walls and iron support pillars (`#`), crate cover (`o`), wet brine rough tiles (`~`),
 * a 4-tile `Spilled brine` slowing zone (`speed: -20%`), 6 party starts on the west dock, and 8 foe starts on the east
 * packing floor. Read through `parseBattleMap` by `starterBattleMap(R, id)`.
 */
export const TIDEWALL_CANNERY_MAP = {
  name: 'Tidewall Cannery',
  w: 14,
  h: 10,
  tiles: [
    '____##########',
    '__...#...o...#',
    '_..o.........#',
    '_....~..#....#',
    '_..o.~..o....#',
    '_....~.......#',
    '_..o.~..#....#',
    '_.......o....#',
    '__...#.......#',
    '____##########',
  ].join(''),
  fog: false,
  sight: 10,
  starts: {
    party: [
      { x: 2, y: 4 },
      { x: 2, y: 5 },
      { x: 2, y: 3 },
      { x: 2, y: 6 },
      { x: 1, y: 4 },
      { x: 1, y: 5 },
    ],
    foe: [
      { x: 9, y: 4 },
      { x: 9, y: 5 },
      { x: 10, y: 3 },
      { x: 10, y: 6 },
      { x: 11, y: 4 },
      { x: 10, y: 2 },
      { x: 10, y: 7 },
      { x: 11, y: 5 },
    ],
  },
  zones: [
    {
      id: 'brine',
      name: 'Spilled brine',
      ops: [{ op: 'speed', pct: -20 }],
      ground: {
        kind: 'tiles',
        tiles: [
          { x: 6, y: 4 },
          { x: 7, y: 4 },
          { x: 6, y: 5 },
          { x: 7, y: 5 },
        ],
      },
    },
  ],
} as const;

/** Parses the shipped `Tidewall Cannery` starter battle map under `id` (defaults to `seed:tidewall-cannery`). */
export function starterBattleMap(R: Rules, id: MapId = STARTER_MAP_ID): BattleMap {
  const parsed = parseBattleMap({ ...TIDEWALL_CANNERY_MAP, id }, R);
  if (!parsed) throw new Error('invalid starter battle map');
  return parsed;
}

/** One shipped example battle map shown in the Workshop (`Battle maps to copy`) and used by zero-prep gate templates. */
export type ExampleBattleMap = {
  readonly slug: string;
  readonly rank: string;
  readonly summary: string;
  readonly map: BattleMap;
};

type RawExampleMap = {
  readonly slug: string;
  readonly rank: string;
  readonly summary: string;
  readonly raw: Record<string, unknown>;
};

const pt = (x: number, y: number): { readonly x: number; readonly y: number } => ({ x, y });
const dice = (count: number, sides: number): { readonly kind: 'dice'; readonly count: number; readonly sides: number } => ({ kind: 'dice', count, sides });
const num = (value: number): { readonly kind: 'number'; readonly value: number } => ({ kind: 'number', value });
const poisonOps = [
  { op: 'damage', type: 'true', amount: dice(1, 4) },
  { op: 'stat', key: 'ctl', amount: num(-8) },
] as const;

const EXAMPLE_MAP_RAW: readonly RawExampleMap[] = [
  {
    slug: 'tidewall-cannery',
    rank: 'E-rank',
    summary: 'Harbor dock and cannery packing floor with crate cover.',
    raw: TIDEWALL_CANNERY_MAP,
  },
  {
    slug: 'drainage-culvert',
    rank: 'E-rank',
    summary: 'Twin sewer walkways, grated drains, stone piers, and a central crossing.',
    raw: {
      name: 'Drainage Culvert',
      w: 12,
      h: 10,
      tiles: [
        '############',
        '#..o....o..#',
        '#....~~....#',
        '#..._~~_...#',
        '#..o....o..#',
        '#..o....o..#',
        '#..._~~_...#',
        '#....~~....#',
        '#..o....o..#',
        '############',
      ].join(''),
      fog: false,
      sight: 10,
      starts: {
        party: [pt(1, 4), pt(1, 5), pt(2, 3), pt(2, 6), pt(1, 2), pt(1, 7)],
        foe: [pt(9, 4), pt(9, 1), pt(9, 7), pt(10, 4), pt(10, 5), pt(8, 3), pt(8, 6), pt(10, 2)],
      },
      zones: [
        {
          id: 'toxic-seep',
          name: 'Toxic seep',
          ops: poisonOps,
          ground: { kind: 'tiles', tiles: [pt(5, 2), pt(6, 2), pt(5, 3), pt(6, 3)] },
        },
      ],
    },
  },
  {
    slug: 'sunken-crypt',
    rank: 'E to D',
    summary: 'Sarcophagus walls and alcove pillars in low visibility.',
    raw: {
      name: 'Sunken Crypt',
      w: 12,
      h: 10,
      tiles: [
        '############',
        '#..o....o..#',
        '#..#....#..#',
        '#....o.....#',
        '#.....#....#',
        '#.....#....#',
        '#....o.....#',
        '#..#....#..#',
        '#..o....o..#',
        '############',
      ].join(''),
      fog: true,
      sight: 7,
      starts: {
        party: [pt(1, 4), pt(1, 5), pt(2, 3), pt(2, 6), pt(1, 3), pt(1, 6)],
        foe: [pt(9, 4), pt(9, 5), pt(10, 3), pt(10, 6), pt(9, 1), pt(9, 8), pt(10, 4), pt(10, 5)],
      },
      zones: [
        {
          id: 'chilling-mist',
          name: 'Chilling mist',
          ops: [{ op: 'speed', pct: -25 }],
          ground: { kind: 'tiles', tiles: [pt(4, 4), pt(5, 4), pt(4, 5), pt(5, 5)] },
        },
      ],
    },
  },
  {
    slug: 'flooded-subway',
    rank: 'E to D',
    summary: 'Two raised rail platforms with benches over flooded tracks.',
    raw: {
      name: 'Flooded Subway',
      w: 14,
      h: 10,
      tiles: [
        '##############',
        '#..o..#...o..#',
        '#.....o......#',
        '#~~~.~~~~.~~~#',
        '#~~~.~~~~.~~~#',
        '#~~~.~~~~.~~~#',
        '#~~~.~~~~.~~~#',
        '#......o.....#',
        '#..o...#..o..#',
        '##############',
      ].join(''),
      fog: false,
      sight: 10,
      starts: {
        party: [pt(1, 2), pt(2, 2), pt(1, 7), pt(2, 7), pt(1, 4), pt(1, 5)],
        foe: [pt(11, 4), pt(11, 2), pt(11, 7), pt(12, 2), pt(12, 7), pt(11, 5), pt(10, 2), pt(10, 7)],
      },
      zones: [
        {
          id: 'live-rail',
          name: 'Live rail',
          ops: [{ op: 'damage', type: 'arcane', amount: dice(1, 4) }],
          ground: { kind: 'tiles', tiles: [pt(5, 4), pt(6, 4), pt(7, 4), pt(8, 4)] },
        },
      ],
    },
  },
  {
    slug: 'chitin-burrows',
    rank: 'E to D',
    summary: 'Carved tunnel ribs, sticky ichor pockets, and egg-cluster cover.',
    raw: {
      name: 'Chitin Burrows',
      w: 14,
      h: 12,
      tiles: [
        '##############',
        '###...o....###',
        '##..#....#..##',
        '#..o..~~..o..#',
        '#....#~~#....#',
        '#..~......~..#',
        '#..~......~..#',
        '#....#~~#....#',
        '#..o..~~..o..#',
        '##..#....#..##',
        '###....o...###',
        '##############',
      ].join(''),
      fog: true,
      sight: 8,
      starts: {
        party: [pt(1, 5), pt(1, 6), pt(2, 4), pt(2, 7), pt(2, 5), pt(2, 6)],
        foe: [pt(11, 5), pt(11, 6), pt(12, 5), pt(12, 6), pt(11, 4), pt(11, 7), pt(10, 4), pt(10, 7)],
      },
      zones: [
        {
          id: 'acid-north',
          name: 'Acid pool',
          ops: poisonOps,
          ground: { kind: 'tiles', tiles: [pt(6, 3), pt(7, 3), pt(6, 4), pt(7, 4)] },
        },
        {
          id: 'acid-south',
          name: 'Acid pool',
          ops: poisonOps,
          ground: { kind: 'tiles', tiles: [pt(6, 7), pt(7, 7), pt(6, 8), pt(7, 8)] },
        },
      ],
    },
  },
  {
    slug: 'overgrown-courtyard',
    rank: 'D-rank',
    summary: 'Four stone planters around a cracked central fountain.',
    raw: {
      name: 'Overgrown Courtyard',
      w: 12,
      h: 12,
      tiles: [
        '############',
        '#....~~....#',
        '#.oo....oo.#',
        '#.o..~~..o.#',
        '#....~~....#',
        '#..~.__.~..#',
        '#..~.__.~..#',
        '#....~~....#',
        '#.o..~~..o.#',
        '#.oo....oo.#',
        '#....~~....#',
        '############',
      ].join(''),
      fog: false,
      sight: 10,
      starts: {
        party: [pt(1, 5), pt(1, 6), pt(2, 5), pt(2, 6), pt(1, 4), pt(1, 7)],
        foe: [pt(9, 5), pt(9, 6), pt(10, 5), pt(10, 6), pt(9, 4), pt(9, 7), pt(10, 4), pt(10, 7)],
      },
      zones: [],
    },
  },
  {
    slug: 'sunken-cistern',
    rank: 'D to C',
    summary: 'Wide stone causeway with cover columns over deep water and shallows.',
    raw: {
      name: 'Sunken Cistern',
      w: 14,
      h: 10,
      tiles: [
        '##############',
        '#..__~~~~__..#',
        '#..__~oo~__..#',
        '#..~......~..#',
        '#....o..o....#',
        '#....o..o....#',
        '#..~......~..#',
        '#..__~oo~__..#',
        '#..__~~~~__..#',
        '##############',
      ].join(''),
      fog: false,
      sight: 10,
      starts: {
        party: [pt(1, 4), pt(1, 5), pt(2, 4), pt(2, 5), pt(1, 3), pt(1, 6)],
        foe: [pt(11, 4), pt(11, 5), pt(12, 4), pt(12, 5), pt(11, 3), pt(11, 6), pt(12, 3), pt(12, 6)],
      },
      zones: [],
    },
  },
  {
    slug: 'frostbite-gorge',
    rank: 'C to B',
    summary: 'Ice walls, snowdrifts, and boulder cover across three lanes.',
    raw: {
      name: 'Frostbite Gorge',
      w: 14,
      h: 12,
      tiles: [
        '##############',
        '###...~~...###',
        '##..o.~~.o..##',
        '#....####....#',
        '#..~......~..#',
        '#..o......o..#',
        '#..o......o..#',
        '#..~......~..#',
        '#....####....#',
        '##..o.~~.o..##',
        '###...~~...###',
        '##############',
      ].join(''),
      fog: false,
      sight: 10,
      starts: {
        party: [pt(1, 5), pt(1, 6), pt(2, 4), pt(2, 7), pt(2, 5), pt(2, 6)],
        foe: [pt(11, 5), pt(11, 6), pt(12, 5), pt(12, 6), pt(11, 4), pt(11, 7), pt(12, 4), pt(12, 7)],
      },
      zones: [
        {
          id: 'bitter-frost',
          name: 'Bitter frost',
          ops: [{ op: 'speed', pct: -30 }],
          ground: { kind: 'tiles', tiles: [pt(6, 5), pt(7, 5), pt(6, 6), pt(7, 6)] },
        },
      ],
    },
  },
  {
    slug: 'obsidian-antechamber',
    rank: 'C to B',
    summary: 'Double colonnade hall leading to a raised boss dais.',
    raw: {
      name: 'Obsidian Antechamber',
      w: 14,
      h: 12,
      tiles: [
        '##############',
        '#............#',
        '#..o..o..o...#',
        '#........#...#',
        '#............#',
        '#............#',
        '#............#',
        '#............#',
        '#........#...#',
        '#..o..o..o...#',
        '#............#',
        '##############',
      ].join(''),
      fog: false,
      sight: 10,
      starts: {
        party: [pt(1, 5), pt(1, 6), pt(2, 4), pt(2, 7), pt(2, 5), pt(2, 6)],
        foe: [pt(10, 5), pt(10, 6), pt(11, 5), pt(11, 6), pt(10, 4), pt(10, 7), pt(11, 4), pt(11, 7)],
      },
      zones: [
        {
          id: 'brazier-north',
          name: 'Burning brazier',
          ops: [{ op: 'damage', type: 'arcane', amount: dice(2, 6) }],
          ground: { kind: 'tiles', tiles: [pt(6, 3), pt(7, 3)] },
        },
        {
          id: 'brazier-south',
          name: 'Burning brazier',
          ops: [{ op: 'damage', type: 'arcane', amount: dice(2, 6) }],
          ground: { kind: 'tiles', tiles: [pt(6, 8), pt(7, 8)] },
        },
      ],
    },
  },
  {
    slug: 'cinder-forge',
    rank: 'B-rank',
    summary: 'Obsidian catwalks and slag cover over magma channels.',
    raw: {
      name: 'Cinder Forge',
      w: 16,
      h: 12,
      tiles: [
        '################',
        '#..__......__..#',
        '#..__..oo..__..#',
        '#..o........o..#',
        '#....__..__....#',
        '#......~~......#',
        '#......~~......#',
        '#....__..__....#',
        '#..o........o..#',
        '#..__..oo..__..#',
        '#..__......__..#',
        '################',
      ].join(''),
      fog: false,
      sight: 10,
      starts: {
        party: [pt(2, 5), pt(2, 6), pt(3, 5), pt(3, 6), pt(2, 4), pt(2, 7)],
        foe: [pt(12, 5), pt(12, 4), pt(12, 6), pt(13, 5), pt(13, 6), pt(12, 7), pt(13, 4), pt(13, 7)],
      },
      zones: [
        {
          id: 'vent-north',
          name: 'Molten vent',
          ops: [{ op: 'damage', type: 'arcane', amount: dice(3, 8) }],
          ground: { kind: 'tiles', tiles: [pt(7, 1), pt(8, 1)] },
        },
        {
          id: 'vent-anvil',
          name: 'Molten vent',
          ops: [{ op: 'damage', type: 'arcane', amount: dice(3, 8) }],
          ground: { kind: 'tiles', tiles: [pt(7, 4), pt(8, 4)] },
        },
        {
          id: 'vent-south',
          name: 'Molten vent',
          ops: [{ op: 'damage', type: 'arcane', amount: dice(3, 8) }],
          ground: { kind: 'tiles', tiles: [pt(7, 10), pt(8, 10)] },
        },
      ],
    },
  },
  {
    slug: 'bloodred-throne',
    rank: 'A-rank',
    summary: 'Ruined cathedral nave with flanked side aisles and a raised throne dais.',
    raw: {
      name: 'Bloodred Throne',
      w: 16,
      h: 12,
      tiles: [
        '################',
        '#..............#',
        '#..##..##..##..#',
        '#..o....o...~..#',
        '#...........~..#',
        '#.....o.....~..#',
        '#.....o.....~..#',
        '#...........~..#',
        '#..o....o...~..#',
        '#..##..##..##..#',
        '#..............#',
        '################',
      ].join(''),
      fog: false,
      sight: 10,
      starts: {
        party: [pt(1, 5), pt(1, 6), pt(2, 5), pt(2, 6), pt(1, 4), pt(1, 7)],
        foe: [pt(13, 5), pt(13, 3), pt(13, 7), pt(13, 6), pt(14, 5), pt(14, 6), pt(13, 4), pt(13, 8)],
      },
      zones: [],
    },
  },
  {
    slug: 'shattered-caldera',
    rank: 'S-rank',
    summary: 'Wide volcanic basin with perimeter rock cover and open room for huge bosses.',
    raw: {
      name: 'Shattered Caldera',
      w: 16,
      h: 12,
      tiles: [
        '################',
        '##..o......o..##',
        '#..~.._.._..~..#',
        '#..o........o..#',
        '#..............#',
        '#....~....~....#',
        '#....~....~....#',
        '#..............#',
        '#..o........o..#',
        '#..~.._.._..~..#',
        '##..o......o..##',
        '################',
      ].join(''),
      fog: false,
      sight: 10,
      starts: {
        party: [pt(1, 5), pt(1, 6), pt(2, 4), pt(2, 7), pt(2, 5), pt(2, 6)],
        foe: [pt(12, 4), pt(12, 5), pt(11, 4), pt(11, 5), pt(13, 3), pt(13, 8), pt(12, 3), pt(12, 8)],
      },
      zones: [
        {
          id: 'scorch-north',
          name: 'Scorched ground',
          ops: [{ op: 'damage', type: 'arcane', amount: dice(4, 10) }],
          ground: { kind: 'tiles', tiles: [pt(7, 1), pt(8, 1), pt(7, 2), pt(8, 2)] },
        },
        {
          id: 'scorch-south',
          name: 'Scorched ground',
          ops: [{ op: 'damage', type: 'arcane', amount: dice(4, 10) }],
          ground: { kind: 'tiles', tiles: [pt(7, 9), pt(8, 9), pt(7, 10), pt(8, 10)] },
        },
      ],
    },
  },
];

const parseSeedEntry = (entry: RawExampleMap, R: Rules): BattleMap => {
  const parsed = parseBattleMap({ ...entry.raw, id: seedMapId(entry.slug) }, R);
  if (!parsed) throw new Error(`invalid seed battle map: ${entry.slug}`);
  return parsed;
};

/** Whether `id` names one of the 12 shipped seed battle maps (`seed:<slug>`). */
export function isSeedMapId(id: string | null | undefined): boolean {
  return typeof id === 'string' && EXAMPLE_MAP_RAW.some(e => seedMapId(e.slug) === id);
}

/** The 12 shipped tactical battle maps as seed registry entries under `seed:<slug>`, in E to S order. */
export function seedMaps(R: Rules): readonly BattleMap[] {
  return EXAMPLE_MAP_RAW.map(entry => parseSeedEntry(entry, R));
}

/** One shipped seed battle map by its slug, or null when no shipped map holds that slug. */
export function seedMapBySlug(slug: string, R: Rules): BattleMap | null {
  const entry = EXAMPLE_MAP_RAW.find(x => x.slug === slug);
  return entry ? parseSeedEntry(entry, R) : null;
}

/** Looks up battle map `id`: shipped seed maps first (`seed:<slug>`, parsing at most one map), then `save.library.maps`, or null when absent. */
export function mapOf(
  save: { readonly library: { readonly maps: readonly BattleMap[] } },
  id: string | null | undefined,
  R: Rules,
): BattleMap | null {
  if (!id) return null;
  const seed = EXAMPLE_MAP_RAW.find(e => seedMapId(e.slug) === id);
  return seed ? seedMapBySlug(seed.slug, R) : save.library.maps.find(m => m.id === id) ?? null;
}

/** The 12 shipped tactical battle maps, parsed cleanly through `parseBattleMap` in E to S order. */
export function exampleMaps(R: Rules): readonly ExampleBattleMap[] {
  const maps = seedMaps(R);
  return EXAMPLE_MAP_RAW.map((entry, i) => ({ slug: entry.slug, rank: entry.rank, summary: entry.summary, map: maps[i]! }));
}

/** One shipped example battle map by its slug, or null when no example holds that slug. */
export function exampleMapBySlug(slug: string, R: Rules): ExampleBattleMap | null {
  const entry = EXAMPLE_MAP_RAW.find(x => x.slug === slug);
  if (!entry) return null;
  const map = seedMapBySlug(entry.slug, R);
  return map ? { slug: entry.slug, rank: entry.rank, summary: entry.summary, map } : null;
}

type Rec = Record<string, unknown>;
const isObj = (v: unknown): v is Rec => v !== null && typeof v === 'object' && !Array.isArray(v);
const whole = (v: unknown, lo: number, hi: number, d: number): number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : d;

/**
 * The map in `v`, or null when it has no name. Its size is 4 to 40 each way (else the default arena's); a tile text of
 * another length, or a character no terrain has, is floor; a zone that does not read, or that lies around an anchor
 * rather than on its tiles, is dropped (at most `MAX_ZONES`), and a map's zone is owned by nobody and lasts until
 * removed; a start off the map, on a tile no body stands on or
 * named twice is dropped (at most 12 a side); sight is 1 to 128 (else the rules'); fog is off unless it is `true`.
 */
export function parseBattleMap(v: unknown, R: Rules): BattleMap | null {
  if (!isObj(v)) return null;
  const name = typeof v.name === 'string' ? v.name.replace(/\s+/g, ' ').trim().slice(0, MAP_BOUNDS.name) : '';
  if (!name) return null;
  const d = openArena(R), [lo, hi] = MAP_BOUNDS.size;
  const w = whole(v.w, lo, hi, d.w), h = whole(v.h, lo, hi, d.h);
  const text = typeof v.tiles === 'string' && v.tiles.length === w * h ? v.tiles : '';
  const list: Terrain[] = Array.from({ length: w * h }, (_, i) => terrainOfChar(text[i] ?? '') ?? 'floor');
  const grid: Grid = { w, h, tiles: list };
  const zones: MapZone[] = [];
  for (const z of Array.isArray(v.zones) ? v.zones : []) {
    if (zones.length >= MAX_ZONES) break;
    const read = parseZone(isObj(z) ? { owner: null, until: null, endsWithOwner: false, spares: null, tier: 0, ...z } : z, grid, R);
    const ground = read?.ground;
    if (read && ground?.kind === 'tiles' && !zones.some(x => x.id === read.id)) zones.push({ ...read, ground, owner: null, until: null, endsWithOwner: false });
  }
  const startsOf = (raw: unknown, taken: Set<number>): Place[] => {
    const out: Place[] = [];
    for (const p of Array.isArray(raw) ? raw : []) {
      if (out.length >= MAP_BOUNDS.starts || !isObj(p)) continue;
      const x = whole(p.x, 0, w - 1, -1), y = whole(p.y, 0, h - 1, -1), i = y * w + x;
      if (x < 0 || y < 0 || !TERRAIN[list[i]!].walk || taken.has(i)) continue;
      taken.add(i); out.push(place(x, y));
    }
    return out;
  };
  const taken = new Set<number>(), s = isObj(v.starts) ? v.starts : {};
  const starts = { party: startsOf(s.party, taken), foe: startsOf(s.foe, taken) };
  const id = typeof v.id === 'string' && v.id.length > 0 && v.id.length <= 40 ? mapId(v.id) : mapId('map');
  return {
    id, name, w, h, tiles: list.map(t => TERRAIN[t].char).join(''), zones, starts,
    sight: whole(v.sight, MAP_BOUNDS.sight[0], MAP_BOUNDS.sight[1], d.sight), fog: v.fog === true,
  };
}

/** A map's grid: its tiles as terrain, or null tiles (open floor) when every tile is floor. */
export function gridOfMap(m: BattleMap): Grid {
  const list = [...m.tiles].map(c => terrainOfChar(c) ?? 'floor');
  return { w: m.w, h: m.h, tiles: list.every(t => t === 'floor') ? null : list };
}

/** What a fight starts with from a map: its grid, its zones (ids kept, so a map's zone is the same zone in each fight), its fog and its starts. */
export function fightMapOf(m: BattleMap): { grid: Grid; zones: readonly Zone[]; fog: Fog | null; starts: BattleMap['starts'] } {
  return {
    grid: gridOfMap(m), zones: m.zones.map(z => ({ ...z, id: zoneId(`m-${z.id}`.slice(0, 40)) })),
    fog: m.fog ? { sight: tiles(m.sight), seen: '0'.repeat(m.w * m.h) } : null, starts: m.starts,
  };
}

// ── the map maker's form projection ──
/** One lasting field as the map maker holds it: its tiles as grid indices, keeping every other `MapZone` field unchanged. */
export type MapFormZone = {
  id: string;
  name: string;
  ops: readonly Op[];
  tiles: Set<number>;
  readonly spares?: Side | null;
  readonly tier?: number;
  readonly upkeep?: Zone['upkeep'];
  readonly end?: Zone['end'];
  readonly triggers?: Zone['triggers'];
  readonly laid?: Zone['laid'];
  readonly paid?: Zone['paid'];
};
/** The map maker's form state: tiles as single-character cells, zones and starts as tile indices. */
export type MapForm = {
  name: string;
  w: number;
  h: number;
  tiles: string[];
  fog: boolean;
  sight: number;
  zones: MapFormZone[];
  starts: { party: number[]; foe: number[] };
};

/** Opens a saved `BattleMap` into the map maker's form state without dropping any optional `MapZone` field. */
export function mapToForm(m: BattleMap): MapForm {
  return {
    name: m.name,
    w: m.w,
    h: m.h,
    tiles: [...m.tiles],
    fog: m.fog,
    sight: m.sight,
    zones: m.zones.map(z => {
      const { id, name, ops, ground, owner: _owner, until: _until, endsWithOwner: _ends, ...keep } = z;
      return {
        ...keep,
        id: String(id),
        name,
        ops: [...ops],
        tiles: new Set(ground.tiles.map(p => p.y * m.w + p.x)),
      };
    }),
    starts: {
      party: m.starts.party.map(p => p.y * m.w + p.x),
      foe: m.starts.foe.map(p => p.y * m.w + p.x),
    },
  };
}

/** Writes the map maker's form state under `id` as the raw object `parseBattleMap` reads. */
export function mapFormRaw(st: MapForm, id: string): Record<string, unknown> {
  return {
    id,
    name: st.name,
    w: st.w,
    h: st.h,
    tiles: st.tiles.join(''),
    fog: st.fog,
    sight: st.sight,
    zones: st.zones.filter(z => z.tiles.size).map(z => {
      const { id: zid, name, ops, tiles: tileSet, ...keep } = z;
      return {
        ...keep,
        id: zid,
        name: name.trim() || 'Field',
        ops,
        ground: { kind: 'tiles', tiles: [...tileSet].sort((a, b) => a - b).map(i => ({ x: i % st.w, y: Math.floor(i / st.w) })) },
      };
    }),
    starts: {
      party: st.starts.party.map(i => ({ x: i % st.w, y: Math.floor(i / st.w) })),
      foe: st.starts.foe.map(i => ({ x: i % st.w, y: Math.floor(i / st.w) })),
    },
  };
}

/** Parses the map maker's form state back into a `BattleMap` under `id`, or null when it has no name. */
export function mapFromForm(st: MapForm, id: string, R: Rules): BattleMap | null {
  return parseBattleMap(mapFormRaw(st, id), R);
}
