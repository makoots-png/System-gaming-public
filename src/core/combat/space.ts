// space.ts: where things are in a fight (docs/agent-handoff/rw/design.md sections 3.1 and 5). Square tiles, the 5-10-5
// distance, the tiles an ability's shape covers, the default places of a fight with no map, a walk around bodies and walls
// and the way it goes, a dash's line, and where a target steps to avoid a shape. Pure; the rule numbers come in as
// `SpaceRules`. Sight (`sees`, `inSight`, `seenBy`) and every line read the terrain's `blocksLine`. A new shape is a member of `Shape`
// and its case in `tilesOf`; a new terrain is a member of `Terrain` and its row in `TERRAIN` (the typecheck asks for
// both), each with a case in tests/space.test.ts.
import type { Brand } from '../ids.ts';

/** A whole number of tiles: a distance, a reach or a count of steps. */
export type Tiles = Brand<number, 'Tiles'>;
/** 0 to 100. */
export type Percent = Brand<number, 'Percent'>;
/** A tile of the grid, whole numbers from 0. */
export type Place = Brand<{ readonly x: number; readonly y: number }, 'Place'>;
/** Width and height of a body's tile footprint on the map, in whole tiles (absent means 1x1). */
export type Foot = { readonly w: number; readonly h: number };
/** The default 1x1 footprint of every standard body. */
export const ONE: Foot = { w: 1, h: 1 };
/** A body's top-left tile and optional footprint on the map (absent `foot` means `ONE`). */
export type Stand = { readonly place: Place; readonly foot?: Foot };

/** The tiles an ability covers, from its user and its aim (design 3.3). */
export type Shape =
  | { readonly kind: 'self' }
  | { readonly kind: 'touch'; readonly reach: Tiles }
  | { readonly kind: 'line'; readonly width: Tiles; readonly pierce: boolean }
  | { readonly kind: 'radius'; readonly radius: Tiles; readonly ring: { readonly outer: Tiles; readonly share: Percent } | null };

/** What a tile of the map is. A fight with no map is all floor. */
export type Terrain = 'floor' | 'wall' | 'cover' | 'rough' | 'pit';
/**
 * A terrain's row: its character in a drawn or stored map, whether a body may stand on it, what a step onto it costs (in
 * steps of the 5-10-5 count: a walk, a dash and a dodge pay it), whether it stops a line (a shot, a blast's spread, sight),
 * and whether a body on it is in cover (`coverShare` of the rules). Movement, lines and sight read these columns; nothing
 * reads a terrain's name.
 */
export type TerrainRow = { readonly char: string; readonly walk: boolean; readonly enter: number; readonly blocksLine: boolean; readonly cover: boolean };
/**
 * Each terrain's row. Rough ground costs two to enter, so a stride across it is half as long (design 4.6: zones and
 * rough ground multiply the per-tile cost). A pit (or deep water) holds no body but a shot and an eye pass over it.
 */
export const TERRAIN: { readonly [T in Terrain]: TerrainRow } = {
  floor: { char: '.', walk: true, enter: 1, blocksLine: false, cover: false },
  wall: { char: '#', walk: false, enter: 1, blocksLine: true, cover: false },
  cover: { char: 'o', walk: true, enter: 1, blocksLine: false, cover: true },
  rough: { char: '~', walk: true, enter: 2, blocksLine: false, cover: false },
  pit: { char: '_', walk: false, enter: 1, blocksLine: false, cover: false },
};
export const TERRAINS = Object.keys(TERRAIN) as readonly Terrain[];
/** The terrain of a map's character, or null for a character no terrain has. */
export const terrainOfChar = (c: string): Terrain | null => TERRAINS.find(t => TERRAIN[t].char === c) ?? null;
/** A grid's tiles as one character each, row by row (the form a saved map and the room's doc carry). */
export const tilesText = (grid: Grid): string => grid.tiles ? grid.tiles.map(t => TERRAIN[t].char).join('') : TERRAIN.floor.char.repeat(grid.w * grid.h);

