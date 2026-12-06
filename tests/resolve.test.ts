import { describe, expect, test } from 'bun:test';
import { RULES } from '../src/core/rules.ts';
import { baseStats } from '../src/core/stats.ts';
import type { StatKey, Stats } from '../src/core/stats.ts';
import { kitGear, NO_TWEAK, share } from '../src/core/hunter/derive.ts';
import type { Archetype, Kit, MonsterKind, Sheet } from '../src/core/hunter/derive.ts';
import { parseFormula } from '../src/core/formula.ts';
import { openGrid, percent, place, tiles } from '../src/core/combat/space.ts';
import type { Foot, Grid, Place, Side, Terrain } from '../src/core/combat/space.ts';
import { tick } from '../src/core/combat/timeline.ts';
import { abilityId, combatantId } from '../src/core/combat/ability-types.ts';
import type { Ability, AbilityKind, Outcome } from '../src/core/combat/ability-types.ts';
import { modified, statusKey, statusOn, withMoved } from '../src/core/combat/effect-ops.ts';
import type { Body, Op, Origin, StackDef, Status, StatusDef, UseOp } from '../src/core/combat/effect-ops.ts';
import { abilityOf } from '../src/core/registry/ability-kinds.ts';
import { afterDefence, needs, resolve, usable } from '../src/core/combat/resolve.ts';
import type { Aim, Resolved, Rolls } from '../src/core/combat/resolve.ts';
import { rng } from './models/fight-play.ts';
import { rowHp } from '../src/core/combat/row-hp.ts';
import { heldDieId } from '../src/core/combat/standing.ts';
import { LEVELS } from '../src/core/combat/sight-levels.ts';
import type { Level } from '../src/core/combat/sight-levels.ts';
import { drainWords, landOps, reached } from '../src/core/combat/land.ts';
import { mythicStart } from '../src/core/combat/mythic.ts';
import { cooldownOf } from '../src/core/combat/charge.ts';
import { atHp, lifeAt } from './fixtures/life.ts';
import type { RowPatch } from './fixtures/life.ts';

const GRID = openGrid(20, 14);
const NOW = tick(5000);
const formula = (text: string) => { const p = parseFormula(text, RULES); if (!p.ok) throw new Error(p.error); return p.formula; };

// The paper's builds at C (table 2.1): main 63, second 33.
const C_BUILDS: Record<string, [StatKey, StatKey, Kit]> = {
  bruiser: ['str', 'vit', 'medium'], speed: ['agi', 'str', 'light'], cannon: ['pow', 'ctl', 'light'], tank: ['vit', 'str', 'heavy'], support: ['pre', 'dis', 'light'],
};
const hunterOrigin = (build: string): Origin => {
  const [main, second, kit] = C_BUILDS[build]!;
  const stats: Stats = { ...baseStats(RULES.fight), [main]: 63, [second]: 33 };
  return { kind: 'hunter', build: { stats, level: 20, gear: kitGear(kit, RULES), perks: {} } };
};
const monsterOrigin = (archetype: Archetype, monsterKind: MonsterKind = 'normal'): Origin => ({ kind: 'monster', name: 'Monster', rank: 'C', archetype, monsterKind, tweak: NO_TWEAK });

function body(id: string, origin: Origin, at: Place, side: Side, o: RowPatch<Body> = {}, sheet: Partial<Sheet> = {}): Body {
  const m = modified(origin, [], RULES), s = { ...m.sheet, ...sheet }, { kind, hp, ...rest } = o;
  return {
    id: combatantId(id), side, ...lifeAt(kind ?? (origin.kind === 'hunter' ? 'hunter' : 'monster'), hp ?? s.hpMax), origin, tier: 2, stats: m.stats, sheet: s, place: at,
    mana: s.manaMax, fatigue: 0, shield: null, stagger: null, channel: null, threat: origin.kind === 'monster' ? {} : null,
    statuses: [], readyAt: {}, abilities: [], intent: null, holder: null, xp: 0, mythic: null, name: 'Body', at: NOW, speed: s.speed, tie: 0, ...rest,
  } as Body;
}
const ability = (kind: AbilityKind, o: Partial<Ability> = {}, text?: string): Ability => {
  const a = abilityOf(kind, { id: abilityId(kind), name: kind }, RULES);
  return { ...a, ...(text ? { effect: { type: a.effect!.type, by: 'hand', formula: formula(text) } as Ability['effect'] } : {}), ...o };
};
const rolls = (dice: Record<string, number[]>, react: Record<string, number> = {}, refund?: number): Rolls =>
  ({ dice: dice as Rolls['dice'], react: react as Rolls['react'], ...(refund === undefined ? {} : { refund }) });
function ok(r: Resolved): Extract<Resolved, { ok: true }> {
  if (!r.ok) throw new Error(`refused: ${r.reason}`);
  return r;
}
const run = (a: Ability, user: Body, bodies: Body[], aim: Aim, rl: Rolls) => ok(resolve(a, user, bodies, aim, GRID, rl, NOW, RULES));
const find = (bodies: readonly Body[], id: string): Body => bodies.find(b => b.id === id)!;
const statusOf = (key: string, ...ops: Op[]): UseOp => ({ op: 'applyStatus', key: statusKey(key), def: { label: key, desc: '', ops }, duration: tick(2000) });
const FACES = Array.from({ length: 20 }, (_, i) => i + 1);

describe('the worked examples of design 3.5', () => {
  // A C skirmisher wears the light kit, armor 10 (a rarer piece holds no more). Rule 12 on armor 10: (raw - 0.03 * 10) * 100 / 110.
  test('3.A: a C bruiser\'s swing deals 29 of an adjacent C skirmisher\'s 82 HP (its body\'s 48 times its archetype\'s 1.7), (32.16 - 0.3) * 100 / 110, and no face of its d20 gets it out', () => {
    const bruiser = body('u', hunterOrigin('bruiser'), place(5, 5), 'party'), skirm = body('t', monsterOrigin('skirmisher'), place(6, 5), 'foe');
    const r = run(ability('strike'), bruiser, [bruiser, skirm], skirm.id, rolls({ t: [6] }, { t: 9 }));
    const [o] = r.outcomes;
    expect([o!.avoid, o!.crit, o!.dealt, rowHp(skirm), rowHp(find(r.bodies, 't'))]).toEqual(['caught', false, 29, 82, 53]);
    expect(o!.raw).toBeCloseTo(32.16, 2);
    expect([find(r.bodies, 'u').at, find(r.bodies, 'u').fatigue]).toEqual([NOW + 1000, 8]);
    const best = run(ability('strike'), bruiser, [bruiser, skirm], skirm.id, rolls({ t: [6] }, { t: 20 }));
    expect(best.outcomes[0]!.avoid).toBe('caught');
  });

  test('3.B: an arrow at 8 tiles is dodged on 17 or more by a speed-100 target and on 6 or more by a speed-141 one, whose Agility gives it an edge of 6, and hits the caster\'s armor 10 for 18', () => {
    const shot = ability('shot', {}, '1d8 + phys');
    const user = body('u', hunterOrigin('speed'), place(2, 6), 'party');
    const lowest = (target: Body): number => FACES.find(f => run(shot, user, [user, target], target.id, rolls({ t: [4.5] }, { t: f })).outcomes[0]!.avoid === 'out')!;
    const caster = body('t', monsterOrigin('caster'), place(10, 6), 'foe'), fast = body('t', hunterOrigin('speed'), place(10, 6), 'foe');
    expect([caster.speed, fast.speed, lowest(caster), lowest(fast)]).toEqual([100, 141, 17, 6]);
    expect(run(shot, user, [user, caster], caster.id, rolls({ t: [4.5] }, { t: 10 })).outcomes[0]!.dealt).toBe(18);
  });

  test('3.C: a slow blast never catches the C speed build, rings it 15% and misses it 85%; the slow tank is caught 65%', () => {
    const meteor = ability('blast', {}, '3d8 + 1.5 * mag');
    const cannon = body('u', hunterOrigin('cannon'), place(10, 0), 'foe');
    const spread = (target: Body): Record<string, number> => {
      const count: Record<string, number> = { caught: 0, ring: 0, out: 0 };
      for (const f of FACES) count[run(meteor, cannon, [cannon, target], place(10, 7), rolls({ t: [13.5] }, { t: f })).outcomes[0]!.avoid]! += 5;
      return count;
    };
    const speed = body('t', hunterOrigin('speed'), place(11, 7), 'party'), tank = body('t', hunterOrigin('tank'), place(11, 7), 'party');
    expect([spread(speed), spread(tank)]).toEqual([{ caught: 0, ring: 15, out: 85 }, { caught: 65, ring: 25, out: 10 }]);
    const dealt = (target: Body, f: number): number => run(meteor, cannon, [cannon, target], place(10, 7), rolls({ t: [13.5] }, { t: f })).outcomes[0]!.dealt;
    expect([dealt(speed, 2), dealt(tank, 5), dealt(tank, 15)]).toEqual([23, 33, 16]);
  });
});

