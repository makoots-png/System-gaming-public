// The balance rows of the reworked fight: one row per bound of docs/agent-handoff/rw/design.md section 6 (per rank where
// the bound names ranks), each played on the real reducer by tests/models/fight-sim.ts with seeded dice. A row is
// `{ name, setup, runs, measure, low, high, lever }`: a new class or bound is a new row. What each miss means, and every
// number moved, is docs/agent-handoff/rw/sim-log.md.
// Split along memoization boundaries with tests/fight-sim-kits.test.ts (kits, wave 2),
// tests/fight-sim-gear.test.ts (penetration/control, heavy bulk, weapon duty, grievous, vessels, kiting),
// tests/fight-sim-mythics.test.ts (B1..B9, G3, fudge), and
// tests/fight-sim-progression.test.ts (D1..D5, G1/G2/G4/G5, Worldbreaker, Act 1, footprint).
import { describe, expect } from 'bun:test';
import { simTest, workBudget } from './models/sim-budget.ts';
import { RULES } from '../src/core/rules.ts';
import type { Rank } from '../src/core/rules.ts';
import { BUILDS, MONSTER_ABILITY, SIM_RANKS, answering, blastsAllowed, hunter, monster, playDungeon, playFight, scriptsOff } from './models/fight-sim.ts';
import type { Archetype, FightRecord } from './models/fight-sim.ts';
import { monsterRows } from '../src/core/combat/rows.ts';
import { seedMonsters } from '../src/core/registry/monsters.ts';
import { combatantId } from '../src/core/combat/ability-types.ts';
import type { Archetype as MonsterArchetype } from '../src/core/hunter/derive.ts';
import {
  MIXED,
  RUNS,
  anyDead,
  avg,
  bestUse,
  bothOpenings,
  duel,
  edge,
  fmt,
  gearedPartyOf,
  inside,
  once,
  party,
  ratio,
  rounds,
  runsOf,
  share,
  vsBoss,
  vsPack,
  wins,
  type Measure,
  type Play,
  type Row,
} from './models/fight-sim-rows.ts';

// ── the setups ──
/** A pack that can hurt (decision 5): two skirmishers that shoot from range and an elite brute. */
const hurtingPack = (rank: Rank) => [monster(rank, 'brute', 'elite', 'elite'), monster(rank, 'skirmisher', 'normal', 'skirmisher-1'), monster(rank, 'skirmisher', 'normal', 'skirmisher-2')];
const vsHurtingPack = (ids: readonly Archetype[], rank: Rank) => {
  const rows = once(() => [...party(ids, rank), ...hurtingPack(rank)]);
  return (seed: number): FightRecord[] => [playFight({ rows: rows(), tallyDamage: false }, seed)];
};
const FIVE: readonly Archetype[] = ['speed', 'tank', 'cannon', 'bruiser', 'support'];
const dungeon = (rank: Rank) => {
  const rows = once(() => [...party(FIVE, rank), monster(rank, 'brute', 'boss', 'boss-1'), monster(rank, 'brute', 'boss', 'boss-2')]);
  return (seed: number): FightRecord[] => playDungeon(() => ({ rows: rows(), endAtRounds: 6, tallyDamage: false }), seed, 3);
};

// ── measures ──
/** Of the channels begun (all, or only those begun while the boss aimed at the channeler), the share released at full charge. */
const completes = (key: string, play: Play, runs: number, which: 'all' | 'aimed' | 'elsewhere' = 'all'): Measure => {
  const rs = runsOf(key, play, runs).map(r => r[0]!.channels);
  const of = (c: FightRecord['channels']) => which === 'all' ? [c.begun, c.completed] : which === 'aimed' ? [c.aimed.begun, c.aimed.completed] : [c.begun - c.aimed.begun, c.completed - c.aimed.completed];
  const begun = rs.reduce((n, c) => n + of(c)[0]!, 0), done = rs.reduce((n, c) => n + of(c)[1]!, 0), p = begun ? done / begun : NaN;
  return { value: p, se: Math.sqrt(p * (1 - p) / begun), note: `${begun} channels begun in ${runs} fights, ${rs.reduce((n, c) => n + c.broken, 0)} broken in all` };
};
const frontDead = (key: string, play: Play, runs: number, front: string): Measure => share(runsOf(key, play, runs).map(r => r[0]!.dead.includes(front)));