/** The fight's map: its size and its tiles row by row from the top (`tiles[y * w + x]`), or `null` for open floor. */
export type Grid = { readonly w: number; readonly h: number; readonly tiles: readonly Terrain[] | null };

/** The rule numbers this module reads. A later unit passes `RULES.fight`. */
export type SpaceRules = {
  /** Feet in one tile. */
  readonly tileFeet: number;
  /** Tiles between the party's line and the foes' line in a fight with no map. */
  readonly lineGap: number;
  /** Rows kept behind the party's front line in a fight with no map, so a reserve stands behind the front. */
  readonly lineBack: number;
};

/** The two sides of a fight. */
export type Side = 'party' | 'foe';
/** The tiles a use covers: `hit` in full, `ring` at the ring's share. A line's `hit` is in order from the user. */
export type Cover = { readonly hit: readonly Place[]; readonly ring: readonly Place[] };
/** Where a target ends against a shape after it moved (design 3.1 rule 8a). The resolver adds `resisted` for a use with no travel. */
export type Dodge = 'caught' | 'ring' | 'out';
/** A tile a walk reaches and the fewest steps it takes. */
export type MoveReach = { readonly place: Place; readonly steps: Tiles };

export const place = (x: number, y: number): Place => ({ x, y }) as Place;
export const tiles = (n: number): Tiles => n as Tiles;
export const percent = (n: number): Percent => n as Percent;

/** The 5-10-5 distance: every second diagonal step costs 2, so a radius looks round and stays a whole number. */
export function dist(a: Place, b: Place): Tiles {
  const dx = Math.abs(a.x - b.x), dy = Math.abs(a.y - b.y);
  return tiles(Math.max(dx, dy) + Math.floor(Math.min(dx, dy) / 2));
}

export const feet = (t: Tiles, rules: SpaceRules): number => t * rules.tileFeet;

/**
 * The sides of a fight's map, in tiles (design 4.8): 4 is the smallest room that holds a fight, 40 (200 feet) twice the
 * default arena each way, what a phone pans and the room doc carries (`DOC_TILES_MAX`). A saved map has the same bounds
 * (registry/maps.ts `MAP_BOUNDS`), and the GM's `resize` keeps a fight inside them.
 */
export const GRID_SIDE = [4, 40] as const;
/** A map of open floor. A fight with no map has one of the default size. */
export const openGrid = (w: number, h: number): Grid => ({ w, h, tiles: null });

const inside = (grid: Grid, x: number, y: number): boolean => x >= 0 && y >= 0 && x < grid.w && y < grid.h;
/** The terrain at (x, y); off the grid it is floor (callers ask `inside` first where it matters). */
export const terrain = (grid: Grid, x: number, y: number): Terrain => grid.tiles?.[y * grid.w + x] ?? 'floor';
const walkable = (grid: Grid, x: number, y: number): boolean => inside(grid, x, y) && TERRAIN[terrain(grid, x, y)].walk;
const indexOf = (grid: Grid, p: Place): number => p.y * grid.w + p.x;

/** Every tile `s` covers, row by row from its top-left tile. */
export function covered(s: Stand): Place[] {
  const f = s.foot ?? ONE;
  if (f.w === 1 && f.h === 1) return [s.place];
  const out: Place[] = [];
  for (let dy = 0; dy < f.h; dy++) {
    for (let dx = 0; dx < f.w; dx++) out.push(place(s.place.x + dx, s.place.y + dy));
  }
  return out;
}

/** Whether `s` covers tile `p`. */
export function covers(s: Stand, p: Place): boolean {
  const f = s.foot ?? ONE;
  return p.x >= s.place.x && p.x < s.place.x + f.w && p.y >= s.place.y && p.y < s.place.y + f.h;
}

