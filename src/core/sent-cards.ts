// sent-cards.ts: GM-only sent-cards list on the GM save (Reserve 2: room time and GM-only fact keys). Pure.
// Never imported by protocol.ts, room-events.ts, hunter.ts, journal.ts, or any player view (enforced by tests/lint.test.ts).
import { CARD_BOUNDS, CARD_KINDS, shownText } from './card.ts';
import type { CardKind, FeedReceipt, ShownText } from './card.ts';
import { timeOf } from './day.ts';
import { parseCardId, parseEventId, parseFactKey, parseRoomCode, parseSheetKey } from './ids.ts';
import type { CardId, EventId, FactKey, RoomCode, SheetKey } from './ids.ts';
import { oneOf } from './one-of.ts';
import { isObj } from './repair.ts';

/** Maximum sent-card entries kept on the GM save. */
export const SENT_CARDS_MAX = 300;
/** Maximum fact keys attached to one sent-card entry (Reserve 2, GM-only). */
export const FACT_KEYS_MAX = 16;
/** Maximum persisted sheet keys recorded as having landed one sent card. */
export const LANDED_BY_MAX = 64;

/**
 * One card the GM sent (stored on the GM save only).
 * - `roomAt`: room time stamped by the room server on the `card` event (Reserve 2 & 3).
 * - `factKeys`: GM-only keys of the facts this card tells (Reserve 2; never leaves the GM save).
 * - `landedBy`: sheet keys that reported this card in `feed.landed`, persisted so landing counts outlive `FEED_MAX`.
 * - `sealedBody` / `sealedLines`: GM-only pending body held locally until the GM sends `cardOpen` (Reserve 1).
 */
export type SentCard = {
  readonly id: CardId;
  readonly eventId: EventId;
  readonly room: RoomCode | null;
  readonly roomAt: string;
  /** Targeted sheet keys, or `null` when broadcast room-wide. */
  readonly to: readonly SheetKey[] | null;
  readonly kind: CardKind;
  readonly title: ShownText;
  readonly sealed: boolean;
  readonly cueId: string | null;
  readonly factKeys: readonly FactKey[];
  readonly landedBy: readonly SheetKey[];
  readonly gone: boolean;
  readonly openEventId: EventId | null;
  readonly openedAt: string | null;
  /** GM-only body held locally while the card is sealed; cleared once opened or taken back. */
  readonly sealedBody?: ShownText;
  readonly sealedLines?: readonly ShownText[];
};

/** Input to `recordSentCard`. */
export type RecordSentCardInput = {
  readonly id: CardId;
  readonly eventId: EventId;
  readonly room: RoomCode | null;
  readonly roomAt: string;
  readonly to: readonly SheetKey[] | null;
  readonly kind: CardKind;
  readonly title: ShownText;
  readonly sealed: boolean;
  readonly cueId?: string | null;
  readonly factKeys?: readonly FactKey[];
  readonly sealedBody?: ShownText;
  readonly sealedLines?: readonly ShownText[];
};

/** Appends or replaces a sent-card entry on the GM save, bounded to `SENT_CARDS_MAX`. */
export function recordSentCard<S extends { readonly sentCards: readonly SentCard[] }>(
  save: S,
  input: RecordSentCardInput,
): S {
  const factKeys = [...new Set(input.factKeys ?? [])].slice(0, FACT_KEYS_MAX);
  const entry: SentCard = {
    id: input.id,
    eventId: input.eventId,
    room: input.room,
    roomAt: input.roomAt,
    to: input.to ? [...input.to] : null,
    kind: input.kind,
    title: input.title,
    sealed: input.sealed,
    cueId: input.cueId ?? null,
    factKeys,
    landedBy: [],
    gone: false,
    openEventId: null,
    openedAt: null,
    ...(input.sealed && input.sealedBody !== undefined ? { sealedBody: input.sealedBody } : {}),
    ...(input.sealed && input.sealedLines !== undefined ? { sealedLines: [...input.sealedLines] } : {}),
  };
  const rest = save.sentCards.filter(c => c.id !== entry.id);
  const next = [...rest, entry].slice(-SENT_CARDS_MAX);
  return { ...save, sentCards: next };
}

/** Marks a sealed sent card as opened when the GM sends `cardOpen`, clearing locally held `sealedBody` / `sealedLines`. */
export function markSentCardOpened<S extends { readonly sentCards: readonly SentCard[] }>(
  save: S,
  cardId: CardId,
  openEventId: EventId,
  roomAt: string,
): S {
  const idx = save.sentCards.findIndex(c => c.id === cardId);
  if (idx < 0) return save;
  const cur = save.sentCards[idx]!;
  if (cur.gone || !cur.sealed) return save;
  const { sealedBody: _b, sealedLines: _l, ...rest } = cur;
  const updated: SentCard = { ...rest, sealed: false, openEventId, openedAt: roomAt };
  return { ...save, sentCards: save.sentCards.map((c, i) => (i === idx ? updated : c)) };
}

