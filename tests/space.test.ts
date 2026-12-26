import { describe, expect, test } from 'bun:test';
import { ONE, TERRAIN, aimTile, between, covered, covers, defaultPlace, dist, dodge, dodgeOptions, feet, filled, fits, inShape, nearest, openGrid, pathCost, percent, place, reach, reachable, sees, seenBy, shovePath, straightCost, straightPath, tiles, tilesOf, walkPath } from '../src/core/combat/space.ts';
import type { Cover, Foot, Grid, Place, Shape, SpaceRules, Stand, Terrain } from '../src/core/combat/space.ts';
import { rng } from './models/fight-play.ts';

// The numbers of design.md section 5, as the paper script's PAPER table has them.
const R: SpaceRules = { tileFeet: 5, lineGap: 8, lineBack: 2 };

// A map drawn as rows of characters: a terrain's character is that terrain, any other character is floor with a mark on it.
function draw(rows: readonly string[]): { grid: Grid; marks: (c: string) => Place[] } {
  const chars = (Object.keys(TERRAIN) as Terrain[]).map(t => [TERRAIN[t].char, t] as const);
  const cells = rows.flatMap(r => [...r]);
  const grid: Grid = { w: rows[0]!.length, h: rows.length, tiles: cells.map(c => chars.find(([ch]) => ch === c)?.[1] ?? 'floor') };
  const marks = (c: string): Place[] => cells.flatMap((ch, i) => ch === c ? [place(i % grid.w, Math.floor(i / grid.w))] : []);
  return { grid, marks };
}
const one = (list: Place[]): Place => list[0]!;
const same = (a: Place, b: Place): boolean => a.x === b.x && a.y === b.y;
// What a cover looks like on its grid: `x` hit, `o` ring, walls as drawn, `.` the rest.
function picture(grid: Grid, cover: Cover): string[] {
  return Array.from({ length: grid.h }, (_, y) => Array.from({ length: grid.w }, (_, x) => {
    const p = place(x, y);
    if (cover.hit.some(q => same(p, q))) return 'x';
    if (cover.ring.some(q => same(p, q))) return 'o';
    return grid.tiles?.[y * grid.w + x] === 'wall' ? TERRAIN.wall.char : '.';
  }).join(''));
}

const radius = (r: number, outer: number | null = null): Shape =>
  ({ kind: 'radius', radius: tiles(r), ring: outer === null ? null : { outer: tiles(outer), share: percent(50) } });
const line = (width: number, pierce: boolean): Shape => ({ kind: 'line', width: tiles(width), pierce });

describe('the 5-10-5 distance', () => {
  test('distances in tiles and feet are those of table 5.1', () => {
    const pairs = [[1, 0], [1, 1], [2, 2], [3, 0], [3, 3], [4, 2], [8, 0], [8, 6]] as const;
    const d = pairs.map(([dx, dy]) => dist(place(0, 0), place(dx, dy)));
    expect(d).toEqual([1, 1, 3, 3, 4, 5, 8, 11]);
    expect(d.map(t => feet(t, R))).toEqual([5, 5, 15, 15, 20, 25, 40, 55]);
  });

  test('the distance does not depend on the direction', () => {
    expect(dist(place(5, 2), place(1, 4))).toEqual(5);
    expect(dist(place(1, 4), place(5, 2))).toEqual(5);
  });
});

describe('the tiles a shape covers', () => {
  test('a self shape covers only the user', () => {
    const { grid, marks } = draw(['.....', '..U..', '.....']);
    expect(tilesOf({ kind: 'self' }, one(marks('U')), place(4, 0), grid)).toEqual({ hit: [place(2, 1)], ring: [] });
  });

  test('a touch covers only the one it touches', () => {
    const { grid, marks } = draw(['.....', '..UA.', '.....']);
    expect(tilesOf({ kind: 'touch', reach: tiles(1) }, one(marks('U')), one(marks('A')), grid)).toEqual({ hit: [place(3, 1)], ring: [] });
  });

  test('a radius 2 with a ring to 3 covers a round blast and a band around it', () => {
    const { grid, marks } = draw(['.........', '.........', '.........', '.........', '....A....', '.........', '.........', '.........', '.........']);
    expect(picture(grid, tilesOf(radius(2, 3), place(0, 0), one(marks('A')), grid))).toEqual([
      '.........',
      '...ooo...',
      '..oxxxo..',
      '.oxxxxxo.',
      '.oxxxxxo.',
      '.oxxxxxo.',
      '..oxxxo..',
      '...ooo...',
      '.........',
    ]);
  });

  test('a blast at the edge covers only the tiles on the map', () => {
    const { grid, marks } = draw(['A...', '....', '....']);
    expect(picture(grid, tilesOf(radius(2), place(3, 2), one(marks('A')), grid))).toEqual(['xxx.', 'xxx.', 'xx..']);
  });

  test('a straight line of width 0 runs from the tile after the user to the aim', () => {
    const { grid, marks } = draw(['.......', 'U.....A', '.......']);
    expect(picture(grid, tilesOf(line(0, false), one(marks('U')), one(marks('A')), grid))).toEqual(['.......', '.xxxxxx', '.......']);
  });

  test('a line of width 1 covers one tile either side', () => {
    const { grid, marks } = draw(['.......', 'U.....A', '.......', '.......']);
    expect(picture(grid, tilesOf(line(1, false), one(marks('U')), one(marks('A')), grid))).toEqual(['.xxxxxx', '.xxxxxx', '.xxxxxx', '.......']);
  });

  test('a slanted line takes one tile a column, rounding a half down the slope', () => {
    const { grid, marks } = draw(['U....', '.....', '....A']);
    expect(picture(grid, tilesOf(line(0, false), one(marks('U')), one(marks('A')), grid))).toEqual(['.....', '.xx..', '...xx']);
  });

  test('a line stops before a wall', () => {
    const { grid, marks } = draw(['.......', 'U..#..A', '.......']);
    expect(picture(grid, tilesOf(line(0, true), one(marks('U')), one(marks('A')), grid))).toEqual(['.......', '.xx#...', '.......']);
  });
});

