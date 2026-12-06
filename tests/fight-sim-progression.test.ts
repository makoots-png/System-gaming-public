// Difficulty slider (D1..D5), geared progression (G1/G2/G4/G5), Worldbreaker (W1..W3), Act 1 balance, and
// multi-tile footprint simulation (split from tests/fight-sim.test.ts along memoization boundaries).
import { describe, expect } from 'bun:test';
import { simTest, workBudget } from './models/sim-budget.ts';
import { RANKS, RULES } from '../src/core/rules.ts';
import type { Rank } from '../src/core/rules.ts';
import { difficultyFactor } from '../src/core/gates/difficulty.ts';
import type { DifficultyLevel } from '../src/core/gates/difficulty.ts';
import { gateFoeScale } from '../src/core/gates/party-scale.ts';
import { abilities, answering, gearedAt, monster, playFight, scripted, withApex } from './models/fight-sim.ts';
import type { FightRecord, Policy, SimRow } from './models/fight-sim.ts';
import { MYTHIC_IDS } from '../src/core/registry/mythics.ts';
import type { MythicScriptId } from '../src/core/registry/mythics.ts';
import { hunterRow } from '../src/core/combat/rows.ts';
import { combatantId } from '../src/core/combat/ability-types.ts';
import type { Archetype as MonsterArchetype } from '../src/core/hunter/derive.ts';
import { freshSave, makeHunter } from '../src/core/save.ts';
import type { StatPoints } from '../src/core/hunter/progress.ts';
import { earnClass } from '../src/core/hunter/classes.ts';
import { refill } from '../src/core/hunter/vitals.ts';
import { hunterSheet } from '../src/core/hunter/sheet.ts';
import { DEFAULT_OFFER_POOL } from '../src/core/hunter/class-offer.ts';
import { jobFocus } from '../src/core/registry/jobs.ts';
import type { UniqueClassName } from '../src/core/registry/jobs.ts';
import { isRefused } from '../src/core/save-step.ts';
import { sensible } from '../src/core/combat/policy.ts';
import { bladefiendPolicy, hemomancerPolicy, rifthunterPolicy } from './fixtures/mythic-hunters.ts';
import { ACT1_AT, act1BareParty, act1SampleParty, act1WaveFoes, advanceHunter, missionPolicy } from './fixtures/act1.ts';
import { dev } from './fixtures/ids.ts';
import {
  MIXED,
  RUNS,
  SCRIPTED,
  anyDead,
  edge,
  fmt,
  gearedPartyOf,
  inside,
  mean,
  once,
  pack,
  party,
  roundsOver,
  runsOf,
  vsPack,
  wins,
  type Row,
} from './models/fight-sim-rows.ts';

