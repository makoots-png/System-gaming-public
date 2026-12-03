// ledger.ts: sole writer of `Save.ledger` (besides save.ts defaults/repair/export).
// Owns The Ledger first-mission state machine (revision 8): Cannery flags, Form 14-B intake,
// Hall seal, veteran reading/verdict/stone-page flow, Sera's page, bluff-only sign threats
// (signing costs nothing), refusal payouts, dark-room private verdicts, pier one-at-a-time
// class offers, cosmetic titles (Zero Loss, Full Yield), and allow-listed `DOCS.ledger`. Pure.
import type { DayKey } from './day.ts';
import { builtInItemId, parseSaveId, parseSheetKey } from './ids.ts';
import type { HunterId, RoomCode, SheetKey } from './ids.ts';
import { newEvent } from './protocol.ts';
import type { EventStamp } from './protocol.ts';
import { newRewards } from './rewards.ts';
import type { Rewards } from './rewards.ts';
import { classDefOf } from './registry/jobs.ts';
import type { UniqueClassName } from './registry/jobs.ts';
import type { Rules } from './rules.ts';
import type { Hunter, Save } from './save.ts';
import { isRefused, refuse } from './save-step.ts';
import type { Refused } from './save-step.ts';
import { told } from './session-log.ts';
import type { StatKey, Stats } from './stats.ts';
import { atOutbox, post } from './sync/outbox.ts';
import type { ClassHolders } from './hunter/class-locker.ts';
import { openClassOffer } from './hunter/class-offer.ts';
import { grant } from './hunter/grant.ts';
import { capDisplayLevel } from './hunter/progress.ts';
import {
  LEDGER_CLASS_POOLS,
  LEDGER_PAGE_META,
  LEDGER_TITLES,
  LEDGER_WORDS,
  finalSpeechLines,
  pierVeteranLine,
  refusalPayoutLine,
  wipeOutcomeLine,
  wrongStampOf,
} from './ledger-copy.ts';
import { ledgerLoad } from './ledger-load.ts';
import type { LedgerLoadOutcome } from './ledger-load.ts';
import {
  DEFAULT_CANNERY_FLAGS,
  LEDGER_FORM_MAX,
  LEDGER_HUNTERS_MAX,
  LEDGER_PAGES,
  LEDGER_VETERAN_PAGES,
  ledgerChoiceDueMs,
  ledgerChoiceLeftMs,
  newLedgerPage,
} from './ledger-types.ts';
import type {
  LedgerCanneryFlags,
  LedgerDoc,
  LedgerDocNext,
  LedgerDocSeat,
  LedgerDocSettled,
  LedgerDocVerdict,
  LedgerForm14B,
  LedgerPage,
  LedgerPageId,
  LedgerPath,
  LedgerPierLine,
  LedgerPrivateVerdict,
  LedgerReadMethod,
  LedgerRun,
  LedgerSeat,
  LedgerStance,
  LedgerStanceVia,
  LedgerStoneMark,
  LedgerStoneRow,
  LedgerTitleName,
} from './ledger-types.ts';

/** Input seat for starting a Ledger run (local hunter id or remote sheet key). */
export type LedgerSeatInput = {
  readonly key: string;
  readonly name: string;
  readonly stats?: Partial<Stats>;
};

/** Where ready seats come from when starting or sealing The Ledger: room player phones, local phone hunters, or none. */
export type LedgerSeatSource = 'room' | 'phone' | 'none';

/** Resolved table seats for Start, Seal, and the Session 1 strip. */
export type LedgerSeatsResult = {
  readonly seats: readonly LedgerSeatInput[];
  readonly names: readonly string[];
  readonly from: LedgerSeatSource;
};

/** Whether a seated hunter has filed Bureau Form 14-B (any non-empty answer line). */
export function formFiled(seat: Pick<LedgerSeat, 'form'>): boolean {
  return Boolean(seat.form.promise || seat.form.beneficiary || seat.form.keepsake);
}

/**
 * Whether a Ledger table is running solo on the GM phone, derived from its seat list (`seats.length <= 1`, zero wire
 * fields). A run of two or more seats is never solo.
 */
export function isLedgerSoloSeats(seats: readonly unknown[]): boolean {
  return seats.length <= 1;
}

/**
 * Whether a player's own room-doc seat represents a solo Ledger run, derived from `seat.shardMode === 'all'` (emitted
 * by `ledgerDocOf` only when `isLedgerSoloSeats(run.seats)` holds; two or more seats always use `'p1'` or `'p2'`).
 */
export function isLedgerSoloPlayer(seat: Pick<LedgerDocSeat, 'shardMode'> | null | undefined): boolean {
  return seat?.shardMode === 'all';
}

/**
 * Whether an unscripted public act occurred in the run, triggering the single unremarked head tilt
 * during the good-entity scene (Other reading held, book damaged, terms challenged, or slab wedge placed).
 */
export function headTiltDue(
  run: Pick<LedgerRun, 'bookDamaged' | 'termsChallenged' | 'pages' | 'canneryFlags'> | null,
): boolean {
  if (!run) return false;
  return Boolean(
    run.bookDamaged
    || run.termsChallenged
    || run.canneryFlags.slabWedge
    || run.pages.some(p => p.readMethod === 'other'),
  );
}

/**
 * Collects ready Ledger seats from room player phones when any have pushed a sheet, otherwise from local hunters
 * on this phone. Shared by Start, Seal, and the GM Session 1 strip so Ready seats never disagrees with Start.
 */
export function ledgerSeatsOf(
  remotes: readonly { readonly key: string; readonly data: Pick<Hunter, 'name' | 'stats'> }[],
  hunters: readonly Pick<Hunter, 'id' | 'name' | 'stats'>[],
): LedgerSeatsResult {
  if (remotes.length > 0) {
    const seats = remotes.map(r => ({ key: r.key, name: r.data.name, stats: r.data.stats }));
    return { seats, names: seats.map(s => s.name), from: 'room' };
  }
  if (hunters.length > 0) {
    const seats = hunters.map(h => ({ key: h.id, name: h.name, stats: h.stats }));
    return { seats, names: seats.map(s => s.name), from: 'phone' };
  }
  return { seats: [], names: [], from: 'none' };
}

/**
 * Whether the GM tab's Session 1 strip opens by default at mount: open while a Ledger run is active,
 * or while there is no run and Tidewall Cannery Gate is still to be cleared; otherwise collapsed.
 */
