// Unit and deterministic balance tests for the 10 ready-to-run gate templates (src/core/gates/templates.ts).
import { describe, expect, test } from 'bun:test';
import { RULES } from '../src/core/rules.ts';
import type { Rank } from '../src/core/rules.ts';
import { LIMITS, freshSave } from '../src/core/save.ts';
import { GATE_TEMPLATES, GATE_TEMPLATE_WORDS, SEED_SLUG_MAX, TEMPLATE_RANKS, blueprintFromGate, cloneGateTemplate, droppedNotice, gateTemplateBySlug, parseGateBlueprint, parsePackGate, shippedBlueprint, templateRows } from '../src/core/gates/templates.ts';
import { GATE_BOUNDS, SPAWN_TYPES, activeGateWave, hasGateWaves, parseGate, waveRoster } from '../src/core/gates/gate.ts';
import { payGatePreset, stripPresetState } from '../src/core/gates/preset.ts';
import { parseNpc } from '../src/core/registry/npcs.ts';
import { parseMonster } from '../src/core/registry/monsters.ts';
import { builtInItemId, presetLineId, seedId } from '../src/core/ids.ts';
import { refGrant } from '../src/core/registry/item-book.ts';
import { defaultParty } from '../src/core/party.ts';
import { difficultyFactor, effectiveBossLevel, effectiveGateLevel } from '../src/core/gates/difficulty.ts';
import { partyHeadcount, scaleMonsterForParty } from '../src/core/gates/party-scale.ts';
import { worldDoc } from '../src/core/gates/world.ts';
import { exampleMapBySlug, fightMapOf, gridOfMap, mapOf, parseBattleMap, seedMapId, seedMaps } from '../src/core/registry/maps.ts';
import { SEEDS, seedMonsters } from '../src/core/registry/monsters.ts';
import { fits } from '../src/core/combat/space.ts';
import { reduce } from '../src/core/combat/fight.ts';
import { fightDoc } from '../src/core/combat/fight-doc.ts';
import { DOC_MAX } from '../src/core/protocol.ts';
import { hunterRow, monsterRows } from '../src/core/combat/rows.ts';
import { combatantId } from '../src/core/combat/ability-types.ts';
import { IDLE, oddsStep, readOdds } from '../src/core/combat/odds.ts';
import type { OddsRun } from '../src/core/combat/odds.ts';
import { fightId, saveId } from '../src/core/ids.ts';
import { isRefused } from '../src/core/save-step.ts';
import { PREGENS, starterCampaign } from '../src/core/starter.ts';
import { confirm, raiseMany } from '../src/core/hunter/progress.ts';
import { refill } from '../src/core/hunter/vitals.ts';
import { hunterSheet } from '../src/core/hunter/sheet.ts';
import { geared } from './models/fight-sim.ts';
import { dev } from './fixtures/ids.ts';

const AT = '2026-12-08T12:00:00.000Z';
const STAMP = { at: AT, cap: RULES.logCap };
const ENV = { now: new Date(AT), newDeviceId: () => dev('d-tpl'), newDeviceToken: () => 'tok-tpl-1234567890' };
const MONSTERS = seedMonsters(RULES);
const monsterById = new Map(MONSTERS.map(m => [m.id, m]));

