// Penetration/control (P1..P3), heavy armor bulk (R3), weapon duty (WD1..WD2), Grievous Wounds (GW1),
// Crimson Vessels (CV1), and kiting (K1/K1t) balance simulation rows, split from tests/fight-sim.test.ts
// along memoization boundaries so `spendRuns` caches stay shared inside one worker.
import { describe, expect } from 'bun:test';
import { simTest, workBudget } from './models/sim-budget.ts';
import { RULES } from '../src/core/rules.ts';
import type { Rank } from '../src/core/rules.ts';
import { difficultyFactor } from '../src/core/gates/difficulty.ts';
import { SIM_RANKS, abilities, controlPolicy, geared, hunter, kiting, monster, playFight, spending, weaponOrStat } from './models/fight-sim.ts';
import type { Archetype, FightRecord, PenBuild, PenSpend, SimRow } from './models/fight-sim.ts';
import { piece, weaponWeight } from '../src/core/registry/items.ts';
import type { ArmorSlot } from '../src/core/registry/items.ts';
import { kitGear } from '../src/core/hunter/derive.ts';
import type { GearPiece } from '../src/core/hunter/derive.ts';
import { modified, statusKey } from '../src/core/combat/effect-ops.ts';
import type { Status } from '../src/core/combat/effect-ops.ts';
import { tick } from '../src/core/combat/timeline.ts';
import { BUILT_IN_STATUSES } from '../src/core/registry/statuses.ts';
import { HEMO_VESSELS_12, buildCRankHemomancerRow } from './fixtures/mythic-hunters.ts';
import {
  MIXED,
  OPENINGS,
  RUNS,
  START,
  at,
  avg,
  edge,
  fmt,
  foe,
  inside,
  mean,
  once,
  pack,
  party,
  ratio,
  rounds,
  roundsOver,
  runsOf,
  share,
  wins,
  type Measure,
  type Row,
} from './models/fight-sim-rows.ts';

