// A solo run and a hunter's personal gates (src/core/gates/solo.ts, personal.ts; notes-2-solo.md). A run's write is
// checked against an end written by hand, so the expected sheet comes from the end itself: what the play left is what
// the sheet holds, through the life machine for the death saves. The engine's own play is checked once end to end.
import { ALONE, PENDING_WORDS, pendingApproved, pendingHeard, pendingOf, pendingRefused, waitingIn } from '../src/core/hunter/pending.ts';
import { afterEach, describe, expect, test } from 'bun:test';
import { RANKS, RULES, rulesOf } from '../src/core/rules.ts';
import type { StatusDef } from '../src/core/combat/effect-ops.ts';
import { statusKey } from '../src/core/combat/effect-ops.ts';
import { monsterXp, parseMonster, seedMonsters } from '../src/core/registry/monsters.ts';
import type { Monster, MonsterTemplate } from '../src/core/registry/monsters.ts';
import type { Rules } from '../src/core/rules.ts';
import { freshSave, newHunter } from '../src/core/save.ts';
import type { Hunter, ParseEnv, Save } from '../src/core/save.ts';
import { isRefused, refuse } from '../src/core/save-step.ts';
import type { Refused } from '../src/core/save-step.ts';
import { abilityId, combatantId } from '../src/core/combat/ability-types.ts';
import { IDLE, ODDS_RUNS, endOf as playEndOf, oddsLine, oddsStep, readOdds } from '../src/core/combat/odds.ts';
import { playBegin, playOver, playStep } from '../src/core/combat/play.ts';
import type { Play } from '../src/core/combat/play.ts';
import { sensible } from '../src/core/combat/policy.ts';
import { itemAbilityId } from '../src/core/registry/abilities.ts';
import type { Running } from '../src/core/combat/fight-types.ts';
import type { CombatantId } from '../src/core/combat/ability-types.ts';
import type { Body } from '../src/core/combat/effect-ops.ts';
import { reduce } from '../src/core/combat/fight.ts';
import { hunterRow, monsterRows } from '../src/core/combat/rows.ts';
import { rowHp } from '../src/core/combat/row-hp.ts';
import { resolve } from '../src/core/combat/resolve.ts';
import { openGrid, place, tiles } from '../src/core/combat/space.ts';
import { tick } from '../src/core/combat/timeline.ts';
import { diceOf, mean } from '../src/core/formula.ts';
import { abilityOf, formulaOf } from '../src/core/registry/ability-kinds.ts';
import type { OddsRun, RowEnd, RunEnd, Weighed } from '../src/core/combat/odds.ts';
import type { OddsApi } from '../src/core/api.ts';
import { SOLO_REFUSAL_WORDS, SOLO_WORDS, clampKeyReward, keyCeiling, keyUseWords, keyUsed, personalNews, pooled, ranOn, runCostLines, soloConfirmLines, soloAnswerBody, soloDoc, soloFight, soloKey, soloPlan, soloRan, soloReady, soloRoute, soloRuleSet, soloRunBody, soloTaken, soloTargets, soloTick } from '../src/core/gates/solo.ts';
import { gateKeyCapText, gateKeyConfirmText, gateKeyText } from '../src/core/effects.ts';
import { worldDoc } from '../src/core/gates/world.ts';
import { DOCS, DOC_MAX, newEvent, parseEvent } from '../src/core/protocol.ts';
import type { ReadyCtx, SoloGate, SoloRoute, SoloRun, SoloTarget } from '../src/core/gates/solo.ts';
import { newSolo, parseSolo, personalGateId, soloTracked, soloWake } from '../src/core/gates/personal.ts';
import type { PersonalGate } from '../src/core/gates/personal.ts';
import { rollLoot, soloRank } from '../src/core/gates/spawn.ts';
import { personalCrystal } from '../src/core/hunter/crystal.ts';
import { grant } from '../src/core/hunter/grant.ts';
import { WAYS_BACK } from '../src/core/hunter/vitals.ts';
import { hunterSheet } from '../src/core/hunter/sheet.ts';
import { nextWake } from '../src/core/hunter/quests.ts';
import { dayKey } from '../src/core/day.ts';
import { SHOP_ITEMS, lootPool, parseItem, valueOf } from '../src/core/registry/items.ts';
import { gatePreset } from '../src/core/gates/preset.ts';
import { DEFAULT_DIFFICULTY, difficultyFactor, scaleRowMonster, withDifficulty } from '../src/core/gates/difficulty.ts';
import { gateFoeScale, partyScaleFactor, scaleMonsterForParty } from '../src/core/gates/party-scale.ts';
import { STARTER_TEMPLATES, buildStarterHunter } from '../src/core/hunter/templates.ts';
import { newNpc, npcTierPreset, npcXp } from '../src/core/registry/npcs.ts';
import { builtInItemId, fightId, presetLineId } from '../src/core/ids.ts';
import { bagOf, putItem, sellPrice } from '../src/core/hunter/inventory.ts';
import { newRewards } from '../src/core/rewards.ts';
import { stashDeposit, stashTake } from '../src/core/trade/stash.ts';
import { itemDefDataOf, refGrant, resolveGrant } from '../src/core/registry/item-book.ts';
import type { HeldItem, ItemGrant } from '../src/core/registry/item-book.ts';
import { seedId } from '../src/core/ids.ts';
import type { GateId, HunterId, ItemId, MonsterId, NpcId } from '../src/core/ids.ts';
import { den } from './models/gate-events.ts';
import { dev, gmKey, hid, iid, room, skid } from './fixtures/ids.ts';
import { lifeAt } from './fixtures/life.ts';
import type { Life } from '../src/core/hunter/vitals.ts';

const AT = '2026-11-18T10:00:00.000Z', NOW = Date.parse(AT), HOUR = 3600e3;
const ENV: ParseEnv = { now: new Date(AT), newDeviceToken: () => 'test-device-token-0123456789abcd', newDeviceId: () => dev('d-me') };
const H1 = hid('h1'), ME = combatantId('solo-h');
const ok = <T>(r: T | Refused): T => { if (isRefused(r)) throw new Error(`refused: ${r.why}`); return r as T; };
const goblin = seedId<'m'>('goblin') as MonsterId;

const mira = (h: Partial<Hunter> = {}): Hunter => ({ ...newHunter(RULES), id: H1, name: 'Mira', ...h });
const pgate = (n: number, at = AT, hours = 24, count = 1): PersonalGate =>
  ({ id: personalGateId(n), name: 'Goblin Warren', rank: 'E', monsters: [{ monsterId: goblin, count }], at, closesAt: new Date(Date.parse(at) + hours * HOUR).toISOString() });
const worldGate = { ...den('detected'), monsters: [{ monsterId: goblin, count: 2 }], bossId: null, solo: true };
/** This phone alone: Mira with one personal gate, and the world's Goblin Den open to solo runs. */
function alone(h: Partial<Hunter> = {}): Save {
  const s = freshSave(ENV, { onboarded: true });
  return { ...s, hunters: [mira({ solo: { clock: { at: 'off' }, gates: [pgate(1)] }, ...h })], gates: [worldGate] };
}
/** Rules with timed personal gates explicitly enabled (RULES.solo.personal defaults false per the owner's Nov 20 ruling). */
const PERSONAL_ON: Rules = { ...RULES, solo: { ...RULES.solo, personal: true } };
const ctx = (c: Partial<ReadyCtx> = {}): ReadyCtx => ({ R: PERSONAL_ON, route: 'local', held: false, nowMs: NOW, ...c });
const day = { at: AT, today: dayKey(new Date(AT), 0), R: PERSONAL_ON };
const PERSONAL: SoloGate = { kind: 'personal', id: personalGateId(1) }, WORLD: SoloGate = { kind: 'world', id: 'g-den' as GateId };

/** A run's end written by hand: Mira's row as `row` says, the outcome and the rounds. Its life as the fight left it is its HP's (`lifeAt`). */
function endOf(outcome: RunEnd['outcome'], row: Partial<RowEnd>, spent: RunEnd['spent'] = []): RunEnd {
  const hp = row.hp ?? 7, { life: lifeLeft } = lifeAt('hunter', hp);
  return { outcome, rounds: 4, commands: 30, spent, party: { [ME]: { hp, mana: 3, fatigue: 22, statuses: [], used: {}, life: lifeLeft.at, lifeLeft: lifeLeft as Life, kills: [], ...row } } };
}
const runOf = (s: Save, end: RunEnd, route: SoloRoute = 'local'): SoloRun => ({ end, hunter: ME, shadows: {}, from: soloKey(s.hunters[0]!, RULES), route });
/** The names of a bag's lines under the shipped rules. */
const namesIn = (h: { readonly items: readonly HeldItem[] }): string[] => bagOf(h, RULES).map(i => i.name);
/** The name a grant reads under the shipped rules. */
const nameOf = (g: ItemGrant): string => resolveGrant(g, RULES).name;
const ROOM = room('ABCD23'), IN_ROOM: SoloRoute = { room: ROOM };
const NO_LOOT = { gold: 0, items: [] };
const hunter = (s: Save): Hunter => s.hunters[0]!;
/** All the XP a hunter has gained: its levels' XP (`xpPerLevel` × level for each) and what it holds toward the next. */
const lifetimeXp = (h: Hunter): number => h.xp + Array.from({ length: h.level - 1 }, (_, i) => RULES.xpPerLevel * (i + 1)).reduce((a, b) => a + b, 0);

