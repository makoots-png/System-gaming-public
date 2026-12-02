import { describe, expect, test } from 'bun:test';
import { dayKey } from '../src/core/day.ts';
import { builtInItemId, parseDeviceId, parseRoomCode, saveId, sheetKeyOf } from '../src/core/ids.ts';
import { putItem } from '../src/core/hunter/inventory.ts';
import { setCapDisplay } from '../src/core/hunter/progress.ts';
import { systemRaise } from '../src/core/hunter/grant.ts';
import { useItem } from '../src/core/hunter/use.ts';
import { classOfferDocOf, pickClassFromOffer } from '../src/core/hunter/class-offer.ts';
import { RULES } from '../src/core/rules.ts';
import { createHunter, exportedSave, newSave, parseSave } from '../src/core/save.ts';
import { isRefused } from '../src/core/save-step.ts';
import {
  DOC_MAX,
  DOCS,
  classOfferFor,
  isSealed,
  ledgerFor,
  newEvent,
  parseEvent,
  servedTo,
} from '../src/core/protocol.ts';
import { parseOutbox } from '../src/core/sync/outbox.ts';
import { ledgerHooksOf } from '../src/core/ledger-hooks.ts';
import {
  LEDGER_CLASS_POOLS,
  LEDGER_LIED_LINE,
  LEDGER_TITLES,
  LEDGER_WORDS,
  choiceTimeReadout,
  choiceTimeoutLine,
  clueSvgFor,
  finalSpeechLines,
  formatChoiceTime,
  gmHoldCueLine,
  gmMaraSettledCue,
  gmVerdictHelperLine,
  holdCueLine,
  invoiceLines,
  outcomeSummaryLine,
  pendingResultsLine,
  pierVeteranLine,
  refusalPayoutLine,
  sevenGlyphsSvg,
  timeoutReceiptLine,
  wipeOutcomeLine,
} from '../src/core/ledger-copy.ts';
import {
  LEDGER_CHOICE_GRACE_MS,
  LEDGER_CHOICE_MS,
  LEDGER_CRIT_MS,
  LEDGER_HOLD_MS,
  LEDGER_HUNTERS_MAX,
  LEDGER_WARN_MS,
  hallLocksRevive,
  ledgerChoiceDueMs,
  ledgerChoiceLeftMs,
  ledgerChoiceStage,
} from '../src/core/ledger-types.ts';
import {
  isLedgerSoloPlayer,
  isLedgerSoloSeats,
  ledgerDefiance,
  ledgerDocOf,
  ledgerEnd,
  ledgerGrantPierTitle,
  ledgerLeaveDark,
  ledgerNextPage,
  ledgerOpenOfferFor,
  ledgerRecordStance,
  ledgerRuleReading,
  ledgerShowSevenNames,
  ledgerStall,
  ledgerTimeout,
  ledgerUndo,
  ledgerWalkaway,
  ledgerWipe,
  partyEndingOf,
  pathOf,
  recordForm14B,
  sealHall,
  setCanneryFlag,
  startLedger,
  statFitOfferPool,
} from '../src/core/ledger.ts';
import type { HunterId, ItemId } from '../src/core/ids.ts';
import type { Seat } from '../src/core/role.ts';
import type { Save } from '../src/core/save.ts';
import type { LedgerStance } from '../src/core/ledger-types.ts';
import type { App } from '../src/views/app.ts';
import { register as registerLedgerView } from '../src/views/ledger.js';

const AT = '2026-11-29T12:00:00.000Z';
const TODAY = dayKey(new Date(AT), 0);
const GM_DEV = parseDeviceId('d-gm1')!;
const P1_DEV = parseDeviceId('d-p1')!;
const P2_DEV = parseDeviceId('d-p2')!;
const ROOM = parseRoomCode('ABCDEF')!;
if (!ROOM) throw new Error('test room code must be valid');
const P1_KEY = sheetKeyOf(P1_DEV, saveId('h', 1));
const P2_KEY = sheetKeyOf(P2_DEV, saveId('h', 2));
const STAMP = { device: GM_DEV, now: Date.parse(AT), rand: 0.25 };

function gmSaveWithTwoLocalHunters(): { save: Save; h1: HunterId; h2: HunterId; k1: ItemId; k2: ItemId } {
  let s = newSave(GM_DEV);
  s = { ...s, settings: { ...s.settings, mode: 'gm', sync: { ...s.settings.sync, room: null } } };
  const c1 = createHunter(s, 'Aria', RULES, new Date(AT));
  const c2 = createHunter(c1.save, 'Bram', RULES, new Date(AT));
  s = c2.save;
  const k1 = saveId('i', 901);
  const k2 = saveId('i', 902);
  const keepsake = (name: string) => ({
    kind: 'adhoc' as const,
    qty: 1,
    item: { name, rar: 'common' as const, type: 'misc' as const, slot: null, dice: '', bonus: {}, desc: 'Keepsake', armor: 0, resist: 0 },
  });
  s = {
    ...s,
    hunters: s.hunters.map(h => {
      const capH = setCapDisplay(h, 'E');
      if (h.id === c1.hunter.id) return putItem({ ...capH, stats: { ...capH.stats, str: 16, vit: 14 } }, keepsake('Silver Locket'), k1, RULES);
      return putItem({ ...capH, stats: { ...capH.stats, agi: 16, ctl: 14 } }, keepsake('Brass Compass'), k2, RULES);
    }),
  };
  return { save: s, h1: c1.hunter.id, h2: c2.hunter.id, k1, k2 };
}

function gmRoomSave(): Save {
  let s = newSave(GM_DEV);
  s = { ...s, settings: { ...s.settings, mode: 'gm', sync: { ...s.settings.sync, room: ROOM } } };
  return s;
}

type PagePlan =
  | { readonly read: 'fails' }
  | { readonly read: 'holds'; readonly p1: LedgerStance; readonly p2: LedgerStance; readonly method?: 'known' | 'other' };

function runFourPages(
  baseSave: Save,
  p1Key: string,
  p2Key: string,
  plan: readonly [PagePlan, PagePlan, PagePlan, { readonly p1: LedgerStance; readonly p2: LedgerStance }],
  opts: {
    readonly room?: typeof ROOM | null;
  } = {},
): Save {
  const room = opts.room ?? null;
  let s = startLedger(baseSave, {
    at: AT,
    room,
    R: RULES,
    seats: [
      { key: p1Key, name: 'Aria' },
      { key: p2Key, name: 'Bram' },
    ],
  }).save;
  const f1 = recordForm14B(s, {
    key: p1Key,
    name: 'Aria',
    promise: 'Bring back the harbor lantern',
    beneficiary: 'Hana',
    keepsake: 'Silver Locket',
  });
  expect(isRefused(f1)).toBe(false);
  s = f1 as Save;
  const f2 = recordForm14B(s, {
    key: p2Key,
    name: 'Bram',
    promise: 'Pay the boatyard balance',
    beneficiary: 'Tomas',
    keepsake: 'Brass Compass',
  });
  expect(isRefused(f2)).toBe(false);
  s = f2 as Save;

  const sealed = sealHall(s, { at: AT, R: RULES });
  expect(isRefused(sealed)).toBe(false);
  s = sealed as Save;

  const ctx = (stepIdx: number) => ({
    at: AT,
    today: TODAY,
    R: RULES,
    room,
    stamp: room ? { ...STAMP, now: STAMP.now + stepIdx * 100, seq: stepIdx } : null,
  });

  for (let i = 0; i < 3; i++) {
    const p = plan[i] as PagePlan;
    if (p.read === 'fails') {
      const r = ledgerRuleReading(s, { ruling: 'fails', method: 'known', at: AT, R: RULES });
      expect(isRefused(r)).toBe(false);
      s = r as Save;
      const nxt = ledgerNextPage(s, { at: AT, R: RULES });
      expect(isRefused(nxt)).toBe(false);
      s = nxt as Save;
    } else {
      const r = ledgerRuleReading(s, { ruling: 'holds', method: p.method ?? 'known', at: AT, R: RULES });
      expect(isRefused(r)).toBe(false);
      s = r as Save;
      const st1 = ledgerRecordStance(s, { ...ctx(i * 10 + 1), hunterKey: p1Key, stance: p.p1 });
      expect(isRefused(st1)).toBe(false);
      s = st1 as Save;
      const st2 = ledgerRecordStance(s, { ...ctx(i * 10 + 2), hunterKey: p2Key, stance: p.p2 });
      expect(isRefused(st2)).toBe(false);
      s = st2 as Save;
      // Greer (0) and Park (1) auto-open the next veteran reading on settle; Mara (2) waits for GM Open next page.
      if (i === 2) {
        const nxt = ledgerNextPage(s, { at: AT, R: RULES });
        expect(isRefused(nxt)).toBe(false);
        s = nxt as Save;
      }
    }
  }

  // Page 4 (Sera) opens directly in verdict (no reading stage).
  expect(s.ledger?.pages[3].state).toBe('verdict');
  const sera = plan[3];
  const st1 = ledgerRecordStance(s, { ...ctx(41), hunterKey: p1Key, stance: sera.p1 });
  expect(isRefused(st1)).toBe(false);
  s = st1 as Save;
  const st2 = ledgerRecordStance(s, { ...ctx(42), hunterKey: p2Key, stance: sera.p2 });
  expect(isRefused(st2)).toBe(false);
  s = st2 as Save;
  return s;
}