describe('each rule of design 3.1', () => {
  const user = body('u', hunterOrigin('bruiser'), place(5, 5), 'party');
  const foe = body('t', monsterOrigin('brute'), place(6, 5), 'foe');
  const strike = ability('strike', {}, '1d8 + phys');
  const hitFoe = (a: Ability = strike, u: Body = user, t: Body = foe, d20 = 10, die = 4) => run(a, u, [u, t], t.id, rolls({ t: [die] }, { t: d20 }));

  test('rule 2: a taunted user must aim at its taunter while the taunter is up and in range', () => {
    const taunter = body('s', monsterOrigin('brute'), place(4, 5), 'foe');
    const held = { ...user, statuses: [{ key: statusKey('taunted'), def: { label: 'Taunted', desc: '', ops: [{ op: 'taunt' }] }, source: { id: taunter.id, tier: 2 }, until: tick(9000), since: NOW, settledAt: NOW } as Status] };
    const all = [held, foe, taunter];
    expect(resolve(strike, held, all, foe.id, GRID, rolls({ t: [4] }, { t: 10 }), NOW, RULES)).toEqual({ ok: false, reason: 'taunted' });
    expect(resolve(strike, held, all, taunter.id, GRID, rolls({ s: [4] }, { s: 10 }), NOW, RULES).ok).toBe(true);
    const down = all.map(b => b.id === 's' ? atHp(b, 0) : b);
    expect(resolve(strike, held, down, foe.id, GRID, rolls({ t: [4] }, { t: 10 }), NOW, RULES).ok).toBe(true);
  });

  test('rule 3: an ability on cooldown is refused, and a use sets when it is ready again', () => {
    const slam = { ...strike, cost: { ...strike.cost, cooldown: tick(2000) } };
    expect(resolve(slam, { ...user, readyAt: { [slam.id]: tick(NOW + 1) } }, [user, foe], foe.id, GRID, rolls({ t: [4] }, { t: 10 }), NOW, RULES)).toEqual({ ok: false, reason: 'cooldown' });
    expect(find(hitFoe(slam).bodies, 'u').readyAt[slam.id]).toBe(tick(NOW + 2000));
  });

  test('rule 4: the cost cut takes a share off fatigue and mana, rounded up, and mana must be on hand', () => {
    const bolt = { ...strike, cost: { ...strike.cost, fatigue: 8, mana: 10 } };
    const cut = body('u', hunterOrigin('bruiser'), place(5, 5), 'party', { mana: 8 }, { costCut: share(0.25) });
    const paid = find(hitFoe(bolt, cut).bodies, 'u');
    expect([paid.mana, paid.fatigue]).toEqual([0, 6]);
    expect(resolve(bolt, { ...cut, mana: 7 }, [cut, foe], foe.id, GRID, rolls({ t: [4] }, { t: 10 }), NOW, RULES)).toEqual({ ok: false, reason: 'mana' });
  });

  test('rule 5: a target out of range is refused', () => {
    const far = { ...foe, place: place(7, 5) };
    expect(resolve(strike, user, [user, far], far.id, GRID, rolls({ t: [4] }, { t: 10 }), NOW, RULES)).toEqual({ ok: false, reason: 'range' });
  });

  test('rule 8a: a rooted target moves 0 tiles, so it cannot dodge an arrow it would leave on a 20', () => {
    const shot = ability('shot', {}, '1d8 + phys');
    const archer = body('u', hunterOrigin('speed'), place(2, 6), 'party'), target = body('t', hunterOrigin('speed'), place(10, 6), 'foe');
    const rooted = { ...target, statuses: [] as Status[], sheet: modified(target.origin, [{ key: statusKey('root'), def: { label: 'Rooted', desc: '', ops: [{ op: 'root' }] }, source: { id: null, tier: 0 }, until: null, since: NOW, settledAt: NOW }], RULES).sheet };
    const avoid = (t: Body): string => run(shot, archer, [archer, t], t.id, rolls({ t: [4] }, { t: 20 })).outcomes[0]!.avoid;
    expect([avoid(target), avoid(rooted)]).toEqual(['out', 'caught']);
  });

  test('rule 8a: a dodging target moves to the nearest tile out, the lowest y then x on a tie', () => {
    const shot = ability('shot', {}, '1d8 + phys');
    const archer = body('u', hunterOrigin('speed'), place(2, 6), 'party'), target = body('t', hunterOrigin('speed'), place(10, 6), 'foe');
    const r = run(shot, archer, [archer, target], target.id, rolls({ t: [4] }, { t: 20 }));
    expect([r.outcomes[0]!.to, find(r.bodies, 't').place]).toEqual([place(9, 5), place(9, 5)]);
  });

  test('rule 11: a target left in the ring takes the ring\'s share', () => {
    const blast = ability('blast', {}, '20');
    const caster = body('u', hunterOrigin('cannon'), place(10, 0), 'foe');
    const tank = body('t', hunterOrigin('tank'), place(13, 7), 'party', {}, { resist: 0, move: 0 });
    const inner = { ...tank, place: place(11, 7) };
    const dealt = (t: Body): number => run(blast, caster, [caster, t], place(10, 7), rolls({ t: [] }, { t: 10 })).outcomes[0]!.dealt;
    expect([dealt(inner), dealt(tank)]).toEqual([20, 10]);
  });

  test('rule 11b: a target in cover takes a quarter less from a shot and from a blast, and nothing less from a strike', () => {
    // a 6 by 1 strip, the target on a cover tile at its end; armor and resist 0 and move 0, so the number is the formula's
    const grid = { w: 8, h: 1, tiles: [...'.......o'].map(c => (c === 'o' ? 'cover' : 'floor') as 'cover' | 'floor') };
    const user = body('u', hunterOrigin('bruiser'), place(0, 0), 'party');
    const target = body('t', monsterOrigin('brute'), place(7, 0), 'foe', {}, { armor: 0, resist: 0, move: 0 });
    const beside = { ...user, place: place(6, 0) };
    const dealt = (a: Ability, u: Body, aim: Aim) => ok(resolve(a, u, [u, target], aim, grid, rolls({ t: [] }, { t: 10 }), NOW, RULES)).outcomes[0]!.dealt;
    const cut = 100 * (1 - RULES.fight.coverShare);
    expect(dealt(ability('shot', { range: tiles(10) }, '100'), user, target.id)).toBe(cut);
    expect(dealt(ability('blast', { range: tiles(10) }, '100'), user, place(7, 0))).toBe(cut);
    expect(dealt(ability('strike', {}, '100'), beside, target.id)).toBe(100);
  });

  test('rule 8b: a resisted direct use deals half and applies no status', () => {
    const hex = ability('curse', { ops: [statusOf('weakened', { op: 'stat', key: 'str', amount: { kind: 'number', value: -5 } })] }, '20');
    const target = body('t', monsterOrigin('caster'), place(8, 5), 'foe', {}, { resist: 0 });
    const at = (d20: number) => run(hex, user, [user, target], target.id, rolls({ t: [] }, { t: d20 })).outcomes[0]!;
    expect([at(20).avoid, at(20).dealt, at(20).statuses, at(3).avoid, at(3).dealt, at(3).statuses]).toEqual(['resisted', 10, [], 'caught', 20, ['weakened']]);
  });

  test('rule 9: a crit comes from the target\'s low faces, as many as the user\'s crit faces', () => {
    const t = body('t', monsterOrigin('brute'), place(6, 5), 'foe', {}, { armor: 0 });
    const keen = body('u', hunterOrigin('bruiser'), place(5, 5), 'party', {}, { critFaces: 3, critSize: 2, phys: 0 });
    const flat = ability('strike', {}, '10');
    expect(FACES.filter(f => hitFoe(flat, keen, t, f).outcomes[0]!.crit)).toEqual([1, 2, 3]);
    expect([hitFoe(flat, keen, t, 3).outcomes[0]!.dealt, hitFoe(flat, keen, t, 4).outcomes[0]!.dealt]).toEqual([20, 10]);
  });

  // Rule 12 by the balance plan's formula: left = max(0, def * (1 - pct / 100) - flat), dealt = round((raw - 0.03 * left)
  // * 100 / (100 + left)). With 100 defence, 50% and 20 flat leave 30: a 130 hit deals 129.1 * 100 / 130 = 99.3, 99.
  // With the other pair's numbers only, all 100 stand: (130 - 3) * 100 / 200 = 63.5, 64.
  const NO_PEN = { armorPen: 0, resistPen: 0, armorPenFlat: 0, resistPenFlat: 0 };
  const arcane = (raw: number): Ability => { const a = ability('strike', {}, String(raw)); return { ...a, effect: { ...a.effect!, type: 'arcane' } } as Ability; };
  test('rule 12: a physical hit meets armor, less the armor percent first, then Lethality', () => {
    const t = body('t', monsterOrigin('brute'), place(6, 5), 'foe', {}, { armor: 100, resist: 0 });
    const piercer = body('u', hunterOrigin('bruiser'), place(5, 5), 'party', {}, { ...NO_PEN, armorPen: 50, armorPenFlat: 20 });
    expect(hitFoe(ability('strike', {}, '130'), piercer, t).outcomes[0]!.dealt).toBe(99);
  });

  test('rule 12: a arcane hit meets resist, less the magic percent first, then Unravel', () => {
    const t = body('t', monsterOrigin('brute'), place(6, 5), 'foe', {}, { armor: 0, resist: 100 });
    const piercer = body('u', hunterOrigin('bruiser'), place(5, 5), 'party', {}, { ...NO_PEN, resistPen: 50, resistPenFlat: 20 });
    expect(hitFoe(arcane(130), piercer, t).outcomes[0]!.dealt).toBe(99);
  });

  test('rule 12: the other pair cuts nothing: the magic pair on a physical hit and the armor pair on a arcane one leave all 100', () => {
    const t = body('t', monsterOrigin('brute'), place(6, 5), 'foe', {}, { armor: 100, resist: 100 });
    const magicPen = body('u', hunterOrigin('bruiser'), place(5, 5), 'party', {}, { ...NO_PEN, resistPen: 50, resistPenFlat: 20 });
    const armorPen = body('u', hunterOrigin('bruiser'), place(5, 5), 'party', {}, { ...NO_PEN, armorPen: 50, armorPenFlat: 20 });
    expect([hitFoe(ability('strike', {}, '130'), magicPen, t).outcomes[0]!.dealt, hitFoe(arcane(130), armorPen, t).outcomes[0]!.dealt]).toEqual([64, 64]);
  });

  test('rule 12: flat penetration past what the percent leaves takes the defence to 0, never below', () => {
    const t = body('t', monsterOrigin('brute'), place(6, 5), 'foe', {}, { armor: 20, resist: 0 });
    const piercer = body('u', hunterOrigin('bruiser'), place(5, 5), 'party', {}, { ...NO_PEN, armorPen: 50, armorPenFlat: 40 });
    expect(hitFoe(ability('strike', {}, '130'), piercer, t).outcomes[0]!.dealt).toBe(130);
  });

  test('rule 12: the flat part of armor (3% of it) comes off before the percentage, so a weak hit loses more than a strong one', () => {
    const t = body('t', monsterOrigin('brute'), place(6, 5), 'foe', {}, { armor: 100 });
    const plain = body('u', hunterOrigin('bruiser'), place(5, 5), 'party', {}, NO_PEN);
    const dealt = (raw: number): number => hitFoe(ability('strike', {}, String(raw)), plain, t).outcomes[0]!.dealt;
    expect([dealt(9), dealt(103)]).toEqual([3, 50]);
  });

  test('rule 12: a hit always deals at least 1', () => {
    expect(hitFoe(ability('strike', {}, '0')).outcomes[0]!.dealt).toBe(1);
  });

  test('rule 13: the shield absorbs first, and a second shield does not add: the larger holds', () => {
    const shielded = { ...foe, shield: { amount: 10, until: tick(NOW + 1000) } };
    const r = hitFoe(ability('strike', {}, '20'), user, { ...shielded, sheet: { ...foe.sheet, armor: 0 } });
    expect([r.outcomes[0]!.absorbed, rowHp(find(r.bodies, 't')), find(r.bodies, 't').shield]).toEqual([10, rowHp(foe) - 10, null]);
    const support = body('u', hunterOrigin('support'), place(5, 5), 'party');
    const ally = body('a', hunterOrigin('tank'), place(6, 5), 'party', { shield: { amount: 50, until: tick(NOW + 500) } });
    const after = run(ability('support'), support, [support, ally], ally.id, rolls({ a: [] }));
    expect([after.outcomes[0]!.dealt, find(after.bodies, 'a').shield]).toEqual([39, { amount: 50, until: NOW + 2000 }]);
  });

  test('rule 14: HP stops at 0 and the target is down', () => {
    const r = hitFoe(ability('strike', {}, '500'));
    expect([rowHp(find(r.bodies, 't')), r.outcomes[0]!.down]).toEqual([0, true]);
  });

  test('rule 15: only a monster keeps threat, the damage times the user\'s threat multiplier', () => {
    const loud = body('u', hunterOrigin('bruiser'), place(5, 5), 'party', {}, { threat: 1.5 });
    const t = { ...foe, sheet: { ...foe.sheet, armor: 0 } };
    expect(find(hitFoe(ability('strike', {}, '20'), loud, t).bodies, 't').threat).toEqual({ u: 30 });
    const hunter = body('t', hunterOrigin('tank'), place(6, 5), 'foe', {}, { armor: 0 });
    const r = hitFoe(ability('strike', {}, '20'), loud, hunter);
    expect([find(r.bodies, 't').threat, r.outcomes[0]!.threat]).toEqual([null, 0]);
  });

  test('rule 15: a monster\'s armor lowers the damage a hit deals and not the threat it makes, which counts the hit before defence', () => {
    const loud = body('u', hunterOrigin('bruiser'), place(5, 5), 'party', {}, { threat: 1.5 });
    const armored = { ...foe, sheet: { ...foe.sheet, armor: 50 } };
    const r = hitFoe(ability('strike', {}, '20'), loud, armored);
    expect(r.outcomes[0]!.dealt).toBeLessThan(20);
    expect([find(r.bodies, 't').threat, r.outcomes[0]!.threat]).toEqual([{ u: 30 }, 30]);
    const afterDefence = { ...RULES, fight: { ...RULES.fight, threatBeforeDefence: 0 } } as typeof RULES;
    const old = ok(resolve(ability('strike', {}, '20'), loud, [loud, armored], armored.id, GRID, rolls({ t: [4] }, { t: 10 }), NOW, afterDefence));
    expect(old.outcomes[0]!.threat).toBe(old.outcomes[0]!.dealt * 1.5);
  });

  test('rule 16: a weak hit fills the stagger bar 1.5 times its damage, a normal one its damage', () => {
    const boss = { ...foe, sheet: { ...foe.sheet, armor: 0 }, stagger: { fill: 0, max: 88, hit: 22 } } as Body;
    expect([hitFoe(ability('strike', {}, '6'), user, boss).outcomes[0]!.stagger, hitFoe(ability('strike', {}, '20'), user, boss).outcomes[0]!.stagger]).toEqual([9, 20]);
  });

  test('rule 16: a full bar moves the target\'s next turn 1.5 rounds on, empties and grows 75%', () => {
    const boss = { ...foe, sheet: { ...foe.sheet, armor: 0 }, stagger: { fill: 80, max: 88, hit: 22 } } as Body;
    const r = hitFoe(ability('strike', {}, '20'), user, boss);
    expect([r.outcomes[0]!.staggered, find(r.bodies, 't').at, find(r.bodies, 't').stagger]).toEqual([true, NOW + 1500, { fill: 0, max: 154, hit: 22, until: NOW + 1500 }]);
  });

  test('rule 17: a single hit of at least hold times max HP breaks a channel', () => {
    const channeling = { ...foe, sheet: { ...foe.sheet, armor: 0, hpMax: 80, hold: share(0.15) }, channel: { ability: abilityId('m'), aim: place(0, 0), charge: 3, spent: 0, state: 'holding' as const } };
    const at = (n: number) => hitFoe(ability('strike', {}, String(n)), user, channeling);
    expect([at(11).outcomes[0]!.channelBroken, at(12).outcomes[0]!.channelBroken, find(at(12).bodies, 't').channel?.state]).toEqual([false, true, 'broken']);
  });

  test('rule 18: a boss takes a control status for its whole duration less its tenacity\'s share, as a normal monster does (the owner, Nov 21)', () => {
    const taunt = ability('strike', { ops: [statusOf('taunted', { op: 'taunt' })] }, '1');
    const until = (t: Body): number | null => find(hitFoe(taunt, user, t).bodies, 't').statuses[0]!.until;
    const boss = body('t', monsterOrigin('brute', 'boss'), place(6, 5), 'foe');
    const whole = NOW + Math.round(2000 * 100 / (100 + foe.sheet.tenacity));
    expect([boss.sheet.tenacity, until(foe), until(boss)]).toEqual([foe.sheet.tenacity, whole, whole]);
  });

  test('rule 18: a taunt adds twice the gap to the leader to the taunter\'s threat, after the hit\'s own threat', () => {
    const taunt = ability('strike', { ops: [statusOf('taunted', { op: 'taunt' })] }, '1');
    const t = { ...foe, threat: { x: 100, u: 10 } as Record<string, number> } as Body;
    expect(find(hitFoe(taunt, user, t).bodies, 't').threat).toEqual({ x: 100, u: 11 + 2 * (100 - 11) });
  });

  test('rule 19: the user waits its cost\'s interval, then a delay on it, and a refund gives part back', () => {
    const slow = { ...user, statuses: [{ key: statusKey('heavy'), def: { label: 'Heavy', desc: '', ops: [{ op: 'delay', ticks: tick(200) }] }, source: { id: null, tier: 0 }, until: null, since: NOW, settledAt: NOW } as Status] };
    expect(find(hitFoe(strike, slow).bodies, 'u').at).toBe(tick(NOW + 1200));
    const quick = { ...user, statuses: [{ key: statusKey('quick'), def: { label: 'Quick', desc: '', ops: [{ op: 'refund', pct: 50, chance: 20 }] }, source: { id: null, tier: 0 }, until: null, since: NOW, settledAt: NOW } as Status] };
    const turn = (d20: number) => find(run(strike, quick, [quick, foe], foe.id, rolls({ t: [4] }, { t: 10 }, d20)).bodies, 'u').at;
    expect([turn(4), turn(5)]).toEqual([NOW + 500, NOW + 1000]);
    expect(resolve(strike, quick, [quick, foe], foe.id, GRID, rolls({ t: [4] }, { t: 10 }), NOW, RULES)).toEqual({ ok: false, reason: 'needsRoll' });
  });
});