describe('a run writes what the play left, in one write', () => {
  test('a cleared personal gate: everything back, the gate gone, its roster\'s XP and the loot given, a log line', () => {
    const s = alone({ restsTaken: RULES.rest.perGate }), loot = { gold: 120, items: [refGrant(SHOP_ITEMS[0]!.defId)] };
    const r = ok(soloRan(s, H1, PERSONAL, runOf(s, endOf('won', {})), loot, { day, ready: ctx() }));
    const h = hunter(r.save), max = hunterSheet(h, RULES).sheet;
    // the owner, Nov 22: "after a dungeon clear they should get everything back"
    expect([h.life, h.mana, h.fatigue, h.restsTaken]).toEqual([{ at: 'up', hp: max.hpMax }, max.manaMax, 0, 0]);
    expect(h.solo.gates).toEqual([]);
    expect(r.xp, 'one goblin of 125 XP').toBe(125);
    expect(lifetimeXp(h)).toBe(125);
    expect([h.level, h.xp]).toEqual([2, 25]);
    expect(h.gold).toBe(120);
    expect(namesIn(h)).toContain(SHOP_ITEMS[0]!.name);
    expect(r.save.log.some(l => l.title === 'Solo run' && l.text === 'Mira cleared "Goblin Warren" (E-rank) alone in 4 rounds.')).toBe(true);
    expect(r.granted?.lines).toContain('+125 XP');
    // the run and the gate it cleared are facts of the chronicle, in the run's write
    expect(h.chronicle.inbox.slice(0, 2)).toMatchObject([
      { kind: 'solo', outcome: 'won', name: 'Goblin Warren', rank: 'E', above: 0, rounds: 4, life: 'up', personal: true },
      { kind: 'gate', name: 'Goblin Warren', rank: 'E', above: 0, toBreak: null },
    ]);
  });

  test('the monsters a run took down are kill facts, measured against the hunter\'s rank, after the run\'s own fact', () => {
    const s = alone(), kills = [{ monster: 'Goblin', rank: 'D' as const, type: 'Humanoid', mkind: 'normal' as const, hpPct: 55, payback: false }];
    const h = hunter(ok(soloRan(s, H1, PERSONAL, runOf(s, endOf('won', { kills })), NO_LOOT, { day, ready: ctx() })).save);
    expect(h.chronicle.inbox.map(f => f.kind).slice(0, 3)).toEqual(['solo', 'kill', 'gate']);
    expect(h.chronicle.inbox[1]).toEqual({ kind: 'kill', monster: 'Goblin', rank: 'D', type: 'Humanoid', mkind: 'normal', above: 1, hpPct: 55, payback: false, where: 'solo' });
  });

  test('a run that fell leaves the hunter dead, as its row was at the fight\'s end', () => {
    const s = alone();
    const dead = ok(soloRan(s, H1, PERSONAL, runOf(s, endOf('lost', { hp: 0 })), NO_LOOT, { day, ready: ctx() }));
    expect(hunter(dead.save).life).toEqual({ at: 'dead' });
    expect(hunter(dead.save).solo.gates.map(g => g.id), 'the gate stays').toEqual([personalGateId(1)]);
    expect(hunter(dead.save).xp).toBe(0);
    expect(dead.save.log[0]!.text).toBe('Mira failed to clear "Goblin Warren" (E-rank) alone in 4 rounds and died.');
  });

  test('a retreat pays its cost, keeps rests spent, and leaves the gate open', () => {
    const s = alone({ restsTaken: RULES.rest.perGate }), r = ok(soloRan(s, H1, PERSONAL, runOf(s, { ...endOf('stalled', { hp: 2, fatigue: 60 }), rounds: 40 }), NO_LOOT, { day, ready: ctx() }));
    expect([hunter(r.save).life, hunter(r.save).fatigue]).toEqual([{ at: 'up', hp: 2 }, 60]);
    expect(hunter(r.save).restsTaken, 'a retreat leaves the gate open, so rests taken stay spent').toBe(RULES.rest.perGate);
    expect(hunter(r.save).solo.gates).toHaveLength(1);
    expect(r.save.log[0]!.text).toBe('Mira retreated from "Goblin Warren" (E-rank) alone after 40 rounds.');
  });

  test('solo run rests: a retreat keeps restsTaken on personal and world gates, while a win and a loss reset it', () => {
    const s = alone({ restsTaken: RULES.rest.perGate });
    const retreatedWorld = ok(soloRan(s, H1, WORLD, runOf(s, { ...endOf('stalled', { hp: 5 }), rounds: 40 }), NO_LOOT, { day, ready: ctx() }));
    expect(hunter(retreatedWorld.save).restsTaken, 'retreat from a world gate keeps restsTaken').toBe(RULES.rest.perGate);
    const lostPersonal = ok(soloRan(s, H1, PERSONAL, runOf(s, endOf('lost', { hp: 0 })), NO_LOOT, { day, ready: ctx() }));
    expect(hunter(lostPersonal.save).restsTaken, 'a loss on a personal gate resets restsTaken').toBe(0);
    const lostWorld = ok(soloRan(s, H1, WORLD, runOf(s, endOf('lost', { hp: 0 })), NO_LOOT, { day, ready: ctx() }));
    expect(hunter(lostWorld.save).restsTaken, 'a loss on a world gate resets restsTaken').toBe(0);
    const wonWorld = ok(soloRan(s, H1, WORLD, runOf(s, endOf('won', {})), NO_LOOT, { day, ready: ctx() }));
    expect(hunter(wonWorld.save).restsTaken, 'a win on a world gate resets restsTaken').toBe(0);
  });

  test('the items a run used leave the bag, one per use; a rank-capped potion below the hunter\'s rank is never spent in a solo run', () => {
    const potion = refGrant(SHOP_ITEMS.find(d => d.name === 'Health Potion (E)')!.defId, 3);
    const s = alone({ ...putItem(mira({ solo: { clock: { at: 'off' }, gates: [pgate(1)] } }), potion, iid('i5'), RULES) });
    const r = ok(soloRan(s, H1, PERSONAL, runOf(s, endOf('won', {}, [{ by: ME, item: iid('i5') }, { by: ME, item: iid('i5') }])), NO_LOOT, { day, ready: ctx() }));
    expect(hunter(r.save).items.find(i => i.id === iid('i5'))!.qty).toBe(1);

    // A B-rank hunter injured in a solo fight never drinks a rank-E capped Health Potion (E)
    const highHunter = putItem(mira({ rank: 'B', life: { at: 'up', hp: 5 }, solo: { clock: { at: 'off' }, gates: [pgate(1)] } }), potion, iid('i5'), RULES);
    const highSave = { ...alone(), hunters: [highHunter] };
    const run = played(highSave, PERSONAL, 7);
    expect(run.end.spent.some(x => x.item === iid('i5'))).toBe(false);
  });

  test('a solo fight and its odds sims never drink a consumable more times than the bag holds (qty 1 and qty 2)', () => {
    const potDefId = SHOP_ITEMS.find(d => d.name === 'Health Potion (E)')!.defId;
    for (const qty of [1, 2] as const) {
      const h = putItem(
        mira({ life: { at: 'up', hp: 10 }, solo: { clock: { at: 'off' }, gates: [pgate(1, AT, 24, 2)] } }),
        refGrant(potDefId, qty),
        iid('i5'),
        RULES,
      );
      const s = { ...alone(), hunters: [h] };
      const ready = ok(soloReady(s, H1, PERSONAL, ctx()));
      const made = soloFight(ready.h, ready.target, RULES)!;
      let run = oddsStep(IDLE, { type: 'ask', fight: made.fight, seed: 42, of: ODDS_RUNS }, made.R);
      while (run.state === 'running') run = oddsStep(run, { type: 'step', commands: 500 }, made.R);
      if (run.state !== 'done') throw new Error('expected done');
      const maxUsed = Math.max(0, ...run.odds.ends.map(e => e.spent.filter(x => x.item === iid('i5')).length));
      expect(maxUsed, `qty=${qty}: never exceeds bag qty across 100 plays`).toBeLessThanOrEqual(qty);
      expect(maxUsed, `qty=${qty}: injured hunter actually uses their potion`).toBe(qty);
    }
  });

  test('a run is written whole or not at all: a hunter gone, a gate gone, or a hunter changed while it played', () => {
    const s = alone(), run = runOf(s, endOf('won', {}));
    expect(soloRan({ ...s, hunters: [] }, H1, PERSONAL, run, NO_LOOT, { day, ready: ctx() })).toEqual({ ok: false, why: 'no-hunter' });
    expect(soloRan(s, H1, { kind: 'personal', id: personalGateId(9) }, run, NO_LOOT, { day, ready: ctx() })).toEqual({ ok: false, why: 'gone' });
    const healed = { ...s, hunters: [{ ...hunter(s), mana: 0 }] };
    expect(soloRan(healed, H1, PERSONAL, run, NO_LOOT, { day, ready: ctx() })).toEqual({ ok: false, why: 'changed' });
  });

  test('a world gate cleared on this phone is its Clear for a party of one: four times its 250 XP due and four times the 40 gold rolled', () => {
    const s = alone(), r = ok(soloRan(s, H1, WORLD, runOf(s, endOf('won', {})), { gold: 40, items: [] }, { day, ready: ctx() }));
    const g = r.save.gates[0]!;
    expect(RULES.gateParty, 'the gate is made for 4, so one hunter takes 4 shares').toBe(4);
    expect(g.status).toBe('cleared');
    expect(g.xpPaid, 'the gate owed its 250 XP and owes nothing now').toBe(250);
    expect([r.xp, lifetimeXp(hunter(r.save)), hunter(r.save).gold]).toEqual([1000, 1000, 160]);
    expect(r.save.log.map(l => l.title).filter(t => t === 'Solo run' || t === 'GATE CLEARED').sort()).toEqual(['GATE CLEARED', 'Solo run']);
    expect(r.save.log.find(l => l.title === 'GATE CLEARED')!.text).toContain('Mira rewarded: +1000 XP, 160 gold, 48 mana crystal.');
  });

  test('a world gate the hunter fell in is entered, and pays nothing', () => {
    const s = alone(), r = ok(soloRan(s, H1, WORLD, runOf(s, endOf('lost', { hp: 0 })), NO_LOOT, { day, ready: ctx() }));
    expect(r.save.gates[0]!.status).toBe('raiding');
    expect(hunter(r.save).xp).toBe(0);
  });

  test('a player in a room settles a room\'s gate in that room, never on its own phone; alone or the GM, on this phone', () => {
    expect([soloRoute('alone', null), soloRoute('gm', ROOM), soloRoute('player', ROOM)]).toEqual(['local', 'local', { room: ROOM }]);
  });
});

describe('personal-gate clear rewards wait for the GM in a room and pay at once alone (row 51)', () => {
  const inRoom = (s: Save, asGm = false): Save => ({
    ...s,
    settings: { ...s.settings, sync: { ...s.settings.sync, room: ROOM, gmKey: asGm ? gmKey('gm-key-test-0123456789abcdef') : null } },
  });
  const loot = { gold: 45, items: [refGrant(SHOP_ITEMS[0]!.defId)] };
  const log = { at: AT, cap: RULES.logCap };
  const stamp = { device: dev('d-gm'), now: NOW, rand: 0.4 };

  test('a lone phone pays XP, gold and items at once, with no room ask or waiting record', () => {
    const s = alone();
    const r = ok(soloRan(s, H1, PERSONAL, runOf(s, endOf('won', {})), loot, { day, ready: ctx(), seat: ALONE }));
    const h = hunter(r.save);
    expect([r.xp, lifetimeXp(h), h.gold]).toEqual([125, 125, 45]);
    expect(namesIn(h)).toContain(SHOP_ITEMS[0]!.name);
    expect(r.granted?.lines).toContain('+125 XP');
    expect(r.save.settings.sync.outbox ?? []).toEqual([]);
    expect(pendingOf(r.save)).toEqual([]);
  });

  test('a lone personal-gate clear whose grant is refused writes nothing and the gate stays', () => {
    const s = alone();
    const res = soloRan(s, H1, PERSONAL, runOf(s, endOf('won', {})), loot, { day, ready: ctx(), seat: ALONE, grant: () => refuse('no-hunter') });
    expect(res).toEqual({ ok: false, why: 'no-hunter' });
    expect(hunter(s).solo.gates.map(g => g.id)).toEqual([personalGateId(1)]);
    expect([hunter(s).xp, hunter(s).gold, hunter(s).items]).toEqual([0, 0, []]);
    expect(s.log.filter(l => l.title === 'Solo run')).toEqual([]);
  });

  test('a room player\'s personal-gate clear removes the gate, pays nothing at once, and posts a sealed rewardAsk for the GM', () => {
    const s = inRoom(alone({ restsTaken: RULES.rest.perGate }), false);
    const r = ok(soloRan(s, H1, PERSONAL, runOf(s, endOf('won', {})), loot, { day, ready: ctx() }));
    const h = hunter(r.save), max = hunterSheet(h, RULES).sheet;
    expect(h.solo.gates).toEqual([]);
    expect([h.life, h.mana, h.fatigue, h.restsTaken]).toEqual([{ at: 'up', hp: max.hpMax }, max.manaMax, 0, 0]);
    expect([r.xp, h.xp, h.gold, h.items]).toEqual([125, 0, 0, []]);
    expect(r.granted).toBeNull();
    expect(pendingOf(r.save)).toEqual([]);

    const out = r.save.settings.sync.outbox ?? [];
    expect(out).toHaveLength(1);
    const letter = out[0]!.letter;
    expect(letter.kind).toBe('event');
    if (letter.kind !== 'event' || letter.event.type !== 'rewardAsk') throw new Error('expected rewardAsk');
    expect(letter.event.payload).toMatchObject({
      by: `${ENV.newDeviceId()}:${H1}`,
      name: 'Mira',
      from: 'solo',
      what: 'Goblin Warren',
      rewards: { xp: 125, gold: 45, items: [loot.items[0]] },
    });
    expect(parseEvent('rewardAsk', JSON.parse(JSON.stringify(letter.event.payload)))).toEqual(letter.event);
  });

  test('the GM\'s own hunter\'s personal-gate clear in a room waits in the GM\'s "Waiting for you" list and pays nothing at once', () => {
    const s = inRoom(alone(), true);
    const r = ok(soloRan(s, H1, PERSONAL, runOf(s, endOf('won', {})), loot, { day, ready: ctx() }));
    const h = hunter(r.save);
    expect(h.solo.gates).toEqual([]);
    expect([h.xp, h.gold, h.items]).toEqual([0, 0, []]);
    expect(r.granted).toBeNull();
    expect(r.save.settings.sync.outbox ?? []).toEqual([]);
    const waited = waitingIn(r.save, ROOM);
    expect(waited).toHaveLength(1);
    expect(waited[0]).toMatchObject({
      room: ROOM,
      to: `${ENV.newDeviceId()}:${H1}`,
      name: 'Mira',
      from: 'solo',
      what: 'Goblin Warren',
      at: 'waiting',
      rewards: { xp: 125, gold: 45, items: [loot.items[0]] },
    });
  });

  test('approving a player\'s waiting personal-gate clear pays exactly what the run earned, once', () => {
    const playerStart = inRoom(alone(), false);
    const ran = ok(soloRan(playerStart, H1, PERSONAL, runOf(playerStart, endOf('won', {})), loot, { day, ready: ctx() }));
    const letter = ran.save.settings.sync.outbox![0]!.letter;
    if (letter.kind !== 'event' || letter.event.type !== 'rewardAsk') throw new Error('expected rewardAsk');

    const gmStart = inRoom(freshSave({ ...ENV, newDeviceId: () => dev('d-gm') }, { onboarded: true }), true);
    const heard = pendingHeard(gmStart, letter.event.payload, ROOM, log);
    const rec = waitingIn(heard, ROOM)[0]!;
    expect([rec.from, rec.what, rec.rewards.xp, rec.rewards.gold, rec.rewards.items.map(nameOf)]).toEqual(['solo', 'Goblin Warren', 125, 45, [SHOP_ITEMS[0]!.name]]);

    const approved = ok(pendingApproved(heard, rec.id, rec.rewards));
    expect(waitingIn(approved, ROOM)).toEqual([]);
    expect(pendingApproved(approved, rec.id, rec.rewards)).toEqual({ ok: false, why: 'answered' });

    const paid = ok(grant(ran.save, H1, rec.rewards, { ...day, vitals: 'sheet' }));
    const h = hunter(paid.save);
    expect([lifetimeXp(h), h.gold, namesIn(h)]).toEqual([125, 45, [SHOP_ITEMS[0]!.name]]);
  });

  test('refusing a waiting personal-gate clear pays nothing and tells a player\'s phone without telling the GM\'s own', () => {
    const playerStart = inRoom(alone(), false);
    const ran = ok(soloRan(playerStart, H1, PERSONAL, runOf(playerStart, endOf('won', {})), loot, { day, ready: ctx() }));
    const letter = ran.save.settings.sync.outbox![0]!.letter;
    if (letter.kind !== 'event' || letter.event.type !== 'rewardAsk') throw new Error('expected rewardAsk');

    const gmStart = inRoom(freshSave({ ...ENV, newDeviceId: () => dev('d-gm') }, { onboarded: true }), true);
    const heard = pendingHeard(gmStart, letter.event.payload, ROOM, log);
    const rec = waitingIn(heard, ROOM)[0]!;
    const refused = ok(pendingRefused(heard, rec.id, { stamp, log }));
    expect(waitingIn(refused, ROOM)).toEqual([]);
    expect(pendingOf(refused)[0]!.at).toBe('refused');
    const sent = refused.settings.sync.outbox![0]!.letter;
    expect(sent.kind === 'event' && sent.event.type === 'system' && sent.event.payload).toMatchObject({
      to: [rec.to],
      title: 'REWARD REFUSED',
      body: PENDING_WORDS.refusedBody('solo', 'Goblin Warren'),
    });
    expect([hunter(ran.save).xp, hunter(ran.save).gold, hunter(ran.save).items]).toEqual([0, 0, []]);

    const gmOwn = ok(soloRan(inRoom(alone(), true), H1, PERSONAL, runOf(inRoom(alone(), true), endOf('won', {})), loot, { day, ready: ctx() }));
    const ownRefused = ok(pendingRefused(gmOwn.save, waitingIn(gmOwn.save, ROOM)[0]!.id, { stamp, log }));
    expect(ownRefused.settings.sync.outbox ?? []).toEqual([]);
    expect([hunter(ownRefused).xp, hunter(ownRefused).gold, hunter(ownRefused).items]).toEqual([0, 0, []]);
  });
});