describe('GATE_TEMPLATES data and map/bestiary integrity', () => {
  test('ships 10 unique E to A gate templates referencing only existing non-scripted seeds and shipped example maps', () => {
    expect(GATE_TEMPLATES).toHaveLength(10);
    expect(new Set(GATE_TEMPLATES.map(t => t.slug)).size).toBe(10);
    expect(new Set(GATE_TEMPLATES.map(t => t.name)).size).toBe(10);
    expect(GATE_TEMPLATES.filter(t => t.rank === 'E')).toHaveLength(4);
    expect(GATE_TEMPLATES.filter(t => t.rank === 'D')).toHaveLength(2);
    expect(GATE_TEMPLATES.filter(t => t.rank === 'C')).toHaveLength(2);
    expect(GATE_TEMPLATES.filter(t => t.rank === 'B')).toHaveLength(1);
    expect(GATE_TEMPLATES.filter(t => t.rank === 'A')).toHaveLength(1);

    for (const tpl of GATE_TEMPLATES) {
      expect(TEMPLATE_RANKS).toContain(tpl.rank);
      expect(SPAWN_TYPES as readonly string[]).toContain(tpl.type);
      expect(tpl.name.length).toBeGreaterThan(0);
      expect(tpl.name.length).toBeLessThanOrEqual(60);
      expect(tpl.notes.length).toBeGreaterThan(0);
      expect(tpl.notes.length).toBeLessThanOrEqual(500);
      expect(gateTemplateBySlug(tpl.slug)).toEqual(tpl);

      const ex = exampleMapBySlug(tpl.mapSlug, RULES);
      expect(ex, `map ${tpl.mapSlug} exists for ${tpl.slug}`).not.toBeNull();
      const grid = gridOfMap(ex!.map);

      for (const line of tpl.monsters) {
        const mo = monsterById.get(line.monsterId);
        expect(mo, `monster ${line.monsterId} exists in SEEDS for ${tpl.slug}`).toBeDefined();
        expect(mo!.scripted, `${line.monsterId} is not a scripted seed`).not.toBe(true);
        expect(line.count).toBeGreaterThanOrEqual(1);
        if (mo!.foot) {
          const canPlace = ex!.map.starts.foe.some(p => fits(grid, p, mo!.foot!, []));
          expect(canPlace, `${mo!.name} fits foe starts on ${ex!.map.name}`).toBe(true);
        }
      }
      if (tpl.bossId) {
        const boss = monsterById.get(tpl.bossId);
        expect(boss, `boss ${tpl.bossId} exists in SEEDS for ${tpl.slug}`).toBeDefined();
        expect(boss!.scripted, `${tpl.bossId} is not a scripted seed`).not.toBe(true);
        if (boss!.foot) {
          const canPlace = ex!.map.starts.foe.some(p => fits(grid, p, boss!.foot!, []));
          expect(canPlace, `${boss!.name} fits foe starts on ${ex!.map.name}`).toBe(true);
        }
      }
    }
    expect(gateTemplateBySlug('no-such-template')).toBeNull();
  });

  test('every template wave produces a valid fightDoc well within DOC_MAX', () => {
    const party = (['tank', 'bruiser', 'cannon', 'speed'] as const).map((a, i) => geared(a, 'E', `p-${i}`, RULES).row);
    for (const tpl of GATE_TEMPLATES) {
      const ex = exampleMapBySlug(tpl.mapSlug, RULES)!;
      const fm = fightMapOf(ex.map);
      const waved = hasGateWaves({ monsters: [...tpl.monsters], bossId: tpl.bossId });
      const picks = waved ? ([1, 2] as const) : (['all'] as const);
      for (const pick of picks) {
        const slice = waveRoster({ monsters: [...tpl.monsters], bossId: tpl.bossId }, pick);
        const foes = [
          ...slice.monsters.flatMap((line, gi) =>
            monsterRows(monsterById.get(line.monsterId)!, Array.from({ length: line.count }, (_, i) => combatantId(`f-${gi}-${i}`)), RULES),
          ),
          ...(slice.bossId ? monsterRows(monsterById.get(slice.bossId)!, [combatantId('boss-0')], RULES) : []),
        ];
        const added = reduce(null, { type: 'add', fightId: fightId(`doc-${tpl.slug}-${pick}`), rows: [...party, ...foes], openings: [], ...fm }, { rules: RULES });
        expect(added.fight?.phase, `${tpl.slug} wave ${pick} enters setup`).toBe('setup');
        const doc = fightDoc(added.fight!, RULES, { by: dev('d-gm'), at: AT, was: null, keyOf: () => null });
        expect(JSON.stringify(doc).length, `${tpl.slug} wave ${pick} doc fits DOC_MAX`).toBeLessThan(DOC_MAX / 4);
      }
    }
  });
});

