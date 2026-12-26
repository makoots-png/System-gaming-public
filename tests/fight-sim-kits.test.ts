// Kit and Wave 2 balance simulation rows (kits design 3.2 and 8.10), split from tests/fight-sim.test.ts
// along memoization boundaries so plain-build duel caches (`bothOpenings` at `KIT_RUNS`) stay shared inside one worker.
import { describe, expect } from 'bun:test';
import { simTest, workBudget } from './models/sim-budget.ts';
import { RULES } from '../src/core/rules.ts';
import type { Rank } from '../src/core/rules.ts';
import { KIT_BUILDS, PLAIN_OF, hunter, monster, playFight, turnsPolicy, wave2 } from './models/fight-sim.ts';
import type { Archetype, FightRecord, KitBuild, SimRow } from './models/fight-sim.ts';
import {
  MIXED,
  OPENINGS,
  RUNS,
  START,
  at,
  avg,
  bestUse,
  bothOpenings,
  edge,
  fmt,
  foe,
  inside,
  mean,
  once,
  party,
  rounds,
  runsOf,
  vsBoss,
  vsPack,
  wins,
  type Measure,
  type Row,
} from './models/fight-sim-rows.ts';

// ── the kits (kits design 3.2) ──
/** Opponents a kit is weighed against: the triangle's three. */
const TRIANGLE: readonly Archetype[] = ['speed', 'tank', 'cannon'];
const KIT_RUNS = RUNS.even / 2;
/** A kit's share of duels won against `opp` less its plain build's, the mean of the two openings each. */
const kitOverPlain = (kit: KitBuild, opp: Archetype, rank: Rank): Measure => {
  const k = bothOpenings(kit, opp, rank, KIT_RUNS), p = bothOpenings(PLAIN_OF[kit], opp, rank, KIT_RUNS);
  return { value: k.value - p.value, se: Math.sqrt(k.se ** 2 + p.se ** 2), note: `kit ${fmt(k.value)}, plain ${fmt(p.value)}` };
};
const KIT_LEVER: { readonly [K in KitBuild]: string } = { blood: 'kit.examples.blood (share, burst)', mark: 'kit.examples.mark (share, burst)', pain: 'kit.examples.pain (perStack, spendAt)', summoner: 'summonRounds' };
const kitDuels = (rank: Rank): Row[] => (['blood', 'mark', 'pain'] as const).flatMap(kit => TRIANGLE.map((opp): Row => ({
  name: `the ${kit} kit against ${opp} wins within ${RULES.fight.kit.tolerance} of its plain build at ${rank}`, setup: `${kit} v ${opp} ${rank}`, runs: 4 * KIT_RUNS,
  measure: () => kitOverPlain(kit, opp, rank), low: -RULES.fight.kit.tolerance, high: RULES.fight.kit.tolerance, lever: KIT_LEVER[kit],
})));
const BLOOD_PARTY: readonly Archetype[] = ['tank', 'bruiser', 'blood'];
/** Damage to foes per use of one ability of `who` (a threshold it set off counted with it), over every fight of a setup. */
const perUse = (rs: FightRecord[][], who: string, ability: string): number => {
  const t = rs.map(r => r[0]!.tally[who]!);
  return t.reduce((n, x) => n + (x.byAct[ability] ?? 0), 0) / Math.max(1, t.reduce((n, x) => n + (x.acts[ability] ?? 0), 0));
};
const kitRows = (rank: Rank): Row[] => [
  ...kitDuels(rank),
  { name: `a party with the blood kit in place of the cannon beats a same-rank boss in 4 to 8 rounds at ${rank}`, setup: `blood party v boss ${rank}`, runs: RUNS.quarter,
    measure: () => rounds(`blood party v boss ${rank}`, vsBoss(BLOOD_PARTY, rank), RUNS.quarter), low: 4, high: 8, lever: 'kit.scalerStart' },
  { name: `a party with the blood kit in place of the cannon clears a same-rank pack in 2 to 5 rounds at ${rank}`, setup: `blood party v pack ${rank}`, runs: RUNS.tenth,
    measure: () => rounds(`blood party v pack ${rank}`, vsPack(BLOOD_PARTY, rank), RUNS.tenth), low: 2, high: 5, lever: 'kit.scalerStart' },
  { name: `the kits' best single use takes at most 60% of a same-rank tank's HP at ${rank}`, setup: `kits one use ${rank}`, runs: 400,
    measure: () => bestUse(rank, 400, KIT_BUILDS), low: 0, high: 0.6, lever: 'kit.examples' },
];
const KIT_ROWS: readonly Row[] = [
  ...kitRows('C'), ...kitRows('S'),
  { name: 'the mark caster in a pack deals per use at most a blast\'s damage per standard action of time at C', setup: 'mark v pack C', runs: RUNS.tenth,
    measure: () => {
      const mark = runsOf('mark party v pack C', vsPack(['tank', 'bruiser', 'mark'], 'C', true), RUNS.tenth), cannon = runsOf('mixed v pack C', vsPack(MIXED, 'C', true), RUNS.tenth);
      const stroke = perUse(mark, 'mark', 'disaster-stroke'), blast = perUse(cannon, 'cannon', 'blast') / (RULES.fight.cost.heavy / RULES.fight.cost.standard);
      return { value: stroke / blast, se: 0, note: `a stroke ${fmt(stroke)} (its marks' bursts with it), a blast ${fmt(blast)} a standard action` };
    }, low: 0, high: 1, lever: 'kit.examples.mark.burst' },
  { name: 'a party with a summoner beats a same-rank boss in 4 to 8 rounds, its sprite keeping no side up, at C', setup: 'summoner v boss C', runs: RUNS.quarter,
    measure: () => {
      const m = rounds('summoner v boss C', vsBoss(['tank', 'bruiser', 'summoner'], 'C'), RUNS.quarter);
      return { ...m, note: `${m.note}; ${runsOf('summoner v boss C', vsBoss(['tank', 'bruiser', 'summoner'], 'C'), RUNS.quarter).filter(r => r[0]!.capped).length} capped` };
    }, low: 4, high: 8, lever: 'summonRounds' },
  { name: 'the pain kit\'s Violence in a boss fight at C (measured, no bound)', setup: 'pain v boss C', runs: RUNS.quarter,
    measure: () => {
      const rs = runsOf('pain v boss C', vsBoss(['tank', 'pain', 'cannon'], 'C', 'none', true), RUNS.quarter);
      return { ...avg(rs.map(r => r[0]!.tally.pain!.acts.violence ?? 0)), note: `${fmt(perUse(rs, 'pain', 'violence'))} a Violence, ${fmt(perUse(rs, 'pain', 'attack'))} a strike` };
    }, low: 0, high: Infinity, lever: 'kit.examples.pain' },
];

