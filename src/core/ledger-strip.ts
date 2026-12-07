// ledger-strip.ts: pure GM-only Session 1 strip derivation for the GM tab's top section (`.gm-sec[data-sec="ledger"]`).
// Derives the nine-step run-order rail, collapsed live summary, single plain instruction per state, seat-source state,
// Tidewall fight-link state, and GM-only table hooks checklist. Imported only by `src/views/ledger.js` (enforced by
// `tests/ledger-strip.test.ts`). Pure.
import type { Gate } from './gates/gate.ts';
import {
  LEDGER_PAGE_META,
  LEDGER_WORDS,
  formatChoiceTime,
  gmMaraSettledCue,
  gmVerdictHelperLine,
  wipeOutcomeLine,
} from './ledger-copy.ts';
import {
  CANNERY_FLAG_LABELS,
  LEDGER_HOOK_IDS,
  LEDGER_HOOK_WORDS,
  hooksCheckedLine,
  hooksKept,
  ledgerHooksOf,
  parseHooksMemory,
} from './ledger-hooks.ts';
import type { LedgerHook, LedgerHookId, LedgerHooksMemory } from './ledger-hooks.ts';
import { ledgerChoiceLeftMs, ledgerChoiceStage } from './ledger-types.ts';
import type { LedgerChoiceStage, LedgerPhase, LedgerRun } from './ledger-types.ts';
import { formFiled, headTiltDue, isLedgerSoloSeats, partyEndingOf } from './ledger.ts';
import type { LedgerSeatSource, LedgerSeatsResult } from './ledger.ts';
import { RULES } from './rules.ts';
import type { Rules } from './rules.ts';
import type { RoomCode } from './ids.ts';
import type { Npc } from './registry/npcs.ts';
import type { Save } from './save.ts';
import { latestSentForCue, sentLandingCount, sentLandingLine } from './sent-cards.ts';
import type { ReceiptSheet, SentCard } from './sent-cards.ts';
import { LEDGER_LOAD_WORDS } from './ledger-load.ts';
import type { LedgerStagedFight } from './ledger-load.ts';
import { LEDGER_NPC_NAMES } from './starter.ts';
import type { LegacyStarterGateState } from './starter.ts';

export {
  CANNERY_FLAG_LABELS,
  LEDGER_HOOK_IDS,
  LEDGER_HOOK_WORDS,
  hooksCheckedLine,
  hooksKept,
  ledgerHooksOf,
  parseHooksMemory,
};
export type { LedgerHook, LedgerHookId, LedgerHooksMemory };

/** The nine Session 1 strip steps in run order. */
export const STRIP_STEP_IDS = [
  'primer',
  'start',
  'flags',
  'seal',
  'readings',
  'timer',
  'next',
  'pier',
  'end',
] as const;

export type StripStepId = (typeof STRIP_STEP_IDS)[number];

/** Status of one step on the run-order rail. */
export type StripStepState = 'done' | 'now' | 'ahead';

/** One step pill rendered on the Session 1 run-order rail. */
export type StripStep = {
  readonly id: StripStepId;
  readonly label: string;
  readonly state: StripStepState;
};

/** Exact labels for the nine run-order rail pills. */
export const STRIP_STEP_LABELS: Readonly<Record<StripStepId, string>> = {
  primer: '1. Primer',
  start: '2. Start',
  flags: '3. Flags',
  seal: '4. Seal',
  readings: '5. Readings',
  timer: '6. Timer',
  next: '7. Next page',
  pier: '8. Pier',
  end: '9. End',
};