/** Marks a sent card as taken back when the GM sends `cardGone`. */
export function markSentCardGone<S extends { readonly sentCards: readonly SentCard[] }>(
  save: S,
  cardId: CardId,
): S {
  const idx = save.sentCards.findIndex(c => c.id === cardId);
  if (idx < 0) return save;
  const cur = save.sentCards[idx]!;
  if (cur.gone) return save;
  const { sealedBody: _b, sealedLines: _l, ...rest } = cur;
  const updated: SentCard = { ...rest, gone: true };
  return { ...save, sentCards: save.sentCards.map((c, i) => (i === idx ? updated : c)) };
}

/** Minimal stored event stamp shape needed to reconcile GM `sentCards` room times from room poll echoes. */
export type RoomEventStamp = {
  readonly type: string;
  readonly at: string;
  readonly payload: { readonly eid: EventId };
};

/**
 * Reconciles `sentCards` room timestamps (`roomAt` / `openedAt`) with the authoritative `at` stamped by the room server
 * when echoed back on a poll page. Returns `save` unchanged if nothing matched.
 */
export function stampSentCards<S extends { readonly sentCards: readonly SentCard[] }>(
  save: S,
  events: readonly RoomEventStamp[],
): S {
  if (!save.sentCards.length || !events.length) return save;
  const cardAt = new Map<EventId, string>();
  const openAt = new Map<EventId, string>();
  for (const ev of events) {
    const t = timeOf(ev.at);
    if (!t) continue;
    if (ev.type === 'card') cardAt.set(ev.payload.eid, t);
    else if (ev.type === 'cardOpen') openAt.set(ev.payload.eid, t);
  }
  if (!cardAt.size && !openAt.size) return save;
  let changed = false;
  const next = save.sentCards.map(c => {
    const rAt = cardAt.get(c.eventId);
    const oAt = c.openEventId ? openAt.get(c.openEventId) : undefined;
    if ((rAt && rAt !== c.roomAt) || (oAt && oAt !== c.openedAt)) {
      changed = true;
      return { ...c, ...(rAt ? { roomAt: rAt } : {}), ...(oAt ? { openedAt: oAt } : {}) };
    }
    return c;
  });
  return changed ? { ...save, sentCards: next } : save;
}

/** Minimal remote sheet view read by landing-count helpers. */
export type ReceiptSheet = {
  readonly key: SheetKey;
  readonly feed?: FeedReceipt | undefined;
};

/**
 * Records reporting sheet keys from `sheets`'s `feed.landed` receipts onto matching live `sentCards` in `room`.
 * Returns `save` unchanged when no new sheet keys landed.
 */
export function recordSentLandings<S extends { readonly sentCards: readonly SentCard[] }>(
  save: S,
  room: RoomCode | null,
  sheets: readonly ReceiptSheet[],
): S {
  if (!save.sentCards.length || !sheets.length) return save;
  const byCard = new Map<CardId, SheetKey[]>();
  for (const sheet of sheets) {
    const landed = sheet.feed?.landed;
    if (!landed?.length) continue;
    for (const cid of landed) {
      let list = byCard.get(cid);
      if (!list) {
        list = [];
        byCard.set(cid, list);
      }
      if (!list.includes(sheet.key)) list.push(sheet.key);
    }
  }
  if (!byCard.size) return save;
  let changed = false;
  const next = save.sentCards.map(c => {
    if (c.gone || c.room !== room) return c;
    const reporters = byCard.get(c.id);
    if (!reporters?.length) return c;
    const allowed = c.to ? reporters.filter(k => c.to!.includes(k)) : reporters;
    if (!allowed.length) return c;
    const additions = allowed.filter(k => !c.landedBy.includes(k));
    if (!additions.length) return c;
    changed = true;
    return { ...c, landedBy: [...c.landedBy, ...additions].slice(0, LANDED_BY_MAX) };
  });
  return changed ? { ...save, sentCards: next } : save;
}

/**
 * Counts how many targeted player phones have landed `card.id`: the union of sheet keys persisted in `card.landedBy`
 * and sheet keys currently reporting `card.id` in `sheets`'s `feed.landed`.
 */