describe('lifesteal, ability haste and shields received (balance plan section 10, unit 1b)', () => {
  const foe = body('t', monsterOrigin('brute'), place(6, 5), 'foe', {}, { armor: 0 });
  const forty = ability('strike', {}, '40');
  /** A C bruiser at 50 HP, its sheet's lifesteal `drain`. */
  const drinker = (drain: number, o: RowPatch<Body> = {}) => body('u', hunterOrigin('bruiser'), place(5, 5), 'party', { hp: 50, ...o }, { drain: share(drain) });
  const hit = (u: Body, t: Body = foe, a: Ability = forty) => run(a, u, [u, t], t.id, rolls({ t: [] }, { t: 10 }));
  const hpAfter = (r: Resolved, id: string): number => rowHp(find(ok(r).bodies, id));
  const marked = (key: string, ...ops: Op[]): Status => statusOn({ label: key, desc: '', ops }, { key: statusKey(key), source: { id: null, tier: 2 }, until: null, since: NOW, settledAt: NOW });

  test('a hit that takes 40 HP heals a user with 10% lifesteal 4, and the use says so', () => {
    const r = hit(drinker(0.1));
    expect([r.outcomes[0]!.dealt, rowHp(foe) - hpAfter(r, 't'), hpAfter(r, 'u'), r.drained]).toEqual([40, 40, 54, 4]);
  });

  test('a shield\'s part is no HP lost: a shield of 30 leaves 10 taken and 1 healed, a shield of 40 leaves nothing', () => {
    const at = (amount: number) => hit(drinker(0.1), { ...foe, shield: { amount, until: tick(NOW + 1000) } });
    expect([hpAfter(at(30), 'u'), at(30).drained, hpAfter(at(40), 'u'), at(40).drained]).toEqual([51, 1, 50, 0]);
  });

  test('nothing past 0 HP counts: a hit of 40 on a foe at 10 HP heals 10% of 10, 1', () => {
    const r = hit(drinker(0.1), atHp(foe, 10));
    expect([hpAfter(r, 't'), hpAfter(r, 'u')]).toEqual([0, 51]);
  });

  test('the user\'s healing received share cuts it: Brutalize\'s -50% heals 2 of 40 at 10%', () => {
    const cut = drinker(0.1, { statuses: [marked('brutal', { op: 'share', on: 'healed', pct: -50 })] });
    expect(hpAfter(hit(cut), 'u')).toBe(52);
  });

  test('a drain never lifts a user past its max HP, and a user with none heals nothing', () => {
    const full = body('u', hunterOrigin('bruiser'), place(5, 5), 'party', {}, { drain: share(0.1) });
    expect([hpAfter(hit(full), 'u'), hit(full).drained]).toEqual([full.sheet.hpMax, 0]);
    expect([hpAfter(hit(drinker(0)), 'u'), hit(drinker(0)).drained]).toEqual([50, 0]);
  });

  test('lifesteal has no cap: 150 points of it on a perk heal 60 of a hit that takes 40', () => {
    const base = hunterOrigin('bruiser');
    const perked = (n: number): Body => body('u', { ...base, build: { ...(base as Extract<Origin, { kind: 'hunter' }>).build, perks: { drain: n } } } as Origin, place(5, 5), 'party', { hp: 10 });
    const r = hit(perked(150));
    expect([rowHp(foe) - hpAfter(r, 't'), hpAfter(r, 'u'), r.drained]).toEqual([40, 70, 60]);
  });

  // League of Legends' formula: cooldown = base * 100 / (100 + haste), in ticks, rounded up to a whole tick.
  const COOLDOWNS: readonly (readonly [base: number, haste: number, ticks: number])[] = [
    [3000, 0, 3000], [3000, 100, 1500], [3000, 200, 1000], [3000, 50, 2000], [1000, 25, 800], [1000, 300, 250],
    [1000, 7, 935], [1, 100, 1], [1, 1000, 1], [0, 0, 0], [0, 200, 0],
  ];

  test('a cooldown with ability haste is its base times 100 / (100 + haste): 100 halves it, 200 makes it a third, a part of a tick rounds up so a cooldown above 0 stays at least 1 tick, and 0 stays 0', () => {
    for (const [base, haste, ticks] of COOLDOWNS) expect(cooldownOf(base, haste), `${base} at ${haste} haste`).toBe(ticks);
  });

  test('ability haste sets the cooldown a use sets: 100 haste makes 2000 ticks 1000', () => {
    const slam = { ...forty, cost: { ...forty.cost, cooldown: tick(2000) } };
    const hasted = body('u', hunterOrigin('bruiser'), place(5, 5), 'party', {}, { haste: 100 });
    expect([find(hit(hasted, foe, slam).bodies, 'u').readyAt[slam.id], find(hit(drinker(0), foe, slam).bodies, 'u').readyAt[slam.id]]).toEqual([NOW + 1000, NOW + 2000]);
  });

  test('a use\'s shield and its shield op on an ally whose shields received is +50% land half again, and what the use says is what landed', () => {
    const support = body('u', hunterOrigin('support'), place(5, 5), 'party');
    const plain = body('a', hunterOrigin('tank'), place(6, 5), 'party'), warded = { ...plain, statuses: [marked('warded', { op: 'share', on: 'shielded', pct: 50 })] };
    const cast = (t: Body) => run(ability('support'), support, [support, t], t.id, rolls({ a: [] }));
    const before = cast(plain).outcomes[0]!, after = cast(warded);
    expect([after.outcomes[0]!.dealt, find(after.bodies, 'a').shield!.amount]).toEqual([Math.round(before.raw * 1.5), Math.round(before.raw * 1.5)]);
    const op = ability('support', { effect: null, ops: [{ op: 'shield', amount: formula('20') }] });
    expect([plain, warded].map(t => find(run(op, support, [support, t], t.id, rolls({ a: [] })).bodies, 'a').shield!.amount)).toEqual([20, 30]);
  });
});

describe('what a use needs and what a refusal leaves', () => {
  test('needs lists each body in the shape with the formula\'s dice and a reaction d20', () => {
    const user = body('u', hunterOrigin('cannon'), place(10, 0), 'foe');
    const a = body('a', hunterOrigin('speed'), place(10, 7), 'party'), b = body('b', hunterOrigin('tank'), place(13, 7), 'party'), c = body('c', hunterOrigin('tank'), place(18, 7), 'party');
    const n = needs(ability('blast'), user, [user, a, b, c], place(10, 7), GRID, NOW, RULES);
    expect([Object.keys(n.dice), n.dice['a' as never], n.react, n.refund]).toEqual([['a', 'b'], [{ count: 2, sides: 8 }], ['a', 'b'], false]);
  });

  test('a player\'s cast lands with the dice the GM\'s phone rolled for each target', () => {
    const user = body('u', hunterOrigin('cannon'), place(10, 0), 'foe');
    const a = body('a', hunterOrigin('speed'), place(10, 7), 'party'), b = body('b', hunterOrigin('speed'), place(13, 7), 'party');
    const bodies = [user, a, b], n = needs(ability('blast'), user, bodies, place(10, 7), GRID, NOW, RULES);
    expect(Object.keys(n.dice)).toEqual(['a', 'b']);
    const lost = (hit: Record<string, number[]>): [number, number] => {
      const r = resolve(ability('blast'), user, bodies, place(10, 7), GRID, rolls(hit, { a: 1, b: 1 }), NOW, RULES);
      if (!r.ok) throw new Error(r.reason);
      const gone = (t: Body) => t.sheet.hpMax - rowHp(r.bodies.find(x => x.id === t.id)!);
      return [gone(a), gone(b)];
    };
    const [lowA, lowB] = lost({ a: [2], b: [2] }), [highA, highB] = lost({ a: [16], b: [2] });
    expect(highA).toBeGreaterThan(lowA);
    expect(highB).toBe(lowB);
  });

  test('a missing roll is a refusal, not a throw', () => {
    const user = body('u', hunterOrigin('bruiser'), place(5, 5), 'party'), foe = body('t', monsterOrigin('brute'), place(6, 5), 'foe');
    expect(resolve(ability('strike'), user, [user, foe], foe.id, GRID, rolls({ t: [4] }), NOW, RULES)).toEqual({ ok: false, reason: 'needsRoll' });
    expect(resolve(ability('strike'), user, [user, foe], foe.id, GRID, rolls({}, { t: 4 }), NOW, RULES)).toEqual({ ok: false, reason: 'needsRoll' });
  });

  test('a refused use changes nothing', () => {
    const user = body('u', hunterOrigin('bruiser'), place(5, 5), 'party', { mana: 0 }), foe = body('t', monsterOrigin('brute'), place(6, 5), 'foe');
    const bodies = [user, foe], copy = structuredClone(bodies);
    const r = resolve(ability('strike', { cost: { fatigue: 8, mana: 5, time: ability('strike').cost.time, cooldown: tick(0) } }), user, bodies, foe.id, GRID, rolls({ t: [4] }, { t: 10 }), NOW, RULES);
    expect([r, bodies]).toEqual([{ ok: false, reason: 'mana' }, copy]);
  });
});

describe('properties over seeded uses', () => {
  const kinds: AbilityKind[] = ['strike', 'shot', 'blast', 'curse'];
  function scene(seed: number) {
    const r = rng(seed);
    const user = body('u', hunterOrigin(r.pick(['bruiser', 'speed', 'cannon'])), place(r.int(0, 19), r.int(0, 3)), 'party');
    const foes = Array.from({ length: r.int(1, 4) }, (_, i) => body(`f${i}`, monsterOrigin(r.pick(['brute', 'skirmisher', 'caster'] as const)), place(r.int(0, 19), r.int(5, 13)), 'foe',
      { hp: r.int(1, 48) }, { armor: r.int(0, 80), resist: r.int(0, 40) })).filter((f, i, all) => all.findIndex(g => g.place.x === f.place.x && g.place.y === f.place.y) === i);
    const kind = r.pick(kinds), target = r.pick(foes);
    const a = ability(kind, { range: tiles(30) });
    const aim: Aim = kind === 'blast' ? target.place : target.id;
    const bodies = [user, ...foes], n = needs(a, user, bodies, aim, GRID, NOW, RULES);
    const dice = Object.fromEntries(Object.entries(n.dice).map(([id, ds]) => [id, ds.map(d => r.int(d.count, d.count * d.sides))]));
    const react = Object.fromEntries(n.react.map(id => [id, r.int(1, 20)]));
    return { a, user, bodies, aim, rl: rolls(dice, react), r };
  }

  test('HP never leaves 0 to max, and resolve never changes its inputs', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const s = scene(seed), copy = structuredClone(s.bodies);
      const res = resolve(s.a, s.user, s.bodies, s.aim, GRID, s.rl, NOW, RULES);
      expect(s.bodies).toEqual(copy);
      if (res.ok) for (const b of res.bodies) { expect(rowHp(b)).toBeGreaterThanOrEqual(0); expect(rowHp(b)).toBeLessThanOrEqual(b.sheet.hpMax); }
    }
  });

  test('a higher armor never raises the damage dealt', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const s = scene(seed), target = s.bodies.find(b => b.id === s.aim || (typeof s.aim !== 'string' && b.place === s.aim))!;
      const dealt = (armor: number): number => {
        const bodies = s.bodies.map(b => b.id === target.id ? { ...b, sheet: { ...b.sheet, armor, resist: armor } } : b);
        const res = resolve(s.a, s.user, bodies, s.aim, GRID, s.rl, NOW, RULES);
        return res.ok ? res.outcomes.find(o => o.target === target.id)?.dealt ?? 0 : 0;
      };
      expect(dealt(target.sheet.armor + 25)).toBeLessThanOrEqual(dealt(target.sheet.armor));
    }
  });

  test('a higher reaction roll never moves a target from out to caught', () => {
    const rank = { out: 0, ring: 1, resisted: 1, caught: 2 } as const;
    for (let seed = 1; seed <= 300; seed++) {
      const s = scene(seed);
      for (const id of Object.keys(s.rl.react)) {
        const at = (d20: number) => {
          const res = resolve(s.a, s.user, s.bodies, s.aim, GRID, { ...s.rl, react: { ...s.rl.react, [id]: d20 } }, NOW, RULES);
          return res.ok ? rank[res.outcomes.find(o => o.target === id)!.avoid] : null;
        };
        for (let f = 1; f < 20; f++) { const lo = at(f), hi = at(f + 1); if (lo !== null && hi !== null) expect(hi).toBeLessThanOrEqual(lo); }
      }
    }
  });
});