/** Plain GM-facing copy constants for the Session 1 strip. */
export const STRIP_WORDS = {
  donePrefix: 'Done: ',
  railLabel: 'Session 1 steps',
  startFightHelp: 'Tap Load Ledger fights to refresh Tidewall Cannery Gate, or tap Open Gates to inspect it.',
  activeFightButton: 'Open active fight',
  activeFightHelp: 'A fight is running. Tap Open active fight to return to Combat.',
  openGatesButton: 'Open Gates',
  clearedGateHelp: 'Tidewall Cannery Gate is cleared. Both Cannery fights are done. Tap Load Ledger fights if you want to add a fresh Tidewall gate.',
  missingGateHelp: 'Tidewall Cannery Gate is not in this campaign. Tap Load Ledger fights to add it, or tap Open Gates to add a gate yourself.',
  legacyUpgradeGateHelp: 'Tidewall Cannery Gate in Gates uses an older fight card. Tap Load Ledger fights to upgrade it to the Ledger fight card, or tap Open Gates to inspect it.',
  legacyKeepGateHelp: 'Tidewall Cannery Gate in Gates uses an older fight card and is marked as raiding or already has a fight or a fallen boss. Tap Load Ledger fights to leave it as it is and add a new Ledger gate, or tap Open Gates.',
  seatChipRoom: 'Player phones',
  seatChipRoomSolo: 'Player phone',
  seatChipPhone: 'Hunters on this phone',
  seatChipNone: 'No hunters',
  showPicturesButton: 'Show pictures to the table',
  playIntroButton: 'Play intro cards',
  createRoomButton: 'Create room',
  invitePlayersButton: 'Invite players',
  headTiltDueNote: 'GM note: One unscripted public act occurred. Deliver the single unremarked head tilt once in the good-entity scene (never explain it).',
  headTiltNoneNote: 'GM note: No unscripted public act recorded for head tilt.',
} as const;

/** Whether a fight is currently running on the Tidewall starter gate, on another fight, or not at all. */
export type StripFightState = 'none' | 'this-gate' | 'other';

/** Derived Tidewall fight-link block shown during Cannery. */
export type StripFightLink =
  | { readonly kind: 'start-fight'; readonly button: string; readonly reloadButton: string; readonly helper: string; readonly gateId: string }
  | { readonly kind: 'active-fight'; readonly button: string; readonly helper: string; readonly gateId: string | null }
  | { readonly kind: 'cleared-gate'; readonly button: string; readonly reloadButton: string; readonly helper: string; readonly gateId: string }
  | { readonly kind: 'missing-gate'; readonly button: string; readonly reloadButton: string; readonly helper: string; readonly gateId: null };

/** Derived seat-source presentation for the Start step. */
export type StripSeatSourceView = {
  readonly from: LedgerSeatSource;
  readonly readyLine: string;
  readonly chip: string;
  readonly notice: string;
};

/** Inputs to `session1Strip`, read from the save, room seat, device memory, and clock by the view. */
export type StripInput = {
  readonly run: LedgerRun | null;
  readonly seats: LedgerSeatsResult;
  readonly inRoom: boolean;
  readonly roomsOn: boolean;
  readonly primerOn: boolean;
  readonly primerRead: boolean;
  readonly gate: Gate | null;
  readonly clearedGate?: Gate | null;
  readonly legacyGate?: LegacyStarterGateState;
  readonly libraryNpcs?: readonly Pick<Npc, 'id' | 'name'>[];
  readonly fight: StripFightState;
  readonly nowMs: number;
  readonly capLabel: string;
  readonly hooksDone?: readonly LedgerHookId[];
  readonly stagedFights?: readonly LedgerStagedFight[];
  readonly npcCount?: number;
  /** Room code, GM sent cards, and remote sheet receipts for deriving "Landed on X of Y phones" on hook rows. */
  readonly room?: RoomCode | null;
  readonly sentCards?: readonly SentCard[];
  readonly receiptSheets?: readonly ReceiptSheet[];
};

/** Complete derived state of the GM tab's Session 1 strip. */
export type Session1Strip = {
  readonly steps: readonly StripStep[];
  readonly currentStep: StripStepId;
  readonly summary: string;
  readonly timerLeftMs: number | null;
  readonly timerStage: LedgerChoiceStage | null;
  readonly instruction: string;
  readonly seatSource: StripSeatSourceView;
  readonly fightLink: StripFightLink;
  readonly stagedFights: readonly LedgerStagedFight[];
  readonly npcCount: number;
  readonly npcTotal: number;
  readonly headTiltDue: boolean;
  readonly headTiltNote: string;
  readonly hooks: readonly LedgerHook[];
  readonly hooksDoneCount: number;
  readonly hooksTotal: number;
};