/** The tile covered by `s` nearest to `to`: clamping `to` into `s`'s rectangle. */
export function nearest(s: Stand, to: Place): Place {
  const f = s.foot ?? ONE;
  if (f.w === 1 && f.h === 1) return s.place;
  const x = Math.max(s.place.x, Math.min(s.place.x + f.w - 1, to.x));
  const y = Math.max(s.place.y, Math.min(s.place.y + f.h - 1, to.y));
  return place(x, y);
}

/** The 5-10-5 distance between the nearest covered tiles of `a` and `b`, computed from the gap on each axis. */
export function between(a: Stand, b: Stand): Tiles {
  const fa = a.foot ?? ONE, fb = b.foot ?? ONE;
  const dx = Math.max(0, a.place.x - (b.place.x + fb.w - 1), b.place.x - (a.place.x + fa.w - 1));
  const dy = Math.max(0, a.place.y - (b.place.y + fb.h - 1), b.place.y - (a.place.y + fa.h - 1));
  return tiles(Math.max(dx, dy) + Math.floor(Math.min(dx, dy) / 2));
}

/** The 5-10-5 distance from `s`'s nearest covered tile to tile `p`. */
export const reach = (s: Stand, p: Place): Tiles => dist(nearest(s, p), p);

/**
 * The tile of `target` a use from `user` aims at: the covered tile nearest `user` that `user`'s origin sees, else the
 * nearest covered tile. Ties go to the lowest `y`, then `x`.
 */
export function aimTile(user: Stand, target: Stand, grid: Grid): Place {
  const tf = target.foot ?? ONE;
  if (tf.w === 1 && tf.h === 1) return target.place;
  let bestSeen: Place | null = null, bestSeenDist = Infinity;
  let bestAny: Place = target.place, bestAnyDist = Infinity;
  for (const p of covered(target)) {
    const d = reach(user, p);
    if (d < bestAnyDist) { bestAny = p; bestAnyDist = d; }
    if (d < bestSeenDist && sees(nearest(user, p), p, grid)) { bestSeen = p; bestSeenDist = d; }
  }
  return bestSeen ?? bestAny;
}

/** Every tile covered by any stand in `stands`. */
export const filled = (stands: readonly Stand[]): Place[] => stands.flatMap(covered);

function fitsSet(grid: Grid, x: number, y: number, foot: Foot, blocked: ReadonlySet<number>): boolean {
  if (x < 0 || y < 0 || x + foot.w > grid.w || y + foot.h > grid.h) return false;
  for (let dy = 0; dy < foot.h; dy++) {
    for (let dx = 0; dx < foot.w; dx++) {
      const cx = x + dx, cy = y + dy;
      if (!walkable(grid, cx, cy) || blocked.has(cy * grid.w + cx)) return false;
    }
  }
  return true;
}

/** Whether a body with footprint `foot` at top-left `at` fits on `grid` with every covered tile walkable and not in `blocked`. */
export function fits(grid: Grid, at: Place, foot: Foot, blocked: readonly Place[]): boolean {
  if (at.x < 0 || at.y < 0 || at.x + foot.w > grid.w || at.y + foot.h > grid.h) return false;
  for (let dy = 0; dy < foot.h; dy++) {
    for (let dx = 0; dx < foot.w; dx++) {
      const cx = at.x + dx, cy = at.y + dy;
      if (!walkable(grid, cx, cy) || blocked.some(b => b.x === cx && b.y === cy)) return false;
    }
  }
  return true;
}

function enterCost(grid: Grid, x: number, y: number, foot: Foot): number {
  if (foot.w === 1 && foot.h === 1) return TERRAIN[terrain(grid, x, y)].enter;
  let max = 1;
  for (let dy = 0; dy < foot.h; dy++) {
    for (let dx = 0; dx < foot.w; dx++) {
      const e = TERRAIN[terrain(grid, x + dx, y + dy)].enter;
      if (e > max) max = e;
    }
  }
  return max;
}