describe('who may enter, and the words of each refusal', () => {
  const s = alone();
  const why = (save: Save, gate: SoloGate, c: Partial<ReadyCtx> = {}) => { const r = soloReady(save, H1, gate, ctx(c)); return isRefused(r) ? r.why : 'ok'; };
  test('the hunter: in a fight, dead, collapsed', () => {
    expect(why(s, PERSONAL)).toBe('ok');
    expect(why(s, PERSONAL, { held: true })).toBe('fight');
    expect(why(alone({ life: { at: 'dead' } }), PERSONAL)).toBe('dead');
    expect(why(alone({ collapsed: true }), PERSONAL)).toBe('collapsed');
    expect(why(alone({ penalty: { since: AT, days: 1, questId: 'q1' as never } }), PERSONAL), 'a penalty bars no gate').toBe('ok');
  });
  test('the gate: closed, gone, not solo, not the hunter played in the room, a run waiting, no monsters; held personal gate stays enterable when timers are off (F7)', () => {
    expect(why(s, PERSONAL, { nowMs: NOW + 25 * HOUR })).toBe('closed');
    expect(why(s, { kind: 'personal', id: personalGateId(2) })).toBe('gone');
    expect(why(s, PERSONAL, { R: { ...RULES, solo: { ...RULES.solo, personal: false } } }), 'solo.personal governs timed spawns only: held gates stay enterable').toBe('ok');
    expect(why({ ...s, gates: [{ ...worldGate, solo: false }] }, WORLD)).toBe('not-solo');
    expect(why({ ...s, gates: [{ ...worldGate, status: 'closed' }] }, WORLD)).toBe('closed');
    const target: SoloTarget = { gate: WORLD, name: 'Goblin Den', rank: 'E', boss: false, monsters: [], statuses: {} };
    expect(why(s, WORLD, { route: IN_ROOM, bound: hid('h9') })).toBe('not-played');
    expect(why(s, WORLD, { route: IN_ROOM, bound: H1, room: { targets: [], waiting: [] } })).toBe('not-solo');
    expect(why(s, WORLD, { route: IN_ROOM, bound: H1, room: { targets: [target], waiting: [WORLD.id as GateId] } })).toBe('waiting');
    expect(why(s, WORLD, { route: IN_ROOM, bound: H1, room: { targets: [target], waiting: [] } })).toBe('empty');
    expect(why(alone({ solo: { clock: { at: 'off' }, gates: [{ ...pgate(1), monsters: [{ monsterId: 'seed:none' as MonsterId, count: 1 }] }] } }), PERSONAL)).toBe('empty');
  });
  test('every refusal says why in one plain sentence or two, with no em dash, semicolon or exclamation mark', () => {
    for (const [k, w] of Object.entries(SOLO_REFUSAL_WORDS)) {
      expect(w, k).toMatch(/^[A-Z].*\.$/);
      expect(w, k).not.toMatch(/[—;!]/);
    }
  });
});

/** The engine asked for one play of `s`'s hunter against `gate`, as the Gates view asks it, then the run to write. */
function played(s: Save, gate: SoloGate, seed: number, R: Rules = PERSONAL_ON, at: ReadyCtx = ctx({ R })): SoloRun {
  const ready = ok(soloReady(s, H1, gate, at));
  const f = soloFight(ready.h, ready.target, R)!;
  let run: OddsRun = oddsStep(IDLE, { type: 'ask', fight: f.fight, seed, of: 1 }, f.R);
  while (run.state === 'running') run = oddsStep(run, { type: 'step', commands: 25 }, f.R);
  if (run.state !== 'done') throw new Error('no answer');
  return { end: run.odds.ends[0]!, hunter: f.hunter, shadows: f.shadows, from: soloKey(ready.h, R), route: 'local' };
}

describe('the run is one play of the engine', () => {
  test('the same hunter, gate and seed play the same run, and its write is what the run left', () => {
    const s = alone({ solo: { clock: { at: 'off' }, gates: [pgate(1, AT, 24, 2)] } });
    const a = played(s, PERSONAL, 42), b = played(s, PERSONAL, 42);
    expect(a).toEqual(b);
    const row = a.end.party[ME]!, r = ok(soloRan(s, H1, PERSONAL, a, NO_LOOT, { day, ready: ctx() }));
    expect([hunter(r.save).mana, hunter(r.save).fatigue]).toEqual([row.mana, row.fatigue]);
    expect(hunter(r.save).life.at === 'up' ? hunter(r.save).life : null).toEqual(row.life === 'up' ? { at: 'up', hp: row.hp } : null);
  });

  test('the fight is the hunter, its summoned shadows and each roster line\'s monsters', () => {
    const shadow = { id: 'sh1' as never, name: 'Igris', monster: null, rank: 'E' as const, archetype: 'brute' as const, grade: 'Normal' as const, hp: 30, summoned: true, notes: '' };
    const s = alone({ shadows: [shadow, { ...shadow, id: 'sh2' as never, summoned: false }], solo: { clock: { at: 'off' }, gates: [pgate(1, AT, 24, 3)] } });
    const ready = ok(soloReady(s, H1, PERSONAL, ctx())), f = soloFight(ready.h, ready.target, RULES)!;
    expect(f.fight.rows.map(r => [r.name, r.side])).toEqual([['Mira', 'party'], ['Igris', 'party'], ['Goblin A', 'foe'], ['Goblin B', 'foe'], ['Goblin C', 'foe']]);
    expect(Object.values(f.shadows)).toEqual(['sh1']);
  });
});

describe('a solo run\'s foes are harder than the table\'s by the rule (RULES.solo.autoHarder)', () => {
  const GOBLIN = seedMonsters(RULES).find(m => m.id === goblin)!, FOE = combatantId('solo-m0-0'), GRID = openGrid(RULES.fight.grid.w, RULES.fight.grid.h);
  const SCALED_GOBLIN = scaleMonsterForParty(GOBLIN, { difficulty: DEFAULT_DIFFICULTY }, 'pack', 1, RULES);
  const withHarder = (n: number): Rules => ({ ...RULES, solo: { ...RULES.solo, autoHarder: n } });
  /** Mira against `count` goblins at 1-player party scale as a solo table fight makes it, by the reducer's `add`. */
  const tableFight = (h: Hunter, count: number) => reduce(null, { type: 'add', fightId: fightId('solo'), openings: [],
    rows: [hunterRow(h, ME, RULES), ...monsterRows(SCALED_GOBLIN, Array.from({ length: count }, (_, k) => combatantId(`solo-m0-${k}`)), RULES)] }, { rules: RULES }).fight!;
  const row = (rows: readonly Body[], id: CombatantId): Body => rows.find(b => b.id === id)!;
  /** The hit of `foe`'s attack on `target` before the target's defence, every die at its mean and no crit. */
  const hitOf = (foe: Body, target: Body): number => {
    const a = foe.abilities[0]!, user = { ...foe, place: place(1, 0) }, t = { ...target, place: place(0, 0) };
    const r = resolve(a, user, [user, t], t.id, GRID, { dice: { [t.id]: diceOf(formulaOf(a, RULES)!).map(mean) }, react: { [t.id]: 20 } }, tick(0), RULES);
    if (!r.ok) throw new Error(r.reason);
    return r.outcomes[0]!.raw;
  };

  test('personal gates apply partyScaleFactor(1) matching world gates opened to solo runs', () => {
    const s = alone();
    const pReady = ok(soloReady(s, H1, PERSONAL, ctx()));
    const wReady = ok(soloReady(s, H1, WORLD, ctx()));
    const scale1 = partyScaleFactor(1, GOBLIN.kind, GOBLIN.rank, RULES);
    expect(pReady.target.monsters[0]!.monster.tweak.hp).toBeCloseTo(scale1.hp, 5);
    expect(pReady.target.monsters[0]!.monster.tweak.dealt).toBeCloseTo(scale1.dealt, 5);
    expect(pReady.target.monsters[0]!.monster.tweak.hp).toBeCloseTo(wReady.target.monsters[0]!.monster.tweak.hp ?? 1, 5);
    expect(pReady.target.monsters[0]!.monster.tweak.dealt).toBeCloseTo(wReady.target.monsters[0]!.monster.tweak.dealt ?? 1, 5);
  });

  test('a solo run\'s foe has the square root of the rule times the HP and deals it times the damage of the same 1-player scaled foe', () => {
    const each = Math.sqrt(RULES.solo.autoHarder), s = alone();
    const ready = ok(soloReady(s, H1, PERSONAL, ctx())), solo = soloFight(ready.h, ready.target, RULES)!.fight, table = tableFight(ready.h, 1);
    const hp = rowHp(row(table.rows, FOE));
    // each max HP is rounded to a whole point, so the solo one is within half a point of its exact value
    expect(Math.abs(rowHp(row(solo.rows, FOE)) - hp * each)).toBeLessThanOrEqual(0.5 * (1 + each));
    expect(row(solo.rows, FOE).sheet.hpMax).toBe(rowHp(row(solo.rows, FOE)));
    expect(hitOf(row(solo.rows, FOE), row(solo.rows, ME))).toBeCloseTo(hitOf(row(table.rows, FOE), row(table.rows, ME)) * each, 9);
    expect(row(solo.rows, FOE).xp, 'its XP is the table\'s').toBe(row(table.rows, FOE).xp);
    expect([row(solo.rows, FOE).sheet.speed, row(solo.rows, FOE).sheet.armor], 'its speed and armor are the table\'s').toEqual([row(table.rows, FOE).sheet.speed, row(table.rows, FOE).sheet.armor]);
    expect(row(solo.rows, FOE).stagger, 'its stagger bar is the table\'s').toEqual(row(table.rows, FOE).stagger);
  });

  test('at autoHarder 1 a solo fight is the 1-player scaled table fight', () => {
    const s = alone({ solo: { clock: { at: 'off' }, gates: [pgate(1, AT, 24, 2)] } });
    const ready = ok(soloReady(s, H1, PERSONAL, ctx())), table = tableFight(ready.h, 2);
    expect(soloFight(ready.h, ready.target, withHarder(1))!.fight).toEqual(table);
    expect(soloFight(ready.h, ready.target, RULES)!.fight).not.toEqual(table);
  });

  test('the odds shown for a solo run are of the fight the run plays', () => {
    const s = alone({ solo: { clock: { at: 'off' }, gates: [pgate(1, AT, 24, 2)] } });
    const ready = ok(soloReady(s, H1, PERSONAL, ctx()));
    // the fight a gate's card gives its odds box (gates.js `soloCard`), played as the box plays it
    const card = soloFight(ready.h, ready.target, RULES)!;
    let odds: OddsRun = oddsStep(IDLE, { type: 'ask', fight: card.fight, seed: 42, of: ODDS_RUNS }, card.R);
    while (odds.state === 'running') odds = oddsStep(odds, { type: 'step', commands: 500 }, card.R);
    if (odds.state !== 'done') throw new Error('no answer');
    const each = Math.sqrt(RULES.solo.autoHarder), hp = rowHp(row(tableFight(ready.h, 2).rows, FOE));
    expect(Math.abs(rowHp(row(card.fight.rows, FOE)) - hp * each), 'the odds play the harder foes').toBeLessThanOrEqual(0.5 * (1 + each));
    expect(played(s, PERSONAL, 42).end, 'the run of the same seed is the odds\' first play').toEqual(odds.odds.ends[0]);
  });

  test('all 6 post-Practice-Gate starter templates clear 1 Goblin >=90% and 2 Goblins >=60% on personal gates at autoHarder 1.25', () => {
    const potDef = builtInItemId('health-potion-e');
    const winRate = (h: Hunter, count: number): number => {
      const gate = pgate(1, AT, 24, count);
      const s = { ...alone(), hunters: [{ ...h, id: H1, solo: { clock: { at: 'off' as const }, gates: [gate] } }] };
      const ready = ok(soloReady(s, H1, PERSONAL, ctx()));
      const made = soloFight(ready.h, ready.target, RULES)!;
      let run: OddsRun = oddsStep(IDLE, { type: 'ask', fight: made.fight, seed: 42, of: ODDS_RUNS }, made.R);
      while (run.state === 'running') run = oddsStep(run, { type: 'step', commands: 500 }, made.R);
      if (run.state !== 'done') throw new Error('expected done');
      return readOdds(run.odds).won;
    };
    for (const tpl of STARTER_TEMPLATES) {
      const built = buildStarterHunter(newHunter(RULES), 1, { name: tpl.job, templateId: tpl.id }, RULES);
      const postPg = putItem(built.hunter, refGrant(potDef, 1), iid('i99'), RULES);
      expect(winRate(postPg, 1), `${tpl.job} vs 1 Goblin`).toBeGreaterThanOrEqual(0.9);
      expect(winRate(postPg, 2), `${tpl.job} vs 2 Goblins`).toBeGreaterThanOrEqual(0.6);
    }
  }, 30_000);
});

describe('timed personal gates default off (the owner, Nov 20)', () => {
  const blank = (h: Partial<Hunter> = {}): Save => ({ ...freshSave(ENV, { onboarded: true }), hunters: [mira({ solo: newSolo(), ...h })] });

  test('RULES.solo.personal defaults false: soloTick spawns no timed personal gate and soloWake returns null', () => {
    expect(RULES.solo.personal).toBe(false);
    const s = blank();
    expect(soloTick(s, { now: new Date(NOW), R: RULES, gm: false, seed: 7 })).toEqual({ ok: false, why: 'unchanged' });
    expect(soloTick(s, { now: new Date(NOW + 7 * 24 * HOUR), R: RULES, gm: false, seed: 7 })).toEqual({ ok: false, why: 'unchanged' });
    expect(soloWake(s, NOW, { personal: RULES.solo.personal, gm: false })).toBeNull();
  });

  test('with timed personal gates off by default, a GM-opened world solo gate still readies, syncs, and clears', () => {
    const s = alone();
    const ready = ok(soloReady(s, H1, WORLD, { R: RULES, route: 'local', held: false, nowMs: NOW }));
    expect(ready.target.name).toBe(worldGate.name);
    const built = soloDoc(s, RULES, DOC_MAX);
    const targets = soloTargets(worldDoc(s, 1, new Set(built.doc.gates.map(g => g.id)), 0), built.doc, RULES);
    expect(targets.map(t => t.name)).toEqual([worldGate.name]);
    const cleared = ok(soloRan(s, H1, WORLD, runOf(s, endOf('won', {})), NO_LOOT, { day: { at: AT, today: dayKey(new Date(AT), 0), R: RULES }, ready: { R: RULES, route: 'local', held: false, nowMs: NOW } }));
    expect(cleared.save.gates[0]!.status).toBe('cleared');
  });

  test('a GM turning timed personal gates on with soloRuleSet enables timed spawns and opens the even first gate', () => {
    const s = ok(soloRuleSet(blank(), { personal: true }));
    const R = rulesOf(s.rulesOverrides);
    expect(R.solo.personal).toBe(true);
    const ticked = ok(soloTick(s, { now: new Date(NOW), R, gm: false, seed: 7 }));
    expect(ticked.opened).toHaveLength(1);
    expect(hunter(ticked.save).solo.gates).toHaveLength(1);
    expect(hunter(ticked.save).solo.gates[0]!.rank).toBe('E');
  });
});

