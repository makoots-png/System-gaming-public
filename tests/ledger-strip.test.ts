import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, test } from 'bun:test';
import { newGate, parseGate, transition } from '../src/core/gates/gate.ts';
import { parseDayKey } from '../src/core/day.ts';
import { parseDeviceId, parseRoomCode, saveId, seedId, sheetKeyOf } from '../src/core/ids.ts';
import {
  LEDGER_PAGE_META,
  LEDGER_WORDS,
  WORLD_PRIMER_SUMMARY,
  gmMaraSettledCue,
  gmVerdictHelperLine,
  wipeOutcomeLine,
} from '../src/core/ledger-copy.ts';
import {
  CANNERY_FLAG_LABELS,
  DEFAULT_HOOKS_MEMORY,
  LEDGER_HOOK_IDS,
  LEDGER_HOOK_WORDS,
  eRankCapLine,
  eRankWagesLine,
  hooksCheckedLine,
  hooksKept,
  knownAnswerLines,
  ledgerHooksOf,
  parseHooksMemory,
  starterGateWavesNote,
} from '../src/core/ledger-hooks.ts';
import {
  STRIP_STEP_IDS,
  STRIP_STEP_LABELS,
  STRIP_WORDS,
  session1Strip,
  stripFightStateOf,
  stripHeaderSummary,
} from '../src/core/ledger-strip.ts';
import type { StripInput, StripStepId } from '../src/core/ledger-strip.ts';
import {
  LEDGER_CHOICE_MS,
  LEDGER_CRIT_MS,
  LEDGER_PAGES,
  LEDGER_WARN_MS,
} from '../src/core/ledger-types.ts';
import type { LedgerPageState, LedgerPhase, LedgerRun } from '../src/core/ledger-types.ts';
import {
  formFiled,
  headTiltDue,
  ledgerDefiance,
  ledgerEnd,
  ledgerLeaveDark,
  ledgerNextPage,
  ledgerOpenAtMount,
  ledgerRecordStance,
  ledgerRuleReading,
  ledgerSeatsOf,
  ledgerShowSevenNames,
  ledgerWipe,
  recordForm14B,
  sealHall,
  setCanneryFlag,
  startLedger,
} from '../src/core/ledger.ts';
import { reviveCardLine } from '../src/core/revive-card.ts';
import { RULES } from '../src/core/rules.ts';
import { makeHunter, newSave } from '../src/core/save.ts';
import type { Save } from '../src/core/save.ts';
import { STARTER_GATE, clearedStarterGate, legacyStarterGateState, starterCampaign, starterGate } from '../src/core/starter.ts';

const ROOT = `${import.meta.dir}/..`;
const AT = '2026-12-02T15:00:00.000Z';
const AT_MS = Date.parse(AT);
const TODAY = parseDayKey('2026-12-02')!;
const ROOM = parseRoomCode('ABC123')!;
const GM_DEV = parseDeviceId('gm-device-0001')!;
const P1_DEV = parseDeviceId('p1-device-0001')!;
const P2_DEV = parseDeviceId('p2-device-0002')!;
const P1_KEY = sheetKeyOf(P1_DEV, saveId('h', 1));
const P2_KEY = sheetKeyOf(P2_DEV, saveId('h', 2));

function baseSaveWithStarter(): Save {
  const s0 = newSave(GM_DEV);
  const res = starterCampaign(s0, { at: AT, cap: RULES.logCap }, RULES, { includePregens: true });
  if ('ok' in res) throw new Error('expected starterCampaign save');
  return res;
}

function makeInput(overrides: Partial<StripInput> = {}): StripInput {
  return {
    run: null,
    seats: {
      seats: [{ key: P1_KEY, name: 'Aria' }, { key: P2_KEY, name: 'Bram' }],
      names: ['Aria', 'Bram'],
      from: 'room',
    },
    inRoom: true,
    roomsOn: true,
    primerOn: false,
    primerRead: false,
    gate: starterGate(baseSaveWithStarter()),
    fight: 'none',
    nowMs: AT_MS,
    capLabel: '9',
    hooksDone: [],
    ...overrides,
  };
}

function assertValidRail(steps: ReturnType<typeof session1Strip>['steps'], expectedNow: StripStepId): void {
  expect(steps.map(s => s.id)).toEqual([...STRIP_STEP_IDS]);
  const nows = steps.filter(s => s.state === 'now');
  expect(nows.map(s => s.id)).toEqual([expectedNow]);
  const idx = steps.findIndex(s => s.id === expectedNow);
  for (let i = 0; i < steps.length; i++) {
    expect(steps[i]!.state).toBe(i < idx ? 'done' : i === idx ? 'now' : 'ahead');
  }
}