/** Derives `StripFightState` from the save's active fight and the starter gate. */
export function stripFightStateOf(
  fight: Save['fight'],
  fightRefs: Save['fightRefs'],
  gate: Pick<Gate, 'id'> | null,
): StripFightState {
  if (!fight) return 'none';
  if (gate && fightRefs?.gate === gate.id) return 'this-gate';
  return 'other';
}

const PHASE_STEP = {
  cannery: (run: LedgerRun): StripStepId => {
    const total = run.seats.length;
    const filed = run.seats.filter(formFiled).length;
    return total > 0 && filed === total ? 'seal' : 'flags';
  },
  hall: (run: LedgerRun): StripStepId => {
    const page = run.pages[run.currentPage]!;
    if (page.state === 'reading') return 'readings';
    if (page.state === 'verdict') return 'timer';
    if (page.state === 'resolved') return 'next';
    return page.id === 'sera' ? 'timer' : 'readings';
  },
  dark: (): StripStepId => 'next',
  pier: (run: LedgerRun): StripStepId => (run.sevenNamesShown ? 'end' : 'pier'),
  wipe: (): StripStepId => 'end',
} satisfies Record<LedgerPhase, (run: LedgerRun) => StripStepId>;

function currentStepOf(run: LedgerRun | null, primerOn: boolean, primerRead: boolean): StripStepId {
  if (!run) return primerOn || primerRead ? 'start' : 'primer';
  return PHASE_STEP[run.phase](run);
}

/**
 * Computes the collapsed header summary string and live timer urgency stage for `#gm-hsum-ledger`.
 * Shared by `session1Strip` and the 100 ms countdown tick so the collapsed clock stays live in place.
 */
export function stripHeaderSummary(
  run: LedgerRun | null,
  nowMs: number,
): { readonly summary: string; readonly timerLeftMs: number | null; readonly timerStage: LedgerChoiceStage | null } {
  if (!run) return { summary: 'Not started', timerLeftMs: null, timerStage: null };
  if (run.phase === 'cannery') {
    const total = run.seats.length;
    const filed = run.seats.filter(formFiled).length;
    const summary = total > 0 && filed === total
      ? 'Cannery · ready to seal'
      : isLedgerSoloSeats(run.seats)
        ? 'Cannery · waiting on Form 14-B'
        : `Cannery · ${filed} of ${total} forms filed`;
    return { summary, timerLeftMs: null, timerStage: null };
  }
  if (run.phase === 'hall') {
    const page = run.pages[run.currentPage]!;
    const meta = LEDGER_PAGE_META[page.id];
    const prefix = `Hall · Page ${run.currentPage + 1} of 4 (${meta.shortName})`;
    if (page.state === 'verdict') {
      const left = ledgerChoiceLeftMs(page, nowMs) ?? 0;
      return {
        summary: `${prefix} · ${formatChoiceTime(left)}`,
        timerLeftMs: left,
        timerStage: ledgerChoiceStage(left),
      };
    }
    if (page.state === 'resolved') {
      return { summary: `${prefix} · Settled`, timerLeftMs: null, timerStage: null };
    }
    return { summary: `${prefix} · Reading`, timerLeftMs: null, timerStage: null };
  }
  if (run.phase === 'dark') {
    return { summary: 'Dark room · Move to pier', timerLeftMs: null, timerStage: null };
  }
  if (run.phase === 'pier') {
    const offersSummary = isLedgerSoloSeats(run.seats) ? 'Pier · Class offer' : 'Pier · Class offers';
    return {
      summary: run.sevenNamesShown ? 'Pier · End Ledger run' : offersSummary,
      timerLeftMs: null,
      timerStage: null,
    };
  }
  return { summary: 'Wipe · End Ledger run', timerLeftMs: null, timerStage: null };
}