// ── gate and boss difficulty slider (the owner, Nov 22, QD row 8; retuned for geared parties, t157u): rows D1 to D5 ──
// Routed through `gateFoeScale` at headcount 3 (pinned to exact 1 / 1) so the difficulty rows certify the real app path.
const vsScaledBoss = (rank: Rank, level: DifficultyLevel, archetype: MonsterArchetype = 'brute') => {
  const rows = once(() => {
    const scale = gateFoeScale('boss', rank, level, 3, RULES, archetype);
    return [...gearedPartyOf(MIXED, rank), monster(rank, archetype, 'boss', 'boss', RULES, [], scale)];
  });
  return (seed: number): FightRecord[] => [playFight({ rows: rows(), tallyDamage: false }, seed)];
};
const vsScaledPack = (rank: Rank, level: DifficultyLevel) => {
  const rows = once(() => {
    const scale = gateFoeScale('normal', rank, level, 3, RULES);
    return [...party(MIXED, rank), ...[1, 2, 3].map(i => monster(rank, 'brute', 'normal', `brute-${i}`, RULES, [], scale))];
  });
  return (seed: number): FightRecord[] => [playFight({ rows: rows(), tallyDamage: false }, seed)];
};
const DIFFICULTY_ROWS: readonly Row[] = [
  ...RANKS.map((rank): Row => ({
    name: `D1 three hunters win 68 to 82% against a difficulty 5 boss at ${rank}`, setup: `mixed v boss d5 ${rank}`, runs: RUNS.quarter,
    measure: () => wins(`mixed v boss d5 ${rank}`, vsScaledBoss(rank, 5), RUNS.quarter), low: 0.68, high: 0.82, lever: 'difficulty.boss[4] and difficulty.rankScale',
  })),
  ...(['E', 'C', 'S'] as const).map((rank): Row => ({
    name: `D2 three hunters win 90 to 99% against a difficulty 1 boss at ${rank}`, setup: `mixed v boss d1 ${rank}`, runs: RUNS.quarter,
    measure: () => wins(`mixed v boss d1 ${rank}`, vsScaledBoss(rank, 1), RUNS.quarter), low: 0.90, high: 0.99, lever: 'difficulty.boss[0] and difficulty.rankScale',
  })),
  ...(['E', 'C', 'S'] as const).map((rank): Row => ({
    name: `D3 three hunters win 1 to 10% against a difficulty 10 boss at ${rank}`, setup: `mixed v boss d10 ${rank}`, runs: RUNS.even,
    measure: () => wins(`mixed v boss d10 ${rank}`, vsScaledBoss(rank, 10), RUNS.even), low: 0.01, high: 0.10, lever: 'difficulty.boss[9], rankScale and rankSpread',
  })),
  { name: 'D4 three hunters win 78 to 92% against a difficulty 3 boss at C', setup: 'mixed v boss d3 C', runs: RUNS.quarter,
    measure: () => wins('mixed v boss d3 C', vsScaledBoss('C', 3), RUNS.quarter), low: 0.78, high: 0.92, lever: 'difficulty.boss[2]' },
  { name: 'D4 three hunters win 39 to 55% against a difficulty 7 boss at C', setup: 'mixed v boss d7 C', runs: RUNS.even,
    measure: () => wins('mixed v boss d7 C', vsScaledBoss('C', 7), RUNS.even), low: 0.39, high: 0.55, lever: 'difficulty.boss[6] and rankSpread.C' },
  { name: 'D4 three hunters win 25 to 41% against a difficulty 8 boss at C', setup: 'mixed v boss d8 C', runs: RUNS.even,
    measure: () => wins('mixed v boss d8 C', vsScaledBoss('C', 8), RUNS.even), low: 0.25, high: 0.41, lever: 'difficulty.boss[7] and rankSpread.C' },
  { name: 'D5 a difficulty 10 pack kills a hunter in at least 20% of fights at C', setup: 'mixed v pack d10 C', runs: RUNS.tenth,
    measure: () => anyDead('mixed v pack d10 C', vsScaledPack('C', 10), RUNS.tenth), low: 0.20, high: 1, lever: 'difficulty.pack[9]' },
];

