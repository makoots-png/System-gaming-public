// server.ts: serves the built app and the "campaign room" API for The Hunter System. Bun only, no dependencies.
// Only files that scripts/build.ts produced are served, so nothing else in the repo is reachable.
// The server's rules (a room's life, a removal's window, the database's life) are in src/core/room-server.ts; what a
// message, sheet or doc may hold is src/core/protocol.ts. Everything a room holds is in its store: this file keeps no
// room state of its own, so a restart changes nothing a player sees.

import { brotliCompressSync, constants as zlibConstants } from 'node:zlib';
import { CLAIM_CODE_LEN, CODE_CHARS, CODE_LEN, parseClaimCode } from './src/core/ids.ts';
import type { ClaimCode } from './src/core/ids.ts';
import { catalogIdOf } from './src/core/catalog-id.ts';
import { sha256Hex } from './src/core/sha256.ts';
import { buildApp, type Built } from './scripts/build.ts';
import { BACKUP_MAX, CATALOG_MAX, DOCS, DOC_MAX, SHEET_MAX, WIRES, wireDocs, EVENTS, ROOM_PAGE, apiError, boardTag, catalogReadOf, deviceOf, isEventType, parseBackupData, parseBackupMeta, parseBackupReason, parseCatalogDoc, parseCatalogId, parseCatalogKey, parseCatalogReadIds, parseDeviceId, parseDocName, parseEvent, parseRoomCode, parseSheet, parseSheetKey, sentAgain, servedPage, sheetFor, speaksFor } from './src/core/protocol.ts';
import type { BackupMeta, BackupReason, CatalogDoc, CatalogId, CatalogPointer, DeviceId, DocName, EventId, DocOf, KickedDoc, PushedSheet, RoomCode, RoomDocs, RoomEvent, RoomState, RoomSheet, ServedSheet, SheetKey, Stored, StoredBackup, StoredEvent, RoomViewer } from './src/core/protocol.ts';
import { CLAIM_TTL_MS, DB_RETRY_MS, STREAM_HEARTBEAT_MS, STREAM_MAX_AGE_MS, STREAM_MAX_LISTENERS, STREAM_RETRY_MS, catalogLive, catalogLiveSince, claimLive, dbHealth, dbStep, kickedAfter, liveSince, pushed, roomLive } from './src/core/room-server.ts';
import type { Db, DbEvent, Pushed, RemovalChange } from './src/core/room-server.ts';
import { ownedBy, ownerOf, ownerStep, parseTokenHash } from './src/core/sync/owner.ts';
import type { Owner, OwnerEvent, TokenHash } from './src/core/sync/owner.ts';
import { RULES, rulesOf } from './src/core/rules.ts';

const NO_CACHE = /\.(html|js|css)$/;
const PRIMER_ART = /^\/intro\/primer\//;
const SPRITE_PNG = /^\/sprites\/.+\.png$/;
const COMPRESSIBLE_TYPE = /^(?:text\/|application\/manifest\+json|image\/svg\+xml)/;
const STATIC_BR_QUALITY = 9;
const STATIC_GZ_LEVEL = 6;
const JSON_GZIP_MIN = 1024;
const JSON_GZIP_LEVEL = 3;
const BASE_HEADERS = { 'Server-Timing': 'hunter-api', 'X-Content-Type-Options': 'nosniff' };

type StaticEncoding = 'identity' | 'gzip' | 'br';
type PreparedFile = {
  readonly type: string;
  readonly body: Uint8Array<ArrayBuffer>;
  readonly br: Uint8Array<ArrayBuffer> | null;
  readonly gzip: Uint8Array<ArrayBuffer> | null;
  readonly hash: string;
};

/** Picks the best supported encoding from `Accept-Encoding` (RFC 9110 §12.5.3); ties prefer `br` over `gzip`. */
function pickEncoding(header: string | null, allowBr: boolean, allowGzip: boolean): StaticEncoding {
  if (!header || (!allowBr && !allowGzip)) return 'identity';
  let brQ: number | null = null, gzQ: number | null = null, starQ: number | null = null;
  for (const part of header.split(',')) {
    const segs = part.split(';');
    const coding = (segs[0] ?? '').trim().toLowerCase();
    if (!coding) continue;
    let q = 1;
    let valid = true;
    for (let i = 1; i < segs.length; i++) {
      const param = segs[i]!.trim();
      if (/^q=/i.test(param)) {
        const parsed = Number(param.slice(2).trim());
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) { valid = false; break; }
        q = parsed;
      }
    }
    if (!valid) continue;
    if (coding === 'br') brQ = brQ === null ? q : Math.max(brQ, q);
    else if (coding === 'gzip' || coding === 'x-gzip') gzQ = gzQ === null ? q : Math.max(gzQ, q);
    else if (coding === '*') starQ = starQ === null ? q : Math.max(starQ, q);
  }
  const br = allowBr ? (brQ ?? starQ ?? 0) : 0;
  const gz = allowGzip ? (gzQ ?? starQ ?? 0) : 0;
  if (br > 0 && br >= gz) return 'br';
  if (gz > 0) return 'gzip';
  return 'identity';
}

/** Weak entity-tag comparison for `If-None-Match` (RFC 9110 §13.1.2). */
function etagMatches(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false;
  const trimmed = ifNoneMatch.trim();
  if (trimmed === '*') return true;
  const stripWeak = (tag: string): string => (tag.startsWith('W/') ? tag.slice(2) : tag);
  const target = stripWeak(etag);
  for (const raw of trimmed.split(',')) {
    const candidate = raw.trim();
    if (candidate && stripWeak(candidate) === target) return true;
  }
  return false;
}

/** Hashes every built file for ETags and pre-compresses served text files once per process. */
function prepareStatic(b: Built): Map<string, PreparedFile> {
  const out = new Map<string, PreparedFile>();
  for (const [path, file] of b.files) {
    const hash = new Bun.CryptoHasher('sha256').update(file.body).digest('hex').slice(0, 16);
    let br: Uint8Array<ArrayBuffer> | null = null;
    let gzip: Uint8Array<ArrayBuffer> | null = null;
    if (COMPRESSIBLE_TYPE.test(file.type)) {
      const brBuf = brotliCompressSync(file.body, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: STATIC_BR_QUALITY } });
      if (brBuf.byteLength < file.body.byteLength) br = brBuf;
      const gzBuf = Bun.gzipSync(file.body, { level: STATIC_GZ_LEVEL });
      if (gzBuf.byteLength < file.body.byteLength) gzip = gzBuf;
    }
    out.set(path, { type: file.type, body: file.body, br, gzip, hash });
  }
  return out;
}

/** A value made on first use and kept: the build, its compressed static assets, and this process's database. */
function once<T>(make: () => T): () => T {
  let made: { value: T } | null = null;
  return () => (made ??= { value: make() }).value;
}
const built = once((): Promise<Built> => buildApp());
const staticAssets = once(async (): Promise<Map<string, PreparedFile>> => prepareStatic(await built()));

async function staticFile(req: Request, path: string): Promise<Response | null> {
  const file = (await staticAssets()).get(path);
  if (!file) return null;
  const enc = pickEncoding(req.headers.get('accept-encoding'), file.br !== null, file.gzip !== null);
  const etag = enc === 'br' ? `"${file.hash}-br"` : enc === 'gzip' ? `"${file.hash}-gz"` : `"${file.hash}"`;
  const body = enc === 'br' ? file.br! : enc === 'gzip' ? file.gzip! : file.body;
  const cacheControl = NO_CACHE.test(path)
    ? 'no-cache'
    : (PRIMER_ART.test(path) || SPRITE_PNG.test(path))
      ? 'public, max-age=3600'
      : null;

  if (etagMatches(req.headers.get('if-none-match'), etag)) {
    const headers: Record<string, string> = { ...BASE_HEADERS, ETag: etag, Vary: 'Accept-Encoding' };
    if (cacheControl) headers['Cache-Control'] = cacheControl;
    return new Response(null, { status: 304, headers });
  }

  const headers: Record<string, string> = {
    ...BASE_HEADERS,
    'Content-Type': file.type,
    'Content-Length': String(body.byteLength),
    ETag: etag,
    Vary: 'Accept-Encoding',
  };
  if (cacheControl) headers['Cache-Control'] = cacheControl;
  if (enc !== 'identity') headers['Content-Encoding'] = enc;
  return new Response(req.method === 'HEAD' ? null : body, { status: 200, headers });
}

const iso = (ms: number) => new Date(ms).toISOString();
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
/** An error's code (Bun's Postgres errors carry one, ERR_POSTGRES_CONNECTION_REFUSED), safe to show: no host, no user. */
const codeOf = (e: unknown): string => {
  const code = e instanceof Error && 'code' in e ? e.code : null;
  return typeof code === 'string' && /^[A-Z0-9_]{1,60}$/.test(code) ? code : 'unreachable';
};

// ── the store ──
/** Who the `_kicked` doc is from: the server writes it, no phone. */
const SERVER_DEVICE = 'server' as DeviceId;
export const MAX_BODY = 64 * 1024;
const CATALOG_BODY_MAX = CATALOG_MAX + 1024, BACKUP_BODY_MAX = BACKUP_MAX + 1024, MEM_ROOMS = 2000, MEM_CATALOGS = 2000, PRESENCE_MAX = 200;
const utf8Bytes = (s: string): number => new TextEncoder().encode(s).length;
/** Constant-time compare of two hex hashes. */
function sameHash(got: string, want: string): boolean {
  let d = got.length ^ want.length;
  for (let i = 0; i < want.length; i++) d |= (got.charCodeAt(i) || 0) ^ want.charCodeAt(i);
  return d === 0;
}
/**
 * The most events a room keeps in the memory store, only to bound the process's memory: past it the room refuses a new
 * event (`room full`) and forgets none, so every phone reads every message it was sent and an event id is taken once for
 * the room's life, as in Postgres, which has no such bound. A guess at many long sessions (notes-5-trade.md 12.7).
 */