// ── penetration and control against a boss tough by its body (balance plan section 9, rows P1 to P3) ──
type PenFight = 'pack' | 'casterPack' | 'boss' | 'warded';
const PEN_FOES: { readonly [F in PenFight]: (rank: Rank) => SimRow[] } = {
  pack,
  casterPack: rank => [1, 2, 3].map(i => monster(rank, 'caster', 'normal', `caster-${i}`)),
  boss: rank => [monster(rank, 'brute', 'boss', 'boss')],
  warded: rank => [monster(rank, 'caster', 'boss', 'boss', RULES, ['warded'])],
};
const PEN_RUNS: { readonly [F in PenFight]: number } = { pack: RUNS.tenth, casterPack: RUNS.tenth, boss: RUNS.quarter, warded: RUNS.quarter };
const PAIRS: readonly (readonly [PenBuild, string, PenFight, string, PenFight, string])[] = [
  ['bruiser', 'armor', 'boss', 'boss', 'pack', 'pack'],
  ['cannon', 'magic', 'warded', 'warded caster boss', 'casterPack', 'caster pack'],
];
/** The mixed party with `who` spending one item of its tier's middle budget `spend`'s way and the other build on its main stat. */
const spendKey = (who: PenBuild, spend: PenSpend, fight: PenFight, rank: Rank): string => `spend ${spend === 'main' ? 'main' : `${who} ${spend}`} v ${fight} ${rank}`;
const spendRuns = (who: PenBuild, spend: PenSpend, fight: PenFight, rank: Rank): FightRecord[][] => {
  const rows = once(() => [hunter('tank', rank), spending('bruiser', rank, who === 'bruiser' ? spend : 'main'), spending('cannon', rank, who === 'cannon' ? spend : 'main'), ...PEN_FOES[fight](rank)]);
  return runsOf(spendKey(who, spend, fight, rank), (seed: number) => [playFight({ rows: rows(), tallyDamage: false }, seed)], PEN_RUNS[fight]);
};
/** How much faster the quicker penetration clears than the main stat: the main stat's rounds over the variant's, the larger. */
const fasterThanMain = (who: PenBuild, fight: PenFight, rank: Rank): Measure => {
  const roundsOfSpend = (spend: PenSpend): Measure => avg(spendRuns(who, spend, fight, rank).map(r => r[0]!.rounds));
  const main = roundsOfSpend('main'), [pct, flat] = [ratio(main, roundsOfSpend('percent')), ratio(main, roundsOfSpend('flat'))];
  return { ...(pct.value >= flat.value ? pct : flat), note: `main over percent ${fmt(pct.value)}, over flat ${fmt(flat.value)}` };
};
/** The mixed party whose tank holds a control (a stun of a round, `abilities().stun`) and uses it (`controlPolicy`), against a boss. */
const vsBossControlled = (rank: Rank) => {
  const rows = once(() => {
    const [tank, bruiser, cannon] = party(MIXED, rank);
    return [{ row: { ...tank!.row, abilities: [...tank!.row.abilities, abilities().stun] }, policy: controlPolicy }, bruiser!, cannon!, monster(rank, 'brute', 'boss', 'boss')];
  });
  return (seed: number): FightRecord[] => [playFight({ rows: rows(), tallyDamage: false }, seed)];
};
const PEN_LEVER = 'itemBudget.penFoe, fight.penMax, the kinds\' armor and resist';
const PEN_ROWS: readonly Row[] = (['C', 'S'] as const).flatMap(rank => [
  ...PAIRS.flatMap(([who, pair, boss, bossWords, packFight, packWords]): Row[] => [
    { name: `against a same-rank ${bossWords} the ${who}'s ${pair} penetration clears in fewer rounds as percent than as flat at ${rank}`, setup: spendKey(who, 'flat', boss, rank), runs: 2 * PEN_RUNS[boss],
      measure: () => roundsOver(spendRuns(who, 'flat', boss, rank), spendRuns(who, 'percent', boss, rank)), low: 0, high: Infinity, lever: PEN_LEVER },
    { name: `against a same-rank ${packWords} the ${who}'s ${pair} penetration clears in fewer rounds as flat than as percent at ${rank}`, setup: spendKey(who, 'flat', packFight, rank), runs: 2 * PEN_RUNS[packFight],
      measure: () => roundsOver(spendRuns(who, 'percent', packFight, rank), spendRuns(who, 'flat', packFight, rank)), low: 0, high: Infinity, lever: PEN_LEVER },
    ...([[packFight, packWords], [boss, bossWords]] as const).map(([fight, words]): Row => ({
      name: `neither penetration of the ${who} clears a same-rank ${words} more than 25% faster than its main stat at ${rank}`, setup: spendKey(who, 'main', fight, rank), runs: 3 * PEN_RUNS[fight],
      measure: () => fasterThanMain(who, fight, rank), low: 0, high: 1.25, lever: PEN_LEVER,
    })),
  ]),
  { name: `the party's control takes 10 to 35% of a same-rank boss's turns, stagger counted apart, at ${rank}`, setup: `control v boss ${rank}`, runs: RUNS.quarter,
    measure: () => {
      const rs = runsOf(`control v boss ${rank}`, vsBossControlled(rank), RUNS.quarter).map(r => r[0]!);
      const stuns = rs.reduce((n, r) => n + (r.tally.tank!.acts.stun ?? 0), 0), held = rs.reduce((n, r) => n + (r.held.boss ?? 0), 0);
      return { ...avg(rs.map(r => (r.held.boss ?? 0) / r.ticks)), note: `${fmt(stuns / rs.length)} stuns a fight, each holding ${fmt(held / stuns / RULES.fight.round)} rounds, ${fmt(mean(rs.map(r => r.rounds)))} rounds` };
    }, low: 0.1, high: 0.35, lever: 'the party\'s control (abilities().stun) and Tenacity' },
]);

// ── heavy armor bulk with a 1d8 weapon worn (R3): adding heavy pieces above carryBase is never a loss ──
const ARMOR_SLOTS: readonly ArmorSlot[] = ['chest', 'legs', 'head', 'feet', 'offhand'];
const SWORD_GEAR: GearPiece = { weight: weaponWeight('1d8'), armor: 0, resist: 0 };
const withGear = (s: SimRow, gear: readonly GearPiece[]): SimRow => {
  if (s.row.origin.kind !== 'hunter') return s;
  const origin = { ...s.row.origin, build: { ...s.row.origin.build, gear } };
  const { sheet } = modified(origin, s.row.statuses, RULES);
  return { ...s, row: { ...s.row, origin, life: { at: 'up' as const, hp: sheet.hpMax } } };
};
const platedTank = (pieces: number, rank: Rank, id: string): SimRow =>
  withGear(hunter('tank', rank, id), [...ARMOR_SLOTS.slice(0, pieces).map(slot => piece('heavy', slot, RULES)), SWORD_GEAR]);
