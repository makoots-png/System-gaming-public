// journal.ts: a hunter's Journal (bounded list of received cards) and the explicit card lifecycle machine
// (`landed` -> `opened` -> `gone`). Pure. Only this module writes `hunter.journal` (enforced by tests/lint.test.ts).
// Imports only card.ts, ids.ts, one-of.ts, repair.ts, and day.ts so hunter.ts can import it with no cycles.
import {
  CARD_BOUNDS,
  CARD_KINDS,
  CARD_SKINS,
  CARD_STATES,
  FEED_MAX,
  NPC_CARD_STATUSES,
  shownText,
} from './card.ts';
import type {
  CardKind,
  CardSkin,
  CardState,
  FeedReceipt,
  NpcCardStatus,
  ShownText,
  WireCard,
} from './card.ts';
import { timeOf } from './day.ts';
import { parseCardId } from './ids.ts';
import type { CardId } from './ids.ts';
import { oneOf } from './one-of.ts';
import { isIconKey } from './registry/icons.ts';
import type { IconKey } from './registry/icons.ts';
import { isObj } from './repair.ts';

/** Maximum cards kept in a hunter's Journal before oldest compactable lines are removed. */
export const JOURNAL_MAX = 300;

/** Stored entry for one card in a hunter's Journal. */
export type JournalEntry = {
  readonly id: CardId;
  readonly state: CardState;
  readonly kind: CardKind;
  readonly skin: CardSkin;
  readonly title: ShownText;
  readonly tag?: ShownText;
  readonly voice?: ShownText;
  readonly art?: IconKey;
  readonly npcStatus?: NpcCardStatus;
  /** Optional session number for a session recap card; Journal pins the highest live session card. */
  readonly session?: number;
  readonly private: boolean;
  readonly sealed: boolean;
  readonly openWhen: ShownText;
  readonly body: ShownText;
  readonly lines: readonly ShownText[];
  /** Room time (ISO timestamp) when the card landed or was last updated. */
  readonly roomAt: string;
  /** True on an NPC card that gained a new fact on its last update (cleared when read; false on typo fixes). */
  readonly updated: boolean;
};

/** Events that move one card in the player-phone card machine. */
export type CardMachineEvent =
  | { readonly type: 'read' }
  | { readonly type: 'reveal'; readonly body: ShownText; readonly lines: readonly ShownText[]; readonly roomAt: string }
  | { readonly type: 'update'; readonly card: WireCard; readonly roomAt: string }
  | { readonly type: 'takeBack'; readonly roomAt: string };

/** Transition table for the player-phone card machine (`landed`, `opened`, `gone`). */
export const CARD_TABLE: { readonly [S in CardState]: readonly CardMachineEvent['type'][] } = {
  landed: ['read', 'reveal', 'update', 'takeBack'],
  opened: ['reveal', 'update', 'takeBack'],
  gone: [],
};

/** Builds a new Journal entry in state `'landed'` from a `WireCard` and its room timestamp. */
export function newJournalEntry(card: WireCard, roomAt: string): JournalEntry {
  return {
    id: card.id,
    state: 'landed',
    kind: card.kind,
    skin: card.skin,
    title: card.title,
    ...(card.tag !== undefined ? { tag: card.tag } : {}),
    ...(card.voice !== undefined ? { voice: card.voice } : {}),
    ...(card.art !== undefined ? { art: card.art } : {}),
    ...(card.npcStatus !== undefined ? { npcStatus: card.npcStatus } : {}),
    ...(card.session !== undefined ? { session: card.session } : {}),
    private: card.private,
    sealed: card.sealed,
    openWhen: 'openWhen' in card ? card.openWhen : shownText(''),
    body: 'body' in card ? card.body : shownText(''),
    lines: 'lines' in card ? [...card.lines] : [],
    roomAt,
    updated: false,
  };
}

