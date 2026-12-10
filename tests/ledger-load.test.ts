import { describe, expect, test } from 'bun:test';
import {
  LEDGER_LOAD_WORDS,
  activeWaveOfFight,
  ledgerBeforeStagedFight,
  ledgerFightPartyKeys,
  ledgerLoad,
  ledgerNpcCount,
  ledgerStagedFights,
} from '../src/core/ledger-load.ts';
import { ledgerEnd, ledgerSeatsOf, startLedger } from '../src/core/ledger.ts';
import {
  LEDGER_NPC_NAMES,
  PREGENS,
  STARTER_GATE,
  clearedStarterGate,
  gateMatchesStarterCard,
  legacyStarterGateState,
  repairStarterGateNpcs,
  starterCampaign,
  starterGate,
  upgradeStarterGateInPlace,
  upgradeableStarterGate,
} from '../src/core/starter.ts';
import { transition, waveRoster } from '../src/core/gates/gate.ts';
import { STARTER_MAP_ID, TIDEWALL_CANNERY_MAP, mapId, mapOf, starterBattleMap } from '../src/core/registry/maps.ts';
import { RULES } from '../src/core/rules.ts';
import { LIMITS, createHunter, freshSave, newSave, parseSave, repairSave } from '../src/core/save.ts';
import type { ParseEnv, Save } from '../src/core/save.ts';
import { combatantId } from '../src/core/combat/ability-types.ts';
import { reduce as fightReduce } from '../src/core/combat/fight.ts';
import { rowIcon } from '../src/core/combat/row-icon.ts';
import { rowFigure } from '../src/core/combat/row-figure.ts';
import { hunterRow, monsterRows, npcRows } from '../src/core/combat/rows.ts';
import { newNpc, npcPresetOf } from '../src/core/registry/npcs.ts';
import { seedMonsters } from '../src/core/registry/monsters.ts';
import { parseDeviceId, parseGmKey, parseNpcId, parseRoomCode, saveId, seedId, sheetKeyOf } from '../src/core/ids.ts';
import type { FightId } from '../src/core/ids.ts';
import { dev } from './fixtures/ids.ts';

const AT = '2026-12-02T15:00:00.000Z';
const STAMP = { at: AT, cap: RULES.logCap };
const ENV: ParseEnv = {
  now: new Date(AT),
  newDeviceId: () => dev('d-l6b'),
  newDeviceToken: () => 'tok-l6b-0123456789abcdef',
};
const GM_DEV = parseDeviceId('gm-l6b-0001')!;
const P1_DEV = parseDeviceId('p1-l6b-0001')!;
const P2_DEV = parseDeviceId('p2-l6b-0002')!;
const P1_KEY = sheetKeyOf(P1_DEV, saveId('h', 1));
const P2_KEY = sheetKeyOf(P2_DEV, saveId('h', 2));
const ROOM = parseRoomCode('ABC234')!;
const MONSTERS = seedMonsters(RULES);
const seed = (slug: string) => MONSTERS.find(m => m.id === seedId<'m'>(slug))!;

function blankGmSave(opts: { room?: typeof ROOM | null } = {}): Save {
  const base = freshSave(ENV, { onboarded: true });
  return {
    ...base,
    settings: {
      ...base.settings,
      mode: 'gm',
      sync: {
        ...base.settings.sync,
        room: opts.room ?? null,
        gmKey: opts.room ? parseGmKey('gm-secret-key-1234') : null,
      },
    },
  };
}

