import { describe, expect, test } from 'bun:test';
import {
  PREGENS,
  STARTER_GATE,
  STARTER_NEXT,
  STARTER_NPCS,
  STARTER_REFUSAL_WORDS,
  STARTER_UNSPENT_HUNTER,
  STARTER_WORDS,
  ownSeed,
  seedOf,
  starterAddedList,
  starterCampaign,
  starterConfirmBody,
  starterGate,
  starterLoadedMessage,
  starterMissing,
  starterOffered,
} from '../src/core/starter.ts';
import type { StarterMissing } from '../src/core/starter.ts';
import { LEDGER_WORDS } from '../src/core/ledger-copy.ts';
import { EMPTY_SEAT_NAME, emptySeatStory } from '../src/core/empty-seat.ts';
import { LIMITS, createHunter, freshSave, repairSave } from '../src/core/save.ts';
import type { ParseEnv, Save } from '../src/core/save.ts';
import { RULES } from '../src/core/rules.ts';
import { activeClass } from '../src/core/hunter/class-locker.ts';
import { classPowers } from '../src/core/registry/class-powers.ts';
import { dayKey } from '../src/core/day.ts';
import { hunterSheet } from '../src/core/hunter/sheet.ts';
import { available, capDisplayChip } from '../src/core/hunter/progress.ts';
import { hpOf } from '../src/core/hunter/vitals.ts';
import { bagOf, wornOf } from '../src/core/hunter/inventory.ts';
import { activeGateWave, hasGateWaves, parseGate, transition, waveRoster } from '../src/core/gates/gate.ts';
import { isRefused } from '../src/core/save-step.ts';
import { parseNpcId, saveId, seedId } from '../src/core/ids.ts';
import { newNpc, npcPresetOf } from '../src/core/registry/npcs.ts';
import { STARTER_MAP_ID, TIDEWALL_CANNERY_MAP, mapId, mapOf, starterBattleMap } from '../src/core/registry/maps.ts';
import { dev } from './fixtures/ids.ts';

const NOW = new Date('2026-11-12T12:00:00.000Z');
const env = (): ParseEnv => ({ now: NOW, newDeviceToken: () => 'test-device-token-0123456789abcd', newDeviceId: () => dev('d-test') });
const stamp = { at: NOW.toISOString(), cap: RULES.logCap };
/** A new install's save, before first-run setup. */
const install = (): Save => freshSave(env(), { onboarded: false });
const ok = (v: Save | { ok: false; why: string }): Save => { if (isRefused(v)) throw new Error(v.why); return v; };

describe('the seed hunter', () => {
  test('a new install starts with one hunter marked as the seed', () => {
    const s = install();
    expect(s.hunters.length).toBe(1);
    expect(seedOf(s)?.id).toBe(s.hunters[0]!.id);
  });

  test('made the player\'s own, it is named, neutral and no longer the seed', () => {
    const s = ownSeed(install(), 'Aria', 'Ranger');
    const h = s.hunters[0]!;
    expect([h.name, h.job, h.titles.length, h.items.length, h.skills.length]).toEqual(['Aria', 'Ranger', 0, 0, 0]);
    expect(h.quests.every(q => q.kind === 'daily')).toBe(true);
    expect(seedOf(s)).toBeNull();
    expect(ownSeed(s, 'Other')).toBe(s);
  });
});