/**
 * Steps a single `JournalEntry` under the explicit `CARD_TABLE`.
 * Returns the unchanged entry when an event does not apply in the current state.
 */
export function cardStep(entry: JournalEntry, event: CardMachineEvent): JournalEntry {
  if (!CARD_TABLE[entry.state].includes(event.type)) return entry;
  switch (event.type) {
    case 'read':
      return { ...entry, state: 'opened', updated: false };
    case 'reveal': {
      if (!entry.sealed) return entry;
      return {
        ...entry,
        state: 'landed',
        sealed: false,
        body: event.body,
        lines: [...event.lines],
        roomAt: event.roomAt,
        updated: false,
      };
    }
    case 'update': {
      const c = event.card;
      const nextBody = 'body' in c ? c.body : shownText('');
      const nextLines = 'lines' in c ? [...c.lines] : [];
      const nextOpenWhen = 'openWhen' in c ? c.openWhen : shownText('');
      const gainedFact = c.kind === 'npc' && !c.sealed && nextLines.length > entry.lines.length;
      const statusChanged = c.kind === 'npc' && c.npcStatus !== entry.npcStatus;
      const notifyAgain = gainedFact || statusChanged || (entry.sealed && !c.sealed);
      return {
        id: entry.id,
        state: notifyAgain ? 'landed' : entry.state,
        kind: c.kind,
        skin: c.skin,
        title: c.title,
        ...(c.tag !== undefined ? { tag: c.tag } : {}),
        ...(c.voice !== undefined ? { voice: c.voice } : {}),
        ...(c.art !== undefined ? { art: c.art } : {}),
        ...(c.npcStatus !== undefined ? { npcStatus: c.npcStatus } : {}),
        ...(c.session !== undefined ? { session: c.session } : {}),
        private: c.private,
        sealed: c.sealed,
        openWhen: nextOpenWhen,
        body: nextBody,
        lines: nextLines,
        roomAt: event.roomAt,
        updated: gainedFact,
      };
    }
    case 'takeBack':
      return {
        ...entry,
        state: 'gone',
        sealed: false,
        openWhen: shownText(''),
        body: shownText(''),
        lines: [],
        roomAt: event.roomAt,
        updated: false,
      };
  }
}

/** Whether a Journal card is protected from compaction (handouts, clues, NPC cards, private cards, and session recaps are never compacted away). */
export function isProtectedCard(entry: Pick<JournalEntry, 'state' | 'kind' | 'private' | 'session'>): boolean {
  if (entry.state === 'gone') return false;
  return entry.private || entry.session !== undefined || entry.kind === 'handout' || entry.kind === 'clue' || entry.kind === 'npc';
}

/**
 * Compacts a Journal list to at most `max` (`JOURNAL_MAX`, 300) cards.
 * Drops oldest `'gone'` entries first, then oldest non-private `'line'` entries, then oldest non-private `'window'` / `'place'` entries.
 * Handouts, clues, NPC cards, and private cards are never compacted away.
 */
export function compactJournal(entries: readonly JournalEntry[], max: number = JOURNAL_MAX): JournalEntry[] {
  if (entries.length <= max) return [...entries];
  const drop = new Set<number>();
  let excess = entries.length - max;
  const pass = (pred: (e: JournalEntry) => boolean): void => {
    for (let i = 0; i < entries.length && excess > 0; i++) {
      if (drop.has(i)) continue;
      if (pred(entries[i]!)) {
        drop.add(i);
        excess--;
      }
    }
  };
  pass(e => e.state === 'gone');
  pass(e => !isProtectedCard(e) && e.kind === 'line');
  pass(e => !isProtectedCard(e));
  return entries.filter((_, i) => !drop.has(i));
}

