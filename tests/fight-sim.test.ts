// The balance rows of the reworked fight: one row per bound of docs/agent-handoff/rw/design.md section 6 (per rank where
// the bound names ranks), each played on the real reducer by tests/models/fight-sim.ts with seeded dice. A row is
// `{ name, setup, runs, measure, low, high, lever }`: a new class or bound is a new row. What each miss means, and every
// number moved, is docs/agent-handoff/rw/sim-log.md.
// Split along memoization boundaries with tests/fight-sim-mythics.test.ts (B1..B9, G3, fudge) and
// tests/fight-sim-progression.test.ts (D1..D5, G1/G2/G4/G5, Worldbreaker, Act 1, footprint).
import { fightId } from '../src/core/ids.ts';
import { describe, expect } from 'bun:test';
import { recordSteps, simTest, workBudget } from './models/sim-budget.ts';
import { formulaOf } from '../src/core/registry/ability-kinds.ts';
import { RULES } from '../src/core/rules.ts';
import type { Rank } from '../src/core/rules.ts';
import { difficultyFactor } from '../src/core/gates/difficulty.ts';
import { place } from '../src/core/combat/space.ts';
import { isDamage } from '../src/core/combat/damage-type.ts';
import { reduce } from '../src/core/combat/fight.ts';
import type { Fight } from '../src/core/combat/fight.ts';
import { diceOf } from '../src/core/formula.ts';
import { BUILDS, KIT_BUILDS, MONSTER_ABILITY, PLAIN_OF, SIM_RANKS, abilities, answering, blastsAllowed, controlPolicy, geared, hunter, kiting, monster, playDungeon, playFight, rng, scriptsOff, spending, turnsPolicy, wave2, weaponOrStat } from './models/fight-sim.ts';
import type { Archetype, FightRecord, KitBuild, PenBuild, PenSpend, SimRow } from './models/fight-sim.ts';
import { piece, weaponWeight } from '../src/core/registry/items.ts';
import type { ArmorSlot } from '../src/core/registry/items.ts';
import { kitGear } from '../src/core/hunter/derive.ts';
import type { GearPiece } from '../src/core/hunter/derive.ts';
import { modified, statusKey } from '../src/core/combat/effect-ops.ts';
import type { Status } from '../src/core/combat/effect-ops.ts';
import { monsterRows } from '../src/core/combat/rows.ts';
import { seedMonsters } from '../src/core/registry/monsters.ts';
import { combatantId } from '../src/core/combat/ability-types.ts';
import { tick } from '../src/core/combat/timeline.ts';
import { BUILT_IN_STATUSES } from '../src/core/registry/statuses.ts';
import type { Archetype as MonsterArchetype } from '../src/core/hunter/derive.ts';
import { rowHp } from '../src/core/combat/row-hp.ts';
import { HEMO_VESSELS_12, buildCRankHemomancerRow } from './fixtures/mythic-hunters.ts';
import {
  MIXED,
  OPENINGS,
  RUNS,
  START,
  anyDead,
  at,
  avg,
  edge,
  fmt,
  foe,
  gearedPartyOf,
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
  vsBoss,
  vsPack,
  wins,
  type Measure,
  type Opening,
  type Play,
  type Row,
} from './models/fight-sim-rows.ts';

// ── the setups ──
const duel = (a: Archetype, b: Archetype, rank: Rank, opening: Opening = 'lines') => {
  const rows = once(() => [at(hunter(a, rank), START[opening][0]), at(foe(hunter(b, rank, a === b ? `${b}-foe` : b)), START[opening][1])]);
  return (seed: number): FightRecord[] => [playFight({ rows: rows(), tallyDamage: false }, seed)];
};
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
/**
 * The first build's share of wins, the mean of the two openings (decision 6 of round three: the bound is on the mean).
 * Each opening is printed beside it with its own standard error and no bound: who wins from which distance is for a GM
 * to read, and at the table the party decides the distance.
 */