export function ledgerOpenAtMount(run: LedgerRun | null, gate: { readonly id: string } | null): boolean {
  return Boolean(run || gate);
}

/** Per-hunter path result derived from `pathOf` (exact 5-step PART 2 order). */
export type LedgerPathResult = {
  readonly path: LedgerPath;
  readonly title: LedgerTitleName | null;
  readonly wrongStamp: string | null;
  readonly read: number;
  readonly blunders: number;
  readonly ownVetSigns: number;
  readonly ownVetRefusals: number;
  readonly ownRefusedDead: number;
  readonly seraStance: LedgerStance | null;
};

/** Party-level ending cues derived from `LedgerRun` (for GM narration). */
export type LedgerPartyEnding = {
  readonly read: number;
  readonly blunders: number;
  readonly allFourLived: boolean;
  readonly allFourDied: boolean;
  readonly seraLived: boolean;
  readonly deadVetNames: readonly string[];
  readonly kneel: boolean;
  readonly honorGuard: boolean;
  readonly sentinels: number;
  readonly seraLight: 'gold' | 'pale' | null;
};

/** Optional shared context for GM Ledger steps that may post sealed room events or apply local grants. */
export type LedgerStepCtx = {
  readonly at: string;
  readonly today: DayKey;
  readonly R: Rules;
  readonly room?: RoomCode | null;
  readonly stamp?: EventStamp | null;
  readonly remoteStats?: Readonly<Record<string, Partial<Stats>>> | undefined;
};

/**
 * Computes one hunter's class path, cosmetic title, and competence scar stamp from `run`
 * using the exact 5-step PART 2 order from revision 8:
 * 1. Wipe or any open page -> `none` (Cap 9 stays).
 * 2. Signed Sera and own veteran refusals === 0 -> `good-mythic` (+ `Zero Loss` if signed all 3 vets & all 4 lived;
 *    + `YOU GOT X WRONG` if blunders >= 1).
 * 3. Signed Sera and own veteran refusals >= 1 -> `bad-mythic` (no title).
 * 4. Closed Sera, clean reading (`read === 3`), and zero veteran signs (`ownVetSigns === 0`) -> `bad-mythic`
 *    (+ `Full Yield` only if `ownVetRefusals === 3` and all 4 died).
 * 5. Any other completed run -> `epic`.
 */
export function pathOf(run: LedgerRun, hunterKey: string): LedgerPathResult {
  const vetPages = run.pages.slice(0, 3);
  const seraPage = run.pages[3];
  const read = vetPages.filter(p => p.outcome === 'saved' || p.outcome === 'refused').length;
  const blunders = vetPages.filter(p => p.outcome === 'not-offered').length;

  let ownVetSigns = 0;
  let ownVetRefusals = 0;
  let ownRefusedDead = 0;
  for (const p of vetPages) {
    if (p.outcome === 'not-offered' || p.outcome === 'open') continue;
    const st = p.stances[hunterKey]?.stance ?? null;
    if (st === 'sign') ownVetSigns++;
    else if (st === 'refuse') {
      ownVetRefusals++;
      if (p.outcome === 'refused') ownRefusedDead++;
    }
  }
  const seraStance = seraPage.stances[hunterKey]?.stance ?? null;

  if (run.phase === 'wipe' || run.pages.some(p => p.outcome === 'open')) {
    return { path: 'none', title: null, wrongStamp: null, read, blunders, ownVetSigns, ownVetRefusals, ownRefusedDead, seraStance };
  }

  const allFourLived = run.pages.every(p => p.outcome === 'saved');
  const allFourDied = run.pages.every(p => p.outcome === 'refused');

  if (seraStance === 'sign' && ownVetRefusals === 0) {
    const title: LedgerTitleName | null = ownVetSigns === 3 && allFourLived ? 'Zero Loss' : null;
    return {
      path: 'good-mythic',
      title,
      wrongStamp: wrongStampOf(blunders),
      read,
      blunders,
      ownVetSigns,
      ownVetRefusals,
      ownRefusedDead,
      seraStance,
    };
  }

  if (seraStance === 'sign' && ownVetRefusals >= 1) {
    return { path: 'bad-mythic', title: null, wrongStamp: null, read, blunders, ownVetSigns, ownVetRefusals, ownRefusedDead, seraStance };
  }

  if (seraStance === 'refuse' && ownVetSigns === 0 && read === 3) {
    const title: LedgerTitleName | null = ownVetRefusals === 3 && allFourDied ? 'Full Yield' : null;
    return { path: 'bad-mythic', title, wrongStamp: null, read, blunders, ownVetSigns, ownVetRefusals, ownRefusedDead, seraStance };
  }

  return { path: 'epic', title: null, wrongStamp: null, read, blunders, ownVetSigns, ownVetRefusals, ownRefusedDead, seraStance };
}

/** Computes shared party ending cues (kneel, honor guard, sentinels, sera light) from `run`. */
export function partyEndingOf(run: LedgerRun): LedgerPartyEnding {
  const vetPages = run.pages.slice(0, 3);
  const read = vetPages.filter(p => p.outcome === 'saved' || p.outcome === 'refused').length;
  const blunders = vetPages.filter(p => p.outcome === 'not-offered').length;
  const allFourLived = run.pages.every(p => p.outcome === 'saved');
  const allFourDied = run.pages.every(p => p.outcome === 'refused');
  const seraLived = run.pages[3].outcome === 'saved';
  const deadVetNames = vetPages
    .filter(p => p.outcome !== 'saved')
    .map(p => LEDGER_PAGE_META[p.id].fullName);

  const kneel = allFourLived && blunders === 0;
  const honorGuard =
    run.seats.length > 0 &&
    blunders === 0 &&
    run.seats.every(s => run.pages[3].stances[s.key]?.stance === 'refuse') &&
    run.pages.every(p => Object.values(p.stances).every(e => e.stance !== 'sign'));
  const sentinels = seraLived ? Math.min(2, deadVetNames.length) : 0;
  let seraLight: 'gold' | 'pale' | null = null;
  if (seraLived) {
    const seraSigners = run.seats.filter(s => run.pages[3].stances[s.key]?.stance === 'sign');
    seraLight = seraSigners.length > 0 && seraSigners.every(s => pathOf(run, s.key).path === 'good-mythic')
      ? 'gold'
      : 'pale';
  }

  return {
    read,
    blunders,
    allFourLived,
    allFourDied,
    seraLived,
    deadVetNames,
    kneel,
    honorGuard,
    sentinels,
    seraLight,
  };
}

