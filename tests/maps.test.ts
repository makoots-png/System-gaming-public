// A battle map (src/core/registry/maps.ts): what parseBattleMap keeps of a saved or shared map, and how a fight starts on
// one. The expected values come from the bounds in MAP_BOUNDS and the terrain table in space.ts.
import { describe, expect, test } from 'bun:test';
import { RULES } from '../src/core/rules.ts';
import { place, pathCost, TERRAIN, TERRAINS } from '../src/core/combat/space.ts';
import { MAX_ZONES } from '../src/core/combat/zones.ts';
import {
  fightMapOf,
  gridOfMap,
  isSeedMapId,
  MAP_BOUNDS,
  mapFromForm,
  mapId,
  mapOf,
  mapToForm,
  openArena,
  parseBattleMap,
  seedMapBySlug,
  seedMapId,
  seedMaps,
  starterBattleMap,
  STARTER_MAP_ID,
  TIDEWALL_CANNERY_MAP,
} from '../src/core/registry/maps.ts';
import { packOf, parsePack } from '../src/core/pack.ts';
import { freshSave } from '../src/core/save.ts';
import { dev } from './fixtures/ids.ts';

/** A 6 by 4 room: a wall round the edge, rough ground and cover inside. */
const ROOM = '#######....##.~o.#######';
const read = (v: Record<string, unknown>) => parseBattleMap({ name: 'Room', w: 6, h: 4, tiles: ROOM, ...v }, RULES);