const bothOpenings = (a: Archetype, b: Archetype, rank: Rank, runs: number): Measure => {
  const ms = OPENINGS.map(o => wins(`${a} v ${b} ${rank} ${o}`, duel(a, b, rank, o), runs));
  return {
    value: mean(ms.map(m => m.value)), se: Math.sqrt(ms.reduce((n, m) => n + m.se ** 2, 0)) / ms.length,
    note: `each opening, no bound: ${OPENINGS.map((o, i) => `${o} ${fmt(ms[i]!.value)} (se ${fmt(ms[i]!.se)}, ${ms[i]!.note})`).join(', ')}`,
  };
};
/** Of the channels begun (all, or only those begun while the boss aimed at the channeler), the share released at full charge. */
const completes = (key: string, play: Play, runs: number, which: 'all' | 'aimed' | 'elsewhere' = 'all'): Measure => {
  const rs = runsOf(key, play, runs).map(r => r[0]!.channels);
  const of = (c: FightRecord['channels']) => which === 'all' ? [c.begun, c.completed] : which === 'aimed' ? [c.aimed.begun, c.aimed.completed] : [c.begun - c.aimed.begun, c.completed - c.aimed.completed];
  const begun = rs.reduce((n, c) => n + of(c)[0]!, 0), done = rs.reduce((n, c) => n + of(c)[1]!, 0), p = begun ? done / begun : NaN;
  return { value: p, se: Math.sqrt(p * (1 - p) / begun), note: `${begun} channels begun in ${runs} fights, ${rs.reduce((n, c) => n + c.broken, 0)} broken in all` };
};
const frontDead = (key: string, play: Play, runs: number, front: string): Measure => share(runsOf(key, play, runs).map(r => r[0]!.dead.includes(front)));

/** The builds of design section 2 and the status build, before the kits. */
const PLAIN_BUILDS = (Object.keys(BUILDS) as Archetype[]).filter(a => !(KIT_BUILDS as readonly string[]).includes(a));
/** The mean HP a same-rank tank loses to one use, as a share of its max HP, for every ability of `builds` but a channel. */
function bestUse(rank: Rank, uses: number, builds: readonly Archetype[] = PLAIN_BUILDS): Measure {
  const results: { label: string; m: Measure }[] = [];
  for (const a of builds) {
    const user = hunter(a, rank, 'user'), tank = foe(hunter('tank', rank, 'tank'));
    for (const ability of user.row.abilities) {
      // a channel, and a use with a price (Violence spends Pain it holds none of here), are not single uses on a fresh body
      if (ability.channel || ability.prices || !ability.effect || !isDamage(ability.effect.type)) continue;
      const gap = ability.range <= 1 ? 1 : 4;
      const rows = [{ ...user.row, place: place(5, 5) }, { ...tank.row, place: place(5, 5 + gap) }];
      const ctx = { rules: RULES };
      let f: Fight | null = reduce(null, { type: 'add', fightId: fightId('use'), rows, openings: [] }, ctx).fight;
      f = reduce(f, { type: 'start', openings: [{ id: rows[0]!.id, d20: 20, tie: 2 }, { id: rows[1]!.id, d20: 1, tie: 1 }] }, ctx).fight;
      const g = rng(rank.charCodeAt(0) * 1000 + ability.id.length);
      const lost: number[] = [];
      for (let i = 0; i < uses; i++) {
        const running = f as Extract<Fight, { phase: 'running' }>;
        const dice = diceOf(formulaOf(ability, RULES)!).map(d => Array.from({ length: d.count }, () => g.int(1, d.sides)).reduce((x, y) => x + y, 0));
        const aim = ability.aim === 'place' ? running.rows[1]!.place : running.rows[1]!.id;
        const r = reduce(running, { type: 'act', by: running.rows[0]!.id, ability: ability.id, aim, rolls: { dice: { [running.rows[1]!.id]: dice }, react: { [running.rows[1]!.id]: g.int(1, 20) } }, force: true }, ctx);
        recordSteps(1);
        if (r.effects.some(e => e.type === 'refused')) throw new Error(`${a} ${ability.id} refused at ${rank}`);
        const after = r.fight!.rows.find(x => x.id === running.rows[1]!.id)!;
        lost.push((rowHp(running.rows[1]!) - rowHp(after)) / running.rows[1]!.sheet.hpMax);
      }
      results.push({ label: `${a} ${ability.id}`, m: avg(lost) });
    }
  }
  const best = results.sort((x, y) => y.m.value - x.m.value)[0]!;
  return { ...best.m, note: `${best.label}; next ${results[1]!.label} ${fmt(results[1]!.m.value)}` };
}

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

const vsMythic = (archetype: MonsterArchetype) => {
  const rows = once(() => [...gearedPartyOf(MIXED, 'S'), monster('S', archetype, 'mythic', 'mythic')]);
  return (seed: number): FightRecord[] => [playFight({ rows: rows(), tallyDamage: false }, seed)];
};
const MONSTER_ARCHETYPES = Object.keys(RULES.fight.archetypes) as MonsterArchetype[];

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
  ...KIT_ROWS,
  ...W2_ROWS,
  ...PEN_ROWS,
  ...BULK_ROWS,
  ...WEAPON_DUTY_ROWS,
  ...GRIEVOUS_ROWS,
  ...VESSEL_ROWS,
  ...KITING_ROWS,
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