/**
 * Picks up to 2 open classes from `LEDGER_CLASS_POOLS[path]` whose stat pairs best match `stats`,
 * excluding any class already held in `classHolders.held`.
 */
export function statFitOfferPool(
  path: Exclude<LedgerPath, 'none'>,
  stats: Partial<Stats> | undefined,
  holders: ClassHolders,
): readonly UniqueClassName[] {
  const open = LEDGER_CLASS_POOLS[path].filter(cls => !holders.held[cls]);
  if (open.length <= 2) return open;
  const scored = open.map((cls, idx) => {
    const def = classDefOf(cls);
    if (!def || !stats) return { cls, idx, score: 0 };
    const [a, b] = def.pair.split('+') as [StatKey, StatKey];
    return { cls, idx, score: (stats[a] ?? 0) + (stats[b] ?? 0) };
  });
  scored.sort((x, y) => y.score - x.score || x.idx - y.idx);
  return scored.slice(0, 2).map(s => s.cls);
}

// ── internal helpers ──

const stamp36 = (at: string): string => {
  const t = Date.parse(at);
  return Number.isFinite(t) && t >= 0 ? Math.trunc(t).toString(36) : '0';
};
const makeLedgerId = (seq: number, at: string): string => `ldg${seq}-${stamp36(at)}`;

const emptyForm = (): LedgerForm14B => ({ promise: '', beneficiary: '', keepsake: '' });

function nextEventStamp(base: EventStamp, offset: number): EventStamp {
  return {
    device: base.device,
    now: base.now + offset,
    rand: base.rand,
    seq: (base.seq ?? 0) + offset,
  };
}

function queueEvent(save: Save, room: RoomCode, ev: ReturnType<typeof newEvent>): Save {
  if (!ev) return save;
  return atOutbox(box => post(box, room, { kind: 'event', event: ev }, null).box)(save);
}

function replacePage(
  pages: readonly [LedgerPage, LedgerPage, LedgerPage, LedgerPage],
  index: number,
  page: LedgerPage,
): readonly [LedgerPage, LedgerPage, LedgerPage, LedgerPage] {
  return [
    index === 0 ? page : pages[0],
    index === 1 ? page : pages[1],
    index === 2 ? page : pages[2],
    index === 3 ? page : pages[3],
  ];
}

function deathVariantFor(pageId: LedgerPageId, flags: LedgerCanneryFlags): 'default' | 'flag' {
  if (pageId === 'greer') return flags.greerSharedCover ? 'flag' : 'default';
  if (pageId === 'park') return flags.parkChalkMarked ? 'flag' : 'default';
  if (pageId === 'mara') return flags.maraTeaShared ? 'flag' : 'default';
  return flags.seraBondNamed ? 'flag' : 'default';
}

function isLocalHunterId(save: Save, key: string): HunterId | null {
  const hid = parseSaveId<'h'>(key);
  return hid && save.hunters.some(h => h.id === hid) ? hid : null;
}

function statsForSeat(
  save: Save,
  key: string,
  remoteStats?: Readonly<Record<string, Partial<Stats>>>,
): Partial<Stats> | undefined {
  const local = save.hunters.find(h => h.id === key);
  if (local) return local.stats;
  return remoteStats?.[key];
}

function refusalRewardsFor(pageId: LedgerPageId): Rewards {
  const p = LEDGER_PAGE_META[pageId].refusalPayout;
  return {
    ...newRewards(),
    gold: p.gold,
    xp: p.xp,
    items: p.potions > 0 ? [{ kind: 'ref', defId: builtInItemId('health-potion-e'), qty: p.potions }] : [],
    boons: p.boon ? [{ name: p.boon.name, text: p.boon.text }] : [],
  };
}

function buildVerdicts(
  save: Save,
  run: LedgerRun,
  remoteStats?: Readonly<Record<string, Partial<Stats>>>,
): Readonly<Record<string, LedgerPrivateVerdict>> {
  const ending = partyEndingOf(run);
  const out: Record<string, LedgerPrivateVerdict> = {};
  for (const seat of run.seats) {
    const p = pathOf(run, seat.key);
    const speech = finalSpeechLines({
      path: p.path,
      seraStance: p.seraStance,
      seraLived: ending.seraLived,
      deadVetNames: ending.deadVetNames,
      ownVetSigns: p.ownVetSigns,
      ownVetRefusals: p.ownVetRefusals,
      ownRefusedDead: p.ownRefusedDead,
      solo: isLedgerSoloSeats(run.seats),
    });
    const offerPool = p.path === 'none'
      ? []
      : statFitOfferPool(p.path, statsForSeat(save, seat.key, remoteStats), save.classHolders);
    out[seat.key] = {
      hunterKey: seat.key,
      hunterName: seat.name,
      path: p.path,
      title: p.title,
      wrongStamp: p.wrongStamp,
      speechVoice: speech.voice,
      bookAdmission: speech.bookAdmission,
      speechLines: speech.speechLines,
      offerPool,
      offered: false,
      titleGranted: false,
    };
  }
  return out;
}

// ── public sole-writer steps on `Save.ledger` ──

/**
 * Starts a new Ledger run in the `cannery` phase with the given table seats (local hunters and/or remote sheet keys).
 * Reversible cannery judgment flags start false; Form 14-B stubs start blank until filed.
 */
export function startLedger(
  save: Save,
  opts: {
    readonly at: string;
    readonly room: RoomCode | null;
    readonly R: Rules;
    readonly seats: readonly LedgerSeatInput[];
  },
): { readonly save: Save; readonly run: LedgerRun; readonly load: LedgerLoadOutcome } {
  const loaded = ledgerLoad(save, opts.R, { at: opts.at, cap: opts.R.logCap });
  const base = loaded.save;
  const nextSeq = base.seq + 1;
  const seats: LedgerSeat[] = [];
  for (const raw of opts.seats) {
    if (seats.length >= LEDGER_HUNTERS_MAX) break;
    const key = parseSaveId<'h'>(raw.key) ?? parseSheetKey(raw.key);
    if (!key || seats.some(s => s.key === key)) continue;
    seats.push({
      key,
      name: raw.name.trim().slice(0, 60) || 'Hunter',
      slot: seats.length,
      form: emptyForm(),
    });
  }
  const run: LedgerRun = {
    id: makeLedgerId(nextSeq, opts.at),
    room: opts.room,
    startedAt: opts.at,
    phase: 'cannery',
    seats,
    canneryFlags: { ...DEFAULT_CANNERY_FLAGS },
    bookDamaged: false,
    termsChallenged: false,
    currentPage: 0,
    pages: [
      newLedgerPage('greer'),
      newLedgerPage('park'),
      newLedgerPage('mara'),
      newLedgerPage('sera'),
    ],
    verdicts: {},
    activeOfferKey: null,
    sevenNamesShown: false,
    undo: null,
  };
  const next = told(
    { ...base, seq: nextSeq, ledger: run },
    { at: opts.at, cap: opts.R.logCap },
    { kind: 'system', hunterId: null, title: 'The Ledger started', text: `Started The Ledger with ${seats.length} hunter${seats.length === 1 ? '' : 's'}.` },
  );
  return {
    save: next,
    run,
    load: {
      addedGate: loaded.addedGate,
      upgradedGate: loaded.upgradedGate,
      repairedRoster: loaded.repairedRoster,
      addedNpcs: loaded.addedNpcs,
    },
  };
}

