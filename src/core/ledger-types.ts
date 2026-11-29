// ledger-types.ts: leaf types, bounds, and boundary parsers for `Save.ledger` and `DOCS.ledger`.
// Sits below `save.ts`, `protocol.ts`, `ledger-copy.ts`, and `ledger.ts` so neither `save.ts` nor `protocol.ts`
// creates a cycle with the Ledger writer (`src/core/ledger.ts`). Pure.
import { timeOf } from './day.ts';
import { parseRoomCode, parseSaveId, parseSheetKey } from './ids.ts';
import type { ItemId, RoomCode, SheetKey } from './ids.ts';
import { oneOf } from './one-of.ts';
import { isObj } from './repair.ts';
import { isUniqueClass } from './registry/jobs.ts';
import type { UniqueClassName } from './registry/jobs.ts';

/** The four pages of The Ledger in order: three veterans, then Sera. */
export const LEDGER_PAGES = ['greer', 'park', 'mara', 'sera'] as const;
export type LedgerPageId = (typeof LEDGER_PAGES)[number];

/** The three veteran pages that require a joint reading before a crystal is offered. */
export const LEDGER_VETERAN_PAGES = ['greer', 'park', 'mara'] as const;
export type LedgerVeteranId = (typeof LEDGER_VETERAN_PAGES)[number];

/** High-level mission stage for The Ledger. */
export const LEDGER_PHASES = ['cannery', 'hall', 'dark', 'pier', 'wipe'] as const;
export type LedgerPhase = (typeof LEDGER_PHASES)[number];

/** State of one page inside the hall. */
export const LEDGER_PAGE_STATES = ['pending', 'reading', 'verdict', 'resolved'] as const;
export type LedgerPageState = (typeof LEDGER_PAGE_STATES)[number];

/** Settled record of one page: still open, Saved, Refused, or Not offered (wrong reading). */
export const LEDGER_PAGE_OUTCOMES = ['open', 'saved', 'refused', 'not-offered'] as const;
export type LedgerPageOutcome = (typeof LEDGER_PAGE_OUTCOMES)[number];

/** One hunter's private choice on a page whose crystal was offered. */
export const LEDGER_STANCES = ['sign', 'refuse', 'absent'] as const;
export type LedgerStance = (typeof LEDGER_STANCES)[number];

/** Public mark carved onto the stone page once the isolation slab sinks. */
export const LEDGER_STONE_MARKS = ['signed', 'said-no', 'walked-away', 'absent'] as const;
export type LedgerStoneMark = (typeof LEDGER_STONE_MARKS)[number];

/** How the table satisfied a veteran page's reading: known-way clues or creative Other method. */
export const LEDGER_READ_METHODS = ['known', 'other'] as const;
export type LedgerReadMethod = (typeof LEDGER_READ_METHODS)[number];

/** Per-player class path determined at the end of the hall (`pathOf`). Never sent to player phones. */
export const LEDGER_PATHS = ['none', 'good-mythic', 'bad-mythic', 'epic'] as const;
export type LedgerPath = (typeof LEDGER_PATHS)[number];

/** The two cosmetic titles earned from The Ledger (zero stats, no mechanical bonus). */
export const LEDGER_TITLE_NAMES = ['Zero Loss', 'Full Yield'] as const;
export type LedgerTitleName = (typeof LEDGER_TITLE_NAMES)[number];

/** Voice styling for a private dark-room verdict on a player phone (never names the class path). */
export const LEDGER_SPEECH_VOICES = ['book', 'good'] as const;
export type LedgerSpeechVoice = (typeof LEDGER_SPEECH_VOICES)[number];

/** Length of the threat-page decision window shown to players (45 seconds). */
export const LEDGER_CHOICE_MS = 45_000;
/** Invisible GM write grace after 0:00 so holds finished while time still showed survive two 1 s polls. */
export const LEDGER_CHOICE_GRACE_MS = 2_000;
/** Continuous press-and-hold duration required to commit a Ledger stance or GM proxy/walkaway action. */
export const LEDGER_HOLD_MS = 1_000;
/** Remaining-time threshold at which the timer bar turns amber and the automatic stall line appears (0:15). */
export const LEDGER_WARN_MS = 15_000;
/** Remaining-time threshold at which the timer bar turns crimson (0:05). */
export const LEDGER_CRIT_MS = 5_000;
/** Maximum hunters tracked in a Ledger run (2-player default, up to 6 supported). */
export const LEDGER_HUNTERS_MAX = 6;
/** Maximum length of one Form 14-B answer line. */
export const LEDGER_FORM_MAX = 140;
/** Maximum length of a displayed line in `DOCS.ledger`. */
export const LEDGER_TEXT_MAX = 320;
/** Maximum struck-lien / speech lines in a private verdict. */
export const LEDGER_LINES_MAX = 16;