describe('ledgerLoad: pure idempotent one-action Ledger loader', () => {
  test('loads Tidewall Cannery Gate with wave-tagged ally NPC roster, seeds 4 canon NPCs, and leaves hunters, settings, and room seats untouched', () => {
    const { save: withCustom } = createHunter(blankGmSave({ room: ROOM }), 'Kira Sol', RULES, new Date(AT));
    const huntersBefore = JSON.stringify(withCustom.hunters);
    const settingsBefore = JSON.stringify(withCustom.settings);

    const res = ledgerLoad(withCustom, RULES, STAMP);
    expect(res.addedGate).toBe(true);
    expect(res.upgradedGate).toBe(false);
    expect(res.repairedRoster).toBe(false);
    expect(res.addedNpcs).toEqual([...LEDGER_NPC_NAMES]);
    expect(res.gate).not.toBeNull();
    const gate = res.gate!;
    expect(gate.name).toBe(STARTER_GATE.name);
    expect(gate.classOffer).toBe(false);
    expect(gate.bossId).toBe(seedId<'m'>('ledger-goblin-chief'));

    // Never touches save.hunters or save.settings (room code, GM key, activeHunterId, mode, sync) and never adds sample hunters.
    expect(JSON.stringify(res.save.hunters)).toBe(huntersBefore);
    expect(JSON.stringify(res.save.settings)).toBe(settingsBefore);
    for (const p of PREGENS) {
      expect(res.save.hunters.some(h => h.name === p.name)).toBe(false);
    }
    expect(res.save.library.stories).toEqual([]);
    expect(res.save.storyRuns).toEqual([]);

    // Seeds the 4 existing story NPCs into save.library.npcs as E-rank Support allies with distinct role icons and real map figures (never player seats).
    expect(res.save.library.npcs.map(n => n.name)).toEqual([...LEDGER_NPC_NAMES]);
    expect(res.save.library.npcs.map(n => [n.name, n.icon, n.figure])).toEqual([
      ['Tomas Greer', 'sword', 'hunter-huntsman'],
      ['Jin-ho Park', 'dagger', 'hunter-assassin'],
      ['Mara Vance', 'shield', 'hunter-shocktrooper'],
      ['Sera Lin', 'heal', 'hunter-adept-female'],
    ]);
    for (const n of res.save.library.npcs) {
      const [row] = npcRows(n, [combatantId(`ic-${n.id}`)], RULES, { side: 'party' });
      expect(rowIcon(row!, null)).toBe(n.icon!);
      expect(rowFigure(row!, null)).toEqual({ figure: n.figure!, color: null });
    }
    expect(res.save.library.maps).toEqual([]);
    expect(gate.mapId).toBe(STARTER_MAP_ID);
    expect(mapOf(res.save, gate.mapId, RULES)?.name).toBe(TIDEWALL_CANNERY_MAP.name);
    expect(ledgerNpcCount(res.save)).toBe(4);
    const idOf = (name: string) => res.save.library.npcs.find(n => n.name === name)!.id;
    for (const n of res.save.library.npcs) {
      expect(parseNpcId(n.id)).toBe(n.id);
      expect(n.rank).toBe('E');
      expect(n.defaultSide).toBe('party');
      expect(n.skill).toBe(3);
      expect(npcPresetOf(n, RULES)).toBe('support');
      expect(res.save.hunters.some(h => h.name === n.name)).toBe(false);
    }

    // Gate wave roster is the single owner: Greer and Mara on Wave 1, Park and Sera on Wave 2.
    expect(waveRoster(gate, 1).npcs).toEqual([
      { npcId: idOf('Tomas Greer'), count: 1, side: 'party', wave: 1 },
      { npcId: idOf('Mara Vance'), count: 1, side: 'party', wave: 1 },
    ]);
    expect(waveRoster(gate, 2).npcs).toEqual([
      { npcId: idOf('Jin-ho Park'), count: 1, side: 'party', wave: 2 },
      { npcId: idOf('Sera Lin'), count: 1, side: 'party', wave: 2 },
    ]);

    // Gate NPC ids and library NPC ids survive repairSave and parseSave round-trip unchanged.
    const repaired = repairSave(JSON.parse(JSON.stringify(res.save)), ENV);
    expect(repaired.library.npcs.map(n => [n.id, n.name])).toEqual(res.save.library.npcs.map(n => [n.id, n.name]));
    expect(repaired.gates[0]!.npcs).toEqual(gate.npcs);
    const parsed = parseSave(JSON.stringify(res.save), ENV);
    expect(parsed.kind).toBe('save');
    if (parsed.kind === 'save') {
      expect(parsed.save.gates[0]!.npcs).toEqual(gate.npcs);
    }

    // Staged fights derive directly from the gate's waves and waveRoster.
    expect(res.staged).toEqual([
      {
        wave: 1,
        title: LEDGER_LOAD_WORDS.fightTitle(1),
        gateId: gate.id,
        foesSummary: '3 Brine Goblin Scrappers, 1 Harpoon Skirmisher',
        allyNames: ['Tomas Greer', 'Mara Vance'],
        status: 'ready',
        recommended: true,
      },
      {
        wave: 2,
        title: LEDGER_LOAD_WORDS.fightTitle(2),
        gateId: gate.id,
        foesSummary: '2 Brine Goblin Scrappers, 1 Packing Brute, 1 Bone Shaman, 1 Goblin Chief',
        allyNames: ['Jin-ho Park', 'Sera Lin'],
        status: 'ready',
        recommended: false,
      },
    ]);
  });

  test('is strictly idempotent: calling ledgerLoad twice changes nothing and returns the exact save reference', () => {
    const base = blankGmSave({ room: ROOM });
    const first = ledgerLoad(base, RULES, STAMP);
    const snap = JSON.stringify(first.save);

    const second = ledgerLoad(first.save, RULES, STAMP);
    expect(second.save).toBe(first.save);
    expect(second.addedGate).toBe(false);
    expect(second.upgradedGate).toBe(false);
    expect(second.repairedRoster).toBe(false);
    expect(second.addedNpcs).toEqual([]);
    expect(second.gate).toEqual(first.gate);
    expect(second.staged).toEqual(first.staged);
    expect(JSON.stringify(second.save)).toBe(snap);
    expect(second.save.seq).toBe(first.save.seq);
    expect(second.save.log).toHaveLength(first.save.log.length);
    expect(second.save.gates).toHaveLength(1);
    expect(second.save.library.npcs).toHaveLength(4);
  });

  test('repairs only the PR 193 shape (no veterans on the party roster), preserves GM edits like a removed Mara, and treats untagged All-waves allies as covering both waves', () => {
    const first = ledgerLoad(blankGmSave({ room: ROOM }), RULES, STAMP);
    const baseGate = first.gate!;
    const customMap = mapId('m-cannery');
    const idOf = (name: string) => first.save.library.npcs.find(n => n.name === name)!.id;

    // Case 1: PR 193 gate with empty npcs: [] and preserved custom/progress fields.
    const pr193Gate = {
      ...baseGate,
      status: 'raiding' as const,
      createdDay: 3,
      breakDay: 7,
      mapId: customMap,
      fought: [P1_KEY],
      xpPaid: 252,
      notes: 'Custom GM table note.',
      npcs: [],
    };
    const pr193Save: Save = { ...first.save, gates: [pr193Gate] };
    const repaired = ledgerLoad(pr193Save, RULES, STAMP);
    expect(repaired.addedGate).toBe(false);
    expect(repaired.upgradedGate).toBe(false);
    expect(repaired.repairedRoster).toBe(true);
    expect(repaired.addedNpcs).toEqual([]);
    expect(repaired.save.gates).toHaveLength(1);
    expect(repaired.gate).toEqual({
      ...pr193Gate,
      npcs: [
        { npcId: idOf('Tomas Greer'), count: 1, side: 'party', wave: 1 },
        { npcId: idOf('Mara Vance'), count: 1, side: 'party', wave: 1 },
        { npcId: idOf('Jin-ho Park'), count: 1, side: 'party', wave: 2 },
        { npcId: idOf('Sera Lin'), count: 1, side: 'party', wave: 2 },
      ],
    });
    expect(ledgerLoad(repaired.save, RULES, STAMP).save).toBe(repaired.save);

    // Case 2: GM edited the roster (e.g. removed Mara Vance, kept Greer and a custom NPC) -> roster is the GM's, so Mara stays removed.
    const customAlly = {
      ...newNpc({ name: 'Dock Medic', rank: 'E', archetype: 'caster', defaultSide: 'party', skill: 2 }, RULES),
      id: saveId('npc_', 501),
    };
    const editedGate = {
      ...baseGate,
      npcs: [
        { npcId: idOf('Tomas Greer'), count: 1, side: 'party' as const, wave: 1 as const },
        { npcId: customAlly.id, count: 1, side: 'party' as const, wave: 1 as const },
        { npcId: idOf('Jin-ho Park'), count: 1, side: 'party' as const, wave: 2 as const },
        { npcId: idOf('Sera Lin'), count: 1, side: 'party' as const, wave: 2 as const },
      ],
    };
    const editedSave: Save = {
      ...first.save,
      library: { ...first.save.library, npcs: [...first.save.library.npcs, customAlly] },
      gates: [editedGate],
    };
    const afterLoad = ledgerLoad(editedSave, RULES, STAMP);
    expect(afterLoad.save).toBe(editedSave);
    expect(afterLoad.repairedRoster).toBe(false);
    expect(afterLoad.gate!.npcs).toEqual(editedGate.npcs);
    expect(afterLoad.staged[0]!.allyNames).toEqual(['Tomas Greer', 'Dock Medic']);

    // starterCampaign also leaves the GM's edited roster untouched (even when adding sample hunters).
    const afterStarter = starterCampaign(editedSave, STAMP, RULES, { includePregens: true });
    expect('ok' in afterStarter).toBe(false);
    if (!('ok' in afterStarter)) {
      expect(afterStarter.gates[0]!.npcs).toEqual(editedGate.npcs);
    }

    // Case 3: PR 193 gate with only a custom non-veteran NPC (none of the 4 veterans on party roster) still appends the 4 veterans while keeping the custom NPC.
    const customOnlyGate = {
      ...baseGate,
      npcs: [{ npcId: customAlly.id, count: 1, side: 'party' as const, wave: 1 as const }],
    };
    const customOnlySave: Save = { ...editedSave, gates: [customOnlyGate] };
    const repairedCustom = ledgerLoad(customOnlySave, RULES, STAMP);
    expect(repairedCustom.repairedRoster).toBe(true);
    expect(repairedCustom.gate!.npcs).toEqual([
      { npcId: customAlly.id, count: 1, side: 'party', wave: 1 },
      { npcId: idOf('Tomas Greer'), count: 1, side: 'party', wave: 1 },
      { npcId: idOf('Mara Vance'), count: 1, side: 'party', wave: 1 },
      { npcId: idOf('Jin-ho Park'), count: 1, side: 'party', wave: 2 },
      { npcId: idOf('Sera Lin'), count: 1, side: 'party', wave: 2 },
    ]);

    // Case 4: Untagged (All waves, wave: undefined) Greer covers both waves so repair and upgrade never double an ally.
    const untaggedGate = {
      ...baseGate,
      npcs: [{ npcId: idOf('Tomas Greer'), count: 1, side: 'party' as const }],
    };
    expect(repairStarterGateNpcs(untaggedGate, first.save.library.npcs)).toBe(untaggedGate);
    const untaggedSave: Save = { ...first.save, gates: [untaggedGate] };
    expect(ledgerLoad(untaggedSave, RULES, STAMP).save).toBe(untaggedSave);
    const upgradedUntagged = upgradeStarterGateInPlace(
      { ...untaggedGate, bossId: seedId<'m'>('head-usher') },
      first.save.library.npcs,
    );
    expect(upgradedUntagged!.npcs).toEqual([{ npcId: idOf('Tomas Greer'), count: 1, side: 'party' }]);

    // Case 5: gateMatchesStarterCard accounts for gate.npcs when library NPCs are provided.
    expect(gateMatchesStarterCard(baseGate, first.save.library.npcs)).toBe(true);
    expect(gateMatchesStarterCard(editedGate, editedSave.library.npcs)).toBe(false);
    expect(gateMatchesStarterCard(untaggedGate, first.save.library.npcs)).toBe(false);
    expect(gateMatchesStarterCard(pr193Gate, first.save.library.npcs)).toBe(false);
  });

  test('deleting Mara Vance from the library prunes her dead gate line without re-creating her or claiming a restore, and a second run returns the same save reference', () => {
    const first = ledgerLoad(blankGmSave({ room: ROOM }), RULES, STAMP);
    const maraId = first.save.library.npcs.find(n => n.name === 'Mara Vance')!.id;
    const withoutMaraLib: Save = {
      ...first.save,
      library: {
        ...first.save.library,
        npcs: first.save.library.npcs.filter(n => n.id !== maraId),
      },
    };
    const libBefore = withoutMaraLib.library.npcs;

    const pruned = ledgerLoad(withoutMaraLib, RULES, STAMP);
    expect(pruned.save.library.npcs).toEqual(libBefore);
    expect(pruned.save.library).toBe(withoutMaraLib.library);
    expect(pruned.addedNpcs).toEqual([]);
    expect(pruned.addedGate).toBe(false);
    expect(pruned.upgradedGate).toBe(false);
    expect(pruned.repairedRoster).toBe(false);
    expect(pruned.gate!.npcs.some(entry => entry.npcId === maraId)).toBe(false);
    expect(pruned.gate!.npcs).toHaveLength(3);
    expect(pruned.staged[0]!.allyNames).toEqual(['Tomas Greer']);
    expect(LEDGER_LOAD_WORDS.outcomeLine(pruned, false)).toBe('Nothing added.');
    expect(LEDGER_LOAD_WORDS.outcomeLine(pruned, false)).not.toContain('restored');
    expect(LEDGER_LOAD_WORDS.outcomeLine(pruned, true)).toBe('The Ledger started.');

    const second = ledgerLoad(pruned.save, RULES, STAMP);
    expect(second.save).toBe(pruned.save);
    expect(second.repairedRoster).toBe(false);
    expect(second.addedNpcs).toEqual([]);
  });

  test('while a Ledger run is active, running-branch ledgerLoad (allowSpawn: false) never spawns a gate after Tidewall is cleared, but still repairs or upgrades in place', () => {
    const started = startLedger(blankGmSave({ room: ROOM }), {
      at: AT,
      room: ROOM,
      R: RULES,
      seats: [{ key: P1_KEY, name: 'Aria' }],
    }).save;
    const gate = starterGate(started)!;
    const cleared = transition(gate, { type: 'clear', day: started.world.day });
    const clearedSave: Save = { ...started, gates: [cleared] };
    expect(starterGate(clearedSave)).toBeNull();
    expect(clearedStarterGate(clearedSave)?.id).toBe(gate.id);

    // Running-branch step returns exact same save reference and keeps only the one cleared Tidewall gate.
    const res = ledgerLoad(clearedSave, RULES, STAMP, { allowSpawn: false });
    expect(res.save).toBe(clearedSave);
    expect(res.save.gates).toHaveLength(1);
    expect(res.save.gates[0]!.status).toBe('cleared');
    expect(res.addedGate).toBe(false);
    expect(res.upgradedGate).toBe(false);
    expect(res.repairedRoster).toBe(false);
    expect(res.addedNpcs).toEqual([]);

    // Explicit Load Ledger fights (allowSpawn: true) remains the only way to add a fresh gate mid-run.
    const explicit = ledgerLoad(clearedSave, RULES, STAMP);
    expect(explicit.addedGate).toBe(true);
    expect(explicit.save.gates).toHaveLength(2);
    expect(explicit.save.gates.filter(g => g.status === 'cleared')).toHaveLength(1);
    expect(explicit.save.gates.filter(g => g.status === 'detected')).toHaveLength(1);

    // Active run with a PR 193 empty-roster gate still repairs in place with allowSpawn: false.
    const pr193Running: Save = { ...started, gates: [{ ...gate, npcs: [] }] };
    const repairedRunning = ledgerLoad(pr193Running, RULES, STAMP, { allowSpawn: false });
    expect(repairedRunning.repairedRoster).toBe(true);
    expect(repairedRunning.addedGate).toBe(false);
    expect(repairedRunning.save.gates).toHaveLength(1);
    expect(repairedRunning.gate!.npcs).toHaveLength(4);

    // Active run with an unfought older Head Usher gate still upgrades in place with allowSpawn: false.
    const legacyRunning: Save = {
      ...started,
      gates: [{
        ...gate,
        classOffer: true,
        bossId: seedId<'m'>('head-usher'),
        monsters: [{ monsterId: seedId<'m'>('goblin'), count: 1, wave: 1 as const }],
        npcs: [],
      }],
    };
    const upgradedRunning = ledgerLoad(legacyRunning, RULES, STAMP, { allowSpawn: false });
    expect(upgradedRunning.upgradedGate).toBe(true);
    expect(upgradedRunning.addedGate).toBe(false);
    expect(upgradedRunning.save.gates).toHaveLength(1);
    expect(upgradedRunning.gate!.bossId).toBe(STARTER_GATE.bossId);
  });

  test('upgrades an unfought older Head Usher gate in place and leaves a started or boss-fell older gate untouched while adding a new Ledger gate', () => {
    const first = ledgerLoad(blankGmSave({ room: ROOM }), RULES, STAMP);
    const baseGate = first.gate!;
    const customMap = mapId('m-old');
    const oldGate = {
      ...baseGate,
      createdDay: 2,
      breakDay: 6,
      mapId: customMap,
      classOffer: true,
      bossId: seedId<'m'>('head-usher'),
      monsters: [
        { monsterId: seedId<'m'>('goblin'), count: 1, wave: 1 as const },
        { monsterId: seedId<'m'>('usher'), count: 2, wave: 2 as const },
      ],
      npcs: [],
    };

    // Unfought older Head Usher gate upgrades in place (same id, days, map, status; new Ledger card + wave NPC roster).
    const legacySave: Save = { ...first.save, gates: [oldGate] };
    expect(starterGate(legacySave)).toBeNull();
    expect(upgradeableStarterGate(legacySave)?.id).toBe(oldGate.id);
    expect(legacyStarterGateState(legacySave)).toBe('upgrade');

    const upgraded = ledgerLoad(legacySave, RULES, STAMP);
    expect(upgraded.upgradedGate).toBe(true);
    expect(upgraded.addedGate).toBe(false);
    expect(upgraded.save.gates).toHaveLength(1);
    expect(upgraded.gate!.id).toBe(oldGate.id);
    expect(upgraded.gate!.createdDay).toBe(2);
    expect(upgraded.gate!.breakDay).toBe(6);
    expect(upgraded.gate!.mapId).toBe(customMap);
    expect(upgraded.gate!.classOffer).toBe(false);
    expect(upgraded.gate!.bossId).toBe(STARTER_GATE.bossId);
    expect(waveRoster(upgraded.gate!, 1).npcs).toHaveLength(2);
    expect(waveRoster(upgraded.gate!, 2).npcs).toHaveLength(2);
    expect(ledgerLoad(upgraded.save, RULES, STAMP).save).toBe(upgraded.save);

    // Started older Head Usher gate stays untouched while a fresh Ledger gate is added beside it.
    const raidingOld = transition(oldGate, { type: 'fightStarted' });
    const startedLegacy: Save = { ...first.save, gates: [raidingOld] };
    expect(legacyStarterGateState(startedLegacy)).toBe('keep');
    const beside = ledgerLoad(startedLegacy, RULES, STAMP);
    expect(beside.addedGate).toBe(true);
    expect(beside.upgradedGate).toBe(false);
    expect(beside.save.gates).toHaveLength(2);
    expect(beside.save.gates.find(g => g.id === raidingOld.id)).toEqual(raidingOld);
    expect(starterGate(beside.save)?.id).toBe(beside.gate!.id);
    expect(beside.gate!.id).not.toBe(raidingOld.id);
    expect(ledgerLoad(beside.save, RULES, STAMP).save).toBe(beside.save);
  });

  test('deduplicates NPCs case-insensitively and never fails or stores dangling ids when save.library.npcs is full', () => {
    const customSera = {
      ...newNpc({ name: 'sera lin', rank: 'D', archetype: 'caster', defaultSide: 'party', skill: 4, notes: 'Custom.' }, RULES),
      id: saveId('npc_', 77),
    };
    const withCustom: Save = {
      ...blankGmSave(),
      library: { ...blankGmSave().library, npcs: [customSera] },
    };
    const res = ledgerLoad(withCustom, RULES, STAMP);
    expect(res.addedNpcs).toEqual(['Tomas Greer', 'Jin-ho Park', 'Mara Vance']);
    expect(res.save.library.npcs).toHaveLength(4);
    // Custom Sera keeps every field (id, rank, skill, notes) while absent `figure` is filled by Ledger figure repair.
    expect(res.save.library.npcs[0]).toEqual({ ...customSera, figure: 'hunter-adept-female' });
    // Wave 2 roster on gate.npcs points directly to custom Sera's id.
    expect(waveRoster(res.gate!, 2).npcs.some(n => n.npcId === customSera.id)).toBe(true);
    expect(res.staged[1]!.allyNames).toContain(customSera.name);

    const fullNpcs = Array.from({ length: LIMITS.libraryNpcs }, (_, i) => ({
      ...newNpc({ name: `Guild Ally ${i + 1}` }, RULES),
      id: saveId('npc_', i + 1),
    }));
    const fullSave: Save = { ...blankGmSave(), library: { ...blankGmSave().library, npcs: fullNpcs } };
    const loadedFull = ledgerLoad(fullSave, RULES, STAMP);
    expect(loadedFull.addedGate).toBe(true);
    expect(loadedFull.addedNpcs).toEqual([]);
    expect(loadedFull.save.library.npcs).toEqual(fullNpcs);
    expect(loadedFull.gate!.npcs).toEqual([]);
    expect(loadedFull.staged).toHaveLength(2);
    expect(loadedFull.staged[0]!.allyNames).toEqual([]);
    expect(loadedFull.staged[1]!.allyNames).toEqual([]);
    expect(ledgerLoad(loadedFull.save, RULES, STAMP).save).toBe(loadedFull.save);
  });

  test('wires Tidewall Cannery Gate to seed:tidewall-cannery without touching library.maps, respects Open arena choice, and works with a full 50/50 map library', () => {
    const customMap = { ...starterBattleMap(RULES, mapId('mp-gm')), name: 'tidewall cannery', sight: 15 };
    const withCustom: Save = { ...blankGmSave(), library: { ...blankGmSave().library, maps: [customMap] } };
    const loadedCustom = ledgerLoad(withCustom, RULES, STAMP);
    expect(loadedCustom.save.library.maps).toEqual([customMap]);
    expect(loadedCustom.gate!.mapId).toBe(STARTER_MAP_ID);
    expect(mapOf(loadedCustom.save, customMap.id, RULES)).toEqual(customMap);
    expect(ledgerLoad(loadedCustom.save, RULES, STAMP).save).toBe(loadedCustom.save);

    // GM explicitly chose Open arena (mapId: null) -> never overwritten.
    const openChoice: Save = {
      ...loadedCustom.save,
      gates: [{ ...loadedCustom.gate!, mapId: null }],
    };
    const afterOpen = ledgerLoad(openChoice, RULES, STAMP);
    expect(afterOpen.save).toBe(openChoice);
    expect(afterOpen.gate!.mapId).toBeNull();

    // Full map library (50/50) still gets the shipped seed map without adding to library.maps.
    const fullMaps = Array.from({ length: LIMITS.libraryMaps }, (_, i) => ({
      ...starterBattleMap(RULES, saveId('mp', i + 1)),
      name: `Arena ${i + 1}`,
    }));
    const fullSave: Save = { ...blankGmSave(), library: { ...blankGmSave().library, maps: fullMaps } };
    const loadedFull = ledgerLoad(fullSave, RULES, STAMP);
    expect(loadedFull.save.library.maps).toEqual(fullMaps);
    expect(loadedFull.gate!.mapId).toBe(STARTER_MAP_ID);
    expect(mapOf(loadedFull.save, loadedFull.gate!.mapId, RULES)?.name).toBe(TIDEWALL_CANNERY_MAP.name);
    expect(ledgerLoad(loadedFull.save, RULES, STAMP).save).toBe(loadedFull.save);
  });

  test('startLedger runs ledgerLoad atomically and starting twice after end never duplicates NPCs or gates', () => {
    const base = blankGmSave({ room: ROOM });
    const huntersBefore = JSON.stringify(base.hunters);
    const syncBefore = JSON.stringify(base.settings.sync);

    const res1 = startLedger(base, {
      at: AT,
      room: ROOM,
      R: RULES,
      seats: [{ key: P1_KEY, name: 'Aria' }],
    });
    expect(Object.keys(res1.load).sort()).toEqual(['addedGate', 'addedNpcs', 'repairedRoster', 'upgradedGate']);
    const started1 = res1.save;

    const g1 = starterGate(started1);
    expect(g1).not.toBeNull();
    expect(started1.gates).toHaveLength(1);
    expect(started1.library.npcs.map(n => n.name)).toEqual([...LEDGER_NPC_NAMES]);
    expect(waveRoster(g1!, 1).npcs).toHaveLength(2);
    expect(waveRoster(g1!, 2).npcs).toHaveLength(2);
    expect(JSON.stringify(started1.hunters)).toBe(huntersBefore);
    expect(JSON.stringify(started1.settings.sync)).toBe(syncBefore);
    expect(started1.ledger?.seats.map(s => s.key)).toEqual([P1_KEY]);

    const ended = ledgerEnd(started1, { at: AT, R: RULES });
    const started2 = startLedger(ended, {
      at: AT,
      room: ROOM,
      R: RULES,
      seats: [{ key: P1_KEY, name: 'Aria' }],
    }).save;

    expect(started2.gates).toHaveLength(1);
    expect(started2.library.npcs).toHaveLength(4);
    expect(ledgerStagedFights(started2)).toHaveLength(2);
    expect(JSON.stringify(started2.hunters)).toBe(huntersBefore);
    expect(JSON.stringify(started2.settings.sync)).toBe(syncBefore);
  });
});

