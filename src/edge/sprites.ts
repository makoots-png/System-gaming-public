// sprites.ts: browser loader, pure PNG decoder wrapper, team-color recolorer, strip baker, and LRU cache for PNG map
// figures (Fable proposal section 1, L9). Fetches all six sprite notice files before the first PNG so an offline cache
// never holds a figure without its credits. Fetches only the documents asked for. A failed load reports once via
// report.ts and resolves to null so the caller keeps the disc.
//
// Module-level state (named in tests/lint.test.ts):
//   strips: LRU Map of baked strip blob URLs keyed by `docId|color` (revokes evicted blob URLs)
//   inflight: Map of in-flight strip bake promises keyed by `docId|color`
//   failed: Map of failed `docId|color` (and notices) keys to `{ at, wait }` retry backoff, cleared on `online` or cache clear
//   reportedKeys: Set of keys already reported in this session so each key logs once via `report.ts`
//   noticesDone: shared promise fetching the six sprite notice files before any PNG (reset on failure)

import {
  FIGURE_SHEETS,
  isSpritePngId,
  type FigureSheet,
  type SpritePngId,
} from '../core/registry/sprites/figure-sheet.ts';
import { DEFAULT_SPRITE_LOOK, recolorPngRgba } from '../core/registry/sprites/palettes.ts';
import { decodePngRgba, type DecodedPng, type PngInflate } from '../core/registry/sprites/png-decode.ts';
import { PNG_SPRITE_BY_ID } from '../core/registry/sprites/png-manifest.ts';
import { reported } from './report.ts';

/** The six served notice and license files fetched before the first sprite PNG (Fable r29). */
export const SPRITE_NOTICE_PATHS = [
  'sprites/CREDITS.txt',
  'sprites/crawl-tiles-a6ea1655/ARTISTS.md',
  'sprites/dcss-6c740408/LICENSE',
  'sprites/licenses/CC-BY-SA-4.0.txt',
  'sprites/licenses/GPL-2.0.txt',
  'sprites/wesnoth-7284df50/copyright',
] as const;

/** Default LRU capacity of baked figure strips in memory (covers a full fight plus all picker swatches without evicting active map strips). */
export const STRIP_CACHE_MAX = 128;

/** Initial retry wait after a sprite or notices fetch fails while online (30 seconds). */
export const SPRITE_RETRY_BASE_MS = 30_000;
/** Maximum retry wait after repeated failures (5 minutes). */
export const SPRITE_RETRY_MAX_MS = 300_000;

const NOTICES_KEY = '__notices__';

/** Baked strip sheet ready to paint as one CSS background image and step via `motion.frames`. */
export type BakedStrip = {
  readonly id: SpritePngId;
  readonly color: string;
  readonly url: string;
  readonly sheet: FigureSheet;
  readonly cellW: number;
  readonly cellH: number;
  readonly stripW: number;
  readonly stripH: number;
};

/** Optional runtime hooks for unit tests (defaults use browser `fetch`, `DecompressionStream`, canvas, blob URLs, and `Date.now`). */
export type SpriteEnv = {
  readonly fetch?: (input: string) => Promise<Response>;
  readonly inflate?: PngInflate;
  readonly bake?: (sheet: FigureSheet, frames: readonly Uint8Array[]) => Promise<string>;
  readonly revoke?: (url: string) => void;
  readonly maxCache?: number;
  readonly now?: () => number;
};

type StripEntry = {
  readonly strip: BakedStrip;
  readonly revoke: (url: string) => void;
};

type FailEntry = {
  readonly at: number;
  readonly wait: number;
};

const strips = new Map<string, StripEntry>();
const inflight = new Map<string, Promise<BakedStrip | null>>();
const failed = new Map<string, FailEntry>();
const reportedKeys = new Set<string>();
let noticesDone: Promise<boolean> | null = null;

if (typeof globalThis.addEventListener === 'function') {
  globalThis.addEventListener('online', () => {
    failed.clear();
  });
}

const defaultFetch = (input: string): Promise<Response> => fetch(input);
const defaultNow = (): number => Date.now();
const defaultRevoke = (url: string): void => {
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
};