/** Reversible cannery judgment flags on the owner's panel until the hall seals. */
export type LedgerCanneryFlags = {
  readonly greerSharedCover: boolean;
  readonly parkChalkMarked: boolean;
  readonly maraTeaShared: boolean;
  readonly seraBondNamed: boolean;
  readonly slabWedge: boolean;
};

export const DEFAULT_CANNERY_FLAGS: LedgerCanneryFlags = {
  greerSharedCover: false,
  parkChalkMarked: false,
  maraTeaShared: false,
  seraBondNamed: false,
  slabWedge: false,
};

/** Bureau Form 14-B intake answers recorded at the cordon for one hunter. */
export type LedgerForm14B = {
  readonly promise: string;
  readonly beneficiary: string;
  readonly keepsake: string;
  readonly keepsakeItemId: ItemId | null;
};

/** One hunter seated in the Ledger mission (local hunter id or remote sheet key). */
export type LedgerSeat = {
  /** Hunter id (local) or sheet key (remote). */
  readonly key: string;
  readonly name: string;
  /** 0 for Phone 1 (Shards A + C), 1 for Phone 2 (Shards B + C), etc. */
  readonly slot: number;
  readonly form: LedgerForm14B;
};

/** How a hunter's sealed stance was recorded on a page. */
export const LEDGER_STANCE_VIAS = ['book', 'proxy', 'walkaway', 'timeout'] as const;
export type LedgerStanceVia = (typeof LEDGER_STANCE_VIAS)[number];

/** One hunter's sealed stance entry on a page. */
export type LedgerStanceEntry = {
  readonly stance: LedgerStance;
  readonly via: LedgerStanceVia;
  readonly at: string;
};

/** Derived session-only lien displayed on a signer's own phone while in the hall. Never stored or written to Hunter. */
export type LedgerLien = {
  readonly hunterKey: string;
  readonly page: LedgerPageId;
  readonly personName: string;
  readonly bluffText: string;
};

/** Small real Save price recorded per signer on a resolved veteran page. */
export type LedgerPaid =
  | { readonly page: 'greer'; readonly keepsakeName: string | null }
  | { readonly page: 'park'; readonly gatePayVoid: true; readonly reviveFrom: 'free' | 'debt' | 'none'; readonly debtAdded: number }
  | { readonly page: 'mara'; readonly questTitle: string; readonly burdenApplied: boolean };

/** Full state of one page inside the GM's `Save.ledger`. */
export type LedgerPage = {
  readonly id: LedgerPageId;
  readonly state: LedgerPageState;
  readonly outcome: LedgerPageOutcome;
  readonly deathVariant: 'default' | 'flag';
  readonly readMethod: LedgerReadMethod | null;
  readonly notAnAnswerCount: number;
  readonly verdictAt: string | null;
  readonly stalled: boolean;
  readonly coldLine: string | null;
  readonly stances: Readonly<Record<string, LedgerStanceEntry>>;
  readonly stoneMarks: Readonly<Record<string, LedgerStoneMark>>;
  readonly paid: Readonly<Record<string, LedgerPaid>>;
  readonly sealedAt: string | null;
};

/** Per-player private verdict computed after Page 4 closes. Projected only to that player's phone. */
export type LedgerPrivateVerdict = {
  readonly hunterKey: string;
  readonly hunterName: string;
  readonly path: LedgerPath;
  readonly title: LedgerTitleName | null;
  readonly wrongStamp: string | null;
  readonly struckLines: readonly string[];
  readonly speechVoice: LedgerSpeechVoice;
  readonly bookAdmission: readonly string[];
  readonly speechLines: readonly string[];
  readonly offerPool: readonly UniqueClassName[];
  readonly offered: boolean;
  readonly titleGranted: boolean;
};

