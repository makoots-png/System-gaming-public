// Unit and balance tests for Lane 5: The Ledger's own fight card on Tidewall Cannery Gate.
// Covers the five Ledger monsters, Codex uniqueness, random-spawn exclusion, STARTER_GATE waves and classOffer: false,
// no fight-triggered class offer or cap lift before the pier, existing-save reload, monster auto-play (`autoTurnOf`),
// and driven solo (1p + 2 NPCs) and two-player (2p + 2 NPCs) combat balance.
import { describe, expect, test } from 'bun:test';
import { RULES } from '../src/core/rules.ts';
import { monsterSheetOf, monsterXp, parseMonster, seedMonsters } from '../src/core/registry/monsters.ts';
import type { Monster } from '../src/core/registry/monsters.ts';
import type { Npc } from '../src/core/registry/npcs.ts';
import { codexKey } from '../src/core/bestiary.ts';
import { STARTER_GATE, starterCampaign } from '../src/core/starter.ts';
import { activeGateWave, gateXp, hasGateWaves, transition, waveRoster } from '../src/core/gates/gate.ts';
import { planEncounter, settleEncounter } from '../src/core/gates/pay.ts';
import { partyHeadcount, scaleMonsterForParty } from '../src/core/gates/party-scale.ts';
import { spawnPool } from '../src/core/gates/spawn.ts';
import { freshSave } from '../src/core/save.ts';
import type { Save } from '../src/core/save.ts';
import { isRefused } from '../src/core/save-step.ts';
import { combatantId } from '../src/core/combat/ability-types.ts';
import { statusKey } from '../src/core/combat/effect-ops.ts';
import { reduce as fightReduce } from '../src/core/combat/fight.ts';
import { weightsFor } from '../src/core/combat/fudge.ts';
import { autoTurnOf, isAutoRow, sensible } from '../src/core/combat/policy.ts';
import { hunterRow, monsterRows, npcRows } from '../src/core/combat/rows.ts';
import { tick } from '../src/core/combat/timeline.ts';
import { drawNeeds, seededSource } from '../src/core/draws.ts';
import { seedId } from '../src/core/ids.ts';
import type { FightId } from '../src/core/ids.ts';
import { playFight } from './models/fight-sim.ts';
import type { Policy, SimRow } from './models/fight-sim.ts';
import { act1BareParty, act1SampleParty, act1WaveFoes } from './fixtures/act1.ts';
import { day, dev } from './fixtures/ids.ts';

const AT = '2026-12-02T12:00:00.000Z';
const STAMP = { at: AT, cap: RULES.logCap };
const ENV = { now: new Date(AT), newDeviceId: () => dev('d-l5'), newDeviceToken: () => 'tok-l5-1234567890' };
const MONSTERS = seedMonsters(RULES);
const seed = (slug: string): Monster => {
  const m = MONSTERS.find(x => x.id === seedId<'m'>(slug));
  if (!m) throw new Error(`missing seed monster ${slug}`);
  return m;
};
const sensiblePolicy: Policy = (f, me, _plan, R) => sensible(f, me, R);

const LEDGER_SLUGS = [
  'brine-goblin-scrapper',
  'harpoon-skirmisher',
  'packing-brute',
  'bone-shaman',
  'ledger-goblin-chief',
] as const;

function seededLedgerAllies(): {
  readonly templates: Readonly<Record<'greer' | 'mara' | 'park' | 'sera', Npc>>;
  readonly rows: Readonly<Record<'greer' | 'mara' | 'park' | 'sera', SimRow>>;
} {
  const loaded = starterCampaign(freshSave(ENV, { onboarded: false }), STAMP, RULES, { includePregens: false });
  if (isRefused(loaded)) throw new Error(loaded.why);
  const pick = (name: string, id: string): { npc: Npc; sim: SimRow } => {
    const npc = loaded.library.npcs.find(n => n.name === name);
    if (!npc) throw new Error(`missing seeded Ledger NPC ${name}`);
    const [row] = npcRows(npc, [combatantId(id)], RULES, { side: 'party' });
    return { npc, sim: { row: row!, policy: sensiblePolicy } };
  };
  const greer = pick('Tomas Greer', 'npc-greer');
  const mara = pick('Mara Vance', 'npc-mara');
  const park = pick('Jin-ho Park', 'npc-park');
  const sera = pick('Sera Lin', 'npc-sera');
  return {
    templates: { greer: greer.npc, mara: mara.npc, park: park.npc, sera: sera.npc },
    rows: { greer: greer.sim, mara: mara.sim, park: park.sim, sera: sera.sim },
  };
}