describe('the kits\' rules of a use (kits design 1.4 and 1.5: rules 3b, 4, 6b, 10a, 18 and 18a)', () => {
  const pain: StackDef = { label: 'Pain', desc: '', ops: [], stack: { cap: 10, leave: { kind: 'never' }, keep: 'fight', threshold: null } };
  const mode: StatusDef = { label: 'Crimson Pact', desc: '', ops: [] };
  const holding = (b: Body, def: StatusDef, key: string, stacks = 1): Body =>
    ({ ...b, statuses: [...b.statuses, statusOn(def, { key: statusKey(key), source: { id: b.id, tier: 2 }, until: null, since: tick(NOW - 2000), settledAt: NOW }, stacks)] });
  const user = body('u', hunterOrigin('bruiser'), place(5, 5), 'party');
  const foe = body('t', monsterOrigin('brute'), place(6, 5), 'foe');
  const sure = (text: string, o: Partial<Ability> = {}) => ability('strike', { delivery: { kind: 'sure' }, ...o }, text);
  const use = (a: Ability, u: Body, t: Body, others: Body[] = []) => resolve(a, u, [u, t, ...others], t.id, GRID, rolls({ [t.id]: [], ...Object.fromEntries(others.map(b => [b.id, []])) }), NOW, RULES);

  test('rule 3b: a use gated on a mode is refused without it and goes with it; a gate on the target reads the body aimed at', () => {
    const gatedOnSelf = sure('10', { gates: [{ kind: 'holds', key: statusKey('crimson-pact'), on: 'self', atLeast: 1 }] });
    expect(use(gatedOnSelf, user, foe)).toEqual({ ok: false, reason: 'gated' });
    expect(use(gatedOnSelf, holding(user, mode, 'crimson-pact'), foe).ok).toBe(true);
    const fiveReveal = sure('10', { gates: [{ kind: 'holds', key: statusKey('pain'), on: 'target', atLeast: 5 }] });
    expect([use(fiveReveal, user, holding(foe, pain, 'pain', 4)).ok, use(fiveReveal, user, holding(foe, pain, 'pain', 5)).ok]).toEqual([false, true]);
  });

  test('rule 4: an HP price is paid past the shield and refused at the HP it would take, so it is never the killing blow', () => {
    const pact = sure('0', { prices: [{ kind: 'hp', amount: { kind: 'share', share: 0.1 } }] });
    const shielded = { ...user, shield: { amount: 50, until: tick(NOW + 5000) } };
    const r = ok(use(pact, shielded, foe));
    expect([rowHp(find(r.bodies, 'u')), find(r.bodies, 'u').shield?.amount]).toEqual([rowHp(user) - Math.ceil(0.1 * user.sheet.hpMax), 50]);
    expect(use(pact, atHp(user, Math.ceil(0.1 * user.sheet.hpMax)), foe)).toEqual({ ok: false, reason: 'hp' });
  });

  test('rule 4 and 6b: a price in the user\'s stacks takes them before the formula reads, and `spent` says what it took', () => {
    const violence = sure('spent * 10 + stacks(pain)', { prices: [{ kind: 'stacks', key: statusKey('pain'), from: 'self', take: { kind: 'n', n: 3 } }] });
    const r = ok(use(violence, holding(user, pain, 'pain', 7), foe));
    expect(r.outcomes[0]!.raw).toBe(3 * 10 + 4);
    expect(find(r.bodies, 'u').statuses[0]!.stacks).toBe(4);
    expect(use(violence, holding(user, pain, 'pain', 2), foe)).toEqual({ ok: false, reason: 'stacks' });
    const all = sure('spent', { prices: [{ kind: 'stacks', key: statusKey('pain'), from: 'self', take: { kind: 'all' } }] });
    const gone = ok(use(all, holding(user, pain, 'pain', 6), foe));
    expect([gone.outcomes[0]!.raw, find(gone.bodies, 'u').statuses]).toEqual([6, []]);
  });

  test('rule 6b: every target of an area reads the same snapshot, its own lost share, the field and the bodies hit', () => {
    const blast = ability('blast', { delivery: { kind: 'sure' }, foesOnly: true }, '100 * target.missing + field(pain) + hits');
    const a = holding({ ...body('a', monsterOrigin('brute'), place(10, 5), 'foe') }, pain, 'pain', 2), b = { ...body('b', monsterOrigin('brute'), place(11, 5), 'foe') };
    const hurtB = atHp(b, Math.round(b.sheet.hpMax / 2));
    const r = ok(resolve(blast, user, [user, a, hurtB], place(10, 5), GRID, rolls({ a: [], b: [] }), NOW, RULES));
    const raw = (id: string) => r.outcomes.find(o => o.target === id)!.raw;
    expect(raw('a')).toBeCloseTo(0 + 2 + 2, 10);
    expect(raw('b')).toBeCloseTo(100 * (1 - rowHp(hurtB) / hurtB.sheet.hpMax) + 2 + 2, 10);
  });

  test('rule 10a: a price in each target\'s stacks takes what each holds, up to n, and each target\'s `spent` is its own', () => {
    const purify = ability('blast', { delivery: { kind: 'sure' }, foesOnly: true, prices: [{ kind: 'stacks', key: statusKey('pain'), from: 'target', take: { kind: 'n', n: 3 } }] }, 'spent');
    const a = holding(body('a', monsterOrigin('brute'), place(10, 5), 'foe'), pain, 'pain', 5), b = holding(body('b', monsterOrigin('brute'), place(11, 5), 'foe'), pain, 'pain', 1);
    const r = ok(resolve(purify, user, [user, a, b], place(10, 5), GRID, rolls({ a: [], b: [] }), NOW, RULES));
    expect(r.outcomes.map(o => [o.target, o.raw])).toEqual([['a', 3], ['b', 1]]);
    expect([find(r.bodies, 'a').statuses[0]!.stacks, find(r.bodies, 'b').statuses]).toEqual([2, []]);
  });

  test('rule 18: a stacking status adds the op\'s stacks to the target\'s, to its cap', () => {
    const add = sure('0', { ops: [{ op: 'applyStatus', key: statusKey('pain'), def: pain, duration: null, stacks: 3 }] });
    expect(find(ok(use(add, user, holding(foe, pain, 'pain', 8))).bodies, 't').statuses[0]!.stacks).toBe(10);
    expect(find(ok(use(add, user, foe)).bodies, 't').statuses[0]!.stacks).toBe(3);
  });

  test('rule 18a: a count that reaches its threshold sets it off once, from the status\'s source, at its average, and spends it', () => {
    const resonance = (then: 'spend' | 'keep'): StackDef => ({ label: 'Resonance', desc: '', ops: [], stack: { cap: 5, leave: { kind: 'never' }, keep: 'fight', threshold: {
      at: { kind: 'count', n: 3 }, to: { kind: 'bearer' }, then, ops: [{ op: 'damage', type: 'physical', amount: formula('2d10'), when: 'use' }] } } });
    const bloodletting = (d: StackDef) => sure('0', { effect: null, ops: [{ op: 'applyStatus', key: statusKey('resonance'), def: d, duration: null, stacks: 1 }] });
    const burst = afterDefence(11, 'physical', user.sheet, foe.sheet, RULES);
    const spent = ok(use(bloodletting(resonance('spend')), user, holding(foe, resonance('spend'), 'resonance', 2)));
    expect([rowHp(find(spent.bodies, 't')), find(spent.bodies, 't').statuses, spent.bursts]).toEqual([rowHp(foe) - burst, [], [{ bearer: 't', key: 'resonance', label: 'Resonance', landed: [{ target: 't', dealt: burst }] }]]);
    const below = ok(use(bloodletting(resonance('spend')), user, holding(foe, resonance('spend'), 'resonance', 1)));
    expect([rowHp(find(below.bodies, 't')), find(below.bodies, 't').statuses[0]!.stacks]).toEqual([rowHp(foe), 2]);
    const kept = ok(use(bloodletting(resonance('keep')), user, holding(foe, resonance('keep'), 'resonance', 3)));
    expect([rowHp(find(kept.bodies, 't')), find(kept.bodies, 't').statuses[0]!.stacks]).toEqual([rowHp(foe), 4]);
  });

  test('rule 18a: a threshold reaching an area lands on every body of the side it names within its radius of the bearer', () => {
    const mark: StackDef = { label: 'Mark', desc: '', ops: [], stack: { cap: 2, leave: { kind: 'never' }, keep: 'fight', threshold: {
      at: { kind: 'count', n: 2 }, to: { kind: 'area', radius: tiles(2), on: 'allies' }, then: 'spend', ops: [{ op: 'damage', type: 'arcane', amount: formula('10'), when: 'use' }] } } };
    const near = body('n', monsterOrigin('brute'), place(8, 5), 'foe'), far = body('f', monsterOrigin('brute'), place(12, 5), 'foe');
    const stroke = sure('0', { effect: null, ops: [{ op: 'applyStatus', key: statusKey('mark'), def: mark, duration: null, stacks: 1 }] });
    const r = ok(use(stroke, user, holding(foe, mark, 'mark', 1), [near, far]));
    expect(r.bursts[0]!.landed.map(l => l.target).sort()).toEqual(['n', 't']);
    expect([rowHp(find(r.bodies, 'f')), rowHp(find(r.bodies, 'u'))]).toEqual([rowHp(far), rowHp(user)]);
  });
});

describe('wave 2\'s sheet and share ops in a use (kits design 8.1, rule 11c)', () => {
  const marked = (key: string, ...ops: Op[]): Status => statusOn({ label: key, desc: '', ops }, { key: statusKey(key), source: { id: null, tier: 2 }, until: null, since: NOW, settledAt: NOW });
  const withOps = (b: Body, ...list: Status[]): Body => { const m = modified(b.origin, list, RULES); return { ...b, statuses: list, sheet: m.sheet, stats: m.stats }; };
  const strike = ability('strike', {}, '20');
  const swing = (user: Body, target: Body) => run(strike, user, [user, target], target.id, rolls({ t: [] }, { t: 10 })).outcomes[0]!;

  test('damage taken +25% on the target and dealt +20% on the user multiply: 20 raw is 30', () => {
    const u = body('u', hunterOrigin('bruiser'), place(5, 5), 'party'), t = body('t', hunterOrigin('tank'), place(6, 5), 'foe');
    const plain = swing(u, t).raw;
    expect(plain).toBe(20);
    expect(swing(withOps(u, marked('fury', { op: 'share', on: 'dealt', pct: 20 })), withOps(t, marked('brittle', { op: 'share', on: 'taken', pct: 25 }))).raw).toBeCloseTo(30, 9);
  });

  test('of one side only the strongest increase and the strongest decrease apply, and the product stays within the cap of 1.5', () => {
    const u = body('u', hunterOrigin('bruiser'), place(5, 5), 'party'), t = body('t', hunterOrigin('tank'), place(6, 5), 'foe');
    const two = withOps(t, marked('a', { op: 'share', on: 'taken', pct: 25 }), marked('b', { op: 'share', on: 'taken', pct: 40 }), marked('c', { op: 'share', on: 'taken', pct: -50 }));
    expect(swing(u, two).raw).toBeCloseTo(20 * 1.4 * 0.5, 9);
    const most = withOps(t, marked('a', { op: 'share', on: 'taken', pct: 100 }));
    expect(swing(withOps(u, marked('f', { op: 'share', on: 'dealt', pct: 100 })), most).raw).toBeCloseTo(20 * (1 + RULES.fight.kit.shareCap), 9);
  });

  test('a boss and an elite take a damage-taken share of +40% in full, as any body (the owner, Nov 21): 20 raw is 28', () => {
    const u = body('u', hunterOrigin('bruiser'), place(5, 5), 'party'), up = marked('brittle', { op: 'share', on: 'taken', pct: 40 });
    const boss = withOps(body('t', monsterOrigin('brute', 'boss'), place(6, 5), 'foe'), up), elite = withOps(body('t', monsterOrigin('brute', 'elite'), place(6, 5), 'foe'), up);
    expect([swing(u, boss).raw, swing(u, elite).raw]).toEqual([28, 28]);
  });

  test('a heal is multiplied by the healed share: Brutalize\'s -50% halves it', () => {
    const u = body('u', hunterOrigin('support'), place(5, 5), 'party'), t = withOps(body('t', hunterOrigin('tank'), place(6, 5), 'party', { hp: 1 }), marked('brutal', { op: 'share', on: 'healed', pct: -50 }));
    const heal = ability('support', { effect: { type: 'heal', by: 'hand', formula: formula('40') } });
    expect(run(heal, u, [u, t], t.id, rolls({ t: [] })).outcomes[0]!.dealt).toBe(20);
  });

  test('armor +20 from a sheet op meets the hit as worn armor does; a crit size op is held at 2', () => {
    const u = body('u', hunterOrigin('bruiser'), place(5, 5), 'party'), t = body('t', hunterOrigin('tank'), place(6, 5), 'foe');
    const plated = withOps(t, marked('plate', { op: 'sheet', key: 'armor', amount: { kind: 'number', value: 20 } }));
    expect(plated.sheet.armor).toBe(t.sheet.armor + 20);
    expect(swing(u, plated).dealt).toBe(afterDefence(20, 'physical', u.sheet, { ...t.sheet, armor: t.sheet.armor + 20 }, RULES));
    expect(withOps(u, marked('big', { op: 'sheet', key: 'critSize', amount: { kind: 'number', value: 0.5 } }), marked('bigger', { op: 'sheet', key: 'critSize', amount: { kind: 'number', value: 0.5 } })).sheet.critSize).toBe(RULES.fight.kit.critSizeMax);
  });

  test('a target\'s exposed faces add to the user\'s crit faces, together at most 6', () => {
    const u = body('u', hunterOrigin('bruiser'), place(5, 5), 'party', {}, { critFaces: 2 }), t = body('t', hunterOrigin('tank'), place(6, 5), 'foe');
    const exposed = (n: number) => withOps(t, statusOn({ label: 'Vision', desc: '', ops: [{ op: 'sheet', key: 'exposed', amount: 0.5 }], stack: { cap: 20, leave: { kind: 'never' }, keep: 'fight', threshold: null } },
      { key: statusKey('vision'), source: { id: null, tier: 2 }, until: null, since: NOW, settledAt: NOW }, n));
    const critOn = (target: Body, face: number) => run(strike, u, [u, target], target.id, rolls({ t: [] }, { t: face })).outcomes[0]!.crit;
    expect([critOn(t, 2), critOn(t, 3)]).toEqual([true, false]);
    expect([critOn(exposed(3), 3), critOn(exposed(3), 4)]).toEqual([true, false]);
    expect([critOn(exposed(20), 6), critOn(exposed(20), 7)]).toEqual([true, false]);
  });

  test('a range op adds to a curse\'s 8 and never to a touch', () => {
    const curse = ability('curse', {}, '5'), u = body('u', hunterOrigin('cannon'), place(0, 5), 'party'), far = body('t', hunterOrigin('tank'), place(10, 5), 'foe');
    expect(resolve(curse, u, [u, far], far.id, GRID, rolls({ t: [] }, { t: 1 }), NOW, RULES)).toEqual({ ok: false, reason: 'range' });
    const longer = withOps(u, marked('reach', { op: 'sheet', key: 'range', amount: 3 }));
    expect(resolve(curse, longer, [longer, far], far.id, GRID, rolls({ t: [] }, { t: 1 }), NOW, RULES).ok).toBe(true);
    const next = body('t', hunterOrigin('tank'), place(2, 5), 'foe'), hand = withOps(body('u', hunterOrigin('bruiser'), place(0, 5), 'party'), marked('reach', { op: 'sheet', key: 'range', amount: 3 }));
    expect(resolve(strike, hand, [hand, next], next.id, GRID, rolls({ t: [] }, { t: 10 }), NOW, RULES)).toEqual({ ok: false, reason: 'range' });
  });

  test('a dispel cures the first harmful status put on, a purge every one, and a helpful one stays', () => {
    const u = body('u', hunterOrigin('support'), place(5, 5), 'party');
    const t = withOps(body('t', hunterOrigin('tank'), place(6, 5), 'party'), marked('haste', { op: 'speed', pct: 20 }), marked('slow', { op: 'speed', pct: -20 }), marked('weak', { op: 'share', on: 'dealt', pct: -25 }));
    const cleanse = (which: 'first' | 'all') => find(run(ability('support', { effect: null, ops: [{ op: 'dispel', which }] }), u, [u, t], t.id, rolls({ t: [] })).bodies, 't').statuses.map(s => s.key);
    expect(cleanse('first')).toEqual(['haste', 'weak']);
    expect(cleanse('all')).toEqual(['haste']);
  });

  test('an offensive dispel (kind helpful) strips helpful statuses, keeping worn, neutral, shield-only, and mythic- only on a scripted mythic', () => {
    const u = body('u', hunterOrigin('cannon'), place(5, 5), 'party');
    const wornBuff = statusOn({ label: 'Worn', desc: '', ops: [{ op: 'share', on: 'dealt', pct: 10 }] }, { key: statusKey('worn-buff'), source: { id: null, tier: 2 }, until: null, since: NOW, settledAt: NOW, worn: true });
    const mythicBuff = statusOn({ label: 'Shell', desc: '', ops: [{ op: 'sheet', key: 'armor', amount: { kind: 'number', value: 15 } }] }, { key: statusKey('mythic-shell'), source: { id: null, tier: 5 }, until: null, since: NOW, settledAt: NOW });
    const neutralMark = statusOn({ label: 'Void Brand', desc: '', ops: [{ op: 'note', text: 'Brand' }], end: { ops: [{ op: 'damage', type: 'arcane', amount: formula('10') }], cleanse: 'land' } }, { key: statusKey('void-brand'), source: { id: u.id, tier: 2 }, until: tick(NOW + 2000), since: NOW, settledAt: NOW });
    const stoneSkin = statusOn({ label: 'Stone Skin', desc: '', ops: [{ op: 'shield', amount: { kind: 'number', value: 20 } }] }, { key: statusKey('stone-skin'), source: { id: null, tier: 2 }, until: tick(NOW + 2000), since: NOW, settledAt: NOW });
    const strip = (target: Body, which: 'first' | 'all') => find(
      run(ability('curse', { effect: null, delivery: { kind: 'sure' }, ops: [{ op: 'dispel', which, kind: 'helpful' }] }), u, [u, target], target.id, rolls({ t: [] })).bodies,
      't',
    ).statuses.map(s => s.key);

    // Scripted mythic bearer: mythic-shell is exempt, shield-only Stone Skin stays neutral, haste/bulwark are stripped
    const scripted = withOps(
      body('t', monsterOrigin('brute', 'mythic'), place(6, 5), 'foe', { kind: 'monster', mythic: mythicStart('the-fourth-rider', NOW) }),
      wornBuff,
      mythicBuff,
      neutralMark,
      stoneSkin,
      marked('slow', { op: 'speed', pct: -20 }),
      marked('haste', { op: 'speed', pct: 20 }),
      marked('bulwark', { op: 'share', on: 'taken', pct: -15 }),
    );
    expect(strip(scripted, 'first')).toEqual(['worn-buff', 'mythic-shell', 'void-brand', 'stone-skin', 'slow', 'bulwark']);
    expect(strip(scripted, 'all')).toEqual(['worn-buff', 'mythic-shell', 'void-brand', 'stone-skin', 'slow']);

    // Non-mythic bearer (t.mythic === null): a GM-made buff whose key starts with mythic- is dispelled normally
    const plain = withOps(
      body('t', hunterOrigin('tank'), place(6, 5), 'foe'),
      wornBuff,
      mythicBuff,
      stoneSkin,
      marked('haste', { op: 'speed', pct: 20 }),
    );
    expect(strip(plain, 'first')).toEqual(['worn-buff', 'stone-skin', 'haste']);
    expect(strip(plain, 'all')).toEqual(['worn-buff', 'stone-skin']);
  });

  test('a use\'s dispel of a bomb a cure sets off lands its end as a land op\'s dispel does: the same hit on the same body (SMX-rules-2.3b)', () => {
    const u = body('u', hunterOrigin('support'), place(5, 5), 'party');
    const def: StatusDef = { label: 'Bomb', desc: '', ops: [{ op: 'root' }], end: { ops: [{ op: 'damage', type: 'arcane', amount: formula('20') }], cleanse: 'land' } };
    const t = withOps(body('t', hunterOrigin('tank'), place(6, 5), 'party'), statusOn(def, { key: statusKey('bomb'), source: { id: null, tier: 0 }, until: tick(NOW + 3000), since: NOW, settledAt: NOW }));
    const used = run(ability('support', { effect: null, ops: [{ op: 'dispel', which: 'all' }] }), u, [u, t], t.id, rolls({ t: [] }));
    const rows = new Map([[t.id, t]]), land = landOps(rows, [{ op: 'dispel', which: 'all' }], null, [t.id], { id: null, tier: 0 }, NOW, RULES);
    expect(used.bursts.map(b => b.landed[0]!.dealt)).toEqual([land.landed[0]!.dealt]);
    expect(land.landed[0]!.dealt).toBeGreaterThan(0);
    expect(rowHp(find(used.bodies, 't'))).toBe(rowHp(rows.get(t.id)!));
  });

  test('a use reads a ward whose time ran out as gone: an owed invulnerable status does not hold its bearer at 1 HP (SMX-rules-2.1)', () => {
    const u = body('u', hunterOrigin('bruiser'), place(5, 5), 'party'), big = ability('strike', {}, '999');
    const ward: StatusDef = { label: 'Ward', desc: '', ops: [{ op: 'invulnerable' }], end: { ops: [], cleanse: 'cancel' } };
    const on = (owed: boolean) => withOps(body('t', monsterOrigin('skirmisher'), place(6, 5), 'foe'),
      statusOn(ward, { key: statusKey('ward'), source: { id: null, tier: 0 }, until: owed ? tick(NOW - 500) : tick(NOW + 500), since: tick(0), settledAt: tick(0), ...(owed ? { owed: true as const } : {}) }));
    const hp = (t: Body) => rowHp(find(run(big, u, [u, t], t.id, rolls({ t: [] }, { t: 10 })).bodies, 't'));
    expect([hp(on(false)), hp(on(true))]).toEqual([1, 0]);
  });
});