/** Reversible snapshot for the brief hidden undo before a page seals. */
export type LedgerUndoSnap = {
  readonly pageIndex: number;
  readonly page: LedgerPage;
};

/** Complete Ledger mission state stored on the GM's `Save.ledger`. Sole writer: `src/core/ledger.ts`. */
export type LedgerRun = {
  readonly id: string;
  readonly room: RoomCode | null;
  readonly startedAt: string;
  readonly phase: LedgerPhase;
  readonly seats: readonly LedgerSeat[];
  readonly canneryFlags: LedgerCanneryFlags;
  readonly bookDamaged: boolean;
  readonly termsChallenged: boolean;
  readonly currentPage: number;
  readonly pages: readonly [LedgerPage, LedgerPage, LedgerPage, LedgerPage];
  readonly verdicts: Readonly<Record<string, LedgerPrivateVerdict>>;
  readonly activeOfferKey: string | null;
  readonly sevenNamesShown: boolean;
  readonly undo: LedgerUndoSnap | null;
};

/** Stone-book signature row visible in the hall once the isolation slab sinks. */
export type LedgerStoneRow = {
  readonly name: string;
  readonly mark: LedgerStoneMark;
};

/** Player-safe projection of one private verdict (no path name, no tally counts, no partner data). */
export type LedgerDocVerdict = {
  readonly hunterKey: SheetKey;
  readonly wrongStamp: string | null;
  readonly title: LedgerTitleName | null;
  readonly struckLines: readonly string[];
  readonly speechVoice: LedgerSpeechVoice;
  readonly bookAdmission: readonly string[];
  readonly speechLines: readonly string[];
};

/** Player-safe projection of one derived session-only lien (own phone only while in the hall; never written to Hunter). */
export type LedgerDocLien = {
  readonly hunterKey: SheetKey;
  readonly page: LedgerPageId;
  readonly personName: string;
  readonly bluffText: string;
  readonly dueText: string;
};

/** Player-safe projection of one remote hunter's seat (slot + shard split + whether Form 14-B is filed + own stance lock). */
export type LedgerDocSeat = {
  readonly key: SheetKey;
  readonly name: string;
  readonly slot: number;
  readonly shardMode: 'p1' | 'p2' | 'all';
  readonly formFiled: boolean;
  readonly promise: string;
  readonly keepsake: string;
  /** Only `true` or `false` for own phone during isolation; never exposes whether they signed or refused to anyone else. */
  readonly locked: boolean;
  /** Own seat only: page whose timer expired for this hunter so a late hold or advance shows the timeout receipt truthfully. */
  readonly timedOutPage: LedgerPageId | null;
};

/** Minimal death-only preview of the next person on deck while waiting for the partner or the GM's Sera tap. */
export type LedgerDocNext = {
  readonly pageId: LedgerPageId;
  readonly deathVariant: 'default' | 'flag';
};

/** Public settled summary of the most recently resolved page (stone marks, outcome, and cold line). */
export type LedgerDocSettled = {
  readonly pageId: LedgerPageId;
  readonly outcome: LedgerPageOutcome;
  readonly coldLine: string | null;
  readonly stoneRows: readonly LedgerStoneRow[];
};

/** Rewritten pier line for a veteran who returned from death (`returned` tag derived from `outcome === 'saved'`). */
export type LedgerPierLine = {
  readonly veteranId: LedgerVeteranId;
  readonly name: string;
  readonly returned: boolean;
  readonly line: string;
};

/**
 * The room's `DOCS.ledger` document (`PUT /sheets/_ledger`), built from an allow-list by `ledgerDocOf`
 * and filtered per viewer by `ledgerFor` in `src/core/protocol.ts`. Never carries path names, refusal counts,
 * partner stances, partner liens, partner verdicts, or GM-only lore.
 */