/** Lands or updates a `WireCard` in a hunter's Journal (idempotent by `card.id`: updates in place rather than duplicating). */
export function journalLandCard<H extends { readonly journal: readonly JournalEntry[] }>(
  hunter: H,
  card: WireCard,
  roomAt: string,
): H {
  const idx = hunter.journal.findIndex(e => e.id === card.id);
  if (idx >= 0) {
    const prev = hunter.journal[idx]!;
    const next = cardStep(prev, { type: 'update', card, roomAt });
    if (next === prev) return hunter;
    const list = hunter.journal.map((e, i) => (i === idx ? next : e));
    return { ...hunter, journal: compactJournal(list) };
  }
  const next = compactJournal([...hunter.journal, newJournalEntry(card, roomAt)]);
  return { ...hunter, journal: next };
}

/** Applies a `cardOpen` message to a sealed card in a hunter's Journal. No-op when the card is missing, open, or gone. */
export function journalOpenCard<H extends { readonly journal: readonly JournalEntry[] }>(
  hunter: H,
  cardId: CardId,
  body: ShownText,
  lines: readonly ShownText[],
  roomAt: string,
): H {
  const idx = hunter.journal.findIndex(e => e.id === cardId);
  if (idx < 0) return hunter;
  const prev = hunter.journal[idx]!;
  const next = cardStep(prev, { type: 'reveal', body, lines, roomAt });
  if (next === prev) return hunter;
  return { ...hunter, journal: hunter.journal.map((e, i) => (i === idx ? next : e)) };
}

/** Applies a `cardGone` message to a card in a hunter's Journal (transitions to `'gone'`, clearing its body). */
export function journalTakeBack<H extends { readonly journal: readonly JournalEntry[] }>(
  hunter: H,
  cardId: CardId,
  roomAt: string,
): H {
  const idx = hunter.journal.findIndex(e => e.id === cardId);
  if (idx < 0) return hunter;
  const prev = hunter.journal[idx]!;
  const next = cardStep(prev, { type: 'takeBack', roomAt });
  if (next === prev) return hunter;
  return { ...hunter, journal: hunter.journal.map((e, i) => (i === idx ? next : e)) };
}

/** Marks a card as opened/read in a hunter's Journal (`landed` -> `opened`). */
export function journalReadCard<H extends { readonly journal: readonly JournalEntry[] }>(
  hunter: H,
  cardId: CardId,
): H {
  const idx = hunter.journal.findIndex(e => e.id === cardId);
  if (idx < 0) return hunter;
  const prev = hunter.journal[idx]!;
  const next = cardStep(prev, { type: 'read' });
  if (next === prev) return hunter;
  return { ...hunter, journal: hunter.journal.map((e, i) => (i === idx ? next : e)) };
}

/** Live (non-gone) entries in a hunter's Journal. */
export const liveJournal = (entries: readonly JournalEntry[]): JournalEntry[] =>
  entries.filter(e => e.state !== 'gone');

/** Count of unread (`state === 'landed'`) cards in a hunter's Journal. */
export const unreadJournalCount = (entries: readonly JournalEntry[]): number =>
  entries.filter(e => e.state === 'landed').length;

/**
 * Returns the live session recap card with the highest `session` number (or null if none exist).
 * Ties break in favor of the latest card in `entries`.
 */
export function pinnedRecap(entries: readonly JournalEntry[]): JournalEntry | null {
  let best: JournalEntry | null = null;
  for (const e of entries) {
    if (e.state === 'gone' || e.session === undefined) continue;
    if (!best || e.session >= best.session!) best = e;
  }
  return best;
}

/**
 * Builds the compact `feed` receipt for the next sheet push: the newest up to `FEED_MAX` (24) live card ids
 * (`landed`) and unread card ids (`unopened`).
 */
export function feedOf(hunter: { readonly journal: readonly JournalEntry[] }): FeedReceipt {
  const live = liveJournal(hunter.journal);
  const landed = live.slice(-FEED_MAX).map(e => e.id);
  const unopened = live.filter(e => e.state === 'landed').slice(-FEED_MAX).map(e => e.id);
  return { landed, unopened };
}