export const MEM_EVENTS = 20_000;
/** A page of a room's events after a cursor: where to ask from next, and whether the page was full. */
type Page = { events: StoredEvent[]; next: number; more: boolean };
/** What a room holds besides its events: its board revision, the hunter sheets by key and the room docs by name. */
type Board = { rev: number; sheets: Record<SheetKey, Stored<RoomSheet>>; docs: RoomDocs };
/** One stored GM catalog row: its derived id, SHA-256 key hash, monotonic rev, last update ms, and parsed doc. */
type StoredCatalog = { readonly id: CatalogId; readonly keyHash: string; readonly rev: number; readonly updated: number; readonly data: CatalogDoc };
/** What `putCatalog` answered: stored with its new rev, or refused (`forbidden`, `full`, or `conflict` with the server's rev). */
type CatalogPut =
  | { readonly ok: true; readonly rev: number }
  | { readonly ok: false; readonly why: 'forbidden' | 'full' }
  | { readonly ok: false; readonly why: 'conflict'; readonly rev: number };
/** What `linkCatalog` answered: the room's linked catalog pointer, or refused (`missing` or `forbidden`). */
type CatalogLink =
  | { readonly ok: true; readonly pointer: CatalogPointer }
  | { readonly ok: false; readonly why: 'missing' | 'forbidden' };
/** What `redeemClaim` answered: the recovered seat's sheet key and sheet, or why it was refused. */
type ClaimRedeem =
  | { readonly ok: true; readonly key: SheetKey; readonly sheet: PushedSheet }
  | { readonly ok: false; readonly why: 'invalid' | 'noSheet' };
/**
 * Where rooms live. It keeps only what a protocol parser accepted and answers it typed; Postgres rows are parsed again
 * on the way out, since the database is outside the process. `now` is the request's clock, read once per request.
 * Presence (each phone's last poll) is kept in the process, never written to the database (S04), and goes with its room.
 */
export interface Store {
  readonly kind: 'postgres' | 'memory';
  /** Throws when the store cannot answer now; /api/health asks it. */
  check(): Promise<void>;
  /** Removes every room not live at `now` (with its events, sheets, owners and presence) and every unlinked expired catalog. The only sweep. */
  sweep(now: number): Promise<RoomCode[]>;
  /** False when the code is taken (or the memory store is full). Every room has a GM key. */
  create(code: RoomCode, keyHash: string, now: number): Promise<boolean>;
  /** Null when there is no such room. */
  keyHash(code: RoomCode): Promise<string | null>;
  /** Marks a live room used at `now`; false when it is unknown or no longer live. */
  touch(code: RoomCode, now: number): Promise<boolean>;
  /** As touch, but leaves the room's last use where it was. */
  exists(code: RoomCode, now: number): Promise<boolean>;
  /**
   * Stores the event as the room's next and answers its seq. The same event again under an id the room holds (a
   * phone's outbox sends again what got no answer, or an offer's later end: `sentAgain` in src/core/protocol.ts)
   * answers the stored event's seq and stores nothing; a different event under that id answers `idTaken` and stores
   * nothing. A store keeps every event of a live room; null: the room is full and stores no more (the memory store past
   * `MEM_EVENTS`).
   */
  addEvent(code: RoomCode, from: DeviceId, event: RoomEvent, now: number): Promise<number | 'idTaken' | null>;
  events(code: RoomCode, after: number): Promise<Page>;
  /** The room's current board revision, bumped in the same write as any sheet, doc, removal or catalog link. */
  rev(code: RoomCode): Promise<number>;
  /** The room whole, every sheet and doc parsed with its consistent `rev`, for a poll. No change of the room reads it: each is one call below. */
  board(code: RoomCode): Promise<Board>;
  /**
   * Keeps the pushed sheet unless `pushed` (src/core/room-server.ts) refuses it: its hunter was removed lately, or the
   * room is full. One change of the room: no removal and no other push comes between its read and its write.
   */
  pushSheet(code: RoomCode, key: SheetKey, from: DeviceId, sheet: RoomSheet, now: number): Promise<Pushed>;
  /**
   * The GM removes `key`'s hunter (its sheet out of the room, its phone's slot moved by `removed` with the phone's sheets
   * left, so freed only with its last, the removal in the `_kicked` doc under the name the board showed) or allows it
   * back (the removal lifted). Answers the doc after. One change of the room, as `pushSheet`: the `_kicked` doc has no
   * other writer, so no removal is lost to another.
   */
  setRemoval(code: RoomCode, key: SheetKey, change: RemovalChange, now: number): Promise<KickedDoc>;
  /** Any doc but `kicked`, which only `setRemoval` writes. */
  putDoc<K extends Exclude<DocName, 'kicked'>>(code: RoomCode, name: K, from: DeviceId, doc: DocOf<K>, now: number): Promise<void>;
  /** `dev`'s slot in this room: which phone's token speaks for its sheets (S07, src/core/sync/owner.ts). A read. */
  owner(code: RoomCode, dev: DeviceId): Promise<Owner>;
  /**
   * Moves `dev`'s slot by `ownerStep` and answers it after: a phone's write (the first writer of a free slot binds it)
   * or the GM's release. One change of the room, so of two first writes at once one binds and the other is refused.
   * A removal moves it inside `setRemoval`, which alone knows how many of the phone's sheets are left.
   */
  moveOwner(code: RoomCode, dev: DeviceId, event: Exclude<OwnerEvent, { type: 'removed' }>): Promise<Owner>;
  /**
   * Frees `deviceOf(key)`'s slot and, when the room holds a live (non-deleted) sheet under `key`, stores a one-time
   * claim code hash valid until `expiresAt` (replacing any earlier claim for `key`). Answers whether a claim was kept.
   */
  releaseWithClaim(code: RoomCode, key: SheetKey, codeHash: TokenHash, expiresAt: number): Promise<boolean>;
  /**
   * Consumes a live one-time claim matching `codeHash` at `now`, binds `deviceOf(key)`'s slot to `tokenHash`, and
   * answers the stored sheet with its `key`. One change of the room: each claim code works at most once.
   */
  redeemClaim(code: RoomCode, codeHash: TokenHash, tokenHash: TokenHash, now: number): Promise<ClaimRedeem>;
  /** Creates (`ifRev: 0`) or atomically updates a GM catalog when `ifRev` matches the current rev and `keyHash` matches. */
  putCatalog(id: CatalogId, keyHash: string, ifRev: number, data: CatalogDoc, now: number): Promise<CatalogPut>;
  /** Reads a GM catalog whole by id (for `GET /api/catalogs/:id`), or null when absent or unreadable. */
  getCatalog(id: CatalogId): Promise<StoredCatalog | null>;
  /** Links room `code` to catalog `id` after verifying `id` exists and its `keyHash` matches. */
  linkCatalog(code: RoomCode, id: CatalogId, keyHash: string, now: number): Promise<CatalogLink>;
  /** Reads only `{ id, rev }` of the catalog linked to room `code` (never loading its `data` blob), or null if unlinked. */
  catalogPointer(code: RoomCode): Promise<CatalogPointer | null>;
  /** Reads the catalog linked to room `code` (for `POST /api/rooms/:code/catalog/read`), or null if unlinked or unreadable. */
  roomCatalog(code: RoomCode): Promise<{ readonly id: CatalogId; readonly rev: number; readonly data: CatalogDoc } | null>;
  /** Stores or replaces the GM's campaign backup for room `code` (F28) and answers its metadata. */
  putBackup(code: RoomCode, data: Record<string, unknown>, session: number, reason: BackupReason, bytes: number, now: number): Promise<BackupMeta>;
  /** Reads only the metadata of room `code`'s campaign backup (never loading its JSON blob), or null when none exists. */
  backupMeta(code: RoomCode): Promise<BackupMeta | null>;
  /** Reads the full campaign backup of room `code` (for `GET /api/rooms/:code/backup`), or null when none exists or unreadable. */
  getBackup(code: RoomCode): Promise<StoredBackup | null>;
  see(code: RoomCode, dev: DeviceId, now: number): void;
  presence(code: RoomCode): ReadonlyMap<DeviceId, number>;
  close(): Promise<void>;
}

/** Each live room's phones and their last poll. At `PRESENCE_MAX` phones the stalest goes, so a real player is never refused. */
function presenceBook() {
  const rooms = new Map<RoomCode, Map<DeviceId, number>>();
  return {
    see(code: RoomCode, dev: DeviceId, now: number): void {
      let m = rooms.get(code);
      if (!m) rooms.set(code, m = new Map());
      if (!m.has(dev) && m.size >= PRESENCE_MAX) {
        let stalest: DeviceId | null = null;
        for (const [d, t] of m) if (stalest === null || t < m.get(stalest)!) stalest = d;
        if (stalest !== null) m.delete(stalest);
      }
      m.set(dev, now);
    },
    of: (code: RoomCode): ReadonlyMap<DeviceId, number> => rooms.get(code) ?? new Map(),
    drop(codes: readonly RoomCode[]): void { for (const c of codes) rooms.delete(c); },
  };
}

/** A doc kept under its name. One generic step, so each name keeps its own doc type. */
function withDoc<K extends DocName>(docs: RoomDocs, name: K, doc: Stored<DocOf<K>>): void {
  const typed: { [P in K]?: Stored<DocOf<P>> } = docs;
  typed[name] = doc;
}

/** The name a removal keeps for a sheet: its hunter's, or none for a tombstone or no sheet. */
const nameOn = (sheet: RoomSheet | null): string => (sheet && 'hunter' in sheet ? sheet.hunter.name : '');