export type LedgerDoc =
  | { readonly active: false; readonly at: string }
  | {
      readonly active: true;
      readonly id: string;
      readonly at: string;
      readonly phase: LedgerPhase;
      readonly reviveLocked: boolean;
      readonly seats: readonly LedgerDocSeat[];
      readonly pageId: LedgerPageId;
      readonly pageState: LedgerPageState;
      readonly pageOutcome: LedgerPageOutcome;
      readonly deathVariant: 'default' | 'flag';
      readonly choiceLeftMs: number | null;
      readonly next: LedgerDocNext | null;
      readonly settled: LedgerDocSettled | null;
      readonly stalled: boolean;
      readonly coldLine: string | null;
      readonly stoneRows: readonly LedgerStoneRow[];
      readonly liens: readonly LedgerDocLien[];
      readonly verdicts: readonly LedgerDocVerdict[];
      readonly pierLines: readonly LedgerPierLine[];
      readonly sevenNamesShown: boolean;
    };

/** Whether `doc` is an active Ledger hall or dark-room doc that locks outside revives. */
export function hallLocksRevive(doc: LedgerDoc | null | undefined): boolean {
  return Boolean(doc && doc.active && doc.reviveLocked);
}

/** Visual urgency stage of the threat-page countdown bar (`normal` stone-white, `warn` amber at 0:15, `crit` crimson at 0:05). */
export type LedgerChoiceStage = 'normal' | 'warn' | 'crit';

/** Maps remaining milliseconds on a threat page to its visual stage (`normal`, `warn`, `crit`). */
export function ledgerChoiceStage(leftMs: number): LedgerChoiceStage {
  if (leftMs <= LEDGER_CRIT_MS) return 'crit';
  if (leftMs <= LEDGER_WARN_MS) return 'warn';
  return 'normal';
}

/** GM write deadline in epoch ms (`verdictAt + LEDGER_CHOICE_MS + LEDGER_CHOICE_GRACE_MS`), or null when not in `verdict`. */
export function ledgerChoiceDueMs(page: Pick<LedgerPage, 'state' | 'verdictAt'>): number | null {
  if (page.state !== 'verdict' || !page.verdictAt) return null;
  const t = Date.parse(page.verdictAt);
  return Number.isFinite(t) ? t + LEDGER_CHOICE_MS + LEDGER_CHOICE_GRACE_MS : null;
}

/** Player-visible remaining milliseconds on a `verdict` page (`0 .. LEDGER_CHOICE_MS`), or null when not in `verdict`. */
export function ledgerChoiceLeftMs(page: Pick<LedgerPage, 'state' | 'verdictAt'>, nowMs: number): number | null {
  if (page.state !== 'verdict' || !page.verdictAt || !Number.isFinite(nowMs)) return null;
  const t = Date.parse(page.verdictAt);
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.min(LEDGER_CHOICE_MS, t + LEDGER_CHOICE_MS - nowMs));
}

// ── boundary parsers for `Save.ledger` ──

const LEDGER_ID_RE = /^[\w-]{1,40}$/;
const cleanText = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const clampInt = (v: unknown, lo: number, hi: number, fallback: number): number =>
  (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.trunc(v))) : fallback);

/** Validates a Ledger run id. */
export const parseLedgerId = (v: unknown): string | null =>
  (typeof v === 'string' && LEDGER_ID_RE.test(v) ? v : null);

/** Default blank page for `id`. */
export function newLedgerPage(id: LedgerPageId): LedgerPage {
  return {
    id,
    state: 'pending',
    outcome: 'open',
    deathVariant: 'default',
    readMethod: null,
    notAnAnswerCount: 0,
    verdictAt: null,
    stalled: false,
    coldLine: null,
    stances: {},
    stoneMarks: {},
    paid: {},
    sealedAt: null,
  };
}

function parseForm14B(v: unknown): LedgerForm14B {
  if (!isObj(v)) return { promise: '', beneficiary: '', keepsake: '', keepsakeItemId: null };
  return {
    promise: cleanText(v.promise, LEDGER_FORM_MAX),
    beneficiary: cleanText(v.beneficiary, LEDGER_FORM_MAX),
    keepsake: cleanText(v.keepsake, LEDGER_FORM_MAX),
    keepsakeItemId: parseSaveId<'i'>(v.keepsakeItemId),
  };
}

function parseCanneryFlags(v: unknown): LedgerCanneryFlags {
  if (!isObj(v)) return { ...DEFAULT_CANNERY_FLAGS };
  return {
    greerSharedCover: v.greerSharedCover === true,
    parkChalkMarked: v.parkChalkMarked === true,
    maraTeaShared: v.maraTeaShared === true,
    seraBondNamed: v.seraBondNamed === true,
    slabWedge: v.slabWedge === true,
  };
}