/**
 * The tiles a shape covers when its user stands at `from` and aims at `aim`. A touch takes its target when `sees` finds
 * a line to it. A line runs from the tile after the user to the aim, `width` tiles either side, and stops before the
 * first tile that blocks a line. A radius is centred on the aim and takes each tile its centre `sees`, so a blast stops
 * at a wall and does not go round a corner (design 4.7): a tile behind a wall is safe.
 */
export function tilesOf(shape: Shape, from: Place, aim: Place, grid: Grid): Cover {
  switch (shape.kind) {
    case 'self': return { hit: [from], ring: [] };
    case 'touch': return { hit: sees(from, aim, grid) ? [aim] : [], ring: [] };
    case 'line': return { hit: lineTiles(from, aim, shape.width, grid), ring: [] };
    case 'radius': {
      const outer = shape.ring?.outer ?? shape.radius;
      const hit: Place[] = [], ring: Place[] = [];
      for (let y = Math.max(0, aim.y - outer); y <= Math.min(grid.h - 1, aim.y + outer); y++) {
        for (let x = Math.max(0, aim.x - outer); x <= Math.min(grid.w - 1, aim.x + outer); x++) {
          const p = place(x, y), d = dist(aim, p);
          if (d > outer || TERRAIN[terrain(grid, x, y)].blocksLine || !sees(aim, p, grid)) continue;
          (d <= shape.radius ? hit : ring).push(p);
        }
      }
      return { hit, ring };
    }
    default: return shape satisfies never;
  }
}

/** Whether the centre line from `a` to `b` (as a line ability's: one tile a step along the longer axis) crosses no tile that blocks a line, the two ends aside. */
function clearLine(a: Place, b: Place, grid: Grid): boolean {
  const dx = b.x - a.x, dy = b.y - a.y, n = Math.max(Math.abs(dx), Math.abs(dy));
  for (let i = 1; i < n; i++) if (TERRAIN[terrain(grid, a.x + Math.round(i * dx / n), a.y + Math.round(i * dy / n))].blocksLine) return false;
  return true;
}
/**
 * Whether a body at `a` sees the tile `b`: the centre line one way or the other crosses nothing that blocks a line (the
 * two ends aside, so a wall itself is seen). Either way, so sight is mutual: what sees a body is seen by it.
 */
export const sees = (a: Place, b: Place, grid: Grid): boolean => clearLine(a, b, grid) || clearLine(b, a, grid);

/**
 * A push or a pull (kits design 8.3, table 8.9.3): the tiles a body at `at` moves through, tile by tile on the centre
 * line from `anchor` through it (as `clearLine` steps), away from the anchor or toward it, spending `k` steps of the
 * 5-10-5 count (rough ground costs its `enter`, as a walk). It stops before a wall, a pit, the map's edge or a body, and a
 * pull next to its anchor. The last tile is where the body lands; none when it does not move (or stands on its anchor).
 */