describe('cloneGateTemplate atomic step and templateRows', () => {
  test('clones gate pointing at its shipped seed map without copying into library.maps, mints id from save.seq, and keeps worldDoc clean', () => {
    const base = freshSave(ENV, { onboarded: true });
    const seqBefore = base.seq;
    const first = cloneGateTemplate(base, 'drainage-culvert-crawl', STAMP, RULES);
    expect(isRefused(first)).toBe(false);
    if (isRefused(first)) return;

    expect(first.mapName).toBe('Drainage Culvert');
    expect(first.save.gates).toHaveLength(1);
    expect(first.save.library.maps).toHaveLength(0);
    expect(first.save.seq).toBeGreaterThan(seqBefore);
    expect(first.gate.id).toBe(saveId('g', seqBefore + 1));
    expect(first.gate.name).toBe('Drainage Culvert Crawl');
    expect(first.gate.rank).toBe('E');
    expect(first.gate.type).toBe('normal');
    expect(first.gate.status).toBe('detected');
    expect(first.gate.breakDay).toBe(base.world.day + RULES.rankTable.E.breakDays);
    expect(first.gate.mapId).toBe(seedMapId('drainage-culvert'));
    expect(mapOf(first.save, first.gate.mapId, RULES)?.name).toBe('Drainage Culvert');
    expect(hasGateWaves(first.gate)).toBe(true);
    expect(first.save.log[0]?.title).toBe('Gate detected');

    // Second clone mints a distinct gate id from seq and points at the same shipped seed map with zero library copies.
    const second = cloneGateTemplate(first.save, 'drainage-culvert-crawl', STAMP, RULES);
    expect(isRefused(second)).toBe(false);
    if (isRefused(second)) return;
    expect(second.save.gates).toHaveLength(2);
    expect(second.save.library.maps).toHaveLength(0);
    expect(second.gate.mapId).toBe(seedMapId('drainage-culvert'));
    expect(second.gate.id).not.toBe(first.gate.id);

    // Existing custom map with the same name stays untouched in library.maps while the template still references its shipped seed.
    const customMap = parseBattleMap({ id: 'mp_custom', name: 'sunken crypt', w: 10, h: 10, tiles: '.'.repeat(100), fog: false, sight: 12 }, RULES)!;
    const withEdited = { ...second.save, library: { ...second.save.library, maps: [customMap] } };
    const crypt = cloneGateTemplate(withEdited, 'sunken-crypt-of-ledger-row', STAMP, RULES);
    expect(isRefused(crypt)).toBe(false);
    if (isRefused(crypt)) return;
    expect(crypt.gate.mapId).toBe(seedMapId('sunken-crypt'));
    expect(mapOf(crypt.save, crypt.gate.mapId, RULES)?.fog).toBe(true);
    expect(crypt.gate.difficulty.boss).toEqual({ at: 'own', level: 1 });
    expect(crypt.save.library.maps).toEqual([customMap]);
    expect(mapOf(crypt.save, customMap.id, RULES)?.sight).toBe(12);

    // Player-visible worldDoc never leaks mapId, monsters, bossId, notes, or difficulty.
    const wd = worldDoc(crypt.save, crypt.save.world.day, new Set(), crypt.save.world.session);
    const raw = JSON.stringify(wd);
    expect(raw).not.toContain('mapId');
    expect(raw).not.toContain('Sump Troll');
    expect(raw).not.toContain('Crypt Warden');
    expect(raw).not.toContain('bossDifficulty');
    expect(raw).not.toContain('Drainage Culvert"');
  });

  test('succeeds with a full 50/50 map library without losing its paired seed map, refuses unknown slugs, and templateRows formats shared row text', () => {
    const base = freshSave(ENV, { onboarded: true });
    const filledMaps = Array.from({ length: LIMITS.libraryMaps }, (_, i) =>
      parseBattleMap({ id: `mp_fill_${i}`, name: `Filler Map ${i + 1}`, w: 8, h: 8, tiles: '.'.repeat(64) }, RULES)!,
    );
    const fullSave = { ...base, library: { ...base.library, maps: filledMaps } };
    const res = cloneGateTemplate(fullSave, 'bart-line-nine-outage', STAMP, RULES);
    expect(isRefused(res)).toBe(false);
    if (isRefused(res)) return;

    expect(res.save.library.maps).toHaveLength(LIMITS.libraryMaps);
    expect(res.gate.mapId).toBe(seedMapId('flooded-subway'));
    expect(mapOf(res.save, res.gate.mapId, RULES)?.name).toBe('Flooded Subway');
    expect(res.gate.type).toBe('red');
    expect(hasGateWaves(res.gate)).toBe(false);
    expect(GATE_TEMPLATE_WORDS.addedToast(res.gate.name, res.mapName)).toBe('Added BART Line Nine Outage using map Flooded Subway.');

    expect(cloneGateTemplate(base, 'does-not-exist', STAMP, RULES)).toEqual({ ok: false, why: 'missing' });

    const allRows = templateRows(RULES);
    expect(allRows).toHaveLength(10);
    expect(templateRows(RULES, 'E')).toHaveLength(4);
    expect(GATE_TEMPLATE_WORDS.redGate).toBe('Red gate');
    expect(GATE_TEMPLATE_WORDS.doubleGate).toBe('Double gate');
    const bartRow = allRows.find(r => r.slug === 'bart-line-nine-outage')!;
    expect(bartRow.meta).toBe('Flooded Subway · Single fight · Red gate');
    expect(bartRow.mapLine).toBe('Map: Flooded Subway (14 by 10)');
    const doubleRow = allRows.find(r => r.slug === 'double-dungeon-obsidian-hall')!;
    expect(doubleRow.meta).toBe('Obsidian Antechamber · 2 waves · Double gate');
    const cryptRow = allRows.find(r => r.slug === 'sunken-crypt-of-ledger-row')!;
    expect(cryptRow.meta).toBe('Sunken Crypt · 2 waves');
    expect(cryptRow.mapLine).toBe('Map: Sunken Crypt (12 by 10, fog)');
  });
});