/**
 * Toggles one reversible cannery judgment flag on the owner's Cannery panel.
 * Refused once the hall has sealed (`phase !== 'cannery'`).
 */
export function setCanneryFlag(
  save: Save,
  flag: keyof LedgerCanneryFlags,
  value: boolean,
): Save | Refused<'no-ledger' | 'locked'> {
  const run = save.ledger;
  if (!run) return refuse('no-ledger');
  if (run.phase !== 'cannery') return refuse('locked');
  return {
    ...save,
    ledger: {
      ...run,
      canneryFlags: { ...run.canneryFlags, [flag]: value },
    },
  };
}

/**
 * Records a hunter's Bureau Form 14-B intake answers (Promise, Beneficiary, and Keepsake).
 * Adds the hunter as a seat if not already seated while in `cannery`.
 */
export function recordForm14B(
  save: Save,
  opts: {
    readonly key: string;
    readonly name: string;
    readonly promise: string;
    readonly beneficiary: string;
    readonly keepsake: string;
  },
): Save | Refused<'no-ledger' | 'bad-seat'> {
  const run = save.ledger;
  if (!run) return refuse('no-ledger');
  const key = parseSaveId<'h'>(opts.key) ?? parseSheetKey(opts.key);
  if (!key) return refuse('bad-seat');
  const form: LedgerForm14B = {
    promise: opts.promise.trim().slice(0, LEDGER_FORM_MAX),
    beneficiary: opts.beneficiary.trim().slice(0, LEDGER_FORM_MAX),
    keepsake: opts.keepsake.trim().slice(0, LEDGER_FORM_MAX),
  };
  const exists = run.seats.some(s => s.key === key);
  let seats: readonly LedgerSeat[];
  if (exists) {
    seats = run.seats.map(s => (s.key === key ? { ...s, name: opts.name.trim().slice(0, 60) || s.name, form } : s));
  } else if (run.phase === 'cannery' && run.seats.length < LEDGER_HUNTERS_MAX) {
    seats = [...run.seats, { key, name: opts.name.trim().slice(0, 60) || 'Hunter', slot: run.seats.length, form }];
  } else {
    return refuse('bad-seat');
  }
  return { ...save, ledger: { ...run, seats } };
}

/**
 * Seals the hall (`cannery` -> `hall`), locking cannery judgment flags and opening Page 1 (Tomas Greer)
 * in the `reading` stage with his death staging and 2-phone clues.
 */
export function sealHall(
  save: Save,
  opts: { readonly at: string; readonly R: Rules; readonly seats?: readonly LedgerSeatInput[] },
): Save | Refused<'no-ledger' | 'not-cannery'> {
  const run = save.ledger;
  if (!run) return refuse('no-ledger');
  if (run.phase !== 'cannery') return refuse('not-cannery');
  // Merge any remote seats that joined before sealing without overwriting filed forms.
  let seats = [...run.seats];
  for (const raw of opts.seats ?? []) {
    if (seats.length >= LEDGER_HUNTERS_MAX) break;
    const key = parseSaveId<'h'>(raw.key) ?? parseSheetKey(raw.key);
    if (!key || seats.some(s => s.key === key)) continue;
    seats.push({ key, name: raw.name.trim().slice(0, 60) || 'Hunter', slot: seats.length, form: emptyForm() });
  }
  const greerPage: LedgerPage = {
    ...run.pages[0],
    state: 'reading',
    outcome: 'open',
    deathVariant: deathVariantFor('greer', run.canneryFlags),
    verdictAt: null,
    coldLine: null,
  };
  const nextRun: LedgerRun = {
    ...run,
    phase: 'hall',
    seats,
    currentPage: 0,
    pages: replacePage(run.pages, 0, greerPage),
    undo: null,
  };
  return told(
    { ...save, ledger: nextRun },
    { at: opts.at, cap: opts.R.logCap },
    { kind: 'system', hunterId: null, title: 'Hall sealed', text: 'The Ledger hall sealed. Page 1 (Tomas Greer) opened.' },
  );
}

/**
 * Records the GM's ruling on a veteran page's committed spoken reading:
 * - `not-an-answer`: increments the non-answer count without losing state or penalizing the table.
 * - `holds`: saves a hidden undo snapshot and moves the page from `reading` to `verdict` (isolation).
 * - `fails`: saves a hidden undo snapshot and marks the page `resolved` with `outcome: 'not-offered'`
 *   (no crystal offered, no refusal payout, veteran stays dead).
 */
