// card.ts: player-safe card types, branded ShownText, bounds, wire parsers, Journal shelves, and copy. Pure.
// This is the ONLY card module imported by wire code (protocol.ts, room-events.ts) and player views (journal.js).
// GM-only text (`KeptText` in cue.ts) and GM-only sent metadata (`sent-cards.ts`) are never imported here.
import { parseCardId } from './ids.ts';
import type { Brand, CardId } from './ids.ts';
import { oneOf } from './one-of.ts';
import { isIconKey } from './registry/icons.ts';
import type { IconKey } from './registry/icons.ts';
import { isObj } from './repair.ts';

/** Branded text safe to place on a player phone and send over the room wire. */
export type ShownText = Brand<string, 'ShownText'>;

/** Brands a player-safe string as `ShownText`. Never call on GM-only notes or `KeptText`. */
export const shownText = (value: string): ShownText => value as ShownText;

/** Kinds of card a GM can send to player phones. */
export const CARD_KINDS = ['window', 'handout', 'line', 'clue', 'npc', 'place'] as const;
export type CardKind = (typeof CARD_KINDS)[number];

/** Visual presentation skins for a card (code-defined, chosen by key). */
export const CARD_SKINS = ['system', 'paper', 'stone', 'stamp'] as const;
export type CardSkin = (typeof CARD_SKINS)[number];

/** Status chip values for an NPC card. */
export const NPC_CARD_STATUSES = ['alive', 'unconscious', 'returned', 'dead'] as const;
export type NpcCardStatus = (typeof NPC_CARD_STATUSES)[number];

/** Lifecycle states of a card on a player phone. */
export const CARD_STATES = ['landed', 'opened', 'gone'] as const;
export type CardState = (typeof CARD_STATES)[number];

/** Journal shelves shown on the player screen. Clues and Places appear once the hunter holds cards for them. */
export const JOURNAL_SHELVES = ['story', 'people', 'handouts', 'clues', 'places'] as const;
export type JournalShelf = (typeof JOURNAL_SHELVES)[number];

/** The three default Journal shelves always shown; Clues and Places appear as cards of those kinds arrive. */
export const DEFAULT_SHELVES: readonly JournalShelf[] = ['story', 'people', 'handouts'];

/** Maps a card kind to its Journal shelf. */
export function shelfOfKind(kind: CardKind): JournalShelf {
  switch (kind) {
    case 'npc': return 'people';
    case 'handout': return 'handouts';
    case 'clue': return 'clues';
    case 'place': return 'places';
    case 'window':
    case 'line':
      return 'story';
  }
}

/** Per-field character and count bounds for a card on the wire and in storage. */
export const CARD_BOUNDS = {
  title: 120,
  tag: 40,
  voice: 60,
  body: 2000,
  linesMax: 24,
  line: 300,
  openWhen: 160,
  sessionMax: 1e9,
} as const;

/** Maximum UTF-8 byte size of a single `card` or `cardOpen` event payload on the wire (well under server 64 KiB cap). */
export const CARD_WIRE_MAX = 24 * 1024;

/** Maximum number of card ids carried in each array of a player's `feed` sheet receipt. */
export const FEED_MAX = 24;

/**
 * The content half of a card on the wire (Reserve 1: sealed cover carries no body and no lines; no `notBefore` field).
 * A later `cardOpen` event brings the body and lines.
 */
export type WireCardContent =
  | { readonly sealed: true; readonly openWhen: ShownText }
  | { readonly sealed: false; readonly body: ShownText; readonly lines: readonly ShownText[] };

/** A card as it travels on the wire in a `card` room event. Never holds GM-only fields or `notBefore`. */
export type WireCard = WireCardContent & {
  readonly id: CardId;
  readonly kind: CardKind;
  readonly skin: CardSkin;
  readonly title: ShownText;
  readonly tag?: ShownText;
  readonly voice?: ShownText;
  readonly art?: IconKey;
  readonly npcStatus?: NpcCardStatus;
  /** Optional session number for a session recap card; the Journal pins the highest live session card. */
  readonly session?: number;
  readonly private: boolean;
};

/** Durable receipt carried on a player's next sheet push (`PushedSheet.feed`). At most `FEED_MAX` ids per list. */
export type FeedReceipt = {
  readonly landed: readonly CardId[];
  readonly unopened: readonly CardId[];
};

/** UTF-8 byte length of a serialized JSON value. */
export const cardWireBytes = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length;

/** Plain player- and GM-facing labels for cards and the Journal. */
export const CARD_WORDS = {
  journalTitle: 'Journal',
  emptyShelf: 'No cards on this shelf yet.',
  emptyJournal: 'No cards in your Journal yet. Handouts, people, and notes from the GM appear here.',
  sealedBadge: 'Sealed',
  sealedBodyFallback: 'This card is sealed until the GM opens it.',
  privateBadge: 'Private',
  updatedBadge: 'Updated',
  unreadBadge: 'New',
  openWhenPrefix: 'Opens when: ',
  backToList: 'Back to Journal',
  pinnedRecap: 'Last session recap',
  sessionBadge: (session: number): string => (session >= 1 ? `Session ${session}` : 'Night recap'),
  shelves: {
    story: 'Story',
    people: 'People',
    handouts: 'Handouts',
    clues: 'Clues',
    places: 'Places',
  } satisfies Record<JournalShelf, string>,
  kinds: {
    window: 'Window',
    handout: 'Handout',
    line: 'Line',
    clue: 'Clue',
    npc: 'Person',
    place: 'Place',
  } satisfies Record<CardKind, string>,
  skins: {
    system: 'System',
    paper: 'Paper',
    stone: 'Stone',
    stamp: 'Stamp',
  } satisfies Record<CardSkin, string>,
  npcStatuses: {
    alive: 'Alive',
    unconscious: 'Unconscious',
    returned: 'Returned',
    dead: 'Dead',
  } satisfies Record<NpcCardStatus, string>,
  pillAria: (unread: number): string => (unread > 0 ? `Journal, ${unread} unread` : 'Journal'),
} as const;