/** One pending one-time claim code for a released seat in memory: its SHA-256 hash and expiry ms. */
type MemClaim = { readonly codeHash: TokenHash; readonly expiresAt: number };
/** A room in memory. `events[i]` has seq i + 1, since the store forgets none; `ids` answers an event id's seq; `rev` bumps on any board or catalog-link change. */
type MemRoom = { touched: number; rev: number; events: StoredEvent[]; ids: Map<EventId, number>; board: { sheets: Record<SheetKey, Stored<RoomSheet>>; docs: RoomDocs }; keyHash: string; owners: Map<DeviceId, TokenHash>; claims: Map<SheetKey, MemClaim>; catalogId: CatalogId | null; backup: StoredBackup | null };
/** The slot `dev` has in a memory room. */
const memOwner = (r: MemRoom, dev: DeviceId): Owner => ownerOf(r.owners.get(dev) ?? null);
/** Keeps `o` as `dev`'s slot in a memory room: a free slot holds no row. */
function keepMemOwner(r: MemRoom, dev: DeviceId, o: Owner): Owner {
  if (o.at === 'bound') r.owners.set(dev, o.hash); else r.owners.delete(dev);
  return o;
}
export function memoryStore(): Store {
  const rooms = new Map<RoomCode, MemRoom>(), catalogs = new Map<CatalogId, StoredCatalog>(), book = presenceBook();
  /** A room a route already touched in this request. */
  const room = (code: RoomCode): MemRoom => {
    const r = rooms.get(code);
    if (!r) throw new Error(`no room ${code}`);
    return r;
  };
  const live = (code: RoomCode, now: number): MemRoom | null => {
    const r = rooms.get(code);
    return r && roomLive(r.touched, now) ? r : null;
  };
  return {
    kind: 'memory',
    async check() {},
    async sweep(now) {
      const gone = [...rooms].filter(([, r]) => !roomLive(r.touched, now)).map(([c]) => c);
      for (const c of gone) rooms.delete(c);
      book.drop(gone);
      for (const r of rooms.values()) {
        for (const [k, cl] of [...r.claims]) if (!claimLive(cl.expiresAt, now)) r.claims.delete(k);
      }
      const linked = new Set<CatalogId>();
      for (const r of rooms.values()) if (r.catalogId) linked.add(r.catalogId);
      for (const [id, c] of [...catalogs]) if (!catalogLive(c.updated, linked.has(id), now)) catalogs.delete(id);
      return gone;
    },
    async create(code, keyHash, now) {
      if (rooms.size >= MEM_ROOMS || rooms.has(code)) return false;
      rooms.set(code, { touched: now, rev: 0, events: [], ids: new Map(), board: { sheets: {}, docs: {} }, keyHash, owners: new Map(), claims: new Map(), catalogId: null, backup: null });
      return true;
    },
    async keyHash(code) { return rooms.get(code)?.keyHash ?? null; },
    async touch(code, now) { const r = live(code, now); if (r) r.touched = now; return !!r; },
    async exists(code, now) { return !!live(code, now); },
    async addEvent(code, from, event, now) {
      const r = room(code), held = r.ids.get(event.payload.eid);
      if (held !== undefined) { const was = r.events[held - 1]; return was && sentAgain(was, event) ? held : 'idTaken'; }
      if (r.events.length >= MEM_EVENTS) return null;
      const seq = r.events.length + 1;
      r.events.push({ ...event, seq, at: iso(now), from });
      r.ids.set(event.payload.eid, seq);
      return seq;
    },
    async events(code, after) {
      const events = room(code).events.slice(after, after + ROOM_PAGE);
      return { events, next: events.length ? events[events.length - 1]!.seq : after, more: events.length >= ROOM_PAGE };
    },
    async rev(code) { return room(code).rev; },
    async board(code) { const r = room(code), b = r.board; return { rev: r.rev, sheets: { ...b.sheets }, docs: { ...b.docs } }; },
    // each of the three is one synchronous step, so no other request runs inside it
    async pushSheet(code, key, from, sheet, now) {
      const r = room(code), { sheets, docs } = r.board;
      const answer = pushed(docs.kicked?.data ?? null, key, key in sheets, Object.keys(sheets).length, now);
      if (answer === 'stored') {
        sheets[key] = { at: iso(now), from, data: sheet };
        if ('deleted' in sheet) r.claims.delete(key);
        r.rev += 1;
      }
      return answer;
    },
    async setRemoval(code, key, change, now) {
      const r = room(code), { sheets, docs } = r.board;
      const name = change === 'remove' ? nameOn(sheets[key]?.data ?? null) : null;
      if (change === 'remove') {
        delete sheets[key];
        r.claims.delete(key);
        const dev = deviceOf(key), left = Object.keys(sheets).filter(k => deviceOf(k as SheetKey) === dev).length;
        keepMemOwner(r, dev, ownerStep(memOwner(r, dev), { type: 'removed', left }));
      }
      const doc = kickedAfter(docs.kicked?.data ?? null, key, name, now);
      docs.kicked = { at: iso(now), from: SERVER_DEVICE, data: doc };
      r.rev += 1;
      return doc;
    },
    async putDoc(code, name, from, doc, now) { const r = room(code); withDoc(r.board.docs, name, { at: iso(now), from, data: doc }); r.rev += 1; },
    async owner(code, dev) { return memOwner(room(code), dev); },
    async moveOwner(code, dev, event) { const r = room(code); return keepMemOwner(r, dev, ownerStep(memOwner(r, dev), event)); },
    async releaseWithClaim(code, key, codeHash, expiresAt) {
      const r = room(code), dev = deviceOf(key);
      keepMemOwner(r, dev, ownerStep(memOwner(r, dev), { type: 'release' }));
      const held = r.board.sheets[key]?.data;
      if (!held || 'deleted' in held) { r.claims.delete(key); return false; }
      r.claims.set(key, { codeHash, expiresAt });
      return true;
    },
    async redeemClaim(code, codeHash, tokenHash, now) {
      const r = room(code);
      let matched: SheetKey | null = null;
      for (const [k, cl] of [...r.claims]) {
        if (sameHash(cl.codeHash, codeHash)) {
          if (claimLive(cl.expiresAt, now)) matched = k;
          else r.claims.delete(k);
        }
      }
      if (!matched) return { ok: false, why: 'invalid' };
      r.claims.delete(matched);
      const held = r.board.sheets[matched]?.data;
      if (!held || 'deleted' in held) return { ok: false, why: 'noSheet' };
      const dev = deviceOf(matched);
      keepMemOwner(r, dev, ownerStep(ownerStep(memOwner(r, dev), { type: 'release' }), { type: 'write', hash: tokenHash }));
      r.rev += 1;
      return { ok: true, key: matched, sheet: held };
    },
    async putCatalog(id, keyHash, ifRev, data, now) {
      const cur = catalogs.get(id);
      if (!cur) {
        if (ifRev !== 0) return { ok: false, why: 'conflict', rev: 0 };
        if (catalogs.size >= MEM_CATALOGS) return { ok: false, why: 'full' };
        catalogs.set(id, { id, keyHash, rev: 1, updated: now, data });
        return { ok: true, rev: 1 };
      }
      if (!sameHash(cur.keyHash, keyHash)) return { ok: false, why: 'forbidden' };
      if (cur.rev !== ifRev) return { ok: false, why: 'conflict', rev: cur.rev };
      const rev = cur.rev + 1;
      catalogs.set(id, { ...cur, rev, updated: now, data });
      return { ok: true, rev };
    },
    async getCatalog(id) { return catalogs.get(id) ?? null; },
    async linkCatalog(code, id, keyHash) {
      const r = room(code), c = catalogs.get(id);
      if (!c) return { ok: false, why: 'missing' };
      if (!sameHash(c.keyHash, keyHash)) return { ok: false, why: 'forbidden' };
      r.catalogId = id;
      r.rev += 1;
      return { ok: true, pointer: { id, rev: c.rev } };
    },
    async catalogPointer(code) {
      const id = room(code).catalogId, c = id ? catalogs.get(id) : null;
      return c ? { id: c.id, rev: c.rev } : null;
    },
    async roomCatalog(code) {
      const id = room(code).catalogId, c = id ? catalogs.get(id) : null;
      return c ? { id: c.id, rev: c.rev, data: c.data } : null;
    },
    async putBackup(code, data, session, reason, bytes, now) {
      const r = room(code), meta: BackupMeta = { at: iso(now), session, reason, bytes };
      r.backup = { ...meta, data };
      return meta;
    },
    async backupMeta(code) {
      const b = room(code).backup;
      return b ? { at: b.at, session: b.session, reason: b.reason, bytes: b.bytes } : null;
    },
    async getBackup(code) { return room(code).backup; },
    see: book.see,
    presence: book.of,
    async close() {},
  };
}

/** A stored row no parser of this build reads (a room from another build). It is left out of the answer, said in the log. */
function unread(what: string, code: RoomCode, at: string): [] {
  console.warn(`[server] room ${code}: ${what} ${at} is not one this build reads; left out`);
  return [];
}

