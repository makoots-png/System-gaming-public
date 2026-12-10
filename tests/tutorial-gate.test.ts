import { describe, expect, test } from 'bun:test';
import {
  PRACTICE_CHECK_DC,
  PRACTICE_GATE_REWARD,
  PRACTICE_GOBLIN_HP,
  PRACTICE_GOBLIN_ID,
  PRACTICE_GRID,
  PRACTICE_HUNTER_ID,
  TUTORIAL_WORDS,
  bestStatOf,
  canRunPracticeGate,
  completeTutorialGate,
  createPracticeFight,
  defersPersonalGatePopup,
  practiceRoleOf,
  skipTutorialGate,
  startPracticeGate,
  stepPracticeGate,
} from '../src/core/tutorial-gate.ts';
import type { PracticeRole } from '../src/core/tutorial-gate.ts';
import type { StatKey } from '../src/core/stats.ts';
import { STARTER_TEMPLATES, applyScratchHunter, applyStarterTemplate } from '../src/core/hunter/templates.ts';
import { bagOf } from '../src/core/hunter/inventory.ts';
import { available } from '../src/core/hunter/progress.ts';
import { hunterSheet } from '../src/core/hunter/sheet.ts';
import { RULES, rulesOf } from '../src/core/rules.ts';
import { exportedSave, freshSave, newHunter, parseSaveValue } from '../src/core/save.ts';
import type { ParseEnv, Save } from '../src/core/save.ts';
import { isRefused } from '../src/core/save-step.ts';
import { parseSheet } from '../src/core/protocol.ts';
import type { SheetKey } from '../src/core/protocol.ts';
import { rowHp } from '../src/core/combat/row-hp.ts';
import { fightHold } from '../src/core/combat/fight-save.ts';
import { reduce } from '../src/core/combat/fight.ts';
import { hunterRow, monsterRows } from '../src/core/combat/rows.ts';
import { combatantId } from '../src/core/combat/ability-types.ts';
import { NO_TABLE } from '../src/core/sync/fight-heard.ts';
import { seedMonsters } from '../src/core/registry/monsters.ts';
import { fightId, parseRoomCode, parseSheetKey } from '../src/core/ids.ts';
import { valueOf } from '../src/core/registry/items.ts';
import { SHOP_ITEMS } from '../src/core/registry/items.ts';
import { dev } from './fixtures/ids.ts';

const NOW = new Date('2026-12-07T12:00:00.000Z');
const STAMP = { at: NOW.toISOString(), cap: RULES.logCap };
const env = (): ParseEnv => {
  let n = 0;
  return {
    now: NOW,
    newDeviceId: () => dev(`d-tut${++n}`),
    newDeviceToken: () => `token-${String(++n).padStart(26, '0')}`,
  };
};
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v));

function saveWithTemplate(templateId: (typeof STARTER_TEMPLATES)[number]['id']): Save {
  const base = freshSave(env(), { onboarded: true });
  return applyStarterTemplate(base, { name: `Test ${templateId}`, templateId }, RULES);
}

function saveWithScratch(): Save {
  const base = freshSave(env(), { onboarded: true });
  return applyScratchHunter(base, { name: 'Scratch Test' }, RULES);
}