function isWaiting(key: string, now: number): boolean {
  const entry = failed.get(key);
  return entry !== undefined && now - entry.at < entry.wait;
}

function recordFailure(key: string, now: number): void {
  const prev = failed.get(key);
  const wait = prev ? Math.min(SPRITE_RETRY_MAX_MS, prev.wait * 2) : SPRITE_RETRY_BASE_MS;
  failed.set(key, { at: now, wait });
}

function reportOnce(key: string, where: string, err: unknown): void {
  if (reportedKeys.has(key)) return;
  reportedKeys.add(key);
  reported(where, err);
}

/** Inflates a zlib stream using the browser `DecompressionStream('deflate')` API. */
export async function inflateZlib(input: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate');
  const out = new Response(ds.readable).arrayBuffer();
  const writer = ds.writable.getWriter();
  await writer.write(new Uint8Array(input));
  await writer.close();
  return new Uint8Array(await out);
}

/** Fetches one PNG URL and decodes it through the pure core PNG decoder into straight 8-bit RGBA (L9). */
export async function decodeSpriteUrl(
  url: string,
  env?: Pick<SpriteEnv, 'fetch' | 'inflate'>,
): Promise<DecodedPng> {
  const fetcher = env?.fetch ?? defaultFetch;
  const res = await fetcher(url);
  if (!res.ok) throw new Error(`sprite fetch ${res.status} for ${url}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  return decodePngRgba(bytes, env?.inflate ?? inflateZlib);
}

/** Bakes a document's recolored RGBA frames into one strip canvas (`putImageData` only) and returns its blob URL. */
async function bakeStripCanvas(sheet: FigureSheet, frames: readonly Uint8Array[]): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = sheet.stripW;
  canvas.height = sheet.stripH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('sprites: 2d canvas context unavailable');
  for (let i = 0; i < sheet.placements.length; i += 1) {
    const p = sheet.placements[i]!;
    const rgba = frames[i]!;
    const img = new ImageData(new Uint8ClampedArray(rgba), p.w, p.h);
    ctx.putImageData(img, i * sheet.cellW + p.x, p.y);
  }
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('sprites: canvas.toBlob returned null'))), 'image/png');
  });
  return URL.createObjectURL(blob);
}

/** Canonical cache key (`docId|color`); fixed-palette documents ignore color so they bake once. */
export function stripKey(id: SpritePngId, color?: string | null): { readonly key: string; readonly color: string } {
  const doc = PNG_SPRITE_BY_ID[id];
  const colorKey =
    doc && doc.accent.kind === 'team'
      ? (color || DEFAULT_SPRITE_LOOK.accentHex)
      : doc && doc.accent.kind === 'enemy-ramp'
        ? (color || '')
        : '';
  return { key: `${id}|${colorKey}`, color: colorKey };
}

/** Fetches all six served notice files once before any sprite PNG is requested, honoring the shared failure backoff. */
export function ensureNotices(env?: Pick<SpriteEnv, 'fetch' | 'now'>): Promise<boolean> {
  if (noticesDone) return noticesDone;
  const clock = env?.now ?? defaultNow;
  if (isWaiting(NOTICES_KEY, clock())) return Promise.resolve(false);
  const fetcher = env?.fetch ?? defaultFetch;
  const task = Promise.all(
    SPRITE_NOTICE_PATHS.map(async path => {
      const res = await fetcher(path);
      if (!res.ok) throw new Error(`notice fetch ${res.status} for ${path}`);
      await res.arrayBuffer();
    }),
  ).then(
    () => {
      failed.delete(NOTICES_KEY);
      return true;
    },
    err => {
      recordFailure(NOTICES_KEY, clock());
      reportOnce(NOTICES_KEY, 'sprites:notices', err);
      if (noticesDone === task) noticesDone = null;
      return false;
    },
  );
  noticesDone = task;
  return task;
}

/** Synchronous LRU lookup for an already-baked strip (refreshes recency); null when not yet baked. */
export function peekSpriteStrip(id: string | null | undefined, color?: string | null): BakedStrip | null {
  if (!isSpritePngId(id)) return null;
  const { key } = stripKey(id, color);
  const hit = strips.get(key);
  if (!hit) return null;
  strips.delete(key);
  strips.set(key, hit);
  return hit.strip;
}

/** True when `(id, color)` (or the required notices) failed and its retry wait has not yet passed; cleared on `online`. */
export function isSpriteFailed(
  id: string | null | undefined,
  color?: string | null,
  now: () => number = defaultNow,
): boolean {
  if (!isSpritePngId(id)) return false;
  const t = now();
  return isWaiting(stripKey(id, color).key, t) || isWaiting(NOTICES_KEY, t);
}

/**
 * Loads, decodes, recolors, and bakes one figure document into a cached strip blob URL.
 * Fetches the six notice files before the first PNG and fetches only this document's PNGs.
 * On any failure, reports once per key per session through `report.ts`, records an exponential retry wait (30 s up to 5 min, cleared on `online`), and resolves to null so the token keeps its disc.
 */
export function loadSpriteStrip(
  id: string | null | undefined,
  color?: string | null,
  env?: SpriteEnv,
): Promise<BakedStrip | null> {
  if (!isSpritePngId(id)) return Promise.resolve(null);
  const doc = PNG_SPRITE_BY_ID[id];
  const sheet = FIGURE_SHEETS[id];
  if (!doc || !sheet) return Promise.resolve(null);

  const { key, color: colorKey } = stripKey(id, color);
  const cached = strips.get(key);
  if (cached) {
    strips.delete(key);
    strips.set(key, cached);
    return Promise.resolve(cached.strip);
  }
  const clock = env?.now ?? defaultNow;
  const now = clock();
  if (isWaiting(key, now) || isWaiting(NOTICES_KEY, now)) return Promise.resolve(null);
  const existing = inflight.get(key);
  if (existing) return existing;

  const revoke = env?.revoke ?? defaultRevoke;
  const maxCache = Math.max(1, env?.maxCache ?? STRIP_CACHE_MAX);

  const run = async (): Promise<BakedStrip | null> => {
    try {
      const okNotices = await ensureNotices(env);
      if (!okNotices) return null;
      const decoded = await Promise.all(doc.files.map(file => decodeSpriteUrl(file, env)));
      const recolored: Uint8Array[] = [];
      for (let i = 0; i < decoded.length; i += 1) {
        const frame = decoded[i]!;
        const p = sheet.placements[i]!;
        if (frame.width !== p.w || frame.height !== p.h) {
          throw new Error(`sprite size mismatch for ${doc.files[i]}: got ${frame.width}x${frame.height}, expected ${p.w}x${p.h}`);
        }
        recolored.push(recolorPngRgba(frame.rgba, doc.draw, doc.accent, colorKey || undefined));
      }
      const url = await (env?.bake ?? bakeStripCanvas)(sheet, recolored);
      const strip: BakedStrip = {
        id,
        color: colorKey,
        url,
        sheet,
        cellW: sheet.cellW,
        cellH: sheet.cellH,
        stripW: sheet.stripW,
        stripH: sheet.stripH,
      };
      if (inflight.get(key) !== task) {
        revoke(url);
        return null;
      }
      failed.delete(key);
      strips.delete(key);
      strips.set(key, { strip, revoke });
      while (strips.size > maxCache) {
        const oldestKey = strips.keys().next().value;
        if (oldestKey === undefined) break;
        const oldest = strips.get(oldestKey);
        strips.delete(oldestKey);
        if (oldest) oldest.revoke(oldest.strip.url);
      }
      return strip;
    } catch (err) {
      recordFailure(key, clock());
      reportOnce(key, `sprites:${id}`, err);
      return null;
    } finally {
      if (inflight.get(key) === task) inflight.delete(key);
    }
  };

  const task: Promise<BakedStrip | null> = run();
  inflight.set(key, task);
  return task;
}

/** Number of strips currently cached in memory (for diagnostics and tests). */
export function spriteCacheSize(): number {
  return strips.size;
}

/** Clears the in-memory strip cache (revoking all blob URLs), in-flight table, failed waits, reported keys, and notice latch. */
export function clearSpriteCache(): void {
  for (const entry of strips.values()) entry.revoke(entry.strip.url);
  strips.clear();
  inflight.clear();
  failed.clear();
  reportedKeys.clear();
  noticesDone = null;
}