describe('Ledger cannery monsters in SEEDS', () => {
  test('all five Ledger monsters exist with exact docs/gm/ledger.md names, scripted: true, valid abilities, and clean HP hierarchy', () => {
    const scrapper = seed('brine-goblin-scrapper');
    const harpoon = seed('harpoon-skirmisher');
    const brute = seed('packing-brute');
    const shaman = seed('bone-shaman');
    const chief = seed('ledger-goblin-chief');

    expect([scrapper.name, harpoon.name, brute.name, shaman.name, chief.name]).toEqual([
      'Brine Goblin Scrapper',
      'Harpoon Skirmisher',
      'Packing Brute',
      'Bone Shaman',
      'Goblin Chief',
    ]);

    for (const m of [scrapper, harpoon, brute, shaman, chief]) {
      expect(m.rank, m.name).toBe('E');
      expect(m.type, m.name).toBe('Humanoid');
      expect(m.scripted, m.name).toBe(true);
      expect(m.extractable, m.name).toBe(true);
      const { id: _id, ...rest } = m;
      expect(parseMonster(JSON.parse(JSON.stringify(m)))).toEqual(rest);
    }

    expect([scrapper.archetype, scrapper.kind, scrapper.abilities.length]).toEqual(['brute', 'normal', 0]);

    expect([harpoon.archetype, harpoon.kind]).toEqual(['skirmisher', 'normal']);
    expect(harpoon.abilities.map(a => a.name)).toEqual(['Barbed Harpoon']);
    expect(harpoon.abilities[0]!.ops).toEqual([
      { op: 'applyStatus', key: statusKey('slowed'), def: RULES.conditions.slowed, duration: tick(RULES.fight.round) },
    ]);

    expect([brute.archetype, brute.kind, brute.tweak.traits]).toEqual(['brute', 'normal', ['slow']]);
    expect(brute.abilities.map(a => [a.name, a.kind, a.cost.time])).toEqual([['Packing Slam', 'strike', RULES.fight.cost.heavy]]);

    expect([shaman.archetype, shaman.kind]).toEqual(['caster', 'normal']);
    expect(shaman.abilities.map(a => a.name)).toEqual(['Bone Hex']);
    expect(shaman.abilities[0]!.ops).toEqual([
      { op: 'applyStatus', key: statusKey('frightened'), def: RULES.conditions.frightened, duration: tick(RULES.fight.round) },
    ]);

    expect([chief.archetype, chief.kind]).toEqual(['brute', 'boss']);
    expect(chief.abilities.map(a => [a.name, a.kind, a.cost.time])).toEqual([['Heavy Cleave', 'strike', RULES.fight.cost.heavy]]);

    // Readable Bestiary HP hierarchy: Scrapper < Bone Shaman <= Harpoon Skirmisher < Packing Brute < Goblin Chief.
    const hp = (m: Monster) => monsterSheetOf(m, RULES).hpMax;
    expect(hp(scrapper)).toBeLessThan(hp(shaman));
    expect(hp(shaman)).toBeLessThanOrEqual(hp(harpoon));
    expect(hp(harpoon)).toBeLessThan(hp(brute));
    expect(hp(brute)).toBeLessThan(hp(chief));
  });

  test('no two seeds share a Codex key or name, and Ledger seeds stay out of random E-rank spawns', () => {
    const codexKeys = MONSTERS.map(m => codexKey(m.name, m.rank));
    expect(new Set(codexKeys).size).toBe(MONSTERS.length);
    const names = MONSTERS.map(m => m.name.toLowerCase());
    expect(new Set(names).size).toBe(MONSTERS.length);

    // Legacy Empty Seat Goblin Chief keeps its slug and distinct name so Codex unlocks never leak Empty Seat lore.
    expect(seed('goblin-chief').name).toBe('Goblin Chief (Empty Seat)');
    expect(seed('ledger-goblin-chief').name).toBe('Goblin Chief');
    expect(seed('ledger-goblin-chief').desc.toLowerCase()).not.toContain('empty space');

    const pool = spawnPool(MONSTERS.map(m => ({ ...m, boss: m.kind === 'boss' })), 'E');
    expect(pool.regulars.sort()).toEqual(['seed:giant-centipede', 'seed:goblin', 'seed:goblin-shaman']);
    expect(pool.bosses).toEqual([]);
    for (const slug of LEDGER_SLUGS) {
      expect(pool.regulars).not.toContain(seedId<'m'>(slug));
      expect(pool.bosses).not.toContain(seedId<'m'>(slug));
    }
  });
});