describe('the starter campaign, one atomic step', () => {
  const save = install();
  const s = ok(starterCampaign(save, stamp, RULES));

  test('replaces the seed with the 4 zero-collision sample hunters, sets the first active, and enters GM mode', () => {
    expect(s.hunters.map(h => h.name)).toEqual(['Dolan Kestrel', 'Nadia Cho', 'Bram Halstead', 'Tessa Corbin']);
    expect(s.hunters.map(h => h.name)).toEqual(PREGENS.map(p => p.name));
    expect(seedOf(s)).toBeNull();
    expect(s.settings.activeHunterId).toBe(s.hunters[0]!.id);
    expect(s.settings.mode).toBe('gm');
  });

  test('builds Dolan, Nadia, and Bram combat-ready while leaving Tessa Corbin with 12 unspent creation points, all at Cap: 9', () => {
    for (const [i, p] of PREGENS.entries()) {
      const h = s.hunters[i]!, sheet = hunterSheet(h, RULES).sheet;
      expect(h.job).toBe(p.job);
      expect(h.jobDone).toBe(p.job);
      expect(activeClass(h)).toMatchObject({ kind: 'earned', name: p.job });
      expect(h.classes[p.job]?.unlockedAt).toBe(stamp.at);
      expect(classPowers(h, RULES).actives).toHaveLength(1);
      expect(h.capDisplay).toBe('E');
      expect(capDisplayChip(h.capDisplay, RULES)).toBe('Cap: 9');
      expect(h.skills.map(k => k.name)).toEqual(p.skills.map(k => k.name));
      const bag = bagOf(h, RULES);
      expect(bag.map(x => [x.name, x.defId])).toEqual(p.items.map(x => [x.name, x.defId]));
      expect(bag.some(x => x.name === 'Health Potion (E)')).toBe(true);
      const worn = wornOf(h, RULES);
      for (const item of bag) {
        if (item.slot) expect(worn[item.slot]).toBe(item.id);
      }
      expect(hpOf(h.life, sheet.hpMax)).toBe(sheet.hpMax);
      expect(h.mana).toBe(sheet.manaMax);

      if (p.name === STARTER_UNSPENT_HUNTER) {
        expect(h.spent).toEqual({});
        expect(h.pending).toEqual({});
        expect(available(h, RULES)).toBe(RULES.fight.creationPoints);
      } else {
        for (const [k, v] of Object.entries(p.stats)) {
          expect(h.stats[k as keyof typeof h.stats]).toBe(RULES.fight.statBase + v);
        }
        expect(h.spent).toEqual(p.stats);
        expect(available(h, RULES)).toBe(0);
      }
    }
    const dolan = s.hunters[0]!;
    const shield = bagOf(dolan, RULES).find(i => i.name === 'Dented Tower Shield')!;
    expect(shield.armor).toBeGreaterThan(0);
    const bram = s.hunters.find(h => h.name === 'Bram Halstead')!;
    expect(bram.skills.map(k => k.name)).toContain('Mending Aura');
  });

  test('issues zero non-daily quests at load (only each hunter\'s daily quest)', () => {
    for (const h of s.hunters) {
      expect(h.quests).toHaveLength(1);
      expect(h.quests[0]!.kind).toBe('daily');
      expect(h.daily.lastCheckedKey).toBe(dayKey(NOW, save.settings.dailyResetHour));
    }
  });

  test('spawns exactly 1 deterministic two-wave Tidewall Cannery Gate with Ledger monsters, classOffer: false, and no placeholder monsters', () => {
    expect(s.gates).toHaveLength(1);
    expect(s.monsters).toHaveLength(0);
    const g = s.gates[0]!;
    expect(starterGate(s)).toEqual(g);
    expect(g.name).toBe(STARTER_GATE.name);
    expect(g.rank).toBe('E');
    expect(g.type).toBe('normal');
    expect(g.status).toBe('detected');
    expect(g.createdDay).toBe(save.world.day);
    expect(g.breakDay).toBe(save.world.day + 1);
    expect(g.classOffer).toBe(false);
    expect(g.bossFell).toBe(false);
    expect(g.bossId).toBe(seedId<'m'>('ledger-goblin-chief'));
    expect(hasGateWaves(g)).toBe(true);
    expect(activeGateWave(g)).toBe(1);
    const npcIdByName = (name: string) => s.library.npcs.find(n => n.name === name)!.id;
    expect(waveRoster(g, 1)).toEqual({
      monsters: [
        { monsterId: seedId<'m'>('brine-goblin-scrapper'), count: 3, wave: 1 },
        { monsterId: seedId<'m'>('harpoon-skirmisher'), count: 1, wave: 1 },
      ],
      bossId: null,
      npcs: [
        { npcId: npcIdByName('Tomas Greer'), count: 1, side: 'party', wave: 1 },
        { npcId: npcIdByName('Mara Vance'), count: 1, side: 'party', wave: 1 },
      ],
    });
    expect(waveRoster(g, 2)).toEqual({
      monsters: [
        { monsterId: seedId<'m'>('brine-goblin-scrapper'), count: 2, wave: 2 },
        { monsterId: seedId<'m'>('packing-brute'), count: 1, wave: 2 },
        { monsterId: seedId<'m'>('bone-shaman'), count: 1, wave: 2 },
      ],
      bossId: seedId<'m'>('ledger-goblin-chief'),
      npcs: [
        { npcId: npcIdByName('Jin-ho Park'), count: 1, side: 'party', wave: 2 },
        { npcId: npcIdByName('Sera Lin'), count: 1, side: 'party', wave: 2 },
      ],
    });
    expect(parseGate(JSON.parse(JSON.stringify(g)))).toEqual(g);

    // Deterministic across runs.
    const s2 = ok(starterCampaign(install(), stamp, RULES));
    expect(s2.gates[0]).toEqual(g);
  });

  test('adds no stories and starts no story runs', () => {
    expect(s.storyRuns).toHaveLength(0);
    expect(s.library.stories).toHaveLength(0);
  });

  test('seeds the 4 existing Ledger story NPCs into save.library.npcs (never save.hunters) as E-rank Support allies with distinct role icons', () => {
    const names = s.library.npcs.map(n => n.name);
    expect(names).toEqual(['Tomas Greer', 'Jin-ho Park', 'Mara Vance', 'Sera Lin']);
    for (const n of s.library.npcs) {
      expect(parseNpcId(n.id)).toBe(n.id);
      expect(n.rank).toBe('E');
      expect(n.defaultSide).toBe('party');
      expect(n.skill).toBe(3);
      expect(npcPresetOf(n, RULES)).toBe('support');
      expect(s.hunters.some(h => h.name === n.name)).toBe(false);
    }
    expect(s.library.npcs.find(n => n.name === 'Tomas Greer')!.archetype).toBe('brute');
    expect(s.library.npcs.find(n => n.name === 'Jin-ho Park')!.archetype).toBe('skirmisher');
    expect(s.library.npcs.find(n => n.name === 'Mara Vance')!.abilities.map(a => a.name)).toEqual(['Shield Wall']);
    expect(s.library.npcs.find(n => n.name === 'Sera Lin')!.abilities.map(a => a.name)).toEqual(['Mending Aura']);
    expect(s.library.npcs.map(n => [n.name, n.icon])).toEqual([
      ['Tomas Greer', 'sword'],
      ['Jin-ho Park', 'dagger'],
      ['Mara Vance', 'shield'],
      ['Sera Lin', 'heal'],
    ]);

    const repaired = repairSave(JSON.parse(JSON.stringify(s)), env());
    expect(repaired.library.npcs).toEqual(s.library.npcs);
  });

  test('assigns Tidewall Cannery Gate.mapId to the shipped seed map without copying into save.library.maps', () => {
    expect(s.library.maps).toHaveLength(0);
    expect(s.gates[0]!.mapId).toBe(STARTER_MAP_ID);
    const m = mapOf(s, s.gates[0]!.mapId, RULES)!;
    expect(m.name).toBe(TIDEWALL_CANNERY_MAP.name);
    expect([m.w, m.h, m.fog, m.sight]).toEqual([14, 10, false, 10]);

    const repaired = repairSave(JSON.parse(JSON.stringify(s)), env());
    expect(repaired.library.maps).toEqual([]);
    expect(repaired.gates[0]!.mapId).toBe(STARTER_MAP_ID);
  });

  test('every generated id is unique and the log begins with Campaign begun', () => {
    const ids = [
      ...s.hunters.flatMap(h => [h.id, ...h.skills.map(k => k.id), ...h.items.map(x => x.id), ...h.quests.map(q => q.id)]),
      ...s.gates.map(g => g.id),
      ...s.library.npcs.map(n => n.id),
      ...s.library.maps.map(m => m.id),
      ...s.log.map(l => l.id),
    ];
    expect(new Set(ids).size).toBe(ids.length);
    expect(s.log[0]!.title).toBe('Campaign begun');
    expect(s.log[0]!.text).not.toContain(EMPTY_SEAT_NAME);
  });
});