/** Opens Postgres at `url` and makes its tables. Throws when Postgres does not answer: the caller's database is then down. */
export async function postgresStore(url: string): Promise<Store> {
  const db = new Bun.SQL(url), book = presenceBook();
  try {
    await db`CREATE TABLE IF NOT EXISTS rooms (code text PRIMARY KEY, created bigint NOT NULL, touched bigint NOT NULL)`;
    await db`CREATE TABLE IF NOT EXISTS events (room text NOT NULL, seq integer NOT NULL, at bigint NOT NULL, from_id text NOT NULL, type text NOT NULL, payload jsonb NOT NULL, PRIMARY KEY (room, seq))`;
    await db`CREATE TABLE IF NOT EXISTS sheets (room text NOT NULL, hid text NOT NULL, at bigint NOT NULL, from_id text NOT NULL, data jsonb NOT NULL, PRIMARY KEY (room, hid))`;
    await db`ALTER TABLE rooms ADD COLUMN IF NOT EXISTS gm_key_hash text`;
    await db`CREATE TABLE IF NOT EXISTS sheet_owners (room text NOT NULL, device text NOT NULL, token_hash text NOT NULL, PRIMARY KEY (room, device))`;
    await db`CREATE TABLE IF NOT EXISTS seat_claims (room text NOT NULL, hid text NOT NULL, code_hash text NOT NULL, expires_at bigint NOT NULL, PRIMARY KEY (room, hid))`;
    await db`CREATE TABLE IF NOT EXISTS room_backups (room text PRIMARY KEY, at bigint NOT NULL, session integer NOT NULL, reason text NOT NULL, bytes integer NOT NULL, data jsonb NOT NULL)`;
    await db`CREATE TABLE IF NOT EXISTS catalogs (id text PRIMARY KEY, key_hash text NOT NULL, rev integer NOT NULL, updated bigint NOT NULL, data jsonb NOT NULL)`;
    await db`ALTER TABLE rooms ADD COLUMN IF NOT EXISTS catalog_id text`;
    // A room's last seq is its own counter, taken under the room's row lock; an event id is held once per room. Rows of
    // builds before this one: the counter is raised to the room's highest seq and each event's id is read from its
    // payload (a repeat of an id keeps none). Both change nothing when run again.
    await db`ALTER TABLE rooms ADD COLUMN IF NOT EXISTS seq integer NOT NULL DEFAULT 0`;
    await db`ALTER TABLE rooms ADD COLUMN IF NOT EXISTS rev integer NOT NULL DEFAULT 0`;
    await db`ALTER TABLE events ADD COLUMN IF NOT EXISTS eid text`;
    await db`UPDATE rooms SET seq = e.top FROM (SELECT room, MAX(seq) AS top FROM events GROUP BY room) e WHERE rooms.code = e.room AND rooms.seq < e.top`;
    await db`UPDATE events e SET eid = e.payload->>'eid' WHERE e.eid IS NULL AND NOT EXISTS (SELECT 1 FROM events o WHERE o.room = e.room AND o.seq < e.seq AND o.payload->>'eid' = e.payload->>'eid')`;
    await db`CREATE UNIQUE INDEX IF NOT EXISTS events_eid ON events (room, eid)`;
    // Builds before this one bound the JSON text, which Bun sends as a JSON string, so a row held a string of JSON.
    // Unwrapped once; a row already an object is left as it is, so this runs at every start and changes nothing after.
    await db`UPDATE events SET payload = (payload #>> '{}')::jsonb WHERE jsonb_typeof(payload) = 'string'`;
    await db`UPDATE sheets SET data = (data #>> '{}')::jsonb WHERE jsonb_typeof(data) = 'string'`;
  } catch (e) {
    await db.close();
    throw e;
  }
  const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);
  // A value is bound as itself: Bun sends an object as JSON, and a string as a JSON string.
  const put = async (q: BunSqlTx, code: RoomCode, hid: string, from: DeviceId, data: object, now: number): Promise<void> => {
    await q`INSERT INTO sheets (room, hid, at, from_id, data) VALUES (${code}, ${hid}, ${now}, ${from}, ${data}::jsonb)
      ON CONFLICT (room, hid) DO UPDATE SET at = EXCLUDED.at, from_id = EXCLUDED.from_id, data = EXCLUDED.data`;
  };
  /**
   * `change` as one change of the room: its row is locked until the transaction ends, so a second one of the same room
   * waits and reads what the first wrote. `kicked` is the room's `_kicked` doc as the change finds it.
   */
  const inRoom = <T>(code: RoomCode, change: (tx: BunSqlTx, kicked: KickedDoc | null) => Promise<T>): Promise<T> => db.begin(async tx => {
    if (!(await tx`SELECT code FROM rooms WHERE code = ${code} FOR UPDATE`).length) throw new Error(`no room ${code}`);
    const [row] = await tx`SELECT data FROM sheets WHERE room = ${code} AND hid = '_kicked'`;
    return change(tx, row ? DOCS.kicked(row.data) : null);
  });
  const ownerIn = async (q: BunSqlTx, code: RoomCode, dev: DeviceId): Promise<Owner> =>
    ownerOf(parseTokenHash((await q`SELECT token_hash FROM sheet_owners WHERE room = ${code} AND device = ${dev}`)[0]?.token_hash));
  /** `dev`'s slot moved by `event` inside a change of the room (`inRoom`): `ownerStep` decides, the row follows. */
  const moveIn = async (tx: BunSqlTx, code: RoomCode, dev: DeviceId, event: OwnerEvent): Promise<Owner> => {
    const was = await ownerIn(tx, code, dev), after = ownerStep(was, event);
    if (after === was) return was;
    if (after.at === 'free') await tx`DELETE FROM sheet_owners WHERE room = ${code} AND device = ${dev}`;
    else await tx`INSERT INTO sheet_owners (room, device, token_hash) VALUES (${code}, ${dev}, ${after.hash}) ON CONFLICT (room, device) DO UPDATE SET token_hash = EXCLUDED.token_hash`;
    return after;
  };
  return {
    kind: 'postgres',
    async check() { await db`SELECT 1`; },
    async sweep(now) {
      const gone = (await db`DELETE FROM rooms WHERE touched < ${liveSince(now)} RETURNING code`).flatMap(r => { const c = parseRoomCode(r.code); return c ? [c] : []; });
      await db`DELETE FROM events WHERE NOT EXISTS (SELECT 1 FROM rooms WHERE rooms.code = events.room)`;
      await db`DELETE FROM sheets WHERE NOT EXISTS (SELECT 1 FROM rooms WHERE rooms.code = sheets.room)`;
      await db`DELETE FROM sheet_owners WHERE NOT EXISTS (SELECT 1 FROM rooms WHERE rooms.code = sheet_owners.room)`;
      await db`DELETE FROM seat_claims WHERE expires_at < ${now} OR NOT EXISTS (SELECT 1 FROM rooms WHERE rooms.code = seat_claims.room)`;
      await db`DELETE FROM room_backups WHERE NOT EXISTS (SELECT 1 FROM rooms WHERE rooms.code = room_backups.room)`;
      await db`DELETE FROM catalogs WHERE updated < ${catalogLiveSince(now)} AND NOT EXISTS (SELECT 1 FROM rooms WHERE rooms.catalog_id = catalogs.id AND rooms.touched >= ${liveSince(now)})`;
      book.drop(gone);
      return gone;
    },
    async create(code, keyHash, now) {
      const r = await db`INSERT INTO rooms (code, created, touched, gm_key_hash) VALUES (${code}, ${now}, ${now}, ${keyHash}) ON CONFLICT (code) DO NOTHING RETURNING code`;
      return r.length > 0;
    },
    async keyHash(code) { return text((await db`SELECT gm_key_hash FROM rooms WHERE code = ${code}`)[0]?.gm_key_hash); },
    async touch(code, now) { return (await db`UPDATE rooms SET touched = ${now} WHERE code = ${code} AND touched >= ${liveSince(now)} RETURNING code`).length > 0; },
    async exists(code, now) { return (await db`SELECT code FROM rooms WHERE code = ${code} AND touched >= ${liveSince(now)}`).length > 0; },
    async addEvent(code, from, event, now) {
      const { type, payload } = event;
      // the room's row is locked until the event is in: two writers take seqs one after the other, and an id sent twice
      // finds its first copy
      return db.begin(async (tx): Promise<number | 'idTaken'> => {
        const [r] = await tx`SELECT seq FROM rooms WHERE code = ${code} FOR UPDATE`;
        if (!r) throw new Error(`no room ${code}`);
        const [held] = await tx`SELECT seq, type, payload FROM events WHERE room = ${code} AND eid = ${payload.eid}`;
        if (held) { const was = parseEvent(held.type, held.payload); return was && sentAgain(was, event) ? Number(held.seq) : 'idTaken'; }
        const seq = Number(r.seq) + 1;
        await tx`UPDATE rooms SET seq = ${seq} WHERE code = ${code}`;
        await tx`INSERT INTO events (room, seq, at, from_id, type, payload, eid) VALUES (${code}, ${seq}, ${now}, ${from}, ${type}, ${payload}::jsonb, ${payload.eid})`;
        return seq;
      });
    },
    async events(code, after) {
      const rows = await db`SELECT seq, at, from_id, type, payload FROM events WHERE room = ${code} AND seq > ${after} ORDER BY seq LIMIT ${ROOM_PAGE}`;
      const events = rows.flatMap((r): StoredEvent[] => {
        const event = parseEvent(r.type, r.payload), from = parseDeviceId(r.from_id), seq = Number(r.seq);
        return event && from ? [{ ...event, seq, at: iso(Number(r.at)), from }] : unread('event', code, String(seq));
      });
      return { events, next: rows.length ? Number(rows[rows.length - 1]!.seq) : after, more: rows.length >= ROOM_PAGE };
    },
    async rev(code) {
      const [row] = await db`SELECT rev FROM rooms WHERE code = ${code}`;
      if (!row) throw new Error(`no room ${code}`);
      return Number(row.rev);
    },
    async board(code) {
      // Single query so `rev` and every sheet/doc row come from one consistent Postgres MVCC snapshot.
      const rows = await db`SELECT r.rev, s.hid, s.at, s.from_id, s.data FROM rooms r LEFT JOIN sheets s ON s.room = r.code WHERE r.code = ${code}`;
      if (!rows.length) throw new Error(`no room ${code}`);
      const board: Board = { rev: Number(rows[0]!.rev), sheets: {}, docs: {} };
      const readDoc = <K extends DocName>(name: K, at: string, from: DeviceId, data: unknown): boolean => {
        const doc = DOCS[name](data);
        if (doc) withDoc(board.docs, name, { at, from, data: doc });
        return !!doc;
      };
      for (const r of rows) {
        if (r.hid === null || r.hid === undefined) continue;
        const hid = String(r.hid), at = iso(Number(r.at)), from = parseDeviceId(r.from_id);
        const name = hid.startsWith('_') ? parseDocName(hid.slice(1)) : null, key = hid.startsWith('_') ? null : parseSheetKey(hid);
        const sheet = key && parseSheet(key, r.data);
        if (from && name && readDoc(name, at, from, r.data)) continue;
        if (from && key && sheet) { board.sheets[key] = { at, from, data: sheet }; continue; }
        unread('row', code, hid);
      }
      return board;
    },
    async pushSheet(code, key, from, sheet, now) {
      return inRoom(code, async (tx, kicked) => {
        // a doc's row is under '_' and its name; every other row of the room is a sheet
        const [n] = await tx`SELECT COUNT(*) AS sheets, COUNT(*) FILTER (WHERE hid = ${key}) AS held FROM sheets WHERE room = ${code} AND left(hid, 1) <> '_'`;
        const answer = pushed(kicked, key, Number(n?.held) > 0, Number(n?.sheets), now);
        if (answer === 'stored') {
          await put(tx, code, key, from, sheet, now);
          if ('deleted' in sheet) await tx`DELETE FROM seat_claims WHERE room = ${code} AND hid = ${key}`;
          await tx`UPDATE rooms SET rev = rev + 1 WHERE code = ${code}`;
        }
        return answer;
      });
    },
    async setRemoval(code, key, change, now) {
      return inRoom(code, async (tx, kicked) => {
        let name: string | null = null;
        if (change === 'remove') {
          const [row] = await tx`DELETE FROM sheets WHERE room = ${code} AND hid = ${key} RETURNING data`;
          await tx`DELETE FROM seat_claims WHERE room = ${code} AND hid = ${key}`;
          name = nameOn(row ? parseSheet(key, row.data) : null);
          const dev = deviceOf(key);
          const [n] = await tx`SELECT COUNT(*) AS kept FROM sheets WHERE room = ${code} AND left(hid, 1) <> '_' AND split_part(hid, ':', 1) = ${dev}`;
          await moveIn(tx, code, dev, { type: 'removed', left: Number(n?.kept) });
        }
        const doc = kickedAfter(kicked, key, name, now);
        await put(tx, code, '_kicked', SERVER_DEVICE, WIRES.kicked(doc), now);
        await tx`UPDATE rooms SET rev = rev + 1 WHERE code = ${code}`;
        return doc;
      });
    },
    async putDoc(code, name, from, doc, now) {
      await db.begin(async tx => {
        if (!(await tx`SELECT code FROM rooms WHERE code = ${code} FOR UPDATE`).length) throw new Error(`no room ${code}`);
        await put(tx, code, '_' + name, from, WIRES[name](doc), now);
        await tx`UPDATE rooms SET rev = rev + 1 WHERE code = ${code}`;
      });
    },
    async owner(code, dev) { return ownerIn(db, code, dev); },
    async moveOwner(code, dev, event) { return inRoom(code, tx => moveIn(tx, code, dev, event)); },
    async releaseWithClaim(code, key, codeHash, expiresAt) {
      return inRoom(code, async tx => {
        await moveIn(tx, code, deviceOf(key), { type: 'release' });
        const [row] = await tx`SELECT data FROM sheets WHERE room = ${code} AND hid = ${key}`;
        const sheet = row ? parseSheet(key, row.data) : null;
        if (!sheet || 'deleted' in sheet) {
          await tx`DELETE FROM seat_claims WHERE room = ${code} AND hid = ${key}`;
          return false;
        }
        await tx`INSERT INTO seat_claims (room, hid, code_hash, expires_at) VALUES (${code}, ${key}, ${codeHash}, ${expiresAt})
          ON CONFLICT (room, hid) DO UPDATE SET code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at`;
        return true;
      });
    },
    async redeemClaim(code, codeHash, tokenHash, now) {
      return inRoom(code, async (tx): Promise<ClaimRedeem> => {
        const rows = await tx`SELECT hid, code_hash, expires_at FROM seat_claims WHERE room = ${code}`;
        let matched: SheetKey | null = null;
        for (const row of rows) {
          const k = parseSheetKey(row.hid), h = parseTokenHash(row.code_hash), exp = Number(row.expires_at);
          if (!k || !h || !Number.isFinite(exp)) continue;
          if (sameHash(h, codeHash)) {
            if (claimLive(exp, now)) matched = k;
            else await tx`DELETE FROM seat_claims WHERE room = ${code} AND hid = ${k}`;
          }
        }
        if (!matched) return { ok: false, why: 'invalid' };
        await tx`DELETE FROM seat_claims WHERE room = ${code} AND hid = ${matched}`;
        const [row] = await tx`SELECT data FROM sheets WHERE room = ${code} AND hid = ${matched}`;
        const sheet = row ? parseSheet(matched, row.data) : null;
        if (!sheet || 'deleted' in sheet) return { ok: false, why: 'noSheet' };
        const dev = deviceOf(matched);
        await moveIn(tx, code, dev, { type: 'release' });
        await moveIn(tx, code, dev, { type: 'write', hash: tokenHash });
        await tx`UPDATE rooms SET rev = rev + 1 WHERE code = ${code}`;
        return { ok: true, key: matched, sheet };
      });
    },
    async putCatalog(id, keyHash, ifRev, data, now) {
      return db.begin(async (tx): Promise<CatalogPut> => {
        const [row] = await tx`SELECT key_hash, rev FROM catalogs WHERE id = ${id} FOR UPDATE`;
        if (!row) {
          if (ifRev !== 0) return { ok: false, why: 'conflict', rev: 0 };
          const inserted = await tx`INSERT INTO catalogs (id, key_hash, rev, updated, data) VALUES (${id}, ${keyHash}, 1, ${now}, ${data}::jsonb) ON CONFLICT (id) DO NOTHING RETURNING rev`;
          if (inserted.length) return { ok: true, rev: 1 };
          const [won] = await tx`SELECT key_hash, rev FROM catalogs WHERE id = ${id}`;
          if (!won) return { ok: false, why: 'conflict', rev: 0 };
          if (typeof won.key_hash !== 'string' || !sameHash(won.key_hash, keyHash)) return { ok: false, why: 'forbidden' };
          return { ok: false, why: 'conflict', rev: Number(won.rev) };
        }
        if (typeof row.key_hash !== 'string' || !sameHash(row.key_hash, keyHash)) return { ok: false, why: 'forbidden' };
        const rev = Number(row.rev);
        if (rev !== ifRev) return { ok: false, why: 'conflict', rev };
        const next = rev + 1;
        await tx`UPDATE catalogs SET rev = ${next}, updated = ${now}, data = ${data}::jsonb WHERE id = ${id}`;
        return { ok: true, rev: next };
      });
    },
    async getCatalog(id) {
      const [row] = await db`SELECT id, key_hash, rev, updated, data FROM catalogs WHERE id = ${id}`;
      if (!row) return null;
      const cid = parseCatalogId(row.id), keyHash = text(row.key_hash), rev = Number(row.rev), updated = Number(row.updated);
      const data = cid ? parseCatalogDoc(row.data, cid) : null;
      if (!cid || !keyHash || !Number.isInteger(rev) || rev < 1 || !Number.isFinite(updated) || !data) {
        console.warn(`[server] catalog ${id} is not one this build reads; left out`);
        return null;
      }
      return { id: cid, keyHash, rev, updated, data };
    },
    async linkCatalog(code, id, keyHash) {
      return db.begin(async (tx): Promise<CatalogLink> => {
        if (!(await tx`SELECT code FROM rooms WHERE code = ${code} FOR UPDATE`).length) throw new Error(`no room ${code}`);
        const [cat] = await tx`SELECT key_hash, rev FROM catalogs WHERE id = ${id}`;
        if (!cat) return { ok: false, why: 'missing' };
        if (typeof cat.key_hash !== 'string' || !sameHash(cat.key_hash, keyHash)) return { ok: false, why: 'forbidden' };
        await tx`UPDATE rooms SET catalog_id = ${id}, rev = rev + 1 WHERE code = ${code}`;
        return { ok: true, pointer: { id, rev: Number(cat.rev) } };
      });
    },
    async catalogPointer(code) {
      const [row] = await db`SELECT c.id, c.rev FROM rooms r JOIN catalogs c ON c.id = r.catalog_id WHERE r.code = ${code}`;
      const id = row ? parseCatalogId(row.id) : null, rev = row ? Number(row.rev) : 0;
      return id && Number.isInteger(rev) && rev >= 1 ? { id, rev } : null;
    },
    async roomCatalog(code) {
      const [row] = await db`SELECT c.id, c.rev, c.data FROM rooms r JOIN catalogs c ON c.id = r.catalog_id WHERE r.code = ${code}`;
      if (!row) return null;
      const id = parseCatalogId(row.id), rev = Number(row.rev), data = id ? parseCatalogDoc(row.data, id) : null;
      if (!id || !Number.isInteger(rev) || rev < 1 || !data) {
        console.warn(`[server] room ${code}: catalog ${String(row.id)} is not one this build reads; left out`);
        return null;
      }
      return { id, rev, data };
    },
    async putBackup(code, data, session, reason, bytes, now) {
      return inRoom(code, async tx => {
        await tx`INSERT INTO room_backups (room, at, session, reason, bytes, data) VALUES (${code}, ${now}, ${session}, ${reason}, ${bytes}, ${data}::jsonb)
          ON CONFLICT (room) DO UPDATE SET at = EXCLUDED.at, session = EXCLUDED.session, reason = EXCLUDED.reason, bytes = EXCLUDED.bytes, data = EXCLUDED.data`;
        return { at: iso(now), session, reason, bytes };
      });
    },
    async backupMeta(code) {
      const [row] = await db`SELECT at, session, reason, bytes FROM room_backups WHERE room = ${code}`;
      if (!row) return null;
      const atMs = Number(row.at);
      const meta = Number.isFinite(atMs) ? parseBackupMeta({ at: iso(atMs), session: Number(row.session), reason: row.reason, bytes: Number(row.bytes) }) : null;
      if (!meta) { unread('backup', code, 'meta'); return null; }
      return meta;
    },
    async getBackup(code) {
      const [row] = await db`SELECT at, session, reason, bytes, data FROM room_backups WHERE room = ${code}`;
      if (!row) return null;
      const atMs = Number(row.at);
      const meta = Number.isFinite(atMs) ? parseBackupMeta({ at: iso(atMs), session: Number(row.session), reason: row.reason, bytes: Number(row.bytes) }) : null;
      const parsed = meta ? parseBackupData(row.data) : null;
      if (!meta || !parsed) { unread('backup', code, 'data'); return null; }
      return { ...meta, bytes: parsed.bytes, data: parsed.data };
    },
    see: book.see,
    presence: book.of,
    async close() { await db.close(); },
  };
}