describe('advantage and held dice: rule 7b, the kept face (kits design 8.2, table 8.9.2)', () => {
  const edge = (key: string, side: 'attack' | 'defend', keep: 'better' | 'worse', spend = true, tag: string | null = null): Status =>
    statusOn({ label: key, desc: '', ops: [{ op: 'edge', side, keep, tag: tag as never, spend }] }, { key: statusKey(key), source: { id: null, tier: 2 }, until: null, since: NOW, settledAt: NOW });
  const boost = (key: string, side: 'attack' | 'defend', die: { kind: 'die'; sides: number } | { kind: 'face'; n: number }): Status =>
    statusOn({ label: key, desc: '', ops: [{ op: 'boost', side, die }] }, { key: statusKey(key), source: { id: null, tier: 2 }, until: null, since: NOW, settledAt: NOW });
  const curse = ability('curse', {}, '10');
  // two equal casters: the edge of rule 8 is 0, so the curse is resisted on 12 or more (resistDc)
  const pair = (u: Status[] = [], t: Status[] = []) => [body('u', hunterOrigin('cannon'), place(5, 5), 'party', { statuses: u }), body('t', hunterOrigin('cannon'), place(6, 5), 'foe', { statuses: t })] as const;
  const avoid = (u: Body, t: Body, rl: Rolls) => run(curse, u, [u, t], t.id, rl).outcomes[0]!.avoid;
  const with2 = (react: number, second: number, boostRolls?: Record<string, number>): Rolls => ({ ...rolls({ t: [] }, { t: react }), second: { t: second } as NonNullable<Rolls['second']>, ...(boostRolls ? { boost: boostRolls as NonNullable<Rolls['boost']> } : {}) });

  test('the attacker\'s edge makes the target keep the lower of two d20s, the defender\'s the higher: 18 and 2 resist one way and not the other', () => {
    const [u0, t0] = pair();
    expect(avoid(u0, t0, rolls({ t: [] }, { t: 18 }))).toBe('resisted');
    const [u1, t1] = pair([edge('focus', 'attack', 'better')]);
    expect(avoid(u1, t1, with2(18, 2))).toBe('caught');
    const [u2, t2] = pair([], [edge('guard', 'defend', 'better')]);
    expect(avoid(u2, t2, with2(2, 18))).toBe('resisted');
  });

  test('an edge and its opposite on one die cancel: one d20 is read and no second is asked for; both spend', () => {
    const [u, t] = pair([edge('focus', 'attack', 'better')], [edge('guard', 'defend', 'better')]);
    expect(needs(curse, u, [u, t], t.id, GRID, NOW, RULES).second).toBeUndefined();
    const r = run(curse, u, [u, t], t.id, rolls({ t: [] }, { t: 18 }));
    expect(r.outcomes[0]!.avoid).toBe('resisted');
    expect([find(r.bodies, 'u').statuses, find(r.bodies, 't').statuses]).toEqual([[], []]);
  });

  test('a spending edge loses a stack after the first use whose die it reached, once however many targets; a worn one holds', () => {
    const blast = ability('blast', {}, '10');
    const spend: Status = statusOn({ label: 'Focus', desc: '', ops: [{ op: 'edge', side: 'attack', keep: 'better', tag: null, spend: true }], stack: { cap: 5, leave: { kind: 'never' }, keep: 'fight', threshold: null } },
      { key: statusKey('focus'), source: { id: null, tier: 2 }, until: null, since: NOW, settledAt: NOW }, 3);
    const u = body('u', hunterOrigin('cannon'), place(0, 0), 'party', { statuses: [spend, edge('bow', 'attack', 'better', false)] });
    const a = body('a', monsterOrigin('brute'), place(8, 5), 'foe'), b = body('b', monsterOrigin('brute'), place(9, 5), 'foe');
    const r = run(blast, u, [u, a, b], place(8, 5), { ...rolls({ a: [], b: [] }, { a: 10, b: 10 }), second: { a: 4, b: 4 } as NonNullable<Rolls['second']> });
    const left = find(r.bodies, 'u').statuses;
    expect(left.map(x => [x.key, 'stacks' in x ? x.stacks : null])).toEqual([['focus', 2], ['bow', null]]);
  });

  test('an edge with a tag reaches only a use with that tag', () => {
    const [u, t] = pair([edge('sword', 'attack', 'better', true, 'sword')]);
    expect(needs(curse, u, [u, t], t.id, GRID, NOW, RULES).second).toBeUndefined();
    expect(needs({ ...curse, tags: ['sword' as never] }, u, [u, t], t.id, GRID, NOW, RULES).second).toEqual([t.id]);
  });

  test('a held die moves the face: the attacker\'s d6 rolled 5 takes 15 to 10, the defender\'s fixed 20 lifts any face to 20; each spends', () => {
    const [u, t] = pair([boost('luck', 'attack', { kind: 'die', sides: 6 })]);
    expect(needs(curse, u, [u, t], t.id, GRID, NOW, RULES).boost).toEqual([{ id: heldDieId(u.id, statusKey('luck'), 0), sides: 6 }]);
    const r = run(curse, u, [u, t], t.id, { ...rolls({ t: [] }, { t: 15 }), boost: { [heldDieId(u.id, statusKey('luck'), 0)]: 5 } });
    expect(r.outcomes[0]!.avoid).toBe('caught');
    expect(find(r.bodies, 'u').statuses).toEqual([]);
    const [u2, t2] = pair([], [boost('myth', 'defend', { kind: 'face', n: 20 })]);
    expect(needs(curse, u2, [u2, t2], t2.id, GRID, NOW, RULES).boost).toBeUndefined();
    expect(avoid(u2, t2, rolls({ t: [] }, { t: 1 }))).toBe('resisted');
  });

  test('several held dice on one body each roll and stack (the owner, Nov 20): a d4 rolled 3 and a d8 rolled 7 take 20 to 10; both spend', () => {
    const [u, t] = pair([boost('bless', 'attack', { kind: 'die', sides: 4 }), boost('focus', 'attack', { kind: 'die', sides: 8 })]);
    const asked = needs(curse, u, [u, t], t.id, GRID, NOW, RULES).boost ?? [];
    expect(asked.map(b => b.sides).sort((x, y) => x - y)).toEqual([4, 8]);
    const held = Object.fromEntries(asked.map(b => [b.id, b.sides === 4 ? 3 : 7])) as NonNullable<Rolls['boost']>;
    const r = run(curse, u, [u, t], t.id, { ...rolls({ t: [] }, { t: 20 }), boost: held });
    expect(r.outcomes[0]!.avoid).toBe('caught');
    expect(find(r.bodies, 'u').statuses).toEqual([]);
  });

  test('a price that takes the user\'s edge leaves the target\'s alone: the second d20 is asked for, and the use lands with the dice asked', () => {
    const [u, t] = pair([edge('focus', 'attack', 'better')], [edge('guard', 'defend', 'better')]);
    const spending = { ...curse, prices: [{ kind: 'stacks', from: 'self', key: statusKey('focus'), take: { kind: 'n', n: 1 } }] } as Ability;
    const n = needs(spending, u, [u, t], t.id, GRID, NOW, RULES);
    expect(n.second).toEqual([t.id]);
    expect(run(spending, u, [u, t], t.id, with2(2, 18)).outcomes[0]!.avoid).toBe('resisted');
  });

  test('a use with an edge waits for its second d20, as for any roll it needs', () => {
    const [u, t] = pair([edge('focus', 'attack', 'better')]);
    expect(resolve(curse, u, [u, t], t.id, GRID, rolls({ t: [] }, { t: 18 }), NOW, RULES)).toEqual({ ok: false, reason: 'needsRoll' });
  });

  test('two edges of one kind do not add: two attack edges are one second d20 kept lower', () => {
    const [u, t] = pair([edge('a', 'attack', 'better'), edge('b', 'attack', 'better')]);
    expect(needs(curse, u, [u, t], t.id, GRID, NOW, RULES).second).toEqual([t.id]);
    expect(avoid(u, t, with2(18, 11))).toBe('caught');
  });
});