describe('includePregens: false and refusals', () => {
  test('includePregens: false skips sample hunters, removes the canon seed, leaves a valid activeHunterId, and survives repairSave', () => {
    const base = install();
    const s = ok(starterCampaign(base, stamp, RULES, { includePregens: false }));
    expect(seedOf(s)).toBeNull();
    expect(s.hunters).toHaveLength(1);
    expect(s.hunters[0]!.name).toBe('Hunter');
    expect(s.hunters[0]!.items).toHaveLength(0);
    expect(s.hunters[0]!.skills).toHaveLength(0);
    expect(s.hunters[0]!.quests.every(q => q.kind === 'daily')).toBe(true);
    expect(s.hunters.some(h => h.id === s.settings.activeHunterId)).toBe(true);
    expect(s.settings.mode).toBe('gm');
    expect(s.gates.map(g => g.name)).toEqual([STARTER_GATE.name]);
    expect(s.library.stories).toEqual([]);
    expect(s.library.npcs.map(n => n.name)).toEqual(['Tomas Greer', 'Jin-ho Park', 'Mara Vance', 'Sera Lin']);

    // Running repairSave must keep the neutral hunter and the 4 seeded NPCs without respawning Sung Jin-Woo.
    const repaired = repairSave(JSON.parse(JSON.stringify(s)), env());
    expect(seedOf(repaired)).toBeNull();
    expect(repaired.hunters.map(h => h.name)).toEqual(['Hunter']);
    expect(repaired.library.npcs.map(n => n.name)).toEqual(['Tomas Greer', 'Jin-ho Park', 'Mara Vance', 'Sera Lin']);
    expect(repaired.settings.activeHunterId).toBe(repaired.hunters[0]!.id);
  });

  test('Ledger NPC seeding is idempotent by case-insensitive name and a full NPC library does not block starter load', () => {
    const base = install();
    const customSera = {
      ...newNpc({ name: 'sera lin', rank: 'D', archetype: 'caster', defaultSide: 'party', skill: 4, notes: 'Custom GM copy.' }, RULES),
      id: saveId('npc_', 77),
    };
    const withCustom: Save = { ...base, library: { ...base.library, npcs: [customSera] } };
    const loaded = ok(starterCampaign(withCustom, stamp, RULES, { includePregens: false }));
    expect(loaded.library.npcs.map(n => n.name)).toEqual(['sera lin', 'Tomas Greer', 'Jin-ho Park', 'Mara Vance']);
    expect(loaded.library.npcs[0]).toEqual(customSera);
    expect(starterCampaign(loaded, stamp, RULES, { includePregens: false })).toEqual({ ok: false, why: 'already' });

    const fullNpcs = Array.from({ length: LIMITS.libraryNpcs }, (_, i) => ({
      ...newNpc({ name: `Guild Ally ${i + 1}` }, RULES),
      id: saveId('npc_', i + 1),
    }));
    const fullSave: Save = { ...base, library: { ...base.library, npcs: fullNpcs } };
    const loadedFull = ok(starterCampaign(fullSave, stamp, RULES, { includePregens: false }));
    expect(loadedFull.library.npcs).toEqual(fullNpcs);
    expect(loadedFull.gates.map(g => g.name)).toEqual([STARTER_GATE.name]);
    expect(starterCampaign(loadedFull, stamp, RULES, { includePregens: false })).toEqual({ ok: false, why: 'already' });
  });

  test('Tidewall Cannery Gate uses seed:tidewall-cannery without touching library.maps, even at LIMITS.libraryMaps, and keeps legacy copies resolving', () => {
    const base = install();
    const customCannery = {
      ...starterBattleMap(RULES, mapId('mp-gm-custom')),
      name: 'tidewall cannery',
      sight: 14,
    };
    const withCustomMap: Save = { ...base, library: { ...base.library, maps: [customCannery] } };
    const loaded = ok(starterCampaign(withCustomMap, stamp, RULES, { includePregens: false }));
    expect(loaded.library.maps).toEqual([customCannery]);
    expect(loaded.gates[0]!.mapId).toBe(STARTER_MAP_ID);
    expect(mapOf(loaded, loaded.gates[0]!.mapId, RULES)?.name).toBe(TIDEWALL_CANNERY_MAP.name);
    expect(mapOf(loaded, customCannery.id, RULES)).toEqual(customCannery);
    expect(starterCampaign(loaded, stamp, RULES, { includePregens: false })).toEqual({ ok: false, why: 'already' });

    // Even with a full 50/50 map library, Tidewall Cannery Gate gets its shipped seed map without exceeding LIMITS.libraryMaps.
    const fullMaps = Array.from({ length: LIMITS.libraryMaps }, (_, i) => ({
      ...starterBattleMap(RULES, saveId('mp', i + 1)),
      name: `Arena ${i + 1}`,
    }));
    const fullMapSave: Save = { ...base, library: { ...base.library, maps: fullMaps } };
    const loadedFull = ok(starterCampaign(fullMapSave, stamp, RULES, { includePregens: false }));
    expect(loadedFull.library.maps).toEqual(fullMaps);
    expect(loadedFull.gates[0]!.mapId).toBe(STARTER_MAP_ID);
    expect(starterCampaign(loadedFull, stamp, RULES, { includePregens: false })).toEqual({ ok: false, why: 'already' });

    // Existing gate with a custom mapId or Open arena (mapId: null) stays untouched without modifying library.maps.
    const full = ok(starterCampaign(install(), stamp, RULES));
    const openArenaSave: Save = {
      ...full,
      gates: [{ ...full.gates[0]!, mapId: null }],
    };
    expect(starterCampaign(openArenaSave, stamp, RULES)).toEqual({ ok: false, why: 'already' });

    const customGateMap = mapId('mp-custom-arena');
    const customMapSave: Save = {
      ...full,
      gates: [{ ...full.gates[0]!, mapId: customGateMap }],
    };
    expect(starterCampaign(customMapSave, stamp, RULES)).toEqual({ ok: false, why: 'already' });
  });

  test('includePregens: false preserves existing custom hunters and keeps activeHunterId valid', () => {
    const { save: withCustom, hunter } = createHunter(install(), 'Kira Sol', RULES, NOW);
    const s = ok(starterCampaign(withCustom, stamp, RULES, { includePregens: false }));
    expect(seedOf(s)).toBeNull();
    expect(s.hunters.map(h => h.name)).toEqual(['Kira Sol']);
    expect(s.settings.activeHunterId).toBe(hunter.id);
  });

  test('a full story library does not block loading, while loading an already-loaded campaign refuses already and writes nothing', () => {
    const base = install();
    const template = emptySeatStory(RULES);
    const fullStories = Array.from({ length: LIMITS.libraryStories }, (_, i) => ({
      ...template,
      id: saveId('st', i + 1),
      name: `Story ${i + 1}`,
    }));
    const fullSave: Save = { ...base, library: { ...base.library, stories: fullStories } };
    const loadedWithFullLib = ok(starterCampaign(fullSave, stamp, RULES));
    expect(loadedWithFullLib.library.stories).toEqual(fullStories);
    expect(loadedWithFullLib.gates.map(g => g.name)).toEqual([STARTER_GATE.name]);

    const alreadyLoaded = ok(starterCampaign(base, stamp, RULES));
    const snapLoaded = JSON.stringify(alreadyLoaded);
    expect(starterCampaign(alreadyLoaded, stamp, RULES)).toEqual({ ok: false, why: 'already' });
    expect(starterCampaign(alreadyLoaded, stamp, RULES, { includePregens: false })).toEqual({ ok: false, why: 'already' });
    expect(JSON.stringify(alreadyLoaded)).toBe(snapLoaded);
    expect(alreadyLoaded.seq).toBe(JSON.parse(snapLoaded).seq);
    expect(alreadyLoaded.log).toHaveLength(JSON.parse(snapLoaded).log.length);
  });
});