export function sentLandingCount(
  card: Pick<SentCard, 'id' | 'to'> & { readonly landedBy?: readonly SheetKey[] },
  sheets: readonly ReceiptSheet[],
): { readonly landed: number; readonly total: number } {
  if (card.to) {
    const targets = new Set<SheetKey>(card.to);
    const landedKeys = new Set<SheetKey>();
    for (const key of card.landedBy ?? []) {
      if (targets.has(key)) landedKeys.add(key);
    }
    for (const sheet of sheets) {
      if (targets.has(sheet.key) && sheet.feed?.landed.includes(card.id)) landedKeys.add(sheet.key);
    }
    return { landed: landedKeys.size, total: targets.size };
  }
  const landedKeys = new Set<SheetKey>(card.landedBy ?? []);
  const audienceKeys = new Set<SheetKey>(landedKeys);
  for (const sheet of sheets) {
    audienceKeys.add(sheet.key);
    if (sheet.feed?.landed.includes(card.id)) landedKeys.add(sheet.key);
  }
  return { landed: landedKeys.size, total: audienceKeys.size };
}

/** Formats the landing count badge shown on the Session 1 strip and the GM Cards section. */
export function sentLandingLine(landed: number, total: number): string {
  if (total <= 0) return 'Sent (no player phones seated)';
  return total === 1 ? `Landed on ${landed} of 1 phone` : `Landed on ${landed} of ${total} phones`;
}

/** Finds the latest live (non-gone) sent card for `cueId` in `room`. */
export function latestSentForCue(
  sentCards: readonly SentCard[],
  cueId: string,
  room: RoomCode | null,
): SentCard | null {
  for (let i = sentCards.length - 1; i >= 0; i--) {
    const c = sentCards[i]!;
    if (!c.gone && c.cueId === cueId && c.room === room) return c;
  }
  return null;
}

// ── parser / repair ──

const own = (o: Record<string, unknown>, k: string): unknown => (Object.hasOwn(o, k) ? o[k] : undefined);

/** Parses and repairs `Save.sentCards`. */
export function parseSentCards(raw: unknown): SentCard[] {
  if (!Array.isArray(raw)) return [];
  const out: SentCard[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isObj(item)) continue;
    const id = parseCardId(own(item, 'id'));
    const eventId = parseEventId(own(item, 'eventId'));
    const kind = oneOf(own(item, 'kind'), CARD_KINDS, null);
    const rawTitle = own(item, 'title');
    if (!id || !eventId || !kind || typeof rawTitle !== 'string' || !rawTitle.trim() || seen.has(id)) continue;
    const room = parseRoomCode(own(item, 'room'));
    const roomAt = timeOf(own(item, 'roomAt')) ?? '';
    const rawTo = own(item, 'to');
    let to: SheetKey[] | null = null;
    if (Array.isArray(rawTo)) {
      const keys = rawTo.flatMap(k => parseSheetKey(k) ?? []);
      to = keys.length ? keys : null;
    }
    const sealed = own(item, 'sealed') === true;
    const gone = own(item, 'gone') === true;
    const rawCue = own(item, 'cueId');
    const cueId = typeof rawCue === 'string' && rawCue.trim() ? rawCue.slice(0, 60) : null;
    const rawFacts = own(item, 'factKeys');
    const factKeys: FactKey[] = [];
    if (Array.isArray(rawFacts)) {
      for (const f of rawFacts) {
        if (factKeys.length >= FACT_KEYS_MAX) break;
        const fk = parseFactKey(f);
        if (fk && !factKeys.includes(fk)) factKeys.push(fk);
      }
    }
    const rawLandedBy = own(item, 'landedBy');
    const landedBy: SheetKey[] = [];
    if (Array.isArray(rawLandedBy)) {
      for (const k of rawLandedBy) {
        if (landedBy.length >= LANDED_BY_MAX) break;
        const sk = parseSheetKey(k);
        if (sk && !landedBy.includes(sk)) landedBy.push(sk);
      }
    }
    const openEventId = parseEventId(own(item, 'openEventId'));
    const openedAt = timeOf(own(item, 'openedAt'));
    const rawSealedBody = own(item, 'sealedBody');
    const sealedBody = sealed && !gone && typeof rawSealedBody === 'string'
      ? shownText(rawSealedBody.slice(0, CARD_BOUNDS.body))
      : undefined;
    const rawSealedLines = own(item, 'sealedLines');
    const sealedLines: ShownText[] | undefined = sealed && !gone && Array.isArray(rawSealedLines)
      ? rawSealedLines
        .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        .slice(0, CARD_BOUNDS.linesMax)
        .map(x => shownText(x.slice(0, CARD_BOUNDS.line)))
      : undefined;
    seen.add(id);
    out.push({
      id,
      eventId,
      room,
      roomAt,
      to,
      kind,
      title: shownText(rawTitle.slice(0, CARD_BOUNDS.title)),
      sealed: gone ? false : sealed,
      cueId,
      factKeys,
      landedBy,
      gone,
      openEventId,
      openedAt,
      ...(sealedBody !== undefined ? { sealedBody } : {}),
      ...(sealedLines !== undefined ? { sealedLines } : {}),
    });
  }
  return out.slice(-SENT_CARDS_MAX);
}