describe('who a use catches', () => {
  const bodiesOf = (marks: (c: string) => Place[], ...ids: string[]) => ids.flatMap(id => marks(id).map(p => ({ id, place: p })));

  test('an arrow that does not pierce stops at the first body on its line', () => {
    const { grid, marks } = draw(['U.B.C.A']);
    const caught = inShape(line(0, false), one(marks('U')), one(marks('A')), grid, bodiesOf(marks, 'C', 'B'));
    expect(caught.hit.map(b => b.id)).toEqual(['B']);
  });

  test('a piercing line catches every body on it', () => {
    const { grid, marks } = draw(['U.B.C.A']);
    const caught = inShape(line(0, true), one(marks('U')), one(marks('A')), grid, bodiesOf(marks, 'C', 'B'));
    expect(caught.hit.map(b => b.id)).toEqual(['B', 'C']);
  });

  test('a blast catches the bodies inside it in full and those in its ring at the ring\'s share', () => {
    const { grid, marks } = draw([
      '.........',
      '.........',
      '..C......',
      '.........',
      '....A...D',
      '.....B...',
      '.........',
      '....E....',
      '.........',
    ]);
    const caught = inShape(radius(2, 3), place(0, 0), one(marks('A')), grid, bodiesOf(marks, 'B', 'C', 'D', 'E'));
    expect(caught.hit.map(b => b.id)).toEqual(['B']);
    expect(caught.ring.map(b => b.id)).toEqual(['C', 'E']);
  });
});

describe('the default places with no map', () => {
  test('eight of the party and twelve foes stand in two lines 8 tiles apart, with two rows behind the party and three behind the foes (table 5.2)', () => {
    const grid = openGrid(20, 14);
    const taken: Place[] = [];
    const join = (side: 'party' | 'foe'): Place => { const p = defaultPlace(side, taken, grid, R)!; taken.push(p); return p; };
    const party = Array.from({ length: 8 }, () => join('party'));
    const foes = Array.from({ length: 12 }, () => join('foe'));
    expect(party).toEqual([0, 1, 2, 3, 4, 5, 6, 7].map(x => place(x, 2)));
    expect(foes).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(x => place(x, 10)));
    expect(dist(party[0]!, foes[0]!)).toEqual(8);
  });

  test('a newcomer takes the first free tile of its side\'s line', () => {
    const grid = openGrid(20, 14);
    expect(defaultPlace('party', [place(1, 2)], grid, R)).toEqual(place(0, 2));
    expect(defaultPlace('party', [place(0, 2), place(1, 2)], grid, R)).toEqual(place(2, 2));
  });

  test('twelve on a side five tiles wide fill a second line one tile behind the first, then a third, on both sides', () => {
    const grid = openGrid(5, 14);
    const taken: Place[] = [];
    const join = (side: 'party' | 'foe'): Place => { const p = defaultPlace(side, taken, grid, R)!; taken.push(p); return p; };
    const foes = Array.from({ length: 12 }, () => join('foe'));
    const party = Array.from({ length: 12 }, () => join('party'));
    const at = (x: number, y: number): string => foes.some(p => same(p, place(x, y))) ? 'F' : party.some(p => same(p, place(x, y))) ? 'P' : '.';
    expect(Array.from({ length: 14 }, (_, y) => Array.from({ length: 5 }, (_, x) => at(x, y)).join(''))).toEqual([
      'PP...',
      'PPPPP',
      'PPPPP',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      'FFFFF',
      'FFFFF',
      'FF...',
      '.....',
    ]);
  });

  test('a side whose rows from its front line back to the edge are full has no place left, though rows in front are free', () => {
    const grid = openGrid(2, 13);
    const party = [0, 1, 2].flatMap(y => [place(0, y), place(1, y)]);
    const foes = [10, 11, 12].flatMap(y => [place(0, y), place(1, y)]);
    expect(defaultPlace('party', party, grid, R)).toBeNull();
    expect(defaultPlace('foe', foes, grid, R)).toBeNull();
    expect(defaultPlace('foe', foes.slice(1), grid, R)).toEqual(place(0, 10));
  });
});

describe('walking', () => {
  test('a walk goes around walls, and every second diagonal step costs 2', () => {
    const { grid, marks } = draw([
      '.....',
      '.###.',
      '..U..',
    ]);
    const reach = reachable(one(marks('U')), 4, grid, []);
    const at = (x: number, y: number): string => String(reach.find(r => same(r.place, place(x, y)))?.steps ?? (grid.tiles?.[y * 5 + x] === 'wall' ? '#' : '.'));
    expect([0, 1, 2].map(y => [0, 1, 2, 3, 4].map(x => at(x, y)).join(''))).toEqual([
      '34.43',
      '2###2',
      '21012',
    ]);
    expect(pathCost(one(marks('U')), place(2, 0), grid, [])).toEqual(5);
  });

  test('a body in the way makes the walk go the long way round', () => {
    const { grid, marks } = draw([
      '.....',
      '.###.',
      '..UBG',
    ]);
    expect(pathCost(one(marks('U')), one(marks('G')), grid, [])).toEqual(2);
    expect(pathCost(one(marks('U')), one(marks('G')), grid, marks('B'))).toEqual(8);
  });

  test('a walk cannot slip diagonally between two walls, but may pass the corner of one', () => {
    const shut = draw(['U#', '#G']);
    expect(pathCost(one(shut.marks('U')), one(shut.marks('G')), shut.grid, [])).toBeNull();
    const open = draw(['U#', '.G']);
    expect(pathCost(one(open.marks('U')), one(open.marks('G')), open.grid, [])).toEqual(1);
  });

  test('the way a walk goes is a chain of neighbouring tiles around walls and bodies, as long in 5-10-5 steps as its cost', () => {
    const { grid, marks } = draw([
      '.....',
      '.###.',
      '..UBG',
    ]);
    const from = one(marks('U')), to = one(marks('G')), way = walkPath(from, to, grid, marks('B'))!;
    expect(way.at(-1)).toEqual(to);
    let at = from, diagonals = 0;
    for (const p of way) {
      expect([Math.abs(p.x - at.x) <= 1 && Math.abs(p.y - at.y) <= 1, grid.tiles![p.y * 5 + p.x], same(p, one(marks('B')))]).toEqual([true, 'floor', false]);
      if (p.x !== at.x && p.y !== at.y) diagonals++;
      at = p;
    }
    // every second diagonal step costs 2 (the 5-10-5 count), so the walk's steps are its tiles and half its diagonals
    expect(way.length + Math.floor(diagonals / 2)).toEqual(pathCost(from, to, grid, marks('B'))!);
    expect(walkPath(from, from, grid, [])).toEqual([]);
    expect(walkPath(one(draw(['U#', '#G']).marks('U')), place(1, 1), draw(['U#', '#G']).grid, [])).toBeNull();
  });

  test('a dash runs the centre line a line ability uses, and a body or wall on it stops the dash', () => {
    const { grid, marks } = draw([
      'U....',
      '.....',
      '..B.#',
    ]);
    expect(straightPath(one(marks('U')), place(4, 1), grid, [])).toEqual([place(1, 0), place(2, 1), place(3, 1), place(4, 1)]); // a half rounds up
    expect(straightCost(one(marks('U')), place(4, 1), grid, [])).toEqual(dist(one(marks('U')), place(4, 1)));
    expect(straightPath(one(marks('U')), place(3, 2), grid, marks('B'))).toEqual([place(1, 1), place(2, 1), place(3, 2)]);
    expect(straightPath(one(marks('U')), place(4, 2), grid, [])).toBeNull();
    expect(straightPath(one(marks('U')), place(2, 2), grid, marks('B'))).toBeNull();
  });

  test('a walk lists the tiles it reaches by fewest steps, then top to bottom, then left to right', () => {
    const { grid, marks } = draw(['...', '.U.', '...']);
    expect(reachable(one(marks('U')), 1, grid, []).map(r => [r.place.x, r.place.y, r.steps])).toEqual([
      [1, 1, 0], [0, 0, 1], [1, 0, 1], [2, 0, 1], [0, 1, 1], [2, 1, 1], [0, 2, 1], [1, 2, 1], [2, 2, 1],
    ]);
  });
});

