// Scripted mythic balance rows (B1..B9, G3) and GM fudge simulation (split from tests/fight-sim.test.ts along
// memoization boundaries so B1_KEY and B4_KEY caches stay shared inside one worker).
import { describe, expect, test } from 'bun:test';
import { simTest, workBudget } from './models/sim-budget.ts';
import { MYTHICS, MYTHIC_IDS, omensOf } from '../src/core/registry/mythics.ts';
import type { MythicScriptId } from '../src/core/registry/mythics.ts';
import { ANSWERS, answerOutcome } from '../src/core/combat/mythic.ts';
import type { Answer } from '../src/core/combat/mythic.ts';
import { monster, playFight } from './models/fight-sim.ts';
import type { Archetype, FightRecord } from './models/fight-sim.ts';
import {
  B1_KEY,
  MIXED,
  RUNS,
  edge,
  fmt,
  gearedPartyOf,
  inside,
  mean,
  nameOf,
  once,
  ratio,
  runsOf,
  share,
  vsScript,
  wins,
  type Measure,
  type Row,
} from './models/fight-sim-rows.ts';

// ── a mythic's script (notes-11-keystones.md, design B.8): rows B1 to B9 ──
const b1 = (id: MythicScriptId): FightRecord[] => runsOf(B1_KEY(id), vsScript(id), RUNS.mythic).map(r => r[0]!);
const B4_KEY = (id: MythicScriptId) => `three cannons v ${id} S`;
const THREE_CANNONS: readonly Archetype[] = ['cannon', 'cannon', 'cannon'];
const b4 = (id: MythicScriptId): FightRecord[] => runsOf(B4_KEY(id), vsScript(id, ANSWERS, THREE_CANNONS), RUNS.mythic).map(r => r[0]!);
/** The answer kinds an outcome of the script's data names (B5 bounds each): those of an omen in a phase's rotation whose outcome is not `none`. */
function answersOf(id: MythicScriptId): Answer[] {
  const s = MYTHICS[id], rotated = new Set(s.phases.flatMap(p => p.rotation.flatMap(b => (b.kind === 'omen' ? [b.omen as string] : []))));
  const omens = omensOf(s).filter(([k]) => rotated.has(k)).map(([, o]) => o);
  return ANSWERS.filter(k => omens.some(o => answerOutcome(o, k) !== 'none'));
}
/** The scripts whose phases announce an omen: `plain` announces only its doom, so B3 and B5 skip it. */
const OMENED = MYTHIC_IDS.filter(id => answersOf(id).length > 0);
/**
 * The fights of `rs` in which no phase was skipped (row B2): each phase entered is the one after the last, and every phase
 * before the one the fight ended in had a turn of the mythic's (an announce, an act or a landing). The value is the count
 * of fights that break it.
 */
const skipped = (rs: readonly FightRecord[]): Measure => {
  const bad = rs.filter(r => { const p = r.mythic!.phases; return p.some((x, i) => x.phase !== i || (i < p.length - 1 && x.turns === 0)); });
  return { value: bad.length, se: 0, note: `${rs.length} fights; phases reached ${JSON.stringify(countBy(rs, r => String(r.mythic!.phases.length - 1)))}` };
};
const countBy = <T,>(xs: readonly T[], key: (x: T) => string): Record<string, number> => xs.reduce<Record<string, number>>((o, x) => { const k = key(x); o[k] = (o[k] ?? 0) + 1; return o; }, {});
const median = (xs: readonly number[]): number => { const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2); return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
/**
 * Row B7: of the fights the party lost, the share whose first fall came in each phase. The value is the largest share;
 * `floor` reads the least, against its phase's floor (10%, a clock phase 5%), as the share less the floor.
 */
const fallsBy = (id: MythicScriptId): { shares: number[]; n: number } => {
  const lost = b1(id).filter(r => r.winner !== 'party' && r.mythic!.firstFall !== null), n = lost.length;
  return { shares: MYTHICS[id].phases.map((_, i) => lost.filter(r => r.mythic!.firstFall === i).length / n), n };
};
const FALL_FLOOR = (id: MythicScriptId, i: number): number => (MYTHICS[id].phases[i]!.ends === 'clock' ? 0.05 : 0.1);
const fallNote = (id: MythicScriptId): string => { const { shares, n } = fallsBy(id); return `${n} lost fights with a fall; by phase ${shares.map(fmt).join(', ')}`; };
const MULTI = MYTHIC_IDS.filter(id => MYTHICS[id].phases.length > 1);
const HP_LEVER = (id: MythicScriptId) => `MYTHICS['${id}'].hp`;