describe('who a use may pick and who it catches: the one sight rule (notes-7-stealth.md section 3, stealth unit 4)', () => {
  // A picked target (rule 2) is refused `noTarget` when no body of the user's side perceives it (sight.ts `perceivedBy`):
  // a hidden body is seen by a sight above its level (stealth beats sight at the same level: the owner, Nov 22). A shape at a place catches it whatever
  // the sight; only the untargetable ward keeps a foe out of a shape.
  const curse = ability('curse', {}, '10'), blast = ability('blast', {}, '10');
  const worn = (key: string, ...ops: Op[]): Status => statusOn({ label: key, desc: '', ops }, { key: statusKey(key), source: { id: null, tier: 0 }, until: null, since: NOW, settledAt: NOW });
  const cloak = (level: Level): Status => worn('cloak', { op: 'hidden', level, start: 'anywhere', ends: { hurt: true, revealed: true, dealt: true } });
  const user = (sight: Level = 0, at = place(2, 5)) => body('u', hunterOrigin('cannon'), at, 'party', {}, { sight });
  const foe = (...statuses: Status[]) => body('t', monsterOrigin('brute'), place(8, 5), 'foe', { statuses });
  const picked = (u: Body, bodies: Body[]) => resolve(curse, u, bodies, combatantId('t'), GRID, rolls({ t: [] }, { t: 1 }), NOW, RULES);

  test('a foe hidden at 3 is picked by a sight of 4 or more and refused noTarget at 3 or under', () => {
    const t = foe(cloak(3));
    expect(LEVELS.map(sight => { const u = user(sight); const r = picked(u, [u, t]); return r.ok || r.reason; })).toEqual(['noTarget', 'noTarget', 'noTarget', 'noTarget', true, true]);
  });

  test('an ally whose sight reaches a hidden foe lets the user pick it; a foe with no stealth is picked by any sight', () => {
    const u = user(0), t = foe(cloak(1)), ally = body('a', hunterOrigin('tank'), place(2, 7), 'party', {}, { sight: 2 });
    expect(picked(u, [u, t, ally]).ok).toBe(true);
    expect(picked(u, [u, foe()]).ok).toBe(true);
  });

  test('a blast at a hidden foe\'s place catches it, which no sight of the user perceives', () => {
    const u = user(0), t = foe(cloak(5));
    const r = run(blast, u, [u, t], t.place, rolls({ t: [] }, { t: 1 }));
    expect(r.outcomes.map(o => [o.target, o.avoid !== 'out', o.dealt > 0])).toEqual([['t', true, true]]);
  });

  test('a use\'s reveal op ends each hide it catches that ends on a reveal; a hide that does not stays, and a use with no reveal op ends none', () => {
    const flare = ability('blast', { effect: null, ops: [{ op: 'reveal' }] }), dud = ability('blast', { effect: null });
    const shroud = worn('shroud', { op: 'hidden', level: 1, start: 'anywhere', ends: { hurt: true, revealed: false, dealt: true } });
    const after = (a: Ability, s: Status) => { const u = user(0), t = foe(s); return find(run(a, u, [u, t], t.place, rolls({ t: [] }, { t: 1 })).bodies, 't').statuses.map(x => x.key); };
    expect([after(flare, cloak(2)), after(flare, shroud), after(dud, cloak(2))]).toEqual([[], ['shroud'], ['cloak']]);
  });

  test('an untargetable foe is neither picked nor caught by a blast at its place', () => {
    const u = user(5), t = foe(worn('veil', { op: 'untargetable' }));
    expect(picked(u, [u, t])).toEqual({ ok: false, reason: 'noTarget' });
    const r = run(blast, u, [u, t], t.place, rolls({ t: [] }, { t: 1 }));
    expect([r.outcomes, find(r.bodies, 't')]).toEqual([[], t]);
  });

  test('picking a dead ally or a dead foe is refused noTarget, and usable is false', () => {
    const healer = body('u', hunterOrigin('support'), place(5, 5), 'party');
    const deadAlly = body('a', hunterOrigin('tank'), place(6, 5), 'party', { hp: 0 });
    const deadFoeHunter = body('f', hunterOrigin('tank'), place(6, 6), 'foe', { hp: 0 });
    const deadMonster = body('m', monsterOrigin('brute'), place(4, 5), 'foe', { hp: 0 });
    const heal = ability('support', { effect: { type: 'heal', by: 'hand', formula: formula('20') } });
    const hit = ability('strike', {}, '10');
    const all = [healer, deadAlly, deadFoeHunter, deadMonster];
    expect(resolve(heal, healer, all, deadAlly.id, GRID, rolls({ a: [] }), NOW, RULES)).toEqual({ ok: false, reason: 'noTarget' });
    expect(usable(heal, healer, all, deadAlly.id, GRID, NOW, RULES)).toBe(false);
    expect(needs(heal, healer, all, deadAlly.id, GRID, NOW, RULES)).toEqual({ dice: {}, react: [], refund: false });
    expect(resolve(hit, healer, all, deadFoeHunter.id, GRID, rolls({ f: [] }, { f: 10 }), NOW, RULES)).toEqual({ ok: false, reason: 'noTarget' });
    expect(resolve(hit, healer, all, deadMonster.id, GRID, rolls({ m: [] }, { m: 10 }), NOW, RULES)).toEqual({ ok: false, reason: 'noTarget' });
  });
});

describe('the ambush: a hit from hiding, rule 11c (notes-7-stealth.md section 2, the owner\'s rulings 3 and 5, stealth unit 5)', () => {
  // A hidden user's damage is a dealt increase of `fight.stealth.ambush` against each target whose own eyes do not
  // perceive it; of the user's dealt increases only the strongest applies. It replaces the attacker's edge hiding gave.
  const AMBUSH = RULES.fight.stealth.ambush;
  const worn = (key: string, ...ops: Op[]): Status => statusOn({ label: key, desc: '', ops }, { key: statusKey(key), source: { id: null, tier: 0 }, until: null, since: NOW, settledAt: NOW });
  const cloak = (level: Level): Status => worn('cloak', { op: 'hidden', level, start: 'anywhere', ends: { hurt: true, revealed: true, dealt: true } });
  const dealtUp = (pct: number): Status => worn(`fury${pct}`, { op: 'share', on: 'dealt', pct });
  // 1d8 + 10 at a die of 5 is 15 before any share
  const strike = ability('strike', {}, '1d8 + 10');
  const user = (...statuses: Status[]) => body('u', hunterOrigin('bruiser'), place(5, 5), 'party', { statuses });
  const foe = (sight: Level = 0, statuses: Status[] = [], at = place(6, 5), id = 't') => body(id, hunterOrigin('tank'), at, 'foe', { statuses }, { sight });
  const swing = (u: Body, t: Body) => run(strike, u, [u, t], t.id, rolls({ [t.id]: [5] }, { [t.id]: 10 })).outcomes[0]!;

  test('a hidden user\'s hit deals the ambush times the same hit unhidden at the same dice, and more after armor', () => {
    const plain = swing(user(), foe()), hidden = swing(user(cloak(1)), foe());
    expect([plain.raw, hidden.raw]).toEqual([15, 15 * AMBUSH]);
    expect(hidden.dealt).toBeGreaterThan(plain.dealt);
  });

  test('no ambush against a target that perceives the user: a sight above its stealth level saw it coming (ruling 5; at the same level stealth wins, the owner, Nov 22)', () => {
    expect(LEVELS.map(sight => swing(user(cloak(2)), foe(sight)).raw)).toEqual([15 * AMBUSH, 15 * AMBUSH, 15 * AMBUSH, 15, 15, 15]);
  });

  test('a blast from hiding ambushes each target its eyes miss and not one that sees the user', () => {
    const blast = ability('blast', { delivery: { kind: 'sure' }, foesOnly: true }, '20');
    const u = user(cloak(2)), blind = foe(2, [], place(8, 5), 'b'), seer = foe(3, [], place(9, 5), 's');
    const r = run(blast, u, [u, blind, seer], blind.place, rolls({ b: [], s: [] }));
    expect(r.outcomes.map(o => [o.target, o.raw])).toEqual([['b', 20 * AMBUSH], ['s', 20]]);
  });

  test('with a dealt share of +20% or +50% the hit from hiding is still the ambush times it, not the two compounded', () => {
    // the target takes half, so the product stays inside the share cap and a compounded hit would show: 15 * 0.5 is 7.5
    const half = worn('ward', { op: 'share', on: 'taken', pct: -50 }), t = foe(0, [half]);
    expect(swing(user(), t).raw).toBe(7.5);
    expect([20, 50].map(pct => swing(user(cloak(1), dealtUp(pct)), t).raw)).toEqual([7.5 * AMBUSH, 7.5 * AMBUSH]);
  });

  test('a hit from hiding on a boss or an elite deals 1.5 times, as on any body (the owner, Nov 21: a boss does not halve effects)', () => {
    expect(AMBUSH).toBe(1.5);
    for (const kind of ['normal', 'elite', 'boss'] as const) {
      const t = body('t', monsterOrigin('brute', kind), place(6, 5), 'foe', {}, { sight: 0 });
      expect([kind, swing(user(cloak(1)), t).raw]).toEqual([kind, 15 * 1.5]);
    }
  });

  test('hiding gives the attacker no edge: a hidden user\'s use asks one d20 and lands with it, no second (ruling 3)', () => {
    const u = user(cloak(1)), t = foe();
    expect(needs(strike, u, [u, t], t.id, GRID, NOW, RULES)).toEqual({ dice: { t: [{ count: 1, sides: 8 }] }, react: ['t'], refund: false });
    expect(resolve(strike, u, [u, t], t.id, GRID, rolls({ t: [5] }, { t: 10 }), NOW, RULES).ok).toBe(true);
  });
});

describe('heal and shield power, and damage to shield (item-stats 2)', () => {
  const K = RULES.fight.kit, life = RULES.fight.shieldLife * RULES.fight.round;
  const mark = (key: string, ...ops: Op[]): Status => statusOn({ label: key, desc: '', ops }, { key: statusKey(key), source: { id: null, tier: 2 }, until: null, since: NOW, settledAt: NOW });
  /** A C support whose sheet's heal and shield power is `power`, as 20 points of the bonus give 0.20. */
  const healer = (power: number) => body('u', hunterOrigin('support'), place(5, 5), 'party', {}, { healPower: share(power) });
  const ally = (...statuses: Status[]) => body('a', hunterOrigin('tank'), place(6, 5), 'party', { hp: 1, statuses });
  const mend = (amount: number) => ability('support', { effect: { type: 'heal', by: 'hand', formula: formula(String(amount)) } });
  const ward = (amount: number) => ability('support', { effect: { type: 'shield', by: 'hand', formula: formula(String(amount)) } });
  const cast = (a: Ability, u: Body, t: Body) => run(a, u, [u, t], t.id, rolls({ a: [] }));
  const cut = mark('brutal', { op: 'share', on: 'healed', pct: -50 }), thin = mark('thin', { op: 'share', on: 'shielded', pct: -50 });

  test('an item of +20% heal and shield power on a support makes its heal of 10 land 12', () => {
    const base = hunterOrigin('support') as Extract<Origin, { kind: 'hunter' }>;
    const worn = body('u', { ...base, build: { ...base.build, perks: { healPower: 20 } } }, place(5, 5), 'party');
    expect(cast(mend(10), worn, ally()).outcomes[0]!.dealt).toBe(10 * (1 + 20 / 100));
  });

  test('a heal and a shield of 10 from a giver at 20% power land 12, and 6 on a receiver whose healing or shields received is cut by 50%: the two factors multiply', () => {
    const u = healer(0.2);
    expect([cast(mend(10), u, ally()).outcomes[0]!.dealt, find(cast(ward(10), u, ally()).bodies, 'a').shield!.amount]).toEqual([12, 12]);
    expect([cast(mend(10), u, ally(cut)).outcomes[0]!.dealt, find(cast(ward(10), u, ally(thin)).bodies, 'a').shield!.amount]).toEqual([10 * 1.2 * 0.5, 10 * 1.2 * 0.5]);
  });

  test('the giver\'s power is outside kit.shareCap: at 100% power a heal of 10 on a receiver at the cap\'s largest share lands 10 times 2 times 1.5', () => {
    const boosted = ally(mark('blessed', { op: 'share', on: 'healed', pct: 200 }));
    expect(cast(mend(10), healer(1), boosted).outcomes[0]!.dealt).toBe(10 * 2 * (1 + K.shareCap));
  });

  test('a use\'s shield op, a status\'s shield it puts on, and a land op\'s heal and shield from a giver at 20% each land 12 of 10', () => {
    const u = healer(0.2);
    const op = ability('support', { effect: null, ops: [{ op: 'shield', amount: formula('10') }] });
    const status = ability('support', { effect: null, ops: [statusOf('aegis', { op: 'shield', amount: formula('10') })] });
    expect([find(cast(op, u, ally()).bodies, 'a').shield!.amount, find(cast(status, u, ally()).bodies, 'a').shield!.amount]).toEqual([12, 12]);
    const t = ally(), rows = new Map([[u.id, u], [t.id, t]]);
    landOps(rows, [{ op: 'heal', amount: formula('10'), when: 'use' }, { op: 'shield', amount: formula('10') }], u, [t.id], { id: u.id, tier: 2 }, NOW, RULES);
    expect([rowHp(rows.get(t.id)!) - rowHp(t), rows.get(t.id)!.shield!.amount]).toEqual([12, 12]);
  });

  test('a land op no body lands is not raised: a heal and a shield of 10 with no hitter land 10 on a bearer at 100% power', () => {
    const t = body('a', hunterOrigin('support'), place(6, 5), 'party', { hp: 1 }, { healPower: share(1) }), rows = new Map([[t.id, t]]);
    landOps(rows, [{ op: 'heal', amount: formula('10'), when: 'use' }, { op: 'shield', amount: formula('10') }], null, [t.id], { id: null, tier: 2 }, NOW, RULES);
    expect([rowHp(rows.get(t.id)!) - rowHp(t), rows.get(t.id)!.shield!.amount]).toEqual([10, 10]);
  });

  /** A C bruiser of 200 max HP at 50 HP, its sheet's lifesteal, damage to shield and heal power as given. */
  const hitter = (o: Partial<Sheet>, row: RowPatch<Body> = {}) => body('u', hunterOrigin('bruiser'), place(5, 5), 'party', { hp: 50, ...row }, { hpMax: 200, ...o });
  const foe = body('t', monsterOrigin('brute'), place(6, 5), 'foe', {}, { armor: 0, hpMax: 400 });
  const forty = ability('strike', {}, '40');
  const strikeAt = (u: Body, t: Body, now: number) => ok(resolve(forty, u, [u, t], t.id, GRID, rolls({ t: [] }, { t: 10 }), tick(now), RULES));
  const ceiling = Math.round(K.shieldDrainMax * 200);

  test('heal and shield power raises neither its own lifesteal nor its own damage to shield: at 100% power a hit taking 40 drains 10% of it, 4, and stores 50%, 20', () => {
    const r = strikeAt(hitter({ drain: share(0.1), shieldDrain: share(0.5), healPower: share(1) }), foe, NOW);
    expect([r.drained, r.stored, find(r.bodies, 'u').shield!.amount]).toEqual([40 * 0.1, 40 * 0.5, 40 * 0.5]);
  });

  test('a strike that takes 40 HP from a foe stores half of it as a shield at 50% damage to shield; a second grows it to the ceiling, a fifth of max HP, which a third does not pass', () => {
    const u = hitter({ shieldDrain: share(0.5) });
    const one = strikeAt(u, foe, NOW), two = strikeAt(find(one.bodies, 'u'), find(one.bodies, 't'), NOW + 100), three = strikeAt(find(two.bodies, 'u'), find(two.bodies, 't'), NOW + 200);
    expect(ceiling).toBe(200 / 5);
    expect([one.stored, two.stored, three.stored]).toEqual([20, Math.min(ceiling, 40) - 20, 0]);
    expect([find(one.bodies, 'u').shield!.amount, find(two.bodies, 'u').shield!.amount, find(three.bodies, 'u').shield!.amount]).toEqual([20, ceiling, ceiling]);
  });

  test('the stored shield ends the rules\' shield life after the last gain', () => {
    const one = strikeAt(hitter({ shieldDrain: share(0.5) }), foe, NOW), two = strikeAt(find(one.bodies, 'u'), find(one.bodies, 't'), NOW + 300);
    expect([find(one.bodies, 'u').shield!.until, find(two.bodies, 'u').shield!.until]).toEqual([NOW + life, NOW + 300 + life]);
  });

  test('a larger shield from a support is kept: a shield of 60 stays 60 and the hit stores nothing', () => {
    const r = strikeAt(hitter({ shieldDrain: share(0.5) }, { shield: { amount: 60, until: tick(NOW + 1000) } }), foe, NOW);
    expect([find(r.bodies, 'u').shield!.amount, r.stored]).toEqual([60, 0]);
  });

  test('a shield\'s part and HP past 0 are not counted, as for lifesteal: a hit of 40 on a foe at 10 HP stores half of 10', () => {
    const r = strikeAt(hitter({ shieldDrain: share(0.5) }), atHp(foe, 10), NOW);
    expect(r.stored).toBe(10 * 0.5);
  });

  test('the fight\'s line says what came back: "drains 4", "stores 6", "drains 4 and stores 6", nothing for none', () => {
    expect([drainWords({ healed: 4, stored: 0 }), drainWords({ healed: 0, stored: 6 }), drainWords({ healed: 4, stored: 6 }), drainWords({ healed: 0, stored: 0 })])
      .toEqual(['drains 4', 'stores 6', 'drains 4 and stores 6', null]);
  });
});