describe('The Ledger core state machine & pathOf (revision 8)', () => {
  test('pathOf covers every class outcome, title, competence scar, step 4 partner-sign Sera, and absent stance', () => {
    // 1. Both save all 4 cleanly -> Good Mythic + Zero Loss, no wrong stamp
    const g1 = gmSaveWithTwoLocalHunters();
    const sAllSave = runFourPages(g1.save, g1.h1, g1.h2, [
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { p1: 'sign', p2: 'sign' },
    ]);
    expect(sAllSave.ledger?.phase).toBe('dark');
    expect(pathOf(sAllSave.ledger!, g1.h1)).toMatchObject({ path: 'good-mythic', title: 'Zero Loss', wrongStamp: null, read: 3, blunders: 0 });
    expect(pathOf(sAllSave.ledger!, g1.h2)).toMatchObject({ path: 'good-mythic', title: 'Zero Loss', wrongStamp: null, read: 3, blunders: 0 });

    // 2. One wrong reading (Greer Not offered), both save Park, Mara, Sera -> Good Mythic + YOU GOT 1 WRONG, no Zero Loss
    const g2 = gmSaveWithTwoLocalHunters();
    const sBlunderGood = runFourPages(g2.save, g2.h1, g2.h2, [
      { read: 'fails' },
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { p1: 'sign', p2: 'sign' },
    ]);
    expect(pathOf(sBlunderGood.ledger!, g2.h1)).toMatchObject({ path: 'good-mythic', title: null, wrongStamp: 'YOU GOT 1 WRONG', read: 2, blunders: 1 });
    expect(sBlunderGood.ledger!.verdicts[g2.h1]!.speechLines[0]).toContain('Tomas Greer still died');

    // 3. Split on Greer (P1 signs, P2 refuses), both sign Park, Mara, Sera -> P1 Good Mythic + Zero Loss, P2 Bad Mythic (no title)
    const g3 = gmSaveWithTwoLocalHunters();
    const sSplit = runFourPages(g3.save, g3.h1, g3.h2, [
      { read: 'holds', p1: 'sign', p2: 'refuse' },
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { p1: 'sign', p2: 'sign' },
    ]);
    expect(pathOf(sSplit.ledger!, g3.h1)).toMatchObject({ path: 'good-mythic', title: 'Zero Loss', wrongStamp: null });
    expect(pathOf(sSplit.ledger!, g3.h2)).toMatchObject({ path: 'bad-mythic', title: null, wrongStamp: null, ownRefusedDead: 0 });
    // Refuser beside saver got ZERO blood gold on Greer
    expect(sSplit.hunters.find(h => h.id === g3.h2)!.gold).toBe(0);
    // Greer lived, so P2's speech must say "left your teammate to die", NEVER "killed your teammate"!
    const p2Speech = sSplit.ledger!.verdicts[g3.h2]!.speechLines[0]!;
    expect(p2Speech).toContain('you would have lost nothing');
    expect(p2Speech).toContain('You left your teammate to die for nothing.');
    expect(p2Speech).not.toContain('killed your');

    // 4. Both refuse all 4 cleanly -> Bad Mythic + Full Yield (earned by both)
    const g4 = gmSaveWithTwoLocalHunters();
    const sAllRefuse = runFourPages(g4.save, g4.h1, g4.h2, [
      { read: 'holds', p1: 'refuse', p2: 'refuse' },
      { read: 'holds', p1: 'refuse', p2: 'refuse' },
      { read: 'holds', p1: 'refuse', p2: 'refuse' },
      { p1: 'refuse', p2: 'refuse' },
    ]);
    expect(pathOf(sAllRefuse.ledger!, g4.h1)).toMatchObject({ path: 'bad-mythic', title: 'Full Yield', wrongStamp: null, read: 3, ownRefusedDead: 3 });
    expect(pathOf(sAllRefuse.ledger!, g4.h2)).toMatchObject({ path: 'bad-mythic', title: 'Full Yield', wrongStamp: null, read: 3, ownRefusedDead: 3 });
    expect(sAllRefuse.ledger!.verdicts[g4.h1]!.speechLines[0]).toContain('You killed your friend and teammates for nothing.');
    // Both refusers collected refusal payouts for all 4 pages: 75 + 125 + 150 + 200 = 550 gold
    expect(sAllRefuse.hunters.find(h => h.id === g4.h1)!.gold).toBe(550);
    expect(sAllRefuse.hunters.find(h => h.id === g4.h2)!.gold).toBe(550);
    expect(sAllRefuse.hunters.find(h => h.id === g4.h1)!.boons.some(b => b.name === "Salvager's Eye")).toBe(true);

    // 5. Step 4 with partner signing Sera: P1 refuses all 4 cleanly while P2 signs Sera -> P1 Bad Mythic, NO Full Yield (Sera lived!)
    const g5 = gmSaveWithTwoLocalHunters();
    const sPartnerSera = runFourPages(g5.save, g5.h1, g5.h2, [
      { read: 'holds', p1: 'refuse', p2: 'refuse' },
      { read: 'holds', p1: 'refuse', p2: 'refuse' },
      { read: 'holds', p1: 'refuse', p2: 'refuse' },
      { p1: 'refuse', p2: 'sign' },
    ]);
    expect(pathOf(sPartnerSera.ledger!, g5.h1)).toMatchObject({ path: 'bad-mythic', title: null, read: 3, ownVetSigns: 0, ownVetRefusals: 3 });
    expect(pathOf(sPartnerSera.ledger!, g5.h2)).toMatchObject({ path: 'bad-mythic', title: null, read: 3, ownVetRefusals: 3 });

    // 6. Step 4 with an absent stance on a veteran page: read === 3, ownVetSigns === 0, seraStance === 'refuse' -> Bad Mythic WITHOUT Full Yield
    const g6 = gmSaveWithTwoLocalHunters();
    const sAbsentVet = runFourPages(g6.save, g6.h1, g6.h2, [
      { read: 'holds', p1: 'absent', p2: 'refuse' },
      { read: 'holds', p1: 'refuse', p2: 'refuse' },
      { read: 'holds', p1: 'refuse', p2: 'refuse' },
      { p1: 'refuse', p2: 'refuse' },
    ]);
    expect(pathOf(sAbsentVet.ledger!, g6.h1)).toMatchObject({ path: 'bad-mythic', title: null, read: 3, ownVetSigns: 0, ownVetRefusals: 2 });
    expect(pathOf(sAbsentVet.ledger!, g6.h2)).toMatchObject({ path: 'bad-mythic', title: 'Full Yield', read: 3, ownVetSigns: 0, ownVetRefusals: 3 });

    // 7. Absent stance on Sera -> Epic path with bookAdmission when veteran pages were signed, and NO speech
    const g7 = gmSaveWithTwoLocalHunters();
    const sAbsentSera = runFourPages(g7.save, g7.h1, g7.h2, [
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { p1: 'absent', p2: 'sign' },
    ]);
    expect(pathOf(sAbsentSera.ledger!, g7.h1)).toMatchObject({ path: 'epic', title: null, seraStance: 'absent' });
    expect(sAbsentSera.ledger!.verdicts[g7.h1]!.bookAdmission).toEqual([LEDGER_LIED_LINE]);
    expect(sAbsentSera.ledger!.verdicts[g7.h1]!.speechLines).toEqual([]);

    // 8. Blunder on Greer + refuse Park/Mara/Sera -> Epic (no clean reading)
    const g8 = gmSaveWithTwoLocalHunters();
    const sBlunderRefuse = runFourPages(g8.save, g8.h1, g8.h2, [
      { read: 'fails' },
      { read: 'holds', p1: 'refuse', p2: 'refuse' },
      { read: 'holds', p1: 'refuse', p2: 'refuse' },
      { p1: 'refuse', p2: 'refuse' },
    ]);
    expect(pathOf(sBlunderRefuse.ledger!, g8.h1)).toMatchObject({ path: 'epic', title: null, read: 2, blunders: 1 });
    expect(sBlunderRefuse.hunters.find(h => h.id === g8.h1)!.gold).toBe(475);
  });

  test('signing costs nothing: local hunters are untouched across all four pages and room outbox stays empty through the pier', () => {
    const g = gmSaveWithTwoLocalHunters();
    const beforeHunters = structuredClone(g.save.hunters);
    const s = runFourPages(g.save, g.h1, g.h2, [
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { p1: 'sign', p2: 'sign' },
    ]);

    // Keepsake, gold, debt, reviveLeft, capDisplay, quests, and conditions are all unchanged
    expect(s.hunters).toEqual(beforeHunters);

    // Stepping to pier leaves hunters unchanged as well
    const pier = ledgerLeaveDark(s, { at: AT, R: RULES }) as Save;
    expect(pier.hunters).toEqual(beforeHunters);

    // Room run, all four signed: zero outbox events through the move to the pier
    const roomDone = runFourPages(
      gmRoomSave(),
      P1_KEY,
      P2_KEY,
      [
        { read: 'holds', p1: 'sign', p2: 'sign' },
        { read: 'holds', p1: 'sign', p2: 'sign' },
        { read: 'holds', p1: 'sign', p2: 'sign' },
        { p1: 'sign', p2: 'sign' },
      ],
      { room: ROOM },
    );
    const roomPier = ledgerLeaveDark(roomDone, { at: AT, R: RULES }) as Save;
    expect(roomPier.settings.sync.outbox ?? []).toEqual([]);
  });

  test('threat test: Sera page never emits classRevoke/classSwap/capSet and Sera-save leaves Hunter snapshot identical', () => {
    const pairs: readonly [LedgerStance, LedgerStance][] = [
      ['sign', 'sign'],
      ['sign', 'refuse'],
      ['refuse', 'sign'],
      ['refuse', 'refuse'],
    ];
    for (const [p1, p2] of pairs) {
      const g = gmSaveWithTwoLocalHunters();
      let s = startLedger(g.save, { at: AT, room: null, R: RULES, seats: [{ key: g.h1, name: 'Aria' }, { key: g.h2, name: 'Bram' }] }).save;
      s = sealHall(s, { at: AT, R: RULES }) as Save;
      for (let i = 0; i < 3; i++) {
        s = ledgerRuleReading(s, { ruling: 'fails', at: AT, R: RULES }) as Save;
        s = ledgerNextPage(s, { at: AT, R: RULES }) as Save;
      }
      const snap = (hid: string) => {
        const h = s.hunters.find(x => x.id === hid)!;
        return {
          job: h.job,
          jobDone: h.jobDone,
          classes: h.classes,
          capDisplay: h.capDisplay,
          gold: h.gold,
          debt: h.debt,
          name: h.name,
          reviveLeft: h.reviveLeft,
        };
      };
      const before1 = snap(g.h1);
      const before2 = snap(g.h2);
      s = ledgerRecordStance(s, { at: AT, today: TODAY, R: RULES, hunterKey: g.h1, stance: p1 }) as Save;
      s = ledgerRecordStance(s, { at: AT, today: TODAY, R: RULES, hunterKey: g.h2, stance: p2 }) as Save;

      if (p1 === 'sign' || p2 === 'sign') {
        expect(snap(g.h1)).toEqual(before1);
        expect(snap(g.h2)).toEqual(before2);
      }

      const rs = runFourPages(gmRoomSave(), P1_KEY, P2_KEY, [
        { read: 'fails' },
        { read: 'fails' },
        { read: 'fails' },
        { p1, p2 },
      ], { room: ROOM });
      const outboxEvents = (rs.settings.sync.outbox ?? []).flatMap(e => (e.letter.kind === 'event' ? [e.letter.event] : []));
      expect(outboxEvents.some(e => e.type === 'classRevoke' || e.type === 'classSwap' || e.type === 'capSet')).toBe(false);
    }
  });

  test('wipe (keeps Cap 9), early end, and exportedSave leave no Ledger state behind', () => {
    const g = gmSaveWithTwoLocalHunters();
    let s = startLedger(g.save, { at: AT, room: null, R: RULES, seats: [{ key: g.h1, name: 'Aria' }, { key: g.h2, name: 'Bram' }] }).save;
    s = sealHall(s, { at: AT, R: RULES }) as Save;
    s = ledgerRuleReading(s, { ruling: 'holds', at: AT, R: RULES }) as Save;
    s = ledgerRecordStance(s, { at: AT, today: TODAY, R: RULES, hunterKey: g.h1, stance: 'sign' }) as Save;
    s = ledgerRecordStance(s, { at: AT, today: TODAY, R: RULES, hunterKey: g.h2, stance: 'sign' }) as Save;

    // Export strips ledger
    const exp = exportedSave(s, false) as { ledger: unknown };
    expect(exp.ledger).toBeNull();

    // Party wipe sets phase wipe and Cap stays E (Cap: 9)
    const wiped = ledgerWipe(s, { at: AT, R: RULES }) as Save;
    expect(wiped.ledger!.phase).toBe('wipe');
    expect(pathOf(wiped.ledger!, g.h1).path).toBe('none');
    expect(wiped.hunters.find(h => h.id === g.h1)!.capDisplay).toBe('E');

    // Early end drops ledger cleanly
    const ended = ledgerEnd(s, { at: AT, R: RULES });
    expect(ended.ledger).toBeNull();
  });

  test('revive lock covers hall and dark phases and refuses in core systemRaise and useItem', () => {
    const g = gmSaveWithTwoLocalHunters();
    let s = startLedger(g.save, { at: AT, room: null, R: RULES, seats: [{ key: g.h1, name: 'Aria' }, { key: g.h2, name: 'Bram' }] }).save;
    // Cannery: revive NOT locked
    expect(hallLocksRevive(ledgerDocOf(s, AT))).toBe(false);

    // Hall: revive LOCKED
    s = sealHall(s, { at: AT, R: RULES }) as Save;
    expect(hallLocksRevive(ledgerDocOf(s, AT))).toBe(true);

    // Advance to dark: revive STILL LOCKED (Sentinel fight is still inside the hall)
    for (let i = 0; i < 3; i++) {
      s = ledgerRuleReading(s, { ruling: 'fails', at: AT, R: RULES }) as Save;
      s = ledgerNextPage(s, { at: AT, R: RULES }) as Save;
    }
    s = ledgerRecordStance(s, { at: AT, today: TODAY, R: RULES, hunterKey: g.h1, stance: 'sign' }) as Save;
    s = ledgerRecordStance(s, { at: AT, today: TODAY, R: RULES, hunterKey: g.h2, stance: 'sign' }) as Save;
    expect(s.ledger!.phase).toBe('dark');
    expect(hallLocksRevive(ledgerDocOf(s, AT))).toBe(true);

    // Pier: revive UNLOCKED
    const pier = ledgerLeaveDark(s, { at: AT, R: RULES }) as Save;
    expect(hallLocksRevive(ledgerDocOf(pier, AT))).toBe(false);

    // Core `systemRaise` refuses with 'hall-locked' when `hallLocked: true`
    const deadSave: Save = {
      ...s,
      hunters: s.hunters.map(h => (h.id === g.h1 ? { ...h, life: { at: 'dead' as const } } : h)),
    };
    const raiseRes = systemRaise(deadSave, g.h1, { at: AT, room: null, R: RULES, held: false, hallLocked: true });
    expect(raiseRes).toEqual({ ok: false, why: 'hall-locked' });

    // Core `useItem` refuses Resurrection Crystal with 'hall-locked', while non-revive potion still works
    const crystalId = saveId('i', 950);
    const potionId = saveId('i', 951);
    const deadHunter = putItem(
      { ...deadSave.hunters.find(h => h.id === g.h1)!, life: { at: 'dead' as const } },
      { kind: 'ref', defId: builtInItemId('resurrection-crystal-e'), qty: 1 },
      crystalId,
      RULES,
    );
    expect(useItem(deadHunter, crystalId, [], RULES, { hallLocked: true })).toEqual({ ok: false, why: 'hall-locked' });

    const hurtHunter = putItem(
      { ...s.hunters.find(h => h.id === g.h1)!, life: { at: 'up' as const, hp: 1 } },
      { kind: 'ref', defId: builtInItemId('health-potion-e'), qty: 1 },
      potionId,
      RULES,
    );
    const potRes = useItem(hurtHunter, potionId, [[]], RULES, { hallLocked: true });
    expect(isRefused(potRes)).toBe(false);
  });

  test('pier offers lift Cap to none, deliver one at a time with stamps, and grant cosmetic titles with zero stats', () => {
    const g = gmSaveWithTwoLocalHunters();
    let s = runFourPages(g.save, g.h1, g.h2, [
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { p1: 'sign', p2: 'sign' },
    ]);
    s = ledgerLeaveDark(s, { at: AT, R: RULES }) as Save;

    const off1 = ledgerOpenOfferFor(s, g.h1, { at: AT, room: null, R: RULES });
    expect(isRefused(off1)).toBe(false);
    s = off1 as Save;
    expect(s.classOffer?.hunters).toEqual([g.h1]);
    expect(s.classOffer?.pool.length).toBe(2);
    expect(s.classOffer?.pool.every(c => LEDGER_CLASS_POOLS['good-mythic'].includes(c))).toBe(true);
    expect(s.classOffer?.titleStamp).toEqual({ name: 'Zero Loss', tone: 'black' });
    expect(s.classOffer?.stamp).toBeUndefined();
    expect(s.hunters.find(h => h.id === g.h1)!.capDisplay).toBe('none');
    expect(s.hunters.find(h => h.id === g.h2)!.capDisplay).toBe('none');

    const pickedCls = s.classOffer!.pool[0]!;
    const claimed = pickClassFromOffer(s, { kind: 'local', hunterId: g.h1 }, pickedCls, s.classOffer!.id, {
      at: AT,
      room: null,
      stamp: null,
      R: RULES,
      heldLocal: () => false,
      heldRemote: () => false,
    });
    expect(isRefused(claimed)).toBe(false);
    s = (claimed as { save: Save }).save;
    const off2 = ledgerOpenOfferFor(s, g.h2, { at: AT, room: null, R: RULES }) as Save;
    expect(off2.classOffer?.hunters).toEqual([g.h2]);
    expect(off2.classOffer?.pool).not.toContain(pickedCls);

    const statsBefore = { ...off2.hunters.find(h => h.id === g.h1)!.stats };
    const titled = ledgerGrantPierTitle(off2, g.h1, { at: AT, today: TODAY, R: RULES }) as Save;
    const h1After = titled.hunters.find(h => h.id === g.h1)!;
    const zeroTitle = h1After.titles.find(t => t.name === 'Zero Loss');
    expect(zeroTitle).toBeDefined();
    expect(zeroTitle?.bonus).toEqual({});
    expect(h1After.stats).toEqual(statsBefore);
    expect(LEDGER_TITLES['Zero Loss'].bonus).toEqual({});
    expect(LEDGER_TITLES['Full Yield'].bonus).toEqual({});

    const seven = ledgerShowSevenNames(titled) as Save;
    expect(seven.ledger?.sevenNamesShown).toBe(true);
  });

  test('viewer redaction leaks zero partner data during isolation, split pages, dark verdicts, and pier offers, and dark doc JSON never contains path names', () => {
    let s = startLedger(gmRoomSave(), {
      at: AT,
      room: ROOM,
      R: RULES,
      seats: [
        { key: P1_KEY, name: 'Aria' },
        { key: P2_KEY, name: 'Bram' },
      ],
    }).save;
    s = recordForm14B(s, { key: P1_KEY, name: 'Aria', promise: 'Aria promise', beneficiary: 'Hana', keepsake: 'Locket' }) as Save;
    s = recordForm14B(s, { key: P2_KEY, name: 'Bram', promise: 'Bram promise', beneficiary: 'Tomas', keepsake: 'Compass' }) as Save;
    s = sealHall(s, { at: AT, R: RULES }) as Save;
    s = ledgerRuleReading(s, { ruling: 'holds', at: AT, R: RULES }) as Save;

    // P1 seals Sign while P2 has not decided yet
    s = ledgerRecordStance(s, { at: AT, today: TODAY, R: RULES, room: ROOM, stamp: STAMP, hunterKey: P1_KEY, stance: 'sign' }) as Save;

    const rawDoc = ledgerDocOf(s, AT);
    const parsedDoc = DOCS.ledger(rawDoc);
    expect(parsedDoc).not.toBeNull();
    expect(parsedDoc!.active).toBe(true);
    expect(ledgerFor(parsedDoc!, { kind: 'anyone' })).toBeNull();

    const p2Iso = ledgerFor(parsedDoc!, { kind: 'phone', device: P2_DEV });
    expect(p2Iso && p2Iso.active).toBe(true);
    if (p2Iso && p2Iso.active) {
      expect(p2Iso.seats.map(x => x.key)).toEqual([P2_KEY]);
      expect(p2Iso.seats[0]!.locked).toBe(false);
      expect(p2Iso.seats[0]!.shardMode).toBe('p2');
      expect(p2Iso.stoneRows).toEqual([]);
      expect(JSON.stringify(p2Iso)).not.toContain('Aria promise');
    }

    // P2 refuses Greer (split page): neither phone's doc has a `liens` key
    s = ledgerRecordStance(s, { at: AT, today: TODAY, R: RULES, room: ROOM, stamp: STAMP, hunterKey: P2_KEY, stance: 'refuse' }) as Save;
    const splitDoc = DOCS.ledger(ledgerDocOf(s, AT))!;
    const p1Split = ledgerFor(splitDoc, { kind: 'phone', device: P1_DEV })!;
    const p2Split = ledgerFor(splitDoc, { kind: 'phone', device: P2_DEV })!;
    if (p1Split.active && p2Split.active) {
      expect('liens' in p1Split).toBe(false);
      expect('liens' in p2Split).toBe(false);
    }

    // Sealed events never reach the other player's phone
    const stanceEv = newEvent('ledgerStance', { by: P1_KEY, name: 'Aria', ledgerId: s.ledger!.id, page: 'greer', stance: 'sign' }, STAMP)!;
    expect(isSealed(stanceEv)).toBe(true);
    expect(servedTo(stanceEv, { kind: 'gm' })).toBe(true);
    expect(servedTo(stanceEv, { kind: 'phone', device: P1_DEV })).toBe(true);
    expect(servedTo(stanceEv, { kind: 'phone', device: P2_DEV })).toBe(false);

    // Dark room leak check across good-mythic, bad-mythic, and epic paths:
    // Each phone gets ONLY its own verdict, and player doc JSON NEVER contains 'epic', 'good-mythic', or 'bad-mythic'.
    const scenarios: readonly (readonly [PagePlan, PagePlan, PagePlan, { readonly p1: LedgerStance; readonly p2: LedgerStance }])[] = [
      [
        { read: 'holds', p1: 'sign', p2: 'refuse' },
        { read: 'holds', p1: 'sign', p2: 'sign' },
        { read: 'holds', p1: 'sign', p2: 'sign' },
        { p1: 'sign', p2: 'sign' },
      ],
      [
        { read: 'fails' },
        { read: 'holds', p1: 'refuse', p2: 'refuse' },
        { read: 'holds', p1: 'refuse', p2: 'refuse' },
        { p1: 'refuse', p2: 'refuse' },
      ],
    ];
    for (const plan of scenarios) {
      const done = runFourPages(gmRoomSave(), P1_KEY, P2_KEY, plan, { room: ROOM });
      const darkDoc = DOCS.ledger(ledgerDocOf(done, AT))!;
      const p1Dark = ledgerFor(darkDoc, { kind: 'phone', device: P1_DEV })!;
      const p2Dark = ledgerFor(darkDoc, { kind: 'phone', device: P2_DEV })!;
      expect(p1Dark.active && p2Dark.active).toBe(true);
      if (p1Dark.active && p2Dark.active) {
        expect(p1Dark.verdicts.map(v => v.hunterKey)).toEqual([P1_KEY]);
        expect(p2Dark.verdicts.map(v => v.hunterKey)).toEqual([P2_KEY]);
        for (const doc of [p1Dark, p2Dark]) {
          const json = JSON.stringify(doc).toLowerCase();
          expect(json).not.toContain('epic');
          expect(json).not.toContain('good-mythic');
          expect(json).not.toContain('bad-mythic');
        }
      }
    }

    // Pier targeted classOfferFor hides P1's offer from P2
    const donePier = runFourPages(gmRoomSave(), P1_KEY, P2_KEY, [
      { read: 'fails' },
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { p1: 'sign', p2: 'sign' },
    ], { room: ROOM });
    const pier = ledgerLeaveDark(donePier, { at: AT, R: RULES }) as Save;
    const offered = ledgerOpenOfferFor(pier, P1_KEY, { at: AT, room: ROOM, R: RULES, stamp: STAMP }) as Save;
    const offerDoc = classOfferDocOf(offered, AT);
    expect(offerDoc.active).toBe(true);
    if (offerDoc.active) expect(offerDoc.stamp).toBe('YOU GOT 1 WRONG');
    expect(classOfferFor(offerDoc, { kind: 'phone', device: P1_DEV })).not.toBeNull();
    expect(classOfferFor(offerDoc, { kind: 'phone', device: P2_DEV })).toBeNull();

    // No GM-only hook line or title ever leaks into `ledgerDocOf` or `ledgerFor` in any phase
    const hookStrings = ledgerHooksOf(null, [], RULES).flatMap(h => [h.title, ...h.lines]);
    const phaseSaves: Save[] = [
      startLedger(gmRoomSave(), { at: AT, room: ROOM, R: RULES, seats: [{ key: P1_KEY, name: 'Aria' }, { key: P2_KEY, name: 'Bram' }] }).save,
      sealHall(startLedger(gmRoomSave(), { at: AT, room: ROOM, R: RULES, seats: [{ key: P1_KEY, name: 'Aria' }, { key: P2_KEY, name: 'Bram' }] }).save, { at: AT, R: RULES }) as Save,
      s, // hall verdict
      donePier, // dark
      pier, // pier
      ledgerWipe(startLedger(gmRoomSave(), { at: AT, room: ROOM, R: RULES, seats: [{ key: P1_KEY, name: 'Aria' }] }).save, { at: AT, R: RULES }) as Save,
    ];
    for (const ps of phaseSaves) {
      const rawDoc = DOCS.ledger(ledgerDocOf(ps, AT))!;
      const views = [
        rawDoc,
        ledgerFor(rawDoc, { kind: 'phone', device: P1_DEV })!,
        ledgerFor(rawDoc, { kind: 'phone', device: P2_DEV })!,
      ];
      for (const doc of views) {
        const json = JSON.stringify(doc);
        for (const secret of hookStrings) {
          expect(json, `GM hook leaked into player doc in phase ${ps.ledger?.phase}`).not.toContain(secret);
        }
      }
    }
  });

  test('cannery flags lock on sealHall, undo works before stances seal, stone marks depend on page (said-no on vet, walked-away on Sera), and save round-trips', () => {
    const g = gmSaveWithTwoLocalHunters();
    let s = startLedger(g.save, { at: AT, room: null, R: RULES, seats: [{ key: g.h1, name: 'Aria' }, { key: g.h2, name: 'Bram' }] }).save;
    s = setCanneryFlag(s, 'greerSharedCover', true) as Save;
    s = sealHall(s, { at: AT, R: RULES }) as Save;

    expect(isRefused(setCanneryFlag(s, 'greerSharedCover', false))).toBe(true);
    expect(s.ledger!.pages[0].deathVariant).toBe('flag');

    s = ledgerRuleReading(s, { ruling: 'not-an-answer', at: AT, R: RULES }) as Save;
    expect(s.ledger!.pages[0].notAnAnswerCount).toBe(1);
    s = ledgerDefiance(s, 'bookDamaged') as Save;
    expect(s.ledger!.bookDamaged).toBe(true);

    // Rule Fails -> Undo returns to reading cleanly
    s = ledgerRuleReading(s, { ruling: 'fails', at: AT, R: RULES }) as Save;
    expect(s.ledger!.pages[0].outcome).toBe('not-offered');
    s = ledgerUndo(s) as Save;
    expect(s.ledger!.pages[0].state).toBe('reading');
    expect(s.ledger!.pages[0].outcome).toBe('open');

    // Rule Holds -> Stall -> Walkaway on Greer (veteran page) marks SAID NO and auto-opens Park in reading
    s = ledgerRuleReading(s, { ruling: 'holds', method: 'other', at: AT, R: RULES }) as Save;
    s = ledgerStall(s) as Save;
    expect(s.ledger!.pages[0].stalled).toBe(true);
    s = ledgerWalkaway(s, { at: AT, today: TODAY, R: RULES }) as Save;
    expect(s.ledger!.pages[0].state).toBe('resolved');
    expect(s.ledger!.pages[0].outcome).toBe('refused');
    expect(s.ledger!.pages[0].stoneMarks[g.h1]).toBe('said-no');
    expect(s.ledger!.pages[0].stoneMarks[g.h2]).toBe('said-no');
    expect(s.ledger!.currentPage).toBe(1);
    expect(s.ledger!.pages[1].state).toBe('reading');
    // Refusal session log uses refusalPayoutLine
    expect(s.log[0]!.text).toContain('Refusal payout: +75 gold');

    // Park (auto-opened) Fails -> advance to Mara -> Fails -> advance to Sera (Page 4) and refuse via book -> marks WALKED AWAY
    s = ledgerRuleReading(s, { ruling: 'fails', at: AT, R: RULES }) as Save;
    s = ledgerNextPage(s, { at: AT, R: RULES }) as Save;
    s = ledgerRuleReading(s, { ruling: 'fails', at: AT, R: RULES }) as Save;
    s = ledgerNextPage(s, { at: AT, R: RULES }) as Save;
    s = ledgerRecordStance(s, { at: AT, today: TODAY, R: RULES, hunterKey: g.h1, stance: 'refuse', via: 'book' }) as Save;
    s = ledgerRecordStance(s, { at: AT, today: TODAY, R: RULES, hunterKey: g.h2, stance: 'refuse', via: 'book' }) as Save;
    expect(s.ledger!.pages[3].stoneMarks[g.h1]).toBe('walked-away');
    expect(s.ledger!.pages[3].stoneMarks[g.h2]).toBe('walked-away');

    // Save parse round-trip keeps GM ledger state intact (with stoneMarks)
    const parsed = parseSave(JSON.stringify(s), {
      now: new Date(AT),
      newDeviceId: () => GM_DEV,
      newDeviceToken: () => 't'.repeat(32),
    });
    expect(parsed.kind).toBe('save');
    if (parsed.kind === 'save') {
      expect(parsed.save.ledger?.id).toBe(s.ledger?.id);
      expect(parsed.save.ledger?.pages[0].stoneMarks[g.h1]).toBe('said-no');
      expect(parsed.save.ledger?.pages[3].stoneMarks[g.h1]).toBe('walked-away');
    }
  });

  test('partyEndingOf covers kneel, honorGuard, sentinels (0..2), and seraLight (gold, pale, null)', () => {
    // 1. All 4 lived cleanly -> kneel true, honorGuard false, sentinels 0, seraLight gold
    const g1 = gmSaveWithTwoLocalHunters();
    const sAllSave = runFourPages(g1.save, g1.h1, g1.h2, [
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { p1: 'sign', p2: 'sign' },
    ]);
    expect(partyEndingOf(sAllSave.ledger!)).toMatchObject({
      kneel: true,
      honorGuard: false,
      sentinels: 0,
      seraLight: 'gold',
    });

    // 2. Both close all 4 cleanly -> honorGuard true, kneel false, sentinels 0, seraLight null
    const g2 = gmSaveWithTwoLocalHunters();
    const sAllRefuse = runFourPages(g2.save, g2.h1, g2.h2, [
      { read: 'holds', p1: 'refuse', p2: 'refuse' },
      { read: 'holds', p1: 'refuse', p2: 'refuse' },
      { read: 'holds', p1: 'refuse', p2: 'refuse' },
      { p1: 'refuse', p2: 'refuse' },
    ]);
    expect(partyEndingOf(sAllRefuse.ledger!)).toMatchObject({
      kneel: false,
      honorGuard: true,
      sentinels: 0,
      seraLight: null,
    });

    // 3. One blunder + Sera saved by both (both good-mythic) -> kneel false, sentinels 1, seraLight gold
    const g3 = gmSaveWithTwoLocalHunters();
    const sOneDead = runFourPages(g3.save, g3.h1, g3.h2, [
      { read: 'fails' },
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { p1: 'sign', p2: 'sign' },
    ]);
    expect(partyEndingOf(sOneDead.ledger!)).toMatchObject({
      kneel: false,
      honorGuard: false,
      sentinels: 1,
      seraLight: 'gold',
    });

    // 4. All 3 vets failed + Sera saved -> sentinels capped at min(2, 3) = 2, seraLight gold
    const g4 = gmSaveWithTwoLocalHunters();
    const sThreeDead = runFourPages(g4.save, g4.h1, g4.h2, [
      { read: 'fails' },
      { read: 'fails' },
      { read: 'fails' },
      { p1: 'sign', p2: 'sign' },
    ]);
    expect(partyEndingOf(sThreeDead.ledger!)).toMatchObject({
      kneel: false,
      honorGuard: false,
      sentinels: 2,
      seraLight: 'gold',
    });

    // 5. P2 refused Greer and signed Sera (bad-mythic Sera signer) -> seraLight pale
    const g5 = gmSaveWithTwoLocalHunters();
    const sPale = runFourPages(g5.save, g5.h1, g5.h2, [
      { read: 'holds', p1: 'sign', p2: 'refuse' },
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { p1: 'sign', p2: 'sign' },
    ]);
    expect(partyEndingOf(sPale.ledger!)).toMatchObject({
      kneel: true,
      honorGuard: false,
      sentinels: 0,
      seraLight: 'pale',
    });

    // 6. Blunder with all closed -> honorGuard false because blunders > 0
    const g6 = gmSaveWithTwoLocalHunters();
    const sBlunderClose = runFourPages(g6.save, g6.h1, g6.h2, [
      { read: 'fails' },
      { read: 'holds', p1: 'refuse', p2: 'refuse' },
      { read: 'holds', p1: 'refuse', p2: 'refuse' },
      { p1: 'refuse', p2: 'refuse' },
    ]);
    expect(partyEndingOf(sBlunderClose.ledger!)).toMatchObject({
      honorGuard: false,
      sentinels: 0,
      seraLight: null,
    });
  });

  test('finalSpeechLines covers every branch truthfully and uses only book or good voices', () => {
    expect(LEDGER_LIED_LINE).toBe('I lied, you would have lost nothing.');
    expect(finalSpeechLines({ path: 'none', seraStance: null, seraLived: false, deadVetNames: [], ownVetSigns: 0, ownVetRefusals: 0, ownRefusedDead: 0 }))
      .toEqual({ voice: 'book', bookAdmission: [], speechLines: [] });

    // Good mythic: 0 dead vets vs dead vets; good-voice speechLines never say "I lied"
    const g0 = finalSpeechLines({ path: 'good-mythic', seraStance: 'sign', seraLived: true, deadVetNames: [], ownVetSigns: 3, ownVetRefusals: 0, ownRefusedDead: 0 });
    expect(g0.voice).toBe('good');
    expect(g0.bookAdmission).toEqual([LEDGER_LIED_LINE, 'Sera Lin is alive.']);
    expect(g0.speechLines[0]).toContain('Sera is alive, and your teammates are alive');
    expect(g0.speechLines.some(l => l.includes('I lied'))).toBe(false);
    const g1 = finalSpeechLines({ path: 'good-mythic', seraStance: 'sign', seraLived: true, deadVetNames: ['Tomas Greer'], ownVetSigns: 2, ownVetRefusals: 0, ownRefusedDead: 0 });
    expect(g1.voice).toBe('good');
    expect(g1.bookAdmission).toEqual([LEDGER_LIED_LINE, 'Sera Lin is alive.']);
    expect(g1.speechLines[0]).toContain('Tomas Greer still died');
    expect(g1.speechLines.some(l => l.includes('I lied'))).toBe(false);

    // Bad mythic signed Sera: ownRefusedDead === 0 vs 1 vs 2; opens with LEDGER_LIED_LINE
    const bmSign0 = finalSpeechLines({ path: 'bad-mythic', seraStance: 'sign', seraLived: true, deadVetNames: [], ownVetSigns: 2, ownVetRefusals: 1, ownRefusedDead: 0 });
    expect(bmSign0.voice).toBe('book');
    expect(bmSign0.speechLines[0]!.startsWith(LEDGER_LIED_LINE)).toBe(true);
    expect(bmSign0.speechLines[0]).toContain('You left your teammate to die for nothing.');
    expect(bmSign0.speechLines[0]).toContain('entertain me...');
    const bmSign1 = finalSpeechLines({ path: 'bad-mythic', seraStance: 'sign', seraLived: true, deadVetNames: ['Tomas Greer'], ownVetSigns: 2, ownVetRefusals: 1, ownRefusedDead: 1 });
    expect(bmSign1.speechLines[0]).toContain('You killed your teammate for nothing.');
    const bmSign2 = finalSpeechLines({ path: 'bad-mythic', seraStance: 'sign', seraLived: true, deadVetNames: ['Tomas Greer', 'Jin-ho Park'], ownVetSigns: 1, ownVetRefusals: 2, ownRefusedDead: 2 });
    expect(bmSign2.speechLines[0]).toContain('You killed your teammates for nothing.');

    // Bad mythic refused Sera: singular vs plural dead vets, 0 dead vets, Sera lived; opens with LEDGER_LIED_LINE
    const bmRef1 = finalSpeechLines({ path: 'bad-mythic', seraStance: 'refuse', seraLived: false, deadVetNames: ['Tomas Greer'], ownVetSigns: 0, ownVetRefusals: 1, ownRefusedDead: 1 });
    expect(bmRef1.speechLines[0]!.startsWith(LEDGER_LIED_LINE)).toBe(true);
    expect(bmRef1.speechLines[0]).toContain('You killed your friend and teammate for nothing.');
    const bmRef3 = finalSpeechLines({ path: 'bad-mythic', seraStance: 'refuse', seraLived: false, deadVetNames: ['Tomas Greer', 'Jin-ho Park', 'Mara Vance'], ownVetSigns: 0, ownVetRefusals: 3, ownRefusedDead: 3 });
    expect(bmRef3.speechLines[0]).toContain('You killed your friend and teammates for nothing.');
    const bmRef0 = finalSpeechLines({ path: 'bad-mythic', seraStance: 'refuse', seraLived: false, deadVetNames: [], ownVetSigns: 0, ownVetRefusals: 3, ownRefusedDead: 0 });
    expect(bmRef0.speechLines[0]).toContain('You killed your friend for nothing.');
    const bmSeraLivedDead = finalSpeechLines({ path: 'bad-mythic', seraStance: 'refuse', seraLived: true, deadVetNames: ['Tomas Greer', 'Jin-ho Park'], ownVetSigns: 0, ownVetRefusals: 3, ownRefusedDead: 2 });
    expect(bmSeraLivedDead.speechLines[0]).toContain('You killed your teammates for nothing.');
    const bmSeraLivedNone = finalSpeechLines({ path: 'bad-mythic', seraStance: 'refuse', seraLived: true, deadVetNames: [], ownVetSigns: 0, ownVetRefusals: 3, ownRefusedDead: 0 });
    expect(bmSeraLivedNone.speechLines[0]).toContain('You left your friend and teammates to die for nothing.');

    // Epic path: absent on Sera shows LEDGER_LIED_LINE admission when ownVetSigns > 0, empty when 0; refuse on Sera returns book voice without "entertain me..."
    const epAbsent0 = finalSpeechLines({ path: 'epic', seraStance: 'absent', seraLived: true, deadVetNames: [], ownVetSigns: 0, ownVetRefusals: 0, ownRefusedDead: 0 });
    expect(epAbsent0).toEqual({ voice: 'book', bookAdmission: [], speechLines: [] });
    const epAbsent1 = finalSpeechLines({ path: 'epic', seraStance: 'absent', seraLived: true, deadVetNames: [], ownVetSigns: 1, ownVetRefusals: 0, ownRefusedDead: 0 });
    expect(epAbsent1).toEqual({ voice: 'book', bookAdmission: [LEDGER_LIED_LINE], speechLines: [] });
    const epRef = finalSpeechLines({ path: 'epic', seraStance: 'refuse', seraLived: true, deadVetNames: [], ownVetSigns: 1, ownVetRefusals: 0, ownRefusedDead: 0 });
    expect(epRef.voice).toBe('book');
    expect(epRef.speechLines[0]!.startsWith(LEDGER_LIED_LINE)).toBe(true);
    expect(epRef.speechLines[0]).toContain('You left your friend to die for nothing.');
    expect(epRef.speechLines[0]).not.toContain('entertain me');
  });

  test('Seven Names SVG, invoices, and helpers match canon and constants', () => {
    // Seven Names SVG has 7 nameless jagged glyphs and no text or invented names
    const svg = sevenGlyphsSvg();
    expect((svg.match(/data-ldg-glyph="/g) ?? []).length).toBe(7);
    expect(svg).not.toContain('<text');
    expect(svg).not.toContain('Vael');

    // Invoice line 2 for all four pages: bluff only, no extra clause
    expect(invoiceLines('greer')[1]).toBe('If you sign, you go 1,000,000 gold in debt.');
    expect(invoiceLines('park')[1]).toBe('If you sign, your level cap drops to 1 forever.');
    expect(invoiceLines('mara')[1]).toBe('If you sign, you are banned from every gate for life.');
    expect(invoiceLines('sera')[1]).toBe('If you sign, you lose your class forever.');
    expect(LEDGER_CHOICE_MS).toBe(45_000);
    expect(LEDGER_CHOICE_GRACE_MS).toBe(2_000);
    expect(LEDGER_HOLD_MS).toBe(1_000);
    expect(LEDGER_WARN_MS).toBe(15_000);
    expect(LEDGER_CRIT_MS).toBe(5_000);
    expect(formatChoiceTime(45_000)).toBe('0:45');
    expect(formatChoiceTime(15_001)).toBe('0:16');
    expect(formatChoiceTime(15_000)).toBe('0:15');
    expect(formatChoiceTime(5_000)).toBe('0:05');
    expect(formatChoiceTime(0)).toBe('0:00');
    expect(choiceTimeReadout(45_000)).toBe('Time left: 0:45');
    expect(ledgerChoiceStage(15_001)).toBe('normal');
    expect(ledgerChoiceStage(15_000)).toBe('warn');
    expect(ledgerChoiceStage(5_001)).toBe('warn');
    expect(ledgerChoiceStage(5_000)).toBe('crit');
    expect(ledgerChoiceStage(0)).toBe('crit');
    expect(wipeOutcomeLine('9')).toBe('Party wipe recorded. Cap stays at 9.');

    const flags = { greerSharedCover: true, parkChalkMarked: false, maraTeaShared: true, seraBondNamed: false, slabWedge: false };
    expect(pierVeteranLine('greer', true, flags)).toContain('porch rail');
    expect(pierVeteranLine('greer', false, flags)).toContain('did not walk back');
    expect(pierVeteranLine('mara', true, flags)).toContain('Hot tea');

    const p1Svg = clueSvgFor('greer', 'p1', 'Bring home the lantern');
    const p2Svg = clueSvgFor('greer', 'p2', 'Bring home the lantern');
    expect(p1Svg).toContain('SHARD A');
    expect(p1Svg).toContain('SHARD C');
    expect(p1Svg).not.toContain('SHARD B');
    expect(p2Svg).toContain('SHARD B');
    expect(p2Svg).toContain('SHARD C');
    expect(p2Svg).not.toContain('SHARD A');

    const summary = outcomeSummaryLine({
      hunterName: 'Aria',
      capLabel: 'none',
      goldDelta: 200,
      className: 'Dawnbringer',
      titleName: 'Zero Loss',
      wrongStamp: null,
    });
    expect(summary).toContain('Cap is none');
    expect(summary).toContain('200 gold');
    expect(summary).toContain('Dawnbringer');
    expect(summary).toContain('Zero Loss');

    expect(refusalPayoutLine('park')).toContain('+125 gold');
    expect(refusalPayoutLine('park')).toContain("Salvager's Eye");

    const pool = statFitOfferPool('good-mythic', { str: 20, vit: 20 }, { registryId: 'reg', held: {} });
    expect(pool.length).toBe(2);
    expect(pool[0]).toBe('Dreadnought');
  });

  test('threat-page timer: deadline guard, both-timeout equals refuse except via/log, Sign+timeout, Sera timeout, Undo resets deadline, and legacy save parse', () => {
    const t0 = Date.parse(AT);
    const iso = (offsetMs: number) => new Date(t0 + offsetMs).toISOString();

    // 1. Timeout refuses before CHOICE + GRACE, succeeds at CHOICE + GRACE
    const g1 = gmSaveWithTwoLocalHunters();
    let s1 = startLedger(g1.save, { at: AT, room: null, R: RULES, seats: [{ key: g1.h1, name: 'Aria' }, { key: g1.h2, name: 'Bram' }] }).save;
    s1 = sealHall(s1, { at: AT, R: RULES }) as Save;
    expect(ledgerChoiceDueMs(s1.ledger!.pages[0])).toBeNull();
    s1 = ledgerRuleReading(s1, { ruling: 'holds', at: iso(0), R: RULES }) as Save;
    expect(s1.ledger!.pages[0].verdictAt).toBe(iso(0));
    expect(ledgerChoiceDueMs(s1.ledger!.pages[0])).toBe(t0 + LEDGER_CHOICE_MS + LEDGER_CHOICE_GRACE_MS);
    expect(ledgerChoiceLeftMs(s1.ledger!.pages[0], t0 + 10_000)).toBe(35_000);

    expect(ledgerTimeout(s1, { at: iso(LEDGER_CHOICE_MS), today: TODAY, R: RULES })).toEqual({ ok: false, why: 'not-due' });
    expect(ledgerTimeout(s1, { at: iso(LEDGER_CHOICE_MS + LEDGER_CHOICE_GRACE_MS - 1), today: TODAY, R: RULES })).toEqual({ ok: false, why: 'not-due' });

    // 2. Undo then Holds gives a brand new deadline
    const undone = ledgerUndo(s1) as Save;
    expect(undone.ledger!.pages[0].state).toBe('reading');
    expect(undone.ledger!.pages[0].verdictAt).toBeNull();
    const reheld = ledgerRuleReading(undone, { ruling: 'holds', at: iso(10_000), R: RULES }) as Save;
    expect(reheld.ledger!.pages[0].verdictAt).toBe(iso(10_000));
    expect(ledgerChoiceDueMs(reheld.ledger!.pages[0])).toBe(t0 + 10_000 + LEDGER_CHOICE_MS + LEDGER_CHOICE_GRACE_MS);

    // 3. Timeout by both seats equals both refusing except `via` and the session log
    const timedOutBoth = ledgerTimeout(s1, { at: iso(LEDGER_CHOICE_MS + LEDGER_CHOICE_GRACE_MS), today: TODAY, R: RULES }) as Save;
    let refusedBoth = ledgerRecordStance(s1, { at: iso(LEDGER_CHOICE_MS + LEDGER_CHOICE_GRACE_MS), today: TODAY, R: RULES, hunterKey: g1.h1, stance: 'refuse', via: 'book' }) as Save;
    refusedBoth = ledgerRecordStance(refusedBoth, { at: iso(LEDGER_CHOICE_MS + LEDGER_CHOICE_GRACE_MS), today: TODAY, R: RULES, hunterKey: g1.h2, stance: 'refuse', via: 'book' }) as Save;

    expect(timedOutBoth.ledger!.pages[0].outcome).toBe('refused');
    expect(timedOutBoth.ledger!.pages[0].outcome).toBe(refusedBoth.ledger!.pages[0].outcome);
    expect(timedOutBoth.ledger!.pages[0].stoneMarks).toEqual(refusedBoth.ledger!.pages[0].stoneMarks);
    expect(timedOutBoth.ledger!.pages[0].stances[g1.h1]!.stance).toBe('refuse');
    expect(timedOutBoth.ledger!.pages[0].stances[g1.h1]!.via).toBe('timeout');
    expect(timedOutBoth.ledger!.pages[0].stances[g1.h2]!.via).toBe('timeout');
    expect(timedOutBoth.hunters.find(h => h.id === g1.h1)!.gold).toBe(refusedBoth.hunters.find(h => h.id === g1.h1)!.gold);
    expect(timedOutBoth.hunters.find(h => h.id === g1.h2)!.gold).toBe(refusedBoth.hunters.find(h => h.id === g1.h2)!.gold);
    expect(timedOutBoth.log[0]!.text).toContain(LEDGER_WORDS.gmTimedOutTag);
    expect(refusedBoth.log[0]!.text).not.toContain(LEDGER_WORDS.gmTimedOutTag);

    // Auto-open: Greer settling after Holds opened Park in reading in the same write
    expect(timedOutBoth.ledger!.currentPage).toBe(1);
    expect(timedOutBoth.ledger!.pages[1].state).toBe('reading');

    // 4. Sign plus timeout saves the veteran and both hunters stay completely unchanged
    const g2 = gmSaveWithTwoLocalHunters();
    const beforeG2Hunters = structuredClone(g2.save.hunters);
    let s2 = startLedger(g2.save, { at: AT, room: null, R: RULES, seats: [{ key: g2.h1, name: 'Aria' }, { key: g2.h2, name: 'Bram' }] }).save;
    s2 = recordForm14B(s2, { key: g2.h1, name: 'Aria', promise: 'P1', beneficiary: 'B1', keepsake: 'Silver Locket' }) as Save;
    s2 = recordForm14B(s2, { key: g2.h2, name: 'Bram', promise: 'P2', beneficiary: 'B2', keepsake: 'Brass Compass' }) as Save;
    s2 = sealHall(s2, { at: AT, R: RULES }) as Save;
    s2 = ledgerRuleReading(s2, { ruling: 'holds', at: iso(0), R: RULES }) as Save;
    s2 = ledgerRecordStance(s2, { at: iso(5_000), today: TODAY, R: RULES, hunterKey: g2.h1, stance: 'sign', via: 'book' }) as Save;
    s2 = ledgerTimeout(s2, { at: iso(LEDGER_CHOICE_MS + LEDGER_CHOICE_GRACE_MS), today: TODAY, R: RULES }) as Save;
    expect(s2.ledger!.pages[0].outcome).toBe('saved');
    expect(s2.ledger!.pages[0].stances[g2.h1]!.stance).toBe('sign');
    expect(s2.ledger!.pages[0].stances[g2.h2]).toMatchObject({ stance: 'refuse', via: 'timeout' });
    expect(s2.ledger!.pages[0].stoneMarks[g2.h1]).toBe('signed');
    expect(s2.ledger!.pages[0].stoneMarks[g2.h2]).toBe('said-no');
    expect(s2.hunters).toEqual(beforeG2Hunters);

    // 5. Sera timeout reaches dark with the exact bad-voice line "I lied, you would have lost nothing."
    const g3 = gmSaveWithTwoLocalHunters();
    let s3 = startLedger(g3.save, { at: AT, room: null, R: RULES, seats: [{ key: g3.h1, name: 'Aria' }, { key: g3.h2, name: 'Bram' }] }).save;
    s3 = sealHall(s3, { at: AT, R: RULES }) as Save;
    for (let i = 0; i < 3; i++) {
      s3 = ledgerRuleReading(s3, { ruling: 'holds', at: iso(i * 100_000), R: RULES }) as Save;
      s3 = ledgerTimeout(s3, { at: iso(i * 100_000 + LEDGER_CHOICE_MS + LEDGER_CHOICE_GRACE_MS), today: TODAY, R: RULES }) as Save;
    }
    // After Mara (i === 2) settles, Sera MUST stay pending with no clock until GM taps Open next page!
    expect(s3.ledger!.currentPage).toBe(2);
    expect(s3.ledger!.pages[2].state).toBe('resolved');
    expect(s3.ledger!.pages[3].state).toBe('pending');
    expect(s3.ledger!.pages[3].verdictAt).toBeNull();

    const seraOpenMs = 400_000;
    s3 = ledgerNextPage(s3, { at: iso(seraOpenMs), R: RULES }) as Save;
    expect(s3.ledger!.currentPage).toBe(3);
    expect(s3.ledger!.pages[3].state).toBe('verdict');
    expect(s3.ledger!.pages[3].verdictAt).toBe(iso(seraOpenMs));
    s3 = ledgerTimeout(s3, { at: iso(seraOpenMs + LEDGER_CHOICE_MS + LEDGER_CHOICE_GRACE_MS), today: TODAY, R: RULES }) as Save;
    expect(s3.ledger!.phase).toBe('dark');
    expect(s3.ledger!.pages[3].stoneMarks[g3.h1]).toBe('walked-away');
    expect(s3.ledger!.verdicts[g3.h1]!.speechLines[0]).toContain('I lied, you would have lost nothing.');

    // 6. Legacy save with lineStep/lineHeld, missing verdictAt, paid, struckLines, and retired ledger-burden parses cleanly
    const rawObj = JSON.parse(JSON.stringify(s1)) as Record<string, unknown>;
    const rawLedger = rawObj.ledger as { pages: Record<string, unknown>[]; verdicts: Record<string, Record<string, unknown>> };
    rawLedger.pages[0] = {
      ...rawLedger.pages[0],
      lineStep: 4,
      lineHeld: true,
      paid: { [g1.h1]: { page: 'greer', keepsakeName: 'Silver Locket' } },
    };
    delete rawLedger.pages[0]!.verdictAt;
    rawLedger.verdicts = {
      [g1.h1]: {
        hunterKey: g1.h1,
        hunterName: 'Aria',
        path: 'good-mythic',
        title: 'Zero Loss',
        wrongStamp: null,
        struckLines: ['Old struck line'],
        speechVoice: 'good',
        bookAdmission: [LEDGER_LIED_LINE, 'Sera Lin is alive.'],
        speechLines: ['You are good people.'],
        offerPool: ['Dawnbringer'],
        offered: false,
        titleGranted: false,
      },
    };
    const rawHunters = rawObj.hunters as Array<{ conditions: unknown[] }>;
    const six = (value: number) => Array.from({ length: 6 }, () => ({ kind: 'number', value }));
    rawHunters[0]!.conditions = [
      {
        key: 'ledger-burden',
        def: { label: 'Retired burden', desc: 'Old', ops: [{ op: 'stat', key: 'dis', amount: six(-4) }] },
        source: { id: null, tier: 0 },
        rounds: null,
      },
      {
        key: 'custom-focus',
        def: { label: 'Focus', desc: 'Stays', ops: [{ op: 'stat', key: 'dis', amount: six(1) }] },
        source: { id: null, tier: 0 },
        rounds: null,
      },
    ];
    const loadTime = iso(999_000);
    const parsed = parseSave(JSON.stringify(rawObj), {
      now: new Date(loadTime),
      newDeviceId: () => GM_DEV,
      newDeviceToken: () => 't'.repeat(32),
    });
    expect(parsed.kind).toBe('save');
    if (parsed.kind === 'save') {
      const p0 = parsed.save.ledger!.pages[0];
      expect(p0.state).toBe('verdict');
      expect(p0.verdictAt).toBe(loadTime);
      expect('lineStep' in p0).toBe(false);
      expect('lineHeld' in p0).toBe(false);
      expect('paid' in p0).toBe(false);
      expect('struckLines' in parsed.save.ledger!.verdicts[g1.h1]!).toBe(false);
      const condKeys = parsed.save.hunters[0]!.conditions.map(c => c.key);
      expect(condKeys).toEqual(['custom-focus']);
    }

    // 7. Legacy room doc with liens/struckLines still reads; ledgerToll event is rejected; outbox drops toll and keeps neighbour
    const legacyDoc = {
      ...ledgerDocOf(s3, AT),
      liens: [{ hunterKey: P1_KEY, page: 'greer', personName: 'Tomas Greer', bluffText: '1,000,000 gold in debt', dueText: 'Due when the hall opens.' }],
      verdicts: [{
        hunterKey: P1_KEY,
        wrongStamp: null,
        title: null,
        struckLines: ['Old struck line'],
        speechVoice: 'book',
        bookAdmission: [],
        speechLines: [LEDGER_LIED_LINE],
      }],
    };
    const readLegacyDoc = DOCS.ledger(legacyDoc);
    expect(readLegacyDoc && readLegacyDoc.active).toBe(true);
    if (readLegacyDoc && readLegacyDoc.active) {
      expect('liens' in readLegacyDoc).toBe(false);
      expect('struckLines' in readLegacyDoc.verdicts[0]!).toBe(false);
    }

    expect(parseEvent('ledgerToll', { eid: 'e1-abc', to: [P1_KEY], page: 'greer', promise: '' })).toBeNull();
    const keepEv = newEvent('ledgerStance', { by: P1_KEY, name: 'Aria', ledgerId: 'ldg1-abc', page: 'greer', stance: 'sign' }, STAMP)!;
    const cleanedBox = parseOutbox([
      { id: 'e-toll', room: ROOM, at: 'queued', key: null, letter: { kind: 'event', event: { type: 'ledgerToll', payload: { eid: 'e-toll', to: [P1_KEY], page: 'greer', promise: '' } } } },
      { id: keepEv.payload.eid, room: ROOM, at: 'queued', key: null, letter: { kind: 'event', event: keepEv } },
    ]);
    expect(cleanedBox.length).toBe(1);
    expect(cleanedBox[0]!.letter.kind === 'event' && cleanedBox[0]!.letter.event.type).toBe('ledgerStance');
  });

  test('six-seat dark room doc stays under a quarter of DOC_MAX', () => {
    const seats = Array.from({ length: 6 }, (_, i) => ({
      key: sheetKeyOf(parseDeviceId(`d-seat${i + 1}`)!, saveId('h', i + 1)),
      name: `Hunter ${i + 1}`,
    }));
    let s = startLedger(gmRoomSave(), { at: AT, room: ROOM, R: RULES, seats }).save;
    for (const seat of seats) {
      s = recordForm14B(s, {
        key: seat.key,
        name: seat.name,
        promise: 'Keep the harbor lantern lit until every crew member returns to shore',
        beneficiary: 'Family trust at Tidewall Harbor',
        keepsake: 'Engraved silver compass',
      }) as Save;
    }
    s = sealHall(s, { at: AT, R: RULES }) as Save;
    for (let i = 0; i < 3; i++) {
      s = ledgerRuleReading(s, { ruling: 'holds', at: AT, R: RULES }) as Save;
      for (const seat of seats) {
        s = ledgerRecordStance(s, { at: AT, today: TODAY, R: RULES, room: ROOM, stamp: STAMP, hunterKey: seat.key, stance: 'sign' }) as Save;
      }
      if (i === 2) s = ledgerNextPage(s, { at: AT, R: RULES }) as Save;
    }
    for (const seat of seats) {
      s = ledgerRecordStance(s, { at: AT, today: TODAY, R: RULES, room: ROOM, stamp: STAMP, hunterKey: seat.key, stance: 'sign' }) as Save;
    }
    expect(s.ledger!.phase).toBe('dark');
    const doc = DOCS.ledger(ledgerDocOf(s, AT));
    expect(doc && doc.active).toBe(true);
    expect(JSON.stringify(doc).length).toBeLessThan(DOC_MAX / 4);
  });

  test('room doc isolation, auto-open one-page-back settled/timeout flag, and Mara->Sera wait doc', () => {
    const t0 = Date.parse(AT);
    const iso = (offsetMs: number) => new Date(t0 + offsetMs).toISOString();
    const base = (): Save => {
      let s = startLedger(gmRoomSave(), {
        at: AT,
        room: ROOM,
        R: RULES,
        seats: [
          { key: P1_KEY, name: 'Aria' },
          { key: P2_KEY, name: 'Bram' },
        ],
      }).save;
      s = sealHall(s, { at: AT, R: RULES }) as Save;
      return ledgerRuleReading(s, { ruling: 'holds', at: iso(0), R: RULES }) as Save;
    };

    // Partner's doc while deciding is identical whether P1 signed, refused, or timed out (or not yet chosen)
    const sNone = base();
    const sP1Sign = ledgerRecordStance(base(), { at: iso(5_000), today: TODAY, R: RULES, room: ROOM, stamp: STAMP, hunterKey: P1_KEY, stance: 'sign', via: 'book' }) as Save;
    const sP1Refuse = ledgerRecordStance(base(), { at: iso(5_000), today: TODAY, R: RULES, room: ROOM, stamp: STAMP, hunterKey: P1_KEY, stance: 'refuse', via: 'book' }) as Save;
    const sP1Timeout = ledgerRecordStance(base(), { at: iso(5_000), today: TODAY, R: RULES, room: ROOM, stamp: STAMP, hunterKey: P1_KEY, stance: 'refuse', via: 'timeout' }) as Save;

    const p2Of = (s: Save) => ledgerFor(DOCS.ledger(ledgerDocOf(s, iso(10_000)))!, { kind: 'phone', device: P2_DEV });
    const dNone = p2Of(sNone);
    expect(p2Of(sP1Sign)).toEqual(dNone);
    expect(p2Of(sP1Refuse)).toEqual(dNone);
    expect(p2Of(sP1Timeout)).toEqual(dNone);
    expect(dNone && dNone.active && dNone.choiceLeftMs).toBe(35_000);
    expect(dNone && dNone.active && dNone.next).toEqual({ pageId: 'park', deathVariant: 'default' });

    // After Greer settles via Sign (P1) + Timeout (P2), Greer auto-opens Park in reading;
    // `settled` and own-seat `timedOutPage` read one page back (Greer), and P1 does NOT see P2's timeout flag!
    const sSettled = ledgerTimeout(sP1Sign, { at: iso(LEDGER_CHOICE_MS + LEDGER_CHOICE_GRACE_MS), today: TODAY, R: RULES, room: ROOM, stamp: STAMP }) as Save;
    expect(sSettled.ledger!.currentPage).toBe(1);
    expect(sSettled.ledger!.pages[1].state).toBe('reading');
    const docAfterAuto = DOCS.ledger(ledgerDocOf(sSettled, iso(50_000)))!;
    const p1After = ledgerFor(docAfterAuto, { kind: 'phone', device: P1_DEV })!;
    const p2After = ledgerFor(docAfterAuto, { kind: 'phone', device: P2_DEV })!;
    if (p1After.active && p2After.active) {
      expect(p1After.pageId).toBe('park');
      expect(p1After.pageState).toBe('reading');
      expect(p1After.choiceLeftMs).toBeNull();
      expect(p1After.settled?.pageId).toBe('greer');
      expect(p1After.settled?.stoneRows).toEqual([
        { name: 'Aria', mark: 'signed' },
        { name: 'Bram', mark: 'said-no' },
      ]);
      expect(p1After.seats[0]!.timedOutPage).toBeNull();
      expect(p2After.seats[0]!.timedOutPage).toBe('greer');
    }

    // Partner's doc after Greer settles is identical whether P1 refused or P1 timed out
    const sRefuseAll = ledgerRecordStance(sP1Refuse, { at: iso(LEDGER_CHOICE_MS + LEDGER_CHOICE_GRACE_MS), today: TODAY, R: RULES, room: ROOM, stamp: STAMP, hunterKey: P2_KEY, stance: 'sign', via: 'book' }) as Save;
    const sTimeoutP1 = ledgerRecordStance(sP1Timeout, { at: iso(LEDGER_CHOICE_MS + LEDGER_CHOICE_GRACE_MS), today: TODAY, R: RULES, room: ROOM, stamp: STAMP, hunterKey: P2_KEY, stance: 'sign', via: 'book' }) as Save;
    expect(p2Of(sRefuseAll)).toEqual(p2Of(sTimeoutP1));

    // Advance Park (Holds -> auto-opens Mara) and Mara (Holds -> stays resolved with `next: sera` and no clock until Open next page)
    let s = sSettled;
    s = ledgerRuleReading(s, { ruling: 'holds', at: iso(60_000), R: RULES }) as Save;
    s = ledgerRecordStance(s, { at: iso(65_000), today: TODAY, R: RULES, room: ROOM, stamp: { ...STAMP, now: t0 + 65_000 }, hunterKey: P1_KEY, stance: 'sign' }) as Save;
    s = ledgerRecordStance(s, { at: iso(66_000), today: TODAY, R: RULES, room: ROOM, stamp: { ...STAMP, now: t0 + 66_000 }, hunterKey: P2_KEY, stance: 'sign' }) as Save;
    expect(s.ledger!.currentPage).toBe(2);
    expect(s.ledger!.pages[2].state).toBe('reading');
    s = ledgerRuleReading(s, { ruling: 'holds', at: iso(120_000), R: RULES }) as Save;
    s = ledgerRecordStance(s, { at: iso(125_000), today: TODAY, R: RULES, room: ROOM, stamp: { ...STAMP, now: t0 + 125_000 }, hunterKey: P1_KEY, stance: 'sign' }) as Save;
    s = ledgerRecordStance(s, { at: iso(126_000), today: TODAY, R: RULES, room: ROOM, stamp: { ...STAMP, now: t0 + 126_000 }, hunterKey: P2_KEY, stance: 'sign' }) as Save;
    expect(s.ledger!.currentPage).toBe(2);
    expect(s.ledger!.pages[2].state).toBe('resolved');
    const maraWaitDoc = DOCS.ledger(ledgerDocOf(s, iso(130_000)))!;
    expect(maraWaitDoc.active).toBe(true);
    if (maraWaitDoc.active) {
      expect(maraWaitDoc.choiceLeftMs).toBeNull();
      expect(maraWaitDoc.next).toEqual({ pageId: 'sera', deathVariant: 'default' });
      expect(maraWaitDoc.settled?.pageId).toBe('mara');
    }
    // Tapping Open next page starts Sera's 45 s timer
    s = ledgerNextPage(s, { at: iso(140_000), R: RULES }) as Save;
    const seraDoc = DOCS.ledger(ledgerDocOf(s, iso(140_000)))!;
    expect(seraDoc.active && seraDoc.pageId === 'sera' && seraDoc.pageState === 'verdict' && seraDoc.choiceLeftMs === LEDGER_CHOICE_MS).toBe(true);
  });

  test('copy pins: Mission 1 label, verbatim bad-voice line, no "almost nothing", no dropped reading-wait line, and number builders', async () => {
    const ledgerCopySrc = await Bun.file('src/core/ledger-copy.ts').text();
    const ledgerStripSrc = await Bun.file('src/core/ledger-strip.ts').text();
    const ledgerHooksSrc = await Bun.file('src/core/ledger-hooks.ts').text();
    const ledgerViewSrc = await Bun.file('src/views/ledger.js').text();
    const gmDocSrc = await Bun.file('docs/gm/ledger.md').text();

    expect(LEDGER_WORDS.gmSectionTitle).toBe('The Ledger (Mission 1)');
    expect(gmDocSrc).toContain('Mission 1');

    const badSpeech = finalSpeechLines({ path: 'bad-mythic', seraStance: 'refuse', seraLived: false, deadVetNames: ['Tomas Greer'], ownVetSigns: 0, ownVetRefusals: 1, ownRefusedDead: 1 });
    expect(badSpeech.speechLines[0]).toContain(LEDGER_LIED_LINE);

    expect(ledgerCopySrc.toLowerCase()).not.toContain('almost nothing');
    expect(ledgerStripSrc.toLowerCase()).not.toContain('almost nothing');
    expect(ledgerHooksSrc.toLowerCase()).not.toContain('almost nothing');
    expect(gmDocSrc.toLowerCase()).not.toContain('almost nothing');
    expect(ledgerCopySrc).not.toContain('Wait for the GM to open the reading.');
    expect(ledgerViewSrc).not.toContain('Wait for the GM to open the reading.');
    for (const src of [ledgerCopySrc, ledgerStripSrc, ledgerHooksSrc, ledgerViewSrc, gmDocSrc]) {
      expect(src).not.toContain('Binding Promise');
      expect(src).not.toContain('Ledger Burden');
      expect(src).not.toMatch(/\blien/i);
      expect(src).not.toMatch(/real (Save )?price/i);
    }

    expect(choiceTimeoutLine('greer')).toBe('No choice before 0:00 counts as Refuse.');
    expect(choiceTimeoutLine('sera')).toBe('No choice before 0:00 counts as Close the book.');
    expect(holdCueLine(LEDGER_HOLD_MS)).toBe('Press and hold for 1 second to choose.');
    expect(holdCueLine(2_000)).toBe('Press and hold for 2 seconds to choose.');
    expect(gmHoldCueLine(LEDGER_HOLD_MS)).toBe('Press and hold proxy or walkaway buttons for 1 second.');
    expect(timeoutReceiptLine('greer')).toBe('Time ran out on Tomas Greer. Recorded as Refuse. No crystal used.');
    expect(timeoutReceiptLine('sera')).toBe('Time ran out on Sera Lin. Recorded as Close the book. No crystal used.');
    expect(pendingResultsLine('greer')).toBe('Results for Tomas Greer release once every hunter chooses.');
    expect(gmVerdictHelperLine('greer', LEDGER_CHOICE_MS, LEDGER_HOLD_MS)).toContain('45-second timer running.');
    expect(gmVerdictHelperLine('sera', LEDGER_CHOICE_MS, LEDGER_HOLD_MS)).toContain('Close the book.');
    expect(gmMaraSettledCue(LEDGER_CHOICE_MS)).toBe('Tap Open next page when you are ready to open Sera Lin\'s offer and start her 45-second timer.');
    expect(gmMaraSettledCue(LEDGER_CHOICE_MS)).not.toContain('Binding Promise');
    expect(LEDGER_WORDS.waitGmOffer).toBe('Wait for the GM to open the offer.');
    expect(LEDGER_WORDS.seraWaitSealed).toBe('Your choice is sealed. Wait until every hunter finishes.');
    expect(LEDGER_WORDS.seraWaitTimedOut).toBe('Wait until every hunter finishes.');
  });

  test('view tryTimeout refuses to fire a room run timeout while alone, non-GM, in another room, or before the poll guard, and pays remote refusers once seated in that room', () => {
    const OTHER_ROOM = parseRoomCode('WXYZ99')!;
    const openedAt = new Date(Date.now() - LEDGER_CHOICE_MS - LEDGER_CHOICE_GRACE_MS - 10_000).toISOString();

    const makeOverdueRoomSave = (): Save => {
      let s = gmRoomSave();
      s = startLedger(s, {
        at: openedAt,
        room: ROOM,
        R: RULES,
        seats: [
          { key: P1_KEY, name: 'Aria' },
          { key: P2_KEY, name: 'Bram' },
        ],
      }).save;
      s = sealHall(s, { at: openedAt, R: RULES }) as Save;
      s = ledgerRuleReading(s, { ruling: 'holds', method: 'known', at: openedAt, R: RULES }) as Save;
      return s;
    };

    const makeHarness = (initialSave: Save, opts: { seat: Seat; isGM: boolean; room: typeof ROOM | null; polledAt: number | null }) => {
      let save = initialSave;
      let seat = opts.seat;
      let isGM = opts.isGM;
      let room = opts.room;
      let polledAt = opts.polledAt;
      let applyCalls = 0;
      let flushes = 0;
      const listeners = new Map<string, Array<() => void>>();

      const app = {
        store: {
          get: () => save,
          device: () => ({ read: () => null, write: () => {} }),
          apply: (_why: string, fn: (s: Save) => Save | ReturnType<typeof ledgerTimeout>) => {
            applyCalls++;
            const res = fn(save);
            if (isRefused(res)) return { ok: false, why: res.why };
            save = res;
            return { ok: true, save };
          },
        },
        ui: {
          css: () => {},
          esc: (x: unknown) => String(x ?? ''),
          wrote: (_tag: string, w: { ok: boolean }) => w.ok,
          toast: () => {},
        },
        rules: () => RULES,
        isGM: () => isGM,
        seat: () => seat,
        redraw: () => {},
        registerPanel: () => {},
        on: (ev: string, fn: () => void) => {
          const list = listeners.get(ev) ?? [];
          list.push(fn);
          listeners.set(ev, list);
        },
        api: {
          sync: {
            room: () => room,
            lastPollStartedAt: () => polledAt,
            remoteSheets: () => [],
            stamp: () => ({ device: GM_DEV, now: Date.now(), rand: 0.25 }),
            flush: () => { flushes++; },
          },
        },
      };

      return {
        app: app as unknown as App,
        save: () => save,
        applyCalls: () => applyCalls,
        flushes: () => flushes,
        setState: (next: { seat?: Seat; isGM?: boolean; room?: typeof ROOM | null; polledAt?: number | null }) => {
          if (next.seat !== undefined) seat = next.seat;
          if (next.isGM !== undefined) isGM = next.isGM;
          if (next.room !== undefined) room = next.room;
          if (next.polledAt !== undefined) polledAt = next.polledAt;
        },
        emit: (ev: string) => {
          for (const fn of listeners.get(ev) ?? []) fn();
        },
      };
    };

    const prevDoc = globalThis.document;
    (globalThis as unknown as { document: unknown }).document = {
      visibilityState: 'visible',
      addEventListener: () => {},
    };
    try {
      // 1. Room run: GM dropped out of room -> seat is alone, sync.room() is null. Must NOT settle or drop payouts.
      const roomSave = makeOverdueRoomSave();
      const dueMs = ledgerChoiceDueMs(roomSave.ledger!.pages[0])!;
      const h = makeHarness(roomSave, { seat: 'alone', isGM: true, room: null, polledAt: null });
      registerLedgerView(h.app);
      expect(h.applyCalls()).toBe(0);
      expect(h.save().ledger!.pages[0].state).toBe('verdict');
      expect(h.save().ledger!.currentPage).toBe(0);

      // Re-firing change while alone still refuses to write.
      h.emit('change');
      expect(h.applyCalls()).toBe(0);
      expect(h.save().ledger!.pages[0].state).toBe('verdict');

      // Non-GM seat (player) in that room must NOT write.
      h.setState({ seat: 'player', isGM: false, room: ROOM, polledAt: dueMs + 1_000 });
      h.emit('change');
      expect(h.applyCalls()).toBe(0);
      expect(h.save().ledger!.pages[0].state).toBe('verdict');

      // Seated as GM in a different room must NOT write.
      h.setState({ seat: 'gm', isGM: true, room: OTHER_ROOM, polledAt: dueMs + 1_000 });
      h.emit('sync:docs');
      expect(h.applyCalls()).toBe(0);
      expect(h.save().ledger!.pages[0].state).toBe('verdict');

      // Seated back as GM in ROOM, before poll guard (null or < dueMs), must NOT write.
      h.setState({ seat: 'gm', isGM: true, room: ROOM, polledAt: null });
      h.emit('sync:docs');
      expect(h.applyCalls()).toBe(0);
      h.setState({ polledAt: dueMs - 1 });
      h.emit('sync:docs');
      expect(h.applyCalls()).toBe(0);
      expect(h.save().ledger!.pages[0].state).toBe('verdict');

      // Seated as GM in ROOM and past poll guard: writes timeout, settles Greer, auto-opens Park, queues remote awards.
      h.setState({ polledAt: dueMs });
      h.emit('sync:docs');
      expect(h.applyCalls()).toBe(1);
      expect(h.flushes()).toBe(1);
      expect(h.save().ledger!.pages[0].state).toBe('resolved');
      expect(h.save().ledger!.pages[0].outcome).toBe('refused');
      expect(h.save().ledger!.pages[0].stances[P1_KEY]?.via).toBe('timeout');
      expect(h.save().ledger!.pages[0].stances[P2_KEY]?.via).toBe('timeout');
      expect(h.save().ledger!.currentPage).toBe(1);
      expect(h.save().ledger!.pages[1].state).toBe('reading');
      const awards = (h.save().settings.sync.outbox ?? []).flatMap(e => (e.letter.kind === 'event' && e.letter.event.type === 'award' ? [e.letter.event] : []));
      expect(awards.length).toBe(2);
      expect(awards.map(a => a.payload.to[0]).sort()).toEqual([P1_KEY, P2_KEY].sort());

      // 2. Alone run (run.room === null): GM alone past deadline writes immediately with no poll guard.
      const localBase = gmSaveWithTwoLocalHunters();
      let aloneSave = startLedger(localBase.save, {
        at: openedAt,
        room: null,
        R: RULES,
        seats: [
          { key: localBase.h1, name: 'Aria' },
          { key: localBase.h2, name: 'Bram' },
        ],
      }).save;
      aloneSave = sealHall(aloneSave, { at: openedAt, R: RULES }) as Save;
      aloneSave = ledgerRuleReading(aloneSave, { ruling: 'holds', method: 'known', at: openedAt, R: RULES }) as Save;
      const aloneHarness = makeHarness(aloneSave, { seat: 'alone', isGM: true, room: null, polledAt: null });
      registerLedgerView(aloneHarness.app);
      expect(aloneHarness.applyCalls()).toBe(1);
      expect(aloneHarness.save().ledger!.pages[0].state).toBe('resolved');
      expect(aloneHarness.save().ledger!.pages[0].outcome).toBe('refused');
      expect(aloneHarness.save().ledger!.currentPage).toBe(1);
      expect(aloneHarness.save().hunters.find(x => x.id === localBase.h1)!.gold).toBeGreaterThan(0);
      expect(aloneHarness.save().hunters.find(x => x.id === localBase.h2)!.gold).toBeGreaterThan(0);
    } finally {
      (globalThis as unknown as { document: unknown }).document = prevDoc;
    }
  });

  test('solo play (1 seated human): every pathOf step stays reachable, sentinels stay min(2, deadVetNames.length), no partner bailout, and solo copy is singular', () => {
    const soloBase = (): { save: Save; h1: HunterId } => {
      let s = newSave(GM_DEV);
      s = { ...s, settings: { ...s.settings, mode: 'gm', sync: { ...s.settings.sync, room: null } } };
      const c1 = createHunter(s, 'Aria', RULES, new Date(AT));
      s = {
        ...c1.save,
        hunters: c1.save.hunters.map(h => (h.id === c1.hunter.id ? setCapDisplay({ ...h, stats: { ...h.stats, str: 16, vit: 14 } }, 'E') : h)),
      };
      return { save: s, h1: c1.hunter.id };
    };

    type SoloPlan =
      | { readonly read: 'fails' }
      | { readonly read: 'holds'; readonly p1: LedgerStance; readonly method?: 'known' | 'other' };

    const runSolo = (
      plan: readonly [SoloPlan, SoloPlan, SoloPlan, LedgerStance],
      opts: { readonly room?: typeof ROOM | null } = {},
    ): { save: Save; key: string } => {
      const room = opts.room ?? null;
      const g = soloBase();
      const key = room ? P1_KEY : g.h1;
      let s = startLedger(room ? gmRoomSave() : g.save, {
        at: AT,
        room,
        R: RULES,
        seats: [{ key, name: 'Aria' }],
      }).save;
      s = recordForm14B(s, { key, name: 'Aria', promise: 'Harbor lantern', beneficiary: 'Hana', keepsake: 'Locket' }) as Save;
      s = sealHall(s, { at: AT, R: RULES }) as Save;
      const ctx = (stepIdx: number) => ({
        at: AT,
        today: TODAY,
        R: RULES,
        room,
        stamp: room ? { ...STAMP, now: STAMP.now + stepIdx * 100, seq: stepIdx } : null,
      });
      for (let i = 0; i < 3; i++) {
        const p = plan[i] as SoloPlan;
        if (p.read === 'fails') {
          s = ledgerRuleReading(s, { ruling: 'fails', at: AT, R: RULES }) as Save;
          s = ledgerNextPage(s, { at: AT, R: RULES }) as Save;
        } else {
          s = ledgerRuleReading(s, { ruling: 'holds', method: p.method ?? 'known', at: AT, R: RULES }) as Save;
          s = ledgerRecordStance(s, { ...ctx(i + 1), hunterKey: key, stance: p.p1 }) as Save;
          if (i === 2) s = ledgerNextPage(s, { at: AT, R: RULES }) as Save;
        }
      }
      s = ledgerRecordStance(s, { ...ctx(10), hunterKey: key, stance: plan[3] }) as Save;
      return { save: s, key };
    };

    // 1. Good Mythic + Zero Loss + kneel + singular good speech + singular pier lines
    const allSave = runSolo([
      { read: 'holds', p1: 'sign' },
      { read: 'holds', p1: 'sign' },
      { read: 'holds', p1: 'sign' },
      'sign',
    ], { room: ROOM });
    expect(allSave.save.ledger!.phase).toBe('dark');
    expect(pathOf(allSave.save.ledger!, allSave.key)).toMatchObject({ path: 'good-mythic', title: 'Zero Loss', wrongStamp: null });
    expect(partyEndingOf(allSave.save.ledger!)).toMatchObject({ kneel: true, honorGuard: false, sentinels: 0, seraLight: 'gold' });
    const goodSpeech = allSave.save.ledger!.verdicts[allSave.key]!.speechLines[0]!;
    expect(goodSpeech).toContain('You are a good person.');
    expect(goodSpeech).toContain('Humanity needs a champion like you');
    expect(goodSpeech).not.toContain('You are good people');
    expect(goodSpeech).not.toContain('I lied');

    const soloPier = ledgerLeaveDark(allSave.save, { at: AT, R: RULES }) as Save;
    const soloPierDoc = ledgerDocOf(soloPier, AT);
    expect(soloPierDoc.active).toBe(true);
    if (soloPierDoc.active) {
      expect(soloPierDoc.seats[0]!.shardMode).toBe('all');
      expect(soloPierDoc.pierLines.find(p => p.veteranId === 'greer')!.line).toContain('That means I owe you.');
      expect(soloPierDoc.pierLines.find(p => p.veteranId === 'park')!.line).toContain('because of you. Keep these.');
    }

    // 2. Good Mythic + YOU GOT 2 WRONG + sentinels stay min(2, 2) = 2
    const blunderGood = runSolo([
      { read: 'fails' },
      { read: 'fails' },
      { read: 'holds', p1: 'sign' },
      'sign',
    ]);
    expect(pathOf(blunderGood.save.ledger!, blunderGood.key)).toMatchObject({ path: 'good-mythic', title: null, wrongStamp: 'YOU GOT 2 WRONG' });
    expect(partyEndingOf(blunderGood.save.ledger!)).toMatchObject({ sentinels: 2, seraLight: 'gold', kneel: false });

    // 3. Bad Mythic via mixed Sera-save: refusing Park kills Park outright (no partner bailout), pays refusal gold, sentinels = 1, pale light
    const mixedBad = runSolo([
      { read: 'holds', p1: 'sign' },
      { read: 'holds', p1: 'refuse' },
      { read: 'holds', p1: 'sign' },
      'sign',
    ]);
    expect(mixedBad.save.ledger!.pages[1].outcome).toBe('refused');
    expect(mixedBad.save.hunters.find(h => h.id === mixedBad.key)!.gold).toBe(125);
    expect(pathOf(mixedBad.save.ledger!, mixedBad.key)).toMatchObject({ path: 'bad-mythic', title: null, ownRefusedDead: 1 });
    expect(partyEndingOf(mixedBad.save.ledger!)).toMatchObject({ sentinels: 1, seraLight: 'pale' });
    const mixedSpeech = mixedBad.save.ledger!.verdicts[mixedBad.key]!.speechLines[0]!;
    expect(mixedSpeech.startsWith(LEDGER_LIED_LINE)).toBe(true);
    expect(mixedSpeech).toContain('You killed your teammate for nothing.');
    expect(mixedSpeech).toContain('You selfish creature. You are good for nothing but entertainment, so use this to entertain me...');

    // 4. Bad Mythic + Full Yield + honorGuard
    const fullYield = runSolo([
      { read: 'holds', p1: 'refuse' },
      { read: 'holds', p1: 'refuse' },
      { read: 'holds', p1: 'refuse' },
      'refuse',
    ]);
    expect(pathOf(fullYield.save.ledger!, fullYield.key)).toMatchObject({ path: 'bad-mythic', title: 'Full Yield', ownRefusedDead: 3 });
    expect(partyEndingOf(fullYield.save.ledger!)).toMatchObject({ honorGuard: true, sentinels: 0, seraLight: null });
    expect(fullYield.save.hunters.find(h => h.id === fullYield.key)!.gold).toBe(550);

    // 5. Epic path (sign vet, close Sera -> solo Epic speech without "entertain me...")
    const epicRun = runSolo([
      { read: 'holds', p1: 'sign' },
      { read: 'holds', p1: 'sign' },
      { read: 'holds', p1: 'sign' },
      'refuse',
    ]);
    expect(pathOf(epicRun.save.ledger!, epicRun.key)).toMatchObject({ path: 'epic', title: null });
    const epicSpeech = epicRun.save.ledger!.verdicts[epicRun.key]!.speechLines[0]!;
    expect(epicSpeech.startsWith(LEDGER_LIED_LINE)).toBe(true);
    expect(epicSpeech).toContain('You killed your friend for nothing.');
    expect(epicSpeech).toContain('You selfish creature. You are good for nothing but entertainment.');
    expect(epicSpeech).not.toContain('entertain me');

    // 6. Solo timeout on Greer settles immediately as refused, pays 75 gold, and auto-opens Park
    const t0 = Date.parse(AT);
    const iso = (ms: number) => new Date(t0 + ms).toISOString();
    const tg = soloBase();
    let st = startLedger(tg.save, { at: AT, room: null, R: RULES, seats: [{ key: tg.h1, name: 'Aria' }] }).save;
    st = sealHall(st, { at: AT, R: RULES }) as Save;
    st = ledgerRuleReading(st, { ruling: 'holds', at: iso(0), R: RULES }) as Save;
    st = ledgerTimeout(st, { at: iso(LEDGER_CHOICE_MS + LEDGER_CHOICE_GRACE_MS), today: TODAY, R: RULES }) as Save;
    expect(st.ledger!.pages[0].outcome).toBe('refused');
    expect(st.ledger!.currentPage).toBe(1);
    expect(st.ledger!.pages[1].state).toBe('reading');
    expect(st.hunters.find(h => h.id === tg.h1)!.gold).toBe(75);

    // 7. Solo SVG shard labels, wait lines, helper lines, and 1 / 2 / 3+ seat pier lines
    for (const vid of ['greer', 'park', 'mara'] as const) {
      const soloSvg = clueSvgFor(vid, 'all', 'Harbor lantern');
      expect(soloSvg).toContain('>SHARD C<');
      expect(soloSvg).not.toContain('SHARD C (SHARED)');
      expect(soloSvg).toContain('SHARD A');
      expect(soloSvg).toContain('SHARD B');
      expect(clueSvgFor(vid, 'p1', 'Harbor lantern')).toContain('SHARD C (SHARED)');
    }
    expect(pendingResultsLine('greer', true)).toBe('Recording your choice for Tomas Greer.');
    expect(LEDGER_WORDS.seraWaitSealedSolo).toBe('Your choice is sealed. Recording your result.');
    expect(LEDGER_WORDS.seraWaitTimedOutSolo).toBe('Recording your result.');
    expect(gmVerdictHelperLine('greer', LEDGER_CHOICE_MS, LEDGER_HOLD_MS, true)).toBe(
      '45-second timer running. The hunter holds a button for 1 second to choose. No choice before 0:00 counts as Refuse. Results resolve as soon as the hunter chooses or time runs out.',
    );
    const noFlags = { greerSharedCover: false, parkChalkMarked: false, maraTeaShared: false, seraBondNamed: false, slabWedge: false };
    expect(pierVeteranLine('greer', true, noFlags, 1)).toContain('That means I owe you.');
    expect(pierVeteranLine('greer', true, noFlags, 2)).toContain('That means I owe you both.');
    expect(pierVeteranLine('greer', true, noFlags, 3)).toContain('That means I owe all of you.');
    expect(pierVeteranLine('park', true, noFlags, 1)).toContain('because of you. Keep these.');
    expect(pierVeteranLine('park', true, noFlags, 2)).toContain('because of you two. Keep these.');
    expect(pierVeteranLine('park', true, noFlags, 3)).toContain('because of all of you. Keep these.');
  });

  test('solo detection helpers: isLedgerSoloSeats (GM) and isLedgerSoloPlayer (player), and runs of 2+ seats never yield shardMode "all"', () => {
    expect(isLedgerSoloSeats([])).toBe(true);
    expect(isLedgerSoloSeats([1])).toBe(true);
    expect(isLedgerSoloSeats([1, 2])).toBe(false);
    expect(isLedgerSoloSeats([1, 2, 3])).toBe(false);

    expect(isLedgerSoloPlayer({ shardMode: 'all' })).toBe(true);
    expect(isLedgerSoloPlayer({ shardMode: 'p1' })).toBe(false);
    expect(isLedgerSoloPlayer({ shardMode: 'p2' })).toBe(false);
    expect(isLedgerSoloPlayer(null)).toBe(false);
    expect(isLedgerSoloPlayer(undefined)).toBe(false);

    const makeSeats = (n: number) => Array.from({ length: n }, (_, i) => ({
      key: sheetKeyOf(parseDeviceId(`dev-solo-chk-${i + 1}`)!, saveId('h', i + 1)),
      name: `Hunter ${i + 1}`,
    }));

    // 1-seat run yields shardMode 'all' -> isLedgerSoloPlayer true
    const soloStarted = startLedger(gmRoomSave(), { at: AT, room: ROOM, R: RULES, seats: makeSeats(1) }).save;
    expect(isLedgerSoloSeats(soloStarted.ledger!.seats)).toBe(true);
    const soloDoc = ledgerDocOf(soloStarted, AT);
    expect(soloDoc.active).toBe(true);
    if (soloDoc.active) {
      expect(soloDoc.seats).toHaveLength(1);
      expect(soloDoc.seats[0]!.shardMode).toBe('all');
      expect(isLedgerSoloPlayer(soloDoc.seats[0])).toBe(true);
    }

    // Any run of 2 to LEDGER_HUNTERS_MAX seats never yields 'all' for any seat.
    for (let count = 2; count <= LEDGER_HUNTERS_MAX; count++) {
      const started = startLedger(gmRoomSave(), { at: AT, room: ROOM, R: RULES, seats: makeSeats(count) }).save;
      expect(isLedgerSoloSeats(started.ledger!.seats), `${count} seats`).toBe(false);
      const doc = ledgerDocOf(started, AT);
      expect(doc.active, `${count} seats active`).toBe(true);
      if (doc.active) {
        expect(doc.seats, `${count} seats emitted`).toHaveLength(count);
        for (const seat of doc.seats) {
          expect(seat.shardMode, `${count} seats slot ${seat.slot}`).not.toBe('all');
          expect(isLedgerSoloPlayer(seat), `${count} seats slot ${seat.slot}`).toBe(false);
        }
      }
    }
  });
});
