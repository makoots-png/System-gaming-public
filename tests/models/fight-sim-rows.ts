// Shared setups, memoized runner, and measures for the split balance simulation test files:
// tests/fight-sim.test.ts, tests/fight-sim-kits.test.ts, tests/fight-sim-gear.test.ts,
// tests/fight-sim-mythics.test.ts, and tests/fight-sim-progression.test.ts.
import { fightId } from '../../src/core/ids.ts';
import { RULES } from '../../src/core/rules.ts';
import type { Rank } from '../../src/core/rules.ts';
import { formulaOf } from '../../src/core/registry/ability-kinds.ts';
import { isDamage } from '../../src/core/combat/damage-type.ts';
import { reduce } from '../../src/core/combat/fight.ts';
import type { Fight } from '../../src/core/combat/fight.ts';
import { rowHp } from '../../src/core/combat/row-hp.ts';
import { diceOf } from '../../src/core/formula.ts';
import { place } from '../../src/core/combat/space.ts';
import type { Place } from '../../src/core/combat/space.ts';
import { MYTHICS } from '../../src/core/registry/mythics.ts';
import type { MythicScriptId } from '../../src/core/registry/mythics.ts';
import { ANSWERS } from '../../src/core/combat/mythic.ts';
import type { Answer } from '../../src/core/combat/mythic.ts';
import { BUILDS, KIT_BUILDS, abilities, answering, geared, hunter, monster, playFight, rng, scripted, scriptsOn } from './fight-sim.ts';
import type { Archetype, FightRecord, Plan, SimRow } from './fight-sim.ts';
import { recordSteps } from './sim-budget.ts';

export const once = <T>(make: () => T): (() => T) => { let v: T | undefined; return () => (v ??= make()); };
export const foe = (s: SimRow): SimRow => ({ ...s, row: { ...s.row, side: 'foe' } });
export const at = (s: SimRow, p: Place | null): SimRow => ({ ...s, row: { ...s.row, place: p } });

/** Where a duel starts: the default lines, 8 tiles apart, or side by side. */
export type Opening = 'lines' | 'adjacent';
export const OPENINGS: readonly Opening[] = ['lines', 'adjacent'];
export const START: { readonly [O in Opening]: readonly [Place | null, Place | null] } = { lines: [null, null], adjacent: [place(0, 2), place(0, 3)] };
export const MIXED: readonly Archetype[] = ['tank', 'bruiser', 'cannon'];
export const RUNS = { even: 400, tenth: 150, quarter: 300, twentieth: 100, mythic: 600 } as const;

export const pack = (rank: Rank) => [1, 2, 3].map(i => monster(rank, 'brute', 'normal', `brute-${i}`));
export const party = (ids: readonly Archetype[], rank: Rank): SimRow[] => ids.map((a, i) => hunter(a, rank, ids.indexOf(a) === i ? a : `${a}-${i}`));
export const vsPack = (ids: readonly Archetype[], rank: Rank, tallyDamage = false) => {
  const rows = once(() => [...party(ids, rank), ...pack(rank)]);
  return (seed: number): FightRecord[] => [playFight({ rows: rows(), tallyDamage }, seed)];
};
export const vsBoss = (ids: readonly Archetype[], rank: Rank, channel: Plan['channel'] = 'none', tallyDamage = false) => {
  const rows = once(() => [...party(ids, rank), monster(rank, 'brute', 'boss', 'boss')]);
  return (seed: number): FightRecord[] => [playFight({ rows: rows(), plan: { channel }, tallyDamage }, seed)];
};
/** The geared mixed party (six middle items) at `rank` (balance plan section 4, row M1, retuned t157u). */
export const gearedPartyOf = (ids: readonly Archetype[], rank: Rank, R = RULES): SimRow[] =>
  ids.map((a, i) => geared(a, rank, ids.indexOf(a) === i ? a : `${a}-${i}`, R));

export const SCRIPTED = scriptsOn();
export const answeringParty = (ids: readonly Archetype[], kinds: readonly Answer[]): SimRow[] => gearedPartyOf(ids, 'S', SCRIPTED).map(s =>
  answering(s.row.id === 'tank' ? { ...s, row: { ...s.row, abilities: [...s.row.abilities, abilities(SCRIPTED).stun] } } : s, kinds));
export const vsScript = (id: MythicScriptId, kinds: readonly Answer[] = ANSWERS, ids: readonly Archetype[] = MIXED) => {
  const rows = once(() => [...answeringParty(ids, kinds), scripted(id, SCRIPTED)]);
  return (seed: number): FightRecord[] => [playFight({ rows: rows(), rules: SCRIPTED, tallyDamage: false }, seed)];
};
export const nameOf = (id: MythicScriptId): string => MYTHICS[id].name;
export const B1_KEY = (id: MythicScriptId) => `mixed v ${id} S`;

export type Play = (seed: number) => FightRecord[];
const cache = new Map<string, FightRecord[][]>();
/** Every run of a setup, played once and shared by the rows that read it. */
export function runsOf(key: string, play: Play, runs: number): FightRecord[][] {
  const k = `${key}/${runs}`;
  if (!cache.has(k)) cache.set(k, Array.from({ length: runs }, (_, i) => play(1 + i)));
  return cache.get(k)!;
}