function parseSeat(v: unknown, idx: number): LedgerSeat | null {
  if (!isObj(v) || typeof v.key !== 'string') return null;
  const key = parseSaveId<'h'>(v.key) ?? parseSheetKey(v.key);
  if (!key) return null;
  const name = cleanText(v.name, 60) || 'Hunter';
  const slot = clampInt(v.slot, 0, LEDGER_HUNTERS_MAX - 1, idx);
  return { key, name, slot, form: parseForm14B(v.form) };
}

function parsePaid(v: unknown, expectedId: LedgerPageId): LedgerPaid | null {
  if (!isObj(v) || v.page !== expectedId) return null;
  if (v.page === 'greer') {
    const rawName = v.keepsakeName;
    const keepsakeName = typeof rawName === 'string' && rawName.trim() ? rawName.trim().slice(0, LEDGER_FORM_MAX) : null;
    return { page: 'greer', keepsakeName };
  }
  if (v.page === 'park') {
    return {
      page: 'park',
      gatePayVoid: true,
      reviveFrom: oneOf(v.reviveFrom, ['free', 'debt', 'none'] as const, 'free'),
      debtAdded: clampInt(v.debtAdded, 0, 1e9, 0),
    };
  }
  if (v.page === 'mara') {
    return {
      page: 'mara',
      questTitle: cleanText(v.questTitle, 120) || 'Binding Promise',
      burdenApplied: v.burdenApplied === true,
    };
  }
  return null;
}

function parsePage(v: unknown, expectedId: LedgerPageId, fallbackAt: string): LedgerPage {
  if (!isObj(v)) return newLedgerPage(expectedId);
  const stances: Record<string, LedgerStanceEntry> = {};
  if (isObj(v.stances)) {
    for (const [k, raw] of Object.entries(v.stances)) {
      const key = parseSaveId<'h'>(k) ?? parseSheetKey(k);
      if (!key || !isObj(raw)) continue;
      const stance = oneOf(raw.stance, LEDGER_STANCES, null);
      if (!stance) continue;
      const via = oneOf(raw.via, LEDGER_STANCE_VIAS, 'book');
      stances[key] = { stance, via, at: timeOf(raw.at) ?? fallbackAt };
    }
  }
  const stoneMarks: Record<string, LedgerStoneMark> = {};
  if (isObj(v.stoneMarks)) {
    for (const [k, raw] of Object.entries(v.stoneMarks)) {
      const key = parseSaveId<'h'>(k) ?? parseSheetKey(k);
      const mark = oneOf(raw, LEDGER_STONE_MARKS, null);
      if (key && mark) stoneMarks[key] = mark;
    }
  }
  const paid: Record<string, LedgerPaid> = {};
  if (isObj(v.paid)) {
    for (const [k, raw] of Object.entries(v.paid)) {
      const key = parseSaveId<'h'>(k) ?? parseSheetKey(k);
      const entry = parsePaid(raw, expectedId);
      if (key && entry) paid[key] = entry;
    }
  }
  const state = oneOf(v.state, LEDGER_PAGE_STATES, 'pending');
  const rm = oneOf(v.readMethod, LEDGER_READ_METHODS, null);
  const cold = typeof v.coldLine === 'string' && v.coldLine.trim() ? v.coldLine.slice(0, LEDGER_TEXT_MAX) : null;
  const verdictAt = state === 'verdict' ? (timeOf(v.verdictAt) ?? fallbackAt) : null;
  return {
    id: expectedId,
    state,
    outcome: oneOf(v.outcome, LEDGER_PAGE_OUTCOMES, 'open'),
    deathVariant: v.deathVariant === 'flag' ? 'flag' : 'default',
    readMethod: rm,
    notAnAnswerCount: clampInt(v.notAnAnswerCount, 0, 999, 0),
    verdictAt,
    stalled: v.stalled === true,
    coldLine: cold,
    stances,
    stoneMarks,
    paid,
    sealedAt: timeOf(v.sealedAt),
  };
}