describe('ledgerStagedFights & ledgerFightPartyKeys', () => {
  test('derives staged fights purely from gate waveRoster and tracks ready, active (Wave 1 vs Wave 2 vs other), and done states', () => {
    const blank = blankGmSave();
    expect(ledgerStagedFights(blank)).toEqual([]);
    expect(ledgerStagedFights(newSave(GM_DEV))).toEqual([]);

    const loaded = ledgerLoad(blank, RULES, STAMP).save;
    const gate = starterGate(loaded)!;
    const h0 = loaded.hunters[0]!;
    const ctx = { rules: RULES };

    // Wave 1 running -> Fight 1 active, Fight 2 ready (not recommended while Fight 1 runs)
    const f1 = fightReduce(null, {
      type: 'add',
      fightId: 'f1' as FightId,
      rows: [
        hunterRow(h0, combatantId('h1'), RULES),
        ...npcRows(loaded.library.npcs[0]!, [combatantId('n1')], RULES, { side: 'party' }),
        ...monsterRows(seed('harpoon-skirmisher'), [combatantId('m1')], RULES),
      ],
      openings: [],
    }, ctx).fight!;
    const sActive1: Save = {
      ...loaded,
      fight: f1,
      fightRefs: { gate: gate.id, monsters: { [combatantId('m1')]: seedId<'m'>('harpoon-skirmisher') } },
    };
    expect(activeWaveOfFight(sActive1, gate)).toBe(1);
    expect(ledgerStagedFights(sActive1).map(f => [f.wave, f.status, f.recommended])).toEqual([
      [1, 'active', false],
      [2, 'ready', false],
    ]);

    // Wave-ally fallback when only shared monsters remain in fightRefs: Park on board identifies Wave 2 from gate.npcs.
    const park = loaded.library.npcs.find(n => n.name === 'Jin-ho Park')!;
    const f2ByAlly = fightReduce(null, {
      type: 'add',
      fightId: 'f2a' as FightId,
      rows: [
        hunterRow(h0, combatantId('h1'), RULES),
        ...npcRows(park, [combatantId('n2')], RULES, { side: 'party' }),
        ...monsterRows(seed('brine-goblin-scrapper'), [combatantId('m3')], RULES),
      ],
      openings: [],
    }, ctx).fight!;
    expect(activeWaveOfFight({
      ...loaded,
      fight: f2ByAlly,
      fightRefs: { gate: gate.id, monsters: { [combatantId('m3')]: seedId<'m'>('brine-goblin-scrapper') } },
    }, gate)).toBe(2);

    // Wave 1 settled -> Fight 1 done, Fight 2 ready and recommended
    const sAfter1: Save = {
      ...loaded,
      gates: loaded.gates.map(g => (g.id === gate.id ? { ...g, fought: [P1_KEY], xpPaid: 252, bossFell: false } : g)),
    };
    expect(ledgerStagedFights(sAfter1).map(f => [f.wave, f.status, f.recommended])).toEqual([
      [1, 'done', false],
      [2, 'ready', true],
    ]);

    // Wave 2 running -> Fight 1 done, Fight 2 active
    const f2 = fightReduce(null, {
      type: 'add',
      fightId: 'f2' as FightId,
      rows: [
        hunterRow(h0, combatantId('h1'), RULES),
        ...monsterRows(seed('ledger-goblin-chief'), [combatantId('m2')], RULES),
      ],
      openings: [],
    }, ctx).fight!;
    const sActive2: Save = {
      ...sAfter1,
      fight: f2,
      fightRefs: { gate: gate.id, monsters: { [combatantId('m2')]: seedId<'m'>('ledger-goblin-chief') } },
    };
    expect(activeWaveOfFight(sActive2, gate)).toBe(2);
    expect(ledgerStagedFights(sActive2).map(f => [f.wave, f.status, f.recommended])).toEqual([
      [1, 'done', false],
      [2, 'active', false],
    ]);

    // Wave 2 settled (bossFell) -> both done
    const sAfter2: Save = {
      ...sAfter1,
      gates: sAfter1.gates.map(g => (g.id === gate.id ? { ...g, bossFell: true } : g)),
    };
    expect(ledgerStagedFights(sAfter2).map(f => [f.wave, f.status, f.recommended])).toEqual([
      [1, 'done', false],
      [2, 'done', false],
    ]);

    // Unrelated fight running -> neither staged fight is active or recommended
    const sOther: Save = {
      ...loaded,
      fight: f1,
      fightRefs: { gate: saveId('g', 999), monsters: {} },
    };
    expect(activeWaveOfFight(sOther, gate)).toBeNull();
    expect(ledgerStagedFights(sOther).map(f => [f.wave, f.status, f.recommended])).toEqual([
      [1, 'ready', false],
      [2, 'ready', false],
    ]);

    // Editing gate.npcs directly changes ledgerStagedFights allies (gate roster is the single owner).
    const withoutMara: Save = {
      ...loaded,
      gates: loaded.gates.map(g => (
        g.id === gate.id
          ? { ...g, npcs: g.npcs.filter(entry => entry.npcId !== loaded.library.npcs.find(n => n.name === 'Mara Vance')!.id) }
          : g
      )),
    };
    expect(ledgerStagedFights(withoutMara)[0]!.allyNames).toEqual(['Tomas Greer']);
  });

  test('ledgerFightPartyKeys and outcomeLine build exact, honest outcome lines from LedgerLoadResult', () => {
    const s = blankGmSave({ room: ROOM });
    const roomSeats = ledgerSeatsOf(
      [{ key: P1_KEY, data: { name: 'Aria', stats: s.hunters[0]!.stats } }],
      s.hunters,
    );
    expect(ledgerFightPartyKeys(roomSeats, [])).toEqual([P1_KEY]);
    expect(ledgerFightPartyKeys(roomSeats, [{ key: P1_KEY }, { key: P2_KEY }])).toEqual([P1_KEY]);

    const localSeats = ledgerSeatsOf([], s.hunters);
    expect(ledgerFightPartyKeys(localSeats, [])).toEqual([s.hunters[0]!.id]);
    expect(ledgerFightPartyKeys(localSeats, [{ key: s.hunters[0]!.id }])).toEqual([s.hunters[0]!.id]);

    // Outcome line builder covers every LedgerLoadResult shape for both Start and Load Ledger fights.
    const none = { addedGate: false, upgradedGate: false, repairedRoster: false, addedNpcs: [] as readonly string[] };
    expect(LEDGER_LOAD_WORDS.outcomeLine({ ...none, addedGate: true, addedNpcs: LEDGER_NPC_NAMES }, true))
      .toBe('The Ledger started. Loaded Tidewall Cannery Gate and 4 ally NPCs.');
    expect(LEDGER_LOAD_WORDS.outcomeLine({ ...none, addedGate: true }, true))
      .toBe('The Ledger started. Loaded Tidewall Cannery Gate.');
    expect(LEDGER_LOAD_WORDS.outcomeLine({ ...none, upgradedGate: true, addedNpcs: LEDGER_NPC_NAMES }, true))
      .toBe('The Ledger started. Upgraded Tidewall Cannery Gate (monsters, notes, and difficulty replaced) and added 4 ally NPCs.');
    expect(LEDGER_LOAD_WORDS.outcomeLine({ ...none, upgradedGate: true }, false))
      .toBe('Upgraded Tidewall Cannery Gate (monsters, notes, and difficulty replaced).');
    expect(LEDGER_LOAD_WORDS.outcomeLine({ ...none, repairedRoster: true, addedNpcs: ['Sera Lin'] }, false))
      .toBe('Added 1 ally NPC and restored the ally roster on Tidewall Cannery Gate.');
    expect(LEDGER_LOAD_WORDS.outcomeLine({ ...none, repairedRoster: true }, false))
      .toBe('Restored the ally roster on Tidewall Cannery Gate.');
    expect(LEDGER_LOAD_WORDS.outcomeLine({ ...none, addedNpcs: ['Sera Lin'] }, false))
      .toBe('Added 1 ally NPC.');
    expect(LEDGER_LOAD_WORDS.outcomeLine({ ...none, repairedNpcFigures: true }, false))
      .toBe('Updated ally map sprites.');
    expect(LEDGER_LOAD_WORDS.outcomeLine(none, false)).toBe('Nothing added.');
    expect(LEDGER_LOAD_WORDS.outcomeLine(none, true)).toBe('The Ledger started.');

    expect(LEDGER_LOAD_WORDS.npcsReadyChip(4)).toBe('4 of 4 ally NPCs ready');
    expect(LEDGER_LOAD_WORDS.startFightButton(1)).toBe('Start Fight 1');
    expect(LEDGER_LOAD_WORDS.rerunFightButton(2)).toBe('Run Fight 2 again');
  });

  test('repairs missing figure on legacy canon Ledger NPCs while preserving explicit "icon", custom figures, and non-Ledger NPCs, and stays strictly idempotent', () => {
    const first = ledgerLoad(blankGmSave({ room: ROOM }), RULES, STAMP);
    const customNpc = {
      ...newNpc({ name: 'Dock Medic', rank: 'E', archetype: 'caster', defaultSide: 'party', skill: 3 }, RULES),
      id: saveId('npc_', 777),
    };
    // Simulate a legacy save: Tomas and Sera lack `figure`, Mara was explicitly set to `'icon'` (disc), Jin-ho has a custom figure.
    const legacyNpcs = first.save.library.npcs.map(n => {
      const copy = { ...n };
      if (n.name === 'Tomas Greer' || n.name === 'Sera Lin') delete copy.figure;
      else if (n.name === 'Mara Vance') copy.figure = 'icon';
      else if (n.name === 'Jin-ho Park') copy.figure = 'enemy-igris';
      return copy;
    });
    const legacySave: Save = {
      ...first.save,
      library: { ...first.save.library, npcs: [...legacyNpcs, customNpc] },
    };

    const repaired = ledgerLoad(legacySave, RULES, STAMP, { allowSpawn: false });
    expect(repaired.save).not.toBe(legacySave);
    expect(repaired.addedGate).toBe(false);
    expect(repaired.upgradedGate).toBe(false);
    expect(repaired.repairedRoster).toBe(false);
    expect(repaired.repairedNpcFigures).toBe(true);
    expect(repaired.addedNpcs).toEqual([]);
    expect(LEDGER_LOAD_WORDS.outcomeLine(repaired, false)).toBe('Updated ally map sprites.');
    expect(repaired.save.library.npcs.map(n => [n.name, n.figure])).toEqual([
      ['Tomas Greer', 'hunter-huntsman'],
      ['Jin-ho Park', 'enemy-igris'],
      ['Mara Vance', 'icon'],
      ['Sera Lin', 'hunter-adept-female'],
      ['Dock Medic', undefined],
    ]);

    // Second run is a strict no-op returning the exact save reference.
    const second = ledgerLoad(repaired.save, RULES, STAMP, { allowSpawn: false });
    expect(second.save).toBe(repaired.save);
  });

  test('a staged fight launch in a running Ledger repairs a missing NPC figure first, never spawns a gate, and returns the same save when nothing needs it', () => {
    const started = startLedger(blankGmSave({ room: ROOM }), {
      at: AT,
      room: ROOM,
      R: RULES,
      seats: [{ key: P1_KEY, name: 'Aria' }],
    }).save;
    expect(started.ledger).not.toBeNull();
    // An old save in the middle of a run: Tomas Greer was seeded before `Npc.figure` existed.
    const oldMidRun: Save = {
      ...started,
      library: {
        ...started.library,
        npcs: started.library.npcs.map(n => {
          if (n.name !== 'Tomas Greer') return n;
          const copy = { ...n };
          delete copy.figure;
          return copy;
        }),
      },
    };

    const repaired = ledgerBeforeStagedFight(oldMidRun, RULES, STAMP);
    expect(repaired).not.toBe(oldMidRun);
    expect(repaired.library.npcs.find(n => n.name === 'Tomas Greer')?.figure).toBe('hunter-huntsman');
    expect(repaired.gates).toBe(oldMidRun.gates);
    expect(repaired.ledger).toBe(oldMidRun.ledger);

    // A save that needs nothing, and a second launch, keep the exact save reference (no write).
    expect(ledgerBeforeStagedFight(started, RULES, STAMP)).toBe(started);
    expect(ledgerBeforeStagedFight(repaired, RULES, STAMP)).toBe(repaired);

    // With no run, a staged launch writes nothing, even on a save the repair would change.
    const noRun: Save = { ...oldMidRun, ledger: null };
    expect(ledgerBeforeStagedFight(noRun, RULES, STAMP)).toBe(noRun);

    // A cleared Tidewall gate mid-run gets no fresh gate from a staged launch.
    const gate = starterGate(repaired)!;
    const cleared: Save = { ...repaired, gates: [transition(gate, { type: 'clear', day: repaired.world.day })] };
    expect(ledgerBeforeStagedFight(cleared, RULES, STAMP)).toBe(cleared);
  });
});