describe('the System\'s clock: personal gates opened and closed for the time that passed', () => {
  const tick = (s: Save, now: number, R: Rules = PERSONAL_ON, gm = false) => soloTick(s, { now: new Date(now), R, gm, seed: 7 });
  const blank = (h: Partial<Hunter> = {}): Save => ({ ...freshSave(ENV, { onboarded: true }), hunters: [mira({ solo: newSolo(), ...h })] });

  test('a clock off turns on with a gate at once, the next spawn a spawn\'s hours later, the gate open for its hours', () => {
    const r = ok(tick(blank(), NOW)), h = hunter(r.save);
    expect(h.solo.clock).toEqual({ at: 'on', next: new Date(NOW + 8 * HOUR).toISOString() });
    expect(h.solo.gates).toHaveLength(1);
    expect(h.solo.gates[0]).toMatchObject({ at: AT, closesAt: new Date(NOW + 24 * HOUR).toISOString() });
    expect(r.opened.map(o => o.hid)).toEqual([H1]);
  });

  test('a phone closed for three days opens to the gates still open now, at most the cap, each at its own time', () => {
    const r = ok(tick(blank({ solo: { clock: { at: 'on', next: AT }, gates: [] } }), NOW + 72 * HOUR)), h = hunter(r.save);
    expect(h.solo.gates.map(g => (Date.parse(g.at) - NOW) / HOUR)).toEqual([56, 64, 72]);
    expect(h.solo.clock).toEqual({ at: 'on', next: new Date(NOW + 80 * HOUR).toISOString() });
    expect(r.opened).toHaveLength(3);
  });

  test('the cap: no more than `held` gates open at once, however short the hours', () => {
    const R = { ...PERSONAL_ON, solo: { ...PERSONAL_ON.solo, hours: 4 } };
    const h = hunter(ok(tick(blank({ solo: { clock: { at: 'on', next: AT }, gates: [] } }), NOW + 20 * HOUR, R)).save);
    expect(h.solo.gates.map(g => (Date.parse(g.at) - NOW) / HOUR)).toEqual([0, 4, 8]);
  });

  test('a tick twice at one moment writes once', () => {
    const once = ok(tick(blank(), NOW)).save;
    expect(tick(once, NOW)).toEqual({ ok: false, why: 'unchanged' });
  });

  test('the clock off spawns nothing, and the gates held close at their time', () => {
    const R = { ...RULES, solo: { ...RULES.solo, personal: false } };
    const s = blank({ solo: { clock: { at: 'on', next: AT }, gates: [pgate(1, new Date(NOW - 30 * HOUR).toISOString()), pgate(2)] } });
    const h = hunter(ok(tick(s, NOW + HOUR, R)).save);
    expect(h.solo.clock).toEqual({ at: 'off' });
    expect(h.solo.gates.map(g => g.id)).toEqual([personalGateId(2)]);
  });

  test('a dead hunter\'s clock goes off; revived, it gets a gate at once', () => {
    const dead = hunter(ok(tick(blank({ life: { at: 'dead' }, solo: { clock: { at: 'on', next: AT }, gates: [] } }), NOW)).save);
    expect(dead.solo).toEqual({ clock: { at: 'off' }, gates: [] });
    const revived = ok(tick(blank({ solo: dead.solo }), NOW + 5 * HOUR));
    expect(revived.opened).toHaveLength(1);
  });

  test('on the GM\'s phone the clock runs only for a hunter that has completed a daily; never for the starter hunter', () => {
    expect(tick(blank(), NOW, PERSONAL_ON, true)).toEqual({ ok: false, why: 'unchanged' });
    expect(ok(tick(blank({ daily: { streak: 1, lastCompleteKey: dayKey(new Date(AT), 0), lastCheckedKey: null } }), NOW, PERSONAL_ON, true)).opened).toHaveLength(1);
    expect(soloTracked(mira({ seed: true }), false)).toBe(false);
  });

  test('a gate\'s rank: one below, at or one above by the rule\'s shares; a share past E is E\'s', () => {
    const at = (x: number) => () => x;
    expect([0.2, 0.5, 0.9].map(x => soloRank('C', RULES.solo.ranks, at(x)))).toEqual(['D', 'C', 'B']);
    expect([0.2, 0.84, 0.86].map(x => soloRank('E', RULES.solo.ranks, at(x)))).toEqual(['E', 'E', 'D']);
  });

  test('an S hunter opens S personal gates with Ashen Drake (rolling S loot and S crystal); pooled still falls back when a custom pool lacks a rank', () => {
    const first = hunter(ok(tick(blank({ rank: 'S' }), NOW)).save).solo.gates;
    expect(first).toHaveLength(1);
    expect([first[0]!.rank, first[0]!.monsters]).toEqual(['S', [{ monsterId: seedId<'m'>('ashen-drake'), count: 1 }]]);
    const gates = hunter(ok(tick(blank({ rank: 'S', solo: { clock: { at: 'on', next: new Date(NOW - 16 * HOUR).toISOString() }, gates: [] } }), NOW)).save).solo.gates;
    expect(gates.length).toBe(3);
    for (const g of gates) expect(['A', 'S']).toContain(g.rank);
    expect(gates.some(g => g.rank === 'S')).toBe(true);
    const lo = rollLoot(RULES, 'S', { boss: false, share: RULES.solo.lootShare }, [], () => 0).find(d => d.kind === 'gold')!.gold;
    const hi = rollLoot(RULES, 'S', { boss: false, share: RULES.solo.lootShare }, [], () => 0.9999999).find(d => d.kind === 'gold')!.gold;
    expect([lo, hi, personalCrystal('S', RULES)]).toEqual([25000, 100000, 7500]);
    expect(pooled('S', [{ id: 'x', rank: 'A', type: '', name: '' }])).toBe('A');
    expect(pooled('E', [{ id: 'x', rank: 'D', type: '', name: '' }])).toBe('D');
  });

  test('the one timer wakes for the next spawn and for a gate\'s close', () => {
    const today = dayKey(new Date(AT), 0), base = blank({ daily: { streak: 0, lastCompleteKey: null, lastCheckedKey: today } });
    const s = { ...base, world: { ...base.world, lastDailyKey: today } };
    const at = (solo: Hunter['solo'], personal = true) => nextWake({ ...s, hunters: [{ ...hunter(s), solo }] }, new Date(AT), 0, { personal, gm: false }) - NOW;
    expect(at(newSolo()), 'a clock off that may run: now').toBe(0);
    expect(at(newSolo(), false), 'personal gates off: no term').toBe(60_000);
    expect(at({ clock: { at: 'on', next: new Date(NOW + 30_000).toISOString() }, gates: [] })).toBe(30_000);
    expect(at({ clock: { at: 'off' }, gates: [pgate(1, new Date(NOW - 24 * HOUR + 10_000).toISOString())] }, false), 'a gate held with personal gates off still closes').toBe(10_000);
    expect(soloWake({ hunters: [mira({ seed: true })] }, NOW, { personal: true, gm: false })).toBeNull();
    expect(soloWake({ hunters: [mira({ life: { at: 'dead' } })] }, NOW, { personal: true, gm: false }), 'a dead hunter\'s clock waits').toBeNull();
  });
});

describe('the clock across a change of the clocks', () => {
  const tz = process.env.TZ;
  afterEach(() => { process.env.TZ = tz; });
  for (const [zone, change] of [['Europe/Berlin', '2026-03-29T00:30:00.000Z'], ['Europe/Berlin', '2026-10-25T00:30:00.000Z'], ['America/New_York', '2026-03-08T06:30:00.000Z'], ['America/New_York', '2026-11-01T05:30:00.000Z']] as const) {
    test(`a spawn comes 8 hours of the wall clock later, and a gate is open 24 (${zone}, ${change.slice(0, 10)})`, () => {
      process.env.TZ = zone;
      const now = Date.parse(change) - 2 * HOUR;
      const h = hunter(ok(soloTick({ ...freshSave(ENV, { onboarded: true }), hunters: [mira()] }, { now: new Date(now), R: PERSONAL_ON, gm: false, seed: 1 })).save);
      expect(h.solo.clock.at === 'on' && Date.parse(h.solo.clock.next) - now).toBe(8 * HOUR);
      expect(Date.parse(h.solo.gates[0]!.closesAt) - Date.parse(h.solo.gates[0]!.at)).toBe(24 * HOUR);
    });
  }
});

describe('a hunter\'s personal gates read from a save', () => {
  test('a clock that does not read is off; a gate without an id, times or monsters is dropped; at most 10, the newest', () => {
    expect(parseSolo(null)).toEqual(newSolo());
    expect(parseSolo({ clock: { at: 'on', next: 'never' }, gates: [] }).clock).toEqual({ at: 'off' });
    const good = pgate(1);
    expect(parseSolo({ clock: { at: 'on', next: AT }, gates: [good, { ...good, id: 'g2' }, { ...pgate(3), monsters: [] }, { ...pgate(4), closesAt: 'x' }, good] }))
      .toEqual({ clock: { at: 'on', next: AT }, gates: [good] });
    expect(parseSolo({ gates: Array.from({ length: 12 }, (_, i) => pgate(i + 1)) }).gates.map(g => g.id)).toEqual(Array.from({ length: 10 }, (_, i) => personalGateId(i + 3)));
  });
  test('a hunter saved before personal gates loads with none and its clock off', () => {
    const { solo: _gone, ...old } = mira();
    const s = freshSave(ENV, { onboarded: true });
    expect(parseSolo((old as Record<string, unknown>).solo)).toEqual(newSolo());
    expect(s.hunters.every(h => h.solo.clock.at === 'off')).toBe(true);
  });
});