function seatSourceViewOf(seats: LedgerSeatsResult): StripSeatSourceView {
  if (seats.from === 'room') {
    const solo = isLedgerSoloSeats(seats.seats);
    return {
      from: 'room',
      readyLine: `${LEDGER_WORDS.gmReadySeatsLabel}: ${seats.names.join(', ')}.`,
      chip: solo ? STRIP_WORDS.seatChipRoomSolo : STRIP_WORDS.seatChipRoom,
      notice: solo
        ? '1 player phone is seated. Tap Start The Ledger to run solo with NPC companions, or wait for more players to join.'
        : 'Check that Ready seats names each player\'s hunter, then tap Start The Ledger.',
    };
  }
  if (seats.from === 'phone') {
    return {
      from: 'phone',
      readyLine: `${LEDGER_WORDS.gmReadySeatsLabel}: ${seats.names.join(', ')}.`,
      chip: STRIP_WORDS.seatChipPhone,
      notice: 'These are hunters on this phone. Wait until Ready seats names each player\'s hunter before you tap Start The Ledger, or start now with the hunters on this phone.',
    };
  }
  return {
    from: 'none',
    readyLine: `${LEDGER_WORDS.gmReadySeatsLabel}: none.`,
    chip: STRIP_WORDS.seatChipNone,
    notice: 'Have at least one player join the room so Ready seats names each player\'s hunter, or add a hunter on this phone before you tap Start The Ledger.',
  };
}

function fightLinkOf(
  gate: Gate | null,
  fight: StripFightState,
  legacyGate: LegacyStarterGateState = 'none',
  clearedGate: Gate | null = null,
): StripFightLink {
  if (fight !== 'none') {
    return {
      kind: 'active-fight',
      button: STRIP_WORDS.activeFightButton,
      helper: STRIP_WORDS.activeFightHelp,
      gateId: gate?.id ?? null,
    };
  }
  if (gate) {
    return {
      kind: 'start-fight',
      button: STRIP_WORDS.openGatesButton,
      reloadButton: LEDGER_LOAD_WORDS.reloadFightsButton,
      helper: STRIP_WORDS.startFightHelp,
      gateId: gate.id,
    };
  }
  if (clearedGate) {
    return {
      kind: 'cleared-gate',
      button: STRIP_WORDS.openGatesButton,
      reloadButton: LEDGER_LOAD_WORDS.reloadFightsButton,
      helper: STRIP_WORDS.clearedGateHelp,
      gateId: clearedGate.id,
    };
  }
  const helper = legacyGate === 'upgrade'
    ? STRIP_WORDS.legacyUpgradeGateHelp
    : legacyGate === 'keep'
      ? STRIP_WORDS.legacyKeepGateHelp
      : STRIP_WORDS.missingGateHelp;
  return {
    kind: 'missing-gate',
    button: STRIP_WORDS.openGatesButton,
    reloadButton: LEDGER_LOAD_WORDS.reloadFightsButton,
    helper,
    gateId: null,
  };
}

