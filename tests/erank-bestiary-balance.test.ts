// Balance and sprite-resolution checks for the B1b E-rank bestiary expansion (5 regulars, 1 elite, 3 real E bosses).
import { describe, expect } from 'bun:test';
import { recordSteps, simTest, workBudget } from './models/sim-budget.ts';
import { RULES } from '../src/core/rules.ts';
import { freshSave } from '../src/core/save.ts';
import { PREGENS, starterCampaign } from '../src/core/starter.ts';
import { isRefused } from '../src/core/save-step.ts';
import { confirm, raiseMany } from '../src/core/hunter/progress.ts';
import { refill } from '../src/core/hunter/vitals.ts';
import { hunterSheet } from '../src/core/hunter/sheet.ts';
import { monsterSheetOf, seedMonsters } from '../src/core/registry/monsters.ts';
import { monsterFigure } from '../src/core/combat/row-figure.ts';
import type { SpritePngId } from '../src/core/registry/sprites/figure-sheet.ts';
import { hunterRow, monsterRows } from '../src/core/combat/rows.ts';
import { combatantId } from '../src/core/combat/ability-types.ts';
import { reduce } from '../src/core/combat/fight.ts';
import { IDLE, oddsStep, readOdds } from '../src/core/combat/odds.ts';
import type { OddsRun } from '../src/core/combat/odds.ts';
import { scaleMonsterForParty } from '../src/core/gates/party-scale.ts';
import { soloFight } from '../src/core/gates/solo.ts';
import { DEFAULT_DIFFICULTY } from '../src/core/gates/difficulty.ts';
import { fightId, seedId } from '../src/core/ids.ts';
import { dev } from './fixtures/ids.ts';

const AT = '2026-12-08T12:00:00.000Z';
const ENV = { now: new Date(AT), newDeviceId: () => dev('d-b1b'), newDeviceToken: () => 'tok-b1b-1234567890' };
const MONSTERS = seedMonsters(RULES);
const seed = (slug: string) => MONSTERS.find(m => m.id === seedId<'m'>(slug))!;

function starterPartyOf4() {
  const s0 = starterCampaign(freshSave(ENV, { onboarded: false }), { at: AT, cap: RULES.logCap }, RULES);
  if (isRefused(s0)) throw new Error(s0.why);
  const pregenNames = new Set(PREGENS.map(p => p.name));
  return s0.hunters.filter(h => pregenNames.has(h.name)).map(h => {
    if (h.name !== 'Tessa Corbin') return h;
    const r = raiseMany(h, { pow: 8, ctl: 4 }, RULES);
    if (isRefused(r)) throw new Error(r.why);
    const d = confirm(r);
    return { ...d, ...refill(d, hunterSheet(d, RULES).sheet) };
  });
}

function runOdds(foes: readonly { slug: string; count: number; role: 'pack' | 'boss' }[], runs = 100) {
  const party = starterPartyOf4();
  const gate = { difficulty: { gate: { at: 'set' as const, level: 5 as const }, boss: { at: 'follows' as const } } };
  const hRows = party.map((h, i) => hunterRow(h, combatantId(`h${i + 1}`), RULES));
  let k = 0;
  const fRows = foes.flatMap(f =>
    monsterRows(
      scaleMonsterForParty(seed(f.slug), gate, f.role, 4, RULES),
      Array.from({ length: f.count }, () => combatantId(`m${++k}`)),
      RULES,
    ),
  );
  const added = reduce(null, { type: 'add', fightId: fightId('b1b'), rows: [...hRows, ...fRows], openings: [] }, { rules: RULES });
  let r: OddsRun = oddsStep(IDLE, { type: 'ask', fight: added.fight as never, seed: 2026, of: runs }, RULES);
  while (r.state === 'running') {
    r = oddsStep(r, { type: 'step', commands: 500 }, RULES);
    recordSteps(500);
  }
  if (r.state !== 'done') throw new Error('oddsStep did not finish');
  const rd = readOdds(r.odds);
  const medHp = rd.party.reduce((s, p) => s + p.hp.mid / p.hpMax, 0) / rd.party.length;
  const anyDead = r.odds.ends.filter(e => Object.values(e.party).some(p => p.life === 'dead')).length / r.odds.ends.length;
  return { won: rd.won, rounds: rd.rounds.mid, medHp, anyDead };
}