describe('Tidewall Cannery Gate Ledger fight card and no class offer before pier', () => {
  test('Wave 1 is Brine Dock Skirmish, Wave 2 is Packing Floor with Goblin Chief boss, and classOffer is false', () => {
    const base = freshSave(ENV, { onboarded: true });
    const loaded = starterCampaign(base, STAMP, RULES);
    expect(isRefused(loaded)).toBe(false);
    if (isRefused(loaded)) return;

    const gate = loaded.gates.find(g => g.name === STARTER_GATE.name)!;
    expect(gate.classOffer).toBe(false);
    expect(STARTER_GATE.classOffer).toBe(false);
    expect(gate.bossId).toBe(seedId<'m'>('ledger-goblin-chief'));
    expect(hasGateWaves(gate)).toBe(true);
    expect(activeGateWave(gate)).toBe(1);

    expect(waveRoster(gate, 1)).toEqual({
      monsters: [
        { monsterId: seedId<'m'>('brine-goblin-scrapper'), count: 3, wave: 1 },
        { monsterId: seedId<'m'>('harpoon-skirmisher'), count: 1, wave: 1 },
      ],
      bossId: null,
      npcs: [],
    });
    expect(waveRoster(gate, 2)).toEqual({
      monsters: [
        { monsterId: seedId<'m'>('brine-goblin-scrapper'), count: 2, wave: 2 },
        { monsterId: seedId<'m'>('packing-brute'), count: 1, wave: 2 },
        { monsterId: seedId<'m'>('bone-shaman'), count: 1, wave: 2 },
      ],
      bossId: seedId<'m'>('ledger-goblin-chief'),
      npcs: [],
    });

    const xpLookup = (id: string) => {
      const m = MONSTERS.find(x => x.id === id);
      return m ? monsterXp(m, RULES) : 0;
    };
    expect(gateXp(gate, xpLookup)).toBe(693);
  });

  test('settling Wave 1 advances preselected wave to 2, and settling Wave 2 with Goblin Chief down triggers no class offer or cap lift', () => {
    const base = freshSave(ENV, { onboarded: false });
    const s0 = starterCampaign(base, STAMP, RULES);
    if (isRefused(s0)) throw new Error(s0.why);
    const gate = s0.gates.find(g => g.name === STARTER_GATE.name)!;
    const h0 = s0.hunters[0]!;
    expect(s0.hunters.every(h => h.capDisplay === 'E')).toBe(true);
    const ctx = { rules: RULES };
    const scrapper = seed('brine-goblin-scrapper');
    const chief = seed('ledger-goblin-chief');

    // Wave 1 settle: bossFell stays false, activeGateWave moves to 2, no offerClasses, Cap: 9 stays.
    const f1Add = fightReduce(null, { type: 'add', fightId: 'f1' as FightId, rows: [hunterRow(h0, combatantId('h1'), RULES), ...monsterRows(scrapper, [combatantId('m1')], RULES)], openings: [] }, ctx).fight!;
    const f1Start = fightReduce(f1Add, { type: 'start', openings: [{ id: combatantId('h1'), d20: 15, tie: 0 }, { id: combatantId('m1'), d20: 5, tie: 0 }] }, ctx).fight!;
    const f1End = fightReduce(f1Start, { type: 'end' }, ctx).fight!;
    if (f1End.phase !== 'ended') throw new Error('expected ended fight');
    const f1Ended = { ...f1End, summary: { ...f1End.summary, down: [combatantId('m1')] } };
    const sWithF1: Save = { ...s0, fight: f1Ended, fightRefs: { gate: gate.id, monsters: { [combatantId('m1')]: scrapper.id } } };
    const plan1 = planEncounter(f1Ended, gate.id, sWithF1, RULES.gateParty, id => monsterXp(MONSTERS.find(m => m.id === id)!, RULES));
    const settled1 = settleEncounter(sWithF1, plan1, 'award', { room: null, events: [] }, { at: AT, today: day('2026-12-02'), R: RULES }, { gold: 0, items: [] });
    expect(isRefused(settled1)).toBe(false);
    if (isRefused(settled1)) return;

    const gateAfter1 = settled1.save.gates.find(g => g.id === gate.id)!;
    expect(gateAfter1.bossFell).toBe(false);
    expect(activeGateWave(gateAfter1)).toBe(2);
    expect(settled1.offerClasses).toBeNull();
    expect(settled1.save.classOffer).toBeNull();
    expect(settled1.save.hunters.every(h => h.capDisplay === 'E')).toBe(true);

    // Wave 2 settle with Goblin Chief defeated: bossFell flips true, still no offerClasses and Cap: 9 stays until the pier.
    const f2Add = fightReduce(null, { type: 'add', fightId: 'f2' as FightId, rows: [hunterRow(h0, combatantId('h2'), RULES), ...monsterRows(chief, [combatantId('m2')], RULES)], openings: [] }, ctx).fight!;
    const f2Start = fightReduce(f2Add, { type: 'start', openings: [{ id: combatantId('h2'), d20: 15, tie: 0 }, { id: combatantId('m2'), d20: 5, tie: 0 }] }, ctx).fight!;
    const f2End = fightReduce(f2Start, { type: 'end' }, ctx).fight!;
    if (f2End.phase !== 'ended') throw new Error('expected ended fight');
    const f2Ended = { ...f2End, summary: { ...f2End.summary, down: [combatantId('m2')] } };
    const sWithF2: Save = { ...settled1.save, fight: f2Ended, fightRefs: { gate: gate.id, monsters: { [combatantId('m2')]: chief.id } } };
    const plan2 = planEncounter(f2Ended, gate.id, sWithF2, RULES.gateParty, id => monsterXp(MONSTERS.find(m => m.id === id)!, RULES));
    const settled2 = settleEncounter(sWithF2, plan2, 'award', { room: null, events: [] }, { at: AT, today: day('2026-12-02'), R: RULES }, { gold: 0, items: [] });
    expect(isRefused(settled2)).toBe(false);
    if (isRefused(settled2)) return;

    const gateAfter2 = settled2.save.gates.find(g => g.id === gate.id)!;
    expect(gateAfter2.bossFell).toBe(true);
    expect(settled2.offerClasses).toBeNull();
    expect(settled2.save.classOffer).toBeNull();
    expect(settled2.save.hunters.every(h => h.capDisplay === 'E')).toBe(true);
  });

  test('existing saves holding an old Tidewall gate stay untouched until closed, then starter reload adds the new Ledger card', () => {
    const base = freshSave(ENV, { onboarded: true });
    const loaded = starterCampaign(base, STAMP, RULES);
    if (isRefused(loaded)) throw new Error(loaded.why);

    // Simulate a legacy save holding the old Head Usher Tidewall gate.
    const legacySave: Save = {
      ...loaded,
      gates: loaded.gates.map(g => ({
        ...g,
        classOffer: true,
        bossId: seedId<'m'>('head-usher'),
        monsters: [{ monsterId: seedId<'m'>('goblin'), count: 1, wave: 1 }, { monsterId: seedId<'m'>('usher'), count: 2, wave: 2 }],
      })),
    };
    // While detected, starterCampaign refuses with 'already' and leaves the legacy gate untouched.
    expect(starterCampaign(legacySave, STAMP, RULES, { includePregens: false })).toEqual({ ok: false, why: 'already' });

    // Closing the legacy gate lets Load starter campaign add the fresh Ledger Tidewall gate beside it.
    const closedLegacy: Save = { ...legacySave, gates: legacySave.gates.map(g => transition(g, { type: 'close' })) };
    const reloaded = starterCampaign(closedLegacy, STAMP, RULES, { includePregens: false });
    expect(isRefused(reloaded)).toBe(false);
    if (isRefused(reloaded)) return;

    expect(reloaded.gates).toHaveLength(2);
    const fresh = reloaded.gates.find(g => g.status === 'detected')!;
    expect(fresh.name).toBe(STARTER_GATE.name);
    expect(fresh.classOffer).toBe(false);
    expect(fresh.bossId).toBe(seedId<'m'>('ledger-goblin-chief'));
    expect(waveRoster(fresh, 1).monsters).toHaveLength(2);
    expect(waveRoster(fresh, 2).monsters).toHaveLength(3);
  });
});