/** Strips `journal` from a hunter before sending the hunter sheet over the room wire (the Journal stays local). */
export const withoutJournal = <H extends { readonly journal: readonly JournalEntry[] }>(hunter: H): H =>
  ({ ...hunter, journal: [] });

// ── repair / parser ──

const own = (o: Record<string, unknown>, k: string): unknown => (Object.hasOwn(o, k) ? o[k] : undefined);

/** Parses and repairs a stored Journal array from a save. Deduplicates by id and applies `compactJournal`. */
export function parseJournal(raw: unknown): JournalEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: JournalEntry[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isObj(item)) continue;
    const id = parseCardId(own(item, 'id'));
    if (!id || seen.has(id)) continue;
    const state = oneOf(own(item, 'state'), CARD_STATES, null);
    const kind = oneOf(own(item, 'kind'), CARD_KINDS, null);
    const skin = oneOf(own(item, 'skin'), CARD_SKINS, null);
    const rawTitle = own(item, 'title');
    if (!state || !kind || !skin || typeof rawTitle !== 'string' || !rawTitle.trim()) continue;
    const title = shownText(rawTitle.slice(0, CARD_BOUNDS.title));
    const rawTag = own(item, 'tag');
    const tag = typeof rawTag === 'string' && rawTag.trim() ? shownText(rawTag.slice(0, CARD_BOUNDS.tag)) : undefined;
    const rawVoice = own(item, 'voice');
    const voice = typeof rawVoice === 'string' && rawVoice.trim() ? shownText(rawVoice.slice(0, CARD_BOUNDS.voice)) : undefined;
    const rawArt = own(item, 'art');
    const art: IconKey | undefined = isIconKey(rawArt) ? rawArt : undefined;
    const rawStatus = own(item, 'npcStatus');
    const npcStatus: NpcCardStatus | undefined = kind === 'npc' ? (oneOf(rawStatus, NPC_CARD_STATUSES, null) ?? undefined) : undefined;
    const rawSession = own(item, 'session');
    const session: number | undefined = typeof rawSession === 'number'
      && Number.isFinite(rawSession)
      && Number.isInteger(rawSession)
      && rawSession >= 0
      && rawSession <= CARD_BOUNDS.sessionMax
      ? rawSession
      : undefined;
    const isPrivate = own(item, 'private') === true;
    const sealed = state !== 'gone' && own(item, 'sealed') === true;
    const rawOpenWhen = own(item, 'openWhen');
    const openWhen = shownText(sealed && typeof rawOpenWhen === 'string' ? rawOpenWhen.slice(0, CARD_BOUNDS.openWhen) : '');
    const rawBody = own(item, 'body');
    const body = shownText(!sealed && state !== 'gone' && typeof rawBody === 'string' ? rawBody.slice(0, CARD_BOUNDS.body) : '');
    const rawLines = own(item, 'lines');
    const lines: ShownText[] = [];
    if (!sealed && state !== 'gone' && Array.isArray(rawLines)) {
      for (const l of rawLines) {
        if (lines.length >= CARD_BOUNDS.linesMax) break;
        if (typeof l === 'string' && l.trim()) lines.push(shownText(l.slice(0, CARD_BOUNDS.line)));
      }
    }
    const roomAt = timeOf(own(item, 'roomAt')) ?? '';
    const updated = state === 'landed' && kind === 'npc' && own(item, 'updated') === true;
    seen.add(id);
    out.push({
      id,
      state,
      kind,
      skin,
      title,
      ...(tag !== undefined ? { tag } : {}),
      ...(voice !== undefined ? { voice } : {}),
      ...(art !== undefined ? { art } : {}),
      ...(npcStatus !== undefined ? { npcStatus } : {}),
      ...(session !== undefined ? { session } : {}),
      private: isPrivate,
      sealed,
      openWhen,
      body,
      lines,
      roomAt,
      updated,
    });
  }
  return compactJournal(out);
}