describe('B1b E-rank bestiary roster, sprites, and balance bands', () => {
  simTest('all 9 new E-rank seeds carry expected kinds, footprints, non-scripted status, and PNG figure mappings', () => {
    const expected: readonly [string, 'normal' | 'elite' | 'boss', SpritePngId | null, { w: number; h: number } | undefined][] = [
      ['tunnel-rat', 'normal', 'enemy-tunnel-rat', undefined],
      ['mire-stalker', 'normal', 'enemy-mire-stalk', undefined],
      ['hollow-thrall', 'normal', 'enemy-thrall', undefined],
      ['ash-wisp', 'normal', 'enemy-ash-wisp', undefined],
      ['rustbone-sentinel', 'normal', 'enemy-rustbone', undefined],
      ['chitin-ravager', 'elite', 'enemy-chitin-rav', undefined],
      ['broodmother-centipede', 'boss', 'enemy-broodmother', undefined],
      ['crypt-warden', 'boss', 'enemy-crypt-ward', undefined],
      ['sump-troll', 'boss', 'enemy-giant', { w: 2, h: 2 }],
    ];
    for (const [slug, kind, fig, foot] of expected) {
      const m = seed(slug);
      expect(m, slug).toBeDefined();
      expect([m.rank, m.kind, m.scripted], slug).toEqual(['E', kind, undefined]);
      expect(m.foot, slug).toEqual(foot);
      expect(monsterFigure(m), slug).toBe(fig);
      expect(monsterSheetOf(m, RULES).hpMax, slug).toBeGreaterThan(0);
    }
  }, workBudget(0));

  // Measured steps: 42,500 (party) and 25,500 (solo); a step here is 500 odds commands.
  simTest('party of 4 E-rank starters clears normal packs, elite pack, and all 3 E bosses inside B1b balance bands', () => {
    const normalScenarios: readonly [string, { slug: string; count: number; role: 'pack' }[]][] = [
      ['3 Tunnel Rats', [{ slug: 'tunnel-rat', count: 3, role: 'pack' }]],
      ['2 Mire Stalkers + 1 Ash Wisp', [{ slug: 'mire-stalker', count: 2, role: 'pack' }, { slug: 'ash-wisp', count: 1, role: 'pack' }]],
      ['2 Hollow Thralls + 1 Rustbone Sentinel', [{ slug: 'hollow-thrall', count: 2, role: 'pack' }, { slug: 'rustbone-sentinel', count: 1, role: 'pack' }]],
    ];
    for (const [label, foes] of normalScenarios) {
      const res = runOdds(foes);
      expect(res.won, `${label} win`).toBeGreaterThanOrEqual(0.95);
      expect(res.rounds, `${label} rounds`).toBeGreaterThanOrEqual(2.5);
      expect(res.rounds, `${label} rounds`).toBeLessThanOrEqual(5.0);
      expect(res.medHp, `${label} medHp`).toBeGreaterThanOrEqual(0.75);
      expect(res.anyDead, `${label} anyDead`).toBeLessThanOrEqual(0.10);
    }

    const elite = runOdds([{ slug: 'chitin-ravager', count: 1, role: 'pack' }, { slug: 'mire-stalker', count: 2, role: 'pack' }]);
    expect(elite.won, 'Chitin Ravager + 2 win').toBeGreaterThanOrEqual(0.90);
    expect(elite.rounds, 'Chitin Ravager + 2 rounds').toBeGreaterThanOrEqual(4.0);
    expect(elite.rounds, 'Chitin Ravager + 2 rounds').toBeLessThanOrEqual(6.0);
    expect(elite.medHp, 'Chitin Ravager + 2 medHp').toBeGreaterThanOrEqual(0.70);

    for (const slug of ['broodmother-centipede', 'crypt-warden', 'sump-troll'] as const) {
      const solo = runOdds([{ slug, count: 1, role: 'boss' }]);
      expect(solo.won, `${slug} alone win`).toBeGreaterThanOrEqual(0.90);
      expect(solo.rounds, `${slug} alone rounds`).toBeGreaterThanOrEqual(4.5);
      expect(solo.rounds, `${slug} alone rounds`).toBeLessThanOrEqual(7.0);
      expect(solo.medHp, `${slug} alone medHp`).toBeGreaterThanOrEqual(0.75);
    }

    const bossPacks: readonly [string, { slug: string; count: number; role: 'pack' | 'boss' }[]][] = [
      ['Broodmother + 2 Mire Stalkers', [{ slug: 'broodmother-centipede', count: 1, role: 'boss' }, { slug: 'mire-stalker', count: 2, role: 'pack' }]],
      ['Crypt Warden + 2 Hollow Thralls', [{ slug: 'crypt-warden', count: 1, role: 'boss' }, { slug: 'hollow-thrall', count: 2, role: 'pack' }]],
      ['Sump Troll + 2 Tunnel Rats', [{ slug: 'sump-troll', count: 1, role: 'boss' }, { slug: 'tunnel-rat', count: 2, role: 'pack' }]],
    ];
    for (const [label, foes] of bossPacks) {
      const res = runOdds(foes);
      expect(res.won, `${label} win`).toBeGreaterThanOrEqual(0.85);
      expect(res.rounds, `${label} rounds`).toBeGreaterThanOrEqual(6.0);
      expect(res.rounds, `${label} rounds`).toBeLessThanOrEqual(8.5);
      expect(res.medHp, `${label} medHp`).toBeGreaterThanOrEqual(0.55);
    }
  }, workBudget(0, 64_000));

  simTest('lone E-rank starter clears personal gate against every new E regular with >= 90% avg win and >= 50% avg med HP', () => {
    const party = starterPartyOf4();
    for (const slug of ['tunnel-rat', 'mire-stalker', 'hollow-thrall', 'ash-wisp', 'rustbone-sentinel'] as const) {
      const m = scaleMonsterForParty(seed(slug), { difficulty: DEFAULT_DIFFICULTY }, 'pack', 1, RULES);
      let winSum = 0, hpSum = 0;
      for (const h of party) {
        const built = soloFight(h, {
          gate: { kind: 'personal', id: 'pg_1' as never },
          name: 'Personal Gate',
          rank: 'E',
          boss: false,
          monsters: [{ id: seedId<'m'>(slug), monster: m, count: 1 }],
          statuses: {},
        }, RULES);
        expect(built, `${slug} soloFight`).not.toBeNull();
        if (!built) continue;
        let r: OddsRun = oddsStep(IDLE, { type: 'ask', fight: built.fight, seed: 2026, of: 100 }, built.R);
        while (r.state === 'running') {
          r = oddsStep(r, { type: 'step', commands: 500 }, built.R);
          recordSteps(500);
        }
        if (r.state !== 'done') throw new Error('solo odds failed');
        const rd = readOdds(r.odds);
        winSum += rd.won;
        hpSum += rd.party[0]!.hp.mid / rd.party[0]!.hpMax;
      }
      expect(winSum / party.length, `${slug} solo avg win`).toBeGreaterThanOrEqual(0.90);
      expect(hpSum / party.length, `${slug} solo avg med HP`).toBeGreaterThanOrEqual(0.50);
    }
  }, workBudget(0, 39_000));
});