const SCRIPT_ROWS: readonly Row[] = [
  ...MYTHIC_IDS.map((id): Row => ({
    name: `B1 three hunters at S win 5 to 10% of fights against ${nameOf(id)}`, setup: B1_KEY(id), runs: RUNS.mythic,
    measure: () => wins(B1_KEY(id), vsScript(id), RUNS.mythic), low: 0.05, high: 0.1, lever: HP_LEVER(id),
  })),
  ...MYTHIC_IDS.flatMap((id): Row[] => ([['the mixed party', B1_KEY(id), b1], ['three cannons', B4_KEY(id), b4]] as const).map(([who, key, rs]): Row => ({
    name: `B2 against ${who} ${nameOf(id)} enters every phase in order and takes a turn in each before the next`, setup: key, runs: RUNS.mythic,
    measure: () => skipped(rs(id)), low: 0, high: 0, lever: 'the gate (row-life.ts) and the turn start (fight-turn.ts scriptTurn): a number does not move it',
  }))),
  ...OMENED.map((id): Row => ({
    name: `B3 three hunters who answer no omen win under 1% of fights against ${nameOf(id)}`, setup: `${B1_KEY(id)} answering none`, runs: RUNS.mythic,
    measure: () => wins(`${B1_KEY(id)} answering none`, vsScript(id, []), RUNS.mythic), low: 0, high: 0.01, lever: `the omens' hits and answers of ${id}`,
  })),
  ...MYTHIC_IDS.map((id): Row => ({
    name: `B4 three cannons at S meet every phase of ${nameOf(id)} and win at most 15%`, setup: B4_KEY(id), runs: RUNS.mythic,
    measure: () => wins(B4_KEY(id), vsScript(id, ANSWERS, THREE_CANNONS), RUNS.mythic), low: 0, high: 0.15, lever: `MYTHICS['${id}'] (its bands and clocks)`,
  })),
  ...OMENED.flatMap(id => answersOf(id).map((kind): Row => ({
    name: `B5 three hunters who never answer by ${kind} win at most four fifths of B1's share against ${nameOf(id)}`, setup: `${B1_KEY(id)} without ${kind}`, runs: RUNS.mythic,
    measure: () => ratio(wins(`${B1_KEY(id)} without ${kind}`, vsScript(id, ANSWERS.filter(k => k !== kind)), RUNS.mythic), wins(B1_KEY(id), vsScript(id), RUNS.mythic)),
    low: 0, high: 0.8, lever: `the ${kind} answers of ${id}'s omens`,
  }))),
  ...MYTHIC_IDS.map((id): Row => ({
    name: `B6 no fight against ${nameOf(id)} reaches the 40-round cap`, setup: B1_KEY(id), runs: RUNS.mythic,
    measure: () => ({ value: b1(id).filter(r => r.capped).length, se: 0, note: `${b1(id).filter(r => r.mythic!.enraged !== null).length} of ${RUNS.mythic} reached an enraged turn` }),
    low: 0, high: 0, lever: `${id}'s enraged rotation`,
  })),
  ...MYTHIC_IDS.map((id): Row => ({
    name: `B6 the party wins under 1 in 100 of its fights against ${nameOf(id)} once a doom has landed`, setup: B1_KEY(id), runs: RUNS.mythic,
    measure: () => { const doomed = b1(id).filter(r => r.mythic!.dooms > 0); return { ...share(doomed.map(r => r.winner === 'party')), note: `${doomed.length} of ${RUNS.mythic} fights had a doom land` }; },
    low: 0, high: 0.01, lever: `${id}'s doom (its enraged omen's move)`,
  })),
  ...MULTI.flatMap((id): Row[] => [
    { name: `B7 no phase of ${nameOf(id)} holds over 60% of the first falls in the fights the party loses`, setup: B1_KEY(id), runs: RUNS.mythic,
      measure: () => ({ value: Math.max(...fallsBy(id).shares), se: 0, note: fallNote(id) }), low: 0, high: 0.6, lever: `${id}'s phases (their omens and clocks)` },
    { name: `B7 every phase of ${nameOf(id)} holds at least its floor of the first falls (10%, a clock phase 5%)`, setup: B1_KEY(id), runs: RUNS.mythic,
      measure: () => ({ value: Math.min(...fallsBy(id).shares.map((x, i) => x - FALL_FLOOR(id, i))), se: 0, note: `the least share less its floor; ${fallNote(id)}` }), low: 0, high: Infinity, lever: `${id}'s phases (their omens and clocks)` },
  ]),
  ...MYTHIC_IDS.map((id): Row => ({
    name: `B8 a fight against ${nameOf(id)} lasts 10 to 20 rounds at the median`, setup: B1_KEY(id), runs: RUNS.mythic,
    measure: () => ({ value: median(b1(id).map(r => r.rounds)), se: 0, note: `mean ${fmt(mean(b1(id).map(r => r.rounds)))}` }), low: 10, high: 20, lever: `${id}'s clocks`,
  })),
  ...MYTHIC_IDS.map((id): Row => ({
    name: `B9 no keystone pair of three Focused builds moves the share won against ${nameOf(id)} out of 5 to 10%`, setup: `keystones v ${id}`, runs: 0,
    measure: () => { throw new Error('B9 waits for unit K5'); }, low: 0.05, high: 0.1, lever: 'keystone amounts (registry/keystones.ts)',
  })),
];