// ── Worldbreaker, the Strength apex (QD row 32, unit row-32): rows W1 to W3 ──
const worldbreakerParty = (rank: Rank): SimRow[] => party(MIXED, rank).map(s => (s.row.id === 'bruiser' ? withApex(s, 'str', rank) : s));
const gearedWorldbreakerParty = (rank: Rank, R = RULES): SimRow[] => gearedPartyOf(MIXED, rank, R).map(s => (s.row.id === 'bruiser' ? withApex(s, 'str', rank, R) : s));
const vsWorldbreakerPack = (rank: Rank) => {
  const rows = once(() => [...worldbreakerParty(rank), ...pack(rank)]);
  return (seed: number): FightRecord[] => [playFight({ rows: rows(), tallyDamage: false }, seed)];
};
const vsWorldbreakerBossD5 = (rank: Rank) => {
  const rows = once(() => {
    const scale = difficultyFactor('boss', rank, 5, RULES);
    return [...gearedWorldbreakerParty(rank), monster(rank, 'brute', 'boss', 'boss', RULES, [], scale)];
  });
  return (seed: number): FightRecord[] => [playFight({ rows: rows(), tallyDamage: false }, seed)];
};
const vsWorldbreakerScript = (id: MythicScriptId) => {
  const rows = once(() => {
    const partyRows = gearedWorldbreakerParty('S', SCRIPTED).map(s => answering(s.row.id === 'tank' ? { ...s, row: { ...s.row, abilities: [...s.row.abilities, abilities(SCRIPTED).stun] } } : s));
    return [...partyRows, scripted(id, SCRIPTED)];
  });
  return (seed: number): FightRecord[] => [playFight({ rows: rows(), rules: SCRIPTED, tallyDamage: false }, seed)];
};
const WORLDBREAKER_MYTHIC_RUNS = 200;
const WORLDBREAKER_ROWS: readonly Row[] = [
  { name: 'W1 Worldbreaker clears a same-rank pack faster than without it at B', setup: 'worldbreaker v pack B', runs: 2 * RUNS.tenth,
    measure: () => roundsOver(runsOf('mixed v pack B', vsPack(MIXED, 'B'), RUNS.tenth), runsOf('worldbreaker v pack B', vsWorldbreakerPack('B'), RUNS.tenth)),
    low: 0.01, high: 0.5, lever: 'KEYSTONES.apex.str (damage, cooldown)' },
  { name: 'W2 Worldbreaker lifts a party against a difficulty 5 boss inside the apex band (78 to 94%) at B', setup: 'worldbreaker v boss d5 B', runs: RUNS.quarter,
    measure: () => wins('worldbreaker v boss d5 B', vsWorldbreakerBossD5('B'), RUNS.quarter),
    low: 0.78, high: 0.94, lever: 'KEYSTONES.apex.str (damage, stagger share, cooldown)' },
  { name: 'W3 Worldbreaker keeps a party\'s mean win share across mythics inside the apex band (6 to 14%) at S', setup: 'worldbreaker v mythics S', runs: MYTHIC_IDS.length * WORLDBREAKER_MYTHIC_RUNS,
    measure: () => {
      const ms = MYTHIC_IDS.map(id => ({ id, m: wins(`worldbreaker v ${id} S`, vsWorldbreakerScript(id), WORLDBREAKER_MYTHIC_RUNS) }));
      return {
        value: mean(ms.map(x => x.m.value)),
        se: Math.sqrt(ms.reduce((n, x) => n + x.m.se ** 2, 0)) / ms.length,
        note: ms.map(x => `${x.id} ${fmt(x.m.value)}`).join(', '),
      };
    },
    low: 0.06, high: 0.14, lever: 'KEYSTONES.apex.str (damage, stagger share, cooldown)' },
];

// ── six-middle-item party progression (BAL-A, boss-retune t157u): G1, G2, G4, G5 (G3 lives with B1 in fight-sim-mythics.test.ts) ──
const vsPartyAtGearBoss = (rank: Rank, gearRank: Rank | null, level: DifficultyLevel) => {
  const rows = once(() => {
    const scale = difficultyFactor('boss', rank, level, RULES);
    return [...MIXED.map(a => gearedAt(a, rank, gearRank)), monster(rank, 'brute', 'boss', 'boss', RULES, [], scale)];
  });
  return (seed: number): FightRecord[] => [playFight({ rows: rows(), tallyDamage: false }, seed)];
};
const GEARED_RUNS = 200;
const GEARED_PROGRESSION_ROWS: readonly Row[] = [
  ...(['E', 'C', 'S'] as const).map((rank): Row => ({
    name: `G1 three hunters wearing six middle items win 68 to 82% against a difficulty 5 boss at ${rank}`, setup: `mixed v boss d5 ${rank}`, runs: RUNS.quarter,
    measure: () => wins(`mixed v boss d5 ${rank}`, vsScaledBoss(rank, 5), RUNS.quarter), low: 0.68, high: 0.82, lever: 'difficulty.boss[4] and difficulty.rankScale',
  })),
  ...(['E', 'C', 'S'] as const).map((rank): Row => ({
    name: `G2 three hunters wearing six middle items win 1 to 10% against a difficulty 10 boss at ${rank}`, setup: `mixed v boss d10 ${rank}`, runs: RUNS.even,
    measure: () => wins(`mixed v boss d10 ${rank}`, vsScaledBoss(rank, 10), RUNS.even), low: 0.01, high: 0.10, lever: 'difficulty.boss[9], rankScale and rankSpread',
  })),
  { name: 'G4 truly ungeared level 1 starters (0 items) win 30 to 55% against a difficulty 5 boss at E', setup: 'starter-0 v boss d5 E', runs: GEARED_RUNS,
    measure: () => wins('starter-0 v boss d5 E', vsPartyAtGearBoss('E', null, 5), GEARED_RUNS), low: 0.30, high: 0.55, lever: 'difficulty.boss[4] and difficulty.rankScale.E' },
  ...([['C', 'D', 0.20, 0.55], ['S', 'A', 0.25, 0.60]] as const).map(([rank, prev, low, high]): Row => ({
    name: `G4 freshly promoted hunters wearing six ${prev} items win ${Math.round(low * 100)} to ${Math.round(high * 100)}% against a difficulty 5 boss at ${rank}`, setup: `prev6 v boss d5 ${rank}`, runs: GEARED_RUNS,
    measure: () => wins(`prev6 v boss d5 ${rank}`, vsPartyAtGearBoss(rank, prev, 5), GEARED_RUNS), low, high, lever: 'itemBudget.share and difficulty.rankScale',
  })),
  ...(['C', 'S'] as const).flatMap(rank => (['skirmisher', 'caster'] as const).map((arch): Row => ({
    name: `G5 geared hunters win 55 to 90% against a difficulty 5 ${arch} boss at ${rank}`, setup: `geared v ${arch} boss d5 ${rank}`, runs: GEARED_RUNS,
    measure: () => wins(`geared v ${arch} boss d5 ${rank}`, vsScaledBoss(rank, 5, arch), GEARED_RUNS), low: 0.55, high: 0.90, lever: `difficulty.archetypeScale.${arch}`,
  }))),
];