export function shovePath(anchor: Place, at: Place, dir: 'away' | 'toward', k: number, grid: Grid, bodies: readonly Place[]): Place[] {
  const dx = at.x - anchor.x, dy = at.y - anchor.y, n = Math.max(Math.abs(dx), Math.abs(dy)), out: Place[] = [];
  let s = shoveStep({ at: 'standing' }, { type: 'lands', k: n === 0 ? 0 : k });
  for (let i = dir === 'away' ? n + 1 : n - 1; s.at === 'moving'; i += dir === 'away' ? 1 : -1) {
    if (i < 1) { s = shoveStep(s, { type: 'anchor' }); break; }
    const p = place(anchor.x + Math.round(i * dx / n), anchor.y + Math.round(i * dy / n));
    const on = p.x >= 0 && p.y >= 0 && p.x < grid.w && p.y < grid.h, t = TERRAIN[terrain(grid, p.x, p.y)];
    s = shoveStep(s, { type: 'tile', free: on && t.walk && !bodies.some(b => b.x === p.x && b.y === p.y), cost: t.enter });
    if (s.at === 'landed' && s.moved) out.push(p);
    if (s.at === 'moving') out.push(p);
  }
  return out;
}
/** A body pushed or pulled (kits design 8.3, table 8.9.3): standing, moving with `k` steps left, or landed (`moved`: its last tile counts). */
export const SHOVE_STATES = ['standing', 'moving', 'landed'] as const;
export type Shoved = { readonly at: 'standing' } | { readonly at: 'moving'; readonly k: number } | { readonly at: 'landed'; readonly moved: boolean };
/** It lands with `k` tiles (0 when rooted, missed or on its anchor); the next tile, free or not, at its cost; its anchor reached; `zoneSync` after it. */
export type ShoveEvent = { readonly type: 'lands'; readonly k: number } | { readonly type: 'tile'; readonly free: boolean; readonly cost: number } | { readonly type: 'anchor' } | { readonly type: 'settles' };
type ShoveFn<E extends ShoveEvent['type']> = (s: Shoved, e: Extract<ShoveEvent, { type: E }>) => Shoved;
const steps = (s: Shoved): number => (s.at === 'moving' ? s.k : 0);
/** Table 8.9.3. A stop deals nothing; a pit, a wall, the edge and a body stop it before them. `null`: nothing changes. */
const SHOVE_TABLE: { readonly [S in Shoved['at']]: { readonly [E in ShoveEvent['type']]: ShoveFn<E> | null } } = {
  standing: { lands: (_s, e) => (e.k > 0 ? { at: 'moving', k: e.k } : { at: 'standing' }), tile: null, anchor: null, settles: null },
  moving: {
    lands: null,
    tile: (s, e) => (!e.free || e.cost > steps(s) ? { at: 'landed', moved: false } : steps(s) - e.cost > 0 ? { at: 'moving', k: steps(s) - e.cost } : { at: 'landed', moved: true }),
    anchor: () => ({ at: 'landed', moved: false }), settles: null,
  },
  landed: { lands: null, tile: null, anchor: null, settles: () => ({ at: 'standing' }) },
};
export function shoveStep(s: Shoved, e: ShoveEvent): Shoved {
  const step = SHOVE_TABLE[s.at][e.type] as ShoveFn<ShoveEvent['type']> | null;
  return step ? step(s, e as never) : s;
}

/**
 * Whether a body at `a` has the tile `b` in sight `n` tiles far: within `n` by the 5-10-5 count, and `sees` it. The one
 * geometry of sight: the fog's lit tiles (`seenBy`) and a single body's eyes (sight.ts `perceives`) both ask it.
 */
export const inSight = (a: Place, b: Place, grid: Grid, n: number): boolean => dist(a, b) <= n && sees(a, b, grid);

/** A body that looks: where it stands, its side, whether it is up (a body at 0 HP sees nothing), and its optional footprint. */
export type Viewer = { readonly place: Place; readonly side: Side; readonly up: boolean; readonly foot?: Foot };
/**
 * The tiles `side` sees (design 5.3): every tile `inSight` of any covered tile of a body of that side that is up,
 * `sight` tiles far. The union over the side, so the whole party shares one view. As indices `y * w + x`.
 */
export function seenBy(side: Side, bodies: readonly Viewer[], grid: Grid, sight: number): Set<number> {
  const out = new Set<number>();
  for (const b of bodies) {
    if (b.side !== side || !b.up) continue;
    for (const p of covered(b)) {
      for (let y = Math.max(0, p.y - sight); y <= Math.min(grid.h - 1, p.y + sight); y++) {
        for (let x = Math.max(0, p.x - sight); x <= Math.min(grid.w - 1, p.x + sight); x++) {
          const i = y * grid.w + x, t = place(x, y);
          if (!out.has(i) && inSight(p, t, grid, sight)) out.add(i);
        }
      }
    }
  }
  return out;
}