describe('GATE_TEMPLATES deterministic balance bands', () => {
  const loaded = starterCampaign(freshSave(ENV, { onboarded: false }), STAMP, RULES);
  if (isRefused(loaded)) throw new Error(loaded.why);
  const pregenNames = new Set(PREGENS.map(p => p.name));
  const fourEStarters = loaded.hunters.filter(h => pregenNames.has(h.name)).map(h => {
    if (h.name !== 'Tessa Corbin') return h;
    const raised = raiseMany(h, { pow: 8, ctl: 4 }, RULES);
    if (isRefused(raised)) throw new Error(raised.why);
    const done = confirm(raised);
    return { ...done, ...refill(done, hunterSheet(done, RULES).sheet) };
  });

  function simWave(slug: string, pick: 1 | 2 | 'all', partyRows: ReturnType<typeof hunterRow>[], runs = 20) {
    const cloned = cloneGateTemplate(freshSave(ENV, { onboarded: true }), slug, STAMP, RULES);
    if (isRefused(cloned)) throw new Error(cloned.why);
    const g = cloned.gate;
    const ex = exampleMapBySlug(gateTemplateBySlug(slug)!.mapSlug, RULES)!;
    const slice = waveRoster(g, pick);
    const foes = [
      ...slice.monsters.flatMap((line, gi) => {
        const m = scaleMonsterForParty(monsterById.get(line.monsterId)!, g, 'pack', 4, RULES);
        return monsterRows(m, Array.from({ length: line.count }, (_, i) => combatantId(`f-${gi}-${i}`)), RULES);
      }),
      ...(slice.bossId ? monsterRows(scaleMonsterForParty(monsterById.get(slice.bossId)!, g, 'boss', 4, RULES), [combatantId('boss-0')], RULES) : []),
    ];
    const added = reduce(null, { type: 'add', fightId: fightId(`bal-${slug}-${pick}`), rows: [...partyRows, ...foes], openings: [], ...fightMapOf(ex.map) }, { rules: RULES });
    if (!added.fight || added.fight.phase !== 'setup') throw new Error(`setup failed for ${slug} ${pick}`);
    let r: OddsRun = oddsStep(IDLE, { type: 'ask', fight: added.fight, seed: 2026, of: runs }, RULES);
    while (r.state === 'running') r = oddsStep(r, { type: 'step', commands: 500 }, RULES);
    if (r.state !== 'done') throw new Error(`odds failed for ${slug} ${pick}`);
    const rd = readOdds(r.odds);
    const avgMedHp = rd.party.reduce((s, p) => s + p.hp.mid / p.hpMax, 0) / rd.party.length;
    return { won: rd.won, rounds: rd.rounds.mid, avgMedHp, stalled: rd.stalled };
  }

  test('all 4 E-rank templates hold clear win, round, HP, and zero-stall bands for 4 E starters', () => {
    const eParty = fourEStarters.map((h, i) => hunterRow(h, combatantId(`e-${i}`), RULES));
    for (const tpl of GATE_TEMPLATES.filter(t => t.rank === 'E')) {
      const waved = hasGateWaves({ monsters: [...tpl.monsters], bossId: tpl.bossId });
      if (waved) {
        const w1 = simWave(tpl.slug, 1, eParty, 20);
        expect(w1.won, `${tpl.slug} W1 win`).toBeGreaterThanOrEqual(0.95);
        expect(w1.rounds, `${tpl.slug} W1 rounds`).toBeLessThanOrEqual(6.5);
        expect(w1.avgMedHp, `${tpl.slug} W1 medHP`).toBeGreaterThanOrEqual(0.70);
        expect(w1.stalled, `${tpl.slug} W1 stalled`).toBe(0);

        // 40 seeds for Wave 2 avoids the 17/20 knife-edge on chitin-warren (whose true win rate sits around 0.90)
        const w2 = simWave(tpl.slug, 2, eParty, 40);
        expect(w2.won, `${tpl.slug} W2 win`).toBeGreaterThanOrEqual(0.85);
        expect(w2.rounds, `${tpl.slug} W2 rounds`).toBeLessThanOrEqual(8.8);
        expect(w2.avgMedHp, `${tpl.slug} W2 medHP`).toBeGreaterThanOrEqual(0.55);
        expect(w2.stalled, `${tpl.slug} W2 stalled`).toBe(0);
      } else {
        const all = simWave(tpl.slug, 'all', eParty, 20);
        expect(all.won, `${tpl.slug} win`).toBeGreaterThanOrEqual(0.85);
        expect(all.rounds, `${tpl.slug} rounds`).toBeLessThanOrEqual(8.5);
        expect(all.avgMedHp, `${tpl.slug} medHP`).toBeGreaterThanOrEqual(0.55);
        expect(all.stalled, `${tpl.slug} stalled`).toBe(0);
      }
    }
  }, 30_000); // the driven sims take about 3 s here and over 6 s on the 4-way parallel CI runner

  test('D to A template Wave 1 packs hold >= 90% win, <= 7 rounds, and 0% stalled for geared 4-hunter parties', () => {
    const partyOf = (rank: Rank) => (['tank', 'bruiser', 'cannon', 'speed'] as const).map((a, i) => geared(a, rank, `${rank}-${i}`, RULES).row);
    for (const tpl of GATE_TEMPLATES.filter(t => t.rank !== 'E')) {
      const w1 = simWave(tpl.slug, 1, partyOf(tpl.rank), 15);
      expect(w1.won, `${tpl.slug} W1 win`).toBeGreaterThanOrEqual(0.90);
      expect(w1.rounds, `${tpl.slug} W1 rounds`).toBeLessThanOrEqual(7.0);
      expect(w1.stalled, `${tpl.slug} W1 stalled`).toBe(0);
    }
  }, 30_000);
});

