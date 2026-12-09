// The 12 shipped tactical battle maps (src/core/registry/maps.ts `exampleMaps`): geometry, terrain, walkable
// connectivity, 2x2 and 3x3 boss footprint fit, DOC_MAX budget, map-maker form round-trip, HS1 pack round-trip,
// and deterministic fight-balance sanity bands on representative maps (fog on/off, 12x10 to 16x12).
import { describe, expect, test } from 'bun:test';
import { RULES } from '../src/core/rules.ts';
import {
  exampleMapBySlug,
  exampleMaps,
  fightMapOf,
  gridOfMap,
  mapFromForm,
  mapToForm,
  starterBattleMap,
  TIDEWALL_CANNERY_MAP,
} from '../src/core/registry/maps.ts';
import { fits, pathCost } from '../src/core/combat/space.ts';
import { fightDoc } from '../src/core/combat/fight-doc.ts';
import { DOC_MAX } from '../src/core/protocol.ts';
import { reduce } from '../src/core/combat/fight.ts';
import { hunterRow, monsterRows } from '../src/core/combat/rows.ts';
import { IDLE, oddsStep, readOdds } from '../src/core/combat/odds.ts';
import type { OddsRun } from '../src/core/combat/odds.ts';
import { combatantId } from '../src/core/combat/ability-types.ts';
import { fightId, seedId } from '../src/core/ids.ts';
import { freshSave } from '../src/core/save.ts';
import { PREGENS, starterCampaign } from '../src/core/starter.ts';
import { isRefused } from '../src/core/save-step.ts';
import { confirm, raiseMany } from '../src/core/hunter/progress.ts';
import { refill } from '../src/core/hunter/vitals.ts';
import { hunterSheet } from '../src/core/hunter/sheet.ts';
import { seedMonsters } from '../src/core/registry/monsters.ts';
import { scaleMonsterForParty } from '../src/core/gates/party-scale.ts';
import { DEFAULT_DIFFICULTY } from '../src/core/gates/difficulty.ts';
import { packOf, parsePack } from '../src/core/pack.ts';
import { hunter } from './models/fight-sim.ts';
import { dev } from './fixtures/ids.ts';

const AT = '2026-12-08T12:00:00.000Z';
const ENV = { now: new Date(AT), newDeviceId: () => dev('d-exmap'), newDeviceToken: () => 'tok-exmap-0123456789' };
const MAPS = exampleMaps(RULES);
const MONSTERS = seedMonsters(RULES);