// ── the database's life (src/core/room-server.ts) ──
export type Database = { readonly kind: Store['kind']; now(): Promise<Db<Store>>; close(): Promise<void> };
/**
 * A database whose one state is `db`, moved only by `dbStep`. A store the step does not take (a try that answers after
 * the close) is closed at once, and so is a ready one's at the close: the state then holds no store.
 */
function lifeOf(start: Db<Store>) {
  let db = start;
  return {
    now: (): Db<Store> => db,
    async event(e: DbEvent<Store>): Promise<void> {
      const was = db;
      db = dbStep(db, e);
      if (e.type === 'opened' && db.at !== 'ready') await e.store.close();
      if (was.at === 'ready' && db.at === 'closed') await was.store.close();
    },
  };
}
/** A database over a store already open: a test's, or the memory store. */
export const openDatabase = (store: Store): Database => {
  const life = lifeOf({ at: 'ready', store });
  return { kind: store.kind, now: async () => life.now(), close: () => life.event({ type: 'close' }) };
};
/**
 * The rooms' database: the memory store when `url` is not set, else Postgres and only Postgres. A Postgres that does
 * not answer leaves the database down: no room route answers (503), /api/health says since when and why, the log says
 * it loudly, and it is opened again every `retryMs` until it answers or the database is closed. `now()` waits for the
 * first attempt.
 */