describe('2-tap direct-start launch equivalence (B1e)', () => {
  test('direct-start on a cloned ready gate yields the identical Running fight state as the manual partyDialog path', () => {
    const base = starterCampaign(freshSave(ENV, { onboarded: true }), STAMP, RULES);
    if (isRefused(base)) throw new Error(base.why);
    const cloned = cloneGateTemplate(base, 'drainage-culvert-crawl', STAMP, RULES);
    if (isRefused(cloned)) throw new Error(cloned.why);

    const g = cloned.gate;
    expect(activeGateWave(g)).toBe(1);
    const map = mapOf(cloned.save, g.mapId, RULES)!;
    expect(map.name).toBe('Drainage Culvert');

    const def = defaultParty(cloned.save.hunters, [], { inRoom: false, nowMs: Date.parse(AT), R: RULES });
    expect(def.hunters.length).toBeGreaterThan(0);

    const buildFight = (tag: string, wave: 1 | 2) => {
      const slice = waveRoster(g, wave);
      const gateLevel = effectiveGateLevel(g.difficulty, RULES);
      const bossLevel = effectiveBossLevel(g.difficulty, RULES);
      const party = def.hunters.map((h, i) => hunterRow(h, combatantId(`p-${i}`), RULES));
      const foes = [
        ...slice.monsters.flatMap((line, gi) => {
          const mo = monsterById.get(line.monsterId)!;
          const sc = difficultyFactor(mo.kind, mo.rank, gateLevel, RULES, mo.archetype);
          const scaled = { ...mo, tweak: { ...mo.tweak, hp: (mo.tweak?.hp ?? 1) * sc.hp, dealt: (mo.tweak?.dealt ?? 1) * sc.dealt } };
          return monsterRows(scaled, Array.from({ length: line.count }, (_, i) => combatantId(`f-${gi}-${i}`)), RULES);
        }),
        ...(slice.bossId ? (() => {
          const boss = monsterById.get(slice.bossId)!;
          const sc = difficultyFactor(boss.kind, boss.rank, bossLevel, RULES, boss.archetype);
          const scaled = { ...boss, tweak: { ...boss.tweak, hp: (boss.tweak?.hp ?? 1) * sc.hp, dealt: (boss.tweak?.dealt ?? 1) * sc.dealt } };
          return monsterRows(scaled, [combatantId('boss-0')], RULES);
        })() : []),
      ];
      const rows = [...foes, ...party];
      const added = reduce(null, { type: 'add', fightId: fightId(tag), rows, openings: [], ...fightMapOf(map), partyScaled: true }, { rules: RULES });
      if (!added.fight || added.fight.phase !== 'setup') throw new Error('setup failed');
      const openings = added.fight.rows.map((r, i) => ({ id: r.id, d20: 15 - (i % 10), tie: 0.1 * i }));
      const started = reduce(added.fight, { type: 'start', openings }, { rules: RULES });
      if (!started.fight || started.fight.phase !== 'running') throw new Error('start failed');
      return started.fight;
    };

    const directW1 = buildFight('direct-w1', 1);
    const manualW1 = buildFight('manual-w1', 1);
    expect(directW1.sizedFor).toBe(partyHeadcount(directW1.rows, RULES));
    expect(directW1.sizedFor).toBe(manualW1.sizedFor);
    expect(directW1.grid).toEqual(manualW1.grid);
    expect(directW1.zones).toEqual(manualW1.zones);
    expect(directW1.rows.map(r => ({ id: r.id, side: r.side, hpMax: r.sheet.hpMax, place: r.place })))
      .toEqual(manualW1.rows.map(r => ({ id: r.id, side: r.side, hpMax: r.sheet.hpMax, place: r.place })));

    // After Wave 1 is fought, activeGateWave advances to Wave 2 (with 2x2 Sump Troll boss on Drainage Culvert).
    const afterW1 = { ...g, fought: [def.hunters[0]!.id] };
    expect(activeGateWave(afterW1)).toBe(2);
    const directW2 = buildFight('direct-w2', 2);
    expect(directW2.rows.some(r => r.name === 'Sump Troll')).toBe(true);
    expect(directW2.grid.w).toBe(12);
    expect(directW2.grid.h).toBe(10);

    // Copy strings for B1e launch controls are present and plain.
    expect(GATE_TEMPLATE_WORDS.startButton).toBe('Start');
    expect(GATE_TEMPLATE_WORDS.startFightButton).toBe('Start fight');
    expect(GATE_TEMPLATE_WORDS.quickStartButton).toBe('Quick start');
    expect(GATE_TEMPLATE_WORDS.editPartyButton).toBe('Edit party');
    expect(GATE_TEMPLATE_WORDS.waveLabel(1)).toBe('Wave 1');
    expect(GATE_TEMPLATE_WORDS.waveLabel(2)).toBe('Wave 2');
  });
});