describe('example battle maps', () => {
  test('ships all 12 E-to-S arenas with unique slugs, names, 10x10..16x12 bounds, and Tidewall Cannery first', () => {
    expect(MAPS).toHaveLength(12);
    expect(MAPS[0]!.slug).toBe('tidewall-cannery');
    expect(MAPS[0]!.map.name).toBe(TIDEWALL_CANNERY_MAP.name);
    expect({ ...MAPS[0]!.map, id: starterBattleMap(RULES).id }).toEqual(starterBattleMap(RULES));

    const slugs = new Set(MAPS.map(m => m.slug));
    const names = new Set(MAPS.map(m => m.map.name.toLowerCase()));
    expect(slugs.size).toBe(12);
    expect(names.size).toBe(12);

    for (const entry of MAPS) {
      const m = entry.map;
      expect(m.w, `${entry.slug} width`).toBeGreaterThanOrEqual(10);
      expect(m.w, `${entry.slug} width`).toBeLessThanOrEqual(16);
      expect(m.h, `${entry.slug} height`).toBeGreaterThanOrEqual(10);
      expect(m.h, `${entry.slug} height`).toBeLessThanOrEqual(12);
      expect(m.tiles).toHaveLength(m.w * m.h);
      expect(m.starts.party.length, `${entry.slug} party starts`).toBeGreaterThanOrEqual(6);
      expect(m.starts.foe.length, `${entry.slug} foe starts`).toBeGreaterThanOrEqual(8);
      expect(exampleMapBySlug(entry.slug, RULES)).toEqual(entry);
    }
    expect(exampleMapBySlug('no-such-map', RULES)).toBeNull();
  });

  test('every map connects every party start to every foe start with a walkable path', () => {
    for (const entry of MAPS) {
      const m = entry.map;
      const g = gridOfMap(m);
      for (const ps of m.starts.party) {
        for (const fs of m.starts.foe) {
          const steps = pathCost(ps, fs, g, []);
          expect(steps, `${entry.slug}: (${ps.x},${ps.y}) -> (${fs.x},${fs.y})`).not.toBeNull();
        }
      }
    }
  });

  test('large-footprint bosses (2x2 Sump Troll / Gate Troll / Giant and 3x3 Kamish) fit and walk on their arenas', () => {
    for (const slug of ['drainage-culvert', 'cinder-forge', 'bloodred-throne', 'shattered-caldera']) {
      const m = exampleMapBySlug(slug, RULES)!.map;
      const g = gridOfMap(m);
      const fit2 = m.starts.foe.filter(p => fits(g, p, { w: 2, h: 2 }, []));
      expect(fit2.length, `${slug} 2x2 foe starts`).toBeGreaterThanOrEqual(3);
      const walks2 = fit2.some(fs => m.starts.party.some(ps => pathCost(fs, ps, g, [], { w: 2, h: 2 }) !== null));
      expect(walks2, `${slug} 2x2 walkable across arena`).toBe(true);
    }

    const caldera = exampleMapBySlug('shattered-caldera', RULES)!.map;
    const cg = gridOfMap(caldera);
    const fit3 = caldera.starts.foe.filter(p => fits(cg, p, { w: 3, h: 3 }, []));
    expect(fit3.length, 'shattered-caldera 3x3 foe starts').toBeGreaterThanOrEqual(4);
    const walks3 = fit3.some(fs => caldera.starts.party.some(ps => pathCost(fs, ps, cg, [], { w: 3, h: 3 }) !== null));
    expect(walks3, 'shattered-caldera 3x3 walkable across basin').toBe(true);
  });

  test('every map round-trips cleanly through mapToForm/mapFromForm, packOf/parsePack, and stays well under DOC_MAX', () => {
    const base = freshSave(ENV, { onboarded: true });
    const party = (['tank', 'speed', 'cannon', 'support'] as const).map((a, i) => hunter(a, 'E', `p${i}`, RULES).row);
    const goblin = MONSTERS.find(x => x.id === seedId('goblin'))!;

    for (const entry of MAPS) {
      const m = entry.map;
      expect(mapFromForm(mapToForm(m), m.id, RULES), `${entry.slug} form round-trip`).toEqual(m);

      const packed = packOf({ ...base, library: { ...base.library, maps: [m] } }, AT, 'maps', m.id);
      const parsed = parsePack(packed);
      expect(parsed.ok, `${entry.slug} pack parse`).toBe(true);
      if (parsed.ok) {
        expect(parsed.pack.maps).toHaveLength(1);
        expect({ ...parsed.pack.maps[0]!, id: m.id }, `${entry.slug} pack round-trip`).toEqual(m);
      }

      const added = reduce(null, {
        type: 'add',
        fightId: fightId(`doc-${entry.slug}`),
        rows: [
          ...party,
          ...monsterRows(goblin, Array.from({ length: 6 }, (_, i) => combatantId(`g${i}`)), RULES),
        ],
        openings: [],
        ...fightMapOf(m),
      }, { rules: RULES });
      expect(added.fight && added.fight.phase === 'setup', `${entry.slug} fight setup`).toBe(true);
      const doc = fightDoc(added.fight!, RULES, { by: dev('d-gm'), at: AT, was: null, keyOf: () => null });
      expect(doc).not.toBeNull();
      expect(JSON.stringify(doc).length, `${entry.slug} fightDoc bytes`).toBeLessThan(DOC_MAX / 4);
    }
  });

  test('fog maps hide distant foes at fight start and reveal terrain within sight only', () => {
    const party = (['tank', 'speed', 'cannon', 'support'] as const).map((a, i) => hunter(a, 'E', `p${i}`, RULES).row);
    const goblin = MONSTERS.find(x => x.id === seedId('goblin'))!;

    for (const [slug, sight] of [['sunken-crypt', 7], ['chitin-burrows', 8]] as const) {
      const m = exampleMapBySlug(slug, RULES)!.map;
      expect(m.fog).toBe(true);
      expect(m.sight).toBe(sight);
      const added = reduce(null, {
        type: 'add',
        fightId: fightId(`fog-${slug}`),
        rows: [...party, ...monsterRows(goblin, [combatantId('g1'), combatantId('g2')], RULES)],
        openings: [],
        ...fightMapOf(m),
      }, { rules: RULES });
      const doc = fightDoc(added.fight!, RULES, { by: dev('d-gm'), at: AT, was: null, keyOf: () => null });
      expect(doc && !doc.ended ? doc.grid.tiles : '').toContain('?');
      expect(doc && !doc.ended ? doc.rows.filter(r => r.side === 'foe').length : -1).toBe(0);
    }
  });

  test('representative arenas keep fights tactical with zero stalls and bounded round counts', () => {
    const loaded = starterCampaign(freshSave(ENV, { onboarded: false }), { at: AT, cap: RULES.logCap }, RULES);
    if (isRefused(loaded)) throw new Error(loaded.why);
    const pregenNames = new Set(PREGENS.map(p => p.name));
    const starters = loaded.hunters.filter(h => pregenNames.has(h.name)).map(h => {
      if (h.name !== 'Tessa Corbin') return h;
      const raised = raiseMany(h, { pow: 8, ctl: 4 }, RULES);
      if (isRefused(raised)) throw new Error(raised.why);
      const done = confirm(raised);
      return { ...done, ...refill(done, hunterSheet(done, RULES).sheet) };
    });

    const run = (slug: string, rows: ReturnType<typeof hunterRow>[]) => {
      const m = exampleMapBySlug(slug, RULES)!.map;
      const added = reduce(null, {
        type: 'add',
        fightId: fightId(`bal-${slug}`),
        rows,
        openings: [],
        ...fightMapOf(m),
      }, { rules: RULES });
      if (!added.fight || added.fight.phase !== 'setup') throw new Error(`setup failed: ${slug}`);
      let r: OddsRun = oddsStep(IDLE, { type: 'ask', fight: added.fight, seed: 2026, of: 25 }, RULES);
      while (r.state === 'running') r = oddsStep(r, { type: 'step', commands: 500 }, RULES);
      if (r.state !== 'done') throw new Error(`odds failed: ${slug}`);
      return readOdds(r.odds);
    };

    const goblin = scaleMonsterForParty(MONSTERS.find(x => x.id === seedId('goblin'))!, { difficulty: DEFAULT_DIFFICULTY }, 'pack', 4, RULES);
    const shaman = scaleMonsterForParty(MONSTERS.find(x => x.id === seedId('goblin-shaman'))!, { difficulty: DEFAULT_DIFFICULTY }, 'pack', 4, RULES);
    const centipede = scaleMonsterForParty(MONSTERS.find(x => x.id === seedId('giant-centipede'))!, { difficulty: DEFAULT_DIFFICULTY }, 'pack', 4, RULES);
    const partyE = () => starters.map((h, i) => hunterRow(h, combatantId(`p${i}`), RULES));

    const culvert = run('drainage-culvert', [...partyE(), ...monsterRows(goblin, [combatantId('g1'), combatantId('g2')], RULES), ...monsterRows(shaman, [combatantId('s1')], RULES)]);
    expect(culvert.stalled).toBe(0);
    expect(culvert.won).toBeGreaterThanOrEqual(0.9);
    expect(culvert.rounds.mid).toBeLessThanOrEqual(8.5);

    const crypt = run('sunken-crypt', [...partyE(), ...monsterRows(goblin, [combatantId('g1'), combatantId('g2')], RULES), ...monsterRows(shaman, [combatantId('s1')], RULES)]);
    expect(crypt.stalled).toBe(0);
    expect(crypt.won).toBeGreaterThanOrEqual(0.9);
    expect(crypt.rounds.mid).toBeLessThanOrEqual(8.5);

    const burrows = run('chitin-burrows', [...partyE(), ...monsterRows(centipede, [combatantId('c1'), combatantId('c2'), combatantId('c3')], RULES)]);
    expect(burrows.stalled).toBe(0);
    expect(burrows.won).toBeGreaterThanOrEqual(0.85);
    expect(burrows.rounds.mid).toBeLessThanOrEqual(8.5);

    const partyS = (['tank', 'speed', 'cannon', 'support'] as const).map((a, i) => hunter(a, 'S', `s${i}`, RULES).row);
    const kamish = MONSTERS.find(x => x.id === seedId('kamish'))!;
    const caldera = run('shattered-caldera', [...partyS, ...monsterRows(kamish, [combatantId('kamish')], RULES)]);
    expect(caldera.stalled).toBe(0);
    expect(caldera.won).toBeGreaterThanOrEqual(0.9);
  }, 30_000); // the driven sims take about 2 s here and over 5 s on the 4-way parallel CI runner
});