describe('dodge-tile ask mode in resolve', () => {
  const blast = ability('blast', {
    range: tiles(12),
    shape: { kind: 'radius', radius: tiles(1), ring: { outer: tiles(2), share: percent(50) } },
    delivery: { kind: 'travel', windup: tick(1000), speed: 'instant' },
  }, '20');
  const caster = body('m', monsterOrigin('caster'), place(1, 5), 'foe');

  test('asks a hunter with two or more dodge tiles, and resolves monsters automatically', () => {
    const h = body('h', hunterOrigin('speed'), place(5, 5), 'party');
    const mob = body('f', monsterOrigin('skirmisher'), place(5, 5), 'party');
    const asked = resolve(blast, caster, [caster, h], place(5, 5), GRID, rolls({ h: [] }, { h: 20 }), NOW, RULES, null, {});
    expect('ask' in asked && asked.ask).toBe(true);
    if ('ask' in asked) {
      expect(asked.who).toBe(h.id);
      expect(asked.mode).toBe('out');
      expect(asked.reach).toBeGreaterThan(0);
      expect(asked.left).toBe(tiles(Math.floor(h.sheet.move)));
      expect(asked.tiles.length).toBeGreaterThanOrEqual(2);
      const picked = asked.tiles.filter(t => t.avoid === 'out').at(-1)!;
      const done = resolve(blast, caster, [caster, h], place(5, 5), GRID, rolls({ h: [] }, { h: 20 }), NOW, RULES, null, { [h.id]: picked.place });
      expect('ok' in done && done.ok).toBe(true);
      if ('ok' in done && done.ok) {
        const after = find(done.bodies, 'h');
        expect(after.place).toEqual(picked.place);
        expect(after.kind === 'hunter' && after.moved).toBe(picked.steps);
        expect(done.outcomes[0]!.avoid).toBe('out');
      }
    }
    const autoMob = resolve(blast, caster, [caster, mob], place(5, 5), GRID, rolls({ f: [] }, { f: 20 }), NOW, RULES, null, {});
    expect('ok' in autoMob && autoMob.ok).toBe(true);
  });

  test('sequential two-hunter blast blocks the first hunter\'s chosen tile for the second hunter', () => {
    const h1 = body('h1', hunterOrigin('speed'), place(5, 5), 'party');
    const h2 = body('h2', hunterOrigin('speed'), place(6, 5), 'party');
    const r = rolls({ h1: [], h2: [] }, { h1: 20, h2: 20 });
    const ask1 = resolve(blast, caster, [caster, h1, h2], place(5, 5), GRID, r, NOW, RULES, null, {});
    expect('ask' in ask1).toBe(true);
    if (!('ask' in ask1)) return;
    expect(ask1.who).toBe(h1.id);
    const chosen1 = ask1.auto.place;
    const ask2 = resolve(blast, caster, [caster, h1, h2], place(5, 5), GRID, r, NOW, RULES, null, { [h1.id]: chosen1 });
    expect('ask' in ask2).toBe(true);
    if (!('ask' in ask2)) return;
    expect(ask2.who).toBe(h2.id);
    expect(ask2.tiles.some(t => t.place.x === chosen1.x && t.place.y === chosen1.y)).toBe(false);
    const chosen2 = ask2.auto.place;
    const done = resolve(blast, caster, [caster, h1, h2], place(5, 5), GRID, r, NOW, RULES, null, { [h1.id]: chosen1, [h2.id]: chosen2 });
    expect('ok' in done && done.ok).toBe(true);
    if ('ok' in done && done.ok) {
      expect(find(done.bodies, 'h1').place).toEqual(chosen1);
      expect(find(done.bodies, 'h2').place).toEqual(chosen2);
    }
  });

  test('free choice lets a hunter stay put (0 bank), step to cover inside the blast, or step to the outer ring', () => {
    const coverGrid: Grid = {
      w: 12, h: 12,
      tiles: Array.from({ length: 12 * 12 }, (_, i) => (i % 12 === 6 && Math.floor(i / 12) === 5 ? 'cover' as const : 'floor' as const)),
    };
    const h = body('h', hunterOrigin('speed'), place(5, 5), 'party', {}, { armor: 0, resist: 0 });
    const r = rolls({ h: [] }, { h: 20 });
    const ask = resolve(blast, caster, [caster, h], place(5, 5), coverGrid, r, NOW, RULES, null, {});
    expect('ask' in ask && ask.mode).toBe('out');

    // Stay put inside full hit: spends 0 movement, takes full hit
    const stayed = resolve(blast, caster, [caster, h], place(5, 5), coverGrid, r, NOW, RULES, null, { [h.id]: place(5, 5) });
    // Step 1 tile onto cover inside full hit: spends 1 movement, gets coverShare reduction
    const covered = resolve(blast, caster, [caster, h], place(5, 5), coverGrid, r, NOW, RULES, null, { [h.id]: place(6, 5) });
    // Step 2 tiles to outer ring: spends 2 movement, gets ring share
    const ringed = resolve(blast, caster, [caster, h], place(5, 5), coverGrid, r, NOW, RULES, null, { [h.id]: place(7, 5) });
    if ('ok' in stayed && stayed.ok && 'ok' in covered && covered.ok && 'ok' in ringed && ringed.ok) {
      expect(stayed.outcomes[0]!.avoid).toBe('caught');
      expect('moved' in find(stayed.bodies, 'h')).toBe(false);
      expect(covered.outcomes[0]!.avoid).toBe('caught');
      expect(covered.outcomes[0]!.dealt).toBeLessThan(stayed.outcomes[0]!.dealt);
      expect(find(covered.bodies, 'h').kind === 'hunter' && find(covered.bodies, 'h').moved).toBe(1);
      expect(ringed.outcomes[0]!.avoid).toBe('ring');
      expect(find(ringed.bodies, 'h').kind === 'hunter' && find(ringed.bodies, 'h').moved).toBe(2);
    } else throw new Error('expected all three free picks to resolve');
  });

  test('movement bank caps dodge reach, and 0 movement left auto-stays without asking', () => {
    const h = body('h', hunterOrigin('tank'), place(5, 5), 'party', {}, { move: tiles(6) });
    const spent4 = withMoved(h, tiles(4));
    const ask = resolve(blast, caster, [caster, spent4], place(5, 5), GRID, rolls({ h: [] }, { h: 20 }), NOW, RULES, null, {});
    expect('ask' in ask).toBe(true);
    if ('ask' in ask) {
      expect([ask.left, ask.reach, ask.mode]).toEqual([tiles(2), tiles(2), 'ring']);
      const done = resolve(blast, caster, [caster, spent4], place(5, 5), GRID, rolls({ h: [] }, { h: 20 }), NOW, RULES, null, { [h.id]: place(7, 5) });
      if ('ok' in done && done.ok) expect(find(done.bodies, 'h').kind === 'hunter' && find(done.bodies, 'h').moved).toBe(6);
      else throw new Error('expected bank-capped pick to resolve');
    }
    const spent6 = withMoved(h, tiles(6));
    const autoStay = resolve(blast, caster, [caster, spent6], place(5, 5), GRID, rolls({ h: [] }, { h: 20 }), NOW, RULES, null, {});
    expect('ok' in autoStay && autoStay.ok).toBe(true);
    if ('ok' in autoStay && autoStay.ok) {
      expect(find(autoStay.bodies, 'h').place).toEqual(place(5, 5));
      expect(autoStay.outcomes[0]!.avoid).toBe('caught');
    }
  });

  test('a negated hunter skips dodging and spends no bank, while a negated shadow still steps aside', () => {
    const negate = ability('support', {
      aim: 'self', shape: { kind: 'self' }, range: tiles(0), effect: null,
      react: { when: 'before', reach: tiles(0) },
      ops: [{ op: 'negate' }],
    });
    const h = body('h', hunterOrigin('speed'), place(5, 5), 'party', { abilities: [negate], armed: { ability: negate.id, on: null, spent: false } });
    const sh = body('sh', monsterOrigin('skirmisher'), place(5, 5), 'party', { kind: 'shadow', owner: combatantId('h'), abilities: [negate], armed: { ability: negate.id, on: null, spent: false } });

    const rHunter = resolve(blast, caster, [caster, h], place(5, 5), GRID, rolls({ h: [] }, { h: 20 }), NOW, RULES, null, {});
    expect('ok' in rHunter && rHunter.ok).toBe(true);
    if ('ok' in rHunter && rHunter.ok) {
      expect(find(rHunter.bodies, 'h').place).toEqual(place(5, 5));
      expect('moved' in find(rHunter.bodies, 'h')).toBe(false);
      expect(rHunter.outcomes[0]!.avoid).toBe('out');
    }
    const rShadow = resolve(blast, caster, [caster, sh], place(5, 5), GRID, rolls({ sh: [] }, { sh: 20 }), NOW, RULES, null, {});
    expect('ok' in rShadow && rShadow.ok).toBe(true);
    if ('ok' in rShadow && rShadow.ok) {
      expect(find(rShadow.bodies, 'sh').place).not.toEqual(place(5, 5));
      expect(rShadow.outcomes[0]!.avoid).toBe('out');
    }
  });

  test('a hunter already in the outer ring with no way clear can step onto cover inside the ring for coverShare reduction', () => {
    const gridTiles = Array.from({ length: 7 * 7 }, () => 'floor' as const);
    const walled: Grid = {
      w: 7, h: 7,
      tiles: gridTiles.map((_, i) => {
        const x = i % 7, y = Math.floor(i / 7);
        if (x === 2 && y === 5) return 'cover';
        if (x === 0 || y === 0 || x === 6 || y === 6 || (x === 1 && y === 1) || (x === 5 && y === 1) || (x === 1 && y === 5) || (x === 5 && y === 5)) return 'wall';
        return 'floor';
      }),
    };
    const m = body('m', monsterOrigin('caster'), place(3, 1), 'foe');
    const h = body('h', hunterOrigin('tank'), place(3, 5), 'party', {}, { move: tiles(2), armor: 0, resist: 0 });
    const slowBlast = ability('blast', {
      range: tiles(12),
      foesOnly: true,
      shape: { kind: 'radius', radius: tiles(1), ring: { outer: tiles(2), share: percent(50) } },
      delivery: { kind: 'travel', windup: tick(1200), speed: 'instant' },
    }, '40');
    const ask = resolve(slowBlast, m, [m, h], place(3, 3), walled, rolls({ h: [] }, { h: 20 }), NOW, RULES, null, {});
    expect('ask' in ask).toBe(true);
    if (!('ask' in ask)) return;
    expect(ask.mode).toBe('ring');
    expect(ask.auto.place).toEqual(h.place);
    expect(ask.tiles.map(t => t.place)).toContainEqual(place(2, 5));
    const stayed = resolve(slowBlast, m, [m, h], place(3, 3), walled, rolls({ h: [] }, { h: 20 }), NOW, RULES, null, { [h.id]: h.place });
    const covered = resolve(slowBlast, m, [m, h], place(3, 3), walled, rolls({ h: [] }, { h: 20 }), NOW, RULES, null, { [h.id]: place(2, 5) });
    if ('ok' in stayed && stayed.ok && 'ok' in covered && covered.ok) {
      expect(stayed.outcomes[0]!.to).toBeNull();
      expect(covered.outcomes[0]!.to).toEqual(place(2, 5));
      expect(covered.outcomes[0]!.dealt).toBeLessThan(stayed.outcomes[0]!.dealt);
    }
  });
});