const armedSpeed = (rank: Rank): SimRow =>
  withGear(hunter('speed', rank, 'speed'), [...kitGear('light', RULES), SWORD_GEAR]);
const pairOpenings = (key: string, makeA: () => SimRow, makeB: () => SimRow, runs: number): Measure => {
  const ms = OPENINGS.map(o => {
    const rows = once(() => [at(makeA(), START[o][0]), at(foe(makeB()), START[o][1])]);
    return wins(`${key} ${o}`, (seed: number) => [playFight({ rows: rows(), tallyDamage: false }, seed)], runs);
  });
  return {
    value: mean(ms.map(m => m.value)), se: Math.sqrt(ms.reduce((n, m) => n + m.se ** 2, 0)) / ms.length,
    note: `each opening, no bound: ${OPENINGS.map((o, i) => `${o} ${fmt(ms[i]!.value)} (se ${fmt(ms[i]!.se)}, ${ms[i]!.note})`).join(', ')}`,
  };
};
const BULK_LEVER = 'fight.bulkFull, fight.bulkExp';
const BULK_ROWS: readonly Row[] = SIM_RANKS.flatMap((rank): Row[] => [
  { name: `adding the 4th heavy piece with a 1d8 weapon worn is never a loss at ${rank}`, setup: `4pc v 3pc +1d8 ${rank}`, runs: 2 * RUNS.even,
    measure: () => pairOpenings(`4pc v 3pc +1d8 ${rank}`, () => platedTank(4, rank, 'tank-4'), () => platedTank(3, rank, 'tank-3'), RUNS.even),
    low: 0.5, high: 1, lever: BULK_LEVER },
  { name: `adding the 5th heavy piece with a 1d8 weapon worn is never a loss at ${rank}`, setup: `5pc v 4pc +1d8 ${rank}`, runs: 2 * RUNS.even,
    measure: () => pairOpenings(`5pc v 4pc +1d8 ${rank}`, () => platedTank(5, rank, 'tank-5'), () => platedTank(4, rank, 'tank-4'), RUNS.even),
    low: 0.5, high: 1, lever: BULK_LEVER },
  { name: `full 5-piece plate with a 1d8 weapon worn beats 3-piece plate at ${rank}`, setup: `5pc v 3pc +1d8 ${rank}`, runs: 2 * RUNS.even,
    measure: () => pairOpenings(`5pc v 3pc +1d8 ${rank}`, () => platedTank(5, rank, 'tank-5'), () => platedTank(3, rank, 'tank-3'), RUNS.even),
    low: 0.5, high: 1, lever: BULK_LEVER },
  { name: `full 5-piece plate with a 1d8 weapon worn holds Tank v Speed at ${rank}`, setup: `5pc +1d8 v speed ${rank}`, runs: 2 * RUNS.even,
    measure: () => pairOpenings(`5pc +1d8 v speed ${rank}`, () => platedTank(5, rank, 'tank-5'), () => armedSpeed(rank), RUNS.even),
    low: rank === 'E' ? 0.25 : 0.6, high: rank === 'E' ? 0.75 : 0.9, lever: BULK_LEVER },
]);