// ── wave 2 (kits design 8.10) ──
const W2 = wave2();
/** A hunter of `a` with an extra ability, armed with it when it is a reaction, a worn status, or another policy. */
const withW2 = (s: SimRow, o: { add?: typeof W2.parry; worn?: ReturnType<typeof W2.bowExpert>; policy?: SimRow['policy'] }): SimRow => ({
  row: { ...s.row, abilities: o.add ? [...s.row.abilities, o.add] : s.row.abilities, statuses: o.worn ? [...s.row.statuses, o.worn] : s.row.statuses,
    ...(o.add?.react ? { armed: { ability: o.add.id, on: null, spent: false } } : {}) },
  policy: o.policy ?? s.policy,
});
const duelOf = (key: string, first: (rank: Rank) => SimRow, b: Archetype, rank: Rank, runs: number): Measure => {
  const ms = OPENINGS.map(o => {
    const rows = once(() => [at(first(rank), START[o][0]), at(foe(hunter(b, rank)), START[o][1])]);
    return wins(`${key} v ${b} ${rank} ${o}`, (seed: number) => [playFight({ rows: rows(), tallyDamage: false }, seed)], runs);
  });
  return { value: mean(ms.map(m => m.value)), se: Math.sqrt(ms.reduce((n, m) => n + m.se ** 2, 0)) / ms.length, note: '' };
};
/** A build with a wave 2 block, less its plain build, the mean of the two openings, against `b` at `rank`. */
const overPlain = (key: string, a: Archetype, first: (rank: Rank) => SimRow, b: Archetype, rank: Rank): Measure => {
  const k = duelOf(key, first, b, rank, KIT_RUNS), p = bothOpenings(a, b, rank, KIT_RUNS);
  return { value: k.value - p.value, se: Math.sqrt(k.se ** 2 + p.se ** 2), note: `with it ${fmt(k.value)}, plain ${fmt(p.value)}` };
};
const parrying = (rank: Rank) => withW2(hunter('speed', rank), { add: W2.parry });
const bowExpert = (rank: Rank) => withW2(hunter('speed', rank), { worn: W2.bowExpert() });
/** The mixed party against a boss that holds a damage-taken curse of +100% all fight: the cap of 1.5, which a boss takes in full as any body (the owner, Nov 21). */
const vsCursedBoss = (rank: Rank) => {
  const rows = once(() => {
    const boss = monster(rank, 'brute', 'boss', 'boss');
    return [...party(MIXED, rank), { ...boss, row: { ...boss.row, statuses: [W2.exposed(100)] } }];
  });
  return (seed: number): FightRecord[] => [playFight({ rows: rows(), tallyDamage: false }, seed)];
};
/** The mixed party whose bruiser holds Surge and Transfer (its turn given to the cannon), against a boss. */
const vsBossTurns = (rank: Rank) => {
  const rows = once(() => {
    const [tank, bruiser, cannon] = party(MIXED, rank), b = withW2(bruiser!, { add: W2.surge, policy: turnsPolicy });
    return [tank!, { ...b, row: { ...b.row, abilities: [...b.row.abilities, W2.transfer] } }, cannon!, monster(rank, 'brute', 'boss', 'boss')];
  });
  return (seed: number): FightRecord[] => [playFight({ rows: rows(), tallyDamage: false }, seed)];
};
const W2_ROWS: readonly Row[] = [
  ...(['C', 'S'] as const).flatMap(rank => (['tank', 'bruiser'] as const).map((opp): Row => ({
    name: `the speed build with Parry armed all fight against the ${opp} wins within ${RULES.fight.kit.tolerance} of without at ${rank}`, setup: `parry v ${opp} ${rank}`, runs: 4 * KIT_RUNS,
    measure: () => overPlain('parry', 'speed', parrying, opp, rank), low: -RULES.fight.kit.tolerance, high: RULES.fight.kit.tolerance, lever: 'kit.parry',
  }))),
  ...(['C', 'S'] as const).map((rank): Row => ({
    name: `a party beats a same-rank boss that holds a damage-taken curse all fight in 4 to 8 rounds at ${rank}`, setup: `party v cursed boss ${rank}`, runs: RUNS.quarter,
    measure: () => rounds(`party v cursed boss ${rank}`, vsCursedBoss(rank), RUNS.quarter), low: 4, high: 8, lever: 'kit.shareCap and kinds.boss.hp',
  })),
  ...(['C', 'S'] as const).map((rank): Row => ({
    name: `a party with Transfer and an extra action a round beats a same-rank boss in 4 to 8 rounds at ${rank}`, setup: `party with turns v boss ${rank}`, runs: RUNS.quarter,
    measure: () => rounds(`party with turns v boss ${rank}`, vsBossTurns(rank), RUNS.quarter), low: 4, high: 8, lever: 'kit.extraPerRound',
  })),
  ...TRIANGLE.filter(o => o !== 'speed').map((opp): Row => ({
    name: `the speed build with a worn attack edge (Bow Expert) against the ${opp} at C, less without (measured, no bound)`, setup: `bow expert v ${opp} C`, runs: 4 * KIT_RUNS,
    measure: () => overPlain('bow expert', 'speed', bowExpert, opp, 'C'), low: -Infinity, high: Infinity, lever: 'the maker\'s warning (a worn edge is past the tolerance)',
  })),
];

const ROWS: readonly Row[] = [...KIT_ROWS, ...W2_ROWS];

describe('kits and wave 2 blocks hold the balance bounds', () => {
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