const ROWS: readonly Row[] = [
  ...DIFFICULTY_ROWS,
  ...WORLDBREAKER_ROWS,
  ...GEARED_PROGRESSION_ROWS,
];

describe('difficulty, progression, and Worldbreaker bounds', () => {
  for (const row of ROWS) {
    simTest(row.name, () => {
      const m = row.measure();
      const bound = `${fmt(row.low)} to ${fmt(row.high)}`;
      console.log(`  ${inside(row, m) ? 'in ' : 'OUT'}${edge(row, m)}  ${row.name}: ${fmt(m.value)} (se ${fmt(m.se)}, ${row.runs} runs), bound ${bound}, lever ${row.lever}${m.note ? `; ${m.note}` : ''}`);
      expect(m.value).toBeGreaterThanOrEqual(row.low);
      expect(m.value).toBeLessThanOrEqual(row.high);
    }, row.runs > 1500 ? workBudget(row.runs) : undefined);
  }
});

// ── Act 1 "The Empty Seat" balance simulation (U6): Wave 1 & Wave 2 across 1..6 players, plus Level 3 Mythic/Epic E-rank checks ──
const ACT1_RUNS = 100;

type Act1Summary = { readonly winRate: number; readonly deathRate: number; readonly meanRounds: number; readonly capped: number };
function runAct1Setup(key: string, makeRows: () => SimRow[], runs: number): Act1Summary {
  const rows = once(makeRows);
  const rs = runsOf(key, (seed: number) => [playFight({ rows: rows(), tallyDamage: false }, seed)], runs).map(r => r[0]!);
  return {
    winRate: rs.filter(r => r.winner === 'party').length / runs,
    deathRate: rs.filter(r => r.dead.length > 0).length / runs,
    meanRounds: mean(rs.map(r => r.rounds)),
    capped: rs.filter(r => r.capped).length,
  };
}

/** Builds a real Level 3 E-rank hunter holding 0-node offered unique class `cls` through `earnClass` + `hunterRow`. */
function buildLevel3ClassRow(cls: UniqueClassName, id: string): SimRow {
  const env = { now: new Date(ACT1_AT), newDeviceId: () => dev('d-l3'), newDeviceToken: () => 'tok-l3-1234567890' };
  const s = freshSave(env, { onboarded: true });
  const made = makeHunter({ seq: 500, settings: s.settings }, cls, RULES, new Date(ACT1_AT));
  const statsByClass: Partial<Record<UniqueClassName, StatPoints>> = {
    Hemomancer: { pow: 10, vit: 8 },
    Bladefiend: { str: 10, agi: 8 },
    Rifthunter: { ins: 10, ctl: 8 },
    Seraph: { pre: 10, dis: 8 },
    Ironclad: { vit: 10, dis: 8 },
    Stormcaller: { pow: 10, agi: 8 },
  };
  const focus = jobFocus(cls);
  const derivedStats: StatPoints = focus
    ? { [focus.main]: 10, ...(focus.second ? { [focus.second]: 8 } : {}) }
    : { str: 10, vit: 8 };
  const level3 = advanceHunter(made.hunter, 3, statsByClass[cls] ?? derivedStats);
  const earned = earnClass(level3, cls, { at: ACT1_AT, R: RULES });
  if (isRefused(earned)) throw new Error(`earnClass(${cls}) refused: ${earned.why}`);
  const filled = { ...earned, ...refill(earned, hunterSheet(earned, RULES).sheet) };
  const policyByClass: Partial<Record<UniqueClassName, Policy>> = {
    Hemomancer: hemomancerPolicy,
    Bladefiend: bladefiendPolicy,
    Rifthunter: rifthunterPolicy,
  };
  return { row: hunterRow(filled, combatantId(id), RULES), policy: policyByClass[cls] ?? missionPolicy };
}