describe('a world gate open to solo runs, in a room', () => {
  const KEY = 'd-me:h1' as never;
  /** The GM's phone in room ROOM, with no pushed sheet of the run's hunter. */
  const TAKEN = { day, room: { code: ROOM, stamp: { device: 'd-gm', now: NOW, rand: 0.75 } }, rank: null };
  const gmSave = (gates = [worldGate]): Save => ({ ...alone(), gates });
  const docs = (s: Save) => {
    const built = soloDoc(s, RULES, DOC_MAX);
    return { world: JSON.parse(JSON.stringify(worldDoc(s, 1, new Set(built.doc.gates.map(g => g.id)), 0))), solo: JSON.parse(JSON.stringify(built.doc)) };
  };

  test('a player\'s phone plays the gate from the room\'s docs: its monsters by value, its gate the GM\'s', () => {
    const d = docs(gmSave()), targets = soloTargets(DOCS.world(d.world), DOCS.solo(d.solo));
    expect(targets.map(t => [t.gate, t.name, t.monsters.map(m => [m.monster.name, m.count])])).toEqual([[WORLD, 'Goblin Den', [['Goblin', 2]]]]);
    expect(soloTargets(DOCS.world(docs(gmSave([{ ...worldGate, solo: false }])).world), DOCS.solo(d.solo))).toEqual([]);
  });

  test('a player\'s won run writes its cost, its message and a run waiting for the answer, and nothing of the gate', () => {
    const p = { ...alone(), gates: [] }, d = docs(gmSave()), targets = soloTargets(DOCS.world(d.world), DOCS.solo(d.solo));
    const ready: Partial<ReadyCtx> = { route: IN_ROOM, bound: H1, room: { targets, waiting: [] } };
    const run = runOf(p, endOf('won', {}), IN_ROOM);
    const body = soloRunBody(hunter(p), run, targets[0]!, KEY, RULES)!;
    const event = newEvent('soloRun', body, { device: 'd-me', now: NOW, rand: 0.5 })!;
    const r = ok(soloRan(p, H1, WORLD, run, NO_LOOT, { day, ready: ctx(ready), event }));
    expect(body).toEqual({ by: KEY, gate: WORLD.id, name: 'Mira', outcome: 'won', rounds: 4, life: 'up' });
    expect(hunter(r.save).mana).toBe(3);
    expect(r.save.settings.sync.outbox!.map(e => e.id)).toEqual([event.payload.eid]);
    expect(r.save.settings.sync.asked!.map(w => [w.id, w.room, w.kind === 'solo' ? w.gate : null, w.state])).toEqual([[event.payload.eid, ROOM, WORLD.id, 'posted']]);
    expect([hunter(r.save).xp, r.save.gates]).toEqual([0, []]);
    expect(soloReady(r.save, H1, WORLD, ctx({ ...ready, room: { targets, waiting: [WORLD.id as GateId] } })), 'no second run before the answer').toEqual({ ok: false, why: 'waiting' });
    expect(soloRan(p, H1, WORLD, run, NO_LOOT, { day, ready: ctx(ready) }), 'no message, no write').toEqual({ ok: false, why: 'no-room' });
  });

  // SMX-gates-2.1: every new save numbers its gates from one seq, so a player's own S-rank gate and the room's E-rank
  // gate can share an id. A run started in the room and ended with the phone alone was paid as the phone's own S gate.
  test('a run settles where it started: one begun in the room and ended alone is refused, and the phone\'s own gate of the same id is untouched', () => {
    const own = { ...worldGate, rank: 'S' as const, name: 'Jeju Island' }, p = { ...alone(), gates: [own] };
    const d = docs(gmSave()), targets = soloTargets(DOCS.world(d.world), DOCS.solo(d.solo));
    expect(targets.map(t => t.gate), 'the room\'s gate has the id of the phone\'s own').toEqual([WORLD]);
    const run = runOf(p, endOf('won', {}), IN_ROOM);
    const left = soloRan(p, H1, WORLD, run, { gold: 40, items: [] }, { day, ready: ctx() });
    expect(left).toEqual({ ok: false, why: 'moved' });
    const otherRoom = soloRan(p, H1, WORLD, run, NO_LOOT, { day, ready: ctx({ route: { room: room('WXYZ45') }, bound: H1, room: { targets, waiting: [] } }) });
    expect(otherRoom, 'ended in another room').toEqual({ ok: false, why: 'moved' });
    const joined = soloRan(p, H1, WORLD, runOf(p, endOf('won', {})), NO_LOOT, { day, ready: ctx({ route: IN_ROOM, bound: H1, room: { targets, waiting: [] } }) });
    expect(joined, 'begun alone, ended in a room').toEqual({ ok: false, why: 'moved' });
    expect(SOLO_REFUSAL_WORDS.moved).toBe('You joined or left a room during the solo run, so you got no rewards. Try entering again.');
  });

  test('a personal gate is the hunter\'s own wherever the phone is: a run of it begun in a room and ended alone is written', () => {
    const s = alone(), r = ok(soloRan(s, H1, PERSONAL, runOf(s, endOf('won', {}), IN_ROOM), NO_LOOT, { day, ready: ctx() }));
    expect(hunter(r.save).solo.gates).toEqual([]);
  });

  const paidRun = { eid: 'd-me-run1' as never, by: KEY, gate: WORLD.id as GateId, name: 'Mira', outcome: 'won' as const, rounds: 4, life: 'up' as const };
  const answerOf = (s: Save, plan: ReturnType<typeof soloPlan>) => {
    const body = soloAnswerBody(s, paidRun.eid, paidRun, plan);
    return body ? newEvent('soloAnswer', body, { device: 'd-gm', now: NOW, rand: 0.25 }) : null;
  };

  test('the GM\'s phone clears the gate for the first won run, its reward (the Clear for a party of one: four times the XP due and the gold rolled) waiting for the GM\'s approval, and answers the second as taken; its cost stays the player\'s', () => {
    const s = gmSave(), plan = soloPlan(s, paidRun, RULES), answer0 = answerOf(s, plan)!;
    expect(plan).toEqual({ kind: 'paid', due: 250, xp: 1000, crystal: 48, party: 4 });
    const first = ok(soloTaken(s, paidRun, plan, answer0, { gold: 30, items: [] }, TAKEN));
    expect(first.gates[0]).toMatchObject({ status: 'cleared', xpPaid: 250 });
    const answer = first.settings.sync.outbox![0]!.letter;
    expect(answer.kind === 'event' && answer.event.payload).toMatchObject({ to: [KEY], run: paidRun.eid, verdict: 'cleared' });
    expect(answer.kind === 'event' && 'rewards' in answer.event.payload, 'the answer pays nothing').toBe(false);
    expect(pendingOf(first).map(p => [p.id, p.to, p.from, p.what, p.rewards.xp, p.rewards.gold, p.at])).toEqual([[answer0.payload.eid, KEY, 'solo', worldGate.name, 1000, 120, 'waiting']]);
    expect(first.log.some(l => l.title === 'Solo run')).toBe(true);
    const second = { ...paidRun, eid: 'd-other-run2' as never, by: 'd-other:h5' as never }, plan2 = soloPlan(first, second, RULES);
    expect(plan2).toEqual({ kind: 'refused', why: 'taken' });
    const body2 = soloAnswerBody(first, second.eid, second, plan2)!;
    const after = ok(soloTaken(first, second, plan2, newEvent('soloAnswer', body2, { device: 'd-gm', now: NOW + 1, rand: 0.5 }), NO_LOOT, TAKEN));
    const refused = after.settings.sync.outbox!.at(-1)!.letter;
    expect(refused.kind === 'event' && refused.event.payload).toMatchObject({ verdict: 'refused', why: 'taken', to: ['d-other:h5'] });
    expect(after.gates[0]!.xpPaid, 'paid once').toBe(250);
  });

  // The GM made Stunned do nothing; the goblins of the gate start the fight stunned for good. On the GM's table they
  // act, so a player's run of that gate must play them acting too, not by the player's own built-in Stunned.
  test('a status the GM edited plays in a player\'s run as the GM edited it, not as the player\'s built-in', () => {
    const dazed = { label: 'Stunned', desc: 'Only dazed.', ops: [] };
    const sleeper = { ...seedMonsters(RULES).find(m => m.id === goblin)!, id: 'm-sleeper' as MonsterId, statuses: [{ key: 'stunned', rounds: null }] };
    const gate = { ...worldGate, monsters: [{ monsterId: sleeper.id, count: 2 }] };
    const runOn = (library: Record<string, StatusDef>) => {
      const built = soloDoc({ ...gmSave([gate]), monsters: [sleeper] }, rulesOf({}, library), DOC_MAX).doc;
      const world = worldDoc(gmSave([gate]), 1, new Set(built.gates.map(g => g.id)), 0);
      const targets = soloTargets(DOCS.world(JSON.parse(JSON.stringify(world))), DOCS.solo(JSON.parse(JSON.stringify(built))));
      const p = { ...alone(), gates: [] };
      const ready = ok(soloReady(p, H1, WORLD, ctx({ route: IN_ROOM, bound: H1, room: { targets, waiting: [] } })));
      const f = soloFight(ready.h, ready.target, RULES)!;
      let run: OddsRun = oddsStep(IDLE, { type: 'ask', fight: f.fight, seed: 7, of: 1 }, f.R);
      while (run.state === 'running') run = oddsStep(run, { type: 'step', commands: 25 }, f.R);
      if (run.state !== 'done') throw new Error('no answer');
      return { hp: run.odds.ends[0]!.party[ME]!.hp, start: ready.h.life.at === 'up' ? ready.h.life.hp : 0 };
    };
    const asBuilt = runOn({}), asEdited = runOn({ stunned: dazed });
    expect(asBuilt.hp, 'built-in Stunned holds the goblins, so they never strike').toBe(asBuilt.start);
    expect(asEdited.hp, 'the GM\'s Stunned holds nothing, so the goblins strike').toBeLessThan(asEdited.start);
  });

  // The goblins of the gate start the fight stunned for good, and the Sprite Mira calls starts stunned too. The goblins'
  // Stunned is built into their rows; the Sprite's is read from the rules as the fight calls it, so only odds played by
  // the rules soloFight gave the fight (the room's statuses over the phone's) play the GM's Stunned on it.
  test('the odds of a solo run in a room whose GM edited a status are played with the edited status', () => {
    const dazed = { label: 'Stunned', desc: 'Only dazed.', ops: [] };
    const sleeper = { ...seedMonsters(RULES).find(m => m.id === goblin)!, id: 'm-sleeper' as MonsterId, statuses: [{ key: 'stunned', rounds: null }] };
    const gate = { ...worldGate, monsters: [{ monsterId: sleeper.id, count: 2 }] };
    const call = {
      ...abilityOf('support', { id: abilityId('call-sprite'), name: 'Call Sprite' }, RULES),
      aim: 'self', shape: { kind: 'self' }, range: tiles(0), effect: null, summon: { name: 'Sprite', archetype: 'brute', rounds: 9, statuses: [{ key: statusKey('stunned'), rounds: 9 }] },
    } as const;
    const caller: Hunter['skills'][number] = { id: skid('s1'), name: 'Call Sprite', type: 'active', level: 1, label: null, desc: '', ability: call };
    /** What a player's card hands its odds box when the GM's library is `library`, and its odds as the box plays them. */
    const oddsOn = (library: Record<string, StatusDef>) => {
      const built = soloDoc({ ...gmSave([gate]), monsters: [sleeper] }, rulesOf({}, library), DOC_MAX).doc;
      const world = worldDoc(gmSave([gate]), 1, new Set(built.gates.map(g => g.id)), 0);
      const targets = soloTargets(DOCS.world(JSON.parse(JSON.stringify(world))), DOCS.solo(JSON.parse(JSON.stringify(built))));
      const p = { ...alone({ skills: [caller] }), gates: [] }, at = ctx({ route: IN_ROOM, bound: H1, room: { targets, waiting: [] } });
      const ready = ok(soloReady(p, H1, WORLD, at)), card: Weighed = soloFight(ready.h, ready.target, RULES)!;
      // 10 plays per case proves every assertion below (all wins vs losses, Sprite divergence, seed-0 match) without
      // running 300 full fights against the 5 s default timeout on slower CI runners.
      const PLAYS = 10;
      const playedBy = (R: Rules) => {
        let odds: OddsRun = oddsStep(IDLE, { type: 'ask', fight: card.fight, seed: 42, of: PLAYS }, R);
        while (odds.state === 'running') odds = oddsStep(odds, { type: 'step', commands: 500 }, R);
        if (odds.state !== 'done') throw new Error('no answer');
        return odds.odds;
      };
      return { odds: playedBy(card.R), byPhone: () => playedBy(RULES), start: ready.h.life.at === 'up' ? ready.h.life.hp : 0, run: () => played(p, WORLD, 42, RULES, at) };
    };
    const asBuilt = oddsOn({}), asEdited = oddsOn({ stunned: dazed });
    expect(readOdds(asBuilt.odds).won, 'built-in Stunned holds both goblins for good, so every play is won').toBe(1);
    expect(asBuilt.odds.ends.every(e => e.party[ME]!.hp === asBuilt.start), 'and no held goblin ever strikes').toBe(true);
    expect(readOdds(asEdited.odds).won, 'the GM\'s Stunned holds nothing, so the odds fall').toBeLessThan(1);
    expect(asEdited.odds.ends.some(e => e.party[ME]!.hp < asEdited.start), 'the goblins strike in the odds\' plays').toBe(true);
    expect(asEdited.byPhone().ends, 'the phone\'s built-in Stunned would hold the Sprite the GM\'s lets act: these odds are not the run\'s').not.toEqual(asEdited.odds.ends);
    expect(asEdited.run().end, 'a run with the odds\' seed is the odds\' first play under the edit').toEqual(asEdited.odds.ends[0]);
  });

  test('a solo gate\'s odds box takes soloFight\'s answer and no rules beside it', () => {
    const asked: unknown[][] = [], odds: Pick<OddsApi, 'paintSolo'> = { paintSolo: (...a) => { asked.push(a); } };
    const ready = ok(soloReady(alone(), H1, PERSONAL, ctx())), made = soloFight(ready.h, ready.target, RULES)!, el = {} as HTMLElement;
    odds.paintSolo(el, 'k', made);
    // @ts-expect-error the box plays the rules soloFight gave the fight, so it takes no other rules
    odds.paintSolo(el, 'k', made, RULES);
    // @ts-expect-error nor a fight without the rules it plays by
    odds.paintSolo(el, 'k', made.fight);
    expect(asked).toHaveLength(3);
  });

  test('a lost run enters a detected gate and needs no answer; a plan that no longer holds writes nothing', () => {
    const s = gmSave(), lost = { ...paidRun, outcome: 'lost' as const, life: 'dead' as const };
    const r = ok(soloTaken(s, lost, soloPlan(s, lost, RULES), null, NO_LOOT, TAKEN));
    expect([r.gates[0]!.status, r.settings.sync.outbox ?? []]).toEqual(['raiding', []]);
    expect(r.log[0]!.text).toBe('Mira failed to clear "Goblin Den" (E-rank) alone in 4 rounds and died.');
    const stale = { kind: 'paid', due: 250, xp: 999, crystal: 0, party: 4 } as const;
    expect(soloTaken(s, paidRun, stale, answerOf(s, stale), NO_LOOT, TAKEN)).toEqual({ ok: false, why: 'changed' });
    expect(soloPlan({ ...s, gates: [{ ...worldGate, status: 'closed' }] }, paidRun, RULES)).toEqual({ kind: 'refused', why: 'closed' });
    expect(soloPlan({ ...s, gates: [] }, paidRun, RULES)).toEqual({ kind: 'refused', why: 'gone' });
  });

  test('local soloReady and remote soloDoc/soloTargets scale monsters by gate, boss difficulty, and solo headcount without colliding across gates', () => {
    const kasakaId = seedId<'m'>('kasaka') as MonsterId;
    const seeds = seedMonsters(RULES);
    const gobArch = seeds.find(m => m.id === goblin)!.archetype;
    const kasArch = seeds.find(m => m.id === kasakaId)!.archetype;
    const gEasy = withDifficulty({ ...worldGate, id: 'g-easy' as GateId, rank: 'D' as const, monsters: [{ monsterId: goblin, count: 2 }], bossId: kasakaId }, [{ type: 'setGate', level: 1 }]);
    const gHard = withDifficulty({ ...worldGate, id: 'g-hard' as GateId, rank: 'D' as const, monsters: [{ monsterId: goblin, count: 2 }], bossId: kasakaId }, [{ type: 'setGate', level: 8 }, { type: 'setBoss', level: 10 }]);
    const s = { ...alone(), gates: [gEasy, gHard] };

    // Local soloReady applies pack scale and boss scale for headcount = 1 (solo hunter)
    const readyHard = ok(soloReady(s, H1, { kind: 'world', id: gHard.id }, ctx()));
    const packScale8 = gateFoeScale('normal', 'E', 8, 1, RULES, gobArch);
    const bossScale10 = gateFoeScale('boss', 'D', 10, 1, RULES, kasArch);
    expect(readyHard.target.monsters[0]!.monster.tweak.hp).toBeCloseTo(packScale8.hp, 5);
    expect(readyHard.target.monsters[0]!.monster.tweak.dealt).toBeCloseTo(packScale8.dealt, 5);
    // Kasaka seed has base tweak.hp = 0.9
    expect(readyHard.target.monsters[1]!.monster.tweak.hp).toBeCloseTo(0.9 * bossScale10.hp, 5);
    expect(readyHard.target.monsters[1]!.monster.tweak.dealt).toBeCloseTo(bossScale10.dealt, 5);

    // Remote soloDoc omits unchanged shipped Kasaka from doc.monsters (by-id ref), with per-line hp/dealt on each gate (headcount = 1)
    const built = soloDoc(s, RULES, DOC_MAX).doc;
    expect(built.monsters[kasakaId]).toBeUndefined();
    const wire = JSON.parse(JSON.stringify(built));
    const parsedSolo = DOCS.solo(wire)!;
    const world = worldDoc(s, 1, new Set(built.gates.map(g => g.id)), 0);
    const targets = soloTargets(DOCS.world(JSON.parse(JSON.stringify(world))), parsedSolo);
    const tEasy = targets.find(t => t.gate.id === gEasy.id)!;
    const tHard = targets.find(t => t.gate.id === gHard.id)!;
    const bossScale1 = gateFoeScale('boss', 'D', 1, 1, RULES, kasArch);
    expect(tEasy.monsters[1]!.monster.tweak.hp).toBeCloseTo(0.9 * bossScale1.hp, 2);
    expect(tHard.monsters[1]!.monster.tweak.hp).toBeCloseTo(0.9 * bossScale10.hp, 2);
    expect(tHard.monsters[1]!.monster.tweak.dealt).toBeCloseTo(bossScale10.dealt, 2);
  });

  // The GM's phone's answer to a run, by the gate as the run finds it and the run's outcome, every cell. A won run of a
  // gate it can clear is that gate's Clear for one hunter (250 XP due, a party of 4: 1000 XP); one it cannot clear is
  // answered with why; a lost or stalled run needs no answer.
  test('every gate the GM\'s phone holds against every outcome of a run', () => {
    const PAID = { kind: 'paid', due: 250, xp: 1000, crystal: 48, party: 4 } as const, REPORT = { kind: 'report' } as const;
    const gates = {
      gone: [], cleared: [{ ...worldGate, status: 'cleared' as const, clearedDay: 1 }], closed: [{ ...worldGate, status: 'closed' as const }],
      notSolo: [{ ...worldGate, solo: false }], open: [worldGate],
    };
    const expected = {
      gone: { won: { kind: 'refused', why: 'gone' }, lost: REPORT, stalled: REPORT },
      cleared: { won: { kind: 'refused', why: 'taken' }, lost: REPORT, stalled: REPORT },
      closed: { won: { kind: 'refused', why: 'closed' }, lost: REPORT, stalled: REPORT },
      // SMX-gates-2.2: a run started before the GM unticked "Open to solo runs" still counts (the owner, Nov 22): a won
      // run is paid, and a lost run enters it.
      notSolo: { won: PAID, lost: REPORT, stalled: REPORT },
      // SMX-gates-2.3 waits on its ruling (a solo clear's rewards wait for the GM): today the pay goes at once.
      open: { won: PAID, lost: REPORT, stalled: REPORT },
    } as const;
    for (const [at, list] of Object.entries(gates)) for (const outcome of ['won', 'lost', 'stalled'] as const) {
      const plan = soloPlan({ ...gmSave(), gates: list }, { ...paidRun, outcome }, RULES);
      expect([at, outcome, plan]).toEqual([at, outcome, expected[at as keyof typeof expected][outcome]]);
    }
  });

  test('a lost run of a gate the GM took out of solo runs while it played still enters it: the run counts (SMX-gates-2.2, the owner, Nov 22)', () => {
    const s = gmSave([{ ...worldGate, solo: false }]), lost = { ...paidRun, outcome: 'lost' as const, life: 'dead' as const };
    expect(ok(soloTaken(s, lost, soloPlan(s, lost, RULES), null, NO_LOOT, TAKEN)).gates[0]!.status).toBe('raiding');
  });

  test('a won solo run of a gate with an active preset pays the preset (no roll), marks preset paid, and stashes unpicked items', () => {
    const pot = refGrant(builtInItemId('health-potion-e'));
    const blade = refGrant(builtInItemId('iron-dagger'));
    const s0 = gmSave([worldGate]);
    const s1 = ok(gatePreset(s0, worldGate.id, {
      type: 'recommend', xp: 333, gold: 88,
      items: [
        { id: presetLineId(1), item: blade, checked: true, to: { kind: 'remote', remote: paidRun.by } },
        { id: presetLineId(2), item: pot, checked: true, to: null },
      ],
    }));
    const plan = soloPlan(s1, paidRun, RULES);
    const body = soloAnswerBody(s1, paidRun.eid, paidRun, plan)!;
    const answer = newEvent('soloAnswer', body, { device: 'd-gm', now: NOW + 1, rand: 0.2 })!;
    const out = ok(soloTaken(s1, paidRun, plan, answer, { gold: 9999, items: [] }, TAKEN));
    expect(out.gates[0]!.preset.at).toBe('paid');
    expect(namesIn(out.stash)).toEqual(['Health Potion (E)']);
    const rec = pendingOf(out).find(r => r.id === answer.payload.eid)!;
    expect([rec.rewards.xp, rec.rewards.gold, rec.rewards.items.map(nameOf)]).toEqual([333, 88, ['Iron Dagger']]);
  });

  test('a won solo run on a preset gate when the party stash is full answers the player refused (stash-full) and keeps the gate open', () => {
    const pot = refGrant(builtInItemId('health-potion-e'));
    const fullItems = Array.from({ length: 40 }, (_, i) => ({ kind: 'adhoc' as const, id: `i${900 + i}` as never, qty: 1, item: itemDefDataOf(parseItem({ name: `Token ${i}`, type: 'misc' })!) }));
    const s0: Save = { ...gmSave([worldGate]), stash: { gold: 0, items: fullItems } };
    const s1 = ok(gatePreset(s0, worldGate.id, {
      type: 'recommend', xp: 200, gold: 100,
      items: [{ id: presetLineId(1), item: pot, checked: true, to: null }],
    }));
    const plan = soloPlan(s1, paidRun, RULES);
    expect(plan).toEqual({ kind: 'refused', why: 'stash-full' });
    const body = soloAnswerBody(s1, paidRun.eid, paidRun, plan)!;
    const answer = newEvent('soloAnswer', body, { device: 'd-gm', now: NOW + 2, rand: 0.2 })!;
    const out = ok(soloTaken(s1, paidRun, plan, answer, NO_LOOT, TAKEN));
    expect(out.gates[0]!.status).toBe('detected');
    expect(out.gates[0]!.preset.at).toBe('recommended');
    const posted = out.settings.sync.outbox!.at(-1)!.letter;
    expect(posted.kind === 'event' && posted.event.payload).toMatchObject({ verdict: 'refused', why: 'stash-full', to: [KEY] });
  });

  test('a solo clear of a world gate with foe NPCs pays foe NPC XP (and never ally NPC XP) both locally and in soloPlan', () => {
    const ally = { ...newNpc({ name: 'Guide', rank: 'E', defaultSide: 'party' }), id: 'npc_s1' as never };
    const foe = { ...newNpc({ name: 'Raider', rank: 'E', ...npcTierPreset('elite'), defaultSide: 'foe' }), id: 'npc_s2' as never };
    const gateWithNpcs = {
      ...worldGate,
      npcs: [
        { npcId: ally.id, count: 1, side: 'party' as const },
        { npcId: foe.id, count: 2, side: 'foe' as const },
      ],
    };
    const base = alone();
    const s = { ...base, gates: [gateWithNpcs], library: { ...base.library, npcs: [ally, foe] } };
    const expectedDue = 250 + npcXp(foe, RULES) * 2;
    const plan = soloPlan(s, paidRun, RULES);
    expect(plan).toEqual({ kind: 'paid', due: expectedDue, xp: expectedDue * RULES.gateParty, crystal: 48, party: RULES.gateParty });
    const ran = ok(soloRan(s, H1, WORLD, runOf(s, endOf('won', {})), NO_LOOT, { day, ready: ctx() }));
    expect(ran.xp).toBe(expectedDue * RULES.gateParty);
    expect(ran.save.gates[0]!.xpPaid).toBe(expectedDue);
  });
});