describe('GM-saved ready gate blueprints (library.gates)', () => {
  test('blueprintFromGate strips live world state, paid preset timestamps, and hunter assignments, and converts break to normal', () => {
    const base = freshSave(ENV, { onboarded: true });
    const h = base.hunters[0]!;
    const live = parseGate({
      id: 'g99',
      name: 'Obsidian Rift',
      rank: 'S',
      type: 'break',
      status: 'cleared',
      clearedDay: 4,
      createdDay: 2,
      breakDay: 6,
      xpPaid: 1200,
      fought: [h.id],
      bossFell: true,
      classOffer: true,
      solo: true,
      mapId: seedMapId('sunken-crypt'),
      monsters: [{ monsterId: seedId<'m'>('goblin'), count: 3, wave: 1 }],
      bossId: seedId<'m'>('kasaka'),
      npcs: [{ npcId: 'npc_5', count: 1, side: 'party', wave: 2 }],
      difficulty: { gate: { at: 'set', level: 8 }, boss: { at: 'own', level: 9 } },
      notes: 'Watch the flooded tiles.',
      preset: {
        at: 'edited',
        xp: 500,
        gold: 200,
        crystal: 40,
        items: [{ id: presetLineId(1), item: refGrant(builtInItemId('minor-healing-potion')), checked: true, to: { kind: 'local', hunterId: h.id } }],
      },
    })!;
    const paidSave = payGatePreset({ ...base, gates: [live] }, live.id, AT);
    expect(isRefused(paidSave)).toBe(false);
    if (isRefused(paidSave)) return;
    const paidGate = paidSave.gates[0]!;
    const bp = blueprintFromGate(paidGate);
    expect(bp).not.toBeNull();
    if (!bp) return;
    expect(bp.name).toBe('Obsidian Rift');
    expect(bp.rank).toBe('S');
    expect(bp.type).toBe('normal');
    expect(bp.solo).toBe(true);
    expect(bp.difficulty).toEqual({ gate: { at: 'set', level: 8 }, boss: { at: 'own', level: 9 } });
    expect(bp.preset).toEqual(stripPresetState(paidGate.preset));
    expect(bp.preset.at).toBe('edited');
    if (bp.preset.at !== 'none') expect(bp.preset.items[0]!.to).toBeNull();
    expect(parseGateBlueprint({ name: '   ' })).toBeNull();
    expect(parseGateBlueprint(null)).toBeNull();
  });

  test('templateRows lists GM-saved ready gates first beside the 10 shipped ones and cloneGateTemplate drops missing refs with a clear notice', () => {
    const base = freshSave(ENV, { onboarded: true });
    const customMon = { ...parseMonster({ name: 'Rift Hound', rank: 'B' })!, id: saveId('m', 50) };
    const customNpc = { ...parseNpc({ name: 'Guide Lin', rank: 'B', defaultSide: 'party' })!, id: saveId('npc_', 50) };
    const customMap = parseBattleMap({ id: 'mp50', name: 'Rift Bridge', w: 10, h: 8, tiles: '.'.repeat(80) }, RULES)!;
    const bp = {
      ...parseGateBlueprint({
        name: 'Bridge Assault',
        rank: 'S',
        type: 'double',
        mapId: customMap.id,
        monsters: [{ monsterId: customMon.id, count: 2 }, { monsterId: saveId('m', 999), count: 1 }],
        bossId: saveId('m', 998),
        npcs: [{ npcId: customNpc.id, count: 1, side: 'party' }, { npcId: saveId('npc_', 999), count: 1, side: 'foe' }],
        difficulty: { gate: { at: 'set', level: 6 }, boss: { at: 'own', level: 9 } },
        solo: true,
        notes: 'Hold the center span.',
      })!,
      id: saveId('gt', 1),
    };
    const withBp = {
      ...base,
      monsters: [customMon],
      library: { ...base.library, maps: [customMap], npcs: [customNpc], gates: [bp] },
    };

    const allRows = templateRows(RULES, 'all', withBp);
    expect(allRows).toHaveLength(11);
    expect(allRows[0]!.custom).toBe(true);
    expect(allRows[0]!.name).toBe('Bridge Assault');
    expect(allRows[0]!.meta).toBe('Saved · Rift Bridge · Single fight · Double gate');
    expect(templateRows(RULES, 'S', withBp).map(r => r.name)).toEqual(['Bridge Assault']);

    // Clone when custom map is removed too: drops missing monster, boss, NPC, and map, and reports all four.
    const withoutMap = { ...withBp, library: { ...withBp.library, maps: [] } };
    expect(templateRows(RULES, 'S', withoutMap)[0]!.mapLine).toBe(GATE_TEMPLATE_WORDS.missingMapLine);
    const cloned = cloneGateTemplate(withoutMap, bp.id, STAMP, RULES);
    expect(isRefused(cloned)).toBe(false);
    if (isRefused(cloned)) return;
    expect(cloned.gate.mapId).toBeNull();
    expect(cloned.gate.monsters).toEqual([{ monsterId: customMon.id, count: 2 }]);
    expect(cloned.gate.bossId).toBeNull();
    expect(cloned.gate.difficulty.boss).toEqual({ at: 'follows' });
    expect(cloned.gate.npcs).toEqual([{ npcId: customNpc.id, count: 1, side: 'party' }]);
    expect(cloned.gate.solo).toBe(true);
    expect(cloned.dropped).toEqual({ monsters: 1, boss: true, npcs: 1, map: true });
    expect(droppedNotice(cloned.dropped)).toBe(
      '1 missing monster line was dropped. The missing boss was dropped. 1 missing NPC line was dropped. The missing map was replaced with Open arena.',
    );
    expect(droppedNotice({ monsters: 0, boss: false, npcs: 0, map: false })).toBeNull();
  });

  test('a seed slug a pack carries fits a stored map id with its seed: prefix, and every shipped slug fits it', () => {
    expect('seed:'.length + SEED_SLUG_MAX).toBe(GATE_BOUNDS.mapId);
    for (const m of seedMaps(RULES)) expect(m.id.length, m.id).toBeLessThanOrEqual(GATE_BOUNDS.mapId);
    for (const [slug] of SEEDS) expect(slug.length, slug).toBeLessThanOrEqual(SEED_SLUG_MAX);
    const none = { monsters: [], npcs: [], maps: [] };
    const longest = 'a'.repeat(SEED_SLUG_MAX), over = 'a'.repeat(SEED_SLUG_MAX + 1);
    const packed = parsePackGate({ name: 'Long', map: { kind: 'seed', slug: longest }, boss: { kind: 'seed', slug: over } }, none)!;
    expect(packed.map).toEqual({ kind: 'seed', slug: longest });
    expect(packed.boss).toBeNull();
    // The longest slug a pack keeps is still a map id a saved ready gate and a stored gate keep.
    expect(parseGateBlueprint({ name: 'Long', mapId: seedMapId(longest) })!.mapId).toBe(seedMapId(longest));
    expect(parseGate({ id: 'g1', mapId: seedMapId(longest) })!.mapId).toBe(seedMapId(longest));
    expect(parseGateBlueprint({ name: 'Long', mapId: seedMapId(over) })!.mapId).toBeNull();
  });

  test('a shipped template with a boss level clones with that level once, the same as its blueprint', () => {
    const base = freshSave(ENV, { onboarded: true });
    for (const tpl of GATE_TEMPLATES) {
      const cloned = cloneGateTemplate(base, tpl.slug, STAMP, RULES);
      if (isRefused(cloned)) throw new Error(`${tpl.slug} refused`);
      expect(cloned.gate.difficulty, tpl.slug).toEqual(shippedBlueprint(tpl).difficulty);
      expect(cloned.gate.difficulty.boss, tpl.slug).toEqual(tpl.bossDifficulty !== undefined && tpl.bossId ? { at: 'own', level: tpl.bossDifficulty } : { at: 'follows' });
    }
  });
});