const ACT1_STEP_BUDGET = workBudget(ACT1_RUNS, ACT1_RUNS * 250);

describe('Act 1 "The Empty Seat" Wave 1 and Wave 2 balance (1 to 6 players, sample and bare + 2 potions)', () => {
  for (const kind of ['sample', 'bare'] as const) {
    for (const wave of [1, 2] as const) {
      const level = wave;
      for (const players of [1, 2, 3, 4, 5, 6] as const) {
        simTest(`Act 1 Wave ${wave} (${kind}, ${players}p, Lv.${level}) runs cleanly`, () => {
          const partyRows = () => (kind === 'sample' ? act1SampleParty(players, level) : act1BareParty(players, level));
          const res = runAct1Setup(`act1-w${wave}-${kind}-${players}p`, () => [...partyRows(), ...act1WaveFoes(wave, players)], ACT1_RUNS);
          console.log(`  [Act 1 W${wave} ${kind.padEnd(6)} ${players}p Lv.${level}] win=${(res.winRate * 100).toFixed(1)}%, deaths=${(res.deathRate * 100).toFixed(1)}%, rounds=${res.meanRounds.toFixed(1)}, capped=${res.capped}`);
          expect(res.capped).toBe(0);
          expect(res.meanRounds).toBeGreaterThanOrEqual(1);
          expect(res.meanRounds).toBeLessThanOrEqual(25);
          if (wave === 1 && players === 1) {
            expect(res.winRate).toBeGreaterThanOrEqual(kind === 'sample' ? 0.90 : 0.55);
          }
          if (wave === 1 && players >= 2) {
            expect(res.winRate).toBeGreaterThanOrEqual(0.95);
            expect(res.deathRate).toBeLessThanOrEqual(0.45);
          }
          if (wave === 1 && players === 4) {
            expect(res.deathRate).toBeLessThanOrEqual(kind === 'sample' ? 0.20 : 0.30);
          }
          if (wave === 2) {
            expect(res.winRate).toBeGreaterThanOrEqual(0.90);
            if (players === 4) expect(res.deathRate).toBeLessThanOrEqual(0.25);
          }
        }, ACT1_STEP_BUDGET);
      }
    }
  }
});