export function database(url: string | undefined, open: (url: string) => Promise<Store> = postgresStore, retryMs = DB_RETRY_MS): Database {
  if (!url) return openDatabase(memoryStore());
  const at = url, life = lifeOf({ at: 'opening' });
  async function attempt(): Promise<void> {
    if (life.now().at === 'closed') return; // a try set before the close
    let store: Store;
    try {
      store = await open(at);
    } catch (e) {
      await life.event({ type: 'failed', at: Date.now(), error: codeOf(e) });
      const down = life.now().at === 'down';
      console.error(`[server] DATABASE_URL is set and Postgres does not answer (${messageOf(e)}). ${down ? `No room is served and /api/health answers 503 until it does. Trying again in ${retryMs / 1000} s.` : 'The database is closed: no more tries.'}`);
      if (down) setTimeout(() => { void attempt(); }, retryMs);
      return;
    }
    await life.event({ type: 'opened', store });
    if (life.now().at === 'ready') console.log('[server] Postgres answers: rooms are served');
  }
  const first = attempt();
  return {
    kind: 'postgres',
    now: async () => { await first; return life.now(); },
    close: () => life.event({ type: 'close' }),
  };
}

// ── API ──
const JSON_ENC = new TextEncoder();
/** JSON API reply; gzips bodies over 1 KB when the request accepts gzip, never touching `/stream`. */
function jsonReply(body: unknown, status = 200, req?: Request): Response {
  const json = JSON.stringify(body);
  const headers: Record<string, string> = {
    ...BASE_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    Vary: 'Accept-Encoding',
  };
  if (req && pickEncoding(req.headers.get('accept-encoding'), false, true) === 'gzip') {
    const raw = JSON_ENC.encode(json);
    if (raw.byteLength > JSON_GZIP_MIN) {
      const gz = Bun.gzipSync(raw, { level: JSON_GZIP_LEVEL });
      if (gz.byteLength < raw.byteLength) {
        headers['Content-Encoding'] = 'gzip';
        return new Response(gz, { status, headers });
      }
    }
  }
  return new Response(json, { status, headers });
}
const J = (body: unknown, status = 200): Response => jsonReply(body, status);
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), b => CODE_CHARS[b % CODE_CHARS.length]).join('');
const sha = async (t: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))), b => b.toString(16).padStart(2, '0')).join('');
/** Every code has a digit, so a code in a message never reads like a word ("thanks"): src/core/sync/invite.ts relies on it. */
function newCode(): RoomCode {
  for (;;) {
    const code = parseRoomCode(Array.from(crypto.getRandomValues(new Uint8Array(CODE_LEN)), b => CODE_CHARS[b % CODE_CHARS.length]).join(''));
    if (code && /\d/.test(code)) return code;
  }
}
/** A one-time 8-character claim code for a released seat, using `CODE_CHARS` (40 bits of entropy). */
function newClaimCode(): ClaimCode {
  return parseClaimCode(Array.from(crypto.getRandomValues(new Uint8Array(CLAIM_CODE_LEN)), b => CODE_CHARS[b % CODE_CHARS.length]).join(''))!;
}

/** True when the request carries the room's GM key (a constant-time compare of hashes). */
async function gmOk(req: Request, st: Store, code: RoomCode): Promise<boolean> {
  const want = await st.keyHash(code); if (!want) return false;
  return sameHash(await sha(req.headers.get('x-gm-key') || ''), want);
}
/** The hash of the request's device token, or null when it carries none of the app's form: such a request proves nothing. */
async function tokenOf(req: Request): Promise<TokenHash | null> {
  const tok = req.headers.get('x-device-token') || '';
  return tok.length < 16 || tok.length > 128 ? null : parseTokenHash(await sha(tok));
}
/**
 * S07: whether this poll comes from the phone `dev`: its token is the one `dev`'s slot is bound to. A read moves no
 * slot (src/core/sync/owner.ts), so a phone that polls with another's device id never takes it; a phone is bound by
 * its first write, the sheet push that follows its join.
 */
async function proven(req: Request, st: Store, code: RoomCode, dev: DeviceId): Promise<boolean> {
  const hash = await tokenOf(req);
  return hash !== null && ownedBy(await st.owner(code, dev), hash);
}
/** Whether this request may write for the phone `dev`: the GM's key, or `dev`'s token, whose write binds a free slot. */
async function mayWriteFor(req: Request, st: Store, code: RoomCode, dev: DeviceId, gm: boolean): Promise<boolean> {
  if (gm) return true;
  const hash = await tokenOf(req);
  return hash !== null && ownedBy(await st.moveOwner(code, dev, { type: 'write', hash }), hash);
}
/**
 * Whether the faces of a poll carry their bag lines: while the GM's trading switch in the room's rules doc is on, and in a
 * room with no rules doc yet (shipped default is on). Ruling 4 of notes-5-trade.md 10: a table with trading off sends
 * faces without bag lines.
 */
const faceBags = (docs: RoomDocs): { readonly bags: boolean } => ({
  bags: (docs.rules ? rulesOf(docs.rules.data.ov).trade.on : RULES.trade.on) !== false,
});

async function readJson(req: Request, max = MAX_BODY): Promise<Record<string, unknown> | Response> {
  const len = Number(req.headers.get('content-length') || 0);
  if (len > max) return J(apiError('tooLarge'), 413);
  const text = await req.text();
  if (utf8Bytes(text) > max) return J(apiError('tooLarge'), 413);
  try { const v = JSON.parse(text); return isObj(v) ? v : J(apiError('badJson'), 400); } catch { return J(apiError('badJson'), 400); } // the client sent a body that is not JSON
}

/** Optional tuning for the stateless SSE wake stream (`serverOf`), used by tests for fast heartbeats and max-age rollovers. */
export type StreamOptions = { readonly heartbeatMs?: number; readonly maxAgeMs?: number; readonly maxListeners?: number };
type ResolvedStreamOptions = { readonly heartbeatMs: number; readonly maxAgeMs: number; readonly maxListeners: number };
type WakeListener = { readonly dev: DeviceId | null; readonly fire: () => void; readonly close: () => void };
type WakeHub = { add(code: RoomCode, l: WakeListener): boolean; remove(code: RoomCode, l: WakeListener): void; wake(code: RoomCode, skipDev?: DeviceId | null): void; closeAll(): void };

const SSE_ENC = new TextEncoder();
const SSE_FIRST = SSE_ENC.encode(`retry: ${STREAM_RETRY_MS}\n: ok\n\n`);
const SSE_PING = SSE_ENC.encode(': ping\n\n');
const SSE_WAKE = SSE_ENC.encode('event: wake\ndata: \n\n');

/**
 * In-process SSE wake hub created per `serverOf` instance. Holds zero room data: only active response callbacks keyed
 * by room code, deleted as soon as the last listener closes. If a restart or another replica misses a wake, HTTP
 * polling stays authoritative at its normal pace.
 */
function wakeHub(maxListeners: number): WakeHub {
  const rooms = new Map<RoomCode, Set<WakeListener>>();
  return {
    add(code, l) {
      let set = rooms.get(code);
      if (set && set.size >= maxListeners) return false;
      if (!set) rooms.set(code, set = new Set());
      set.add(l);
      return true;
    },
    remove(code, l) {
      const set = rooms.get(code);
      if (!set) return;
      set.delete(l);
      if (!set.size) rooms.delete(code);
    },
    wake(code, skipDev = null) {
      const set = rooms.get(code);
      if (!set) return;
      for (const l of [...set]) {
        if (skipDev && l.dev === skipDev) continue;
        l.fire();
      }
    },
    closeAll() {
      for (const set of [...rooms.values()]) for (const l of [...set]) l.close();
      rooms.clear();
    },
  };
}

/**
 * Stateless SSE wake response (`GET /api/rooms/:code/stream`): sends `retry:` + an initial comment immediately so proxies
 * flush headers, disables Bun's 10 s idle timeout, sends `: ping` heartbeats inside proxy idle windows, and closes
 * cleanly before Railway's 15 min request cap. Carries zero room payload.
 */