// ── the rows ──
/** The triangle's three sides: who should win, against whom (decision 1). */
const SIDES: readonly (readonly [Archetype, Archetype, string])[] = [
  ['speed', 'cannon', 'the builds, the policies, the blast (wind-up, radius, mana)'],
  ['tank', 'speed', 'the builds, the policies, a flat part of armor, the heavy kit'],
  ['cannon', 'tank', 'the heavy kit\'s resist, penetration'],
];
// Original triangle band is 0.60 to 0.90. Under Move + Action (walkCharge 0.5), speed beats cannon one on one at C
// measured 0.584 (se 0.016; lines 0.792, adjacent 0.375) vs 0.606 on main (lines 0.838, adjacent 0.375), while S-rank
// holds at 0.659 (lines 0.998, adjacent 0.320). The owner left the call to the lead ("Idk do what's best"), and the lead accepted 0.584 with a 0.55 floor,
// so this row stays measured rather than sitting skipped in OPEN where it could drift unseen.
const triangle = (rank: Rank): Row[] => SIDES.map(([a, b, lever]) => ({
  name: `${a} beats ${b} one on one at ${rank}`, setup: `${a} v ${b} ${rank}`, runs: 2 * RUNS.even,
  measure: () => bothOpenings(a, b, rank, RUNS.even), low: rank === 'C' && a === 'speed' && b === 'cannon' ? 0.55 : 0.6, high: 0.9, lever,
}));
const atE: Row[] = SIDES.map(([a, b]) => ({
  name: `${a} against ${b} wins 25 to 75% at E`, setup: `${a} v ${b} E`, runs: 2 * RUNS.even,
  measure: () => bothOpenings(a, b, 'E', RUNS.even), low: 0.25, high: 0.75, lever: 'creationPoints',
}));
const partyRows = (rank: Rank): Row[] => [
  { name: `the mixed party clears a same-rank pack in 2 to 5 rounds at ${rank}`, setup: `mixed v pack ${rank}`, runs: RUNS.tenth, measure: () => rounds(`mixed v pack ${rank}`, vsPack(MIXED, rank, rank === 'C'), RUNS.tenth), low: 2, high: 5, lever: 'kinds.normal' },
  { name: `a hunter dies in at most 1 pack fight in 10 at ${rank}`, setup: `mixed v pack ${rank}`, runs: RUNS.tenth, measure: () => anyDead(`mixed v pack ${rank}`, vsPack(MIXED, rank, rank === 'C'), RUNS.tenth), low: 0, high: 0.1, lever: 'kinds.normal' },
  { name: `the mixed party beats a same-rank boss in 4 to 8 rounds at ${rank}`, setup: `mixed v boss ${rank}`, runs: RUNS.quarter, measure: () => rounds(`mixed v boss ${rank}`, vsBoss(MIXED, rank), RUNS.quarter), low: 4, high: 8, lever: 'kinds.boss' },
  { name: `a hunter dies in under 1 boss fight in 20 at ${rank}`, setup: `mixed v boss ${rank}`, runs: RUNS.quarter, measure: () => anyDead(`mixed v boss ${rank}`, vsBoss(MIXED, rank), RUNS.quarter), low: 0, high: 0.05, lever: 'kinds.boss' },
  { name: `a boss fight has 1 or 2 staggers at ${rank}`, setup: `mixed v boss ${rank}`, runs: RUNS.quarter, measure: () => avg(runsOf(`mixed v boss ${rank}`, vsBoss(MIXED, rank), RUNS.quarter).map(r => r[0]!.staggers)), low: 1, high: 2, lever: 'kinds.boss.stagger and staggerRegrow' },
  { name: `three speed builds clear a pack that can hurt no faster than the mixed party at ${rank}`, setup: `speed v hurting pack ${rank}`, runs: RUNS.tenth,
    measure: () => ratio(rounds(`speed v hurting pack ${rank}`, vsHurtingPack(['speed', 'speed', 'speed'], rank), RUNS.tenth, true), rounds(`mixed v hurting pack ${rank}`, vsHurtingPack(MIXED, rank), RUNS.tenth, true)), low: 1, high: Infinity, lever: 'cost.quick (the quick share 0.7)' },
  { name: `the speed party's front hunter dies at least twice as often as the mixed party's against a pack that can hurt at ${rank}`, setup: `speed v hurting pack ${rank}`, runs: RUNS.tenth,
    measure: () => ratio(frontDead(`speed v hurting pack ${rank}`, vsHurtingPack(['speed', 'speed', 'speed'], rank), RUNS.tenth, 'speed'), frontDead(`mixed v hurting pack ${rank}`, vsHurtingPack(MIXED, rank), RUNS.tenth, 'tank')), low: 2, high: Infinity, lever: 'cost.quick (the quick share 0.7)' },
];

