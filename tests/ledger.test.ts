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
  DOCS,
  classOfferFor,
  isSealed,
  ledgerFor,
  newEvent,
  servedTo,
} from '../src/core/protocol.ts';
import {
  LEDGER_CLASS_POOLS,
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
  parkGatePayVoidLine,
  pendingResultsLine,
  pierVeteranLine,
  refusalPayoutLine,
  sevenGlyphsSvg,
  struckLienLine,
  timeoutReceiptLine,
  wipeOutcomeLine,
} from '../src/core/ledger-copy.ts';
import {
  LEDGER_CHOICE_GRACE_MS,
  LEDGER_CHOICE_MS,
  LEDGER_CRIT_MS,
  LEDGER_HOLD_MS,
  LEDGER_WARN_MS,
  hallLocksRevive,
  ledgerChoiceDueMs,
  ledgerChoiceLeftMs,
  ledgerChoiceStage,
} from '../src/core/ledger-types.ts';
import {
  LEDGER_BURDEN_DIS,
  LEDGER_BURDEN_KEY,
  LEDGER_BURDEN_STATUS,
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
  liensOf,
  partyEndingOf,
  pathOf,
  payLedgerToll,
  recordForm14B,
  sealHall,
  setCanneryFlag,
  startLedger,
  statFitOfferPool,
} from '../src/core/ledger.ts';
import type { HunterId, ItemId } from '../src/core/ids.ts';
import type { Seat } from '../src/core/role.ts';
import type { Hunter, Save } from '../src/core/save.ts';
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
    readonly k1?: string;
    readonly k2?: string;
    readonly remoteHunters?: Readonly<Record<string, Hunter>>;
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
    keepsakeItemId: opts.k1 ? (opts.k1 as ReturnType<typeof saveId<'i'>>) : null,
  });
  expect(isRefused(f1)).toBe(false);
  s = f1 as Save;
  const f2 = recordForm14B(s, {
    key: p2Key,
    name: 'Bram',
    promise: 'Pay the boatyard balance',
    beneficiary: 'Tomas',
    keepsake: 'Brass Compass',
    keepsakeItemId: opts.k2 ? (opts.k2 as ReturnType<typeof saveId<'i'>>) : null,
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
    remoteHunters: opts.remoteHunters,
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
    ], { k1: g1.k1, k2: g1.k2 });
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
    ], { k1: g2.k1, k2: g2.k2 });
    expect(pathOf(sBlunderGood.ledger!, g2.h1)).toMatchObject({ path: 'good-mythic', title: null, wrongStamp: 'YOU GOT 1 WRONG', read: 2, blunders: 1 });
    expect(sBlunderGood.ledger!.verdicts[g2.h1]!.speechLines[0]).toContain('Tomas Greer still died');

    // 3. Split on Greer (P1 signs, P2 refuses), both sign Park, Mara, Sera -> P1 Good Mythic + Zero Loss, P2 Bad Mythic (no title)
    const g3 = gmSaveWithTwoLocalHunters();
    const sSplit = runFourPages(g3.save, g3.h1, g3.h2, [
      { read: 'holds', p1: 'sign', p2: 'refuse' },
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { p1: 'sign', p2: 'sign' },
    ], { k1: g3.k1, k2: g3.k2 });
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

    // 7. Absent stance on Sera -> Epic path with NO speech
    const g7 = gmSaveWithTwoLocalHunters();
    const sAbsentSera = runFourPages(g7.save, g7.h1, g7.h2, [
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { p1: 'absent', p2: 'sign' },
    ], { k1: g7.k1, k2: g7.k2 });
    expect(pathOf(sAbsentSera.ledger!, g7.h1)).toMatchObject({ path: 'epic', title: null, seraStance: 'absent' });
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
    expect(sBlunderRefuse.ledger!.verdicts[g8.h1]!.struckLines.some(l => l.includes('Tomas Greer'))).toBe(false);
  });

  test('double-Sign uses payLedgerToll locally, records LedgerPage.paid, and emits exactly one ledgerToll event per signer per veteran page in a room', () => {
    const g = gmSaveWithTwoLocalHunters();
    const s = runFourPages(g.save, g.h1, g.h2, [
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { read: 'holds', p1: 'sign', p2: 'sign' },
      { p1: 'sign', p2: 'sign' },
    ], { k1: g.k1, k2: g.k2 });

    const a = s.hunters.find(h => h.id === g.h1)!;
    const b = s.hunters.find(h => h.id === g.h2)!;

    // Greer real price: BOTH lost their own keepsake; bluff (1,000,000 gold debt) NEVER hit sheet
    expect(a.items.some(i => i.id === g.k1)).toBe(false);
    expect(b.items.some(i => i.id === g.k2)).toBe(false);
    expect(a.debt).toBe(0);
    expect(b.debt).toBe(0);
    expect(s.ledger!.pages[0].paid[g.h1]).toEqual({ page: 'greer', keepsakeName: 'Silver Locket' });
    expect(s.ledger!.pages[0].paid[g.h2]).toEqual({ page: 'greer', keepsakeName: 'Brass Compass' });

    // Park real price: BOTH spent their free System revive and recorded gatePayVoid
    expect(a.reviveLeft).toBe('debt');
    expect(b.reviveLeft).toBe('debt');
    expect(a.capDisplay).toBe('E');
    expect(b.capDisplay).toBe('E');
    expect(s.ledger!.pages[1].paid[g.h1]).toEqual({ page: 'park', gatePayVoid: true, reviveFrom: 'free', debtAdded: 0 });
    expect(s.ledger!.pages[1].paid[g.h2]).toEqual({ page: 'park', gatePayVoid: true, reviveFrom: 'free', debtAdded: 0 });

    // Mara real price: BOTH received Binding Promise quest + Ledger Burden status
    expect(a.quests.some(q => q.title === 'Binding Promise')).toBe(true);
    expect(b.quests.some(q => q.title === 'Binding Promise')).toBe(true);
    expect(a.conditions.some(c => c.key === LEDGER_BURDEN_KEY)).toBe(true);
    expect(b.conditions.some(c => c.key === LEDGER_BURDEN_KEY)).toBe(true);
    expect(s.ledger!.pages[2].paid[g.h1]).toEqual({ page: 'mara', questTitle: 'Binding Promise', burdenApplied: true });

    // Derived liens clear once in `dark`; struck lines built from `paid`
    expect(liensOf(s.ledger!)).toEqual([]);
    const aStruck = s.ledger!.verdicts[g.h1]!.struckLines;
    expect(aStruck.some(l => l.includes('Only Silver Locket was taken.'))).toBe(true);
    expect(aStruck.some(l => l.includes('free System revive'))).toBe(true);
    expect(aStruck.some(l => l.includes('You now carry a binding promise quest and Ledger Burden.'))).toBe(true);
    expect(aStruck.some(l => l.includes('There was never a debt of your class for Sera. Nothing was taken. Sera is alive again.'))).toBe(true);
    expect(aStruck.some(l => l.includes('Two signatures were on Tomas Greer'))).toBe(true);

    // Stepping to pier clears Ledger Burden
    const pier = ledgerLeaveDark(s, { at: AT, R: RULES }) as Save;
    expect(pier.hunters.find(h => h.id === g.h1)!.conditions.some(c => c.key === LEDGER_BURDEN_KEY)).toBe(false);
    expect(pier.hunters.find(h => h.id === g.h2)!.conditions.some(c => c.key === LEDGER_BURDEN_KEY)).toBe(false);

    // Room double-Sign: EXACTLY one `ledgerToll` event per signer on each veteran page (and zero separate quest/status events)
    const remoteBase = gmSaveWithTwoLocalHunters();
    const rh1 = { ...remoteBase.save.hunters.find(h => h.id === remoteBase.h1)!, reviveLeft: 'debt' as const };
    const rh2 = remoteBase.save.hunters.find(h => h.id === remoteBase.h2)!;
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
      { room: ROOM, k1: remoteBase.k1, k2: remoteBase.k2, remoteHunters: { [P1_KEY]: rh1, [P2_KEY]: rh2 } },
    );
    const outboxEvents = (roomDone.settings.sync.outbox ?? []).flatMap(e => (e.letter.kind === 'event' ? [e.letter.event] : []));
    const tolls = outboxEvents.filter(e => e.type === 'ledgerToll');
    expect(tolls.filter(e => e.payload.page === 'greer').length).toBe(2);
    expect(tolls.filter(e => e.payload.page === 'park').length).toBe(2);
    expect(tolls.filter(e => e.payload.page === 'mara').length).toBe(2);
    expect(outboxEvents.filter(e => e.type === 'quest' || e.type === 'status').length).toBe(0);
    // Remote paid recorded from GM's copy of the sheet (`rh1` started on 'debt' -> incurred E-rank debt!)
    const p1ParkPaid = roomDone.ledger!.pages[1].paid[P1_KEY];
    expect(p1ParkPaid?.page === 'park' && p1ParkPaid.debtAdded > 0 && p1ParkPaid.gatePayVoid).toBe(true);
    expect(roomDone.ledger!.verdicts[P1_KEY]!.struckLines.some(l => l.includes('System debt'))).toBe(true);

    // Direct `payLedgerToll` without keepsake item in bag records `keepsakeName: null`
    const noKeep = payLedgerToll(g.save, g.h1, { page: 'greer', keepsakeItemId: saveId('i', 777) }, { at: AT, R: RULES });
    expect(isRefused(noKeep)).toBe(false);
    if (!isRefused(noKeep)) expect(noKeep.paid).toEqual({ page: 'greer', keepsakeName: null });
  });

  test('threat test: Sera page never emits classRevoke/classSwap/capSet/ledgerToll and Sera-save leaves Hunter snapshot identical', () => {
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
      expect(outboxEvents.some(e => e.type === 'classRevoke' || e.type === 'classSwap' || e.type === 'capSet' || e.type === 'ledgerToll')).toBe(false);
    }
  });

  test('derived liens vanish on dark, wipe (keeps Cap 9), early end, and exportedSave', () => {
    const g = gmSaveWithTwoLocalHunters();
    let s = startLedger(g.save, { at: AT, room: null, R: RULES, seats: [{ key: g.h1, name: 'Aria' }, { key: g.h2, name: 'Bram' }] }).save;
    expect(liensOf(s.ledger!)).toEqual([]);
    s = sealHall(s, { at: AT, R: RULES }) as Save;
    s = ledgerRuleReading(s, { ruling: 'holds', at: AT, R: RULES }) as Save;
    s = ledgerRecordStance(s, { at: AT, today: TODAY, R: RULES, hunterKey: g.h1, stance: 'sign' }) as Save;
    s = ledgerRecordStance(s, { at: AT, today: TODAY, R: RULES, hunterKey: g.h2, stance: 'sign' }) as Save;
    expect(liensOf(s.ledger!).length).toBe(2);
    expect('liens' in s.ledger!).toBe(false);

    // Export strips ledger
    const exp = exportedSave(s, false) as { ledger: unknown };
    expect(exp.ledger).toBeNull();

    // Party wipe sets phase wipe, derived liens empty, Cap stays E (Cap: 9)
    const wiped = ledgerWipe(s, { at: AT, R: RULES }) as Save;
    expect(wiped.ledger!.phase).toBe('wipe');
    expect(liensOf(wiped.ledger!)).toEqual([]);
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
    ], { k1: g.k1, k2: g.k2 });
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
    s = recordForm14B(s, { key: P1_KEY, name: 'Aria', promise: 'Aria promise', beneficiary: 'Hana', keepsake: 'Locket', keepsakeItemId: saveId('i', 1) }) as Save;
    s = recordForm14B(s, { key: P2_KEY, name: 'Bram', promise: 'Bram promise', beneficiary: 'Tomas', keepsake: 'Compass', keepsakeItemId: saveId('i', 2) }) as Save;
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

    // P2 refuses Greer (split page): P2's doc must have ZERO liens, P1's doc has Greer's lien
    s = ledgerRecordStance(s, { at: AT, today: TODAY, R: RULES, room: ROOM, stamp: STAMP, hunterKey: P2_KEY, stance: 'refuse' }) as Save;
    const splitDoc = DOCS.ledger(ledgerDocOf(s, AT))!;
    const p1Split = ledgerFor(splitDoc, { kind: 'phone', device: P1_DEV })!;
    const p2Split = ledgerFor(splitDoc, { kind: 'phone', device: P2_DEV })!;
    if (p1Split.active && p2Split.active) {
      expect(p1Split.liens.length).toBe(1);
      expect(p2Split.liens).toEqual([]);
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
    const pier = ledgerLeaveDark(donePier, { at: AT, R: RULES, room: ROOM, stamp: STAMP }) as Save;
    const offered = ledgerOpenOfferFor(pier, P1_KEY, { at: AT, room: ROOM, R: RULES, stamp: STAMP }) as Save;
    const offerDoc = classOfferDocOf(offered, AT);
    expect(offerDoc.active).toBe(true);
    if (offerDoc.active) expect(offerDoc.stamp).toBe('YOU GOT 1 WRONG');
    expect(classOfferFor(offerDoc, { kind: 'phone', device: P1_DEV })).not.toBeNull();
    expect(classOfferFor(offerDoc, { kind: 'phone', device: P2_DEV })).toBeNull();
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

    // Save parse round-trip keeps GM ledger state intact (with paid and stoneMarks, without stored liens)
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
    ], { k1: g1.k1, k2: g1.k2 });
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
    expect(finalSpeechLines({ path: 'none', seraStance: null, seraLived: false, deadVetNames: [], ownVetRefusals: 0, ownRefusedDead: 0 }))
      .toEqual({ voice: 'book', bookAdmission: [], speechLines: [] });

    // Good mythic: 0 dead vets vs dead vets
    const g0 = finalSpeechLines({ path: 'good-mythic', seraStance: 'sign', seraLived: true, deadVetNames: [], ownVetRefusals: 0, ownRefusedDead: 0 });
    expect(g0.voice).toBe('good');
    expect(g0.speechLines[0]).toContain('Sera is alive, and your teammates are alive');
    const g1 = finalSpeechLines({ path: 'good-mythic', seraStance: 'sign', seraLived: true, deadVetNames: ['Tomas Greer'], ownVetRefusals: 0, ownRefusedDead: 0 });
    expect(g1.voice).toBe('good');
    expect(g1.speechLines[0]).toContain('Tomas Greer still died');

    // Bad mythic signed Sera: ownRefusedDead === 0 vs 1 vs 2
    const bmSign0 = finalSpeechLines({ path: 'bad-mythic', seraStance: 'sign', seraLived: true, deadVetNames: [], ownVetRefusals: 1, ownRefusedDead: 0 });
    expect(bmSign0.voice).toBe('book');
    expect(bmSign0.speechLines[0]).toContain('You left your teammate to die for nothing.');
    expect(bmSign0.speechLines[0]).toContain('entertain me...');
    const bmSign1 = finalSpeechLines({ path: 'bad-mythic', seraStance: 'sign', seraLived: true, deadVetNames: ['Tomas Greer'], ownVetRefusals: 1, ownRefusedDead: 1 });
    expect(bmSign1.speechLines[0]).toContain('You killed your teammate for nothing.');
    const bmSign2 = finalSpeechLines({ path: 'bad-mythic', seraStance: 'sign', seraLived: true, deadVetNames: ['Tomas Greer', 'Jin-ho Park'], ownVetRefusals: 2, ownRefusedDead: 2 });
    expect(bmSign2.speechLines[0]).toContain('You killed your teammates for nothing.');

    // Bad mythic refused Sera: singular vs plural dead vets, 0 dead vets, Sera lived
    const bmRef1 = finalSpeechLines({ path: 'bad-mythic', seraStance: 'refuse', seraLived: false, deadVetNames: ['Tomas Greer'], ownVetRefusals: 1, ownRefusedDead: 1 });
    expect(bmRef1.speechLines[0]).toContain('You killed your friend and teammate for nothing.');
    const bmRef3 = finalSpeechLines({ path: 'bad-mythic', seraStance: 'refuse', seraLived: false, deadVetNames: ['Tomas Greer', 'Jin-ho Park', 'Mara Vance'], ownVetRefusals: 3, ownRefusedDead: 3 });
    expect(bmRef3.speechLines[0]).toContain('You killed your friend and teammates for nothing.');
    const bmRef0 = finalSpeechLines({ path: 'bad-mythic', seraStance: 'refuse', seraLived: false, deadVetNames: [], ownVetRefusals: 3, ownRefusedDead: 0 });
    expect(bmRef0.speechLines[0]).toContain('You killed your friend for nothing.');
    const bmSeraLivedDead = finalSpeechLines({ path: 'bad-mythic', seraStance: 'refuse', seraLived: true, deadVetNames: ['Tomas Greer', 'Jin-ho Park'], ownVetRefusals: 3, ownRefusedDead: 2 });
    expect(bmSeraLivedDead.speechLines[0]).toContain('You killed your teammates for nothing.');
    const bmSeraLivedNone = finalSpeechLines({ path: 'bad-mythic', seraStance: 'refuse', seraLived: true, deadVetNames: [], ownVetRefusals: 3, ownRefusedDead: 0 });
    expect(bmSeraLivedNone.speechLines[0]).toContain('You left your friend and teammates to die for nothing.');

    // Epic path: absent on Sera returns NO speech; refuse on Sera returns book voice without "entertain me..."
    const epAbsent = finalSpeechLines({ path: 'epic', seraStance: 'absent', seraLived: true, deadVetNames: [], ownVetRefusals: 0, ownRefusedDead: 0 });
    expect(epAbsent).toEqual({ voice: 'book', bookAdmission: [], speechLines: [] });
    const epRef = finalSpeechLines({ path: 'epic', seraStance: 'refuse', seraLived: true, deadVetNames: [], ownVetRefusals: 0, ownRefusedDead: 0 });
    expect(epRef.voice).toBe('book');
    expect(epRef.speechLines[0]).toContain('You left your friend to die for nothing.');
    expect(epRef.speechLines[0]).not.toContain('entertain me');
  });

  test('struckLienLine, Ledger Burden, Seven Names SVG, and helpers match canon and constants', () => {
    expect(struckLienLine({ pageId: 'greer', ownStance: 'sign', outcome: 'saved', bothSigned: false, paid: { page: 'greer', keepsakeName: 'Silver Locket' } })[0])
      .toContain('Only Silver Locket was taken.');
    expect(struckLienLine({ pageId: 'greer', ownStance: 'sign', outcome: 'saved', bothSigned: false, paid: { page: 'greer', keepsakeName: null } })[0])
      .toContain('Nothing was taken.');
    expect(struckLienLine({ pageId: 'park', ownStance: 'sign', outcome: 'saved', bothSigned: false, paid: { page: 'park', gatePayVoid: true, reviveFrom: 'free', debtAdded: 0 } })[0])
      .toContain('free System revive');
    expect(struckLienLine({ pageId: 'park', ownStance: 'sign', outcome: 'saved', bothSigned: false, paid: { page: 'park', gatePayVoid: true, reviveFrom: 'debt', debtAdded: 1000 } })[0])
      .toContain('1,000 gold was added to System debt');
    expect(struckLienLine({ pageId: 'mara', ownStance: 'sign', outcome: 'saved', bothSigned: false, paid: { page: 'mara', questTitle: 'Binding Promise', burdenApplied: true } })[0])
      .toContain('You now carry a binding promise quest and Ledger Burden.');
    expect(struckLienLine({ pageId: 'sera', ownStance: 'sign', outcome: 'saved', bothSigned: false })[0])
      .toContain('There was never a debt of your class for Sera. Nothing was taken. Sera is alive again.');

    // Ledger Burden description matches constant and op value
    expect(LEDGER_BURDEN_DIS).toBe(-4);
    expect(LEDGER_BURDEN_STATUS.desc).toContain(String(Math.abs(LEDGER_BURDEN_DIS)));
    expect(LEDGER_BURDEN_STATUS.desc).toContain('Discipline');

    // Seven Names SVG has 7 nameless jagged glyphs and no text or invented names
    const svg = sevenGlyphsSvg();
    expect((svg.match(/data-ldg-glyph="/g) ?? []).length).toBe(7);
    expect(svg).not.toContain('<text');
    expect(svg).not.toContain('Vael');

    // Invoice lines built from LEDGER_PAGE_META bluff
    expect(invoiceLines('greer')[1]).toContain('1,000,000 gold in debt');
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
    expect(parkGatePayVoidLine('Aria')).toContain('Pay Aria 0 gold');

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

    // 4. Sign plus timeout saves the veteran and only the signer pays
    const g2 = gmSaveWithTwoLocalHunters();
    let s2 = startLedger(g2.save, { at: AT, room: null, R: RULES, seats: [{ key: g2.h1, name: 'Aria' }, { key: g2.h2, name: 'Bram' }] }).save;
    s2 = recordForm14B(s2, { key: g2.h1, name: 'Aria', promise: 'P1', beneficiary: 'B1', keepsake: 'Silver Locket', keepsakeItemId: g2.k1 }) as Save;
    s2 = recordForm14B(s2, { key: g2.h2, name: 'Bram', promise: 'P2', beneficiary: 'B2', keepsake: 'Brass Compass', keepsakeItemId: g2.k2 }) as Save;
    s2 = sealHall(s2, { at: AT, R: RULES }) as Save;
    s2 = ledgerRuleReading(s2, { ruling: 'holds', at: iso(0), R: RULES }) as Save;
    s2 = ledgerRecordStance(s2, { at: iso(5_000), today: TODAY, R: RULES, hunterKey: g2.h1, stance: 'sign', via: 'book' }) as Save;
    s2 = ledgerTimeout(s2, { at: iso(LEDGER_CHOICE_MS + LEDGER_CHOICE_GRACE_MS), today: TODAY, R: RULES }) as Save;
    expect(s2.ledger!.pages[0].outcome).toBe('saved');
    expect(s2.ledger!.pages[0].stances[g2.h1]!.stance).toBe('sign');
    expect(s2.ledger!.pages[0].stances[g2.h2]).toMatchObject({ stance: 'refuse', via: 'timeout' });
    expect(s2.ledger!.pages[0].stoneMarks[g2.h1]).toBe('signed');
    expect(s2.ledger!.pages[0].stoneMarks[g2.h2]).toBe('said-no');
    // Only signer lost keepsake; timed-out hunter got 0 blood gold and kept their keepsake
    expect(s2.hunters.find(h => h.id === g2.h1)!.items.some(i => i.id === g2.k1)).toBe(false);
    expect(s2.hunters.find(h => h.id === g2.h2)!.items.some(i => i.id === g2.k2)).toBe(true);
    expect(s2.hunters.find(h => h.id === g2.h2)!.gold).toBe(0);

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

    // 6. Legacy save with lineStep/lineHeld and missing verdictAt parses cleanly with fresh load-time 45 s
    const rawObj = JSON.parse(JSON.stringify(s1)) as Record<string, unknown>;
    const rawLedger = rawObj.ledger as { pages: Record<string, unknown>[] };
    rawLedger.pages[0] = { ...rawLedger.pages[0], lineStep: 4, lineHeld: true };
    delete rawLedger.pages[0]!.verdictAt;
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
    }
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
    const ledgerViewSrc = await Bun.file('src/views/ledger.js').text();
    const gmDocSrc = await Bun.file('docs/gm/ledger.md').text();

    expect(LEDGER_WORDS.gmSectionTitle).toBe('The Ledger (Mission 1)');
    expect(gmDocSrc).toContain('Mission 1');

    const badSpeech = finalSpeechLines({ path: 'bad-mythic', seraStance: 'refuse', seraLived: false, deadVetNames: ['Tomas Greer'], ownVetRefusals: 1, ownRefusedDead: 1 });
    expect(badSpeech.speechLines[0]).toContain('I lied, you would have lost nothing.');

    expect(ledgerCopySrc.toLowerCase()).not.toContain('almost nothing');
    expect(gmDocSrc.toLowerCase()).not.toContain('almost nothing');
    expect(ledgerCopySrc).not.toContain('Wait for the GM to open the reading.');
    expect(ledgerViewSrc).not.toContain('Wait for the GM to open the reading.');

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
    expect(gmMaraSettledCue(LEDGER_CHOICE_MS)).toBe('Wait for any Mara Vance signer to close the Binding Promise window, then tap Open next page to start Sera Lin\'s 45-second timer.');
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
});