// The centre line takes one tile per step along the longer axis, rounding the shorter one (a half rounds up); the width
// spreads across the shorter axis, so no tile is listed twice.
function lineTiles(from: Place, aim: Place, width: Tiles, grid: Grid): Place[] {
  const dx = aim.x - from.x, dy = aim.y - from.y, n = Math.max(Math.abs(dx), Math.abs(dy));
  const across = Math.abs(dx) >= Math.abs(dy) ? place(0, 1) : place(1, 0);
  const hit: Place[] = [];
  for (let i = 1; i <= n; i++) {
    const x = from.x + Math.round(i * dx / n), y = from.y + Math.round(i * dy / n);
    if (TERRAIN[terrain(grid, x, y)].blocksLine) break;
    for (let k = -width; k <= width; k++) {
      const sx = x + k * across.x, sy = y + k * across.y;
      if (inside(grid, sx, sy) && !TERRAIN[terrain(grid, sx, sy)].blocksLine) hit.push(place(sx, sy));
    }
  }
  return hit;
}

/**
 * A dash's path (design 4.6): the top-left tiles of the centre line from `from` to `to`, as a line ability's, without
 * `from`, when the full footprint `foot` stays on the grid, walkable and free of `bodies` at every step, else null.
 */
export function straightPath(from: Place, to: Place, grid: Grid, bodies: readonly Place[], foot: Foot = ONE): Place[] | null {
  const blocked = new Set(bodies.map(b => indexOf(grid, b)));
  const dx = to.x - from.x, dy = to.y - from.y, n = Math.max(Math.abs(dx), Math.abs(dy)), path: Place[] = [];
  for (let i = 1; i <= n; i++) {
    const x = from.x + Math.round(i * dx / n), y = from.y + Math.round(i * dy / n);
    if (!fitsSet(grid, x, y, foot, blocked)) return null;
    path.push(place(x, y));
  }
  return path;
}

/** A dash's cost when `straightPath` finds its line clear, else null: its 5-10-5 length, plus each step's highest covered `enter` past one. */
export function straightCost(from: Place, to: Place, grid: Grid, bodies: readonly Place[], foot: Foot = ONE): Tiles | null {
  const path = straightPath(from, to, grid, bodies, foot);
  return path && tiles(dist(from, to) + path.reduce((n, p) => n + enterCost(grid, p.x, p.y, foot) - 1, 0));
}

/** The bodies a use catches in full and in its ring (each caught at most once; `hit` beats `ring`). A line that does not pierce stops at the first body from the user. */
export function inShape<T extends Stand>(shape: Shape, from: Place, aim: Place, grid: Grid, bodies: readonly T[]): { hit: T[]; ring: T[] } {
  const cover = tilesOf(shape, from, aim, grid);
  const seen = new Set<T>();
  const on = (list: readonly Place[]): T[] => {
    const out: T[] = [];
    for (const p of list) {
      for (const b of bodies) {
        if (!seen.has(b) && covers(b, p)) {
          seen.add(b);
          out.push(b);
        }
      }
    }
    return out;
  };
  const hit = on(cover.hit);
  return { hit: shape.kind === 'line' && !shape.pierce ? hit.slice(0, 1) : hit, ring: on(cover.ring) };
}

/**
 * Where a combatant of `side` with footprint `foot` stands when it joins a fight with no map: its front row starts on
 * its side's front line and the block extends away from the other side, stepping back row by row to the grid's edge.
 * The party's front line is `lineBack` rows from the top and the foes' is `lineGap` rows further down. Null when no
 * free block fits behind the front line; a line never goes in front of its front.
 */
export function defaultPlace(side: Side, taken: readonly Place[], grid: Grid, rules: SpaceRules, foot: Foot = ONE): Place | null {
  const front = side === 'party' ? rules.lineBack : rules.lineBack + rules.lineGap, away = side === 'party' ? -1 : 1;
  const blocked = new Set(taken.map(p => indexOf(grid, p)));
  for (let row = front; row >= 0 && row < grid.h; row += away) {
    const topY = side === 'party' ? row - (foot.h - 1) : row;
    if (topY < 0 || topY + foot.h > grid.h) continue;
    for (let x = 0; x <= grid.w - foot.w; x++) {
      if (fitsSet(grid, x, topY, foot, blocked)) return place(x, topY);
    }
  }
  return null;
}