export type Measure = { value: number; se: number; note: string };
export type Row = { name: string; setup: string; runs: number; measure: () => Measure; low: number; high: number; lever: string };

export const mean = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
export const sd = (xs: readonly number[]): number => { const m = mean(xs); return Math.sqrt(mean(xs.map(x => (x - m) ** 2))); };
export const share = (xs: readonly boolean[]): Measure => {
  const p = xs.filter(Boolean).length / xs.length;
  return { value: p, se: Math.sqrt(p * (1 - p) / xs.length), note: '' };
};
export const avg = (xs: readonly number[]): Measure => ({ value: mean(xs), se: sd(xs) / Math.sqrt(xs.length), note: '' });
export const ratio = (a: Measure, b: Measure): Measure => {
  if (a.value === 0 && b.value === 0) return { value: NaN, se: NaN, note: 'neither dies' };
  const r = a.value / b.value;
  return { value: r, se: Math.abs(r) * Math.sqrt((a.se / a.value) ** 2 + (b.se / b.value) ** 2), note: `${fmt(a.value)} over ${fmt(b.value)}` };
};
export const fmt = (n: number): string => Number.isFinite(n) ? (Math.abs(n) >= 10 ? n.toFixed(1) : n.toFixed(3)) : Number.isNaN(n) ? 'none' : 'no limit';
export const capNote = (runs: FightRecord[][]): string => {
  const c = runs.flat().filter(r => r.capped).length;
  return c ? `${c} fights hit the cap` : '';
};
export const wins = (key: string, play: Play, runs: number, side: 'party' | 'foe' = 'party'): Measure => {
  const rs = runsOf(key, play, runs);
  return { ...share(rs.map(r => r[0]!.winner === side)), note: [capNote(rs), `mean ${mean(rs.map(r => r[0]!.rounds)).toFixed(1)} rounds`].filter(Boolean).join('; ') };
};
export const rounds = (key: string, play: Play, runs: number, won = false): Measure => {
  const rs = runsOf(key, play, runs).map(r => r[0]!).filter(r => !won || r.winner === 'party');
  return { ...avg(rs.map(r => r.rounds)), note: `${rs.filter(r => r.winner === 'party').length} of ${runs} won` };
};
export const anyDead = (key: string, play: Play, runs: number): Measure => share(runsOf(key, play, runs).map(r => r[0]!.dead.length > 0));
/** The rounds `slow` takes over those `fast` takes, fight by fight on the same seeds (the paired difference and its error). */
export const roundsOver = (slow: FightRecord[][], fast: FightRecord[][]): Measure => {
  const d = slow.map((r, i) => r[0]!.rounds - fast[i]![0]!.rounds);
  return { ...avg(d), note: `${fmt(mean(slow.map(r => r[0]!.rounds)))} over ${fmt(mean(fast.map(r => r[0]!.rounds)))} rounds` };
};
export const inside = (r: Row, m: Measure): boolean => m.value >= r.low && m.value <= r.high;
export const edge = (r: Row, m: Measure): string => inside(r, m) && Math.min(m.value - r.low, r.high - m.value) < m.se ? ' near' : '';

export const duel = (a: Archetype, b: Archetype, rank: Rank, opening: Opening = 'lines') => {
  const rows = once(() => [at(hunter(a, rank), START[opening][0]), at(foe(hunter(b, rank, a === b ? `${b}-foe` : b)), START[opening][1])]);
  return (seed: number): FightRecord[] => [playFight({ rows: rows(), tallyDamage: false }, seed)];
};

/**
 * The first build's share of wins, the mean of the two openings (decision 6 of round three: the bound is on the mean).
 * Each opening is printed beside it with its own standard error and no bound: who wins from which distance is for a GM
 * to read, and at the table the party decides the distance.
 */
export const bothOpenings = (a: Archetype, b: Archetype, rank: Rank, runs: number): Measure => {
  const ms = OPENINGS.map(o => wins(`${a} v ${b} ${rank} ${o}`, duel(a, b, rank, o), runs));
  return {
    value: mean(ms.map(m => m.value)), se: Math.sqrt(ms.reduce((n, m) => n + m.se ** 2, 0)) / ms.length,
    note: `each opening, no bound: ${OPENINGS.map((o, i) => `${o} ${fmt(ms[i]!.value)} (se ${fmt(ms[i]!.se)}, ${ms[i]!.note})`).join(', ')}`,
  };
};

/** The builds of design section 2 and the status build, before the kits. */
export const PLAIN_BUILDS = (Object.keys(BUILDS) as Archetype[]).filter(a => !(KIT_BUILDS as readonly string[]).includes(a));

/** The mean HP a same-rank tank loses to one use, as a share of its max HP, for every ability of `builds` but a channel. */
export function bestUse(rank: Rank, uses: number, builds: readonly Archetype[] = PLAIN_BUILDS): Measure {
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