describe('Ledger monsters work with monster auto-play and scale cleanly for solo and two-player runs', () => {
  test('every Ledger monster is an auto row and produces a legal reducer command via autoTurnOf', () => {
    const base = freshSave(ENV, { onboarded: true });
    const loaded = starterCampaign(base, STAMP, RULES);
    if (isRefused(loaded)) throw new Error(loaded.why);
    const h = loaded.hunters[0]!;
    const ctx = { rules: RULES };

    for (const slug of LEDGER_SLUGS) {
      const m = seed(slug);
      const [mRow] = monsterRows(m, [combatantId('foe-1')], RULES);
      const hRow = hunterRow(h, combatantId('hero-1'), RULES);
      const added = fightReduce(null, { type: 'add', fightId: `f-${slug}` as FightId, rows: [hRow, mRow!], openings: [] }, ctx).fight!;
      // Give the monster the higher opening roll so its turn is first.
      const started = fightReduce(added, {
        type: 'start',
        openings: [{ id: combatantId('hero-1'), d20: 1, tie: 0 }, { id: combatantId('foe-1'), d20: 20, tie: 0 }],
      }, ctx).fight!;
      if (started.phase !== 'running') throw new Error(`expected running fight for ${slug}`);
      const cur = started.rows.find(r => r.id === started.currentId)!;
      expect(cur.id, slug).toBe(combatantId('foe-1'));
      expect(isAutoRow(cur), slug).toBe(true);

      const turn = autoTurnOf(started, cur.id, RULES);
      expect(turn.kind, `${slug} autoTurnOf`).not.toBe('refused');
      if (turn.kind === 'refused') continue;
      const cmd = turn.kind === 'ready'
        ? turn.command
        : turn.command(drawNeeds(turn.needs, seededSource(7).random, weightsFor(started, cur.id, turn.needs)));
      const stepped = fightReduce(started, cmd, ctx);
      const refused = stepped.effects.find(e => e.type === 'refused');
      expect(refused, `${slug} command accepted by reducer`).toBeUndefined();
    }
  });

  test('party scaling adjusts Tidewall foes smoothly between solo (1p + 2 NPCs = 1.4) and two players (2p + 2 NPCs = 2.4)', () => {
    const { rows: { greer, mara } } = seededLedgerAllies();
    const soloParty = [...act1BareParty(1, 1), greer, mara];
    const duoParty = [...act1BareParty(2, 1), greer, mara];
    const hSolo = partyHeadcount(soloParty.map(s => s.row), RULES);
    const hDuo = partyHeadcount(duoParty.map(s => s.row), RULES);
    expect(hSolo).toBe(1.4);
    expect(hDuo).toBe(2.4);

    const gate = { difficulty: STARTER_GATE.difficulty };
    const scrapper = seed('brine-goblin-scrapper');
    const chief = seed('ledger-goblin-chief');
    const scrapSoloHp = monsterSheetOf(scaleMonsterForParty(scrapper, gate, 'pack', hSolo, RULES), RULES).hpMax;
    const scrapDuoHp = monsterSheetOf(scaleMonsterForParty(scrapper, gate, 'pack', hDuo, RULES), RULES).hpMax;
    const chiefSoloHp = monsterSheetOf(scaleMonsterForParty(chief, gate, 'boss', hSolo, RULES), RULES).hpMax;
    const chiefDuoHp = monsterSheetOf(scaleMonsterForParty(chief, gate, 'boss', hDuo, RULES), RULES).hpMax;
    expect(scrapSoloHp).toBeLessThan(scrapDuoHp);
    expect(chiefSoloHp).toBeLessThan(chiefDuoHp);
  });

  test('driven solo (1p + 2 NPCs) and two-player (2p + 2 NPCs) Ledger Wave 1 and Wave 2 fights clear cleanly with zero caps', () => {
    const RUNS = 40;
    const supW = RULES.fight.partyScale.allyWeight.support;
    const { templates, rows: { greer, mara, park, sera } } = seededLedgerAllies();
    expect(templates.mara.abilities.map(a => a.name)).toContain('Shield Wall');
    expect(templates.sera.archetype).toBe('caster');
    expect(templates.sera.abilities.map(a => a.name)).toContain('Mending Aura');
    expect(mara.row.abilities.map(a => a.name)).toContain('Shield Wall');
    expect(sera.row.abilities.map(a => a.name)).toContain('Mending Aura');

    const scenarios: readonly {
      readonly name: string;
      readonly rows: () => SimRow[];
      readonly npcIds: ReadonlySet<string>;
      readonly minWin: number;
      readonly maxPlayerDeaths: number;
    }[] = [
      {
        name: 'Solo Wave 1 (1p + Greer + Mara)',
        rows: () => [...act1BareParty(1, 1), greer, mara, ...act1WaveFoes(1, 1 + 2 * supW)],
        npcIds: new Set(['npc-greer', 'npc-mara']),
        minWin: 0.95,
        maxPlayerDeaths: 0.10,
      },
      {
        name: 'Solo Wave 2 (1p + Park + Sera)',
        rows: () => [...act1BareParty(1, 2), park, sera, ...act1WaveFoes(2, 1 + 2 * supW)],
        npcIds: new Set(['npc-park', 'npc-sera']),
        minWin: 0.95,
        maxPlayerDeaths: 0.15,
      },
      {
        name: '2-player Wave 1 (2p + Greer + Mara)',
        rows: () => [...act1BareParty(2, 1), greer, mara, ...act1WaveFoes(1, 2 + 2 * supW)],
        npcIds: new Set(['npc-greer', 'npc-mara']),
        minWin: 0.95,
        maxPlayerDeaths: 0.10,
      },
      {
        name: '2-player Wave 2 (2p + Park + Sera)',
        rows: () => [...act1BareParty(2, 2), park, sera, ...act1WaveFoes(2, 2 + 2 * supW)],
        npcIds: new Set(['npc-park', 'npc-sera']),
        minWin: 0.95,
        maxPlayerDeaths: 0.15,
      },
      {
        name: '2-player Sample Wave 1 (2p + Greer + Mara)',
        rows: () => [...act1SampleParty(2, 1), greer, mara, ...act1WaveFoes(1, 2 + 2 * supW)],
        npcIds: new Set(['npc-greer', 'npc-mara']),
        minWin: 0.95,
        maxPlayerDeaths: 0.10,
      },
      {
        name: '2-player Sample Wave 2 (2p + Park + Sera)',
        rows: () => [...act1SampleParty(2, 2), park, sera, ...act1WaveFoes(2, 2 + 2 * supW)],
        npcIds: new Set(['npc-park', 'npc-sera']),
        minWin: 0.95,
        maxPlayerDeaths: 0.15,
      },
    ];

    for (const sc of scenarios) {
      const rows = sc.rows();
      let wins = 0, pDeaths = 0, capped = 0, rounds = 0;
      for (let s = 1; s <= RUNS; s++) {
        const r = playFight({ rows, tallyDamage: false }, s);
        if (r.winner === 'party') wins++;
        if (r.dead.some(d => !sc.npcIds.has(d))) pDeaths++;
        if (r.capped) capped++;
        rounds += r.rounds;
      }
      expect(capped, `${sc.name} capped`).toBe(0);
      expect(wins / RUNS, `${sc.name} winRate`).toBeGreaterThanOrEqual(sc.minWin);
      expect(pDeaths / RUNS, `${sc.name} playerDeathRate`).toBeLessThanOrEqual(sc.maxPlayerDeaths);
      expect(rounds / RUNS, `${sc.name} meanRounds`).toBeGreaterThanOrEqual(2);
      expect(rounds / RUNS, `${sc.name} meanRounds`).toBeLessThanOrEqual(12);
    }
  }, 30_000); // the driven sims take about 3.5 s here and over 6 s on the 4-way parallel CI runner
});