export function ledgerRuleReading(
  save: Save,
  opts: {
    readonly ruling: 'holds' | 'fails' | 'not-an-answer';
    readonly method?: LedgerReadMethod;
    readonly at: string;
    readonly R: Rules;
  },
): Save | Refused<'no-ledger' | 'not-reading'> {
  const run = save.ledger;
  if (!run || run.phase !== 'hall') return refuse('no-ledger');
  const idx = run.currentPage;
  const page = run.pages[idx]!;
  if (page.state !== 'reading' || page.id === 'sera') return refuse('not-reading');

  if (opts.ruling === 'not-an-answer') {
    const updated: LedgerPage = { ...page, notAnAnswerCount: page.notAnAnswerCount + 1 };
    return { ...save, ledger: { ...run, pages: replacePage(run.pages, idx, updated) } };
  }

  const undo = { pageIndex: idx, page };
  const method: LedgerReadMethod = opts.method ?? 'known';
  const meta = LEDGER_PAGE_META[page.id];

  if (opts.ruling === 'holds') {
    const updated: LedgerPage = {
      ...page,
      state: 'verdict',
      readMethod: method,
      verdictAt: opts.at,
      stalled: false,
      coldLine: null,
    };
    const nextRun: LedgerRun = { ...run, pages: replacePage(run.pages, idx, updated), undo };
    return told(
      { ...save, ledger: nextRun },
      { at: opts.at, cap: opts.R.logCap },
      { kind: 'system', hunterId: null, title: `${meta.shortName} reading held`, text: `${meta.fullName}'s reading held (${method}). Isolation opened.` },
    );
  }

  // Fails: no crystal offered (`not-offered`), veteran stays dead, no refusal payout.
  const updated: LedgerPage = {
    ...page,
    state: 'resolved',
    outcome: 'not-offered',
    readMethod: method,
    verdictAt: null,
    coldLine: meta.coldFailLine,
    sealedAt: opts.at,
  };
  const nextRun: LedgerRun = { ...run, pages: replacePage(run.pages, idx, updated), undo };
  return told(
    { ...save, ledger: nextRun },
    { at: opts.at, cap: opts.R.logCap },
    { kind: 'system', hunterId: null, title: `${meta.shortName} reading failed`, text: `${meta.fullName}'s reading failed. No crystal offered.` },
  );
}

/**
 * Reverses the last pre-seal GM ruling on the current page via the brief hidden undo snapshot.
 * Refused if no undo snapshot is held or if a page has already settled with stances.
 */
export function ledgerUndo(save: Save): Save | Refused<'no-ledger' | 'no-undo'> {
  const run = save.ledger;
  if (!run || run.phase !== 'hall') return refuse('no-ledger');
  if (!run.undo || run.undo.pageIndex !== run.currentPage) return refuse('no-undo');
  const cur = run.pages[run.currentPage]!;
  // Do not allow undo after stances have already been recorded and sealed.
  if (Object.keys(cur.stances).length > 0) return refuse('no-undo');
  return {
    ...save,
    ledger: {
      ...run,
      pages: replacePage(run.pages, run.undo.pageIndex, run.undo.page),
      undo: null,
    },
  };
}

/**
 * Records a public defiance act (`bookDamaged` or `termsChallenged`) during the hall without changing
 * page state, stances, or rules, and displays the plain cold response line.
 */
export function ledgerDefiance(
  save: Save,
  kind: 'bookDamaged' | 'termsChallenged',
): Save | Refused<'no-ledger' | 'not-hall'> {
  const run = save.ledger;
  if (!run) return refuse('no-ledger');
  if (run.phase !== 'hall') return refuse('not-hall');
  const idx = run.currentPage;
  const page = run.pages[idx]!;
  const coldLine = kind === 'bookDamaged' ? LEDGER_WORDS.bookDamagedLine : LEDGER_WORDS.termsChallengedLine;
  const updated: LedgerPage = { ...page, coldLine };
  return {
    ...save,
    ledger: {
      ...run,
      bookDamaged: run.bookDamaged || kind === 'bookDamaged',
      termsChallenged: run.termsChallenged || kind === 'termsChallenged',
      pages: replacePage(run.pages, idx, updated),
    },
  };
}

/** Triggers the shared stall line on both phones while a page is in isolation (`verdict`). */
export function ledgerStall(save: Save): Save | Refused<'no-ledger' | 'not-verdict'> {
  const run = save.ledger;
  if (!run || run.phase !== 'hall') return refuse('no-ledger');
  const idx = run.currentPage;
  const page = run.pages[idx]!;
  if (page.state !== 'verdict') return refuse('not-verdict');
  return {
    ...save,
    ledger: { ...run, pages: replacePage(run.pages, idx, { ...page, stalled: true }) },
  };
}

/**
 * Records one hunter's private stance (`sign`, `refuse`, or `absent`) on the current `verdict` page.
 * When every seated hunter has a recorded stance, the page resolves automatically in the same write:
 * - Page saved (>= 1 `sign`): signing costs nothing (zero hunter mutations and zero room events);
 *   refusers receive no blood gold.
 * - Page refused (0 `sign`): every non-absent refuser receives that page's sealed refusal payout.
 * - After Sera resolves, private verdicts are computed and `phase` moves to `dark`.
 */