describe('the first gate after the clock turns on is the even gate (lead-look-2-solo.md, finding 1)', () => {
  // One normal monster of the hunter's own rank is the fight every pregen clears in 95 to 99% of plays (notes-2-solo.md
  // section 16); two of them kill a level 1 pregen in about 40%. So the gate a new or revived hunter meets first is one.
  const tick = (s: Save, now: number, seed: number) => soloTick(s, { now: new Date(now), R: PERSONAL_ON, gm: false, seed });
  const blank = (h: Partial<Hunter> = {}): Save => ({ ...freshSave(ENV, { onboarded: true }), hunters: [mira({ solo: newSolo(), ...h })] });
  const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);
  const shape = (g: PersonalGate) => [g.rank, g.monsters.reduce((n, m) => n + m.count, 0)];

  test('a new hunter\'s first gate holds one monster of its own rank, whatever the dice', () => {
    for (const rank of ['E', 'C', 'S'] as const) for (const seed of SEEDS) {
      const g = ok(tick(blank({ rank }), NOW, seed)).opened.map(o => o.gate);
      expect([rank, seed, ...g.map(shape)]).toEqual([rank, seed, [rank, 1]]);
    }
  });

  test('a revived hunter\'s first gate, and the first after personal gates are turned back on, is the even one too', () => {
    for (const seed of SEEDS) {
      const revived = ok(tick(blank({ solo: { clock: { at: 'off' }, gates: [] } }), NOW + 5 * HOUR, seed)).opened.map(o => shape(o.gate));
      expect([seed, ...revived]).toEqual([seed, ['E', 1]]);
    }
  });

  test('the spawns after it are rolled by the rule: some hold two monsters, some another rank', () => {
    const later = SEEDS.flatMap(seed => ok(tick(blank({ solo: { clock: { at: 'on', next: AT }, gates: [] } }), NOW, seed)).opened.map(o => shape(o.gate)));
    expect(later.length).toBe(SEEDS.length);
    expect(later.some(([, n]) => n === 2)).toBe(true);
    expect(later.some(([r]) => r === 'D')).toBe(true);
  });

  test('E-rank personal gates never pick scripted monsters', () => {
    const scripted = new Set(['seed:goblin-chief', 'seed:usher', 'seed:head-usher']);
    for (const seed of SEEDS) {
      const opened = ok(tick(blank({ rank: 'E' }), NOW, seed)).opened;
      for (const { gate } of opened) {
        for (const m of gate.monsters) expect(scripted.has(m.monsterId), `${seed}:${m.monsterId}`).toBe(false);
      }
    }
  });
});

describe('the words of a solo run name the way back and speak to one hunter', () => {
  test('a dead hunter is told the GM\'s Revive or a Resurrection Crystal brings it back, at the door and after the run', () => {
    expect(SOLO_REFUSAL_WORDS.dead).toBe(`This hunter is dead. ${WAYS_BACK} brings them back.`);
    const m = { hpMax: 40, manaMax: 10, fatigueMax: 100 }, up = { life: { at: 'up' as const, hp: 40 }, mana: 10, fatigue: 0, collapsed: false, used: {} };
    expect(runCostLines(up, { ...up, life: { at: 'dead' } }, m)).toContain(`You died. ${WAYS_BACK} brings you back.`);
  });

  test('the card\'s odds line and the confirm read one hunter\'s chance from the same numbers', () => {
    const end = (outcome: RunEnd['outcome'], life: RowEnd['life']): RunEnd => ({ outcome, rounds: 3, commands: 9, spent: [], party: { [ME]: { hp: 0, mana: 0, fatigue: 0, statuses: [], used: {}, life, lifeLeft: null, kills: [] } } });
    const r = readOdds({ of: 4, fudge: false, rows: [{ id: ME, name: 'Mira', hpMax: 40, manaMax: 10, fatigueMax: 100 }], ends: [end('won', 'up'), end('lost', 'dead'), end('lost', 'dead'), end('lost', 'up')] });
    const line = oddsLine(r, 'alone'), confirm = soloConfirmLines(r);
    expect(line.startsWith(confirm[0]!)).toBe(true);
    expect(confirm[0]).toBe('You clear it in 25% of 4 plays.');
    expect(line).toContain(confirm[2]!);
    expect(confirm[2]).toBe('Reaches 0 HP in 50% of simulated fights.');
    expect(line).not.toContain('party');
  });
});