const STEPS = [[0, -1], [-1, 0], [1, 0], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]] as const;

/**
 * The walk's search: from `from`, at most `limit` steps, for a body with footprint `foot`. A step moves the top-left
 * tile to one of the eight neighbours when every covered tile there is on the grid, walkable and not in `bodies`, and a
 * diagonal step does not have walls under both orthogonal steps. Steps count by 5-10-5 plus each step's highest covered
 * `enter` past one, so a search state is `(y * w + x) * 2 + odd`. Answers each top-left tile reached with its fewest
 * steps and the state that reached it, and each state's parent on its shortest walk. When `goal` is given, stops as
 * soon as `goal` is reached at its fewest steps.
 */
function walk(
  from: Place,
  limit: number,
  grid: Grid,
  bodies: readonly Place[],
  foot: Foot = ONE,
  goal: Place | null = null,
): { found: Map<number, { reach: MoveReach; state: number }>; parent: Map<number, number> } {
  const blocked = new Set(bodies.map(b => indexOf(grid, b)));
  const free = (x: number, y: number): boolean => fitsSet(grid, x, y, foot, blocked);
  const wall = (x: number, y: number): boolean => {
    if (foot.w === 1 && foot.h === 1) return !TERRAIN[terrain(grid, x, y)].walk;
    for (let dy = 0; dy < foot.h; dy++) {
      for (let dx = 0; dx < foot.w; dx++) {
        if (!TERRAIN[terrain(grid, x + dx, y + dy)].walk) return true;
      }
    }
    return false;
  };
  const goalTile = goal && inside(grid, goal.x, goal.y) ? indexOf(grid, goal) : null;
  const best = new Map<number, number>(), parent = new Map<number, number>();
  const buckets: number[][] = [];
  const push = (state: number, steps: number, prev: number | null): void => {
    if (steps > limit || (best.get(state) ?? Infinity) <= steps) return;
    best.set(state, steps);
    if (prev !== null) parent.set(state, prev);
    (buckets[steps] ??= []).push(state);
  };
  push(indexOf(grid, from) * 2, 0, null);
  const found = new Map<number, { reach: MoveReach; state: number }>();
  for (let steps = 0; steps < buckets.length; steps++) {
    for (const state of buckets[steps] ?? []) {
      if (best.get(state) !== steps) continue;
      const tile = state >> 1, odd = state & 1, x = tile % grid.w, y = (tile - x) / grid.w;
      if (!found.has(tile)) {
        found.set(tile, { reach: { place: place(x, y), steps: tiles(steps) }, state });
        if (goalTile !== null && tile === goalTile) return { found, parent };
      }
      for (const [dx, dy] of STEPS) {
        const nx = x + dx, ny = y + dy, diagonal = dx !== 0 && dy !== 0;
        if (!free(nx, ny) || (diagonal && wall(nx, y) && wall(x, ny))) continue;
        const enter = enterCost(grid, nx, ny, foot) - 1;
        push((ny * grid.w + nx) * 2 + (diagonal ? odd ^ 1 : odd), steps + (diagonal && odd ? 2 : 1) + enter, state);
      }
    }
  }
  return { found, parent };
}

/**
 * Every top-left tile a walk from `from` reaches in at most `limit` steps (`walk`), with the fewest steps, in order of
 * steps, then `y`, then `x`.
 */
export function reachable(from: Place, limit: number, grid: Grid, bodies: readonly Place[], foot: Foot = ONE): MoveReach[] {
  return [...walk(from, limit, grid, bodies, foot).found.values()].map(f => f.reach)
    .sort((a, b) => a.steps - b.steps || a.place.y - b.place.y || a.place.x - b.place.x);
}