describe('swap + shove throw order (suplex pin, Wave 4 A2)', () => {
  // resolve.ts landUse runs swapped() before pushed(). Pairing move: { kind: 'swap' } with a shove away from user
  // puts the user on the target's tile and throws the target k tiles behind the user's starting tile (k + 1 total
  // displacement), breaking any held channel via moveBreaks. Flipping swapped/pushed would push target to (8, 5) then
  // swap user to (8, 5) and target to (5, 5), failing both coordinate assertions below.
  const suplex = ability('strike', {
    move: { kind: 'swap' },
    ops: [{ op: 'shove', dir: 'away', from: 'user', tiles: tiles(2) }],
  }, '1');

  test('swap + shove (away from user, 2 tiles) puts user on target\'s tile, throws target 2 tiles behind user\'s start, and breaks a held channel', () => {
    const u = body('u', hunterOrigin('bruiser'), place(5, 5), 'party');
    const channeling = body('t', monsterOrigin('brute'), place(6, 5), 'foe', {
      channel: { ability: abilityId('m'), aim: place(0, 0), charge: 2, spent: 0, state: 'holding' },
    }, { armor: 0, hpMax: 100, hold: share(0.15) });
    const r = run(suplex, u, [u, channeling], channeling.id, rolls({ t: [] }, { t: 10 }));
    expect(r.outcomes[0]!.avoid).toBe('caught');
    // 1 damage is below hold * hpMax (15), so damage alone did not break the channel; moveBreaks did.
    expect(r.outcomes[0]!.dealt).toBe(1);
    expect(r.outcomes[0]!.channelBroken).toBe(false);
    expect(find(r.bodies, 'u').place).toEqual(place(6, 5));
    expect(find(r.bodies, 't').place).toEqual(place(3, 5));
    expect(find(r.bodies, 't').channel?.state).toBe('broken');
    expect(r.shoved).toContain(channeling.id);

    // Contrast: without swap, the same shove moves target forward to (8, 5) and leaves user at (5, 5).
    const plainShove = ability('strike', { ops: [{ op: 'shove', dir: 'away', from: 'user', tiles: tiles(2) }] }, '1');
    const pushedOnly = run(plainShove, u, [u, channeling], channeling.id, rolls({ t: [] }, { t: 10 }));
    expect(find(pushedOnly.bodies, 'u').place).toEqual(place(5, 5));
    expect(find(pushedOnly.bodies, 't').place).toEqual(place(8, 5));
  });

  test('applying a status with root on the same swap + shove ability cancels both swap and shove (the Wave 3 Orbital Pull trap)', () => {
    const u = body('u', hunterOrigin('bruiser'), place(5, 5), 'party');
    const foe = body('t', monsterOrigin('brute'), place(6, 5), 'foe');
    const rootedSuplex = { ...suplex, ops: [...suplex.ops, statusOf('pinned', { op: 'root' })] };
    const r = run(rootedSuplex, u, [u, foe], foe.id, rolls({ t: [] }, { t: 10 }));
    expect(find(r.bodies, 'u').place).toEqual(place(5, 5));
    expect(find(r.bodies, 't').place).toEqual(place(6, 5));
    expect(r.shoved).toEqual([]);
  });
});

describe('footprints in combat resolution (unit 8a-3)', () => {
  const strike = ability('strike', {}, '10');
  const ringBlast = ability('blast', {
    range: tiles(12),
    foesOnly: true,
    delivery: { kind: 'travel', windup: tick(1000), speed: 'instant' },
    shape: { kind: 'radius', radius: tiles(1), ring: { outer: tiles(2), share: percent(50) } },
  }, '40');
  const shove = ability('strike', { ops: [{ op: 'shove', dir: 'away', from: 'user', tiles: tiles(3) }] }, '5');
  const blink = ability('support', { aim: 'place', shape: { kind: 'self' }, range: tiles(6), effect: null, move: { kind: 'blink' } });
  const swap = ability('strike', { move: { kind: 'swap' } }, '5');
  const allySwap = ability('support', { aim: 'ally', shape: { kind: 'touch', reach: tiles(6) }, range: tiles(6), effect: null, move: { kind: 'swap' } });
  const withFoot = (b: Body, foot: Foot): Body => ({ ...b, foot });

  function ringAround(origin: Place, foot: Foot): Place[] {
    const out: Place[] = [];
    for (let y = origin.y - 1; y <= origin.y + foot.h; y++) {
      for (let x = origin.x - 1; x <= origin.x + foot.w; x++) {
        const inside = x >= origin.x && x < origin.x + foot.w && y >= origin.y && y < origin.y + foot.h;
        if (!inside) out.push(place(x, y));
      }
    }
    return out;
  }

  test('reach 1 hits a 2x2 from every one of its 12 adjacent tiles and a 3x3 from every one of its 16, in both directions', () => {
    for (const [foot, expectedCount] of [[{ w: 2, h: 2 }, 12], [{ w: 3, h: 3 }, 16]] as const) {
      const origin = place(6, 5);
      const adjacent = ringAround(origin, foot);
      expect(adjacent).toHaveLength(expectedCount);
      const big = withFoot(body('big', monsterOrigin('brute'), origin, 'foe'), foot);
      for (const p of adjacent) {
        const h = body('h', hunterOrigin('bruiser'), p, 'party');
        expect(resolve(strike, h, [h, big], big.id, GRID, rolls({ big: [] }, { big: 10 }), NOW, RULES).ok, `${foot.w}x${foot.h} hit from ${p.x},${p.y}`).toBe(true);
        expect(resolve(strike, big, [h, big], h.id, GRID, rolls({ h: [] }, { h: 10 }), NOW, RULES).ok, `${foot.w}x${foot.h} swings at ${p.x},${p.y}`).toBe(true);
      }
      // Two tiles away from the nearest edge is refused `range`
      const far = body('h', hunterOrigin('bruiser'), place(origin.x + foot.w + 1, origin.y), 'party');
      expect(resolve(strike, far, [far, big], big.id, GRID, rolls({ big: [] }, { big: 10 }), NOW, RULES)).toEqual({ ok: false, reason: 'range' });
    }
  });

  test('an area blast catches a large body at most once, with a direct hit beating the outer ring', () => {
    const u = body('u', hunterOrigin('cannon'), place(1, 5), 'party');
    // 2x2 at (6, 5) covers (6,5), (7,5), (6,6), (7,6). Rooted (move 0) so roll 10 does not dodge or crit.
    const big = withFoot(body('big', monsterOrigin('brute'), place(6, 5), 'foe', {}, { armor: 0, resist: 0, move: tiles(0) }), { w: 2, h: 2 });
    // Center at (5, 5): (6, 5) is dist 1 (hit), (7, 5) is dist 2 (ring). Body must be hit ONCE as 'caught' (not twice, not ring).
    const hitBeatsRing = run(ringBlast, u, [u, big], place(5, 5), rolls({ big: [] }, { big: 10 }));
    expect(hitBeatsRing.outcomes).toHaveLength(1);
    expect(hitBeatsRing.outcomes[0]!.avoid).toBe('caught');
    expect(hitBeatsRing.outcomes[0]!.raw).toBe(40);

    // Center at (4, 5): (6, 5) is dist 2 (ring), all other tiles are dist 3 (outside). Body is caught once as 'ring' (50% = 20).
    const ringOnly = run(ringBlast, u, [u, big], place(4, 5), rolls({ big: [] }, { big: 10 }));
    expect(ringOnly.outcomes).toHaveLength(1);
    expect(ringOnly.outcomes[0]!.avoid).toBe('ring');
    expect(ringOnly.outcomes[0]!.raw).toBe(20);
  });

  test('large bodies ignore shove, refuse blink and swap as blocked, and block a 1x1 shoved or blinking into their covered tiles', () => {
    const u = body('u', hunterOrigin('bruiser'), place(4, 5), 'party');
    const big = withFoot(body('big', monsterOrigin('brute'), place(5, 5), 'foe'), { w: 2, h: 2 });
    const bigAlly = withFoot(body('ally', monsterOrigin('brute'), place(5, 5), 'party'), { w: 2, h: 2 });

    // Shove against a 2x2 leaves it in place
    const shovedBig = run(shove, u, [u, big], big.id, rolls({ big: [] }, { big: 10 }));
    expect(find(shovedBig.bodies, 'big').place).toEqual(place(5, 5));
    expect(shovedBig.shoved).toEqual([]);

    // Blink by a large body is refused `blocked`; a 1x1 cannot blink onto a non-top-left covered tile of a 2x2
    expect(resolve(blink, big, [u, big], place(10, 5), GRID, rolls({}), NOW, RULES)).toEqual({ ok: false, reason: 'blocked' });
    expect(resolve(blink, u, [u, big], place(6, 6), GRID, rolls({}), NOW, RULES)).toEqual({ ok: false, reason: 'blocked' });

    // Ally swap refuses `blocked` when either target or user is large; foe attack swap refuses `blocked` for a large user and lands without moving a large target
    expect(resolve(allySwap, u, [u, bigAlly], bigAlly.id, GRID, rolls({ ally: [] }), NOW, RULES)).toEqual({ ok: false, reason: 'blocked' });
    expect(resolve(swap, big, [u, big], u.id, GRID, rolls({ u: [] }, { u: 10 }), NOW, RULES)).toEqual({ ok: false, reason: 'blocked' });
    const attackSwapOnBig = run(swap, u, [u, big], big.id, rolls({ big: [] }, { big: 10 }));
    expect(find(attackSwapOnBig.bodies, 'u').place).toEqual(place(4, 5));
    expect(find(attackSwapOnBig.bodies, 'big').place).toEqual(place(5, 5));
    expect(attackSwapOnBig.shoved).toEqual([]);

    // 1x1 shoved east from (4, 6) toward a 2x2 at (6, 5) [covering (6,6)] stops at (5, 6), before the non-top-left tile (6, 6)
    const pusher = body('p', hunterOrigin('bruiser'), place(3, 6), 'party');
    const target = body('t', monsterOrigin('skirmisher'), place(4, 6), 'foe');
    const wallBig = withFoot(body('w', monsterOrigin('brute'), place(6, 5), 'foe'), { w: 2, h: 2 });
    const shovedSmall = run(shove, pusher, [pusher, target, wallBig], target.id, rolls({ t: [] }, { t: 10 }));
    expect(find(shovedSmall.bodies, 't').place).toEqual(place(5, 6));
  });

  test('a large body gets cover reduction only when every tile it covers is cover terrain', () => {
    const u = body('u', hunterOrigin('cannon'), place(1, 5), 'party');
    const big = withFoot(body('big', monsterOrigin('brute'), place(6, 5), 'foe', {}, { armor: 0, resist: 0, move: tiles(0) }), { w: 2, h: 2 });
    const makeCoverGrid = (coverCoords: readonly [number, number][]): Grid => ({
      w: 14, h: 12,
      tiles: Array.from({ length: 14 * 12 }, (_, i): Terrain =>
        coverCoords.some(([x, y]) => y * 14 + x === i) ? 'cover' : 'floor'),
    });
    const threeCover = makeCoverGrid([[6, 5], [7, 5], [6, 6]]);
    const allFourCover = makeCoverGrid([[6, 5], [7, 5], [6, 6], [7, 6]]);
    const rNone = ok(resolve(ringBlast, u, [u, big], place(6, 5), makeCoverGrid([]), rolls({ big: [] }, { big: 10 }), NOW, RULES));
    const rThree = ok(resolve(ringBlast, u, [u, big], place(6, 5), threeCover, rolls({ big: [] }, { big: 10 }), NOW, RULES));
    const rFour = ok(resolve(ringBlast, u, [u, big], place(6, 5), allFourCover, rolls({ big: [] }, { big: 10 }), NOW, RULES));
    expect(rThree.outcomes[0]!.dealt).toBe(rNone.outcomes[0]!.dealt);
    expect(rFour.outcomes[0]!.dealt).toBeLessThan(rNone.outcomes[0]!.dealt);
  });

  test('charge gated finds a large target when aimed at a non-top-left covered tile, and land.ts reached measures by between', () => {
    const u = body('u', hunterOrigin('cannon'), place(1, 5), 'party');
    const marked = statusOn({ label: 'Brand', desc: '', ops: [] }, { key: statusKey('brand'), source: { id: u.id, tier: 2 }, until: null, since: NOW, settledAt: NOW });
    const big = withFoot(body('big', monsterOrigin('brute'), place(6, 5), 'foe', { statuses: [marked] }, { armor: 0, resist: 0 }), { w: 2, h: 2 });
    const gatedBlast = ability('blast', {
      range: tiles(12),
      delivery: { kind: 'sure' },
      gates: [{ kind: 'holds', key: statusKey('brand'), on: 'target', atLeast: 1 }],
    }, '20');
    // Aiming at (7, 6), the bottom-right covered tile of big at (6, 5), satisfies the 'target' holds gate
    expect(resolve(gatedBlast, u, [u, big], place(7, 6), GRID, rolls({ big: [] }), NOW, RULES).ok).toBe(true);

    // land.ts reached with area radius 1 around (7, 6) catches a 2x2 at (5, 4) [covering (6, 5) at dist 1, top-left (5, 4) is dist 3]
    const center = body('c', hunterOrigin('bruiser'), place(7, 6), 'party');
    const farCorner = withFoot(body('big', monsterOrigin('brute'), place(5, 4), 'foe', {}, { armor: 0, resist: 0 }), { w: 2, h: 2 });
    const rows = new Map([[center.id, center], [farCorner.id, farCorner]]);
    expect(reached(rows, center, { kind: 'area', radius: tiles(1), on: 'foes' }).map(b => b.id)).toEqual([farCorner.id]);
  });
});