describe('solo doc built-in monsters travel by id (solo-doc-design.md section 5)', () => {
  const expectedDocMonster = (m: Monster): MonsterTemplate => {
    const { auto: _auto, placeholder: _placeholder, scripted: _scripted, xp: _xp, ...fight } =
      parseMonster({ ...m, notes: [], desc: '', loot: { gold: 0, items: [] } })!;
    return fight;
  };
  const roundTrip = (save: Pick<Save, 'gates' | 'monsters'> & { readonly library?: Pick<Save['library'], 'npcs'> }, R: Rules) => {
    const built = soloDoc(save, R, DOC_MAX);
    const parsedSolo = DOCS.solo(JSON.parse(JSON.stringify(built.doc)))!;
    const world = worldDoc({ gates: save.gates }, 1, new Set(built.doc.gates.map(g => g.id)), 0);
    const parsedWorld = DOCS.world(JSON.parse(JSON.stringify(world)))!;
    return { built, parsedSolo, parsedWorld };
  };

  test('property: for every seed across four rule sets, soloTargets yields the GM seed body after DOCS.solo round trip (and XP overrides send nothing inline)', () => {
    const ruleSets: readonly { readonly name: string; readonly R: Rules; readonly expectEmptyInline: boolean }[] = [
      { name: 'shipped', R: RULES, expectEmptyInline: true },
      { name: 'fight.round changed', R: rulesOf({ fight: { round: 200 } }), expectEmptyInline: false },
      { name: 'edited built-in poisoned status', R: rulesOf({}, { poisoned: { label: 'Poisoned', desc: 'Edited poison.', ops: [] } }), expectEmptyInline: false },
      { name: 'XP table changed', R: rulesOf({ rankTable: { E: { xp: 999 }, D: { xp: 1999 }, C: { xp: 2999 }, B: { xp: 3999 }, A: { xp: 4999 }, S: { xp: 5999 } } }), expectEmptyInline: true },
    ];
    for (const { name, R, expectEmptyInline } of ruleSets) {
      const seeds = seedMonsters(R);
      let inlineCount = 0;
      for (const seed of seeds) {
        const g = { ...worldGate, id: `g-${seed.id}` as GateId, rank: seed.rank, monsters: [{ monsterId: seed.id, count: 1 }], bossId: null, solo: true };
        const { built, parsedSolo, parsedWorld } = roundTrip({ gates: [g], monsters: [] }, R);
        expect(built.left, `${name}: ${seed.id} fits`).toEqual([]);
        expect(parsedSolo, `${name}: ${seed.id} parses`).not.toBeNull();
        const inlineKeys = Object.keys(built.doc.monsters);
        if (expectEmptyInline) {
          expect(inlineKeys, `${name}: ${seed.id} sent by id, not inline`).toEqual([]);
        } else if (inlineKeys.length > 0) {
          inlineCount += inlineKeys.length;
        }
        const expected = expectedDocMonster(seed);
        expect('xp' in expected, `${name}: ${seed.id} docMonster omits xp`).toBe(false);

        // Scaled round-trip through soloTargets on a player phone running bare RULES
        const targets = soloTargets(parsedWorld, parsedSolo, RULES);
        expect(targets, `${name}: ${seed.id} produces one target`).toHaveLength(1);
        const wireGate = parsedSolo.gates[0]!, wireLine = wireGate.lines[0]!;
        const scale = wireLine.hp !== undefined || wireLine.dealt !== undefined
          ? { hp: wireLine.hp ?? 1, dealt: wireLine.dealt ?? 1 }
          : (wireGate.hp !== undefined || wireGate.dealt !== undefined ? { hp: wireGate.hp ?? 1, dealt: wireGate.dealt ?? 1 } : undefined);
        expect(targets[0]!.monsters[0]!.monster, `${name}: ${seed.id} scaled body matches GM seed`).toEqual(scale ? scaleRowMonster(expected, scale) : expected);

        // Unscaled soloTargets lookup equals docMonster of the GM's seed directly
        const unscaledSolo = {
          ...parsedSolo,
          gates: parsedSolo.gates.map(({ hp: _hp, dealt: _dealt, lines, ...rest }) => ({
            ...rest,
            lines: lines.map(({ hp: _lhp, dealt: _ldealt, ...lrest }) => lrest),
          })),
        };
        const unscaledTarget = soloTargets(parsedWorld, unscaledSolo, RULES)[0]!;
        expect(unscaledTarget.monsters[0]!.monster, `${name}: ${seed.id} exact body matches docMonster`).toEqual(expected);
        expect('xp' in unscaledTarget.monsters[0]!.monster).toBe(false);
      }
      if (!expectEmptyInline) {
        expect(inlineCount, `${name}: affected seeds go inline`).toBeGreaterThan(0);
      }
    }
  });

  test('case 1: a custom monster with a shipped seed id is shadowed by the seed on both phones', () => {
    const shippedGoblin = seedMonsters(RULES).find(m => m.id === goblin)!;
    const shadowCustom: Monster = { ...shippedGoblin, name: 'Shadowed Custom Goblin', tweak: { hp: 3.5 } };
    const base = alone();
    const save = { ...base, gates: [worldGate], monsters: [shadowCustom] };
    const { built, parsedSolo, parsedWorld } = roundTrip(save, RULES);
    expect(built.doc.monsters).toEqual({});
    const remote = soloTargets(parsedWorld, parsedSolo, RULES)[0]!;
    const local = ok(soloReady(save, H1, WORLD, ctx()));
    expect(remote.monsters[0]!.monster.name).toBe(shippedGoblin.name);
    expect(remote.monsters[0]!.monster.name).toBe(local.target.monsters[0]!.monster.name);
    expect(remote.monsters[0]!.monster.tweak.hp).toBeCloseTo(local.target.monsters[0]!.monster.tweak.hp ?? 1, 2);
  });

  test('case 2: a custom monster with an unknown seed: id goes inline and resolves on the player phone', () => {
    const customSeedId = 'seed:phantom-hound' as MonsterId;
    const shippedGoblin = seedMonsters(RULES).find(m => m.id === goblin)!;
    const custom: Monster = { ...shippedGoblin, id: customSeedId, name: 'Phantom Hound', tweak: { hp: 1.4 } };
    const g = { ...worldGate, id: 'g-custom-seed' as GateId, monsters: [{ monsterId: customSeedId, count: 2 }] };
    const { built, parsedSolo, parsedWorld } = roundTrip({ gates: [g], monsters: [custom] }, RULES);
    expect(Object.hasOwn(built.doc.monsters, customSeedId)).toBe(true);
    expect('xp' in built.doc.monsters[customSeedId]!).toBe(false);
    const target = soloTargets(parsedWorld, parsedSolo, RULES)[0]!;
    expect(target.monsters).toHaveLength(1);
    expect(target.monsters[0]!.id).toBe(customSeedId);
    expect(target.monsters[0]!.monster.name).toBe('Phantom Hound');
  });

  test('case 3: an old-shape doc with inline seeds uses the inline body over SHIPPED_BODIES', () => {
    const shippedGoblin = seedMonsters(RULES).find(m => m.id === goblin)!;
    const inlineBody: MonsterTemplate = { ...expectedDocMonster(shippedGoblin), name: 'Legacy Inline Goblin', tweak: { hp: 1.75 } };
    const oldDoc = {
      gates: [{ id: worldGate.id, name: worldGate.name, rank: worldGate.rank, boss: false, lines: [{ m: goblin as string, n: 2 }] }],
      monsters: { [goblin]: inlineBody },
      statuses: {},
    };
    const parsedSolo = DOCS.solo(JSON.parse(JSON.stringify(oldDoc)))!;
    const world = DOCS.world(JSON.parse(JSON.stringify(worldDoc({ gates: [worldGate] }, 1, new Set([worldGate.id]), 0))))!;
    const target = soloTargets(world, parsedSolo, RULES)[0]!;
    expect(target.monsters).toHaveLength(1);
    expect(target.monsters[0]!.monster.name).toBe('Legacy Inline Goblin');
    expect(target.monsters[0]!.monster.tweak.hp).toBe(1.75);
  });

  test('case 4: an unknown ref (or prototype key) is skipped; a gate with only unknown refs refuses as empty', () => {
    const mixedId = 'g-mixed' as GateId, orphanId = 'g-orphan' as GateId;
    const gMixed = { ...worldGate, id: mixedId };
    const gOrphan = { ...worldGate, id: orphanId };
    const doc = {
      gates: [
        { id: mixedId, name: 'Mixed', rank: 'E' as const, boss: false, lines: [{ m: 'seed:does-not-exist', n: 2 }, { m: 'toString', n: 1 }, { m: goblin as string, n: 1 }] },
        { id: orphanId, name: 'Orphan', rank: 'E' as const, boss: false, lines: [{ m: 'seed:removed-seed', n: 2 }] },
      ],
      monsters: {},
      statuses: {},
    };
    const parsedSolo = DOCS.solo(JSON.parse(JSON.stringify(doc)))!;
    const world = DOCS.world(JSON.parse(JSON.stringify(worldDoc({ gates: [gMixed, gOrphan] }, 1, new Set([mixedId, orphanId]), 0))))!;
    const targets = soloTargets(world, parsedSolo, RULES);
    const tMixed = targets.find(t => t.gate.id === mixedId)!;
    const tOrphan = targets.find(t => t.gate.id === orphanId)!;
    expect(tMixed.monsters.map(m => m.id)).toEqual([goblin]);
    expect(tOrphan.monsters).toEqual([]);
    const p = { ...alone(), gates: [] };
    expect(soloReady(p, H1, { kind: 'world', id: orphanId }, ctx({ route: IN_ROOM, bound: H1, room: { targets, waiting: [] } }))).toEqual({ ok: false, why: 'empty' });
  });

  test('case 5: an NPC line whose id is a shipped seed id never resolves through SHIPPED_BODIES and stays inline', () => {
    const npcSeedId = goblin as unknown as NpcId;
    const npc = { ...newNpc({ name: 'Goblin Scout Ally', rank: 'E', defaultSide: 'foe', skill: 4 }), id: npcSeedId };
    const g = {
      ...worldGate,
      id: 'g-npc-seed' as GateId,
      monsters: [],
      bossId: null,
      npcs: [{ npcId: npc.id, count: 1, side: 'foe' as const }],
    };
    const base = alone();
    const save = { ...base, gates: [g], library: { ...base.library, npcs: [npc] } };
    const { built, parsedSolo, parsedWorld } = roundTrip(save, RULES);
    expect(Object.hasOwn(built.doc.monsters, goblin)).toBe(true);
    const resolved = soloTargets(parsedWorld, parsedSolo, RULES)[0]!;
    expect(resolved.npcs).toHaveLength(1);
    expect(resolved.npcs![0]!.npc.name).toBe('Goblin Scout Ally');

    // If doc.monsters lacks that key, an NPC line (`as` present) must NOT fall back to SHIPPED_BODIES
    const strippedSolo = { ...parsedSolo, monsters: {} };
    const stripped = soloTargets(parsedWorld, strippedSolo, RULES)[0]!;
    expect(stripped.npcs).toBeUndefined();
    expect(stripped.monsters).toEqual([]);
  });
});

describe('solo run item uses equal bag spends invariant (F14)', () => {
  const HP_POT_DEF = SHOP_ITEMS.find(d => d.name === 'Health Potion (E)')!.defId;
  const MP_POT_DEF = SHOP_ITEMS.find(d => d.name === 'Mana Potion (E)')!.defId;
  const qtyOf = (h: Hunter, id: ItemId): number => h.items.find(i => i.id === id)?.qty ?? 0;

  /**
   * Checks that across a played solo fight and its write-back to `after`, every consumable in `before`'s bag satisfies:
   * fight row uses === play.spent count === bag quantity removed.
   */
  function checkSoloItemInvariant(
    before: Hunter,
    play: Play & { readonly fight: { readonly phase: 'ended' } },
    after: Hunter,
    hunterCid: CombatantId,
  ): string | null {
    const row = play.fight.rows.find(r => r.id === hunterCid);
    if (!row) return `missing solo hunter row ${hunterCid}`;
    for (const item of before.items) {
      const startQty = item.qty ?? 1;
      const endQty = qtyOf(after, item.id);
      const bagSpent = startQty - endQty;
      const rowUsed = row.used?.[itemAbilityId(item.id)] ?? 0;
      const playSpent = play.spent.filter(x => x.by === hunterCid && x.item === item.id).length;
      if (endQty < 0) return `item ${item.id} bag qty went negative (${endQty})`;
      if (rowUsed > Math.min(startQty, RULES.fight.kit.fightUses)) return `item ${item.id} used ${rowUsed} past cap`;
      if (rowUsed !== playSpent || playSpent !== bagSpent) {
        return `item ${item.id} mismatch: rowUsed=${rowUsed}, playSpent=${playSpent}, bagSpent=${bagSpent}`;
      }
    }
    return null;
  }

  test('45 seeded solo runs across qty 1..3 and multiple consumables keep row uses === play.spent === bag spends', () => {
    const failures: string[] = [];
    let totalDrinks = 0;
    const limits = { capRounds: 40, endAtRounds: null };

    for (const qty of [1, 2, 3] as const) {
      for (let seed = 1; seed <= 15 && failures.length < 3; seed++) {
        let h = mira({ life: { at: 'up', hp: 8 }, mana: 2, solo: { clock: { at: 'off' }, gates: [pgate(1, AT, 24, 2)] } });
        h = putItem(h, refGrant(HP_POT_DEF, qty), iid('i5'), RULES);
        h = putItem(h, refGrant(MP_POT_DEF, Math.min(2, qty)), iid('i6'), RULES);
        const s = { ...alone(), hunters: [h] };
        const ready = ok(soloReady(s, H1, PERSONAL, ctx()));
        const made = soloFight(ready.h, ready.target, RULES)!;

        let p: Play = playBegin(made.fight, seed * 17 + qty, made.R).play;
        while (!playOver(p)) {
          p = playStep(p as Play & { readonly fight: Running }, () => sensible, limits, made.R).play;
        }
        const endedPlay = p as Play & { readonly fight: { readonly phase: 'ended' } };
        const oddsRows = made.fight.rows
          .filter(r => r.side === 'party' && r.kind !== 'summon')
          .map(r => ({ id: r.id, name: r.name, hpMax: r.sheet.hpMax, manaMax: r.sheet.manaMax, fatigueMax: r.sheet.fatigueMax }));
        const run: SoloRun = {
          end: playEndOf(endedPlay, oddsRows, made.R),
          hunter: made.hunter,
          shadows: made.shadows,
          from: soloKey(ready.h, RULES),
          route: 'local',
        };
        const after = ranOn(ready.h, run, RULES);
        const err = checkSoloItemInvariant(ready.h, endedPlay, after, made.hunter);
        if (err) failures.push(`qty=${qty} seed=${seed}: ${err}`);
        totalDrinks += endedPlay.spent.filter(x => x.by === made.hunter).length;
      }
    }

    expect(failures).toEqual([]);
    expect(totalDrinks, 'solo runs actually drank consumables').toBeGreaterThan(20);

    // Mutant check (Fable G4 mutant: ranOn skips spendItem): invariant must catch the phantom drink.
    const hMut = putItem(mira({ life: { at: 'up', hp: 8 }, solo: { clock: { at: 'off' }, gates: [pgate(1, AT, 24, 2)] } }), refGrant(HP_POT_DEF, 2), iid('i5'), RULES);
    const sMut = { ...alone(), hunters: [hMut] };
    const readyMut = ok(soloReady(sMut, H1, PERSONAL, ctx()));
    const madeMut = soloFight(readyMut.h, readyMut.target, RULES)!;
    let pMut: Play = playBegin(madeMut.fight, 42, madeMut.R).play;
    while (!playOver(pMut)) pMut = playStep(pMut as Play & { readonly fight: Running }, () => sensible, limits, madeMut.R).play;
    const endedMut = pMut as Play & { readonly fight: { readonly phase: 'ended' } };
    expect(endedMut.spent.length, 'mutant fixture must drink at least once').toBeGreaterThan(0);
    // Simulate a broken ranOn that omits spendItem (bag untouched after fight).
    const brokenAfter: Hunter = { ...readyMut.h };
    expect(checkSoloItemInvariant(readyMut.h, endedMut, brokenAfter, madeMut.hunter)).toContain('mismatch');
  });
});