/** The fewest steps of a walk from `from` to `to` around walls and the other bodies, or null when no walk gets there. */
export function pathCost(from: Place, to: Place, grid: Grid, bodies: readonly Place[], foot: Foot = ONE): Tiles | null {
  if (!inside(grid, to.x, to.y)) return null;
  if (from.x === to.x && from.y === to.y) return tiles(0);
  if (!fits(grid, to, foot, bodies)) return null;
  return walk(from, Infinity, grid, bodies, foot, to).found.get(indexOf(grid, to))?.reach.steps ?? null;
}

/**
 * The top-left tiles of one walk of `pathCost`'s fewest steps from `from` to `to`, without `from`, or null when no walk
 * gets there: what the map draws as the way a move will go.
 */
export function walkPath(from: Place, to: Place, grid: Grid, bodies: readonly Place[], foot: Foot = ONE): Place[] | null {
  if (!inside(grid, to.x, to.y) || to.x + foot.w > grid.w || to.y + foot.h > grid.h) return null;
  const { found, parent } = walk(from, Infinity, grid, bodies, foot, to), end = found.get(indexOf(grid, to));
  if (!end) return null;
  const path: Place[] = [];
  for (let s: number | undefined = end.state; s !== undefined && parent.has(s); s = parent.get(s)) { const t = s >> 1; path.push(place(t % grid.w, Math.floor(t / grid.w))); }
  return path.reverse();
}

/** One tile a target can end on during a dodge: the tile, its walk cost in steps (0 for staying put), and where it lies in `cover`. */
export type DodgeTile = { readonly place: Place; readonly steps: Tiles; readonly avoid: Dodge };
/**
 * Every top-left tile a target at `at` with footprint `foot` that can move `can` steps may dodge to against a use's
 * cover: every tile `reachable` reaches (starting with `at` at 0 steps), each tagged with its worst covered tile's
 * `avoid` tier (`'caught'`, `'ring'`, or `'out'`), plus `auto`, the automatic pick (best `avoid` tier, then fewest
 * steps, then lowest `y`, then `x`; staying put when trapped in `'caught'` or already in `'ring'` with no way clear).
 */
export type DodgeOptions = { readonly tiles: readonly DodgeTile[]; readonly auto: DodgeTile };
export function dodgeOptions(at: Place, can: Tiles, cover: Cover, grid: Grid, bodies: readonly Place[], foot: Foot = ONE): DodgeOptions {
  const hit = new Set(cover.hit.map(p => indexOf(grid, p))), ring = new Set(cover.ring.map(p => indexOf(grid, p)));
  const where = (p: Place): Dodge => {
    if (foot.w === 1 && foot.h === 1) return hit.has(indexOf(grid, p)) ? 'caught' : ring.has(indexOf(grid, p)) ? 'ring' : 'out';
    let tier: Dodge = 'out';
    for (let dy = 0; dy < foot.h; dy++) {
      for (let dx = 0; dx < foot.w; dx++) {
        const i = (p.y + dy) * grid.w + (p.x + dx);
        if (hit.has(i)) return 'caught';
        if (ring.has(i)) tier = 'ring';
      }
    }
    return tier;
  };
  const list: DodgeTile[] = reachable(at, can, grid, bodies, foot).map(r => ({ place: r.place, steps: r.steps, avoid: where(r.place) }));
  const auto = list.find(t => t.avoid === 'out') ?? list.find(t => t.avoid === 'ring') ?? list[0]!;
  return { tiles: list, auto };
}

/**
 * Design 3.1 rule 8a: where a target at `at` with footprint `foot` that can move `can` steps ends against a use's
 * cover. It takes the best top-left tile it reaches that no body or wall fills: out of the cover, else in the ring, on
 * a tie the fewest steps, then the lowest `y`, then `x`. A target that can reach neither is caught and stays where it is.
 */
export function dodge(at: Place, can: Tiles, cover: Cover, grid: Grid, bodies: readonly Place[], foot: Foot = ONE): { avoid: Dodge; to: Place } {
  const { auto } = dodgeOptions(at, can, cover, grid, bodies, foot);
  return { avoid: auto.avoid, to: auto.place };
}