function parseVerdict(v: unknown): LedgerPrivateVerdict | null {
  if (!isObj(v) || typeof v.hunterKey !== 'string') return null;
  const hunterKey = parseSaveId<'h'>(v.hunterKey) ?? parseSheetKey(v.hunterKey);
  if (!hunterKey) return null;
  const lines = (raw: unknown): string[] =>
    (Array.isArray(raw) ? raw : []).filter((x): x is string => typeof x === 'string').map(x => x.slice(0, LEDGER_TEXT_MAX)).slice(0, LEDGER_LINES_MAX);
  const offerPool: UniqueClassName[] = [];
  if (Array.isArray(v.offerPool)) {
    for (const c of v.offerPool) if (isUniqueClass(c) && !offerPool.includes(c)) offerPool.push(c);
  }
  return {
    hunterKey,
    hunterName: cleanText(v.hunterName, 60) || 'Hunter',
    path: oneOf(v.path, LEDGER_PATHS, 'none'),
    title: oneOf(v.title, LEDGER_TITLE_NAMES, null),
    wrongStamp: typeof v.wrongStamp === 'string' && v.wrongStamp.trim() ? v.wrongStamp.slice(0, 60) : null,
    struckLines: lines(v.struckLines),
    speechVoice: oneOf(v.speechVoice, LEDGER_SPEECH_VOICES, 'book'),
    bookAdmission: lines(v.bookAdmission),
    speechLines: lines(v.speechLines),
    offerPool,
    offered: v.offered === true,
    titleGranted: v.titleGranted === true,
  };
}

/** Parses and repairs `Save.ledger` from stored JSON, returning null when absent or invalid. */
export function parseLedgerRun(raw: unknown, fallbackAt: string): LedgerRun | null {
  if (!isObj(raw)) return null;
  if (raw.phase === 'done') return null;
  const id = parseLedgerId(raw.id);
  if (!id) return null;
  const room = parseRoomCode(raw.room);
  const startedAt = timeOf(raw.startedAt) ?? fallbackAt;
  const phase = oneOf(raw.phase, LEDGER_PHASES, 'cannery');
  const seats: LedgerSeat[] = [];
  if (Array.isArray(raw.seats)) {
    for (const item of raw.seats) {
      if (seats.length >= LEDGER_HUNTERS_MAX) break;
      const seat = parseSeat(item, seats.length);
      if (seat && !seats.some(s => s.key === seat.key)) seats.push(seat);
    }
  }
  const rawPages = Array.isArray(raw.pages) ? raw.pages : [];
  const pages: [LedgerPage, LedgerPage, LedgerPage, LedgerPage] = [
    parsePage(rawPages[0], 'greer', fallbackAt),
    parsePage(rawPages[1], 'park', fallbackAt),
    parsePage(rawPages[2], 'mara', fallbackAt),
    parsePage(rawPages[3], 'sera', fallbackAt),
  ];
  const verdicts: Record<string, LedgerPrivateVerdict> = {};
  if (isObj(raw.verdicts)) {
    for (const [k, item] of Object.entries(raw.verdicts)) {
      const parsed = parseVerdict(item);
      if (parsed && parsed.hunterKey === k) verdicts[k] = parsed;
    }
  }
  const activeOfferKey = typeof raw.activeOfferKey === 'string'
    ? (parseSaveId<'h'>(raw.activeOfferKey) ?? parseSheetKey(raw.activeOfferKey))
    : null;
  let undo: LedgerUndoSnap | null = null;
  if (isObj(raw.undo) && typeof raw.undo.pageIndex === 'number' && Number.isInteger(raw.undo.pageIndex) && raw.undo.pageIndex >= 0 && raw.undo.pageIndex < 4) {
    const idx = raw.undo.pageIndex;
    undo = { pageIndex: idx, page: parsePage(raw.undo.page, LEDGER_PAGES[idx]!, fallbackAt) };
  }
  return {
    id,
    room,
    startedAt,
    phase,
    seats,
    canneryFlags: parseCanneryFlags(raw.canneryFlags),
    bookDamaged: raw.bookDamaged === true,
    termsChallenged: raw.termsChallenged === true,
    currentPage: clampInt(raw.currentPage, 0, 3, 0),
    pages,
    verdicts,
    activeOfferKey,
    sevenNamesShown: raw.sevenNamesShown === true,
    undo,
  };
}