describe('stepping away from a use (rule 8a)', () => {
  // Table 3.C's blast: radius 2 with a ring to 3, centred one tile from the target, which needs 2 tiles to reach the ring and 3 to be out.
  const { grid, marks } = draw([
    '.........',
    '.........',
    '.........',
    '.........',
    '....A....',
    '....T....',
    '.........',
    '.........',
    '.........',
  ]);
  const cover = tilesOf(radius(2, 3), place(0, 0), one(marks('A')), grid);
  const target = one(marks('T'));

  test('a target that cannot move, or moves one tile, is caught and stays', () => {
    expect(dodge(target, tiles(0), cover, grid, [])).toEqual({ avoid: 'caught', to: target });
    expect(dodge(target, tiles(1), cover, grid, [])).toEqual({ avoid: 'caught', to: target });
  });

  test('with two tiles it reaches the ring, at the highest then leftmost of the nearest ring tiles', () => {
    expect(dodge(target, tiles(2), cover, grid, [])).toEqual({ avoid: 'ring', to: place(2, 6) });
  });

  test('with three tiles it gets out', () => {
    expect(dodge(target, tiles(3), cover, grid, [])).toEqual({ avoid: 'out', to: place(1, 6) });
  });

  test('a tile another body fills is not a place to step to', () => {
    expect(dodge(target, tiles(2), cover, grid, [place(2, 6)])).toEqual({ avoid: 'ring', to: place(6, 6) });
  });

  test('a target already out of the shape stays out where it is', () => {
    expect(dodge(place(8, 8), tiles(3), cover, grid, [])).toEqual({ avoid: 'out', to: place(8, 8) });
  });

  test('dodgeOptions lists every reachable tile with steps and avoid, and auto matches automatic dodge', () => {
    const out = dodgeOptions(target, tiles(3), cover, grid, []);
    expect(out.auto.avoid).toBe('out');
    expect(out.auto.place).toEqual(dodge(target, tiles(3), cover, grid, []).to);
    expect(out.tiles.some(t => same(t.place, target) && t.steps === 0 && t.avoid === 'caught')).toBe(true);
    expect(out.tiles.some(t => t.avoid === 'ring')).toBe(true);
    expect(out.tiles.some(t => t.avoid === 'out')).toBe(true);
    expect(out.tiles.length).toBe(reachable(target, 3, grid, []).length);

    // Reach 1 cannot leave the blast, yet still lists staying put + every reachable neighbor
    const caught = dodgeOptions(target, tiles(1), cover, grid, []);
    expect(caught.auto).toEqual({ place: target, steps: tiles(0), avoid: 'caught' });
    expect(caught.tiles.length).toBeGreaterThan(1);
    expect(caught.tiles.every(t => t.avoid === 'caught')).toBe(true);

    // Reach 0 offers only staying put
    const rooted = dodgeOptions(target, tiles(0), cover, grid, []);
    expect(rooted.tiles).toEqual([{ place: target, steps: tiles(0), avoid: 'caught' }]);
    expect(rooted.auto).toEqual({ place: target, steps: tiles(0), avoid: 'caught' });
  });

  test('dodgeOptions in ring-only mode selects staying put as auto, includes other ring and blast tiles, and respects rough ground steps', () => {
    const inRing = place(2, 6);
    const blocked = [place(1, 5), place(1, 6), place(1, 7), place(2, 7)];
    const opts = dodgeOptions(inRing, tiles(1), cover, grid, blocked);
    expect(opts.auto).toEqual({ place: inRing, steps: tiles(0), avoid: 'ring' });
    expect(opts.tiles.filter(t => t.avoid === 'ring').length).toBeGreaterThanOrEqual(2);
    expect(opts.tiles.some(t => t.avoid === 'caught')).toBe(true);
    expect(dodge(inRing, tiles(1), cover, grid, blocked)).toEqual({ avoid: 'ring', to: inRing });

    // Rough ground costs 2 steps
    const rough = draw(['T~..']);
    const roughOpts = dodgeOptions(one(rough.marks('T')), tiles(2), { hit: [place(0, 0)], ring: [] }, rough.grid, []);
    expect(roughOpts.tiles).toEqual([
      { place: place(0, 0), steps: tiles(0), avoid: 'caught' },
      { place: place(1, 0), steps: tiles(2), avoid: 'out' },
    ]);
    expect(roughOpts.auto).toEqual({ place: place(1, 0), steps: tiles(2), avoid: 'out' });
  });
});

