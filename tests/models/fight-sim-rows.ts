// Shared setups, memoized runner, and measures for the split balance simulation test files:
// tests/fight-sim.test.ts, tests/fight-sim-mythics.test.ts, and tests/fight-sim-progression.test.ts.
import { RULES } from '../../src/core/rules.ts';
import type { Rank } from '../../src/core/rules.ts';
import { place } from '../../src/core/combat/space.ts';
import type { Place } from '../../src/core/combat/space.ts';
import { MYTHICS } from '../../src/core/registry/mythics.ts';
import type { MythicScriptId } from '../../src/core/registry/mythics.ts';
import { ANSWERS } from '../../src/core/combat/mythic.ts';
import type { Answer } from '../../src/core/combat/mythic.ts';
import { abilities, answering, geared, hunter, monster, playFight, scripted, scriptsOn } from './fight-sim.ts';
import type { Archetype, FightRecord, Plan, SimRow } from './fight-sim.ts';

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