describe('Act 1 Level 3 Mythic and Epic E-rank checks (0 tree nodes)', () => {
  for (const cls of DEFAULT_OFFER_POOL) {
    simTest(`Level 3 ${cls} (0 nodes) with E-rank allies clears an E-rank pack cleanly`, () => {
      const makeRows = () => [
        buildLevel3ClassRow(cls, cls.toLowerCase()),
        ...act1SampleParty(2, 2).map((s, i) => ({ ...s, row: { ...s.row, id: combatantId(`ally-${i + 1}`) } })),
        ...pack('E'),
      ];
      const res = runAct1Setup(`act1-l3-${cls}-pack`, makeRows, ACT1_RUNS);
      console.log(`  [Act 1 Lv.3 ${cls.padEnd(11)} + 2 allies vs E pack] win=${(res.winRate * 100).toFixed(1)}%, deaths=${(res.deathRate * 100).toFixed(1)}%, rounds=${res.meanRounds.toFixed(1)}, capped=${res.capped}`);
      expect(res.capped).toBe(0);
      expect(res.winRate).toBeGreaterThanOrEqual(0.95);
      expect(res.meanRounds).toBeGreaterThanOrEqual(1);
      expect(res.meanRounds).toBeLessThanOrEqual(15);
    }, ACT1_STEP_BUDGET);
  }

  simTest('Level 3 party (3 Mythics + 1 Epic, 0 nodes) clears an E-rank pack and difficulty-5 E-rank boss cleanly', () => {
    const party4 = () => [
      buildLevel3ClassRow('Hemomancer', 'hemo'),
      buildLevel3ClassRow('Bladefiend', 'blade'),
      buildLevel3ClassRow('Rifthunter', 'rift'),
      buildLevel3ClassRow('Seraph', 'seraph'),
    ];
    const packRes = runAct1Setup('act1-l3-party4-epack', () => [...party4(), ...pack('E')], ACT1_RUNS);
    const bossD5Scale = difficultyFactor('boss', 'E', 5, RULES);
    const bossD5Res = runAct1Setup('act1-l3-party4-eboss-d5', () => [...party4(), monster('E', 'brute', 'boss', 'boss-d5', RULES, [], bossD5Scale)], ACT1_RUNS);
    const bossD10Scale = difficultyFactor('boss', 'E', 10, RULES);
    const bossD10Res = runAct1Setup('act1-l3-party4-eboss-d10', () => [...party4(), monster('E', 'brute', 'boss', 'boss-d10', RULES, [], bossD10Scale)], ACT1_RUNS);
    console.log(`  [Act 1 Lv.3 3M+1E vs E pack]      win=${(packRes.winRate * 100).toFixed(1)}%, deaths=${(packRes.deathRate * 100).toFixed(1)}%, rounds=${packRes.meanRounds.toFixed(1)}, capped=${packRes.capped}`);
    console.log(`  [Act 1 Lv.3 3M+1E vs E boss d5]   win=${(bossD5Res.winRate * 100).toFixed(1)}%, deaths=${(bossD5Res.deathRate * 100).toFixed(1)}%, rounds=${bossD5Res.meanRounds.toFixed(1)}, capped=${bossD5Res.capped}`);
    console.log(`  [Act 1 Lv.3 3M+1E vs E boss d10]  win=${(bossD10Res.winRate * 100).toFixed(1)}%, deaths=${(bossD10Res.deathRate * 100).toFixed(1)}%, rounds=${bossD10Res.meanRounds.toFixed(1)}, capped=${bossD10Res.capped}`);
    expect(packRes.capped).toBe(0);
    expect(bossD5Res.capped).toBe(0);
    expect(bossD10Res.capped).toBe(0);
    expect(packRes.winRate).toBeGreaterThanOrEqual(0.95);
    expect(bossD5Res.winRate).toBeGreaterThanOrEqual(0.9);
  }, workBudget(3 * ACT1_RUNS, 3 * ACT1_RUNS * 250));
});

describe('multi-tile footprint fight simulation (unit 8a-3)', () => {
  simTest('party vs a 2x2 brute and vs the same sheet at 1x1 completes cleanly without stalling', () => {
    const runs = 100;
    const playSensible: Policy = (f, me, _plan, R) => sensible(f, me, R);
    const asSensible = (s: SimRow): SimRow => ({ ...s, policy: playSensible });
    const base = asSensible(monster('C', 'brute', 'boss', 'brute-1x1'));
    const big: SimRow = { ...base, row: { ...base.row, id: combatantId('brute-2x2'), foot: { w: 2, h: 2 } } };
    const trio = () => party(MIXED, 'C').map(asSensible);
    const one = runAct1Setup('foot-mixed-c-1x1', () => [...trio(), base], runs);
    const two = runAct1Setup('foot-mixed-c-2x2', () => [...trio(), big], runs);
    console.log(`  [Footprint C mixed vs 1x1 brute] win=${(one.winRate * 100).toFixed(1)}%, deaths=${(one.deathRate * 100).toFixed(1)}%, rounds=${one.meanRounds.toFixed(1)}, capped=${one.capped}`);
    console.log(`  [Footprint C mixed vs 2x2 brute] win=${(two.winRate * 100).toFixed(1)}%, deaths=${(two.deathRate * 100).toFixed(1)}%, rounds=${two.meanRounds.toFixed(1)}, capped=${two.capped}`);
    expect(one.capped).toBe(0);
    expect(two.capped).toBe(0);
    expect(one.winRate).toBeGreaterThanOrEqual(0.85);
    expect(two.winRate).toBeGreaterThanOrEqual(0.85);
    expect(two.meanRounds).toBeGreaterThanOrEqual(1);
    expect(two.meanRounds).toBeLessThanOrEqual(20);
  // Measured (unit 8a-3): 200 fights, 5,123 steps, 33 maxFightSteps (budget = measured * 1.5).
  }, { maxFights: 300, maxSteps: 7_685, maxFightSteps: 50 });
});