const vsMythic = (archetype: MonsterArchetype) => {
  const rows = once(() => [...gearedPartyOf(MIXED, 'S'), monster('S', archetype, 'mythic', 'mythic')]);
  return (seed: number): FightRecord[] => [playFight({ rows: rows(), tallyDamage: false }, seed)];
};
const MONSTER_ARCHETYPES = Object.keys(RULES.fight.archetypes) as MonsterArchetype[];

const ROWS: readonly Row[] = [
  ...triangle('C'), ...triangle('S'), ...atE,
  ...partyRows('C'), ...partyRows('S'),
  ...MONSTER_ARCHETYPES.map((a): Row => ({
    name: `three hunters at S win 5 to 10% of fights against a same-rank ${a} mythic`, setup: `mixed v ${a} mythic S`, runs: RUNS.mythic,
    measure: () => wins(`mixed v ${a} mythic S`, vsMythic(a), RUNS.mythic), low: 0.05, high: 0.1, lever: a === 'brute' ? 'kinds.mythic.hp' : `archetypes.${a} (hp, power)`,
  })),
  { name: 'no build is at its fatigue capacity before the third fight at C', setup: 'dungeon C', runs: RUNS.twentieth,
    measure: () => share(runsOf('dungeon C', dungeon('C'), RUNS.twentieth).map(d => d.slice(0, 2).some(r => Object.values(r.tally).some(t => t.fatigueMax > 0 && t.fatigue >= t.fatigueMax)))), low: 0, high: 0.05, lever: 'fightRest' },
  { name: 'the speed build reaches its fatigue capacity in the third fight at C', setup: 'dungeon C', runs: RUNS.twentieth,
    measure: () => share(runsOf('dungeon C', dungeon('C'), RUNS.twentieth).map(d => { const t = d[2]!.tally.speed!; return t.fatigue >= t.fatigueMax; })), low: 0.5, high: 1, lever: 'fightRest' },
  { name: 'a cannon\'s mana allows 2 or 3 blasts a dungeon at C', setup: 'cannon C', runs: 1,
    measure: () => ({ value: blastsAllowed('C'), se: 0, note: `E ${blastsAllowed('E')}, S ${blastsAllowed('S')}` }), low: 2, high: 3, lever: 'manaBase, manaCap and abilityKinds.blast.mana' },
  { name: 'blasts a careful cannon casts in a dungeon at C (measured, no bound)', setup: 'dungeon C', runs: RUNS.twentieth,
    measure: () => {
      const ds = runsOf('dungeon C', dungeon('C'), RUNS.twentieth);
      const m = avg(ds.map(d => d.reduce((n, r) => n + (r.tally.cannon!.acts.blast ?? 0), 0)));
      return { ...m, note: `mana for another left in ${fmt(share(ds.map(d => d[2]!.tally.cannon!.mana >= RULES.fight.abilityKinds.blast.mana)).value)} of dungeons; it never blasts an ally` };
    }, low: 0, high: Infinity, lever: 'the policy (friendly fire stays)' },
  { name: 'a channel begun while the boss aims at the channeler completes in 10 to 25% of tries at C', setup: 'channel under fire C', runs: RUNS.quarter,
    measure: () => completes('channel under fire C', vsBoss(['bruiser', 'speed', 'cannon'], 'C', 'aimed'), RUNS.quarter, 'aimed'), low: 0.1, high: 0.25, lever: 'holdBase' },
  { name: 'a channel begun while the boss aims elsewhere completes at C (measured, no bound)', setup: 'channel, no taunt C', runs: RUNS.quarter,
    measure: () => completes('channel, no taunt C', vsBoss(['bruiser', 'speed', 'cannon'], 'C', 'safe'), RUNS.quarter, 'elsewhere'), low: 0, high: 1, lever: 'the threat table' },
  { name: 'a channel behind a taunting tank completes in over half of boss fights at C', setup: 'channel, taunt C', runs: RUNS.even,
    measure: () => completes('channel, taunt C', vsBoss(['tank', 'bruiser', 'cannon'], 'C', 'safe'), RUNS.even), low: 0.5, high: 1, lever: 'holdBase' },
  ...(['E', 'C', 'S'] as const).map((rank): Row => ({
    name: `the best single use takes at most 60% of a same-rank tank's HP at ${rank}`, setup: `one use ${rank}`, runs: 400,
    measure: () => bestUse(rank, 400), low: 0, high: 0.6, lever: 'cost.heavy (the heavy share 1.5) and critSizeCap',
  })),
  { name: 'a status build against a tank at C (measured, no bound)', setup: 'status v tank C', runs: RUNS.even, measure: () => wins('status v tank C', duel('status', 'tank', 'C'), RUNS.even), low: 0, high: 1, lever: 'per-round damage meets armor and resist (R6)' },
];