function instructionOf(
  input: StripInput,
  currentStep: StripStepId,
  seatSource: StripSeatSourceView,
): string {
  const { run } = input;
  if (!run) {
    if (currentStep === 'primer') {
      if (input.inRoom) {
        return 'Read the world primer aloud (4 minutes). Tap Show primer to players when you want players to read it in the ? guide.';
      }
      if (input.roomsOn) {
        return 'Read the world primer aloud (4 minutes). Tap Create room when you are ready for players to join.';
      }
      return 'Read the world primer aloud (4 minutes), then tap Start The Ledger.';
    }
    return seatSource.notice;
  }
  const solo = isLedgerSoloSeats(run.seats);
  if (run.phase === 'cannery') {
    const total = run.seats.length;
    const filed = run.seats.filter(formFiled).length;
    const flagsSet = Object.values(run.canneryFlags).filter(Boolean).length;
    if (currentStep === 'seal') {
      return solo
        ? `Form 14-B filed: ${filed} of ${total}. Flags set: ${flagsSet} of 5. Flags stay editable until you tap Seal the hall to open Page 1.`
        : `Forms filed: ${filed} of ${total}. Flags set: ${flagsSet} of 5. Flags stay editable until you tap Seal the hall to open Page 1.`;
    }
    return solo
      ? `Form 14-B filed: ${filed} of ${total}. Flags set: ${flagsSet} of 5. Wait for Form 14-B on the player phone, run the cannery fights with the NPC veterans, and toggle flags. Flags stay editable until you seal the hall.`
      : `Forms filed: ${filed} of ${total}. Flags set: ${flagsSet} of 5. Wait for Form 14-B on each phone, run the cannery fights, and toggle flags. Flags stay editable until you seal the hall.`;
  }
  if (run.phase === 'hall') {
    const page = run.pages[run.currentPage]!;
    if (page.state === 'reading') {
      return solo
        ? 'There is no timer on the reading stage. The player sees all three clue shards on their phone. Confirm the hunter\'s spoken answer aloud, pick Known way or Other, then tap Holds or Fails.'
        : 'There is no timer on the reading stage. Confirm the party\'s answer aloud, pick Known way or Other, then tap Holds or Fails.';
    }
    if (page.state === 'verdict') {
      return gmVerdictHelperLine(page.id, undefined, undefined, solo);
    }
    if (page.id === 'mara') {
      return gmMaraSettledCue();
    }
    return 'Reading failed. Read the cold stone line aloud, then tap Open next page when ready.';
  }
  if (run.phase === 'dark') {
    const ending = partyEndingOf(run);
    return solo
      ? `The private verdict and final speech are on the player's phone. Clean readings: ${ending.read} of 3. Check the ending cues below, then tap Move to pier.`
      : `Private verdicts and final speeches are on each player's phone. Clean readings: ${ending.read} of 3. Check the ending cues below, then tap Move to pier.`;
  }
  if (run.phase === 'pier') {
    if (run.sevenNamesShown) {
      return 'Final page shown. Tap End Ledger run when you are done.';
    }
    return solo
      ? 'Read surviving veterans\' pier lines aloud, tap Open class offer, and grant any earned title. Opening the offer lifts the hunter\'s Cap chip to Cap: none.'
      : 'Read surviving veterans\' pier lines aloud, tap Open class offer one hunter at a time, and grant earned titles. The first offer lifts the table Cap chip to Cap: none.';
  }
  return wipeOutcomeLine(input.capLabel);
}

/** Pure derivation of the GM tab's Session 1 strip from the current run, seats, room state, gate, fight, and hooks. */
export function session1Strip(input: StripInput, R: Rules = RULES): Session1Strip {
  const currentStep = currentStepOf(input.run, input.primerOn, input.primerRead);
  const currentIdx = STRIP_STEP_IDS.indexOf(currentStep);
  const steps: StripStep[] = STRIP_STEP_IDS.map((id, idx) => ({
    id,
    label: STRIP_STEP_LABELS[id],
    state: idx < currentIdx ? 'done' : idx === currentIdx ? 'now' : 'ahead',
  }));
  const { summary, timerLeftMs, timerStage } = stripHeaderSummary(input.run, input.nowMs);
  const seatSource = seatSourceViewOf(input.seats);
  const legacyGate = input.legacyGate ?? 'none';
  const clearedGate = input.clearedGate ?? null;
  const fightLink = fightLinkOf(input.gate, input.fight, legacyGate, clearedGate);
  const instruction = instructionOf(input, currentStep, seatSource);
  const tilt = headTiltDue(input.run);
  const baseHooks = ledgerHooksOf(input.run, input.hooksDone ?? [], R, {
    gate: input.gate,
    clearedGate,
    legacyGate,
    npcs: input.libraryNpcs,
  });
  const sentCards = input.sentCards ?? [];
  const receiptSheets = input.receiptSheets ?? [];
  const room = input.room ?? null;
  const hooks = baseHooks.map((h): LedgerHook => {
    if (!h.cue.card) return h;
    const sent = latestSentForCue(sentCards, h.cue.id, room);
    if (!sent) return h;
    const { landed, total } = sentLandingCount(sent, receiptSheets);
    return { ...h, landedLine: sentLandingLine(landed, total) };
  });
  const hooksDoneCount = hooks.filter(h => h.checked).length;

  return {
    steps,
    currentStep,
    summary,
    timerLeftMs,
    timerStage,
    instruction,
    seatSource,
    fightLink,
    stagedFights: input.stagedFights ?? [],
    npcCount: input.npcCount ?? 0,
    npcTotal: LEDGER_NPC_NAMES.length,
    headTiltDue: tilt,
    headTiltNote: tilt ? STRIP_WORDS.headTiltDueNote : STRIP_WORDS.headTiltNoneNote,
    hooks,
    hooksDoneCount,
    hooksTotal: hooks.length,
  };
}