export function ledgerRecordStance(
  save: Save,
  opts: LedgerStepCtx & {
    readonly hunterKey: string;
    readonly stance: LedgerStance;
    readonly via?: LedgerStanceVia;
  },
): Save | Refused<'no-ledger' | 'not-verdict' | 'bad-seat' | 'already-sealed'> {
  const run = save.ledger;
  if (!run || run.phase !== 'hall') return refuse('no-ledger');
  const idx = run.currentPage;
  const page = run.pages[idx]!;
  if (page.state !== 'verdict') return refuse('not-verdict');
  const seat = run.seats.find(s => s.key === opts.hunterKey);
  if (!seat) return refuse('bad-seat');
  if (page.stances[seat.key]) return refuse('already-sealed');

  const via = opts.via ?? 'book';
  const stances = {
    ...page.stances,
    [seat.key]: { stance: opts.stance, via, at: opts.at },
  };

  // Not everyone has sealed yet: keep page in isolation (`verdict`) and clear undo.
  const allSealed = run.seats.length > 0 && run.seats.every(s => Boolean(stances[s.key]));
  if (!allSealed) {
    const waiting: LedgerPage = { ...page, stances };
    return {
      ...save,
      ledger: { ...run, pages: replacePage(run.pages, idx, waiting), undo: null },
    };
  }

  // Everyone has sealed: resolve the page atomically in this single write!
  const signers = run.seats.filter(s => stances[s.key]?.stance === 'sign');
  const refusers = run.seats.filter(s => stances[s.key]?.stance === 'refuse');
  const outcome = signers.length > 0 ? 'saved' : 'refused';
  const stoneMarks: Record<string, LedgerStoneMark> = {};
  for (const s of run.seats) {
    const entry = stances[s.key]!;
    if (entry.stance === 'sign') stoneMarks[s.key] = 'signed';
    else if (entry.stance === 'absent') stoneMarks[s.key] = 'absent';
    else stoneMarks[s.key] = page.id === 'sera' ? 'walked-away' : 'said-no';
  }

  const meta = LEDGER_PAGE_META[page.id];
  let sSave: Save = save;
  const room = opts.room ?? run.room;
  let evOffset = 0;

  if (outcome === 'refused') {
    // Outcome === 'refused' (0 signers): pay each non-absent refuser their sealed refusal payout.
    const rewards = refusalRewardsFor(page.id);
    for (const refuser of refusers) {
      const localHid = isLocalHunterId(sSave, refuser.key);
      if (localHid) {
        const g = grant(sSave, localHid, rewards, { at: opts.at, today: opts.today, R: opts.R, vitals: 'sheet' });
        if (!isRefused(g)) sSave = g.save;
      } else {
        const sk = parseSheetKey(refuser.key);
        if (sk && room && opts.stamp) {
          const ev = newEvent('award', { to: [sk], rewards }, nextEventStamp(opts.stamp, ++evOffset), opts.R);
          sSave = queueEvent(sSave, room, ev);
        }
      }
    }
  }

  const resolvedPage: LedgerPage = {
    ...page,
    state: 'resolved',
    outcome,
    verdictAt: null,
    stances,
    stoneMarks,
    sealedAt: opts.at,
  };

  const nextPages = replacePage(run.pages, idx, resolvedPage);

  // If Page 4 (Sera) just resolved, compute private verdicts and enter `dark`.
  // If Page 1 (Greer) or Page 2 (Park) settled after a Holds reading, open the next veteran page in `reading`
  // in the same write. Mara (Page 3) stays resolved so the GM taps Open next page to start Sera's 45-second timer.
  let nextRun: LedgerRun;
  let autoOpenedName: string | null = null;
  if (idx === 3) {
    const preVerdictRun: LedgerRun = {
      ...run,
      phase: 'dark',
      pages: nextPages,
      undo: null,
    };
    const verdicts = buildVerdicts(sSave, preVerdictRun, opts.remoteStats);
    nextRun = { ...preVerdictRun, verdicts };
  } else if (idx === 0 || idx === 1) {
    const nextIdx = idx + 1;
    const nextId = LEDGER_PAGES[nextIdx]!;
    const openedNext: LedgerPage = {
      ...nextPages[nextIdx]!,
      state: 'reading',
      outcome: 'open',
      deathVariant: deathVariantFor(nextId, run.canneryFlags),
      verdictAt: null,
      stalled: false,
      coldLine: null,
    };
    autoOpenedName = LEDGER_PAGE_META[nextId].fullName;
    nextRun = {
      ...run,
      currentPage: nextIdx,
      pages: replacePage(nextPages, nextIdx, openedNext),
      undo: null,
    };
  } else {
    nextRun = {
      ...run,
      pages: nextPages,
      undo: null,
    };
  }

  const timedOutNames = run.seats.filter(s => stances[s.key]?.via === 'timeout').map(s => s.name);
  const logParts = [
    outcome === 'refused'
      ? `${meta.fullName}'s page sealed as refused. ${refusalPayoutLine(page.id)}`
      : `${meta.fullName}'s page sealed as ${outcome}.`,
  ];
  if (timedOutNames.length > 0) {
    logParts.push(`${LEDGER_WORDS.gmTimedOutTag}: ${timedOutNames.join(', ')}.`);
  }
  if (autoOpenedName) {
    logParts.push(`Opened ${autoOpenedName}'s page.`);
  }
  const logText = logParts.join(' ');

  return told(
    { ...sSave, ledger: nextRun },
    { at: opts.at, cap: opts.R.logCap },
    {
      kind: 'system',
      hunterId: null,
      title: `${meta.shortName} page ${outcome}`,
      text: logText,
    },
  );
}

/**
 * Records `stance: 'refuse', via: 'timeout'` through `ledgerRecordStance` for every unsealed hunter
 * once the GM clock passes the current `verdict` page's deadline (`verdictAt + LEDGER_CHOICE_MS + LEDGER_CHOICE_GRACE_MS`).
 * Refuses `'not-due'` before the deadline.
 */
export function ledgerTimeout(
  save: Save,
  opts: LedgerStepCtx,
): Save | Refused<'no-ledger' | 'not-verdict' | 'not-due'> {
  const run = save.ledger;
  if (!run || run.phase !== 'hall') return refuse('no-ledger');
  const page = run.pages[run.currentPage]!;
  if (page.state !== 'verdict') return refuse('not-verdict');
  const dueMs = ledgerChoiceDueMs(page);
  const nowMs = Date.parse(opts.at);
  if (dueMs === null || !Number.isFinite(nowMs) || nowMs < dueMs) return refuse('not-due');
  const unsealed = run.seats.filter(s => !page.stances[s.key]);
  if (!unsealed.length) return save;
  let cur = save;
  let stepOffset = 0;
  for (const s of unsealed) {
    const stamp = opts.stamp ? nextEventStamp(opts.stamp, stepOffset * 8) : null;
    stepOffset++;
    const next = ledgerRecordStance(cur, { ...opts, stamp, hunterKey: s.key, stance: 'refuse', via: 'timeout' });
    if (isRefused(next)) return cur;
    cur = next;
  }
  return cur;
}

/**
 * Convenience action for GM "Refused (walkaway)": records `refuse` with `via: 'walkaway'`
 * for every remaining unsealed hunter on the current verdict page.
 */
export function ledgerWalkaway(
  save: Save,
  opts: LedgerStepCtx,
): Save | Refused<'no-ledger' | 'not-verdict'> {
  const run = save.ledger;
  if (!run || run.phase !== 'hall') return refuse('no-ledger');
  const page = run.pages[run.currentPage]!;
  if (page.state !== 'verdict') return refuse('not-verdict');
  const unsealed = run.seats.filter(s => !page.stances[s.key]);
  if (!unsealed.length) return save;
  let cur = save;
  let stepOffset = 0;
  for (const s of unsealed) {
    const stamp = opts.stamp ? nextEventStamp(opts.stamp, stepOffset * 8) : null;
    stepOffset++;
    const next = ledgerRecordStance(cur, { ...opts, stamp, hunterKey: s.key, stance: 'refuse', via: 'walkaway' });
    if (isRefused(next)) return cur;
    cur = next;
  }
  return cur;
}

/**
 * Advances from a resolved veteran page (`greer`, `park`, or `mara`) to the next page.
 * Pages 1-3 open in `reading`; Page 4 (Sera) opens directly in `verdict` (no reading stage).
 */