describe('properties over seeded maps', () => {
  const SEEDS = Array.from({ length: 200 }, (_, i) => i + 1);
  const anyPlace = (r: ReturnType<typeof rng>, grid: Grid): Place => place(r.int(0, grid.w - 1), r.int(0, grid.h - 1));

  test('the distance is the same both ways', () => {
    for (const seed of SEEDS) {
      const r = rng(seed), grid = openGrid(20, 14), a = anyPlace(r, grid), b = anyPlace(r, grid);
      expect(dist(a, b)).toEqual(dist(b, a));
    }
  });

  test('a tile is in a radius exactly when its distance from the centre is at most the radius', () => {
    for (const seed of SEEDS) {
      const r = rng(seed), grid = openGrid(20, 14), centre = anyPlace(r, grid), size = r.int(0, 5);
      const cover = tilesOf(radius(size), centre, centre, grid);
      for (let y = 0; y < grid.h; y++) for (let x = 0; x < grid.w; x++) {
        const p = place(x, y);
        expect(cover.hit.some(q => same(p, q))).toBe(dist(centre, p) <= size);
      }
    }
  });

  test('on open floor a walk costs the distance', () => {
    for (const seed of SEEDS) {
      const r = rng(seed), grid = openGrid(12, 9), a = anyPlace(r, grid), b = anyPlace(r, grid);
      expect(pathCost(a, b, grid, [])).toEqual(dist(a, b));
    }
  });

  test('the tile a target steps to is never worse than staying, is free and is within its steps, and a rooted target stays', () => {
    const rank = { out: 0, ring: 1, caught: 2 } as const;
    for (const seed of SEEDS) {
      const r = rng(seed);
      const tilesList: Terrain[] = Array.from({ length: 12 * 9 }, () => r.chance(0.12) ? 'wall' : 'floor');
      const grid: Grid = { w: 12, h: 9, tiles: tilesList };
      const floor = (p: Place): boolean => tilesList[p.y * grid.w + p.x] === 'floor';
      const target = anyPlace(r, grid);
      if (!floor(target)) continue;
      const bodies = Array.from({ length: r.int(0, 6) }, () => anyPlace(r, grid)).filter(p => floor(p) && !same(p, target));
      const cover = tilesOf(radius(r.int(0, 3), r.chance(0.5) ? r.int(3, 5) : null), target, anyPlace(r, grid), grid);
      const staying = cover.hit.some(q => same(q, target)) ? 'caught' : cover.ring.some(q => same(q, target)) ? 'ring' : 'out';
      const can = r.int(0, 4);
      const end = dodge(target, tiles(can), cover, grid, bodies);
      expect(rank[end.avoid]).toBeLessThanOrEqual(rank[staying]);
      expect(floor(end.to) && !bodies.some(b => same(b, end.to))).toBe(true);
      expect(pathCost(target, end.to, grid, bodies)!).toBeLessThanOrEqual(can);
      expect(dodge(target, tiles(0), cover, grid, bodies)).toEqual({ avoid: staying, to: target });
    }
  });
});

describe('terrain: walls, cover, rough ground and pits (the TERRAIN table)', () => {
  test('a blast stops at a wall: a tile the centre cannot see past the wall is safe, and it does not wrap round the corner', () => {
    const { grid, marks } = draw([
      '.......',
      '...#...',
      '...#...',
      '.A.#...',
      '...#...',
      '.......',
    ]);
    // radius 3 by the 5-10-5 count; (3, 5) is in reach past the wall's end, (4, 3) is behind it
    expect(picture(grid, tilesOf(radius(3), one(marks('A')), one(marks('A')), grid))).toEqual([
      'xxx....',
      'xxx#...',
      'xxx#...',
      'xxx#...',
      'xxx#...',
      'xxxx...',
    ]);
  });

  test('a touch needs a line to its target: through a wall it takes nobody', () => {
    const { grid, marks } = draw(['A.#.B']);
    expect(tilesOf({ kind: 'touch', reach: tiles(6) }, one(marks('A')), one(marks('B')), grid).hit).toEqual([]);
    expect(tilesOf({ kind: 'touch', reach: tiles(6) }, one(marks('A')), place(1, 0), grid).hit).toEqual([place(1, 0)]);
  });

  test('rough ground costs two steps to enter: a stride of 6 crosses 3 tiles of it, and a dash across it costs as much', () => {
    const { grid, marks } = draw(['A~~~~~~~']);
    const far = reachable(one(marks('A')), 6, grid, []).map(r => r.place.x);
    expect(Math.max(...far)).toBe(3);
    expect(pathCost(one(marks('A')), place(3, 0), grid, [])).toBe(tiles(6));
    expect(straightCost(one(marks('A')), place(3, 0), grid, [])).toBe(tiles(6));
  });

  test('a pit holds no body, so a walk goes round it, but a shot and an eye pass over it', () => {
    const { grid, marks } = draw([
      '.....',
      'A._.B',
      '.....',
    ]);
    expect(walkPath(one(marks('A')), one(marks('B')), grid, [])!.some(p => same(p, place(2, 1)))).toBe(false);
    // round it: a step, two diagonals (the second costs 2 by the 5-10-5 count) and a step
    expect(pathCost(one(marks('A')), one(marks('B')), grid, [])).toBe(tiles(5));
    expect(tilesOf(line(0, false), one(marks('A')), one(marks('B')), grid).hit).toContainEqual(one(marks('B')));
    expect(sees(one(marks('A')), one(marks('B')), grid)).toBe(true);
  });

  test('cover holds a body and stops nothing: a walk and a line go through it', () => {
    const { grid, marks } = draw(['A.o.B']);
    expect(pathCost(one(marks('A')), one(marks('B')), grid, [])).toBe(tiles(4));
    expect(tilesOf(line(0, true), one(marks('A')), one(marks('B')), grid).hit).toHaveLength(4);
  });
});

