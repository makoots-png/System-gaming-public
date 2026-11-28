// Kiting under Move + Action (docs/guide/combat.md): a turn is one free walk of up to a stride, then one action that ends
// it, and a pass after a walk costs the walk. A ranged row that backs away and shoots each turn must not stay out of the
// reach of an equal melee row, or moving would be a way to never be hit. The fight is scripted, not the sim's policies:
// both rows are the same build at the same rank (equal speed and stride), each with so much HP that the fight lasts,
// on the default lines of an open arena.
import { fightId } from '../src/core/ids.ts';
import { describe, expect, test } from 'bun:test';
import { reduce } from '../src/core/combat/fight.ts';
import type { Running } from '../src/core/combat/fight.ts';
import { playBegin, playStep } from '../src/core/combat/play.ts';
import type { Play, Played } from '../src/core/combat/play.ts';
import { noSecondWalk } from '../src/core/combat/policy.ts';
import type { Policy, TurnChoice } from '../src/core/combat/policy.ts';
import { spotOf, stepAway, stepToward } from '../src/core/combat/fight-view.ts';
import { dist, tiles } from '../src/core/combat/space.ts';
import { combatantId } from '../src/core/combat/ability-types.ts';
import type { Body } from '../src/core/combat/effect-ops.ts';
import { atHp } from './fixtures/life.ts';
import { RULES } from '../src/core/rules.ts';
import { ATTACK_ID } from '../src/core/registry/abilities.ts';
import { builtIns, hunter } from './models/fight-sim.ts';

const R = RULES, LIMITS = { capRounds: 40, endAtRounds: null };
const RANGED = combatantId('ranged'), MELEE = combatantId('melee');
/** The row `me` faces: the other one. */
const other = (f: Running, me: Body): Body => f.rows.find(r => r.id !== me.id)!;

/** The ranged row's script: walk to the tile farthest from the melee row, then shoot it if it is in range, else wait. */
const archer: Policy = (f, me) => {
  const foe = other(f, me);
  if (!f.turnMoved) {
    const away = stepAway(f.rows.map(spotOf), me.id, foe.id, me.sheet.stride, f.grid);
    if (away) return { type: 'move', to: away.place };
  }
  const bow = me.abilities.find(a => a.id === ATTACK_ID)!;
  return dist(me.place, foe.place) <= bow.range ? { type: 'act', ability: bow, aim: foe.id } : { type: 'pass' };
};
/** The melee row's script: strike when it stands beside the ranged row, else walk toward it and strike if now beside it, else wait. */
const brawler: Policy = (f, me) => {
  const foe = other(f, me), strike = me.abilities.find(a => a.id === ATTACK_ID)!;
  const hit: TurnChoice = { type: 'act', ability: strike, aim: foe.id };
  if (dist(me.place, foe.place) <= strike.range) return hit;
  const near = !f.turnMoved ? stepToward(f.rows.map(spotOf), me.id, foe.id, me.sheet.stride, f.grid) : null;
  return near ? { type: 'move', to: near.place } : { type: 'pass' };
};

/**
 * The two rows on the default lines: the same speed build at C (equal speed and stride). The archer shoots a standard
 * action's shot from 12 tiles and the brawler strikes from 1 tile, both of one pace, so the rows differ only in reach.
 */
function arena(): Running {
  const shot = { ...builtIns(R).strike, range: tiles(12) };
  const archerRow = { ...hunter('speed', 'C', 'ranged', R).row, side: 'party' as const, abilities: [shot] };
  const brawlerRow = { ...hunter('speed', 'C', 'melee', R).row, side: 'foe' as const, abilities: [builtIns(R).strike] };
  const made = reduce(null, { type: 'add', fightId: fightId('kiting'), rows: [archerRow, brawlerRow], openings: [] }, { rules: R }).fight;
  if (made?.phase !== 'setup') throw new Error('the rows did not make a fight');
  const begun = playBegin(made, 5, R).play.fight;
  if (begun.phase !== 'running') throw new Error('the fight did not begin');
  return begun;
}

describe('a ranged row that steps back does not stay out of reach', () => {
  test('a ranged row that steps back and shoots every turn does not stay out of an equal melee row\'s reach', () => {
    const start = arena();
    const a = start.rows.find(r => r.id === RANGED)!, m = start.rows.find(r => r.id === MELEE)!;
    expect(a.sheet.speed, 'equal speed').toBe(m.sheet.speed);
    expect(a.sheet.stride, 'equal stride').toBe(m.sheet.stride);
    expect(dist(a.place, m.place), 'the default lines are apart').toBeGreaterThan(1);
    const policyOf = (me: Body): Policy => (f, b, rules) => noSecondWalk(f, (me.id === MELEE ? brawler : archer)(f, b, rules));
    // a turn of the melee row is a step that ends it: a strike or a pass (a walk keeps the turn)
    const turns: ('strike' | 'wait')[] = [];
    let p: Play = { fight: start, source: 5, down: [], capped: false, steps: 0, spent: [] };
    for (let i = 0; i < 400 && p.fight.phase === 'running' && turns.length < 24; i++) {
      const whole = { ...p.fight, rows: p.fight.rows.map(r => atHp(r, r.sheet.hpMax)) } as Running;
      const s: Played = playStep({ ...p, fight: whole }, policyOf, LIMITS, R);
      p = s.play;
      if (s.me?.id === MELEE && s.choice && s.choice.type !== 'move') turns.push(s.choice.type === 'act' ? 'strike' : 'wait');
    }
    expect(p.fight.phase === 'ended' ? JSON.stringify(p.fight.summary) + turns.join() : 'running', 'neither row falls in this fight').toBe('running');
    const first = turns.indexOf('strike');
    expect(first, `the melee row strikes within 12 of its turns (${turns.join(', ')})`).toBeGreaterThanOrEqual(0);
    expect(first).toBeLessThan(12);
    expect(turns.slice(first + 1, first + 9), `and on each of its next 8 turns (${turns.join(', ')})`).toEqual(Array(8).fill('strike'));
  });
});