describe('Practice Gate guards and personal-gate ambush deferral', () => {
  test('defersPersonalGatePopup is true only when canAnswer is true, tutorial is new, and RULES.tutorial.on is true', () => {
    const on = RULES;
    const off = rulesOf({ tutorial: { on: false } });

    expect(defersPersonalGatePopup({ tutorial: 'new' }, on, true)).toBe(true);
    expect(defersPersonalGatePopup({ tutorial: 'skipped' }, on, true)).toBe(false);
    expect(defersPersonalGatePopup({ tutorial: 'done' }, on, true)).toBe(false);

    // Phones that cannot answer Practice Gate (GM or read-only) never defer personal-gate popups.
    expect(defersPersonalGatePopup({ tutorial: 'new' }, on, false)).toBe(false);
    expect(defersPersonalGatePopup({ tutorial: 'skipped' }, on, false)).toBe(false);
    expect(defersPersonalGatePopup({ tutorial: 'done' }, on, false)).toBe(false);

    expect(defersPersonalGatePopup({ tutorial: 'new' }, off, true)).toBe(false);
    expect(defersPersonalGatePopup({ tutorial: 'skipped' }, off, true)).toBe(false);
    expect(defersPersonalGatePopup({ tutorial: 'done' }, off, true)).toBe(false);

    // Two-hunter save: a legacy hunter (repaired to 'skipped') gets popups while a brand-new sibling defers on a player phone, and neither defers on a GM phone.
    const twoSave = parseSaveValue(copy({
      ...freshSave(env(), { onboarded: true }),
      hunters: [
        (() => { const h = copy(newHunter(RULES)) as Record<string, unknown>; delete h.tutorial; return h; })(),
        { ...copy(newHunter(RULES)), id: 'h2', name: 'Fresh Sibling', tutorial: 'new' },
      ],
    }), env());
    expect(twoSave.kind).toBe('save');
    if (twoSave.kind !== 'save') throw new Error('expected save');
    expect(twoSave.save.hunters.map(h => defersPersonalGatePopup(h, on, true))).toEqual([false, true]);
    expect(twoSave.save.hunters.map(h => defersPersonalGatePopup(h, on, false))).toEqual([false, false]);
  });

  test('canRunPracticeGate allows alive, non-collapsed, unheld new/skipped hunters when RULES.tutorial.on is on, never done, off, dead, collapsed, or held', () => {
    const on = RULES;
    const off = rulesOf({ tutorial: { on: false } });
    const up = { life: { at: 'up' as const, hp: 30 }, collapsed: false };

    expect(canRunPracticeGate({ ...up, tutorial: 'new' }, on, false)).toBe(true);
    expect(canRunPracticeGate({ ...up, tutorial: 'skipped' }, on, false)).toBe(true);
    expect(canRunPracticeGate({ ...up, tutorial: 'done' }, on, false)).toBe(false);
    expect(canRunPracticeGate({ ...up, tutorial: 'new' }, off, false)).toBe(false);
    expect(canRunPracticeGate({ ...up, tutorial: 'skipped' }, off, false)).toBe(false);

    // Dead, collapsed, or held in a fight are always refused (both new and skipped)
    for (const tutorial of ['new', 'skipped'] as const) {
      expect(canRunPracticeGate({ life: { at: 'dead' }, collapsed: false, tutorial }, on, false), `${tutorial} dead`).toBe(false);
      expect(canRunPracticeGate({ life: { at: 'up', hp: 10 }, collapsed: true, tutorial }, on, false), `${tutorial} collapsed`).toBe(false);
      expect(canRunPracticeGate({ ...up, tutorial }, on, true), `${tutorial} held`).toBe(false);
    }
  });

  test('bestStatOf and practiceRoleOf match every starter template and unclassed scratch hunter', () => {
    const expectedStat: Record<(typeof STARTER_TEMPLATES)[number]['id'], StatKey> = {
      fighter: 'str',
      assassin: 'agi',
      mage: 'pow',
      tanker: 'vit',
      healer: 'pre',
      ranger: 'agi',
    };
    const expectedRole: Record<(typeof STARTER_TEMPLATES)[number]['id'], PracticeRole> = {
      fighter: 'dps',
      assassin: 'dps',
      mage: 'dps',
      tanker: 'tanker',
      healer: 'healer',
      ranger: 'dps',
    };
    for (const tpl of STARTER_TEMPLATES) {
      const h = saveWithTemplate(tpl.id).hunters[0]!;
      expect(bestStatOf(h), tpl.id).toBe(expectedStat[tpl.id]);
      expect(practiceRoleOf(h), tpl.id).toBe(expectedRole[tpl.id]);
    }
    const scratch = saveWithScratch().hunters[0]!;
    expect(bestStatOf(scratch)).toBe('str');
    expect(practiceRoleOf(scratch)).toBe('dps');
  });
});