export function ledgerNextPage(
  save: Save,
  opts: { readonly at: string; readonly R: Rules },
): Save | Refused<'no-ledger' | 'not-resolved' | 'last-page'> {
  const run = save.ledger;
  if (!run || run.phase !== 'hall') return refuse('no-ledger');
  const cur = run.pages[run.currentPage]!;
  if (cur.state !== 'resolved') return refuse('not-resolved');
  if (run.currentPage >= 3) return refuse('last-page');

  const nextIdx = run.currentPage + 1;
  const nextId = LEDGER_PAGES[nextIdx]!;
  const isSera = nextId === 'sera';
  const opened: LedgerPage = {
    ...run.pages[nextIdx]!,
    state: isSera ? 'verdict' : 'reading',
    outcome: 'open',
    deathVariant: deathVariantFor(nextId, run.canneryFlags),
    verdictAt: isSera ? opts.at : null,
    stalled: false,
    coldLine: null,
  };
  const nextRun: LedgerRun = {
    ...run,
    currentPage: nextIdx,
    pages: replacePage(run.pages, nextIdx, opened),
    undo: null,
  };
  const meta = LEDGER_PAGE_META[nextId];
  return told(
    { ...save, ledger: nextRun },
    { at: opts.at, cap: opts.R.logCap },
    { kind: 'system', hunterId: null, title: `Page ${nextIdx + 1}: ${meta.shortName}`, text: `Opened ${meta.fullName}'s page.` },
  );
}

/** Moves the party from the dark room (`dark`) onto the Tidewall Cannery pier (`pier`). */
export function ledgerLeaveDark(
  save: Save,
  opts: { readonly at: string; readonly R: Rules },
): Save | Refused<'no-ledger' | 'not-dark'> {
  const run = save.ledger;
  if (!run) return refuse('no-ledger');
  if (run.phase !== 'dark') return refuse('not-dark');

  return told(
    { ...save, ledger: { ...run, phase: 'pier' as const } },
    { at: opts.at, cap: opts.R.logCap },
    { kind: 'system', hunterId: null, title: 'Moved to pier', text: 'The party stepped back onto Tidewall Cannery pier.' },
  );
}

/**
 * Opens a targeted one-at-a-time class offer at the pier for `hunterKey`, using their stat-fit open pool
 * from `pathOf`, lifting the table cap to `Cap: none` on the first offer, and stamping `YOU GOT X WRONG`
 * and/or the cosmetic title stamp (`Zero Loss` / `Full Yield`) on the offer card.
 */
export function ledgerOpenOfferFor(
  save: Save,
  hunterKey: string,
  opts: {
    readonly at: string;
    readonly room: RoomCode | null;
    readonly R: Rules;
    readonly stamp?: EventStamp | null;
    readonly remoteStats?: Readonly<Record<string, Partial<Stats>>>;
  },
): Save | Refused<'no-ledger' | 'not-pier' | 'no-verdict' | 'no-path' | 'no-open-classes'> {
  const run = save.ledger;
  if (!run) return refuse('no-ledger');
  if (run.phase !== 'pier') return refuse('not-pier');
  const verdict = run.verdicts[hunterKey];
  if (!verdict) return refuse('no-verdict');
  if (verdict.path === 'none') return refuse('no-path');

  const pool = statFitOfferPool(verdict.path, statsForSeat(save, hunterKey, opts.remoteStats), save.classHolders);
  if (!pool.length) return refuse('no-open-classes');

  const remoteKeys = run.seats
    .map(s => parseSheetKey(s.key))
    .filter((k): k is SheetKey => k !== null);

  const opened = openClassOffer(save, {
    at: opts.at,
    room: opts.room,
    R: opts.R,
    pool,
    hunters: [hunterKey],
    liftCap: true,
    remoteKeys,
    stamp: opts.stamp ?? null,
    cardStamp: verdict.wrongStamp,
    titleStamp: verdict.title
      ? { name: verdict.title, tone: verdict.title === 'Full Yield' ? 'red' : 'black' }
      : null,
  });

  const nextVerdicts: Record<string, LedgerPrivateVerdict> = {
    ...run.verdicts,
    [hunterKey]: { ...verdict, offerPool: pool, offered: true },
  };
  return {
    ...opened.save,
    ledger: {
      ...run,
      verdicts: nextVerdicts,
      activeOfferKey: hunterKey,
    },
  };
}

/**
 * Grants the cosmetic pier title (`Zero Loss` or `Full Yield`, zero stats) to `hunterKey` via existing
 * `grant` / `giveTitle` (local) or a sealed `award` event (remote).
 */
export function ledgerGrantPierTitle(
  save: Save,
  hunterKey: string,
  opts: LedgerStepCtx,
): Save | Refused<'no-ledger' | 'not-pier' | 'no-title' | 'already-granted'> {
  const run = save.ledger;
  if (!run) return refuse('no-ledger');
  if (run.phase !== 'pier') return refuse('not-pier');
  const verdict = run.verdicts[hunterKey];
  if (!verdict || !verdict.title) return refuse('no-title');
  if (verdict.titleGranted) return refuse('already-granted');

  const titleDef = LEDGER_TITLES[verdict.title];
  const rewards: Rewards = { ...newRewards(), title: titleDef };
  let sSave: Save = save;
  const localHid = isLocalHunterId(sSave, hunterKey);
  if (localHid) {
    const g = grant(sSave, localHid, rewards, { at: opts.at, today: opts.today, R: opts.R, vitals: 'sheet' });
    if (!isRefused(g)) sSave = g.save;
  } else {
    const sk = parseSheetKey(hunterKey);
    const room = opts.room ?? run.room;
    if (sk && room && opts.stamp) {
      const ev = newEvent('award', { to: [sk], rewards }, opts.stamp, opts.R);
      sSave = queueEvent(sSave, room, ev);
    }
  }
  const nextVerdicts: Record<string, LedgerPrivateVerdict> = {
    ...run.verdicts,
    [hunterKey]: { ...verdict, titleGranted: true },
  };
  return { ...sSave, ledger: { ...run, verdicts: nextVerdicts } };
}

/** Reveals the final Seven Names page on pier phones (optional final beat). */
export function ledgerShowSevenNames(save: Save): Save | Refused<'no-ledger' | 'not-pier'> {
  const run = save.ledger;
  if (!run) return refuse('no-ledger');
  if (run.phase !== 'pier') return refuse('not-pier');
  return { ...save, ledger: { ...run, sevenNamesShown: true } };
}

/**
 * Marks a party wipe: records `phase: 'wipe'`, grants no class offer,
 * and leaves every hunter's Cap chip unchanged.
 */