describe('Gate Keys, advance approval, and timer-only solo.personal (F6, F7, F31)', () => {
  const KEY_E = builtInItemId('gate-key-e');
  const KEY_C = builtInItemId('gate-key-c');
  const CRYSTAL_E = builtInItemId('resurrection-crystal-e');
  const MYTHIC_SCEPTER = builtInItemId('monarchs-scepter');
  const DAGGER_E = builtInItemId('iron-dagger');
  const OFF_DAY = { at: AT, today: dayKey(new Date(AT), 0), R: RULES };

  test('keyUsed spends one Gate Key and opens one keyed PersonalGate even while solo.personal is false', () => {
    expect(RULES.solo.personal).toBe(false);
    const h0 = putItem(mira({ solo: newSolo() }), refGrant(KEY_C, 2), iid('i10'), RULES);
    const s0: Save = { ...alone(), hunters: [h0] };
    const used = ok(keyUsed(s0, H1, iid('i10'), { now: new Date(AT), R: RULES, held: false, seed: 17 }));
    const h1 = hunter(used.save);
    expect(used.gate.rank).toBe('C');
    expect(used.gate.keyRank).toBe('C');
    expect(used.gate.monsters.length).toBeGreaterThan(0);
    expect(h1.solo.gates).toEqual([used.gate]);
    expect(h1.items.find(i => i.id === iid('i10'))?.qty).toBe(1);
    expect(h1.chronicle.inbox.some(f => f.kind === 'used' && f.item === 'Gate Key (C)')).toBe(true);
    expect(used.save.log[0]?.title).toBe('Gate key');
    expect(used.save.log[0]?.text).toContain('Gate Key (C)');
    // The opened gate is immediately enterable under RULES (solo.personal === false)
    const ready = ok(soloReady(used.save, H1, { kind: 'personal', id: used.gate.id }, { R: RULES, route: 'local', held: false, nowMs: NOW }));
    expect(ready.target.rank).toBe('C');
  });

  test('keyUsed refuses at solo.held, during a fight, while dead, or for non-keys, keeping the key untouched', () => {
    const fullGates = Array.from({ length: RULES.solo.held }, (_, i) => pgate(i + 1));
    const hFull = putItem(mira({ solo: { clock: { at: 'off' }, gates: fullGates } }), refGrant(KEY_E, 1), iid('i10'), RULES);
    const sFull: Save = { ...alone(), hunters: [hFull] };
    expect(keyUsed(sFull, H1, iid('i10'), { now: new Date(AT), R: RULES, held: false, seed: 3 })).toEqual({ ok: false, why: 'full' });

    const hOne = putItem(mira({ solo: newSolo() }), refGrant(KEY_E, 1), iid('i10'), RULES);
    const sOne: Save = { ...alone(), hunters: [hOne] };
    expect(keyUsed(sOne, H1, iid('i10'), { now: new Date(AT), R: RULES, held: true, seed: 3 })).toEqual({ ok: false, why: 'fight' });
    const sDead: Save = { ...alone(), hunters: [{ ...hOne, life: { at: 'dead' } }] };
    expect(keyUsed(sDead, H1, iid('i10'), { now: new Date(AT), R: RULES, held: false, seed: 3 })).toEqual({ ok: false, why: 'dead' });
    expect(keyUsed(sOne, H1, iid('i99'), { now: new Date(AT), R: RULES, held: false, seed: 3 })).toEqual({ ok: false, why: 'no-item' });

    // Expired gates are pruned first so a hunter whose old gates already closed can open a new keyed gate
    const expiredGates = Array.from({ length: RULES.solo.held }, (_, i) => pgate(i + 1, new Date(NOW - 30 * HOUR).toISOString(), 24));
    const hExp = putItem(mira({ solo: { clock: { at: 'off' }, gates: expiredGates } }), refGrant(KEY_E, 1), iid('i10'), RULES);
    const reopened = ok(keyUsed({ ...alone(), hunters: [hExp] }, H1, iid('i10'), { now: new Date(AT), R: RULES, held: false, seed: 3 }));
    expect(hunter(reopened.save).solo.gates).toHaveLength(1);
    expect(hunter(reopened.save).solo.gates[0]?.keyRank).toBe('E');

    // Every refusal has plain prose without em dashes, semicolons, or exclamation marks
    for (const [k, w] of Object.entries(keyUseWords(RULES.solo.held))) {
      expect(w, k).toMatch(/^[A-Z].*\.$/);
      expect(w, k).not.toMatch(/[—;!]/);
    }
  });

  test('clearing a keyed personal gate settles immediately in a room (player and GM seats) with zero rewardAsk or pending records, while timed gates still wait', () => {
    const keyedGate: PersonalGate = { ...pgate(1), keyRank: 'E' };
    const timedGate: PersonalGate = pgate(2);
    const sBase = alone({ solo: { clock: { at: 'off' }, gates: [keyedGate, timedGate] } });
    const loot = { gold: 60, items: [refGrant(DAGGER_E)] };

    // Player seat in a room clearing the keyed gate: pays at once, no rewardAsk queued
    const playerKeyed = ok(soloRan(
      sBase,
      H1,
      { kind: 'personal', id: keyedGate.id },
      runOf(sBase, endOf('won', {})),
      loot,
      { day: OFF_DAY, ready: { R: RULES, route: IN_ROOM, held: false, nowMs: NOW }, seat: { seat: 'player', room: ROOM } },
    ));
    expect(playerKeyed.keyed).toBe(true);
    expect(playerKeyed.granted).not.toBeNull();
    expect(lifetimeXp(hunter(playerKeyed.save))).toBe(RULES.rankTable.E.xp);
    expect(hunter(playerKeyed.save).gold).toBe(60);
    expect(hunter(playerKeyed.save).crystal).toBe(personalCrystal('E', RULES));
    expect(namesIn(hunter(playerKeyed.save))).toContain('Iron Dagger');
    expect(playerKeyed.save.settings.sync.outbox ?? []).toHaveLength(0);
    expect(pendingOf(playerKeyed.save)).toHaveLength(0);

    // GM seat in a room clearing the keyed gate: also pays at once, no pending record
    const gmKeyed = ok(soloRan(
      sBase,
      H1,
      { kind: 'personal', id: keyedGate.id },
      runOf(sBase, endOf('won', {})),
      loot,
      { day: OFF_DAY, ready: { R: RULES, route: 'local', held: false, nowMs: NOW }, seat: { seat: 'gm', room: ROOM } },
    ));
    expect(gmKeyed.keyed).toBe(true);
    expect(gmKeyed.granted).not.toBeNull();
    expect(pendingOf(gmKeyed.save)).toHaveLength(0);

    // Player seat in a room clearing the timed (non-keyed) gate: still posts rewardAsk and waits for GM
    const playerTimed = ok(soloRan(
      sBase,
      H1,
      { kind: 'personal', id: timedGate.id },
      runOf(sBase, endOf('won', {})),
      loot,
      { day: OFF_DAY, ready: { R: RULES, route: IN_ROOM, held: false, nowMs: NOW }, seat: { seat: 'player', room: ROOM } },
    ));
    expect(playerTimed.keyed).toBe(false);
    expect(playerTimed.granted).toBeNull();
    expect(lifetimeXp(hunter(playerTimed.save))).toBe(0);
    expect((playerTimed.save.settings.sync.outbox ?? []).some(e => e.letter.kind === 'event' && e.letter.event.type === 'rewardAsk')).toBe(true);
  });

  test('keyCeiling and clampKeyReward strictly enforce the key rank cap on XP, gold, crystal, and items', () => {
    const capE = keyCeiling('E', RULES);
    expect(capE).toEqual({
      rank: 'E',
      xp: RULES.rankTable.E.xp * (RULES.solo.pack[1] ?? 1),
      gold: Math.floor((RULES.loot.E.gold[1] ?? 0) * RULES.solo.lootShare),
      crystal: personalCrystal('E', RULES),
      maxItems: 1,
      maxRarity: 'rare',
    });

    // Oversized / illegal reward on an E-rank key is clamped: mythic weapon and revive dropped, qty clamped to 1, gold/xp/crystal capped
    const rogue = clampKeyReward(
      {
        ...newRewards(),
        xp: 99_999,
        points: 10,
        gold: 99_999,
        crystal: 99_999,
        job: 'Shadow Monarch',
        items: [refGrant(CRYSTAL_E), refGrant(MYTHIC_SCEPTER), refGrant(DAGGER_E, 5), refGrant(KEY_E)],
      },
      capE,
      RULES,
    );
    expect(rogue.xp).toBe(capE.xp);
    expect(rogue.gold).toBe(capE.gold);
    expect(rogue.crystal).toBe(capE.crystal);
    expect(rogue.points).toBe(0);
    expect(rogue.job).toBeNull();
    expect(rogue.items).toEqual([refGrant(DAGGER_E, 1)]);

    // Even if a keyed E-rank gate had bloated monsters or excessive rolled loot passed in, soloRan enforces keyCeiling
    const bloatedKeyed: PersonalGate = { ...pgate(1, AT, 24, 6), keyRank: 'E' };
    const sBloat = alone({ solo: { clock: { at: 'off' }, gates: [bloatedKeyed] } });
    const ran = ok(soloRan(
      sBloat,
      H1,
      { kind: 'personal', id: bloatedKeyed.id },
      runOf(sBloat, endOf('won', {})),
      { gold: 50_000, items: [refGrant(MYTHIC_SCEPTER), refGrant(DAGGER_E, 3)] },
      { day: OFF_DAY, ready: { R: RULES, route: IN_ROOM, held: false, nowMs: NOW }, seat: { seat: 'player', room: ROOM } },
    ));
    expect(ran.xp).toBe(capE.xp);
    expect(lifetimeXp(hunter(ran.save))).toBe(capE.xp);
    expect(hunter(ran.save).gold).toBe(capE.gold);
    expect(hunter(ran.save).crystal).toBe(capE.crystal);
    expect(namesIn(hunter(ran.save))).toEqual(['Iron Dagger']);
  });

  test('Gate Key shop prices stay a net gold sink at every rank E to S, and keys flow through loot, rewards, and party stash', () => {
    const pool = lootPool(RULES);
    for (const rank of RANKS) {
      const keySeed = SHOP_ITEMS.find(d => d.type === 'key' && d.key?.rank === rank)!;
      const buyPrice = valueOf(keySeed, RULES);
      const sell = sellPrice(keySeed, RULES);
      const [lo = 0, hi = lo] = RULES.loot[rank].gold;
      const expectedClearGold = Math.floor(((lo + hi) / 2) * RULES.solo.lootShare);
      const crystal = personalCrystal(rank, RULES);
      expect(buyPrice, `Rank ${rank} key (${buyPrice}g) > expected gold (${expectedClearGold}g) + crystal (${crystal})`).toBeGreaterThan(expectedClearGold + crystal);
      expect(sell, `Rank ${rank} sell price < buy price`).toBeLessThan(buyPrice);
      expect(pool.some(i => i.defId === keySeed.defId), `Rank ${rank} Gate Key is in lootPool for rollLoot`).toBe(true);
    }

    // rollLoot over lootPool drops Gate Keys as one more pick (no second roller)
    let sawKeyDrop = false;
    let seed = 1;
    const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0x100000000; };
    for (let i = 0; i < 400 && !sawKeyDrop; i++) {
      const drops = rollLoot(RULES, 'E', { boss: true, share: 1 }, pool, rand);
      if (drops.some(d => d.kind === 'item' && d.item.type === 'key' && d.item.key)) sawKeyDrop = true;
    }
    expect(sawKeyDrop, 'rollLoot drops Gate Keys from lootPool').toBe(true);

    // Rewards (`grant`) deliver Gate Keys into a hunter's bag
    const s0 = alone({ solo: newSolo() });
    const grantedKey = ok(grant(s0, H1, { ...newRewards(), items: [refGrant(KEY_E, 2)] }, { ...OFF_DAY, vitals: 'sheet' }));
    expect(namesIn(hunter(grantedKey.save))).toContain('Gate Key (E)');

    // Party stash accepts and returns Gate Keys
    const stamp = { at: AT, cap: RULES.logCap };
    const deposited = ok(stashDeposit(s0, [refGrant(KEY_C, 1)], stamp, 'Gate clear', RULES));
    expect(deposited.stash.items).toHaveLength(1);
    const lineId = deposited.stash.items[0]!.id;
    const taken = ok<Save>(stashTake(deposited, H1, { kind: 'take', item: lineId, qty: 1, name: 'Gate Key (C)' }, { on: true, held: false }, stamp, RULES));
    expect(namesIn(hunter(taken))).toContain('Gate Key (C)');
  });

  test('parseSolo round-trips keyRank, drops invalid keyRank, and loads legacy personal gates without keyRank unchanged', () => {
    const legacy = parseSolo({ clock: { at: 'off' }, gates: [pgate(1)] });
    expect(legacy.gates[0]).not.toHaveProperty('keyRank');
    const keyed = parseSolo({ clock: { at: 'off' }, gates: [{ ...pgate(1), keyRank: 'B' }] });
    expect(keyed.gates[0]?.keyRank).toBe('B');
    const invalid = parseSolo({ clock: { at: 'off' }, gates: [{ ...pgate(1), keyRank: 'NOPE' }] });
    expect(invalid.gates[0]).not.toHaveProperty('keyRank');
  });

  test('soloTick with solo.personal off keeps an unexpired keyed gate and closes an expired one', () => {
    expect(RULES.solo.personal).toBe(false);
    const openKeyed: PersonalGate = { ...pgate(1, AT, 24), keyRank: 'E' };
    const expiredKeyed: PersonalGate = { ...pgate(2, new Date(NOW - 30 * HOUR).toISOString(), 24), keyRank: 'C' };
    const sBoth = alone({ solo: { clock: { at: 'off' }, gates: [openKeyed, expiredKeyed] } });

    const ticked = ok(soloTick(sBoth, { now: new Date(AT), R: RULES, gm: false, seed: 5 }));
    expect(ticked.opened).toEqual([]);
    const hAfter = hunter(ticked.save);
    expect(hAfter.solo.clock).toEqual({ at: 'off' });
    expect(hAfter.solo.gates).toEqual([openKeyed]);
    expect(hAfter.chronicle.inbox.some(f => f.kind === 'closed' && f.name === expiredKeyed.name && f.rank === expiredKeyed.rank)).toBe(true);

    // Ticking again while only the unexpired keyed gate remains changes nothing and keeps the gate intact
    expect(soloTick(ticked.save, { now: new Date(NOW + HOUR), R: RULES, gm: false, seed: 5 })).toEqual({ ok: false, why: 'unchanged' });
  });

  test('soloRan clamps crystal to keyRank when a keyed gate carries a higher rank than keyRank', () => {
    const higherRankGate: PersonalGate = { ...pgate(1), rank: 'C', keyRank: 'E' };
    const rawCrystal = personalCrystal('C', RULES);
    const capE = keyCeiling('E', RULES);
    expect(rawCrystal).toBeGreaterThan(capE.crystal);

    const s0 = alone({ solo: { clock: { at: 'off' }, gates: [higherRankGate] } });
    const ran = ok(soloRan(
      s0,
      H1,
      { kind: 'personal', id: higherRankGate.id },
      runOf(s0, endOf('won', {})),
      NO_LOOT,
      { day: OFF_DAY, ready: { R: RULES, route: IN_ROOM, held: false, nowMs: NOW }, seat: { seat: 'player', room: ROOM } },
    ));
    expect(ran.keyed).toBe(true);
    expect(hunter(ran.save).crystal).toBe(capE.crystal);
    expect(hunter(ran.save).crystal).toBeLessThan(rawCrystal);
  });

  test('keyCeiling XP includes trait XP factors on normal seeds so GM trait XP raises do not clip keyed clears', () => {
    // Pick a rank that has a normal non-scripted seed carrying a trait
    const traited = seedMonsters(RULES).find(m => m.kind === 'normal' && !m.scripted && (m.tweak.traits?.length ?? 0) > 0)!;
    expect(traited, 'shipped normal non-scripted seed with a trait exists').toBeDefined();
    const trait = traited.tweak.traits![0]!;
    const raised = rulesOf({ fight: { traits: { [trait]: { xp: 1.5 } } } });
    const baseCap = keyCeiling(traited.rank, RULES);
    const raisedCap = keyCeiling(traited.rank, raised);
    const maxPack = raised.solo.pack[1] ?? 1;
    expect(raisedCap.xp).toBeGreaterThan(baseCap.xp);
    expect(raisedCap.xp % maxPack).toBe(0);
    expect(raisedCap.xp).toBeGreaterThanOrEqual(monsterXp(traited, raised) * maxPack);
  });

  test('gateKeyCapText, gateKeyText, gateKeyConfirmText, personalNews, and SOLO_WORDS.keyPays share one sentence, omit vague caps, and handle 1 hour singular', () => {
    const capE = keyCeiling('E', RULES);
    expect(gateKeyText('E')).toBe('Opens one E-rank personal gate. Rewards settle right away.');
    expect(gateKeyText('E')).not.toContain('cap');
    expect(SOLO_WORDS.keyPays).toBe('Pays right away');
    expect(gateKeyConfirmText('Gate Key (E)', 'E', 1, capE)).toContain('It stays open for 1 hour.');
    expect(gateKeyConfirmText('Gate Key (E)', 'E', 24, capE)).toContain('It stays open for 24 hours.');
    expect(gateKeyConfirmText('Gate Key (E)', 'E', 24, capE)).toContain(`${capE.xp} XP`);
    expect(gateKeyConfirmText('Gate Key (E)', 'E', 24, capE)).toContain(`${capE.gold} gold`);
    expect(gateKeyConfirmText('Gate Key (E)', 'E', 24, capE)).toContain(`${capE.crystal} mana crystal`);
    const keyedGate: PersonalGate = { ...pgate(1, AT, 24), keyRank: 'E' };
    expect(personalNews(keyedGate, NOW, RULES)[1]).toBe(`Opened with a Gate Key. ${gateKeyCapText('E', capE)}`);
  });
});