const own = (o: Record<string, unknown>, k: string): unknown => (Object.hasOwn(o, k) ? o[k] : undefined);

/**
 * Strictly parses a `WireCard` from wire input.
 * Refuses `notBefore`, refuses a sealed card that carries `body` or `lines`, refuses `npcStatus` on non-NPC cards,
 * refuses empty titles, and refuses open cards with neither body nor lines.
 */
export function parseWireCard(raw: unknown): WireCard | null {
  if (!isObj(raw)) return null;
  if (own(raw, 'notBefore') !== undefined) return null;
  const id = parseCardId(own(raw, 'id'));
  if (!id) return null;
  const kind = oneOf(own(raw, 'kind'), CARD_KINDS, null);
  const skin = oneOf(own(raw, 'skin'), CARD_SKINS, null);
  if (!kind || !skin) return null;
  const rawTitle = own(raw, 'title');
  if (typeof rawTitle !== 'string') return null;
  const titleStr = rawTitle.slice(0, CARD_BOUNDS.title);
  if (!titleStr.trim()) return null;

  const rawTag = own(raw, 'tag');
  let tag: ShownText | undefined;
  if (rawTag !== undefined) {
    if (typeof rawTag !== 'string') return null;
    const t = rawTag.slice(0, CARD_BOUNDS.tag);
    if (t.trim()) tag = shownText(t);
  }

  const rawVoice = own(raw, 'voice');
  let voice: ShownText | undefined;
  if (rawVoice !== undefined) {
    if (typeof rawVoice !== 'string') return null;
    const v = rawVoice.slice(0, CARD_BOUNDS.voice);
    if (v.trim()) voice = shownText(v);
  }

  const rawArt = own(raw, 'art');
  let art: IconKey | undefined;
  if (rawArt !== undefined) {
    if (!isIconKey(rawArt)) return null;
    art = rawArt;
  }

  const rawStatus = own(raw, 'npcStatus');
  let npcStatus: NpcCardStatus | undefined;
  if (rawStatus !== undefined) {
    if (kind !== 'npc') return null;
    const s = oneOf(rawStatus, NPC_CARD_STATUSES, null);
    if (!s) return null;
    npcStatus = s;
  }

  const rawSession = own(raw, 'session');
  let session: number | undefined;
  if (rawSession !== undefined) {
    if (
      typeof rawSession !== 'number'
      || !Number.isFinite(rawSession)
      || !Number.isInteger(rawSession)
      || rawSession < 0
      || rawSession > CARD_BOUNDS.sessionMax
    ) return null;
    session = rawSession;
  }

  const rawPriv = own(raw, 'private');
  if (rawPriv !== undefined && typeof rawPriv !== 'boolean') return null;
  const isPrivate = rawPriv === true;

  const rawSealed = own(raw, 'sealed');
  if (typeof rawSealed !== 'boolean') return null;

  const base = {
    id,
    kind,
    skin,
    title: shownText(titleStr),
    ...(tag !== undefined ? { tag } : {}),
    ...(voice !== undefined ? { voice } : {}),
    ...(art !== undefined ? { art } : {}),
    ...(npcStatus !== undefined ? { npcStatus } : {}),
    ...(session !== undefined ? { session } : {}),
    private: isPrivate,
  };

  if (rawSealed) {
    if (own(raw, 'body') !== undefined || own(raw, 'lines') !== undefined) return null;
    const rawOpenWhen = own(raw, 'openWhen');
    if (rawOpenWhen !== undefined && typeof rawOpenWhen !== 'string') return null;
    const openWhen = shownText((typeof rawOpenWhen === 'string' ? rawOpenWhen : '').slice(0, CARD_BOUNDS.openWhen));
    return { ...base, sealed: true, openWhen };
  }

  const rawBody = own(raw, 'body');
  if (rawBody !== undefined && typeof rawBody !== 'string') return null;
  const bodyStr = (typeof rawBody === 'string' ? rawBody : '').slice(0, CARD_BOUNDS.body);
  const rawLines = own(raw, 'lines');
  const lines: ShownText[] = [];
  if (rawLines !== undefined) {
    if (!Array.isArray(rawLines)) return null;
    for (const item of rawLines) {
      if (lines.length >= CARD_BOUNDS.linesMax) break;
      if (typeof item !== 'string') continue;
      const s = item.slice(0, CARD_BOUNDS.line);
      if (s.trim()) lines.push(shownText(s));
    }
  }
  if (!bodyStr.trim() && lines.length === 0) return null;
  return { ...base, sealed: false, body: shownText(bodyStr), lines };
}

/** Parses a `FeedReceipt` from a pushed sheet, returning `null` if malformed. Deduplicates and bounds each list to `FEED_MAX`. */
export function parseFeedReceipt(raw: unknown): FeedReceipt | null {
  if (!isObj(raw)) return null;
  const rawLanded = own(raw, 'landed');
  const rawUnopened = own(raw, 'unopened');
  if (!Array.isArray(rawLanded) || !Array.isArray(rawUnopened)) return null;
  const readIds = (arr: unknown[]): CardId[] => {
    const out: CardId[] = [];
    const seen = new Set<string>();
    for (const item of arr) {
      if (out.length >= FEED_MAX) break;
      const cid = parseCardId(item);
      if (cid && !seen.has(cid)) {
        seen.add(cid);
        out.push(cid);
      }
    }
    return out;
  };
  return { landed: readIds(rawLanded), unopened: readIds(rawUnopened) };
}