describe('Session 1 strip (ledger-strip.ts & ledger-hooks.ts)', () => {
  test('has the nine step ids in exact run order with exact labels', () => {
    expect([...STRIP_STEP_IDS]).toEqual(['primer', 'start', 'flags', 'seal', 'readings', 'timer', 'next', 'pier', 'end']);
    expect(STRIP_STEP_IDS.map(id => STRIP_STEP_LABELS[id])).toEqual([
      '1. Primer',
      '2. Start',
      '3. Flags',
      '4. Seal',
      '5. Readings',
      '6. Timer',
      '7. Next page',
      '8. Pier',
      '9. End',
    ]);
    expect(WORLD_PRIMER_SUMMARY).toBe('Read aloud: World primer');
  });

  test('two-seat run through real core steps moves currentStep through every beat in order', () => {
    let s = baseSaveWithStarter();
    const gate = starterGate(s);
    const seats = ledgerSeatsOf(
      [
        { key: P1_KEY, data: { name: 'Aria', stats: s.hunters[0]!.stats } },
        { key: P2_KEY, data: { name: 'Bram', stats: s.hunters[1]!.stats } },
      ],
      s.hunters,
    );

    const step = (over: Partial<StripInput> = {}) => session1Strip(makeInput({
      run: s.ledger,
      seats,
      gate,
      ...over,
    }));

    // 1. Primer -> 2. Start (when primerRead or primerOn)
    const sPrimer = step({ primerOn: false, primerRead: false });
    assertValidRail(sPrimer.steps, 'primer');
    expect(sPrimer.summary).toBe('Not started');

    const sStartRead = step({ primerRead: true });
    assertValidRail(sStartRead.steps, 'start');
    expect(sStartRead.instruction).toBe(sStartRead.seatSource.notice);

    const sStartOn = step({ primerOn: true });
    assertValidRail(sStartOn.steps, 'start');

    // 3. Flags (0 of 2 and 1 of 2 filed) -> 4. Seal (2 of 2 filed)
    s = startLedger(s, { at: AT, room: ROOM, R: RULES, seats: seats.seats }).save;
    const sFlags0 = step();
    assertValidRail(sFlags0.steps, 'flags');
    expect(sFlags0.summary).toBe('Cannery · 0 of 2 forms filed');
    expect(sFlags0.instruction).toContain('Forms filed: 0 of 2. Flags set: 0 of 5.');

    s = recordForm14B(s, { key: P1_KEY, name: 'Aria', promise: 'Home', beneficiary: 'Hana', keepsake: 'Locket' }) as Save;
    s = setCanneryFlag(s, 'greerSharedCover', true) as Save;
    const sFlags1 = step();
    assertValidRail(sFlags1.steps, 'flags');
    expect(sFlags1.summary).toBe('Cannery · 1 of 2 forms filed');
    expect(sFlags1.instruction).toContain('Forms filed: 1 of 2. Flags set: 1 of 5.');

    s = recordForm14B(s, { key: P2_KEY, name: 'Bram', promise: 'Debt', beneficiary: 'Tomas', keepsake: 'Compass' }) as Save;
    const sSeal = step();
    assertValidRail(sSeal.steps, 'seal');
    expect(sSeal.summary).toBe('Cannery · ready to seal');
    expect(sSeal.instruction).toContain('Forms filed: 2 of 2. Flags set: 1 of 5.');

    // 5. Readings (Greer) -> 6. Timer (normal, warn at 0:15, crit at 0:05) -> auto-open Park (5. Readings)
    s = sealHall(s, { at: AT, R: RULES }) as Save;
    const sRead1 = step();
    assertValidRail(sRead1.steps, 'readings');
    expect(sRead1.summary).toBe('Hall · Page 1 of 4 (Greer) · Reading');

    s = ledgerRuleReading(s, { ruling: 'holds', method: 'known', at: AT, R: RULES }) as Save;
    const sTimerNormal = step({ nowMs: AT_MS + 3_000 });
    assertValidRail(sTimerNormal.steps, 'timer');
    expect(sTimerNormal.summary).toBe('Hall · Page 1 of 4 (Greer) · 0:42');
    expect(sTimerNormal.timerStage).toBe('normal');
    expect(sTimerNormal.instruction).toBe(gmVerdictHelperLine('greer'));

    const sTimerWarn = step({ nowMs: AT_MS + LEDGER_CHOICE_MS - LEDGER_WARN_MS });
    expect(sTimerWarn.summary).toBe('Hall · Page 1 of 4 (Greer) · 0:15');
    expect(sTimerWarn.timerStage).toBe('warn');

    const sTimerCrit = step({ nowMs: AT_MS + LEDGER_CHOICE_MS - LEDGER_CRIT_MS });
    expect(sTimerCrit.summary).toBe('Hall · Page 1 of 4 (Greer) · 0:05');
    expect(sTimerCrit.timerStage).toBe('crit');

    s = ledgerRecordStance(s, { at: AT, today: TODAY, R: RULES, hunterKey: P1_KEY, stance: 'sign' }) as Save;
    s = ledgerRecordStance(s, { at: AT, today: TODAY, R: RULES, hunterKey: P2_KEY, stance: 'sign' }) as Save;
    const sRead2 = step();
    assertValidRail(sRead2.steps, 'readings');
    expect(sRead2.summary).toBe('Hall · Page 2 of 4 (Park) · Reading');

    // Park holds + both sign -> Mara reading -> Mara holds + both sign -> 7. Next page (Mara settled)
    s = ledgerRuleReading(s, { ruling: 'holds', method: 'known', at: AT, R: RULES }) as Save;
    s = ledgerRecordStance(s, { at: AT, today: TODAY, R: RULES, hunterKey: P1_KEY, stance: 'sign' }) as Save;
    s = ledgerRecordStance(s, { at: AT, today: TODAY, R: RULES, hunterKey: P2_KEY, stance: 'sign' }) as Save;
    s = ledgerRuleReading(s, { ruling: 'holds', method: 'known', at: AT, R: RULES }) as Save;
    s = ledgerRecordStance(s, { at: AT, today: TODAY, R: RULES, hunterKey: P1_KEY, stance: 'sign' }) as Save;
    s = ledgerRecordStance(s, { at: AT, today: TODAY, R: RULES, hunterKey: P2_KEY, stance: 'sign' }) as Save;

    const sMaraNext = step();
    assertValidRail(sMaraNext.steps, 'next');
    expect(sMaraNext.summary).toBe('Hall · Page 3 of 4 (Mara) · Settled');
    expect(sMaraNext.instruction).toBe(gmMaraSettledCue());

    // Sera verdict (6. Timer) -> Dark room (7. Next page)
    s = ledgerNextPage(s, { at: AT, R: RULES }) as Save;
    const sSeraTimer = step({ nowMs: AT_MS });
    assertValidRail(sSeraTimer.steps, 'timer');
    expect(sSeraTimer.summary).toBe('Hall · Page 4 of 4 (Sera) · 0:45');
    expect(sSeraTimer.instruction).toBe(gmVerdictHelperLine('sera'));

    s = ledgerRecordStance(s, { at: AT, today: TODAY, R: RULES, hunterKey: P1_KEY, stance: 'sign' }) as Save;
    s = ledgerRecordStance(s, { at: AT, today: TODAY, R: RULES, hunterKey: P2_KEY, stance: 'sign' }) as Save;
    const sDark = step();
    assertValidRail(sDark.steps, 'next');
    expect(sDark.summary).toBe('Dark room · Move to pier');
    expect(sDark.instruction).toContain('Clean readings: 3 of 3.');

    // Pier -> Show final page -> End
    s = ledgerLeaveDark(s, { at: AT, R: RULES }) as Save;
    const sPier = step();
    assertValidRail(sPier.steps, 'pier');
    expect(sPier.summary).toBe('Pier · Class offers');

    s = ledgerShowSevenNames(s) as Save;
    const sEnd = step();
    assertValidRail(sEnd.steps, 'end');
    expect(sEnd.summary).toBe('Pier · End Ledger run');

    s = ledgerEnd(s, { at: AT, R: RULES });
    expect(s.ledger).toBeNull();
  });

  test('every phase by page state resolves to exactly one current step (exhaustive Record<LedgerPhase, ...>)', () => {
    const base = startLedger(baseSaveWithStarter(), {
      at: AT,
      room: ROOM,
      R: RULES,
      seats: [{ key: P1_KEY, name: 'Aria' }, { key: P2_KEY, name: 'Bram' }],
    }).save.ledger!;

    const withPhase = (patch: Partial<LedgerRun>): LedgerRun => ({ ...base, ...patch });
    const withPageState = (state: LedgerPageState): LedgerRun => ({
      ...base,
      phase: 'hall',
      currentPage: 0,
      pages: [
        { ...base.pages[0], state, verdictAt: state === 'verdict' ? AT : null },
        base.pages[1],
        base.pages[2],
        base.pages[3],
      ],
    });

    const cases = {
      cannery: [
        { run: withPhase({ phase: 'cannery' }), expect: 'flags' as const },
        {
          run: withPhase({
            phase: 'cannery',
            seats: base.seats.map(seat => ({ ...seat, form: { promise: 'P', beneficiary: 'B', keepsake: 'K' } })),
          }),
          expect: 'seal' as const,
        },
      ],
      hall: [
        { run: withPageState('reading'), expect: 'readings' as const },
        { run: withPageState('verdict'), expect: 'timer' as const },
        { run: withPageState('resolved'), expect: 'next' as const },
      ],
      dark: [
        { run: withPhase({ phase: 'dark' }), expect: 'next' as const },
      ],
      pier: [
        { run: withPhase({ phase: 'pier', sevenNamesShown: false }), expect: 'pier' as const },
        { run: withPhase({ phase: 'pier', sevenNamesShown: true }), expect: 'end' as const },
      ],
      wipe: [
        { run: withPhase({ phase: 'wipe' }), expect: 'end' as const },
      ],
    } satisfies Record<LedgerPhase, readonly { readonly run: LedgerRun; readonly expect: StripStepId }[]>;

    for (const group of Object.values(cases)) {
      for (const c of group) {
        const res = session1Strip(makeInput({ run: c.run }));
        assertValidRail(res.steps, c.expect);
      }
    }

    // Wipe summary and instruction use wipeOutcomeLine
    const s0 = startLedger(baseSaveWithStarter(), {
      at: AT,
      room: null,
      R: RULES,
      seats: [{ key: P1_KEY, name: 'Aria' }],
    }).save;
    const wiped = ledgerWipe(s0, { at: AT, R: RULES }) as Save;
    const wipeStrip = session1Strip(makeInput({ run: wiped.ledger, capLabel: '9' }));
    assertValidRail(wipeStrip.steps, 'end');
    expect(wipeStrip.summary).toBe('Wipe · End Ledger run');
    expect(wipeStrip.instruction).toBe(wipeOutcomeLine('9'));

    // Failed reading moves Greer straight to 7. Next page with plain failed-reading instruction
    let sFail = sealHall(s0, { at: AT, R: RULES }) as Save;
    sFail = ledgerRuleReading(sFail, { ruling: 'fails', at: AT, R: RULES }) as Save;
    const failStrip = session1Strip(makeInput({ run: sFail.ledger }));
    assertValidRail(failStrip.steps, 'next');
    expect(failStrip.instruction).toBe('Reading failed. Read the cold stone line aloud, then tap Open next page when ready.');
  });

  test('seat source reports room phones, hunters on this phone, or none honestly without blocking Start', () => {
    const s = baseSaveWithStarter();
    const roomRes = ledgerSeatsOf(
      [{ key: P1_KEY, data: { name: 'Aria', stats: s.hunters[0]!.stats } }, { key: P2_KEY, data: { name: 'Bram', stats: s.hunters[1]!.stats } }],
      s.hunters,
    );
    expect(roomRes.from).toBe('room');
    const roomStrip = session1Strip(makeInput({ seats: roomRes }));
    expect(roomStrip.seatSource.readyLine).toBe(`${LEDGER_WORDS.gmReadySeatsLabel}: Aria, Bram.`);
    expect(roomStrip.seatSource.chip).toBe(STRIP_WORDS.seatChipRoom);
    expect(roomStrip.seatSource.notice).toContain('names each player\'s hunter');

    const phoneRes = ledgerSeatsOf([], s.hunters.slice(0, 2));
    expect(phoneRes.from).toBe('phone');
    const phoneStrip = session1Strip(makeInput({ seats: phoneRes }));
    expect(phoneStrip.seatSource.readyLine).toBe(`${LEDGER_WORDS.gmReadySeatsLabel}: Dolan Kestrel, Nadia Cho.`);
    expect(phoneStrip.seatSource.chip).toBe('Hunters on this phone');
    expect(phoneStrip.seatSource.notice).toContain('hunters on this phone');
    expect(phoneStrip.seatSource.notice).not.toContain('local sample hunters');
    expect(phoneStrip.seatSource.notice).toContain('names each player\'s hunter');

    const noneRes = ledgerSeatsOf([], []);
    expect(noneRes.from).toBe('none');
    const noneStrip = session1Strip(makeInput({ seats: noneRes }));
    expect(noneStrip.seatSource.readyLine).toBe(`${LEDGER_WORDS.gmReadySeatsLabel}: none.`);
    expect(noneStrip.seatSource.chip).toBe('No hunters');
    expect(noneStrip.seatSource.notice).toContain('names each player\'s hunter');
  });

  test('fight link covers start-fight, active-fight, and missing-gate states cleanly', () => {
    const s = baseSaveWithStarter();
    const gate = starterGate(s)!;
    expect(stripFightStateOf(null, { gate: null, monsters: {} }, gate)).toBe('none');
    expect(stripFightStateOf({} as Save['fight'], { gate: gate.id, monsters: {} }, gate)).toBe('this-gate');
    expect(stripFightStateOf({} as Save['fight'], { gate: saveId('g', 999), monsters: {} }, gate)).toBe('other');

    const ready = session1Strip(makeInput({ gate, fight: 'none' }));
    expect(ready.fightLink).toEqual({
      kind: 'start-fight',
      button: 'Open Gates',
      reloadButton: 'Load Ledger fights',
      helper: 'Tap Load Ledger fights to refresh Tidewall Cannery Gate, or tap Open Gates to inspect it.',
      gateId: gate.id,
    });

    const active = session1Strip(makeInput({ gate, fight: 'this-gate' }));
    expect(active.fightLink.kind).toBe('active-fight');
    expect(active.fightLink.button).toBe('Open active fight');

    const otherFight = session1Strip(makeInput({ gate: null, fight: 'other' }));
    expect(otherFight.fightLink.kind).toBe('active-fight');

    const missing = session1Strip(makeInput({ gate: null, fight: 'none' }));
    expect(missing.fightLink).toEqual({
      kind: 'missing-gate',
      button: 'Open Gates',
      reloadButton: 'Load Ledger fights',
      helper: 'Tidewall Cannery Gate is not in this campaign. Tap Load Ledger fights to add it, or tap Open Gates to add a gate yourself.',
      gateId: null,
    });

    // Cleared Tidewall gate with STARTER_GATE.bossId reports both fights done (never "is not in this campaign").
    const clearedGate = transition(gate, { type: 'clear', day: s.world.day });
    const clearedSave: Save = { ...s, gates: [clearedGate] };
    expect(starterGate(clearedSave)).toBeNull();
    expect(clearedStarterGate(clearedSave)?.id).toBe(clearedGate.id);
    const clearedLegacySave: Save = {
      ...s,
      gates: [{ ...clearedGate, bossId: seedId<'m'>('head-usher') }],
    };
    expect(clearedStarterGate(clearedLegacySave)).toBeNull();

    const clearedStrip = session1Strip(makeInput({
      gate: null,
      clearedGate,
      fight: 'none',
    }));
    expect(clearedStrip.fightLink).toEqual({
      kind: 'cleared-gate',
      button: 'Open Gates',
      reloadButton: 'Load Ledger fights',
      helper: STRIP_WORDS.clearedGateHelp,
      gateId: clearedGate.id,
    });
    expect(clearedStrip.fightLink.helper).toContain('Both Cannery fights are done');
    expect(clearedStrip.fightLink.helper).not.toContain('is not in this campaign');
    const clearedWaveLine = clearedStrip.hooks.find(h => h.id === 'fight-hooks')!.lines.at(-1)!;
    expect(clearedWaveLine).toContain('is cleared');
    expect(clearedWaveLine).toContain('Both Cannery fights are done');
    expect(clearedWaveLine).not.toContain('not in this campaign yet');
  });

  test('legacy save with old Head Usher Tidewall gate shows upgrade/keep missing-gate help and hooks drawer never lists STARTER_GATE monsters for a different gate', () => {
    const s = baseSaveWithStarter();
    const oldGate = {
      ...s.gates[0]!,
      classOffer: true,
      bossId: seedId<'m'>('head-usher'),
      monsters: [
        { monsterId: seedId<'m'>('goblin'), count: 1, wave: 1 as const },
        { monsterId: seedId<'m'>('usher'), count: 2, wave: 2 as const },
      ],
    };
    const legacySave: Save = { ...s, gates: [oldGate] };
    expect(starterGate(legacySave)).toBeNull();
    expect(legacyStarterGateState(legacySave)).toBe('upgrade');

    // Unfought legacy gate: missing-gate card explains it is an older card and Load Ledger fights upgrades it (not "is not in this campaign").
    const legacyUpgradeStrip = session1Strip(makeInput({
      gate: starterGate(legacySave),
      legacyGate: legacyStarterGateState(legacySave),
      fight: 'none',
    }));
    expect(legacyUpgradeStrip.fightLink).toEqual({
      kind: 'missing-gate',
      button: 'Open Gates',
      reloadButton: 'Load Ledger fights',
      helper: STRIP_WORDS.legacyUpgradeGateHelp,
      gateId: null,
    });
    expect(legacyUpgradeStrip.fightLink.helper).toContain('older fight card');
    expect(legacyUpgradeStrip.fightLink.helper).toContain('Load Ledger fights');
    expect(legacyUpgradeStrip.fightLink.helper).toContain('upgrade');
    expect(legacyUpgradeStrip.fightLink.helper).not.toContain('is not in this campaign');

    // Hooks drawer app-wave line must never describe STARTER_GATE monsters for a legacy gate.
    const upgradeWaveLine = legacyUpgradeStrip.hooks.find(h => h.id === 'fight-hooks')!.lines.at(-1)!;
    expect(upgradeWaveLine).toContain('older fight card');
    expect(upgradeWaveLine).not.toContain('Brine Goblin Scrapper');
    expect(upgradeWaveLine).not.toContain('Harpoon Skirmisher');
    expect(upgradeWaveLine).not.toContain('Packing Brute');
    expect(upgradeWaveLine).not.toContain('Bone Shaman');

    // Started/boss-fell legacy gate: missing-gate card explains it stays as it is and Load Ledger fights adds a new Ledger gate.
    const startedLegacySave: Save = { ...s, gates: [{ ...oldGate, bossFell: true }] };
    expect(starterGate(startedLegacySave)).toBeNull();
    expect(legacyStarterGateState(startedLegacySave)).toBe('keep');
    const legacyKeepStrip = session1Strip(makeInput({
      gate: starterGate(startedLegacySave),
      legacyGate: legacyStarterGateState(startedLegacySave),
      fight: 'none',
    }));
    expect(legacyKeepStrip.fightLink.kind).toBe('missing-gate');
    expect(legacyKeepStrip.fightLink.helper).toBe(STRIP_WORDS.legacyKeepGateHelp);
    expect(legacyKeepStrip.fightLink.helper).toContain('older fight card');
    expect(legacyKeepStrip.fightLink.helper).not.toContain('is not in this campaign');
    const keepWaveLine = legacyKeepStrip.hooks.find(h => h.id === 'fight-hooks')!.lines.at(-1)!;
    expect(keepWaveLine).not.toContain('Brine Goblin Scrapper');

    // Edited Tidewall gate carrying different monsters also never claims STARTER_GATE monsters in the app-wave line.
    const editedGate = {
      ...s.gates[0]!,
      monsters: [{ monsterId: seedId<'m'>('goblin'), count: 4, wave: 1 as const }],
    };
    const editedStrip = session1Strip(makeInput({ gate: editedGate, legacyGate: 'none', fight: 'none' }));
    const editedWaveLine = editedStrip.hooks.find(h => h.id === 'fight-hooks')!.lines.at(-1)!;
    expect(editedWaveLine).toContain('edited from the default Ledger waves');
    expect(editedWaveLine).not.toContain('Brine Goblin Scrapper');

    // Edited Tidewall gate NPC roster (e.g. Mara removed) also reports edited waves when libraryNpcs is passed.
    const maraId = s.library.npcs.find(n => n.name === 'Mara Vance')!.id;
    const withoutMaraGate = {
      ...s.gates[0]!,
      npcs: s.gates[0]!.npcs.filter(n => n.npcId !== maraId),
    };
    const defaultNpcStrip = session1Strip(makeInput({
      gate: s.gates[0]!,
      libraryNpcs: s.library.npcs,
      legacyGate: 'none',
      fight: 'none',
    }));
    expect(defaultNpcStrip.hooks.find(h => h.id === 'fight-hooks')!.lines.at(-1)!).toContain('Brine Goblin Scrapper');
    const editedNpcStrip = session1Strip(makeInput({
      gate: withoutMaraGate,
      libraryNpcs: s.library.npcs,
      legacyGate: 'none',
      fight: 'none',
    }));
    expect(editedNpcStrip.hooks.find(h => h.id === 'fight-hooks')!.lines.at(-1)!).toContain('edited from the default Ledger waves');

    // Missing Tidewall gate also never claims the gate in the app has STARTER_GATE monsters.
    const missingWaveLine = session1Strip(makeInput({ gate: null, legacyGate: 'none', fight: 'none' }))
      .hooks.find(h => h.id === 'fight-hooks')!.lines.at(-1)!;
    expect(missingWaveLine).toContain('not in this campaign yet');
    expect(missingWaveLine).not.toContain('Brine Goblin Scrapper');
  });

  test('open-at-mount rule opens only while a Ledger run is active, keeping unstarted Mission 1 collapsed so Party board leads', () => {
    const sStarter = baseSaveWithStarter();
    const gate = starterGate(sStarter)!;
    expect(ledgerOpenAtMount(null, gate)).toBe(false);

    const sBlank = newSave(GM_DEV);
    expect(starterGate(sBlank)).toBeNull();
    expect(ledgerOpenAtMount(null, starterGate(sBlank))).toBe(false);

    const started = startLedger(sBlank, { at: AT, room: null, R: RULES, seats: [{ key: P1_KEY, name: 'Hunter' }] }).save;
    expect(ledgerOpenAtMount(started.ledger, null)).toBe(true);

    // Cleared Tidewall gate with no run also stays collapsed
    const clearedGate = parseGate({ ...newGate(), id: saveId('g', 1), name: STARTER_GATE.name, status: 'cleared' })!;
    const sCleared: Save = { ...sBlank, gates: [clearedGate] };
    expect(starterGate(sCleared)).toBeNull();
    expect(ledgerOpenAtMount(null, starterGate(sCleared))).toBe(false);
  });

  test('hooksKept carries pre-run ticks into started run, clears on reset/end/new run, and parses with oneOf', () => {
    expect(parseHooksMemory(null)).toEqual(DEFAULT_HOOKS_MEMORY);
    expect(parseHooksMemory({ run: 'ldg1-abc', done: ['pim-revive', 'bogus-id', 'pim-revive'], open: true, primerRead: true })).toEqual({
      run: 'ldg1-abc',
      done: ['pim-revive'],
      open: true,
      primerRead: true,
    });

    // Pre-run ticks carry into the run that starts next
    const preRun = { run: null, done: ['pim-revive', 'crying-man'] as const, open: true, primerRead: true };
    const carried = hooksKept(preRun, 'ldg1-abc');
    expect(carried).toEqual({ run: 'ldg1-abc', done: ['pim-revive', 'crying-man'], open: true, primerRead: true });

    // Same run preserves ticks across reloads
    expect(hooksKept(carried, 'ldg1-abc')).toEqual(carried);

    // Ending or resetting clears ticks and primerRead, keeping drawer open preference
    const ended = hooksKept(carried, null);
    expect(ended).toEqual({ run: null, done: [], open: true, primerRead: false });

    // Starting a different run clears previous run's ticks
    const nextRun = hooksKept(carried, 'ldg2-xyz');
    expect(nextRun).toEqual({ run: 'ldg2-xyz', done: [], open: true, primerRead: true });
    expect(hooksCheckedLine(2, 6)).toBe('2 of 6 checked');
  });

  test('headTiltDue detects Other reading, defiance marks, and slabWedge, and updates Hook 6 badge', () => {
    let s = startLedger(baseSaveWithStarter(), {
      at: AT,
      room: null,
      R: RULES,
      seats: [{ key: P1_KEY, name: 'Aria' }],
    }).save;
    expect(headTiltDue(null)).toBe(false);
    expect(headTiltDue(s.ledger)).toBe(false);
    expect(ledgerHooksOf(s.ledger).find(h => h.id === 'head-tilt')!.badge).toBeNull();

    // Wedge placed under stone slab triggers head tilt
    const sWedge = setCanneryFlag(s, 'slabWedge', true) as Save;
    expect(headTiltDue(sWedge.ledger)).toBe(true);
    expect(ledgerHooksOf(sWedge.ledger).find(h => h.id === 'head-tilt')!.badge).toBe(LEDGER_HOOK_WORDS.headTiltBadge);
    expect(session1Strip(makeInput({ run: sWedge.ledger })).headTiltNote).toBe(STRIP_WORDS.headTiltDueNote);

    // Defiance mark (bookDamaged / termsChallenged) triggers head tilt
    const sHall = sealHall(s, { at: AT, R: RULES }) as Save;
    const sDefy = ledgerDefiance(sHall, 'bookDamaged') as Save;
    expect(headTiltDue(sDefy.ledger)).toBe(true);

    // Other reading triggers head tilt
    const sOther = ledgerRuleReading(sHall, { ruling: 'holds', method: 'other', at: AT, R: RULES }) as Save;
    expect(headTiltDue(sOther.ledger)).toBe(true);

    // formFiled helper
    expect(formFiled(s.ledger!.seats[0]!)).toBe(false);
    const sFiled = recordForm14B(s, { key: P1_KEY, name: 'Aria', promise: 'P', beneficiary: '', keepsake: '' }) as Save;
    expect(formFiled(sFiled.ledger!.seats[0]!)).toBe(true);
  });

  test('doc pin: every hook line at default RULES appears verbatim in docs/gm/ledger.md, known answers equal LEDGER_PAGE_META, waves equal STARTER_GATE', async () => {
    const gmDoc = await Bun.file(`${ROOT}/docs/gm/ledger.md`).text();
    const hooks = ledgerHooksOf(null, [], RULES);
    expect(hooks.map(h => h.id)).toEqual([...LEDGER_HOOK_IDS]);
    expect(hooks).toHaveLength(7);

    for (const h of hooks) {
      expect(h.lines.length).toBeGreaterThan(0);
      for (const line of h.lines) {
        expect(gmDoc, `hook "${h.id}" line must appear verbatim in docs/gm/ledger.md`).toContain(line);
        expect(line, `hook "${h.id}" line must not reference a missing in-app section`).not.toContain('see Solo play below');
      }
    }

    // Hook 1 uses reviveCardLine(R) and follows custom Rules
    const hook1 = hooks.find(h => h.id === 'pim-revive')!;
    expect(hook1.lines[0]).toBe(reviveCardLine(RULES));
    expect(hook1.lines[1]).toBe(eRankWagesLine(RULES));
    expect(hook1.lines[2]).toBe(eRankCapLine(RULES));
    const customRules = { ...RULES, revivePrices: RULES.revivePrices * 2 };
    const customHook1 = ledgerHooksOf(null, [], customRules).find(h => h.id === 'pim-revive')!;
    expect(customHook1.lines[0]).toBe(reviveCardLine(customRules));
    expect(customHook1.lines[0]).not.toBe(hook1.lines[0]);

    // Hook 3 uses CANNERY_FLAG_LABELS seraBondNamed label
    const hook3 = hooks.find(h => h.id === 'sera-favor')!;
    const seraFlag = CANNERY_FLAG_LABELS.find(([k]) => k === 'seraBondNamed')![1];
    expect(hook3.lines[0]).toContain(seraFlag);

    // Hook 4 wave note derives from STARTER_GATE with plural counts; the Ledger card carries no class-offer warning
    const waveNote = starterGateWavesNote();
    expect(waveNote).toContain(STARTER_GATE.name);
    expect(waveNote).toContain('Wave 1 (3 Brine Goblin Scrappers, 1 Harpoon Skirmisher)');
    expect(waveNote).toContain('Wave 2 (2 Brine Goblin Scrappers, 1 Packing Brute, 1 Bone Shaman, 1 Goblin Chief)');
    expect(waveNote).not.toContain('Head Usher');
    expect(waveNote).not.toContain('class offer');
    expect(hooks.find(h => h.id === 'fight-hooks')!.lines).toContain(waveNote);

    // Hook 5 known poem answers equal LEDGER_PAGE_META
    const hook5 = hooks.find(h => h.id === 'poem-answers')!;
    expect(hook5.lines).toEqual(knownAnswerLines());
    for (let i = 0; i < LEDGER_PAGES.length; i++) {
      const meta = LEDGER_PAGE_META[LEDGER_PAGES[i]!];
      expect(hook5.lines[i]).toContain(meta.fullName);
      expect(hook5.lines[i]).toContain(meta.knownAnswer);
      for (const seal of meta.sealLabels) {
        expect(hook5.lines[i]).toContain(seal);
      }
    }

    // Hook 6 carries ONLY the head-tilt rule (no unsourced lore, no Watcher twist)
    const hook6 = hooks.find(h => h.id === 'head-tilt')!;
    expect(hook6.title).toBe('Head-tilt rule');
    expect(hook6.lines).toHaveLength(1);
    expect(hook6.lines[0]!.toLowerCase()).not.toContain('watcher');
    expect(hook6.lines[0]!.toLowerCase()).not.toContain('sponsor');
    expect(hook6.lines[0]!.toLowerCase()).not.toContain('camera');
    expect(hook6.lines[0]!.toLowerCase()).not.toContain('viewer');
    expect(hook6.lines[0]!.toLowerCase()).not.toContain('hosts');
  });

  test('stripHeaderSummary matches session1Strip summary and ticks cleanly without DOM', () => {
    const s = baseSaveWithStarter();
    const started = startLedger(s, { at: AT, room: null, R: RULES, seats: [{ key: P1_KEY, name: 'Aria' }] }).save;
    const sealed = sealHall(started, { at: AT, R: RULES }) as Save;
    const held = ledgerRuleReading(sealed, { ruling: 'holds', at: AT, R: RULES }) as Save;
    const head = stripHeaderSummary(held.ledger, AT_MS + 40_000);
    expect(head.summary).toBe('Hall · Page 1 of 4 (Greer) · 0:05');
    expect(head.timerStage).toBe('crit');
    expect(head.timerLeftMs).toBe(5_000);
    // Unused import guard check
    const h = makeHunter({ seq: 1, settings: s.settings }, 'Test', RULES, new Date(AT));
    expect(h.hunter.name).toBe('Test');
  });

  test('solo (1-seat) strip uses singular seat chip, Cannery/Hall/Dark/Pier instructions, and collapsed summaries', () => {
    let s = baseSaveWithStarter();
    const gate = starterGate(s);
    const soloSeats = ledgerSeatsOf(
      [{ key: P1_KEY, data: { name: 'Aria', stats: s.hunters[0]!.stats } }],
      s.hunters,
    );
    expect(soloSeats.from).toBe('room');
    expect(soloSeats.names).toEqual(['Aria']);

    const step = (over: Partial<StripInput> = {}) => session1Strip(makeInput({
      run: s.ledger,
      seats: soloSeats,
      gate,
      primerRead: true,
      ...over,
    }));

    const sIdle = step();
    expect(sIdle.seatSource.chip).toBe(STRIP_WORDS.seatChipRoomSolo);
    expect(sIdle.seatSource.readyLine).toBe(`${LEDGER_WORDS.gmReadySeatsLabel}: Aria.`);
    expect(sIdle.seatSource.notice).toContain('1 player phone is seated.');
    expect(sIdle.seatSource.notice).toContain('run solo with NPC companions');

    // Cannery 0 of 1 -> 1 of 1
    s = startLedger(s, { at: AT, room: ROOM, R: RULES, seats: soloSeats.seats }).save;
    const sCannery0 = step();
    expect(sCannery0.summary).toBe('Cannery · waiting on Form 14-B');
    expect(sCannery0.instruction).toContain('Form 14-B filed: 0 of 1.');
    expect(sCannery0.instruction).toContain('NPC veterans');

    s = recordForm14B(s, { key: P1_KEY, name: 'Aria', promise: 'Home', beneficiary: 'Hana', keepsake: 'Locket' }) as Save;
    const sCannery1 = step();
    expect(sCannery1.summary).toBe('Cannery · ready to seal');
    expect(sCannery1.instruction).toContain('Form 14-B filed: 1 of 1.');

    // Hall reading -> verdict -> immediate settle -> Mara -> Sera -> Dark -> Pier
    s = sealHall(s, { at: AT, R: RULES }) as Save;
    const sRead = step();
    expect(sRead.instruction).toContain('all three clue shards');
    expect(sRead.instruction).toContain('hunter\'s spoken answer');

    s = ledgerRuleReading(s, { ruling: 'holds', method: 'known', at: AT, R: RULES }) as Save;
    const sVerdict = step({ nowMs: AT_MS });
    expect(sVerdict.instruction).toBe(gmVerdictHelperLine('greer', undefined, undefined, true));

    // Advance straight through Greer, Park, Mara, Sera with 1 seat
    s = ledgerRecordStance(s, { at: AT, today: TODAY, R: RULES, hunterKey: P1_KEY, stance: 'sign' }) as Save;
    s = ledgerRuleReading(s, { ruling: 'holds', method: 'known', at: AT, R: RULES }) as Save;
    s = ledgerRecordStance(s, { at: AT, today: TODAY, R: RULES, hunterKey: P1_KEY, stance: 'sign' }) as Save;
    s = ledgerRuleReading(s, { ruling: 'holds', method: 'known', at: AT, R: RULES }) as Save;
    s = ledgerRecordStance(s, { at: AT, today: TODAY, R: RULES, hunterKey: P1_KEY, stance: 'sign' }) as Save;
    s = ledgerNextPage(s, { at: AT, R: RULES }) as Save;
    s = ledgerRecordStance(s, { at: AT, today: TODAY, R: RULES, hunterKey: P1_KEY, stance: 'sign' }) as Save;

    const sDark = step();
    expect(sDark.instruction).toContain('The private verdict and final speech are on the player\'s phone.');

    s = ledgerLeaveDark(s, { at: AT, R: RULES }) as Save;
    const sPier = step();
    expect(sPier.summary).toBe('Pier · Class offer');
    expect(sPier.instruction).toContain('lifts the hunter\'s Cap chip to Cap: none.');
  });

  test('import lint: only src/views/ledger.js imports ledger-strip.ts, and only ledger-strip.ts imports ledger-hooks.ts', async () => {
    const findImporters = (files: readonly { file: string; text: string }[], target: string): string[] => {
      const importRe = /\b(?:import|export)\b[\s\S]*?\bfrom\s*['"]([^'"]+)['"]/g;
      const hits: string[] = [];
      for (const { file, text } of files) {
        const clean = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
        for (const m of clean.matchAll(importRe)) {
          const resolved = join(file, '..', m[1]!);
          if (resolved === target) {
            hits.push(file);
            break;
          }
        }
      }
      return hits.sort();
    };

    // Self-test: synthetic bad import from a player view is caught
    expect(findImporters([
      { file: 'src/views/status.js', text: "import { session1Strip } from '../core/ledger-strip.ts';" },
      { file: 'src/views/ledger.js', text: "import { session1Strip } from '../core/ledger-strip.ts';" },
    ], 'src/core/ledger-strip.ts')).toEqual(['src/views/ledger.js', 'src/views/status.js']);

    const names = (await readdir(`${ROOT}/src`, { recursive: true }))
      .filter(n => /\.(ts|js)$/.test(n))
      .sort();
    const files = await Promise.all(
      names.map(async name => ({ file: `src/${name}`, text: await Bun.file(`${ROOT}/src/${name}`).text() })),
    );

    expect(
      findImporters(files, 'src/core/ledger-strip.ts'),
      'only src/views/ledger.js may import src/core/ledger-strip.ts (GM-only boundary)',
    ).toEqual(['src/views/ledger.js']);
    expect(
      findImporters(files, 'src/core/ledger-hooks.ts'),
      'only src/core/ledger-strip.ts may import src/core/ledger-hooks.ts (GM-only boundary)',
    ).toEqual(['src/core/ledger-strip.ts']);
  });
});