describe('a battle map', () => {
  test('only a map with no name is refused; a name is cut to 40 characters and its spaces folded', () => {
    expect(parseBattleMap({ w: 6 }, RULES)).toBeNull();
    expect(parseBattleMap({ name: '   ' }, RULES)).toBeNull();
    expect(parseBattleMap('Room', RULES)).toBeNull();
    expect(read({ name: `  Old   ${'x'.repeat(50)}` })!.name).toBe(`Old ${'x'.repeat(36)}`);
  });

  test('its size is 4 to 40 each way, else the open arena\'s; a tile text of another length is all floor', () => {
    expect([read({})!.w, read({})!.h, read({})!.tiles]).toEqual([6, 4, ROOM]);
    expect([read({ w: 41 })!.w, read({ h: 3 })!.h]).toEqual([RULES.fight.grid.w, RULES.fight.grid.h]);
    expect(read({ w: MAP_BOUNDS.size[1], h: MAP_BOUNDS.size[1], tiles: '' })!.tiles).toBe('.'.repeat(1600));
  });

  test('a character no terrain has is floor, and every terrain\'s character reads back as itself', () => {
    expect(read({ tiles: 'X'.repeat(24) })!.tiles).toBe('.'.repeat(24));
    const all = TERRAINS.map(t => TERRAIN[t].char).join('').padEnd(24, '.');
    expect(read({ tiles: all })!.tiles).toBe(all);
  });

  test('a start off the map, on a tile no body stands on, or named twice is dropped; at most 12 a side', () => {
    const starts = { party: [{ x: 1, y: 1 }, { x: 0, y: 0 }, { x: 9, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 2 }], foe: [{ x: 2, y: 2 }, { x: 4, y: 2 }] };
    expect(read({ starts })!.starts).toEqual({ party: [place(1, 1), place(2, 2)], foe: [place(4, 2)] });
    const wide = Array.from({ length: 20 }, (_, i) => ({ x: i, y: 0 }));
    expect(parseBattleMap({ name: 'Field', starts: { party: wide } }, RULES)!.starts.party).toHaveLength(MAP_BOUNDS.starts);
  });

  test('a zone that does not read, or lies around an anchor, is dropped; a map\'s zone is owned by nobody and lasts until removed; at most 16', () => {
    const lava = { id: 'z1', name: 'Lava', ground: { kind: 'tiles', tiles: [{ x: 1, y: 1 }] }, ops: [{ op: 'damage', type: 'arcane', amount: { kind: 'number', value: 5 } }], until: 3000, owner: 'c1' };
    const ring = { ...lava, id: 'z3', ground: { kind: 'around', anchor: { kind: 'place', at: { x: 2, y: 2 } }, radius: 1 } };
    const m = read({ zones: [lava, { id: 'z2', name: 'Bad', ground: { kind: 'tiles', tiles: [{ x: 9, y: 9 }] }, ops: [] }, ring, { name: 'No id' }] })!;
    expect(m.zones).toEqual([{ ...lava, until: null, owner: null, endsWithOwner: false, spares: null, tier: 0, ground: { kind: 'tiles', tiles: [place(1, 1)] } }]);
    expect(read({ zones: Array.from({ length: 20 }, (_, i) => ({ ...lava, id: `z${i}` })) })!.zones).toHaveLength(MAX_ZONES);
  });

  test('sight is 1 to 128 tiles, else the rules\'; fog is on only when it is true', () => {
    expect([read({ sight: 6 })!.sight, read({ sight: 0 })!.sight, read({ sight: 2.5 })!.sight]).toEqual([6, RULES.fight.sight, RULES.fight.sight]);
    expect([read({ fog: true })!.fog, read({ fog: 'yes' })!.fog]).toEqual([true, false]);
  });

  test('the open arena is the rules\' grid of floor with no zones and no fog, and its grid is open floor', () => {
    const a = openArena(RULES);
    expect([a.w, a.h, a.zones, a.fog]).toEqual([RULES.fight.grid.w, RULES.fight.grid.h, [], false]);
    expect(gridOfMap(a)).toEqual({ w: RULES.fight.grid.w, h: RULES.fight.grid.h, tiles: null });
    expect(fightMapOf(a)).toEqual({ grid: gridOfMap(a), zones: [], fog: null, starts: { party: [], foe: [] } });
  });

  test('a GM\'s override of the arena\'s size is its size, kept to 4 to 40 a side, since a larger fight does not read back', () => {
    const sized = (w: number, h: number) => { const a = openArena({ fight: { ...RULES.fight, grid: { w, h } } }); return [a.w, a.h]; };
    expect([sized(30, 20), sized(100, 2), sized(Number.NaN, 12)]).toEqual([[30, 20], [MAP_BOUNDS.size[1], MAP_BOUNDS.size[0]], [MAP_BOUNDS.size[0], 12]]);
  });

  test('a fight on a map with fog starts with nothing seen, at the map\'s sight', () => {
    expect(fightMapOf(read({ fog: true, sight: 6 })!).fog).toEqual({ sight: 6, seen: '0'.repeat(24) });
  });

  test('Tidewall Cannery starter map parses cleanly, connects every party start to every foe start, and round-trips through form and pack', () => {
    const m = starterBattleMap(RULES);
    expect(m.name).toBe(TIDEWALL_CANNERY_MAP.name);
    expect([m.w, m.h, m.fog, m.sight]).toEqual([14, 10, false, 10]);
    expect(m.tiles).toHaveLength(140);
    for (const ch of ['.', '#', 'o', '~', '_']) expect(m.tiles).toContain(ch);
    expect(m.starts.party).toHaveLength(6);
    expect(m.starts.foe).toHaveLength(8);
    expect(m.zones).toHaveLength(1);
    expect(m.zones[0]!.name).toBe('Spilled brine');
    expect(m.zones[0]!.ops).toEqual([{ op: 'speed', pct: -20 }]);
    expect(m.zones[0]!.ground.tiles).toHaveLength(4);

    const grid = gridOfMap(m);
    for (const ps of m.starts.party) {
      for (const fs of m.starts.foe) {
        const steps = pathCost(ps, fs, grid, []);
        expect(steps, `path (${ps.x},${ps.y}) -> (${fs.x},${fs.y})`).not.toBeNull();
        expect(steps!).toBeGreaterThanOrEqual(7);
        expect(steps!).toBeLessThanOrEqual(14);
      }
    }

    const fm = fightMapOf(m);
    expect(fm.fog).toBeNull();
    expect(fm.zones.map(z => z.name)).toEqual(['Spilled brine']);
    expect(fm.starts).toEqual(m.starts);

    expect(mapFromForm(mapToForm(m), m.id, RULES)).toEqual(m);

    const env = { now: new Date('2026-12-08T12:00:00.000Z'), newDeviceId: () => dev('d-map'), newDeviceToken: () => 'tok-map-0123456789abcd' };
    const base = freshSave(env, { onboarded: true });
    const withMap = { ...base, library: { ...base.library, maps: [m] } };
    const packed = packOf(withMap, '2026-12-08T12:00:00.000Z', 'maps', m.id);
    const parsed = parsePack(packed);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.pack.maps).toHaveLength(1);
      expect({ ...parsed.pack.maps[0]!, id: m.id }).toEqual(m);
    }
  });

  test('seedMaps pins the 12 shipped seed slugs and mapOf checks seeds first then library.maps', () => {
    const pinnedSlugs = [
      'tidewall-cannery',
      'drainage-culvert',
      'sunken-crypt',
      'flooded-subway',
      'chitin-burrows',
      'overgrown-courtyard',
      'sunken-cistern',
      'frostbite-gorge',
      'obsidian-antechamber',
      'cinder-forge',
      'bloodred-throne',
      'shattered-caldera',
    ] as const;
    const seeds = seedMaps(RULES);
    expect(seeds).toHaveLength(12);
    expect(seeds.map(m => m.id)).toEqual(pinnedSlugs.map(seedMapId));
    expect(seeds[0]!.id).toBe(STARTER_MAP_ID);
    expect(seeds[0]!.name).toBe(TIDEWALL_CANNERY_MAP.name);
    expect(new Set(seeds.map(m => m.id)).size).toBe(12);
    for (const s of seeds) {
      expect(isSeedMapId(s.id)).toBe(true);
      expect(s.id.startsWith('seed:')).toBe(true);
    }
    expect(isSeedMapId('mp1')).toBe(false);
    expect(isSeedMapId('seed:no-such-map')).toBe(false);
    expect(isSeedMapId(null)).toBe(false);

    const crypt = seedMapBySlug('sunken-crypt', RULES)!;
    expect(crypt.id).toBe(seedMapId('sunken-crypt'));
    expect(seedMapBySlug('no-such-map', RULES)).toBeNull();

    // Legacy saved copy in library.maps keeps resolving by its mp<n> id; a library entry colliding with a seed id loses to the seed.
    const legacyCopy = parseBattleMap({ ...TIDEWALL_CANNERY_MAP, id: mapId('mp7'), name: 'Tidewall Cannery', sight: 14 }, RULES)!;
    const spoofedSeed = parseBattleMap({ id: STARTER_MAP_ID, name: 'Spoofed', w: 6, h: 6, tiles: '.'.repeat(36) }, RULES)!;
    const save = { library: { maps: [legacyCopy, spoofedSeed] } };
    expect(mapOf(save, STARTER_MAP_ID, RULES)?.name).toBe(TIDEWALL_CANNERY_MAP.name);
    expect(mapOf(save, legacyCopy.id, RULES)).toEqual(legacyCopy);
    expect(mapOf(save, 'mp-missing', RULES)).toBeNull();
    expect(mapOf(save, null, RULES)).toBeNull();
  });

});