function openStream(req: Request, code: RoomCode, dev: DeviceId | null, wakes: WakeHub, opts: ResolvedStreamOptions, server?: BunServer): Response {
  server?.timeout(req, 0);
  let closed = false;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let maxAge: ReturnType<typeof setTimeout> | null = null;
  let ctrl: ReadableStreamDefaultController<Uint8Array> | null = null;
  const close = (): void => {
    if (closed) return;
    closed = true;
    wakes.remove(code, listener);
    if (heartbeat !== null) { clearInterval(heartbeat); heartbeat = null; }
    if (maxAge !== null) { clearTimeout(maxAge); maxAge = null; }
    req.signal.removeEventListener('abort', close);
    if (ctrl) {
      const c = ctrl;
      ctrl = null;
      try { c.close(); } catch { /* streamClosed: client disconnected before stream closed */ }
    }
  };
  const send = (chunk: Uint8Array): void => {
    if (closed || !ctrl) return;
    try { ctrl.enqueue(chunk); } catch { /* streamClosed: client disconnected before chunk landed */ close(); }
  };
  const listener: WakeListener = { dev, fire: () => send(SSE_WAKE), close };
  if (!wakes.add(code, listener)) return J(apiError('busy'), 503);
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      ctrl = controller;
      if (req.signal.aborted) { close(); return; }
      req.signal.addEventListener('abort', close);
      send(SSE_FIRST);
      heartbeat = setInterval(() => send(SSE_PING), opts.heartbeatMs);
      maxAge = setTimeout(close, opts.maxAgeMs);
    },
    cancel() { close(); },
  });
  return new Response(body, {
    status: 200,
    headers: {
      ...BASE_HEADERS,
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
      'Connection': 'keep-alive',
    },
  });
}

async function api(req: Request, parts: string[], database: Database, wakes: WakeHub, streamOpts: ResolvedStreamOptions, server?: BunServer): Promise<Response> {
  // Shadows module-level J so replies inside api() carry req and can be gzipped.
  const J = (body: unknown, status = 200): Response => jsonReply(body, status, req);
  const m = req.method, now = Date.now(), db = await database.now();
  if (parts[0] === 'health' && parts.length === 1) {
    if (db.at === 'ready') {
      try { await db.store.check(); } catch (e) {
        console.error(`[server] Postgres stopped answering (${messageOf(e)})`);
        return J({ ok: false, db: database.kind, error: codeOf(e) }, 503);
      }
    }
    const health = dbHealth(db, database.kind);
    return J(health.body, health.status);
  }
  if (parts[0] !== 'rooms' && parts[0] !== 'catalogs') return J(apiError('notFound'), 404);
  // Build handshake: an app from another build may speak another wire format, so no room or catalog route answers it.
  // Nothing is touched or written. The client updates itself and reloads (src/edge/upgrade.ts). EventSource cannot send
  // custom headers, so the stateless wake stream also reads the build id from `?b=`.
  const { build } = await built();
  const streamRoute = parts[0] === 'rooms' && parts.length === 3 && parts[2] === 'stream';
  const gotBuild = req.headers.get('X-Hunter-Build') ?? (streamRoute ? new URL(req.url).searchParams.get('b') : null);
  if (gotBuild !== build) return J(apiError('upgrade', { build }), 426);
  // A database that does not answer serves no room or catalog. Never 404: a phone would take its room for gone.
  if (db.at !== 'ready') return J(apiError('noDatabase'), 503);
  const st = db.store;
  if (parts[0] === 'catalogs') {
    if (parts.length !== 2) return J(apiError('notFound'), 404);
    if (m !== 'PUT' && m !== 'GET') return J(apiError('method'), 405);
    const id = parseCatalogId(parts[1]);
    if (!id) return J(apiError('badCatalog'), 400);
    const key = parseCatalogKey(req.headers.get('x-catalog-key'));
    if (!key || catalogIdOf(key) !== id) return J(apiError('badCatalogKey'), 403);
    const keyHash = sha256Hex(key);
    if (m === 'GET') {
      const cat = await st.getCatalog(id);
      if (!cat) return J(apiError('noSuchCatalog'), 404);
      if (!sameHash(cat.keyHash, keyHash)) return J(apiError('badCatalogKey'), 403);
      return J({ id: cat.id, rev: cat.rev, data: cat.data });
    }
    const b = await readJson(req, CATALOG_BODY_MAX); if (b instanceof Response) return b;
    const ifRev = b.ifRev;
    if (typeof ifRev !== 'number' || !Number.isInteger(ifRev) || ifRev < 0 || ifRev > Number.MAX_SAFE_INTEGER) return J(apiError('badCatalog'), 400);
    if (utf8Bytes(JSON.stringify(b.data ?? null)) > CATALOG_MAX) return J(apiError('tooLarge'), 413);
    const doc = parseCatalogDoc(b.data, id);
    if (!doc) return J(apiError('badCatalog'), 400);
    if (ifRev === 0) await st.sweep(now);
    const put = await st.putCatalog(id, keyHash, ifRev, doc, now);
    if (put.ok) return J({ id, rev: put.rev });
    if (put.why === 'conflict') return J(apiError('revConflict', { rev: put.rev }), 409);
    return put.why === 'forbidden' ? J(apiError('badCatalogKey'), 403) : J(apiError('busy'), 503);
  }
  if (parts.length === 1) {
    if (m !== 'POST') return J(apiError('method'), 405);
    await st.sweep(now);
    for (let i = 0; i < 8; i++) {
      const code = newCode(), gmKey = newKey();
      if (await st.create(code, await sha(gmKey), now)) return J({ code, gmKey });
    }
    return J(apiError('busy'), 503);
  }
  const code = parseRoomCode((parts[1] ?? '').toUpperCase()), query = new URL(req.url).searchParams;
  // a typed code is checked before joining: always 200, so a wrong code prints no console error and downloads nothing
  if (parts.length === 2 && m === 'GET' && query.get('peek') === '1') return J({ exists: !!code && (await st.exists(code, now)) }); // a peek is not a use: it never keeps a dead room alive
  if (!code || !(await st.touch(code, now))) return J(apiError('noSuchRoom'), 404);
  if (parts[2] === 'stream' && parts.length === 3) {
    if (m !== 'GET') return J(apiError('method'), 405);
    return openStream(req, code, parseDeviceId(query.get('d')), wakes, streamOpts, server);
  }
  const gm = await gmOk(req, st, code);
  if (parts.length === 2) {
    if (m !== 'GET') return J(apiError('method'), 405);
    const after = Math.max(0, Math.floor(Number(query.get('after'))) || 0);
    const dev = parseDeviceId(query.get('d'));
    if (dev) st.see(code, dev, now);
    // each phone gets what is for it (src/core/protocol.ts `servedPage`, `sheetFor`); the cursor passes what it did not get,
    // but never a sealed message for the device the poll names while it is not proven
    const viewer: RoomViewer = gm ? { kind: 'gm' } : dev && (await proven(req, st, code, dev)) ? { kind: 'phone', device: dev } : { kind: 'anyone' };
    const have = query.get('have');
    const viewerPrefix = viewer.kind === 'phone' ? `phone:${viewer.device}:` : `${viewer.kind}:`;
    const baseOf = (page: Page, catalog: CatalogPointer | null, backup: BackupMeta | null) => ({
      gm,
      now: iso(now), // S11: server clock for everyone (joinedAt / kick stamps); presence stays GM-only
      ...(gm ? { presence: Object.fromEntries([...st.presence(code)].map(([d, t]) => [d, iso(t)])) } : {}),
      ...servedPage(page, viewer, dev),
      ...(catalog ? { catalog } : {}),
      ...(gm && backup ? { backup } : {}),
    });
    let page: Page, board: Board, catalog: CatalogPointer | null, backup: BackupMeta | null;
    if (have !== null && have.startsWith(viewerPrefix)) {
      let rev: number;
      [page, rev, catalog, backup] = await Promise.all([st.events(code, after), st.rev(code), st.catalogPointer(code), gm ? st.backupMeta(code) : Promise.resolve(null)]);
      const tag = boardTag(viewer, rev);
      if (have === tag) {
        const sameAnswer: RoomState = { ...baseOf(page, catalog, backup), tag, same: true };
        return J(sameAnswer);
      }
      board = await st.board(code);
    } else {
      [page, board, catalog, backup] = await Promise.all([st.events(code, after), st.board(code), st.catalogPointer(code), gm ? st.backupMeta(code) : Promise.resolve(null)]);
    }
    const sheets: Record<SheetKey, Stored<ServedSheet>> = {}, bags = faceBags(board.docs);
    for (const [key, s] of Object.entries(board.sheets) as [SheetKey, Stored<RoomSheet>][]) sheets[key] = { ...s, data: sheetFor(key, s.data, viewer, bags) };
    const answer: RoomState = { ...baseOf(page, catalog, backup), sheets, docs: board.docs, tag: boardTag(viewer, board.rev) };
    // the docs go out in the shape `DOCS` reads (`WIRES`), filtered for `viewer`; the store keeps them as read
    return J({ ...answer, docs: wireDocs(board.docs, viewer) });
  }
  if (parts[2] === 'backup' && parts.length === 3) { // F28: GM-only campaign backup and restore in the room store
    if (m !== 'PUT' && m !== 'GET') return J(apiError('method'), 405);
    if (!gm) return J(apiError('gmOnly'), 403);
    if (m === 'GET') {
      const bk = await st.getBackup(code);
      if (!bk) return J(apiError('noSuchBackup'), 404);
      return J(bk);
    }
    const b = await readJson(req, BACKUP_BODY_MAX); if (b instanceof Response) return b;
    const reason = parseBackupReason(b.reason);
    const session = b.session;
    if (!reason || typeof session !== 'number' || !Number.isInteger(session) || session < 0 || session > 999999) return J(apiError('badBackup'), 400);
    if (utf8Bytes(JSON.stringify(b.data ?? null)) > BACKUP_MAX) return J(apiError('tooLarge'), 413);
    const parsed = parseBackupData(b.data);
    if (!parsed) return J(apiError('badBackup'), 400);
    const meta = await st.putBackup(code, parsed.data, session, reason, parsed.bytes, now);
    return J({ ok: true, backup: meta });
  }
  if (parts[2] === 'catalog' && parts.length === 3) {
    if (m !== 'PUT') return J(apiError('method'), 405);
    if (!gm) return J(apiError('gmOnly'), 403);
    const b = await readJson(req); if (b instanceof Response) return b;
    const catId = parseCatalogId(b.id);
    if (!catId) return J(apiError('badCatalog'), 400);
    const key = parseCatalogKey(req.headers.get('x-catalog-key'));
    if (!key || catalogIdOf(key) !== catId) return J(apiError('badCatalogKey'), 403);
    const linked = await st.linkCatalog(code, catId, sha256Hex(key), now);
    if (linked.ok) { wakes.wake(code); return J(linked.pointer); }
    return linked.why === 'missing' ? J(apiError('noSuchCatalog'), 404) : J(apiError('badCatalogKey'), 403);
  }
  if (parts[2] === 'catalog' && parts[3] === 'read' && parts.length === 4) {
    if (m !== 'POST') return J(apiError('method'), 405);
    const b = await readJson(req); if (b instanceof Response) return b;
    const ids = parseCatalogReadIds(b.ids);
    if (!ids) return J(apiError('badCatalog'), 400);
    const cat = await st.roomCatalog(code);
    if (!cat) return J(apiError('noSuchCatalog'), 404);
    return J(catalogReadOf(cat.id, cat.rev, cat.data, ids));
  }
  if (parts[2] === 'events' && parts.length === 3) {
    if (m !== 'POST') return J(apiError('method'), 405);
    const b = await readJson(req); if (b instanceof Response) return b;
    const from = parseDeviceId(b.from);
    if (!from) return J(apiError('badEvent', { reason: 'sender' }), 400);
    if (!isEventType(b.type)) return J(apiError('badEvent', { reason: 'type' }), 400);
    if (EVENTS[b.type].gmOnly && !gm) return J(apiError('gmOnly'), 403);
    if (!(await mayWriteFor(req, st, code, from, gm))) return J(apiError('notYourSheet'), 403);
    const event = parseEvent(b.type, b.payload); // only a parsed event is stored
    if (!event) return J(apiError('badEvent', { reason: 'payload' }), 400);
    // an event that speaks for one hunter (`ownSheet` in DEFS, src/core/protocol.ts): only that hunter's phone may post it
    const by = speaksFor(event);
    if (by && deviceOf(by) !== from) return J(apiError('notYourSheet'), 403);
    const seq = await st.addEvent(code, from, event, now);
    // a different message under an id the room holds is refused, never answered as taken: its sender made the id twice
    if (seq === null) return J(apiError('roomFull'), 413);
    if (seq === 'idTaken') return J(apiError('idTaken'), 409);
    wakes.wake(code, from);
    return J({ seq });
  }
  if (parts[2] === 'kicks' && parts.length === 4) { // S11: the GM lifts a removal so the player can rejoin at once
    if (m !== 'DELETE') return J(apiError('method'), 405);
    if (!gm) return J(apiError('gmOnly'), 403);
    const key = parseSheetKey(parts[3]);
    if (!key) return J(apiError('badHunterId'), 400);
    const kicked = await st.setRemoval(code, key, 'allow', now);
    wakes.wake(code);
    return J({ ok: true, kicked });
  }
  if (parts[2] === 'release' && parts.length === 3) { // S07 + F29: the GM frees a device's slot, and for a sheet key mints a one-time claim code
    if (m !== 'POST') return J(apiError('method'), 405);
    if (!gm) return J(apiError('gmOnly'), 403);
    const b = await readJson(req); if (b instanceof Response) return b;
    const dev = parseDeviceId(b.device);
    if (!dev) return J(apiError('badDevice'), 400);
    if (b.key === undefined) {
      await st.moveOwner(code, dev, { type: 'release' });
      return J({ ok: true });
    }
    const key = parseSheetKey(b.key);
    if (!key || deviceOf(key) !== dev) return J(apiError('badHunterId'), 400);
    const claimCode = newClaimCode();
    const codeHash = parseTokenHash(await sha(claimCode))!;
    const expiresAt = now + CLAIM_TTL_MS;
    const claimed = await st.releaseWithClaim(code, key, codeHash, expiresAt);
    return J(claimed ? { ok: true, claimCode, expiresAt: iso(expiresAt) } : { ok: true });
  }
  if (parts[2] === 'claim' && parts.length === 3) { // F29: a new phone redeems a one-time claim code for a released seat's stored sheet
    if (m !== 'POST') return J(apiError('method'), 405);
    const b = await readJson(req); if (b instanceof Response) return b;
    const claimCode = parseClaimCode(b.code);
    if (!claimCode) return J(apiError('badClaim'), 400);
    const hash = await tokenOf(req);
    if (!hash) return J(apiError('badDevice'), 400);
    const codeHash = parseTokenHash(await sha(claimCode))!;
    const ans = await st.redeemClaim(code, codeHash, hash, now);
    if (!ans.ok) return J(apiError('invalidClaim'), 404);
    return J({ ok: true, key: ans.key, sheet: ans.sheet });
  }
  if (parts[2] === 'sheets' && parts.length === 4) {
    if (m !== 'PUT' && m !== 'DELETE') return J(apiError('method'), 405);
    // a row is a hunter sheet under its sheet key, or a room doc under '_' and the doc's name
    const hid = parts[3] ?? '', isDoc = hid.startsWith('_'), key = isDoc ? null : parseSheetKey(hid), docName = isDoc ? parseDocName(hid.slice(1)) : null;
    if (!isDoc && !key) return J(apiError('badHunterId'), 400);
    if (m === 'DELETE') { // R01: the GM removes a player's hunter from the room (their device keeps its own copy)
      if (!key || !gm) return J(apiError('gmOnly'), 403);
      const kicked = await st.setRemoval(code, key, 'remove', now); // S07: the removal of a phone's last sheet frees its slot too
      wakes.wake(code);
      return J({ ok: true, kicked });
    }
    if (docName === 'kicked') return J(apiError('serverDoc'), 403); // only the removal routes write it (`setRemoval`)
    if (isDoc && !gm) return J(apiError('gmOnly'), 403);
    const b = await readJson(req); if (b instanceof Response) return b;
    const bad = J(apiError(isDoc ? 'badDoc' : 'badSheet'), 400), from = parseDeviceId(b.from);
    if (!from) return bad;
    if (JSON.stringify(b.data ?? null).length > (isDoc ? DOC_MAX : SHEET_MAX)) return J(apiError('tooLarge'), 413);
    if (key) { // only a parsed sheet is stored
      const sheet = parseSheet(key, b.data);
      if (!sheet) return bad;
      if (!(await mayWriteFor(req, st, code, deviceOf(key), gm))) return J(apiError('notYourSheet'), 403);
      switch (await st.pushSheet(code, key, from, sheet, now)) {
        case 'stored': wakes.wake(code, from); return J({ ok: true });
        case 'removed': return J(apiError('removed'), 403); // so the player's phone reads the removal and stops
        case 'full': return J(apiError('roomFull'), 413);
      }
    }
    return docName ? putDoc(st, code, docName, from, b.data, now, wakes) : bad;
  }
  return J(apiError('notFound'), 404);
}
/** Only a parsed doc is stored. One generic step, so the parser and the store agree on the doc's type. */
async function putDoc<K extends Exclude<DocName, 'kicked'>>(st: Store, code: RoomCode, name: K, from: DeviceId, data: unknown, now: number, wakes: WakeHub): Promise<Response> {
  const doc = DOCS[name](data);
  if (!doc) return J(apiError('badDoc'), 400);
  await st.putDoc(code, name, from, doc, now);
  wakes.wake(code, from);
  return J({ ok: true });
}