describe('ephemeral 3-beat Practice Gate engine', () => {
  test('every starter template and unclassed scratch hunter completes all 3 beats safely without touching save.fight', () => {
    const cases: Array<{ label: string; save: Save }> = [
      ...STARTER_TEMPLATES.map(t => ({ label: t.id, save: saveWithTemplate(t.id) })),
      { label: 'scratch', save: saveWithScratch() },
    ];

    for (const { label, save } of cases) {
      const h = save.hunters[0]!;
      const beforeHunter = JSON.stringify(h);
      const fight = createPracticeFight(h, RULES);

      expect(fight.grid.w, label).toBe(PRACTICE_GRID.w);
      expect(fight.grid.h, label).toBe(PRACTICE_GRID.h);
      expect(fight.currentId, label).toBe(PRACTICE_HUNTER_ID);
      const gRow = fight.rows.find(r => r.id === PRACTICE_GOBLIN_ID)!;
      expect(rowHp(gRow), `${label} goblin starting HP`).toBe(PRACTICE_GOBLIN_HP);
      expect(gRow.sheet.hpMax, `${label} goblin max HP`).toBe(PRACTICE_GOBLIN_HP);
      expect(save.fight, `${label} save.fight untouched`).toBeNull();

      // Beat 1: stat check on Status sheet (low roll still opens the gate so no player gets stuck)
      let st = startPracticeGate(h, RULES);
      expect(st.beat, label).toBe('check');
      st = stepPracticeGate(st, { type: 'checked', total: PRACTICE_CHECK_DC - 2 }, RULES);
      expect(st.beat, label).toBe('strike');

      // Beat 2: Tanker casts Shield Wall then strikes; others strike directly
      if (label === 'tanker') {
        st = stepPracticeGate(st, { type: 'act' }, RULES);
        expect(st.beat, 'tanker stays in strike after Shield Wall').toBe('strike');
        if (st.beat === 'strike') expect(st.shielded).toBe(true);
      }
      st = stepPracticeGate(st, { type: 'act' }, RULES);
      expect(st.beat === 'heal' || st.beat === 'claim', `${label} advances past Beat 2`).toBe(true);

      if (st.beat === 'heal') {
        // Hunter must never drop below 50% max HP on counterhit
        const hRow = st.fight.rows.find(r => r.id === PRACTICE_HUNTER_ID)!;
        expect(rowHp(hRow), `${label} hunter stays >= 50% max HP`).toBeGreaterThanOrEqual(Math.ceil(hRow.sheet.hpMax * 0.5));
        if (label === 'tanker') {
          expect(st.lastLine, 'tanker sees shield absorb message').toContain('shield absorbed');
        }

        // Beat 3a: heal with free Practice Potion (or Mending Aura for Healer)
        st = stepPracticeGate(st, { type: 'heal', useSkill: label === 'healer' }, RULES);
        expect(st.beat, label).toBe('heal');
        if (st.beat === 'heal') expect(st.healed).toBe(true);

        // Beat 3b: finishing strike defeats the Stray Goblin
        st = stepPracticeGate(st, { type: 'act' }, RULES);
      }

      expect(st.beat, `${label} reaches claim`).toBe('claim');
      if (st.beat === 'claim') {
        const gEnd = st.fight.rows.find(r => r.id === PRACTICE_GOBLIN_ID)!;
        expect(rowHp(gEnd), `${label} goblin defeated`).toBe(0);
      }

      st = stepPracticeGate(st, { type: 'claimed' }, RULES);
      expect(st.beat, `${label} finishes done`).toBe('done');

      // Input hunter and save were never mutated by the ephemeral arena.
      expect(JSON.stringify(h), `${label} hunter not mutated`).toBe(beforeHunter);
      expect(save.fight, `${label} save.fight still null`).toBeNull();
    }
  });

  test('skip works from every beat of the Practice Gate state machine', () => {
    const h = saveWithTemplate('fighter').hunters[0]!;
    const sCheck = startPracticeGate(h, RULES);
    const sStrike = stepPracticeGate(sCheck, { type: 'checked', total: 14 }, RULES);
    const sHeal = stepPracticeGate(sStrike, { type: 'act' }, RULES);
    const sHealed = sHeal.beat === 'heal' ? stepPracticeGate(sHeal, { type: 'heal' }, RULES) : sHeal;
    const sClaim = sHealed.beat === 'heal' ? stepPracticeGate(sHealed, { type: 'act' }, RULES) : sHealed;

    for (const s of [sCheck, sStrike, sHeal, sHealed, sClaim]) {
      expect(stepPracticeGate(s, { type: 'skip' }, RULES)).toEqual({ beat: 'skipped' });
    }
    const sDone = stepPracticeGate(sClaim, { type: 'claimed' }, RULES);
    expect(sDone).toEqual({ beat: 'done' });
    expect(stepPracticeGate(sDone, { type: 'skip' }, RULES)).toEqual({ beat: 'done' });
    expect(stepPracticeGate({ beat: 'skipped' }, { type: 'claimed' }, RULES)).toEqual({ beat: 'skipped' });
  });
});