// Every row in this file runs through `simTest` from `tests/models/sim-budget.ts` (deterministic work
// counts + wall hang guard `WALL_TIMEOUT_MS = 600_000`), enforced by `tests/lint.test.ts`.
describe('the reworked fight holds the bounds of design section 6', () => {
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

describe('every build and monster plays a fight to its end', () => {
  for (const rank of SIM_RANKS) {
    for (const a of Object.keys(BUILDS) as Archetype[]) {
      simTest(`a ${a} hunter at ${rank} fights a same-rank elite brute until one side is down`, () => {
        const r = playFight({ rows: [hunter(a, rank), monster(rank, 'brute', 'elite', 'elite')], tallyDamage: false }, 1);
        expect(r.capped).toBe(false);
        expect(r.winner).not.toBeNull();
      }, workBudget(1));
    }
    for (const m of Object.keys(MONSTER_ABILITY) as (keyof typeof MONSTER_ABILITY)[]) {
      simTest(`a normal ${m} at ${rank} fights a same-rank bruiser until one side is down`, () => {
        const r = playFight({ rows: [hunter('bruiser', rank), monster(rank, m, 'normal', m)], tallyDamage: false }, 2);
        expect(r.capped).toBe(false);
        expect(r.winner).not.toBeNull();
      }, workBudget(1));
    }
  }
});

describe('a mythic\'s script stays out of the fights it is not in (design B.8)', () => {
  /**
   * When a table turns `fight.mythic.scripts` off, no seed mythic made under those rules holds a standing, and row M1's
   * fight, every hunter answering omens, is the same fight seed by seed, since with no standing there is no omen to answer.
   */
  simTest('with mythic phases off the old rows are unchanged', () => {
    const OFF = scriptsOff();
    for (const m of seedMonsters(OFF).filter(x => x.kind === 'mythic')) expect([m.name, monsterRows(m, [combatantId('m')], OFF)[0]!.mythic]).toEqual([m.name, null]);
    const m1 = (answer: boolean) => {
      const rows = [...party(MIXED, 'S').map(s => (answer ? answering(s) : s)), monster('S', 'brute', 'mythic', 'mythic')];
      return (seed: number): FightRecord => playFight({ rows, rules: OFF, tallyDamage: false }, seed);
    };
    const yes = m1(true), no = m1(false);
    for (let seed = 1; seed <= 40; seed++) expect(yes(seed), `seed ${seed}`).toEqual(no(seed));
  }, workBudget(80));
});