describe('idempotent reload after setup', () => {
  const blankGmSave = (): Save => {
    const owned = ownSeed(install(), 'Hunter');
    return { ...owned, settings: { ...owned.settings, mode: 'gm', onboarded: true } };
  };

  test('a blank GM save gains Tidewall Cannery Gate and optional sample hunters without adding stories or wiping existing hunters', () => {
    const blank = blankGmSave();
    const withoutPregens = ok(starterCampaign(blank, stamp, RULES, { includePregens: false }));
    expect(withoutPregens.hunters.map(h => h.name)).toEqual(['Hunter']);
    expect(withoutPregens.library.stories).toEqual([]);
    expect(withoutPregens.gates.map(g => g.name)).toEqual([STARTER_GATE.name]);
    expect(withoutPregens.storyRuns).toHaveLength(0);

    const withPregens = ok(starterCampaign(blank, stamp, RULES, { includePregens: true }));
    expect(withPregens.hunters.map(h => h.name)).toEqual(['Hunter', ...PREGENS.map(p => p.name)]);
    expect(withPregens.settings.activeHunterId).toBe(blank.settings.activeHunterId);
    expect(withPregens.library.stories).toEqual([]);
    expect(withPregens.gates.map(g => g.name)).toEqual([STARTER_GATE.name]);
  });

  test('reloading with includePregens: false after loading without sample hunters refuses with already, while includePregens: true adds only the missing sample hunters', () => {
    const base = ok(starterCampaign(blankGmSave(), stamp, RULES, { includePregens: false }));
    const snap = JSON.stringify(base);
    expect(starterCampaign(base, stamp, RULES, { includePregens: false })).toEqual({ ok: false, why: 'already' });
    expect(JSON.stringify(base)).toBe(snap);

    const addedPregens = ok(starterCampaign(base, stamp, RULES, { includePregens: true }));
    expect(addedPregens.library.stories).toEqual([]);
    expect(addedPregens.gates).toHaveLength(1);
    expect(addedPregens.hunters.map(h => h.name)).toEqual(['Hunter', ...PREGENS.map(p => p.name)]);
    expect(starterCampaign(addedPregens, stamp, RULES, { includePregens: true })).toEqual({ ok: false, why: 'already' });
  });

  test('compatibility: a save that already holds The Empty Seat keeps it unchanged through a starter load and reload', () => {
    const existingStory = {
      ...emptySeatStory(RULES),
      id: saveId('st', 99),
      when: 'Custom GM note on The Empty Seat.',
    };
    const loaded = ok(starterCampaign(install(), stamp, RULES));
    const { save: withCustom } = createHunter(loaded, 'Kira Sol', RULES, NOW);
    const partial: Save = {
      ...withCustom,
      library: { ...withCustom.library, stories: [existingStory] },
      gates: [],
      hunters: withCustom.hunters.filter(h => h.name !== STARTER_UNSPENT_HUNTER),
    };

    const missing = starterMissing(partial, { includePregens: true });
    expect(missing.gate).toBe(true);
    expect(missing.pregens.map(p => p.name)).toEqual([STARTER_UNSPENT_HUNTER]);
    expect(starterConfirmBody(missing)).toContain(STARTER_GATE.name);
    expect(starterLoadedMessage(missing)).toContain(STARTER_GATE.name);
    expect(starterLoadedMessage(missing)).toContain('1 sample hunter');
    expect(starterLoadedMessage(missing).endsWith(STARTER_NEXT)).toBe(true);

    const repaired = ok(starterCampaign(partial, stamp, RULES, { includePregens: true }));
    expect(repaired.library.stories).toEqual([existingStory]);
    expect(repaired.gates.map(g => g.name)).toEqual([STARTER_GATE.name]);
    expect(repaired.hunters.map(h => h.name)).toEqual([
      'Dolan Kestrel',
      'Nadia Cho',
      'Bram Halstead',
      'Kira Sol',
      STARTER_UNSPENT_HUNTER,
    ]);
    expect(starterCampaign(repaired, stamp, RULES, { includePregens: true })).toEqual({ ok: false, why: 'already' });
  });

  test('does not delete or neutralize an existing hunter when the starter gate already exists', () => {
    const base = install();
    const withGate = ok(starterCampaign(base, stamp, RULES, { includePregens: false }));
    const withSeedAndGate: Save = { ...base, gates: withGate.gates };
    expect(starterMissing(withSeedAndGate, { includePregens: true }).replaceSeed).toBe(false);
    const after = ok(starterCampaign(withSeedAndGate, stamp, RULES, { includePregens: true }));
    expect(after.hunters[0]!.id).toBe(base.hunters[0]!.id);
    expect(after.gates).toHaveLength(1);
  });

  test('after Reset campaign (onboarded: true with seed hunter), starterCampaign keeps the seed unchanged with or without sample hunters', () => {
    const reset = freshSave(env(), { onboarded: true });
    const seed = seedOf(reset);
    expect(seed).not.toBeNull();
    expect(starterMissing(reset, { includePregens: true }).replaceSeed).toBe(false);
    expect(starterMissing(install(), { includePregens: true }).replaceSeed).toBe(true);

    const withPregens = ok(starterCampaign(reset, stamp, RULES));
    expect(withPregens.hunters[0]).toEqual(seed!);
    expect(withPregens.hunters.map(h => h.name)).toEqual([seed!.name, ...PREGENS.map(p => p.name)]);
    expect(withPregens.settings.activeHunterId).toBe(seed!.id);

    const withoutPregens = ok(starterCampaign(reset, stamp, RULES, { includePregens: false }));
    expect(withoutPregens.hunters).toEqual(reset.hunters);
    expect(withoutPregens.settings.activeHunterId).toBe(seed!.id);
  });

  test('reloading after Tidewall Cannery Gate is cleared keeps the cleared gate, adds a new detected Tidewall, and then refuses already', () => {
    const loaded = ok(starterCampaign(install(), stamp, RULES));
    const cleared = transition(loaded.gates[0]!, { type: 'clear', day: loaded.world.day });
    expect(cleared.status).toBe('cleared');
    const withCleared: Save = { ...loaded, gates: [cleared] };

    expect(starterGate(withCleared)).toBeNull();
    const missing = starterMissing(withCleared, { includePregens: true });
    expect(missing.gate).toBe(true);
    expect(missing.pregens).toEqual([]);

    const reloaded = ok(starterCampaign(withCleared, stamp, RULES));
    expect(reloaded.gates).toHaveLength(2);
    expect(reloaded.gates.find(g => g.id === cleared.id)).toEqual(cleared);
    const fresh = reloaded.gates.find(g => g.id !== cleared.id);
    expect(fresh).toBeDefined();
    expect(fresh!.name).toBe(STARTER_GATE.name);
    expect(fresh!.status).toBe('detected');
    expect(fresh!.id).not.toBe(cleared.id);
    expect(reloaded.library.stories).toEqual([]);
    expect(reloaded.hunters.map(h => h.name)).toEqual(loaded.hunters.map(h => h.name));

    expect(starterMissing(reloaded, { includePregens: true }).gate).toBe(false);
    expect(starterCampaign(reloaded, stamp, RULES)).toEqual({ ok: false, why: 'already' });
    expect(starterCampaign(reloaded, stamp, RULES, { includePregens: false })).toEqual({ ok: false, why: 'already' });
  });

  test('reloading after Tidewall Cannery Gate is closed keeps the closed gate, adds a new detected Tidewall, and then refuses already', () => {
    const loaded = ok(starterCampaign(install(), stamp, RULES));
    const closed = transition(loaded.gates[0]!, { type: 'close' });
    expect(closed.status).toBe('closed');
    const withClosed: Save = { ...loaded, gates: [closed] };

    expect(starterGate(withClosed)).toBeNull();
    const missing = starterMissing(withClosed, { includePregens: true });
    expect(missing.gate).toBe(true);
    expect(missing.pregens).toEqual([]);

    const reloaded = ok(starterCampaign(withClosed, stamp, RULES));
    expect(reloaded.gates).toHaveLength(2);
    expect(reloaded.gates.find(g => g.id === closed.id)).toEqual(closed);
    const fresh = reloaded.gates.find(g => g.id !== closed.id);
    expect(fresh).toBeDefined();
    expect(fresh!.name).toBe(STARTER_GATE.name);
    expect(fresh!.status).toBe('detected');
    expect(fresh!.id).not.toBe(closed.id);
    expect(reloaded.library.stories).toEqual([]);
    expect(reloaded.hunters.map(h => h.name)).toEqual(loaded.hunters.map(h => h.name));

    expect(starterMissing(reloaded, { includePregens: true }).gate).toBe(false);
    expect(starterCampaign(reloaded, stamp, RULES)).toEqual({ ok: false, why: 'already' });
    expect(starterCampaign(reloaded, stamp, RULES, { includePregens: false })).toEqual({ ok: false, why: 'already' });
  });

  test('a detected, raiding, or broken Tidewall Cannery Gate still counts as present and refuses already', () => {
    const loaded = ok(starterCampaign(install(), stamp, RULES));
    const baseGate = loaded.gates[0]!;
    const cases = [
      { status: 'detected' as const, gate: baseGate },
      { status: 'raiding' as const, gate: transition(baseGate, { type: 'enter' }) },
      { status: 'broken' as const, gate: transition(baseGate, { type: 'dayAdvanced', day: baseGate.breakDay }) },
    ];
    for (const { status, gate } of cases) {
      expect(gate.status).toBe(status);
      const s: Save = { ...loaded, gates: [gate] };
      expect(starterGate(s)?.id).toBe(gate.id);
      expect(starterMissing(s, { includePregens: true }).gate).toBe(false);
      expect(starterMissing(s, { includePregens: false }).gate).toBe(false);
      expect(starterCampaign(s, stamp, RULES)).toEqual({ ok: false, why: 'already' });
      expect(starterCampaign(s, stamp, RULES, { includePregens: false })).toEqual({ ok: false, why: 'already' });
    }
  });

  test('old save missing only the 4 Ledger NPCs reports them in starterMissing, confirm body, and toast, and refuses a second load with no duplicates', () => {
    const full = ok(starterCampaign(install(), stamp, RULES));
    const oldSave: Save = { ...full, library: { ...full.library, npcs: [] } };

    // Missing only the 4 NPCs (gate and all 4 sample hunters already present).
    const missing = starterMissing(oldSave, { includePregens: true });
    expect(missing.gate).toBe(false);
    expect(missing.pregens).toEqual([]);
    expect(missing.npcs.map(n => n.name)).toEqual(STARTER_NPCS.map(n => n.name));
    expect(starterAddedList(missing)).toBe('4 Ledger NPCs');
    expect(starterConfirmBody(missing)).toContain('4 Ledger NPCs');
    expect(starterLoadedMessage(missing)).toBe(`Added 4 Ledger NPCs. ${STARTER_NEXT}`);

    // Unchecking sample hunters on an old save missing both sample hunters and NPCs never yields "Added .".
    const noPregensOrNpcs: Save = { ...oldSave, hunters: [ownSeed(install(), 'Hunter').hunters[0]!] };
    const missingNoPregens = starterMissing(noPregensOrNpcs, { includePregens: false });
    expect(missingNoPregens.gate).toBe(false);
    expect(missingNoPregens.pregens).toEqual([]);
    expect(missingNoPregens.npcs).toHaveLength(4);
    expect(starterLoadedMessage(missingNoPregens)).toBe(`Added 4 Ledger NPCs. ${STARTER_NEXT}`);
    expect(starterConfirmBody(starterMissing(noPregensOrNpcs, { includePregens: true }))).toContain('4 Ledger NPCs');

    // Respects LIMITS.libraryNpcs when computing missing NPCs.
    const almostFull = Array.from({ length: LIMITS.libraryNpcs - 1 }, (_, i) => ({
      ...newNpc({ name: `Guild Ally ${i + 1}` }, RULES),
      id: saveId('npc_', i + 1),
    }));
    const oneSlot: Save = { ...oldSave, library: { ...oldSave.library, npcs: almostFull } };
    const missingOne = starterMissing(oneSlot, { includePregens: true });
    expect(missingOne.npcs).toHaveLength(1);
    expect(starterAddedList(missingOne)).toBe('1 Ledger NPC');
    expect(starterConfirmBody(missingOne)).toContain('1 Ledger NPC');
    const atLimit = [...almostFull, { ...newNpc({ name: 'Guild Ally Last' }, RULES), id: saveId('npc_', 999) }];
    expect(starterMissing({ ...oldSave, library: { ...oldSave.library, npcs: atLimit } }, { includePregens: true }).npcs).toEqual([]);

    // Loading once adds the 4 NPCs and repairs Tidewall's wave roster to their assigned ids; loading twice refuses 'already' with zero duplicates.
    const upgraded = ok(starterCampaign(oldSave, stamp, RULES, { includePregens: true }));
    expect(upgraded.library.npcs.map(n => n.name)).toEqual(STARTER_NPCS.map(n => n.name));
    expect(upgraded.gates).toHaveLength(oldSave.gates.length);
    const idOf = (name: string) => upgraded.library.npcs.find(n => n.name === name)!.id;
    expect(upgraded.gates[0]).toEqual({
      ...oldSave.gates[0]!,
      npcs: [
        { npcId: idOf('Tomas Greer'), count: 1, side: 'party', wave: 1 },
        { npcId: idOf('Mara Vance'), count: 1, side: 'party', wave: 1 },
        { npcId: idOf('Jin-ho Park'), count: 1, side: 'party', wave: 2 },
        { npcId: idOf('Sera Lin'), count: 1, side: 'party', wave: 2 },
      ],
    });
    expect(upgraded.hunters).toEqual(oldSave.hunters);
    expect(upgraded.log[0]!.text).toBe('Starter campaign loaded with 4 Ledger NPCs.');

    const snap = JSON.stringify(upgraded);
    expect(starterMissing(upgraded, { includePregens: true }).npcs).toEqual([]);
    expect(starterCampaign(upgraded, stamp, RULES, { includePregens: true })).toEqual({ ok: false, why: 'already' });
    expect(starterCampaign(upgraded, stamp, RULES, { includePregens: false })).toEqual({ ok: false, why: 'already' });
    expect(JSON.stringify(upgraded)).toBe(snap);
  });

  test('starterOffered reflects blank, loaded (with or without pregens), cleared gate, and missing Ledger NPCs', () => {
    const blank = install();
    expect(starterOffered(blank), 'blank save offers starter').toBe(true);

    const withPregens = ok(starterCampaign(blank, stamp, RULES, { includePregens: true }));
    expect(starterOffered(withPregens), 'loaded with sample hunters hides starter').toBe(false);

    const withoutPregens = ok(starterCampaign(blank, stamp, RULES, { includePregens: false }));
    expect(starterOffered(withoutPregens), 'loaded without sample hunters hides starter').toBe(false);

    const clearedGate: Save = {
      ...withoutPregens,
      gates: withoutPregens.gates.map(g => (g.name === STARTER_GATE.name ? { ...g, status: 'cleared' as const, clearedDay: 1 } : g)),
    };
    expect(starterOffered(clearedGate), 'cleared starter gate stays hidden').toBe(false);

    const missingNpcs: Save = {
      ...withoutPregens,
      library: { ...withoutPregens.library, npcs: [] },
    };
    expect(starterOffered(missingNpcs), 'uncleared gate with missing Ledger NPCs offers starter').toBe(true);
  });

  test('exports plain wording tables and Ledger next-step copy with only three refusal reasons', () => {
    expect(STARTER_WORDS.button).toBe('Load starter campaign');
    expect(STARTER_WORDS.pregensLabel).toBe('Include 4 sample hunters');
    expect(STARTER_WORDS.pregensHelp).toBe('Uncheck when each player makes a hunter on their own phone.');
    expect(STARTER_WORDS.lobbyHint).toContain(STARTER_GATE.name);
    expect(STARTER_WORDS.lobbyHint).toContain(LEDGER_WORDS.gmSectionTitle);
    expect(STARTER_WORDS.lobbyHint).not.toContain(EMPTY_SEAT_NAME);
    expect(Object.keys(STARTER_REFUSAL_WORDS).sort()).toEqual(['already', 'gate', 'pregen']);
    expect(STARTER_REFUSAL_WORDS.already.endsWith(STARTER_NEXT)).toBe(true);
    expect(STARTER_REFUSAL_WORDS.already).toContain(LEDGER_WORDS.gmSectionTitle);
    expect(STARTER_REFUSAL_WORDS.already).toContain(LEDGER_WORDS.gmReadySeatsLabel);
    expect(STARTER_REFUSAL_WORDS.already).toContain(LEDGER_WORDS.gmStartButton);
    expect(STARTER_REFUSAL_WORDS.already).not.toContain(EMPTY_SEAT_NAME);
    expect(STARTER_REFUSAL_WORDS.already).not.toContain('Start a story');

    const combos: readonly StarterMissing[] = [
      { gate: true, legacyGate: 'none', pregens: PREGENS, npcs: STARTER_NPCS, replaceSeed: true },
      { gate: true, legacyGate: 'none', pregens: [PREGENS[0]!], npcs: STARTER_NPCS, replaceSeed: false },
      { gate: true, legacyGate: 'none', pregens: [], npcs: [], replaceSeed: false },
      { gate: true, legacyGate: 'upgrade', pregens: [], npcs: [], replaceSeed: false },
      { gate: true, legacyGate: 'upgrade', pregens: [], npcs: STARTER_NPCS, replaceSeed: false },
      { gate: true, legacyGate: 'keep', pregens: [], npcs: [], replaceSeed: false },
      { gate: true, legacyGate: 'keep', pregens: [PREGENS[0]!], npcs: STARTER_NPCS, replaceSeed: false },
      { gate: false, legacyGate: 'none', pregens: PREGENS, npcs: STARTER_NPCS, replaceSeed: false },
      { gate: false, legacyGate: 'none', pregens: [PREGENS[0]!], npcs: [], replaceSeed: false },
      { gate: false, legacyGate: 'none', pregens: [], npcs: STARTER_NPCS, replaceSeed: false },
      { gate: false, legacyGate: 'none', pregens: [], npcs: [STARTER_NPCS[0]!], replaceSeed: false },
    ];
    for (const m of combos) {
      const body = starterConfirmBody(m);
      const toast = starterLoadedMessage(m);
      expect(body).not.toContain(EMPTY_SEAT_NAME);
      expect(body).not.toContain('Start a story');
      expect(toast).not.toContain('Added .');
      expect(toast.endsWith(STARTER_NEXT)).toBe(true);
      expect(toast).not.toContain(EMPTY_SEAT_NAME);
      expect(toast).not.toContain('Start a story');
    }
  });
});