describe('once-per-hunter Practice Gate reward and skip save steps', () => {
  test('completeTutorialGate pays exact balance-safe reward once, leaves XP/AP/stats/fight untouched, and refuses second claim across reload and second device', () => {
    const base = saveWithTemplate('assassin');
    const hid = base.hunters[0]!.id;
    const h0 = base.hunters[0]!;
    const potsBefore = bagOf(h0, RULES).find(i => i.name === PRACTICE_GATE_REWARD.itemName)?.qty ?? 0;

    // Damage the hunter first to confirm vitals refill on completion when not in a fight.
    const injured: Save = {
      ...base,
      hunters: [{ ...h0, life: { at: 'up', hp: 12 }, mana: 2, fatigue: 20 }],
    };

    const paid = completeTutorialGate(injured, hid, { R: RULES, stamp: STAMP, held: false });
    expect(isRefused(paid)).toBe(false);
    if (isRefused(paid)) throw new Error('unexpected refusal');

    const h1 = paid.save.hunters[0]!;
    const sh1 = hunterSheet(h1, RULES).sheet;
    const potsAfter = bagOf(h1, RULES).find(i => i.name === PRACTICE_GATE_REWARD.itemName)?.qty ?? 0;
    const title = h1.titles.find(t => t.name === PRACTICE_GATE_REWARD.title.name);

    expect(h1.tutorial).toBe('done');
    expect(h1.gold).toBe(h0.gold + 35);
    expect(potsAfter).toBe(potsBefore + 1);
    expect(title).toBeDefined();
    expect(title!.bonus).toEqual({});
    expect(h1.xp, '0 XP granted').toBe(h0.xp);
    expect(h1.level, '0 level change').toBe(h0.level);
    expect(available(h1, RULES), '0 AP granted').toBe(available(h0, RULES));
    expect(h1.stats, '0 stats changed').toEqual(h0.stats);
    expect(h1.life).toEqual({ at: 'up', hp: sh1.hpMax });
    expect(h1.mana).toBe(sh1.manaMax);
    expect(h1.fatigue).toBe(0);
    expect(paid.save.fight, 'save.fight stays untouched').toBeNull();
    expect(paid.save.log.some(l => l.title === TUTORIAL_WORDS.logTitle)).toBe(true);

    // Balance safety check: 35g + 35g potion = 70g (< E-rank clear floor 100g), 0 XP, 0 AP, 0 stats.
    const potDef = SHOP_ITEMS.find(i => i.defId === PRACTICE_GATE_REWARD.itemDefId)!;
    const potVal = valueOf(potDef, RULES);
    expect(PRACTICE_GATE_REWARD.gold + potVal).toBeLessThan(RULES.loot.E.gold[0]!);

    // Second claim on the same save is refused.
    expect(completeTutorialGate(paid.save, hid, { R: RULES, stamp: STAMP, held: false })).toEqual({ ok: false, why: 'already' });

    // Round-trip through export + reload: still refuses second claim.
    const reloaded = parseSaveValue(copy(exportedSave(paid.save, false)), env());
    expect(reloaded.kind).toBe('save');
    if (reloaded.kind !== 'save') throw new Error('reload failed');
    expect(reloaded.save.hunters[0]!.tutorial).toBe('done');
    expect(completeTutorialGate(reloaded.save, hid, { R: RULES, stamp: STAMP, held: false })).toEqual({ ok: false, why: 'already' });

    // Second device receiving the synced sheet via protocol keeps tutorial: 'done' and refuses second claim.
    const wire = parseSheet(`d-dev1:${hid}` as SheetKey, { hunter: copy(h1) });
    expect(wire && 'hunter' in wire ? wire.hunter.tutorial : null).toBe('done');
    if (!wire || !('hunter' in wire)) throw new Error('sheet parse failed');
    const secondDeviceSave: Save = { ...freshSave(env(), { onboarded: true }), hunters: [wire.hunter] };
    expect(completeTutorialGate(secondDeviceSave, wire.hunter.id, { R: RULES, stamp: STAMP, held: false })).toEqual({ ok: false, why: 'already' });
  });

  test('completeTutorialGate pays the full 35 gold to a hunter in System revive debt and leaves the debt as it was (grant from null)', () => {
    const base = saveWithTemplate('assassin');
    const hid = base.hunters[0]!.id;
    const h0 = { ...base.hunters[0]!, debt: 200 };
    const paid = completeTutorialGate({ ...base, hunters: [h0] }, hid, { R: RULES, stamp: STAMP, held: false });
    if (isRefused(paid)) throw new Error(`unexpected refusal: ${paid.why}`);
    const h1 = paid.save.hunters[0]!;
    expect(h1.gold, 'no share of the reward goes to the debt').toBe(h0.gold + 35);
    expect(h1.debt, 'the debt is untouched').toBe(200);
  });

  test('skipTutorialGate marks skipped with zero reward, allows one later completion, and never downgrades done', () => {
    const base = saveWithScratch();
    const hid = base.hunters[0]!.id;
    const h0 = base.hunters[0]!;

    const skipped = skipTutorialGate(base, hid);
    expect(isRefused(skipped)).toBe(false);
    if (isRefused(skipped)) throw new Error('unexpected skip refusal');
    expect(skipped.hunters[0]!.tutorial).toBe('skipped');
    expect(skipped.hunters[0]!.gold).toBe(h0.gold);
    expect(skipped.hunters[0]!.items).toEqual(h0.items);
    expect(skipped.hunters[0]!.titles).toEqual(h0.titles);

    // Idempotent skip returns same save.
    expect(skipTutorialGate(skipped, hid)).toBe(skipped);

    // A skipped hunter can still replay and claim the reward ONCE.
    const paid = completeTutorialGate(skipped, hid, { R: RULES, stamp: STAMP, held: false });
    expect(isRefused(paid)).toBe(false);
    if (isRefused(paid)) throw new Error('unexpected completion refusal');
    expect(paid.save.hunters[0]!.tutorial).toBe('done');
    expect(paid.save.hunters[0]!.gold).toBe(h0.gold + 35);

    // Once done, skip refuses 'already' and never downgrades tutorial back to 'skipped'.
    expect(skipTutorialGate(paid.save, hid)).toEqual({ ok: false, why: 'already' });
  });

  test('completeTutorialGate refuses off, missing, dead, collapsed, and held hunters without paying or mutating state', () => {
    const base = saveWithTemplate('ranger');
    const hid = base.hunters[0]!.id;
    const offRules = rulesOf({ tutorial: { on: false } });

    expect(completeTutorialGate(base, hid, { R: offRules, stamp: STAMP, held: false })).toEqual({ ok: false, why: 'off' });
    expect(completeTutorialGate(base, 'h99999', { R: RULES, stamp: STAMP, held: false })).toEqual({ ok: false, why: 'no-hunter' });
    expect(skipTutorialGate(base, 'h99999')).toEqual({ ok: false, why: 'no-hunter' });

    const skippedDead: Save = {
      ...base,
      hunters: [{ ...base.hunters[0]!, tutorial: 'skipped', life: { at: 'dead' } }],
    };
    expect(completeTutorialGate(skippedDead, hid, { R: RULES, stamp: STAMP, held: false })).toEqual({ ok: false, why: 'dead' });

    const collapsed: Save = {
      ...base,
      hunters: [{ ...base.hunters[0]!, tutorial: 'skipped', collapsed: true }],
    };
    expect(completeTutorialGate(collapsed, hid, { R: RULES, stamp: STAMP, held: false })).toEqual({ ok: false, why: 'collapsed' });

    const injured: Save = {
      ...base,
      hunters: [{ ...base.hunters[0]!, life: { at: 'up', hp: 11 }, mana: 3, fatigue: 15 }],
    };
    expect(completeTutorialGate(injured, hid, { R: RULES, stamp: STAMP, held: true })).toEqual({ ok: false, why: 'held' });
  });

  test('fightHold gates Practice Gate per hunter: Hunter A in local fight is held while Hunter B claims and refills, and heard GM vitals before fight doc arrive holds the player hunter', () => {
    const base = saveWithTemplate('fighter');
    const hA = base.hunters[0]!;
    const hB = { ...newHunter(RULES), id: 'h-second' as typeof hA.id, name: 'Second', life: { at: 'up' as const, hp: 12 }, mana: 2, fatigue: 18 };
    const foe = monsterRows(seedMonsters(RULES)[0]!, [combatantId('m1')], RULES)[0]!;
    const fight = reduce(null, { type: 'add', fightId: fightId('f-local'), rows: [hunterRow(hA, combatantId('cA'), RULES), foe], openings: [] }, { rules: RULES }).fight!;
    const twoSave: Save = { ...base, hunters: [hA, hB], fight };

    const holdA = fightHold(twoSave.fight, { hid: hA.id }, { seat: 'alone', key: null, ...NO_TABLE }) !== null;
    const holdB = fightHold(twoSave.fight, { hid: hB.id }, { seat: 'alone', key: null, ...NO_TABLE }) !== null;
    expect(holdA).toBe(true);
    expect(holdB).toBe(false);
    expect(completeTutorialGate(twoSave, hA.id, { R: RULES, stamp: STAMP, held: holdA })).toEqual({ ok: false, why: 'held' });

    const paidB = completeTutorialGate(twoSave, hB.id, { R: RULES, stamp: STAMP, held: holdB });
    expect(isRefused(paidB)).toBe(false);
    if (isRefused(paidB)) throw new Error('expected Hunter B claim to succeed');
    const afterB = paidB.save.hunters.find(x => x.id === hB.id)!;
    const shB = hunterSheet(afterB, RULES).sheet;
    expect(afterB.tutorial).toBe('done');
    expect(afterB.life).toEqual({ at: 'up', hp: shB.hpMax });
    expect(afterB.mana).toBe(shB.manaMax);
    expect(afterB.fatigue).toBe(0);

    // GM fight vitals heard before fight doc arrives -> fightHold reports gm hold
    const room = parseRoomCode('ABCD23')!;
    const key = parseSheetKey(`d-tut1:${hA.id}`)!;
    const heldByHeard = fightHold(null, { hid: hA.id }, {
      seat: 'player',
      key,
      code: room,
      doc: null,
      docAt: null,
      heard: { room, key, fight: fightId('f-gm'), at: NOW.toISOString() },
    }) !== null;
    expect(heldByHeard).toBe(true);
    expect(canRunPracticeGate(hA, RULES, heldByHeard)).toBe(false);
    expect(completeTutorialGate(base, hA.id, { R: RULES, stamp: STAMP, held: heldByHeard })).toEqual({ ok: false, why: 'held' });
  });

  test('newHunter defaults to tutorial new so brand-new hunters start eligible', () => {
    const h = newHunter(RULES);
    expect(h.tutorial).toBe('new');
    expect(defersPersonalGatePopup(h, RULES, true)).toBe(true);
    expect(defersPersonalGatePopup(h, RULES, false)).toBe(false);
    expect(canRunPracticeGate(h, RULES, false)).toBe(true);
  });
});