/** Request handler returned by `serverOf`, with `closeStreams()` for clean SSE shutdown on deploy/SIGTERM. */
export type ServerHandler = ((req: Request, server?: BunServer) => Promise<Response>) & { closeStreams(): void };

/** The server over `database`: the room API and the built files. */
export function serverOf(database: Database, stream?: StreamOptions): ServerHandler {
  const streamOpts: ResolvedStreamOptions = {
    heartbeatMs: stream?.heartbeatMs ?? STREAM_HEARTBEAT_MS,
    maxAgeMs: stream?.maxAgeMs ?? STREAM_MAX_AGE_MS,
    maxListeners: stream?.maxListeners ?? STREAM_MAX_LISTENERS,
  };
  const wakes = wakeHub(streamOpts.maxListeners);
  const handle = async (req: Request, server?: BunServer): Promise<Response> => {
    try {
      const url = new URL(req.url);
      let path: string;
      try { path = decodeURIComponent(url.pathname); } catch { return J(apiError('badPath'), 400); } // a path with a broken escape names no file
      if (path === '/healthz') return J({ ok: true });
      if (path.includes('..') || path.includes('\0') || path.includes('\\')) return J(apiError('badPath'), 400);
      if (path.startsWith('/api/')) return await api(req, path.slice(5).split('/').filter(Boolean), database, wakes, streamOpts, server);
      if (req.method !== 'GET' && req.method !== 'HEAD') return J(apiError('method'), 405);
      if (path === '/') path = '/index.html';
      if (path.split('/').some(s => s.startsWith('.'))) return new Response('Not found', { status: 404, headers: BASE_HEADERS });
      return (await staticFile(req, path)) ?? new Response('Not found', { status: 404, headers: BASE_HEADERS });
    } catch (e) {
      console.error('[server]', messageOf(e));
      return J(apiError('serverError'), 500);
    }
  };
  return Object.assign(handle, { closeStreams: () => wakes.closeAll() });
}

/** This process's database, from DATABASE_URL: opened at the server's start, or at a test's first request. */
const processDatabase = once(() => database(Bun.env.DATABASE_URL));
/** The server of this process. Tests that import it get the store DATABASE_URL names, as the deploy does. */
export const handler = serverOf({ kind: Bun.env.DATABASE_URL ? 'postgres' : 'memory', now: () => processDatabase().now(), close: () => processDatabase().close() });

if (import.meta.main) {
  const port = Bun.env.PORT ? Number(Bun.env.PORT) : 3000;
  const { build } = await built();
  await staticAssets();
  const db = await processDatabase().now();
  const server = Bun.serve({ port, fetch: handler });
  let stopping = false;
  const shutdown = (): void => {
    if (stopping) return;
    stopping = true;
    handler.closeStreams();
    setTimeout(() => process.exit(0), 2000);
    void server.stop().then(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  console.log(`The Hunter System (build ${build}) listening on :${server.port};${db.at === 'ready' ? `rooms in ${db.store.kind}` : 'NO ROOMS: Postgres does not answer, see above'}`);
}