const WEAPON_DUTY_SIDE_RUNS = 100;
/** Symmetric 1v1 duel (weapon spend vs main-stat spend): swaps party/foe so speed ties cancel, across both openings. */
const weaponDutyParity = (seat: 'bruiser' | 'speed', rank: Rank): Measure => {
  const wepP = weaponOrStat(seat, rank, 'weapon', `${seat}-w`), statF = foe(weaponOrStat(seat, rank, 'stat', `${seat}-s`));
  const statP = weaponOrStat(seat, rank, 'stat', `${seat}-s`), wepF = foe(weaponOrStat(seat, rank, 'weapon', `${seat}-w`));
  const out: boolean[] = [];
  for (const opening of OPENINGS) {
    const [p1, p2] = START[opening];
    const rA = [at(wepP, p1), at(statF, p2)], rB = [at(statP, p1), at(wepF, p2)];
    for (let s = 1; s <= WEAPON_DUTY_SIDE_RUNS; s++) {
      out.push(playFight({ rows: rA, tallyDamage: false }, s).winner === 'party');
      out.push(playFight({ rows: rB, tallyDamage: false }, s).winner === 'foe');
    }
  }
  return share(out);
};
const WEAPON_DUTY_ROWS: readonly Row[] = (['C', 'S'] as const).flatMap(rank => ([
  { name: `WD1 bruiser spending one middle item on weapon damage vs Strength stays near parity (42 to 65%) at ${rank}`, setup: `weaponDuty bruiser ${rank}`, runs: 4 * WEAPON_DUTY_SIDE_RUNS,
    measure: () => weaponDutyParity('bruiser', rank), low: 0.42, high: 0.65, lever: 'itemBudget.weaponDuty' },
  { name: `WD2 speed spending one middle item on weapon damage vs Agility stays in band (55 to 85%) at ${rank}`, setup: `weaponDuty speed ${rank}`, runs: 4 * WEAPON_DUTY_SIDE_RUNS,
    measure: () => weaponDutyParity('speed', rank), low: 0.55, high: 0.85, lever: 'itemBudget.weaponDuty' },
]));

// ── Grievous Wounds against a regenerating boss (R4, Thornmail retune) ──
const regenBossStatus = (amount: number): Status => ({
  key: statusKey('regen-boss'),
  def: { label: 'Regenerating', desc: 'Heals each round.', ops: [{ op: 'heal', amount: { kind: 'number', value: amount }, when: 'turn' }] },
  source: { id: null, tier: 0 }, until: null, since: tick(0), settledAt: tick(0),
});
const struckGrievous: Status = {
  key: statusKey('thorn-gw'),
  def: {
    label: 'Grievous thorns', desc: 'Applies Grievous Wounds when struck.', ops: [],
    triggers: [{ on: 'struck', tag: null, to: 'other', limit: { kind: 'each' }, ops: [{ op: 'applyStatus', key: statusKey('grievous'), def: BUILT_IN_STATUSES.grievous, duration: tick(2 * RULES.fight.round) }] }],
  },
  source: { id: null, tier: 0 }, until: null, since: tick(0), settledAt: tick(0),
};
const vsRegenBoss = (withGrievous: boolean) => {
  const rows = once(() => {
    const [tank, bruiser, cannon] = party(MIXED, 'S');
    const tankRow: SimRow = withGrievous ? { ...tank!, row: { ...tank!.row, statuses: [...tank!.row.statuses, struckGrievous] } } : tank!;
    const boss = monster('S', 'brute', 'boss', 'boss');
    return [tankRow, bruiser!, cannon!, { ...boss, row: { ...boss.row, statuses: [...boss.row.statuses, regenBossStatus(25)] } }];
  });
  return (seed: number): FightRecord[] => [playFight({ rows: rows(), tallyDamage: false }, seed)];
};
const GRIEVOUS_ROWS: readonly Row[] = [
  { name: 'GW1 a tank applying Grievous Wounds on struck clears a regenerating boss faster at S', setup: 'grievous v regen boss S', runs: 2 * RUNS.tenth,
    measure: () => ratio(rounds('plain v regen boss S', vsRegenBoss(false), RUNS.tenth), rounds('grievous v regen boss S', vsRegenBoss(true), RUNS.tenth)),
    low: 1.02, high: 1.25, lever: 'BUILT_IN_STATUSES.grievous and kit.shareCap' },
];