export function ledgerWipe(
  save: Save,
  opts: { readonly at: string; readonly R: Rules },
): Save | Refused<'no-ledger'> {
  const run = save.ledger;
  if (!run) return refuse('no-ledger');
  const nextRun: LedgerRun = {
    ...run,
    phase: 'wipe',
    verdicts: {},
    activeOfferKey: null,
    undo: null,
  };
  const cap = save.hunters[0]?.capDisplay ?? 'E';
  const capNum = cap === 'none' ? null : capDisplayLevel(cap, opts.R);
  const capLabel = cap === 'none' ? 'none' : String(capNum ?? capDisplayLevel('E', opts.R) ?? 9);
  return told(
    { ...save, ledger: nextRun },
    { at: opts.at, cap: opts.R.logCap },
    { kind: 'system', hunterId: null, title: 'The Ledger wiped', text: wipeOutcomeLine(capLabel) },
  );
}

/** Ends or resets a Ledger run cleanly by dropping `Save.ledger` to `null`. */
export function ledgerEnd(
  save: Save,
  opts: { readonly at: string; readonly R: Rules },
): Save {
  if (!save.ledger) return save;
  return told(
    { ...save, ledger: null },
    { at: opts.at, cap: opts.R.logCap },
    { kind: 'system', hunterId: null, title: 'The Ledger closed', text: 'Closed The Ledger run.' },
  );
}

function stoneRowsOf(run: LedgerRun, page: LedgerPage): LedgerStoneRow[] {
  if (page.state !== 'resolved') return [];
  return run.seats
    .filter(s => Boolean(page.stoneMarks[s.key]))
    .map(s => ({ name: s.name, mark: page.stoneMarks[s.key]! }));
}

/**
 * Builds the allow-listed `DOCS.ledger` room document from `save.ledger`.
 * Contains zero GM-only lore, zero path names, zero refusal tallies, zero cannery flags,
 * and zero partner stance values during isolation. Per-viewer filtering happens in `ledgerFor` (`protocol.ts`).
 */
export function ledgerDocOf(
  save: Pick<Save, 'ledger' | 'settings'>,
  at: string,
): LedgerDoc {
  const run = save.ledger;
  if (!run || run.room !== save.settings.sync.room) {
    return { active: false, at };
  }
  const page = run.pages[run.currentPage]!;
  const nowMs = Date.parse(at);
  const choiceLeftMs = run.phase === 'hall' ? ledgerChoiceLeftMs(page, nowMs) : null;

  // After a Holds page settles on Greer or Park, `currentPage` has already advanced into the next veteran's
  // `reading` stage, so `settled` and the own-seat timeout flag read one page back.
  let settledSource: LedgerPage | null = null;
  if (run.phase === 'hall') {
    if (page.state === 'resolved') {
      settledSource = page;
    } else if (page.state === 'reading' && run.currentPage > 0) {
      const prev = run.pages[run.currentPage - 1]!;
      if (prev.state === 'resolved' && prev.outcome !== 'not-offered') {
        settledSource = prev;
      }
    }
  }

  const settled: LedgerDocSettled | null = settledSource
    ? {
        pageId: settledSource.id,
        outcome: settledSource.outcome,
        coldLine: settledSource.coldLine,
        stoneRows: stoneRowsOf(run, settledSource),
      }
    : null;

  let next: LedgerDocNext | null = null;
  if (run.phase === 'hall') {
    if (page.state === 'verdict' && run.currentPage < 3) {
      const nextId = LEDGER_PAGES[run.currentPage + 1]!;
      next = { pageId: nextId, deathVariant: deathVariantFor(nextId, run.canneryFlags) };
    } else if (page.id === 'mara' && page.state === 'resolved' && page.outcome !== 'not-offered') {
      next = { pageId: 'sera', deathVariant: deathVariantFor('sera', run.canneryFlags) };
    }
  }

  const timeoutSource: LedgerPage | null = run.phase === 'dark'
    ? run.pages[3]
    : run.phase === 'hall'
      ? (page.state === 'verdict' ? page : settledSource)
      : null;

  const seats: LedgerDocSeat[] = [];
  const solo = isLedgerSoloSeats(run.seats);
  for (const s of run.seats) {
    const sk = parseSheetKey(s.key);
    if (!sk) continue;
    const shardMode: 'p1' | 'p2' | 'all' = solo ? 'all' : s.slot % 2 === 0 ? 'p1' : 'p2';
    seats.push({
      key: sk,
      name: s.name,
      slot: s.slot,
      shardMode,
      formFiled: formFiled(s),
      promise: s.form.promise,
      keepsake: s.form.keepsake,
      locked: page.state === 'verdict' && Boolean(page.stances[s.key]),
      timedOutPage: timeoutSource && timeoutSource.stances[s.key]?.via === 'timeout' ? timeoutSource.id : null,
    });
  }

  const stoneRows = stoneRowsOf(run, page);

  const verdicts: LedgerDocVerdict[] = [];
  if (run.phase === 'dark' || run.phase === 'pier') {
    for (const v of Object.values(run.verdicts)) {
      const sk = parseSheetKey(v.hunterKey);
      if (!sk) continue;
      verdicts.push({
        hunterKey: sk,
        wrongStamp: v.wrongStamp,
        title: v.title,
        speechVoice: v.speechVoice,
        bookAdmission: [...v.bookAdmission],
        speechLines: [...v.speechLines],
      });
    }
  }

  const pierLines: LedgerPierLine[] = run.phase === 'pier'
    ? LEDGER_VETERAN_PAGES.map((vid, i) => {
        const returned = run.pages[i]!.outcome === 'saved';
        return {
          veteranId: vid,
          name: LEDGER_PAGE_META[vid].fullName,
          returned,
          line: pierVeteranLine(vid, returned, run.canneryFlags, run.seats.length),
        };
      })
    : [];

  return {
    active: true,
    id: run.id,
    at,
    phase: run.phase,
    reviveLocked: run.phase === 'hall' || run.phase === 'dark',
    seats,
    pageId: page.id,
    pageState: page.state,
    pageOutcome: page.outcome,
    deathVariant: page.deathVariant,
    choiceLeftMs,
    next,
    settled,
    stalled: page.stalled,
    coldLine: page.coldLine,
    stoneRows,
    verdicts,
    pierLines,
    sevenNamesShown: run.sevenNamesShown,
  };
}