const G3_ROW: Row = {
  name: 'G3 three hunters wearing six middle items average 5 to 10% across mythics at S', setup: 'geared v mythics S', runs: MYTHIC_IDS.length * RUNS.mythic,
  measure: () => {
    const ms = MYTHIC_IDS.map(id => ({ id, m: wins(B1_KEY(id), vsScript(id), RUNS.mythic) }));
    return {
      value: mean(ms.map(x => x.m.value)),
      se: Math.sqrt(ms.reduce((n, x) => n + x.m.se ** 2, 0)) / ms.length,
      note: ms.map(x => `${x.id} ${fmt(x.m.value)}`).join(', '),
    };
  },
  low: 0.05, high: 0.10, lever: 'kinds.mythic.{hp, armor} and mythic script HP',
};

const ROWS: readonly Row[] = [...SCRIPT_ROWS, G3_ROW];

/**
 * The rows outside their bound, with the value measured: each stays `todo` until a change in RULES.fight brings it inside
 * (docs/agent-handoff/rw/sim-log.md says why each misses). The rule calls are the lead's.
 */
const OPEN: Readonly<Record<string, string>> = {
  ...Object.fromEntries(MYTHIC_IDS.map(id => [`B9 no keystone pair of three Focused builds moves the share won against ${nameOf(id)} out of 5 to 10%`,
    'not measured: unit K4 puts keystones on a row and K5 builds the Focused parties and K5\'s own rows, which B9 shares'])),
};

describe('scripted mythic bounds (design B.8 and G3)', () => {
  simTest('every open row names a row of the table', () => {
    expect(Object.keys(OPEN).filter(name => !ROWS.some(r => r.name === name))).toEqual([]);
  }, workBudget(0));
  for (const row of ROWS) {
    const open = OPEN[row.name];
    if (open) { test.todo(`${row.name} (${open})`); continue; }
    simTest(row.name, () => {
      const m = row.measure();
      const bound = `${fmt(row.low)} to ${fmt(row.high)}`;
      console.log(`  ${inside(row, m) ? 'in ' : 'OUT'}${edge(row, m)}  ${row.name}: ${fmt(m.value)} (se ${fmt(m.se)}, ${row.runs} runs), bound ${bound}, lever ${row.lever}${m.note ? `; ${m.note}` : ''}`);
      expect(m.value).toBeGreaterThanOrEqual(row.low);
      expect(m.value).toBeLessThanOrEqual(row.high);
    }, row.runs > 1500 ? workBudget(row.runs) : undefined);
  }
});

// ── what the GM's fudge does to a mythic (notes-8-fudge.md section 4) ──
const FUDGE_STEPS = [0, 1, 2, 3, 4, 5] as const;
const weightedMythic = (n: number) => {
  const rows = once(() => [...gearedPartyOf(MIXED, 'S'), monster('S', 'brute', 'mythic', 'mythic')]);
  const fudge = { sides: { party: n, foe: 0 }, rows: {}, forced: {} };
  return (seed: number): FightRecord[] => [playFight({ rows: rows(), fudge, tallyDamage: false }, seed)];
};

describe('the GM\'s fudge on a party of 3 against a mythic', () => {
  simTest('the win rate does not fall as the hunters\' weight rises, and at 0 it is 5 to 10%', () => {
    const rates = FUDGE_STEPS.map(n => ({ n, m: wins(`mixed v brute mythic S fudge +${n}`, weightedMythic(n), RUNS.mythic) }));
    console.log(['  hunters  win rate (se)', ...rates.map(({ n, m }) => `  +${n}       ${(100 * m.value).toFixed(1)}% (${(100 * m.se).toFixed(1)})  ${m.note}`)].join('\n'));
    expect(rates[0]!.m.value).toBeGreaterThanOrEqual(0.05);
    expect(rates[0]!.m.value).toBeLessThanOrEqual(0.1);
    for (let i = 1; i < rates.length; i++) expect(rates[i]!.m.value, `+${rates[i]!.n} against +${rates[i - 1]!.n}`).toBeGreaterThanOrEqual(rates[i - 1]!.m.value);
  }, workBudget(FUDGE_STEPS.length * RUNS.mythic));
});