// ── Hemomancer Crimson Vessels at C-rank (PR C, t186u; rank-rescaled extract-rank, t194u+t195u) ──
const vsHemoPartyBossD5C = (withVessels: boolean) => {
  const rows = once(() => {
    const scale = difficultyFactor('boss', 'C', 5, RULES);
    return [
      geared('tank', 'C'),
      geared('bruiser', 'C'),
      buildCRankHemomancerRow(withVessels ? HEMO_VESSELS_12 : [], RULES),
      monster('C', 'brute', 'boss', 'boss', RULES, [], scale),
    ];
  });
  return (seed: number): FightRecord[] => [playFight({ rows: rows(), tallyDamage: false }, seed)];
};
const VESSEL_ROWS: readonly Row[] = [
  {
    name: 'CV1 a C-rank party with a 27/120 Crimson Vessels Hemomancer stays within +6 pp of 0/120 and under 98% against a difficulty 5 C boss',
    setup: 'hemo-27 v hemo-0 party boss d5 C',
    runs: 2 * RUNS.quarter,
    measure: () => {
      const before = wins('hemo-0 party v boss d5 C', vsHemoPartyBossD5C(false), RUNS.quarter);
      const after = wins('hemo-27 party v boss d5 C', vsHemoPartyBossD5C(true), RUNS.quarter);
      expect(after.value).toBeGreaterThanOrEqual(0.75);
      expect(after.value).toBeLessThanOrEqual(0.98);
      return {
        value: after.value - before.value,
        se: Math.sqrt(before.se ** 2 + after.se ** 2),
        note: `before 0/120 ${fmt(before.value)} (${before.note}), after 27/120 ${fmt(after.value)} (${after.note})`,
      };
    },
    low: -0.02,
    high: 0.06,
    lever: 'blood-vessels.ts vesselBonus',
  },
];

// ── K1: a speed build that steps back before each shot (Move + Action, the walk keeps the turn) ──
/** The best kiter's share against the bruiser at C on main 19ba2bfc, where every walk ended the turn (a speed build that stepped back only when the bruiser could reach it on its next turn, else shot; 400 runs, measured by the manager in .lead-scratch/kite-old.ts, opus-notes.md K1). */
const KITE_BEFORE = 0.953;
/** Speed against `opp` at `rank` from the default lines, the speed build's policy wrapped in `kiting` when `kite`. */
const speedVs = (opp: Archetype, rank: Rank, kite: boolean) => {
  const rows = once(() => {
    const s = hunter('speed', rank);
    return [at(kite ? { ...s, policy: kiting(s.policy) } : s, START.lines[0]), at(foe(hunter(opp, rank)), START.lines[1])];
  });
  return (seed: number): FightRecord[] => [playFight({ rows: rows(), tallyDamage: false }, seed)];
};
/** The kiting speed build's share against `opp` at C from the lines, the standing speed build's in the note. */
const kiteVs = (opp: Archetype): Measure => {
  const kite = wins(`kiting speed v ${opp} C lines`, speedVs(opp, 'C', true), RUNS.even), stand = wins(`speed v ${opp} C lines`, speedVs(opp, 'C', false), RUNS.even);
  return { value: kite.value, se: kite.se, note: `kite ${fmt(kite.value)} (${kite.note}), stand ${fmt(stand.value)} (${stand.note})` };
};
const KITING_ROWS: readonly Row[] = [
  { name: 'K1 a speed build that steps back before each shot wins no more against a bruiser at C than a kiter won when a walk ended the turn', setup: 'speed kiting v bruiser C lines', runs: 2 * RUNS.even,
    measure: () => kiteVs('bruiser'), low: 0, high: KITE_BEFORE, lever: 'RULES.fight.walkCharge, stride' },
  // A speed-141 kiter beat the speed-70 tank in every fight on main too, so this row is printed for a GM and has no bound
  // (design/move-turn/disagreements.md, Move + Action, for the owner).
  { name: 'K1t a speed build that steps back before each shot against a tank at C (measured, no bound)', setup: 'speed kiting v tank C lines', runs: 2 * RUNS.even,
    measure: () => kiteVs('tank'), low: 0, high: 1, lever: 'RULES.fight.walkCharge, stride' },
];

const ROWS: readonly Row[] = [
  ...PEN_ROWS,
  ...BULK_ROWS,
  ...WEAPON_DUTY_ROWS,
  ...GRIEVOUS_ROWS,
  ...VESSEL_ROWS,
  ...KITING_ROWS,
];

describe('gear, penetration, vessels, and kiting hold the balance bounds', () => {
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