describe('what the party sees (seenBy)', () => {
  const v = (p: Place, up = true, side: 'party' | 'foe' = 'party') => ({ place: p, side, up });
  const see = (grid: Grid, viewers: ReturnType<typeof v>[], sight = 25) => seenBy('party', viewers, grid, tiles(sight));
  const lit = (grid: Grid, set: Set<number>) => Array.from({ length: grid.h }, (_, y) => Array.from({ length: grid.w }, (_, x) =>
    grid.tiles?.[y * grid.w + x] === 'wall' ? '#' : set.has(y * grid.w + x) ? '+' : ' ').join(''));

  test('a wall hides what is behind it, and the wall itself is seen', () => {
    const { grid, marks } = draw([
      '......',
      'A..#..',
      '......',
    ]);
    expect(lit(grid, see(grid, [v(one(marks('A')))]))).toEqual([
      '++++++',
      '+++#  ',
      '++++++',
    ]);
  });

  test('a corner reveals as a body steps past it: from behind the wall the room beyond is dark, from its end it is seen', () => {
    const { grid, marks } = draw([
      'A....',
      '####.',
      '...B.',
    ]);
    const behind = see(grid, [v(one(marks('A')))]), past = see(grid, [v(place(4, 0))]);
    const b = one(marks('B'));
    expect([behind.has(b.y * grid.w + b.x), past.has(b.y * grid.w + b.x)]).toEqual([false, true]);
  });

  test('sight is mutual: a body sees a tile exactly when a body there sees it back', () => {
    const { grid } = draw([
      '.#....#.',
      '...#....',
      '#....#..',
      '..#.....',
    ]);
    const all = Array.from({ length: grid.w * grid.h }, (_, i) => place(i % grid.w, Math.floor(i / grid.w)));
    for (const a of all) for (const b of all) expect(sees(a, b, grid)).toBe(sees(b, a, grid));
  });

  test('the party sees the union of what each of its bodies that is up sees; a down body and a foe add nothing', () => {
    const { grid, marks } = draw([
      'A.#.B',
    ]);
    const a = one(marks('A')), b = one(marks('B'));
    expect([...see(grid, [v(a), v(b)])].sort((x, y) => x - y)).toEqual([0, 1, 2, 3, 4]);
    expect([...see(grid, [v(a), v(b, false)])].sort((x, y) => x - y)).toEqual([0, 1, 2]);
    expect([...see(grid, [v(a), v(b, true, 'foe')])].sort((x, y) => x - y)).toEqual([0, 1, 2]);
  });

  test('sight reaches its range by the 5-10-5 distance and no further', () => {
    const grid = openGrid(10, 1);
    expect([...see(grid, [v(place(0, 0))], 4)].sort((x, y) => x - y)).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('a push or a pull (shovePath, kits design 8.3, table 8.9.3)', () => {
  const at = (rows: string[]) => { const d = draw(rows); return { ...d, U: one(d.marks('U')), T: one(d.marks('T')) }; };

  test('a push goes tile by tile away from its anchor on the centre line and stops before a wall', () => {
    const m = at(['U.T..#..']);
    expect(shovePath(m.U, m.T, 'away', 3, m.grid, [])).toEqual([place(3, 0), place(4, 0)]);
  });

  test('a pull stops next to its anchor, and a body in the way stops it before that body', () => {
    const m = at(['U....T..']);
    expect(shovePath(m.U, m.T, 'toward', 9, m.grid, [])).toEqual([place(4, 0), place(3, 0), place(2, 0), place(1, 0)]);
    expect(shovePath(m.U, m.T, 'toward', 9, m.grid, [place(2, 0)])).toEqual([place(4, 0), place(3, 0)]);
  });

  test('a pit and the map\'s edge stop it: nothing falls in; rough ground costs two of its steps', () => {
    expect(shovePath(place(0, 0), place(1, 0), 'away', 3, at(['UT_...']).grid, [])).toEqual([]);
    expect(shovePath(place(0, 0), place(2, 0), 'away', 3, at(['U.T']).grid, [])).toEqual([]);
    const m = at(['UT~....']);
    expect(shovePath(m.U, m.T, 'away', 3, m.grid, [])).toEqual([place(2, 0), place(3, 0)]);
  });

  test('on a diagonal it follows the line from the anchor, and a body on its anchor\'s tile does not move', () => {
    const m = at(['U....', '.T...', '.....', '.....']);
    expect(shovePath(m.U, m.T, 'away', 2, m.grid, [])).toEqual([place(2, 2), place(3, 3)]);
    expect(shovePath(m.U, m.U, 'away', 2, m.grid, [])).toEqual([]);
  });
});

describe('multi-tile footprints (unit 8a-1)', () => {
  const F2: Foot = { w: 2, h: 2 };
  const F3: Foot = { w: 3, h: 3 };
  const stand = (x: number, y: number, foot?: Foot): Stand => (foot ? { place: place(x, y), foot } : { place: place(x, y) });

  test('covered lists tiles row by row from top-left, covers tests membership, and filled flattens mixed stands', () => {
    expect(covered(stand(3, 4))).toEqual([place(3, 4)]);
    expect(covered(stand(3, 4, ONE))).toEqual([place(3, 4)]);
    expect(covered(stand(2, 3, F2))).toEqual([place(2, 3), place(3, 3), place(2, 4), place(3, 4)]);
    expect(covered(stand(1, 1, F3))).toEqual([
      place(1, 1), place(2, 1), place(3, 1),
      place(1, 2), place(2, 2), place(3, 2),
      place(1, 3), place(2, 3), place(3, 3),
    ]);

    const troll = stand(2, 3, F2);
    for (const p of covered(troll)) expect(covers(troll, p)).toBe(true);
    for (const p of [place(1, 3), place(4, 3), place(2, 2), place(2, 5)]) expect(covers(troll, p)).toBe(false);

    expect(filled([stand(0, 0), troll])).toEqual([place(0, 0), place(2, 3), place(3, 3), place(2, 4), place(3, 4)]);
  });

  test('nearest clamps into the footprint and reach measures 5-10-5 from that nearest tile', () => {
    const dragon = stand(3, 3, F3); // covers 3..5 x 3..5
    expect(nearest(dragon, place(0, 0))).toEqual(place(3, 3));
    expect(nearest(dragon, place(4, 0))).toEqual(place(4, 3));
    expect(nearest(dragon, place(9, 4))).toEqual(place(5, 4));
    expect(nearest(dragon, place(9, 9))).toEqual(place(5, 5));
    expect(nearest(dragon, place(4, 4))).toEqual(place(4, 4));
    expect(nearest(stand(2, 2), place(9, 9))).toEqual(place(2, 2));

    expect(reach(dragon, place(6, 6))).toEqual(tiles(1));
    expect(reach(dragon, place(7, 7))).toEqual(tiles(3)); // gap 2, 2 -> 5-10-5 = 3
    expect(reach(dragon, place(4, 4))).toEqual(tiles(0));
  });

  test('between gives 1 from all 12 adjacent tiles around 2x2 and all 16 around 3x3, and 5-10-5 over the gap', () => {
    const countAdjacent = (s: Stand, gridW: number, gridH: number): Place[] => {
      const adj: Place[] = [];
      for (let y = 0; y < gridH; y++) for (let x = 0; x < gridW; x++) {
        if (between(s, stand(x, y)) === 1) adj.push(place(x, y));
      }
      return adj;
    };
    expect(countAdjacent(stand(3, 3, F2), 10, 10)).toHaveLength(12);
    expect(countAdjacent(stand(3, 3, F3), 10, 10)).toHaveLength(16);

    // 5-10-5 over the gap between two large bodies: 2x2 at (1, 1) [1..2] and 3x3 at (5, 5) [5..7] -> gap (3, 3) -> 4
    expect(between(stand(1, 1, F2), stand(5, 5, F3))).toEqual(tiles(4));
    // Overlapping footprints have distance 0
    expect(between(stand(2, 2, F2), stand(3, 3, F2))).toEqual(tiles(0));

    // Seeded property: between matches brute-force minimum dist over all covered pairs
    const r = rng(42);
    const feetChoices: Foot[] = [ONE, F2, F3, { w: 2, h: 3 }];
    for (let i = 0; i < 100; i++) {
      const a = stand(r.int(0, 10), r.int(0, 10), feetChoices[r.int(0, feetChoices.length - 1)]!);
      const b = stand(r.int(0, 10), r.int(0, 10), feetChoices[r.int(0, feetChoices.length - 1)]!);
      const brute = Math.min(...covered(a).flatMap(p => covered(b).map(q => dist(p, q))));
      expect(between(a, b)).toEqual(tiles(brute));
      expect(between(a, b)).toEqual(between(b, a));
    }
  });

  test('aimTile picks the nearest covered tile the user sees, breaks ties by lowest y then x, and falls back to nearest when blocked', () => {
    // Open floor tie break: user at (0, 1), 2x2 target at (3, 0) -> (3, 0) and (3, 1) tie at dist 3 -> lowest y wins: (3, 0)
    const open = openGrid(8, 8);
    expect(aimTile(stand(0, 1), stand(3, 0, F2), open)).toEqual(place(3, 0));
    // Horizontal tie break: user at (3, 0), 3x3 target at (2, 2) -> (2, 2), (3, 2), (4, 2) tie at dist 2 -> lowest x wins: (2, 2)
    expect(aimTile(stand(3, 0), stand(2, 2, F3), open)).toEqual(place(2, 2));

    // Sight preference: wall blocks (3, 0) so visible (3, 1) wins over unseen (3, 0)
    const partial = draw([
      '..#.....',
      'U.......',
      '........',
    ]);
    expect(aimTile(stand(0, 1), stand(3, 0, F2), partial.grid)).toEqual(place(3, 1));

    // Sight preference beats closer unseen tiles when a further covered tile is visible
    const peek = draw([
      'U##.....',
      '........',
      '........',
      '........',
    ]);
    // Target 3x3 at (3, 0) covers (3..5, 0..2); walls at (1, 0) and (2, 0) block (3, 0) (dist 3) and (3, 1) (dist 3);
    // (3, 2) (dist 4) is seen via (1, 1)-(2, 1) and wins over the closer unseen tiles.
    expect(aimTile(stand(0, 0), stand(3, 0, F3), peek.grid)).toEqual(place(3, 2));

    // Full wall blocks every tile -> falls back to nearest with lowest y then x
    const walled = draw([
      '..#.....',
      'U.#.....',
      '..#.....',
    ]);
    expect(aimTile(stand(0, 1), stand(3, 0, F2), walled.grid)).toEqual(place(3, 0));

    // 1x1 target always returns its own place
    expect(aimTile(stand(0, 1), stand(5, 1), walled.grid)).toEqual(place(5, 1));
  });

  test('fits checks grid bounds, walls, pits, and blocked tiles across the whole footprint', () => {
    const { grid } = draw([
      '....#',
      '.....',
      '.._..',
      '.....',
    ]);
    expect(fits(grid, place(0, 0), F2, [])).toBe(true);
    expect(fits(grid, place(3, 0), F2, [])).toBe(false); // wall at (4, 0)
    expect(fits(grid, place(1, 1), F2, [])).toBe(false); // pit at (2, 2)
    expect(fits(grid, place(4, 2), F2, [])).toBe(false); // off right edge
    expect(fits(grid, place(0, 3), F2, [])).toBe(false); // off bottom edge
    expect(fits(grid, place(-1, 0), F2, [])).toBe(false); // negative x
    expect(fits(grid, place(0, 0), F2, [place(1, 1)])).toBe(false); // blocked corner
    expect(fits(grid, place(0, 0), F2, [place(2, 0)])).toBe(true); // adjacent blocker is clear
  });

  test('walk and reachable enforce footprint width through gaps, walls, bodies, diagonal squeeze, and highest rough enter cost', () => {
    // 1-tile doorway blocks 2x2; 2-tile doorway passes 2x2 and blocks 3x3; 3-tile doorway passes 3x3
    const gap1 = draw([
      '.....#.....',
      '.....#.....',
      '...........',
      '.....#.....',
      '.....#.....',
    ]);
    expect(pathCost(place(0, 1), place(7, 1), gap1.grid, [], F2)).toBeNull();

    const gap2 = draw([
      '.....#.....',
      '...........',
      '...........',
      '.....#.....',
      '.....#.....',
    ]);
    expect(pathCost(place(0, 1), place(7, 1), gap2.grid, [], F2)).toEqual(tiles(7));
    expect(pathCost(place(0, 1), place(7, 1), gap2.grid, [], F3)).toBeNull();

    const gap3 = draw([
      '.....#.....',
      '...........',
      '...........',
      '...........',
      '.....#.....',
    ]);
    expect(pathCost(place(0, 1), place(7, 1), gap3.grid, [], F3)).toEqual(tiles(7));

    // A single blocking tile in the path forces a 2x2 body around it
    const bodyBlock = openGrid(6, 5);
    const way = walkPath(place(0, 0), place(4, 0), bodyBlock, [place(2, 1)], F2)!;
    expect(way).not.toBeNull();
    expect(way.at(-1)).toEqual(place(4, 0));
    for (const p of way) expect(covers({ place: p, foot: F2 }, place(2, 1))).toBe(false);

    // Diagonal squeeze: 2x2 at (0, 0) trying diagonal to (1, 1) when walls sit at (2, 0) and (0, 2)
    // Orthogonal steps (1, 0) hits (2, 0) and (0, 1) hits (0, 2) -> diagonal squeeze blocked!
    const squeeze = draw([
      '..#',
      '...',
      '#..',
    ]);
    expect(pathCost(place(0, 0), place(1, 1), squeeze.grid, [], F2)).toBeNull();
    // Open one corner wall -> diagonal step succeeds in 1 step
    const cornerOpen = draw([
      '..#',
      '...',
      '...',
    ]);
    expect(pathCost(place(0, 0), place(1, 1), cornerOpen.grid, [], F2)).toEqual(tiles(1));

    // Highest enter cost among covered tiles: 2x2 stepping onto a single rough tile pays 2 instead of 1
    const rough = draw([
      '....',
      '..~.',
      '....',
    ]);
    expect(pathCost(place(0, 0), place(1, 0), rough.grid, [], F2)).toEqual(tiles(2));
    expect(pathCost(place(0, 0), place(2, 0), rough.grid, [], F2)).toEqual(tiles(4)); // both (1,0) and (2,0) cover (2,1)

    // Off-grid target for walkPath returns null
    expect(walkPath(place(0, 0), place(3, 0), rough.grid, [], F2)).toBeNull();
  });

  test('straightPath and straightCost check the whole footprint along the dash and pay highest covered enter cost', () => {
    const clear = draw([
      '......',
      '......',
      '......',
    ]);
    expect(straightPath(place(0, 0), place(4, 0), clear.grid, [], F2)).toEqual([place(1, 0), place(2, 0), place(3, 0), place(4, 0)]);
    expect(straightCost(place(0, 0), place(4, 0), clear.grid, [], F2)).toEqual(tiles(4));
    // Wall or body touching bottom row of 2x2 blocks the dash
    expect(straightPath(place(0, 0), place(4, 0), clear.grid, [place(3, 1)], F2)).toBeNull();
    // Destination extending off grid is rejected
    expect(straightPath(place(0, 0), place(5, 0), clear.grid, [], F2)).toBeNull();

    // Rough tile under bottom row of 2x2 adds +1 per step touching it
    const roughDash = draw([
      '......',
      '..~...',
      '......',
    ]);
    expect(straightCost(place(0, 0), place(3, 0), roughDash.grid, [], F2)).toEqual(tiles(5)); // 3 base + 2 steps covering (2,1)
  });

  test('inShape catches a large body once, prefers hit over ring, and stops non-piercing lines at the first body', () => {
    const grid = openGrid(10, 10);
    const dragon = { id: 'kamish', place: place(4, 4), foot: F3 }; // covers 4..6 x 4..6
    const hunter = { id: 'h1', place: place(8, 5) };

    // Radius covering multiple hit and ring tiles of dragon catches it once in hit, never in ring
    const blast = inShape(radius(1, 2), place(0, 0), place(4, 4), grid, [dragon]);
    expect(blast.hit.map(b => b.id)).toEqual(['kamish']);
    expect(blast.ring).toEqual([]);

    // Radius whose ring alone clips one corner of dragon catches it once in ring
    const edgeRing = inShape(radius(1, 2), place(0, 0), place(2, 4), grid, [dragon]);
    expect(edgeRing.hit).toEqual([]);
    expect(edgeRing.ring.map(b => b.id)).toEqual(['kamish']);

    // Non-piercing line stops at dragon even though dragon spans 3 tiles and hunter stands behind it
    const shot = inShape(line(0, false), place(1, 5), place(9, 5), grid, [hunter, dragon]);
    expect(shot.hit.map(b => b.id)).toEqual(['kamish']);

    // Piercing line hits dragon once and continues to hunter behind it
    const pierce = inShape(line(0, true), place(1, 5), place(9, 5), grid, [hunter, dragon]);
    expect(pierce.hit.map(b => b.id)).toEqual(['kamish', 'h1']);
  });

  test('dodgeOptions and dodge score a large body by its worst covered tile and keep its whole footprint clear', () => {
    const grid = openGrid(10, 10);
    // Cover: hit on column 2..3, ring on column 4; 2x2 body starts at (2, 2) covering x=2..3
    const hitTiles = [place(2, 2), place(3, 2), place(2, 3), place(3, 3)];
    const ringTiles = [place(4, 2), place(4, 3)];
    const cover: Cover = { hit: hitTiles, ring: ringTiles };

    // With 1 step: moving right to (3, 2) still covers hit (3, 2) -> caught; moving left to (1, 2) still covers hit (2, 2) -> caught;
    // moving up to (2, 1) still covers hit (2, 2) -> caught. Staying at (2, 2) is auto.
    expect(dodge(place(2, 2), tiles(1), cover, grid, [], F2)).toEqual({ avoid: 'caught', to: place(2, 2) });

    // With 2 steps: (1, 0) (1 diagonal + 1 north = 2 steps) puts all 4 tiles (1..2, 0..1) out and beats (2, 0) by lowest x!
    expect(dodge(place(2, 2), tiles(2), cover, grid, [], F2)).toEqual({ avoid: 'out', to: place(1, 0) });

    // With hit covering rows 0..3 cols 2..3 and ring col 4, moving right 2 steps to (4, 2) leaves x=4 in ring, x=5 out -> worst tile is 'ring'
    const tallCover: Cover = {
      hit: [0, 1, 2, 3, 4, 5].flatMap(y => [place(2, y), place(3, y)]),
      ring: [0, 1, 2, 3, 4, 5].map(y => place(4, y)),
    };
    const leftWall = [0, 1, 2, 3, 4, 5].map(y => place(0, y));
    const opts = dodgeOptions(place(2, 2), tiles(2), tallCover, grid, leftWall, F2);
    expect(opts.tiles.find(t => same(t.place, place(4, 2)))?.avoid).toBe('ring');
    // (4, 1) takes 2 steps (diagonal to (3, 1) + east to (4, 1)) and beats (4, 2) by lowest y
    expect(opts.auto).toEqual({ place: place(4, 1), steps: tiles(2), avoid: 'ring' });
    // With 3 steps, (5, 1) puts all 4 tiles (5..6, 1..2) completely out and beats (5, 2) by lowest y
    expect(dodge(place(2, 2), tiles(3), tallCover, grid, leftWall, F2)).toEqual({ avoid: 'out', to: place(5, 1) });
  });

  test('defaultPlace aligns the front row on the line row, extends away from the other side, and returns null when full', () => {
    const arena = openGrid(20, 14);
    // 3x3 foe on 20x14 (lineBack 2, lineGap 8 -> front row 10): takes place(0, 10), covering rows 10..12
    const kamishAt = defaultPlace('foe', [], arena, R, F3)!;
    expect(kamishAt).toEqual(place(0, 10));
    expect(covered({ place: kamishAt, foot: F3 }).map(p => p.y)).toEqual([10, 10, 10, 11, 11, 11, 12, 12, 12]);

    // Second 3x3 foe beside it starts at x = 3, y = 10
    expect(defaultPlace('foe', covered({ place: kamishAt, foot: F3 }), arena, R, F3)).toEqual(place(3, 10));

    // When front row 10 has a blocker across x, 3x3 foe steps back to row 11 (covering rows 11..13)
    const row10Full = Array.from({ length: 20 }, (_, x) => place(x, 10));
    expect(defaultPlace('foe', row10Full, arena, R, F3)).toEqual(place(0, 11));

    // When rows 10 and 11 are blocked, row 12 cannot hold a 3x3 (would reach y=14) -> null
    const rows10And11Full = [...row10Full, ...Array.from({ length: 20 }, (_, x) => place(x, 11))];
    expect(defaultPlace('foe', rows10And11Full, arena, R, F3)).toBeNull();

    // Party 2x2 aligns bottom row on lineBack (row 2) and extends away to row 1 -> top-left (0, 1)
    expect(defaultPlace('party', [], arena, R, F2)).toEqual(place(0, 1));
    // Party 3x3 aligns bottom row on row 2 and extends away to row 0 -> top-left (0, 0)
    expect(defaultPlace('party', [], arena, R, F3)).toEqual(place(0, 0));
  });

  test('seenBy lights from every covered tile of a large viewer', () => {
    const { grid } = draw([
      '....',
      '..#.',
      '....',
    ]);
    // 1x1 at (0, 1) cannot see (3, 1) behind wall at (2, 1); 2x2 at (0, 1) covers (1, 2) which sees past the wall to (3, 1)
    const small = seenBy('foe', [{ place: place(0, 1), side: 'foe', up: true }], grid, 5);
    const large = seenBy('foe', [{ place: place(0, 1), side: 'foe', up: true, foot: F2 }], grid, 5);
    expect(small.has(1 * 4 + 3)).toBe(false);
    expect(large.has(1 * 4 + 3)).toBe(true);
  });

  test('early-exit pathCost matches full-BFS reachable on maps with walls, rough ground, pits, and 1x1 or 2x2 bodies', () => {
    const oldPathCost = (from: Place, to: Place, grid: Grid, bodies: readonly Place[], foot: Foot = ONE) =>
      reachable(from, Infinity, grid, bodies, foot).find(r => r.place.x === to.x && r.place.y === to.y)?.steps ?? null;

    // Handcrafted mixed-terrain map with a rough shortcut vs clear detour, a walled-off pocket, and a 2x2 obstacle.
    const mixed = draw([
      '....#....',
      '.~~.#....',
      '.~~..._..',
      '....##...',
      '.........',
      '....#..#.',
      '....#..#.',
    ]);
    const bigBody = covered({ place: place(5, 4), foot: F2 });
    const obstacleBodies = [place(2, 4), ...bigBody];
    for (const foot of [ONE, F2] as const) {
      const from = place(0, 0);
      for (let y = 0; y < mixed.grid.h; y++) {
        for (let x = 0; x < mixed.grid.w; x++) {
          const to = place(x, y);
          const expected = oldPathCost(from, to, mixed.grid, obstacleBodies, foot);
          expect(pathCost(from, to, mixed.grid, obstacleBodies, foot), `${foot.w}x${foot.h} to (${x},${y})`).toEqual(expected);
          const wp = walkPath(from, to, mixed.grid, obstacleBodies, foot);
          if (expected === null || x + foot.w > mixed.grid.w || y + foot.h > mixed.grid.h) {
            expect(wp, `walkPath ${foot.w}x${foot.h} to (${x},${y})`).toBeNull();
          } else {
            expect(wp, `walkPath ${foot.w}x${foot.h} to (${x},${y})`).not.toBeNull();
            if (same(from, to)) {
              expect(wp, `walkPath self ${foot.w}x${foot.h}`).toEqual([]);
            } else {
              expect(wp![wp!.length - 1], `walkPath end ${foot.w}x${foot.h} to (${x},${y})`).toEqual(to);
              let prev = from;
              for (const step of wp!) {
                expect(
                  Math.max(Math.abs(step.x - prev.x), Math.abs(step.y - prev.y)),
                  `walkPath neighbour ${foot.w}x${foot.h} (${prev.x},${prev.y})->(${step.x},${step.y})`,
                ).toBe(1);
                prev = step;
              }
            }
          }
        }
      }
      // Out-of-bounds targets return null for both old and new.
      for (const bad of [place(-1, 0), place(0, -1), place(mixed.grid.w, 0), place(0, mixed.grid.h)]) {
        expect(pathCost(from, bad, mixed.grid, obstacleBodies, foot)).toEqual(oldPathCost(from, bad, mixed.grid, obstacleBodies, foot));
      }
    }

    // Off-grid start (-1, 0) has tile index -1; with no goal (`reachable`), walk must not early-exit at tile -1.
    expect(reachable(place(-1, 0), 2, openGrid(4, 4), []).some(r => same(r.place, place(0, 0)))).toBe(true);

    // Seeded maps with walls, rough ground, pits, cover, blocking 1x1 and 2x2 bodies, and 1x1 or 2x2 movers.
    const palette: readonly Terrain[] = ['floor', 'floor', 'floor', 'floor', 'rough', 'rough', 'wall', 'cover', 'pit'];
    for (let seed = 1; seed <= 40; seed++) {
      const r = rng(1000 + seed);
      const w = 10, h = 8;
      const tilesList: Terrain[] = Array.from({ length: w * h }, () => palette[r.int(0, palette.length - 1)]!);
      const grid: Grid = { w, h, tiles: tilesList };
      const foot = seed % 2 === 0 ? F2 : ONE;
      const from = place(r.int(0, w - foot.w), r.int(0, h - foot.h));
      // Clear start footprint so the mover can leave it.
      for (const p of covered({ place: from, foot })) tilesList[p.y * w + p.x] = 'floor';
      // Add blocking 1x1 and 2x2 bodies away from `from`.
      const startSet = new Set(covered({ place: from, foot }).map(p => p.y * w + p.x));
      const bodies: Place[] = [];
      for (let b = 0; b < 4; b++) {
        const bf = b === 0 ? F2 : ONE;
        const bp = place(r.int(0, w - bf.w), r.int(0, h - bf.h));
        const cov = covered({ place: bp, foot: bf });
        if (cov.every(p => !startSet.has(p.y * w + p.x))) bodies.push(...cov);
      }
      const refMap = new Map(reachable(from, Infinity, grid, bodies, foot).map(m => [m.place.y * w + m.place.x, m.steps]));
      for (let t = 0; t < 25; t++) {
        const to = t === 0 ? from : place(r.int(0, w - 1), r.int(0, h - 1));
        const expected = refMap.get(to.y * w + to.x) ?? null;
        expect(pathCost(from, to, grid, bodies, foot), `seed ${seed} ${foot.w}x${foot.h} (${from.x},${from.y})->(${to.x},${to.y})`).toEqual(expected);
      }
    }
  });
});
