// sprite-png.ts: strict PNG decoder, Rule 3 eXIf/tEXt metadata reader, Reading B box & Rule 27 validator,
// and one-shot sync generator for PNG-backed upstream sprite documents (Fable round 18 / Neon round 23).
// Never mutates PNG bytes on disk: copies upstream PNGs byte-for-byte into public/sprites/<source>-<pin>/...
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { assertValidTeamOverrides, isWesnothShadowPixel } from '../src/core/registry/sprites/palettes.ts';
import { decodePngRgba as decodePngCore, type DecodedPng } from '../src/core/registry/sprites/png-decode.ts';
export type { DecodedPng };
import {
  SPRITE_ATTACK_CLIPS,
  SPRITE_CLIP_NAMES,
  SPRITE_FOOTPRINT_MAX,
  SPRITE_PNG_MAX_CLIP_ENTRIES,
  boundsInsideBox,
  deriveClipContact,
  frameHexPoint,
  frameStillOffset,
  pngDocBox,
  rule27Limit,
  type SpriteAnchor,
  type SpriteBounds,
  type SpriteClipName,
  type SpriteFootprint,
  type SpritePngAccent,
  type SpritePngClip,
  type SpritePngClipCfg,
  type SpritePngClips,
  type SpritePngContactPick,
  type SpritePngDoc,
  type SpritePngDrawOptions,
  type SpritePngFrameMeta,
  type SpritePngRole,
  type SpritePngSourceId,
} from '../src/core/registry/sprites/types.ts';

const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10] as const;
const UTF8_FATAL = new TextDecoder('utf-8', { fatal: true });
/** Repository root resolved from `scripts/sprite-png.ts` (works in both Bun and Node/Playwright). */
export const PNG_REPO_ROOT = join(__dirname, '..');
/** Public directory where unchanged upstream PNGs live. */
export const PUBLIC_SPRITES_DIR = join(PNG_REPO_ROOT, 'public/sprites');
/** Generated plain-text credits file served beside the sprite art under `public/sprites/`. */
export const SPRITE_CREDITS_PATH = join(PNG_REPO_ROOT, 'public/sprites/CREDITS.txt');
/** Committed upstream DCSS unknown-license exclusion list parsed directly by importer and tests (L11). */
export const DCSS_UNKNOWN_LICENSE_PATH = join(
  PNG_REPO_ROOT,
  'docs/sprites/upstream/crawl-tiles-a6ea1655/TILES_UNDER_UNKNOWN_LICENSE.md',
);
/** Committed upstream Wesnoth cfg directory parsed by the L6 clip verifier. */
export const WESNOTH_UPSTREAM_DIR = join(PNG_REPO_ROOT, 'docs/sprites/upstream/wesnoth-7284df50');
/** Committed upstream Wesnoth animation macro definitions (L6). */
export const WESNOTH_ANIMATION_MACROS_PATH = join(WESNOTH_UPSTREAM_DIR, 'data/core/macros/animation-utils.cfg');
/** Closed list of animation macros expanded from `animation-utils.cfg` for the 10 committed unit cfgs (L6). */
export const WESNOTH_ALLOWED_MACROS = ['DEFENSE_ANIM', 'DEFENSE_ANIM_RANGE', 'DEFENSE_ANIM_FILTERED'] as const;
/** Closed list of clips the WML cfg parser cannot derive (reviewed by Fable; empty when every clip derives cleanly). */
export const UNPARSEABLE_CFG_CLIPS: readonly string[] = [];

function baseName(p: string): string {
  const clean = p.replace(/\\/g, '/');
  return clean.slice(clean.lastIndexOf('/') + 1);
}

/** Allowed upstream notices for Wesnoth PNGs (never relicensed). */
export const WESNOTH_ALLOWED_NOTICES = ['GNU GPL v2+', 'CC BY-SA 4.0'] as const;

/** Embedded attribution metadata extracted from a PNG's `eXIf` or `tEXt` chunks (Rule 3). */
export type PngEmbeddedMetadata = {
  readonly carrier: 'eXIf' | 'tEXt' | 'none';
  readonly artist: string | null;
  readonly notice: string | null;
  readonly embeddedDate: string | null;
};

/** Pixel-level measurement of one decoded PNG frame (alpha >= 128 after optional Wesnoth shadow drop). */
export type PngFrameMeasure = {
  readonly width: number;
  readonly height: number;
  readonly bounds: SpriteBounds | null;
  readonly feetY: number | null;
  readonly rule27LeftReach: number;
  readonly rule27RightReach: number;
  readonly droppedShadowPixels: number;
  readonly softAlphaPixels: number;
};

/** Computes lowercase hex SHA-256 for any byte buffer. */
export function sha256Hex(bytes: Uint8Array): string {
  return new Bun.CryptoHasher('sha256').update(bytes).digest('hex');
}

/** Inflates a zlib stream using the standard `DecompressionStream('deflate')` runtime API. */
export async function zlibInflate(input: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate');
  const writer = ds.writable.getWriter();
  await writer.write(new Uint8Array(input));
  await writer.close();
  const buf = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(buf);
}

/** Decodes a non-interlaced PNG into straight 8-bit RGBA through the shared pure core decoder (`png-decode.ts`). */
export function decodePngRgba(pngBytes: Uint8Array): Promise<DecodedPng> {
  return decodePngCore(pngBytes, zlibInflate);
}

/** Whether measuring feet/bounds drops Wesnoth Rule 11 ground shadows (keyed on source, never draw option, L5). */
export const shouldDropShadowForMeasure = (source: SpritePngSourceId): boolean => source === 'wesnoth-7284df50';

function decodeTiffString(buf: Uint8Array, offset: number, count: number): string {
  if (offset < 0 || count < 0 || offset + count > buf.length) {
    throw new Error('Malformed eXIf TIFF string out of bounds');
  }
  let end = offset + count;
  while (end > offset && buf[end - 1] === 0) end -= 1;
  return UTF8_FATAL.decode(buf.subarray(offset, end));
}

function parseExifChunk(chunk: Uint8Array): {
  readonly artist: string | null;
  readonly notice: string | null;
  readonly embeddedDate: string | null;
} {
  if (chunk.length < 8) throw new Error('Malformed eXIf chunk: shorter than TIFF header');
  const b0 = chunk[0]!;
  const b1 = chunk[1]!;
  let le = false;
  if (b0 === 0x49 && b1 === 0x49) le = true;
  else if (b0 === 0x4d && b1 === 0x4d) le = false;
  else throw new Error('Malformed eXIf TIFF byte order marker');

  const dv = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  const magic = dv.getUint16(2, le);
  if (magic !== 42) throw new Error(`Malformed eXIf TIFF magic ${magic}`);
  const ifd0 = dv.getUint32(4, le);
  if (ifd0 + 2 > chunk.length) throw new Error('Malformed eXIf IFD0 offset out of bounds');
  const count = dv.getUint16(ifd0, le);

  let artist: string | null = null;
  let notice: string | null = null;
  let embeddedDate: string | null = null;

  for (let i = 0; i < count; i += 1) {
    const entryOff = ifd0 + 2 + i * 12;
    if (entryOff + 12 > chunk.length) throw new Error('Truncated eXIf IFD0 entry');
    const tag = dv.getUint16(entryOff, le);
    const type = dv.getUint16(entryOff + 2, le);
    const num = dv.getUint32(entryOff + 4, le);
    if (tag !== 0x013b && tag !== 0x8298 && tag !== 0x0132) continue;
    // Type 2 = ASCII (UTF-8 in Wesnoth EXIF), Type 1 = BYTE / Type 7 = UNDEFINED fallback
    if (type !== 2 && type !== 1 && type !== 7) {
      throw new Error(`Unexpected TIFF type ${type} for tag 0x${tag.toString(16)}`);
    }
    const valOff = num <= 4 ? entryOff + 8 : dv.getUint32(entryOff + 8, le);
    const text = decodeTiffString(chunk, valOff, num);
    if (tag === 0x013b) artist = text;
    else if (tag === 0x8298) notice = text;
    else if (tag === 0x0132) embeddedDate = text;
  }
  return { artist, notice, embeddedDate };
}

/**
 * Reads embedded `eXIf` (TIFF IFD0 tags 0x013B Artist, 0x8298 Copyright, 0x0132 DateTime) and `tEXt`
 * (`Artist`, `Copyright`, `create-date`) attribution chunks per Fable r16 Rule 3.
 * Refuses duplicate `tEXt` keywords, invalid UTF-8, or conflicting `eXIf` and `tEXt` values.
 */
export function readPngMetadata(pngBytes: Uint8Array): PngEmbeddedMetadata {
  if (pngBytes.length < 33) throw new Error('Invalid PNG: file too short');
  for (let i = 0; i < PNG_SIG.length; i += 1) {
    if (pngBytes[i] !== PNG_SIG[i]) throw new Error('Invalid PNG signature');
  }
  const dv = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength);
  let pos = 8;
  let exif: { readonly artist: string | null; readonly notice: string | null; readonly embeddedDate: string | null } | null = null;
  const textFields = new Map<string, string>();

  while (pos + 12 <= pngBytes.length) {
    const len = dv.getUint32(pos, false);
    const type = String.fromCharCode(
      pngBytes[pos + 4]!,
      pngBytes[pos + 5]!,
      pngBytes[pos + 6]!,
      pngBytes[pos + 7]!,
    );
    const dataStart = pos + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > pngBytes.length) throw new Error(`Truncated PNG chunk ${type}`);
    const chunk = pngBytes.subarray(dataStart, dataEnd);
    if (type === 'eXIf') {
      if (exif !== null) throw new Error('Duplicate eXIf chunk in PNG');
      exif = parseExifChunk(chunk);
    } else if (type === 'tEXt') {
      const nul = chunk.indexOf(0);
      if (nul < 1) throw new Error('Malformed tEXt chunk missing NUL separator');
      const keyword = UTF8_FATAL.decode(chunk.subarray(0, nul));
      if (keyword === 'Artist' || keyword === 'Copyright' || keyword === 'create-date') {
        if (textFields.has(keyword)) {
          throw new Error(`Duplicate tEXt keyword '${keyword}' in PNG`);
        }
        const value = UTF8_FATAL.decode(chunk.subarray(nul + 1));
        textFields.set(keyword, value);
      }
    } else if (type === 'IEND') {
      break;
    }
    pos = dataEnd + 4;
  }

  const tArtist = textFields.get('Artist') ?? null;
  const tNotice = textFields.get('Copyright') ?? null;
  const tDate = textFields.get('create-date') ?? null;

  if (exif && (tArtist !== null || tNotice !== null || tDate !== null)) {
    if (exif.artist !== null && tArtist !== null && exif.artist !== tArtist) {
      throw new Error(`Conflicting Artist between eXIf ('${exif.artist}') and tEXt ('${tArtist}')`);
    }
    if (exif.notice !== null && tNotice !== null && exif.notice !== tNotice) {
      throw new Error(`Conflicting Copyright between eXIf ('${exif.notice}') and tEXt ('${tNotice}')`);
    }
    if (exif.embeddedDate !== null && tDate !== null && exif.embeddedDate !== tDate) {
      throw new Error(`Conflicting Date between eXIf ('${exif.embeddedDate}') and tEXt ('${tDate}')`);
    }
  }

  if (exif && (exif.artist !== null || exif.notice !== null || exif.embeddedDate !== null)) {
    return {
      carrier: 'eXIf',
      artist: exif.artist ?? tArtist,
      notice: exif.notice ?? tNotice,
      embeddedDate: exif.embeddedDate ?? tDate,
    };
  }
  if (tArtist !== null || tNotice !== null || tDate !== null) {
    return {
      carrier: 'tEXt',
      artist: tArtist,
      notice: tNotice,
      embeddedDate: tDate,
    };
  }
  return { carrier: 'none', artist: null, notice: null, embeddedDate: null };
}

/**
 * Measures tight bounds (pixels with `alpha >= 128` after optional Wesnoth Rule 11 shadow drop),
 * standing `feetY`, and Rule 27 lowest-3-row horizontal reach from `anchorX`, shifted by `(offsetX, offsetY)`
 * into the standing still's coordinate system (Rule 13).
 */
export function measurePngFrame(
  decoded: DecodedPng,
  anchorX: number,
  dropWesnothShadow: boolean,
  offsetX = 0,
  offsetY = 0,
): PngFrameMeasure {
  const { width, height, rgba } = decoded;
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let droppedShadowPixels = 0;
  let softAlphaPixels = 0;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const r = rgba[i]!;
      const g = rgba[i + 1]!;
      const b = rgba[i + 2]!;
      const a = rgba[i + 3]!;
      if (a === 0) continue;
      if (dropWesnothShadow && isWesnothShadowPixel(r, g, b, a)) {
        droppedShadowPixels += 1;
        continue;
      }
      if (a > 0 && a < 255) softAlphaPixels += 1;
      if (a >= 128) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (minX === Number.POSITIVE_INFINITY) {
    return {
      width,
      height,
      bounds: null,
      feetY: null,
      rule27LeftReach: 0,
      rule27RightReach: 0,
      droppedShadowPixels,
      softAlphaPixels,
    };
  }

  const rawFeetY = maxY;
  let lowMinX = Number.POSITIVE_INFINITY;
  let lowMaxX = Number.NEGATIVE_INFINITY;
  for (let y = Math.max(0, rawFeetY - 2); y <= rawFeetY; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const r = rgba[i]!;
      const g = rgba[i + 1]!;
      const b = rgba[i + 2]!;
      const a = rgba[i + 3]!;
      if (a < 128) continue;
      if (dropWesnothShadow && isWesnothShadowPixel(r, g, b, a)) continue;
      if (x < lowMinX) lowMinX = x;
      if (x > lowMaxX) lowMaxX = x;
    }
  }

  return {
    width,
    height,
    bounds: {
      minX: minX + offsetX,
      maxX: maxX + offsetX,
      minY: minY + offsetY,
      maxY: maxY + offsetY,
    },
    feetY: rawFeetY + offsetY,
    rule27LeftReach: anchorX - (lowMinX + offsetX),
    rule27RightReach: lowMaxX + offsetX - anchorX,
    droppedShadowPixels,
    softAlphaPixels,
  };
}

/** Validates a `SpritePngDoc` against its decoded PNG files, per-file header dimensions, Reading B box, Rule 27, and clip limits. */
export async function validatePngDoc(
  doc: SpritePngDoc,
  loadPngBytes: (publicPath: string) => Uint8Array,
): Promise<{
  readonly box: SpriteBounds;
  readonly rule27LeftReach: number;
  readonly rule27RightReach: number;
}> {
  if (doc.footprint.w < 1 || doc.footprint.w > SPRITE_FOOTPRINT_MAX) {
    throw new Error(`${doc.id}: invalid footprint width ${doc.footprint.w}`);
  }
  if (doc.footprint.h < 1 || doc.footprint.h > SPRITE_FOOTPRINT_MAX) {
    throw new Error(`${doc.id}: invalid footprint height ${doc.footprint.h}`);
  }
  if (doc.files.length === 0) {
    throw new Error(`${doc.id}: files must not be empty`);
  }
  if (doc.fileMeta.length !== doc.files.length) {
    throw new Error(
      `${doc.id}: fileMeta length ${doc.fileMeta.length} does not match files length ${doc.files.length}`,
    );
  }
  const stillMeta = doc.fileMeta[0]!;
  if (stillMeta.w !== doc.canvas.w || stillMeta.h !== doc.canvas.h) {
    throw new Error(
      `${doc.id}: fileMeta[0] ${stillMeta.w}x${stillMeta.h} does not match canvas ${doc.canvas.w}x${doc.canvas.h}`,
    );
  }
  if (stillMeta.offsetX !== 0 || stillMeta.offsetY !== 0) {
    throw new Error(
      `${doc.id}: fileMeta[0] still offset must be (0, 0), got (${stillMeta.offsetX}, ${stillMeta.offsetY})`,
    );
  }

  if (doc.accent.kind === 'team' || doc.accent.kind === 'enemy-ramp') {
    assertValidTeamOverrides(doc.accent.overrides, doc.id);
  }

  const dropShadow = shouldDropShadowForMeasure(doc.source);
  const stillCenter = frameHexPoint(doc.canvas.w, doc.canvas.h);
  const measures: PngFrameMeasure[] = [];
  for (let i = 0; i < doc.files.length; i += 1) {
    const relPath = doc.files[i]!;
    const meta = doc.fileMeta[i]!;
    const decoded = await decodePngRgba(loadPngBytes(relPath));
    if (decoded.width !== meta.w || decoded.height !== meta.h) {
      throw new Error(
        `${doc.id}: frame ${i} (${relPath}) PNG header ${decoded.width}x${decoded.height} does not match recorded ${meta.w}x${meta.h}`,
      );
    }
    if (!Number.isInteger(meta.offsetX) || !Number.isInteger(meta.offsetY)) {
      throw new Error(`${doc.id}: frame ${i} (${relPath}) offset must be integer`);
    }
    const derivedOffset = frameStillOffset(stillCenter, frameHexPoint(decoded.width, decoded.height));
    if (meta.offsetX !== derivedOffset.offsetX || meta.offsetY !== derivedOffset.offsetY) {
      throw new Error(
        `${doc.id}: frame ${i} (${relPath}) recorded offset (${meta.offsetX}, ${meta.offsetY}) does not match derived (${derivedOffset.offsetX}, ${derivedOffset.offsetY})`,
      );
    }
    measures.push(measurePngFrame(decoded, doc.anchor.x, dropShadow, meta.offsetX, meta.offsetY));
  }

  const still = measures[0]!;
  if (!still.bounds || still.feetY === null) {
    throw new Error(`${doc.id}: standing still (${doc.files[0]}) has no pixels at alpha >= 128`);
  }
  if (still.width !== doc.canvas.w || still.height !== doc.canvas.h) {
    throw new Error(
      `${doc.id}: canvas ${doc.canvas.w}x${doc.canvas.h} does not match still ${still.width}x${still.height}`,
    );
  }
  if (still.feetY !== doc.feetY) {
    throw new Error(`${doc.id}: feetY ${doc.feetY} does not match measured ${still.feetY}`);
  }
  if (
    still.bounds.minX !== doc.standingReach.minX ||
    still.bounds.maxX !== doc.standingReach.maxX ||
    still.bounds.minY !== doc.standingReach.minY ||
    still.bounds.maxY !== doc.standingReach.maxY
  ) {
    throw new Error(`${doc.id}: standingReach does not match measured standing still bounds`);
  }

  // Rule 27: lowest 3 kept rows of standing still stay on own tiles.
  const r27 = rule27Limit(doc.footprint);
  if (still.rule27LeftReach > r27.left || still.rule27RightReach > r27.right) {
    throw new Error(
      `${doc.id}: Rule 27 contact failed: left=${still.rule27LeftReach} (max ${r27.left}), right=${still.rule27RightReach} (max ${r27.right})`,
    );
  }

  // Footprint box (Rule 13, Reading B).
  const box = pngDocBox(doc.footprint, doc.anchor, doc.feetY);
  let uMinX = Number.POSITIVE_INFINITY;
  let uMaxX = Number.NEGATIVE_INFINITY;
  let uMinY = Number.POSITIVE_INFINITY;
  let uMaxY = Number.NEGATIVE_INFINITY;

  for (let idx = 0; idx < measures.length; idx += 1) {
    const m = measures[idx]!;
    if (!m.bounds) {
      throw new Error(`${doc.id}: frame ${idx} (${doc.files[idx]}) is empty at alpha >= 128`);
    }
    if (!boundsInsideBox(m.bounds, box)) {
      throw new Error(
        `${doc.id}: frame ${idx} (${doc.files[idx]}) bounds x ${m.bounds.minX}..${m.bounds.maxX} y ${m.bounds.minY}..${m.bounds.maxY} exceed box x ${box.minX}..${box.maxX} y ${box.minY}..${box.maxY}`,
      );
    }
    if (m.bounds.minX < uMinX) uMinX = m.bounds.minX;
    if (m.bounds.maxX > uMaxX) uMaxX = m.bounds.maxX;
    if (m.bounds.minY < uMinY) uMinY = m.bounds.minY;
    if (m.bounds.maxY > uMaxY) uMaxY = m.bounds.maxY;
  }

  if (
    uMinX !== doc.fullReach.minX ||
    uMaxX !== doc.fullReach.maxX ||
    uMinY !== doc.fullReach.minY ||
    uMaxY !== doc.fullReach.maxY
  ) {
    throw new Error(`${doc.id}: fullReach does not match measured union across frames`);
  }

  // Clips check: idle present, 1..32 entries, durations match frames, attack clips carry valid contact.
  if (!doc.clips.idle || doc.clips.idle.frames.length === 0) {
    throw new Error(`${doc.id}: missing idle clip`);
  }
  for (const clipName of SPRITE_CLIP_NAMES) {
    const clip = doc.clips[clipName];
    if (!clip) continue;
    if (clip.frames.length < 1 || clip.frames.length > SPRITE_PNG_MAX_CLIP_ENTRIES) {
      throw new Error(
        `${doc.id}.${clipName}: entry count ${clip.frames.length} outside 1..${SPRITE_PNG_MAX_CLIP_ENTRIES}`,
      );
    }
    if (clip.durations.length !== clip.frames.length) {
      throw new Error(
        `${doc.id}.${clipName}: durations length ${clip.durations.length} !== frames length ${clip.frames.length}`,
      );
    }
    for (let i = 0; i < clip.frames.length; i += 1) {
      const fIdx = clip.frames[i]!;
      if (!Number.isInteger(fIdx) || fIdx < 0 || fIdx >= doc.files.length) {
        throw new Error(`${doc.id}.${clipName}[${i}]: frame index ${fIdx} out of range`);
      }
      const dur = clip.durations[i]!;
      if (!Number.isInteger(dur) || dur <= 0) {
        throw new Error(`${doc.id}.${clipName}[${i}]: invalid duration ${dur}`);
      }
    }
    if (doc.source === 'wesnoth-7284df50') {
      if (!clip.cfg || !clip.cfg.file.trim() || !clip.cfg.block.trim()) {
        throw new Error(`${doc.id}.${clipName}: Wesnoth clip missing cfg { file, block } (L6)`);
      }
      if (clip.startTime === undefined || !Number.isInteger(clip.startTime)) {
        throw new Error(`${doc.id}.${clipName}: Wesnoth clip missing integer startTime (L7)`);
      }
    }
    if (SPRITE_ATTACK_CLIPS.includes(clipName)) {
      if (clip.contact === undefined || !Number.isInteger(clip.contact) || clip.contact < 0 || clip.contact >= clip.frames.length) {
        throw new Error(`${doc.id}.${clipName}: missing or invalid contact index`);
      }
      if (clip.contactPick !== undefined) {
        if (clip.contactPick.index !== clip.contact) {
          throw new Error(
            `${doc.id}.${clipName}: contactPick.index ${clip.contactPick.index} !== contact ${clip.contact}`,
          );
        }
        if (!clip.contactPick.note.trim()) {
          throw new Error(`${doc.id}.${clipName}: contactPick missing note (L7)`);
        }
      } else if (clip.startTime !== undefined) {
        const derived = deriveClipContact(clip.startTime, clip.durations);
        if (derived !== clip.contact) {
          throw new Error(
            `${doc.id}.${clipName}: contact ${clip.contact} !== derived time-0 entry ${String(derived)} (mark contactPick or update contact, L7)`,
          );
        }
      }
    }
  }

  return {
    box,
    rule27LeftReach: still.rule27LeftReach,
    rule27RightReach: still.rule27RightReach,
  };
}

// ---------------------------------------------------------------------------
// Wesnoth WML cfg parser and closed-list macro expander (L6 / L7)
// ---------------------------------------------------------------------------

/** One parsed `#define NAME PARAM... #enddef` macro from `animation-utils.cfg`. */
export type WmlMacroDef = {
  readonly name: string;
  readonly params: readonly string[];
  readonly body: string;
};

/** Minimal WML AST node holding a tag name, key-value attributes, and ordered child tags. */
export type WmlNode = {
  readonly tag: string;
  readonly attrs: Record<string, string>;
  readonly children: WmlNode[];
};

/** Clip files, durations, and `start_time` derived directly from a committed Wesnoth `.cfg` block (L6/L7). */
export type DerivedWesnothClip = {
  readonly files: readonly string[];
  readonly durations: readonly number[];
  readonly startTime: number;
};

function stripWmlCommentsAndUnused(source: string): string {
  const out: string[] = [];
  let skippingUnused = false;
  for (const rawLine of source.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (/^#ifdef\s+__UNUSED__\b/.test(trimmed)) {
      skippingUnused = true;
      continue;
    }
    if (skippingUnused) {
      if (/^#endif\b/.test(trimmed)) skippingUnused = false;
      continue;
    }
    if (trimmed.startsWith('#')) continue;
    let inQuote = false;
    let cut = rawLine.length;
    for (let i = 0; i < rawLine.length; i += 1) {
      const ch = rawLine[i]!;
      if (ch === '"') inQuote = !inQuote;
      else if (ch === '#' && !inQuote) {
        cut = i;
        break;
      }
    }
    out.push(rawLine.slice(0, cut));
  }
  return out.join('\n');
}

/** Parses only the `allowed` macro definitions from Wesnoth `animation-utils.cfg` (L6). */
export function parseWmlMacroDefs(
  macroSource: string,
  allowed: readonly string[] = WESNOTH_ALLOWED_MACROS,
): ReadonlyMap<string, WmlMacroDef> {
  const allowSet = new Set(allowed);
  const defs = new Map<string, WmlMacroDef>();
  const lines = macroSource.split(/\r?\n/);
  let current: { name: string; params: string[]; bodyLines: string[] } | null = null;
  for (const line of lines) {
    const defMatch = line.match(/^\s*#define\s+([A-Z0-9_]+)(.*)$/);
    if (defMatch) {
      const name = defMatch[1]!;
      if (allowSet.has(name)) {
        const params = defMatch[2]!.trim().split(/\s+/).filter(Boolean);
        current = { name, params, bodyLines: [] };
      } else {
        current = null;
      }
      continue;
    }
    if (/^\s*#enddef\b/.test(line)) {
      if (current) {
        defs.set(current.name, {
          name: current.name,
          params: current.params,
          body: stripWmlCommentsAndUnused(current.bodyLines.join('\n')),
        });
        current = null;
      }
      continue;
    }
    if (current) current.bodyLines.push(line);
  }
  return defs;
}

function tokenizeWmlMacroArgs(argText: string): string[] {
  const args: string[] = [];
  let i = 0;
  const n = argText.length;
  while (i < n) {
    while (i < n && /\s/.test(argText[i]!)) i += 1;
    if (i >= n) break;
    if (argText[i] === '"') {
      const start = i;
      i += 1;
      while (i < n && argText[i] !== '"') i += 1;
      if (i < n) i += 1;
      args.push(argText.slice(start, i));
    } else if (argText[i] === '{') {
      const start = i;
      let depth = 0;
      while (i < n) {
        if (argText[i] === '{') depth += 1;
        else if (argText[i] === '}') {
          depth -= 1;
          if (depth === 0) {
            i += 1;
            break;
          }
        }
        i += 1;
      }
      args.push(argText.slice(start, i));
    } else {
      const start = i;
      while (i < n && !/\s/.test(argText[i]!)) i += 1;
      args.push(argText.slice(start, i));
    }
  }
  return args;
}

/** Expands only macros present in `macros` (`WESNOTH_ALLOWED_MACROS`) in a WML `.cfg` string (L6). */
export function expandWmlMacros(source: string, macros: ReadonlyMap<string, WmlMacroDef>): string {
  const cleaned = stripWmlCommentsAndUnused(source);
  let out = '';
  let i = 0;
  let inQuote = false;
  while (i < cleaned.length) {
    const ch = cleaned[i]!;
    if (ch === '"') {
      inQuote = !inQuote;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '{' && !inQuote) {
      let depth = 0;
      let j = i;
      let q = false;
      while (j < cleaned.length) {
        const c = cleaned[j]!;
        if (c === '"') q = !q;
        else if (!q) {
          if (c === '{') depth += 1;
          else if (c === '}') {
            depth -= 1;
            if (depth === 0) {
              j += 1;
              break;
            }
          }
        }
        j += 1;
      }
      const inner = cleaned.slice(i + 1, j - 1).trim();
      const spIdx = inner.search(/\s/);
      const name = spIdx === -1 ? inner : inner.slice(0, spIdx);
      const def = macros.get(name);
      if (def) {
        const rawArgs = spIdx === -1 ? [] : tokenizeWmlMacroArgs(inner.slice(spIdx + 1));
        if (rawArgs.length !== def.params.length) {
          throw new Error(`WML macro ${name} expects ${def.params.length} args, got ${rawArgs.length}`);
        }
        let body = def.body;
        for (let k = 0; k < def.params.length; k += 1) {
          const val = rawArgs[k]!.replace(/^"(.*)"$/, '$1');
          body = body.replaceAll(`{${def.params[k]!}}`, val);
        }
        out += body;
      } else {
        out += cleaned.slice(i, j);
      }
      i = j;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/** Parses macro-expanded WML into a tree of `[tag]` nodes and `key=value` attributes. */
export function parseWmlTree(source: string): WmlNode {
  const root: WmlNode = { tag: '__root__', attrs: {}, children: [] };
  const stack: WmlNode[] = [root];
  const lines = source.split(/\r?\n/);
  let inMultilineQuote = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (inMultilineQuote) {
      if (trimmed.includes('"')) inMultilineQuote = false;
      continue;
    }
    const closeMatch = trimmed.match(/^\[\/([a-zA-Z0-9_]+)\]$/);
    if (closeMatch) {
      const top = stack[stack.length - 1]!;
      if (top.tag !== closeMatch[1]) {
        throw new Error(`WML tag mismatch: expected [/${top.tag}], got [/${closeMatch[1]}]`);
      }
      stack.pop();
      continue;
    }
    const openMatch = trimmed.match(/^\[([a-zA-Z0-9_]+)\]$/);
    if (openMatch) {
      const node: WmlNode = { tag: openMatch[1]!, attrs: {}, children: [] };
      stack[stack.length - 1]!.children.push(node);
      stack.push(node);
      continue;
    }
    if (trimmed.startsWith('{')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0) {
      const rawKey = trimmed.slice(0, eqIdx).trim();
      const rawVal = trimmed.slice(eqIdx + 1).trim();
      const quoteCount = (rawVal.match(/"/g) ?? []).length;
      if (quoteCount % 2 === 1) {
        inMultilineQuote = true;
        continue;
      }
      const unquoted = rawVal.replace(/^_\s*/, '').replace(/^"(.*)"$/, '$1');
      stack[stack.length - 1]!.attrs[rawKey] = unquoted;
    }
  }
  return root;
}

function splitOutsideBrackets(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === '[') depth += 1;
    else if (ch === ']') depth -= 1;
    else if (ch === ',' && depth === 0) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = text.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function expandBracketList(expr: string): string[] {
  const out: string[] = [];
  for (const part of expr.split(',').map(s => s.trim()).filter(Boolean)) {
    const repeatMatch = part.match(/^([^*]+)\*(\d+)$/);
    if (repeatMatch) {
      const base = repeatMatch[1]!.trim();
      const count = Number.parseInt(repeatMatch[2]!, 10);
      for (let k = 0; k < count; k += 1) out.push(base);
      continue;
    }
    const rangeMatch = part.match(/^(\d+)~(\d+)$/);
    if (rangeMatch) {
      const a = Number.parseInt(rangeMatch[1]!, 10);
      const b = Number.parseInt(rangeMatch[2]!, 10);
      const step = a <= b ? 1 : -1;
      for (let v = a; step > 0 ? v <= b : v >= b; v += step) out.push(String(v));
      continue;
    }
    out.push(part);
  }
  return out;
}

function expandImageTemplate(template: string): string[] {
  const open = template.indexOf('[');
  if (open === -1) return [template];
  const close = template.indexOf(']', open);
  if (close === -1) throw new Error(`Unclosed '[' in WML image template: ${template}`);
  const prefix = template.slice(0, open);
  const suffix = template.slice(close + 1);
  const tokens = expandBracketList(template.slice(open + 1, close));
  const out: string[] = [];
  for (const tok of tokens) {
    for (const rest of expandImageTemplate(suffix)) {
      out.push(`${prefix}${tok}${rest}`);
    }
  }
  return out;
}

function expandDurationExpr(durExpr: string, count: number): number[] {
  const trimmed = durExpr.trim();
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    const vals = expandBracketList(trimmed.slice(1, -1)).map(s => Number.parseInt(s, 10));
    if (vals.length !== count) {
      throw new Error(`WML duration list length ${vals.length} !== frame count ${count} for '${durExpr}'`);
    }
    return vals;
  }
  const single = Number.parseInt(trimmed, 10);
  if (!Number.isInteger(single)) throw new Error(`Invalid WML duration '${durExpr}'`);
  return Array.from({ length: count }, () => single);
}

/** Expands a Wesnoth WML progressive `image=` (or `halo=`) attribute into ordered paths and ms durations. */
export function expandWmlProgressiveImage(
  spec: string,
  fallbackDuration?: number,
): { readonly files: readonly string[]; readonly durations: readonly number[] } {
  const files: string[] = [];
  const durations: number[] = [];
  for (const seg of splitOutsideBrackets(spec)) {
    const colonIdx = seg.indexOf(':');
    const imgExpr = (colonIdx === -1 ? seg : seg.slice(0, colonIdx)).trim();
    const durExpr = colonIdx === -1 ? null : seg.slice(colonIdx + 1).trim();
    const expandedFiles = expandImageTemplate(imgExpr);
    let expandedDurs: number[];
    if (durExpr !== null) {
      expandedDurs = expandDurationExpr(durExpr, expandedFiles.length);
    } else if (fallbackDuration !== undefined) {
      expandedDurs = Array.from({ length: expandedFiles.length }, () => fallbackDuration);
    } else {
      throw new Error(`WML image segment '${seg}' missing duration`);
    }
    files.push(...expandedFiles);
    durations.push(...expandedDurs);
  }
  return { files, durations };
}

function haloTotalDuration(haloSpec: string): number {
  const { durations } = expandWmlProgressiveImage(haloSpec);
  return durations.reduce((sum, d) => sum + d, 0);
}

function frameDurationOf(frame: WmlNode, inheritedFrame?: WmlNode): number | undefined {
  if (frame.attrs.duration !== undefined) return Number.parseInt(frame.attrs.duration, 10);
  if (frame.attrs.halo !== undefined) return haloTotalDuration(frame.attrs.halo);
  if (inheritedFrame) return frameDurationOf(inheritedFrame);
  return undefined;
}

function selectWmlBlock(scope: WmlNode, selector: string): WmlNode {
  const m = selector.match(/^([a-zA-Z0-9_]+)(?:\[([a-zA-Z0-9_]+)=([^\]]+)\])?#(\d+)$/);
  if (!m) throw new Error(`Invalid WML block selector '${selector}'`);
  const tag = m[1]!;
  const filterKey = m[2];
  const filterVal = m[3];
  const index = Number.parseInt(m[4]!, 10);
  const matches = scope.children.filter(child => {
    if (child.tag !== tag) return false;
    if (!filterKey) return true;
    const fa = child.children.find(c => c.tag === 'filter_attack');
    return fa?.attrs[filterKey] === filterVal;
  });
  const picked = matches[index];
  if (!picked) {
    throw new Error(`WML selector '${selector}' matched ${matches.length} blocks (wanted index ${index})`);
  }
  return picked;
}

function stripUnitsPrefix(p: string): string {
  return p.startsWith('units/') ? p.slice('units/'.length) : p;
}

/**
 * Parses a committed Wesnoth `.cfg` file (expanding only `WESNOTH_ALLOWED_MACROS` from `animation-utils.cfg`)
 * and derives the clip's exact relative file list, durations, and `start_time` (L6 / L7).
 */
export function deriveWesnothClipFromCfg(
  cfg: SpritePngClipCfg,
  opts?: { readonly macrosSource?: string; readonly cfgSource?: string },
): DerivedWesnothClip {
  const macrosSource = opts?.macrosSource ?? readFileSync(WESNOTH_ANIMATION_MACROS_PATH, 'utf8');
  const cfgSource = opts?.cfgSource ?? readFileSync(join(WESNOTH_UPSTREAM_DIR, cfg.file), 'utf8');
  const macros = parseWmlMacroDefs(macrosSource, WESNOTH_ALLOWED_MACROS);
  const expanded = expandWmlMacros(cfgSource, macros);
  const tree = parseWmlTree(expanded);
  const unitType = tree.children.find(c => c.tag === 'unit_type');
  if (!unitType) throw new Error(`${cfg.file}: missing [unit_type] block`);

  if (cfg.block === 'unit_type.image') {
    const img = unitType.attrs.image;
    if (!img) throw new Error(`${cfg.file}: missing image= on [unit_type]`);
    return { files: [stripUnitsPrefix(img)], durations: [1000], startTime: 0 };
  }
  if (cfg.block === 'female.image') {
    const female = unitType.children.find(c => c.tag === 'female');
    const img = female?.attrs.image;
    if (!img) throw new Error(`${cfg.file}: missing image= on [female]`);
    return { files: [stripUnitsPrefix(img)], durations: [1000], startTime: 0 };
  }

  let isFemale = false;
  let rest = cfg.block;
  if (rest.startsWith('female/')) {
    isFemale = true;
    rest = rest.slice('female/'.length);
  }
  const [blockSel, subSel] = rest.split(':');
  const scope = isFemale ? unitType.children.find(c => c.tag === 'female') : unitType;
  if (!scope) throw new Error(`${cfg.file}: missing [female] block for '${cfg.block}'`);

  const block = selectWmlBlock(scope, blockSel!);
  const inheritedBlock = isFemale && blockSel!.startsWith('attack_anim') ? selectWmlBlock(unitType, blockSel!) : undefined;

  const isGhost = subSel === 'ghost_frame';
  const startRaw = isGhost
    ? (block.attrs.ghost_start_time ?? block.attrs.start_time)
    : (block.attrs.start_time ?? inheritedBlock?.attrs.start_time);
  if (startRaw === undefined) {
    throw new Error(`${cfg.file} (${cfg.block}): missing start_time`);
  }
  const startTime = Number.parseInt(startRaw, 10);

  let frameNodes: WmlNode[];
  let inheritedFrames: WmlNode[] = [];
  if (isGhost) {
    frameNodes = block.children.filter(c => c.tag === 'ghost_frame');
  } else if (subSel) {
    const branchMatch = subSel.match(/^(if|else)#(\d+)$/);
    if (!branchMatch) throw new Error(`${cfg.file}: unsupported sub-selector '${subSel}' in '${cfg.block}'`);
    const bTag = branchMatch[1]!;
    const bIdx = Number.parseInt(branchMatch[2]!, 10);
    const branch = block.children.filter(c => c.tag === bTag)[bIdx];
    if (!branch) throw new Error(`${cfg.file}: missing [${bTag}]#${bIdx} in '${cfg.block}'`);
    frameNodes = [
      ...branch.children.filter(c => c.tag === 'frame'),
      ...block.children.filter(c => c.tag === 'frame'),
    ];
  } else {
    frameNodes = block.children.filter(c => c.tag === 'frame');
    inheritedFrames = inheritedBlock ? inheritedBlock.children.filter(c => c.tag === 'frame') : [];
  }

  const files: string[] = [];
  const durations: number[] = [];
  for (let i = 0; i < frameNodes.length; i += 1) {
    const fNode = frameNodes[i]!;
    const imgAttr = fNode.attrs.image;
    if (!imgAttr) continue;
    const fallbackDur = frameDurationOf(fNode, inheritedFrames[i]);
    const expandedFrame = expandWmlProgressiveImage(imgAttr, fallbackDur);
    for (const rel of expandedFrame.files) files.push(stripUnitsPrefix(rel));
    durations.push(...expandedFrame.durations);
  }
  return { files, durations, startTime };
}

// ---------------------------------------------------------------------------
// Sync / code-generation definitions for the 15 locked dark/horror figures
// ---------------------------------------------------------------------------

/** Environment variable naming the local upstream `oss-refs` mirror directory (L4). */
export const SPRITE_OSS_REFS_ENV = 'SPRITE_OSS_REFS';

/** Returns the configured upstream `oss-refs` mirror path from `SPRITE_OSS_REFS`, or null when unset. */
export function ossRefsDir(): string | null {
  const v = process.env[SPRITE_OSS_REFS_ENV]?.trim();
  return v && v.length > 0 ? v : null;
}

const WESNOTH_REPO = 'https://github.com/wesnoth/wesnoth';
/** Full 40-hex pinned commit for Wesnoth (`oss-refs/campaign-r21/SHA.txt`). */
export const WESNOTH_COMMIT = '7284df50ebac52f4fe7b7b90d3580c688ddd2fa8';
const DCSS_REPO = 'https://github.com/crawl/crawl';
/** Full 40-hex pinned commit for DCSS (`oss-refs/pull-oss1/measure-oss1.md`). */
export const DCSS_COMMIT = '6c74040849d2fa14613734e253be28e4fcbf0eeb';
/** Full 40-hex pinned commit for crawl/tiles (`oss-refs/pull-oss1/measure-oss1.md`). */
export const DCSS_TILES_COMMIT = 'a6ea1655db5c044829d9eea19a232fa6fcac87b0';
const IMPORT_DATE = '2026-12-04';

/** One verbatim license or upstream notice/cfg copy from `SPRITE_OSS_REFS` into `public/sprites/` or `docs/sprites/`. */
export type UpstreamDocCopy = {
  /** Path relative to `SPRITE_OSS_REFS`. */
  readonly from: string;
  /** Path relative to repo root under `public/sprites/` (served notices) or `docs/sprites/` (test evidence). */
  readonly to: string;
};

/** Verbatim license texts and pinned upstream notice/cfg files copied byte-for-byte into the repo (L2, Unit 1). */
export const UPSTREAM_DOC_COPIES: readonly UpstreamDocCopy[] = [
  // Verbatim license texts served beside the art under public/sprites/
  { from: 'licenses/GPL-2.0.txt', to: 'public/sprites/licenses/GPL-2.0.txt' },
  { from: 'licenses/CC-BY-SA-4.0.txt', to: 'public/sprites/licenses/CC-BY-SA-4.0.txt' },
  // Wesnoth 7284df50 served notice under public/sprites/, and cfgs kept as test evidence under docs/sprites/upstream/
  { from: 'pull-oss1/wesnoth-copyright', to: 'public/sprites/wesnoth-7284df50/copyright' },
  { from: 'look-wide/cfg-r15/data_core_team-colors.cfg', to: 'docs/sprites/upstream/wesnoth-7284df50/data/core/team-colors.cfg' },
  { from: 'look-wide/cfg-r15/macros__animation-utils.cfg', to: 'docs/sprites/upstream/wesnoth-7284df50/data/core/macros/animation-utils.cfg' },
  { from: 'look-wide/cfg-r15/data_core_units_humans_Outlaw_Assassin.cfg', to: 'docs/sprites/upstream/wesnoth-7284df50/data/core/units/humans/Outlaw_Assassin.cfg' },
  { from: 'look-wide/cfg-r21/Woodsman_Huntsman.cfg', to: 'docs/sprites/upstream/wesnoth-7284df50/data/core/units/humans/Woodsman_Huntsman.cfg' },
  { from: 'look-wide/cfg-r21/Necro_Dark_Adept.cfg', to: 'docs/sprites/upstream/wesnoth-7284df50/data/core/units/undead/Necro_Dark_Adept.cfg' },
  { from: 'look-wide/cfg-r15/data_core_units_undead_Necromancer.cfg', to: 'docs/sprites/upstream/wesnoth-7284df50/data/core/units/undead/Necro_Necromancer.cfg' },
  { from: 'look-wide/cfg-r15/data_core_units_humans_Loyalist_Shock_Trooper.cfg', to: 'docs/sprites/upstream/wesnoth-7284df50/data/core/units/humans/Loyalist_Shock_Trooper.cfg' },
  { from: 'look-wide/cfg-r21/Spirit_Nightgaunt.cfg', to: 'docs/sprites/upstream/wesnoth-7284df50/data/core/units/undead/Spirit_Nightgaunt.cfg' },
  { from: 'look-wide/cfg-r15/data__core__units__undead__Skele_Death_Knight.cfg', to: 'docs/sprites/upstream/wesnoth-7284df50/data/core/units/undead/Skele_Death_Knight.cfg' },
  { from: 'look-wide/cfg-r15/hit-data__core__units__humans__Loyalist_Iron_Mauler.cfg', to: 'docs/sprites/upstream/wesnoth-7284df50/data/core/units/humans/Loyalist_Iron_Mauler.cfg' },
  { from: 'look-wide/cfg-r15/data_core_units_trolls_Great.cfg', to: 'docs/sprites/upstream/wesnoth-7284df50/data/core/units/trolls/Great.cfg' },
  { from: 'look-wide/cfg-r21/Skeletal_Dragon.cfg', to: 'docs/sprites/upstream/wesnoth-7284df50/data/core/units/monsters/Skeletal_Dragon.cfg' },
  // DCSS 6c740408 license notice served beside the art
  { from: 'pull-oss1/dcss-LICENSE-6c740408.txt', to: 'public/sprites/dcss-6c740408/LICENSE' },
  // crawl/tiles a6ea1655 credits served beside the art, and unknown-license exclusion list kept as test evidence
  { from: 'pull-oss1/dcss-tiles-ARTISTS.md', to: 'public/sprites/crawl-tiles-a6ea1655/ARTISTS.md' },
  { from: 'pull-oss1/dcss-tiles-TILES_UNDER_UNKNOWN_LICENSE.md', to: 'docs/sprites/upstream/crawl-tiles-a6ea1655/TILES_UNDER_UNKNOWN_LICENSE.md' },
];

/** The six served notice and license files required beside the sprite art under `public/sprites/` (Fable r29). */
export const SERVED_SPRITE_NOTICE_PATHS = [
  'sprites/CREDITS.txt',
  'sprites/crawl-tiles-a6ea1655/ARTISTS.md',
  'sprites/dcss-6c740408/LICENSE',
  'sprites/licenses/CC-BY-SA-4.0.txt',
  'sprites/licenses/GPL-2.0.txt',
  'sprites/wesnoth-7284df50/copyright',
] as const;

type ClipSpec = {
  readonly files: readonly string[];
  readonly durations: readonly number[];
  readonly contact?: number;
  readonly cfg?: SpritePngClipCfg;
  readonly contactPick?: SpritePngContactPick;
};

type FigureSpec = {
  readonly id: string;
  readonly role: SpritePngRole;
  readonly source: SpritePngSourceId;
  readonly footprint: SpriteFootprint;
  readonly anchor: SpriteAnchor;
  readonly cfgOffset?: { readonly dx?: number; readonly y?: number };
  /** Relative path under `units/` (Wesnoth) or `mon/` (DCSS) for the standing still (index 0). */
  readonly still: string;
  readonly clips: Readonly<Partial<Record<SpriteClipName, ClipSpec>>>;
  readonly accent: SpritePngAccent;
  readonly draw: SpritePngDrawOptions;
  readonly notes?: string;
};

const WESNOTH_DRAW: SpritePngDrawOptions = { scale: 1, alpha: 'soft', wesnothShadow: 'drop' };
const DCSS_DRAW: SpritePngDrawOptions = { scale: 1, alpha: 'soft', wesnothShadow: 'keep' };

const ADEPT_IDLE_LONG_FILES = Array.from(
  { length: 21 },
  (_, i) => `undead-necromancers/adept-idle-long-${i + 1}.png`,
);
const ADEPT_IDLE_LONG_DURS = Array.from({ length: 21 }, () => 125);

const CFG_ASSASSIN = 'data/core/units/humans/Outlaw_Assassin.cfg';
const CFG_HUNTSMAN = 'data/core/units/humans/Woodsman_Huntsman.cfg';
const CFG_ADEPT = 'data/core/units/undead/Necro_Dark_Adept.cfg';
const CFG_NECROMANCER = 'data/core/units/undead/Necro_Necromancer.cfg';
const CFG_SHOCKTROOPER = 'data/core/units/humans/Loyalist_Shock_Trooper.cfg';
const CFG_NIGHTGAUNT = 'data/core/units/undead/Spirit_Nightgaunt.cfg';
const CFG_DEATH_KNIGHT = 'data/core/units/undead/Skele_Death_Knight.cfg';
const CFG_IRON_MAULER = 'data/core/units/humans/Loyalist_Iron_Mauler.cfg';
const CFG_GREAT_TROLL = 'data/core/units/trolls/Great.cfg';
const CFG_SKELETAL_DRAGON = 'data/core/units/monsters/Skeletal_Dragon.cfg';

const FIGURE_SPECS: readonly FigureSpec[] = [
  // ---- 8 Hunters (all 1x1, dark/horror wardrobe) ----
  {
    id: 'hunter-assassin',
    role: 'hunter',
    source: 'wesnoth-7284df50',
    footprint: { w: 1, h: 1 },
    anchor: { x: 36, y: 36 },
    still: 'human-outlaws/assassin.png',
    clips: {
      idle: {
        files: ['human-outlaws/assassin.png'],
        durations: [1000],
        cfg: { file: CFG_ASSASSIN, block: 'unit_type.image' },
      },
      slash: {
        files: [
          'human-outlaws/assassin.png',
          'human-outlaws/assassin-melee-1-1.png',
          'human-outlaws/assassin-melee-1-2.png',
          'human-outlaws/assassin.png',
        ],
        durations: [25, 100, 250, 50],
        contact: 2,
        cfg: { file: CFG_ASSASSIN, block: 'attack_anim[name=dagger]#1' },
      },
      thrust: {
        files: [
          'human-outlaws/assassin.png',
          'human-outlaws/assassin-melee-2-1.png',
          'human-outlaws/assassin-melee-2-2.png',
          'human-outlaws/assassin.png',
        ],
        durations: [25, 100, 250, 50],
        contact: 2,
        cfg: { file: CFG_ASSASSIN, block: 'attack_anim[name=dagger]#0' },
      },
      shot: {
        files: [
          'human-outlaws/assassin-throwknife1.png',
          'human-outlaws/assassin-throwknife2.png',
          'human-outlaws/assassin.png',
        ],
        durations: [250, 150, 100],
        contact: 1,
        cfg: { file: CFG_ASSASSIN, block: 'attack_anim[name=throwing knives]#0' },
        contactPick: {
          index: 1,
          note: 'Neon pick: holds the knife-throw frame. Cfg time 0 lands on the recovery still after projectile flight.',
        },
      },
      hurt: {
        files: [
          'human-outlaws/assassin-defend-1.png',
          'human-outlaws/assassin-defend-2.png',
          'human-outlaws/assassin-defend-1.png',
        ],
        durations: [1, 250, 1],
        cfg: { file: CFG_ASSASSIN, block: 'defend#0' },
      },
    },
    accent: {
      kind: 'team',
      overrides: { '#55002a': 1, '#690039': 2, '#9e005d': 3, '#d6007f': 4, '#ef5ba1': 5 },
    },
    draw: WESNOTH_DRAW,
  },
  {
    id: 'hunter-assassin-female',
    role: 'hunter',
    source: 'wesnoth-7284df50',
    footprint: { w: 1, h: 1 },
    anchor: { x: 36, y: 36 },
    still: 'human-outlaws/assassin+female.png',
    clips: {
      idle: {
        files: ['human-outlaws/assassin+female.png'],
        durations: [1000],
        cfg: { file: CFG_ASSASSIN, block: 'female.image' },
      },
      slash: {
        files: [
          'human-outlaws/assassin+female.png',
          'human-outlaws/assassin+female-melee-1-1.png',
          'human-outlaws/assassin+female-melee-1-2.png',
          'human-outlaws/assassin+female.png',
        ],
        durations: [25, 100, 250, 50],
        contact: 2,
        cfg: { file: CFG_ASSASSIN, block: 'female/attack_anim[name=dagger]#1' },
      },
      thrust: {
        files: [
          'human-outlaws/assassin+female.png',
          'human-outlaws/assassin+female-melee-2-1.png',
          'human-outlaws/assassin+female-melee-2-2.png',
          'human-outlaws/assassin+female.png',
        ],
        durations: [25, 100, 250, 50],
        contact: 2,
        cfg: { file: CFG_ASSASSIN, block: 'female/attack_anim[name=dagger]#0' },
      },
      shot: {
        files: [
          'human-outlaws/assassin+female-throwknife1.png',
          'human-outlaws/assassin+female-throwknife2.png',
          'human-outlaws/assassin+female.png',
        ],
        durations: [250, 150, 100],
        contact: 1,
        cfg: { file: CFG_ASSASSIN, block: 'female/attack_anim[name=throwing knives]#0' },
        contactPick: {
          index: 1,
          note: 'Neon pick: holds the knife-throw frame. Cfg time 0 lands on the recovery still after projectile flight.',
        },
      },
      hurt: {
        files: [
          'human-outlaws/assassin+female-defend-1.png',
          'human-outlaws/assassin+female-defend-2.png',
          'human-outlaws/assassin+female-defend-1.png',
        ],
        durations: [1, 250, 1],
        cfg: { file: CFG_ASSASSIN, block: 'female/defend#0' },
      },
    },
    accent: {
      kind: 'team',
      overrides: { '#55002a': 1, '#690039': 2, '#9e005d': 3, '#d6007f': 4, '#ef5ba1': 5 },
    },
    draw: WESNOTH_DRAW,
  },
  {
    id: 'hunter-huntsman',
    role: 'hunter',
    source: 'wesnoth-7284df50',
    footprint: { w: 1, h: 1 },
    anchor: { x: 36, y: 36 },
    still: 'human-outlaws/huntsman.png',
    clips: {
      idle: {
        files: ['human-outlaws/huntsman.png'],
        durations: [1000],
        cfg: { file: CFG_HUNTSMAN, block: 'unit_type.image' },
      },
      shot: {
        files: [
          'human-outlaws/huntsman-bow.png',
          'human-outlaws/huntsman-attack1.png',
          'human-outlaws/huntsman-attack2.png',
          'human-outlaws/huntsman-attack3.png',
          'human-outlaws/huntsman-bow.png',
        ],
        durations: [75, 75, 150, 100, 100],
        contact: 2,
        cfg: { file: CFG_HUNTSMAN, block: 'attack_anim[name=bow]#0' },
        contactPick: {
          index: 2,
          note: 'Neon pick: holds the bow release frame. Cfg time 0 lands on the recovery still after arrow flight.',
        },
      },
      slash: {
        files: [
          'human-outlaws/huntsman.png',
          'human-outlaws/huntsman-attack-melee.png',
          'human-outlaws/huntsman.png',
        ],
        durations: [50, 250, 50],
        contact: 1,
        cfg: { file: CFG_HUNTSMAN, block: 'attack_anim[name=dagger]#0' },
      },
      hurt: {
        files: [
          'human-outlaws/huntsman.png',
          'human-outlaws/huntsman-defend.png',
          'human-outlaws/huntsman.png',
        ],
        durations: [1, 250, 1],
        cfg: { file: CFG_HUNTSMAN, block: 'defend[range=melee]#0' },
      },
    },
    accent: {
      kind: 'team',
      overrides: { '#55002a': 1, '#9e005d': 2, '#d6007f': 4, '#ef5ba1': 5 },
    },
    draw: WESNOTH_DRAW,
  },
  {
    id: 'hunter-adept',
    role: 'hunter',
    source: 'wesnoth-7284df50',
    footprint: { w: 1, h: 1 },
    anchor: { x: 36, y: 36 },
    still: 'undead-necromancers/adept.png',
    clips: {
      idle: {
        files: ADEPT_IDLE_LONG_FILES,
        durations: ADEPT_IDLE_LONG_DURS,
        cfg: { file: CFG_ADEPT, block: 'idle_anim#0' },
      },
      cast: {
        files: [
          'undead-necromancers/adept.png',
          'undead-necromancers/adept-magic-1.png',
          'undead-necromancers/adept-magic-2.png',
          'undead-necromancers/adept-magic-3.png',
          'undead-necromancers/adept-magic-3.png',
          'undead-necromancers/adept-magic-2.png',
          'undead-necromancers/adept-magic-1.png',
          'undead-necromancers/adept.png',
        ],
        durations: [25, 35, 75, 15, 300, 50, 50, 60],
        contact: 4,
        cfg: { file: CFG_ADEPT, block: 'attack_anim[name=chill wave]#0' },
        contactPick: {
          index: 4,
          note: 'Neon pick: holds the 300 ms cast peak frame, which ends at cfg time 0 and matches hunter-adept-female.',
        },
      },
      hurt: {
        files: [
          'undead-necromancers/adept-defend-1.png',
          'undead-necromancers/adept-defend-2.png',
          'undead-necromancers/adept-defend-1.png',
        ],
        durations: [1, 250, 1],
        cfg: { file: CFG_ADEPT, block: 'defend#0' },
      },
      down: {
        files: [
          'undead-necromancers/adept-die1.png',
          'undead-necromancers/adept-die2.png',
          'undead-necromancers/adept-die3.png',
          'undead-necromancers/adept-die4.png',
          'undead-necromancers/adept-die5.png',
          'undead-necromancers/adept-die6.png',
          'undead-necromancers/adept-die7.png',
          'undead-necromancers/adept-die8.png',
        ],
        durations: [100, 100, 100, 100, 120, 120, 140, 120],
        cfg: { file: CFG_ADEPT, block: 'death#0' },
      },
    },
    accent: {
      kind: 'team',
      overrides: { '#3f0016': 0, '#55002a': 1, '#9e005d': 3, '#d6007f': 4, '#ef5ba1': 5 },
    },
    draw: WESNOTH_DRAW,
    notes: 'Uses whole cfg adept-idle-long (21 frames, CC BY-SA 4.0) because adept-idle-10 exceeds box bottom (+14 px below feet).',
  },
  {
    id: 'hunter-adept-female',
    role: 'hunter',
    source: 'wesnoth-7284df50',
    footprint: { w: 1, h: 1 },
    anchor: { x: 36, y: 36 },
    still: 'undead-necromancers/adept+female.png',
    clips: {
      idle: {
        files: ['undead-necromancers/adept+female.png'],
        durations: [150],
        cfg: { file: CFG_ADEPT, block: 'female/idle_anim#0' },
      },
      cast: {
        files: [
          'undead-necromancers/adept+female.png',
          'undead-necromancers/adept+female-magic-1.png',
          'undead-necromancers/adept+female-magic-2.png',
          'undead-necromancers/adept+female-magic-3.png',
          'undead-necromancers/adept+female-magic-3.png',
          'undead-necromancers/adept+female-magic-2.png',
          'undead-necromancers/adept+female-magic-1.png',
          'undead-necromancers/adept+female.png',
        ],
        durations: [25, 35, 75, 20, 300, 50, 50, 60],
        contact: 4,
        cfg: { file: CFG_ADEPT, block: 'female/attack_anim[name=chill wave]#0' },
      },
      hurt: {
        files: [
          'undead-necromancers/adept+female-defend-1.png',
          'undead-necromancers/adept+female-defend-2.png',
          'undead-necromancers/adept+female-defend-1.png',
        ],
        durations: [1, 250, 1],
        cfg: { file: CFG_ADEPT, block: 'female/defend#0' },
      },
    },
    accent: {
      kind: 'team',
      overrides: { '#3f0016': 0, '#55002a': 1, '#9e005d': 3, '#d6007f': 4, '#ef5ba1': 5 },
    },
    draw: WESNOTH_DRAW,
    notes: 'Feel pick (Neon r23): down clip omitted because upstream [female] inherits male adept-die1..8 frames.',
  },
  {
    id: 'hunter-necromancer',
    role: 'hunter',
    source: 'wesnoth-7284df50',
    footprint: { w: 1, h: 1 },
    anchor: { x: 36, y: 36 },
    still: 'undead-necromancers/necromancer.png',
    clips: {
      idle: {
        files: ['undead-necromancers/necromancer.png'],
        durations: [1000],
        cfg: { file: CFG_NECROMANCER, block: 'unit_type.image' },
      },
      cast: {
        files: [
          'undead-necromancers/necromancer-magic-1.png',
          'undead-necromancers/necromancer-magic-2.png',
          'undead-necromancers/necromancer-magic-3.png',
          'undead-necromancers/necromancer-magic-2.png',
          'undead-necromancers/necromancer-magic-1.png',
        ],
        durations: [75, 75, 350, 50, 50],
        contact: 2,
        cfg: { file: CFG_NECROMANCER, block: 'attack_anim[name=chill wave]#0' },
      },
      cleave: {
        files: [
          'undead-necromancers/necromancer.png',
          'undead-necromancers/necromancer-attack-staff-1.png',
          'undead-necromancers/necromancer-attack-staff-2.png',
          'undead-necromancers/necromancer-magic-1.png',
          'undead-necromancers/necromancer.png',
        ],
        durations: [50, 100, 200, 75, 75],
        contact: 2,
        cfg: { file: CFG_NECROMANCER, block: 'attack_anim[name=plague staff]#0' },
      },
      hurt: {
        files: [
          'undead-necromancers/necromancer.png',
          'undead-necromancers/necromancer-defend.png',
          'undead-necromancers/necromancer.png',
        ],
        durations: [1, 250, 1],
        cfg: { file: CFG_NECROMANCER, block: 'defend#0' },
      },
    },
    accent: {
      kind: 'team',
      overrides: { '#3f0016': 0, '#55002a': 1, '#9e005d': 3, '#d6007f': 4, '#ef5ba1': 5 },
    },
    draw: WESNOTH_DRAW,
  },
  {
    id: 'hunter-necromancer-female',
    role: 'hunter',
    source: 'wesnoth-7284df50',
    footprint: { w: 1, h: 1 },
    anchor: { x: 36, y: 36 },
    still: 'undead-necromancers/necromancer+female.png',
    clips: {
      idle: {
        files: ['undead-necromancers/necromancer+female.png'],
        durations: [1000],
        cfg: { file: CFG_NECROMANCER, block: 'female.image' },
      },
      cast: {
        files: [
          'undead-necromancers/necromancer+female-magic-1.png',
          'undead-necromancers/necromancer+female-magic-2.png',
          'undead-necromancers/necromancer+female-magic-3.png',
          'undead-necromancers/necromancer+female-magic-2.png',
          'undead-necromancers/necromancer+female-magic-1.png',
        ],
        durations: [75, 75, 350, 50, 50],
        contact: 2,
        cfg: { file: CFG_NECROMANCER, block: 'female/attack_anim[name=chill wave]#0' },
      },
      cleave: {
        files: [
          'undead-necromancers/necromancer+female.png',
          'undead-necromancers/necromancer+female-attack-staff-1.png',
          'undead-necromancers/necromancer+female-attack-staff-2.png',
          'undead-necromancers/necromancer+female-magic-1.png',
          'undead-necromancers/necromancer+female.png',
        ],
        durations: [50, 100, 200, 75, 75],
        contact: 2,
        cfg: { file: CFG_NECROMANCER, block: 'female/attack_anim[name=plague staff]#0' },
      },
      hurt: {
        files: [
          'undead-necromancers/necromancer+female.png',
          'undead-necromancers/necromancer+female-defend.png',
          'undead-necromancers/necromancer+female.png',
        ],
        durations: [1, 250, 1],
        cfg: { file: CFG_NECROMANCER, block: 'female/defend#0' },
      },
    },
    accent: {
      kind: 'team',
      overrides: { '#3f0016': 0, '#55002a': 1, '#9e005d': 3, '#d6007f': 4, '#ef5ba1': 5 },
    },
    draw: WESNOTH_DRAW,
  },
  {
    id: 'hunter-shocktrooper',
    role: 'hunter',
    source: 'wesnoth-7284df50',
    footprint: { w: 1, h: 1 },
    anchor: { x: 36, y: 36 },
    still: 'human-loyalists/shocktrooper.png',
    clips: {
      idle: {
        files: ['human-loyalists/shocktrooper.png'],
        durations: [1000],
        cfg: { file: CFG_SHOCKTROOPER, block: 'unit_type.image' },
      },
      cleave: {
        files: [
          'human-loyalists/shocktrooper-attack-1.png',
          'human-loyalists/shocktrooper-attack-2.png',
          'human-loyalists/shocktrooper-attack-3.png',
          'human-loyalists/shocktrooper-attack-4.png',
          'human-loyalists/shocktrooper-attack-5.png',
          'human-loyalists/shocktrooper-attack-6.png',
        ],
        durations: [85, 100, 125, 50, 50, 50],
        contact: 2,
        cfg: { file: CFG_SHOCKTROOPER, block: 'attack_anim[name=flail]#0' },
      },
      hurt: {
        files: [
          'human-loyalists/shocktrooper-defend-2.png',
          'human-loyalists/shocktrooper-defend-1.png',
          'human-loyalists/shocktrooper-defend-2.png',
        ],
        durations: [1, 250, 1],
        cfg: { file: CFG_SHOCKTROOPER, block: 'defend#0' },
      },
    },
    accent: {
      kind: 'team',
      overrides: { '#3f0016': 0, '#690039': 1, '#9e005d': 3, '#d6007f': 4, '#ef5ba1': 5 },
    },
    draw: WESNOTH_DRAW,
  },

  // ---- 7 Enemies (5 Wesnoth + 2 DCSS) ----
  {
    id: 'enemy-nightgaunt',
    role: 'enemy',
    source: 'wesnoth-7284df50',
    footprint: { w: 1, h: 1 },
    anchor: { x: 36, y: 36 },
    still: 'undead-spirit/nightgaunt.png',
    clips: {
      idle: {
        files: [
          'undead-spirit/nightgaunt-standing-s-3.png',
          'undead-spirit/nightgaunt-standing-s-2.png',
          'undead-spirit/nightgaunt-standing-s-1.png',
          'undead-spirit/nightgaunt-standing-s-2.png',
          'undead-spirit/nightgaunt-standing-s-3.png',
          'undead-spirit/nightgaunt-standing-s-2.png',
          'undead-spirit/nightgaunt-standing-s-1.png',
          'undead-spirit/nightgaunt-standing-s-2.png',
        ],
        durations: [450, 350, 500, 300, 450, 350, 500, 300],
        cfg: { file: CFG_NIGHTGAUNT, block: 'standing_anim#0:ghost_frame' },
      },
      move: {
        files: [
          'undead-spirit/nightgaunt-standing-s-1.png',
          'undead-spirit/nightgaunt-standing-s-2.png',
          'undead-spirit/nightgaunt-standing-s-3.png',
          'undead-spirit/nightgaunt-standing-s-2.png',
          'undead-spirit/nightgaunt-standing-s-1.png',
          'undead-spirit/nightgaunt-standing-s-2.png',
          'undead-spirit/nightgaunt-standing-s-3.png',
          'undead-spirit/nightgaunt-standing-s-2.png',
        ],
        durations: [500, 500, 500, 500, 500, 500, 500, 500],
        cfg: { file: CFG_NIGHTGAUNT, block: 'movement_anim#0' },
      },
      slash: {
        files: [
          'undead-spirit/nightgaunt-attack-1.png',
          'undead-spirit/nightgaunt-attack-2.png',
          'undead-spirit/nightgaunt-attack-3a.png',
          'undead-spirit/nightgaunt-attack-4a.png',
          'undead-spirit/nightgaunt.png',
        ],
        durations: [200, 200, 200, 125, 25],
        contact: 2,
        cfg: { file: CFG_NIGHTGAUNT, block: 'attack_anim[name=claws]#0:if#0' },
      },
      thrust: {
        files: [
          'undead-spirit/nightgaunt-attack-1.png',
          'undead-spirit/nightgaunt-attack-2.png',
          'undead-spirit/nightgaunt-attack-3b.png',
          'undead-spirit/nightgaunt-attack-4b.png',
          'undead-spirit/nightgaunt.png',
        ],
        durations: [200, 200, 200, 125, 25],
        contact: 2,
        cfg: { file: CFG_NIGHTGAUNT, block: 'attack_anim[name=claws]#0:else#0' },
      },
      hurt: {
        files: [
          'undead-spirit/nightgaunt-defend-1.png',
          'undead-spirit/nightgaunt-defend-2.png',
          'undead-spirit/nightgaunt-defend-1.png',
        ],
        durations: [1, 250, 1],
        cfg: { file: CFG_NIGHTGAUNT, block: 'defend#0' },
      },
    },
    accent: {
      kind: 'enemy-ramp',
      ramp: 'blood-crimson',
      overrides: { '#55002a': 1, '#9e005d': 3 },
    },
    draw: WESNOTH_DRAW,
  },
  {
    id: 'enemy-igris',
    role: 'enemy',
    source: 'wesnoth-7284df50',
    footprint: { w: 1, h: 1 },
    anchor: { x: 36, y: 36 },
    still: 'undead-skeletal/deathknight.png',
    clips: {
      idle: {
        files: ['undead-skeletal/deathknight.png'],
        durations: [1000],
        cfg: { file: CFG_DEATH_KNIGHT, block: 'unit_type.image' },
      },
      cleave: {
        files: [
          'undead-skeletal/deathknight.png',
          'undead-skeletal/deathknight-melee-attack-1.png',
          'undead-skeletal/deathknight-melee-attack-2.png',
          'undead-skeletal/deathknight-melee-attack-3.png',
          'undead-skeletal/deathknight-melee-attack-4.png',
          'undead-skeletal/deathknight-melee-attack-5.png',
          'undead-skeletal/deathknight-melee-attack-6.png',
          'undead-skeletal/deathknight.png',
        ],
        durations: [50, 50, 100, 75, 100, 50, 75, 75],
        contact: 4,
        cfg: { file: CFG_DEATH_KNIGHT, block: 'attack_anim[name=battle axe]#0' },
      },
      shot: {
        files: [
          'undead-skeletal/deathknight-crossbow.png',
          'undead-skeletal/deathknight-crossbow-attack1.png',
          'undead-skeletal/deathknight-crossbow-attack2.png',
        ],
        durations: [100, 150, 150],
        contact: 1,
        cfg: { file: CFG_DEATH_KNIGHT, block: 'attack_anim[name=crossbow]#0' },
        contactPick: {
          index: 1,
          note: 'Neon pick: holds the crossbow fire frame. The cfg clip ends at time 0 after bolt flight.',
        },
      },
      hurt: {
        files: [
          'undead-skeletal/deathknight-defend-1.png',
          'undead-skeletal/deathknight-defend-2.png',
          'undead-skeletal/deathknight-defend-1.png',
        ],
        durations: [1, 250, 1],
        cfg: { file: CFG_DEATH_KNIGHT, block: 'defend[range=melee]#0' },
      },
    },
    accent: {
      kind: 'enemy-ramp',
      ramp: 'blood-crimson',
      overrides: {
        '#55002a': 0,
        '#7b0045': 1,
        '#9e005d': 2,
        '#d6007f': 3,
        '#ec008c': 3,
        '#ef5ba1': 4,
        '#f8c1d9': 5,
      },
    },
    draw: WESNOTH_DRAW,
  },
  {
    id: 'enemy-demon-knight',
    role: 'enemy',
    source: 'wesnoth-7284df50',
    footprint: { w: 1, h: 1 },
    anchor: { x: 36, y: 36 },
    still: 'human-loyalists/siegetrooper.png',
    clips: {
      idle: {
        files: ['human-loyalists/siegetrooper.png'],
        durations: [1000],
        cfg: { file: CFG_IRON_MAULER, block: 'unit_type.image' },
      },
      cleave: {
        files: [
          'human-loyalists/siegetrooper-attack-1.png',
          'human-loyalists/siegetrooper-attack-2.png',
          'human-loyalists/siegetrooper-attack-3.png',
          'human-loyalists/siegetrooper-attack-4.png',
          'human-loyalists/siegetrooper-attack-5.png',
          'human-loyalists/siegetrooper-attack-6.png',
        ],
        durations: [85, 100, 125, 50, 50, 50],
        contact: 2,
        cfg: { file: CFG_IRON_MAULER, block: 'attack_anim[name=flail]#0' },
      },
      hurt: {
        files: [
          'human-loyalists/siegetrooper-defend-2.png',
          'human-loyalists/siegetrooper-defend-1.png',
          'human-loyalists/siegetrooper-defend-2.png',
        ],
        durations: [1, 250, 1],
        cfg: { file: CFG_IRON_MAULER, block: 'defend#0' },
      },
    },
    accent: {
      kind: 'enemy-ramp',
      ramp: 'blood-crimson',
      overrides: { '#690039': 1, '#9e005d': 2, '#d6007f': 4, '#ef5ba1': 5 },
    },
    draw: WESNOTH_DRAW,
  },
  {
    id: 'enemy-giant',
    role: 'enemy',
    source: 'wesnoth-7284df50',
    footprint: { w: 2, h: 2 },
    anchor: { x: 41, y: 41 },
    still: 'trolls/great-troll.png',
    clips: {
      idle: {
        files: ['trolls/great-troll.png'],
        durations: [1000],
        cfg: { file: CFG_GREAT_TROLL, block: 'unit_type.image' },
      },
      cleave: {
        files: [
          'trolls/great-troll.png',
          'trolls/great-troll-attack-1.png',
          'trolls/great-troll-attack-2.png',
          'trolls/great-troll-attack-3.png',
          'trolls/great-troll-attack-4.png',
          'trolls/great-troll-attack-5.png',
          'trolls/great-troll-attack-1.png',
        ],
        durations: [25, 80, 75, 70, 80, 210, 60],
        contact: 4,
        cfg: { file: CFG_GREAT_TROLL, block: 'attack_anim[name=hammer]#0' },
      },
      hurt: {
        files: [
          'trolls/great-troll-defend1.png',
          'trolls/great-troll-defend2.png',
          'trolls/great-troll-defend1.png',
        ],
        durations: [1, 250, 1],
        cfg: { file: CFG_GREAT_TROLL, block: 'defend#0' },
      },
    },
    accent: {
      kind: 'enemy-ramp',
      ramp: 'charred-ash',
      overrides: { '#55002a': 1, '#9e005d': 2, '#d6007f': 4, '#ef5ba1': 5 },
    },
    draw: WESNOTH_DRAW,
  },
  {
    id: 'enemy-kamish',
    role: 'enemy',
    source: 'wesnoth-7284df50',
    footprint: { w: 3, h: 3 },
    anchor: { x: 74, y: 99 },
    cfgOffset: { dx: 2, y: -22 },
    still: 'monsters/skeletal-dragon/skeletal-dragon.png',
    clips: {
      idle: {
        files: [
          'monsters/skeletal-dragon/skeletal-dragon.png',
          'monsters/skeletal-dragon/skeletal-dragon-s1.png',
          'monsters/skeletal-dragon/skeletal-dragon-s2.png',
          'monsters/skeletal-dragon/skeletal-dragon-s3.png',
          'monsters/skeletal-dragon/skeletal-dragon-s1.png',
          'monsters/skeletal-dragon/skeletal-dragon.png',
          'monsters/skeletal-dragon/skeletal-dragon-s0.png',
          'monsters/skeletal-dragon/skeletal-dragon-s01.png',
          'monsters/skeletal-dragon/skeletal-dragon-s0.png',
        ],
        durations: [700, 400, 800, 400, 250, 350, 600, 900, 400],
        cfg: { file: CFG_SKELETAL_DRAGON, block: 'standing_anim#1' },
      },
      hurt: {
        files: [
          'monsters/skeletal-dragon/skeletal-dragon-defend1.png',
          'monsters/skeletal-dragon/skeletal-dragon-defend2.png',
          'monsters/skeletal-dragon/skeletal-dragon-defend1.png',
        ],
        durations: [1, 250, 1],
        cfg: { file: CFG_SKELETAL_DRAGON, block: 'defend#0' },
      },
    },
    accent: { kind: 'none' },
    draw: WESNOTH_DRAW,
    notes: '3x3 footprint under Reading B box. No row-153 trim needed. Attacks use motion.along lunge.',
  },
  {
    id: 'enemy-flayed-ghost',
    role: 'enemy',
    source: 'dcss-6c740408',
    footprint: { w: 1, h: 1 },
    anchor: { x: 16, y: 16 },
    still: 'undead/flayed_ghost.png',
    clips: {
      idle: { files: ['undead/flayed_ghost.png'], durations: [1000] },
    },
    accent: { kind: 'none' },
    draw: DCSS_DRAW,
  },
  {
    id: 'enemy-beru',
    role: 'enemy',
    source: 'dcss-6c740408',
    footprint: { w: 1, h: 1 },
    anchor: { x: 16, y: 16 },
    still: 'nonliving/shadows/shadow_formicid.png',
    clips: {
      idle: { files: ['nonliving/shadows/shadow_formicid.png'], durations: [1000] },
    },
    accent: { kind: 'none' },
    draw: DCSS_DRAW,
  },
];

async function resolveUpstreamSourceFile(
  refsRoot: string,
  source: SpritePngSourceId,
  relPath: string,
): Promise<string> {
  if (source === 'dcss-6c740408') {
    const p = join(refsRoot, 'look-wide/dcss', relPath);
    if (!(await Bun.file(p).exists())) throw new Error(`Missing DCSS upstream file: ${p}`);
    return p;
  }
  const candidates = [
    join(refsRoot, 'look-wide/frames-r21/data/core/images/units', relPath),
    join(refsRoot, 'look-wide/frames-r15/units', relPath),
    join(refsRoot, 'look-wide/wesnoth', relPath),
  ];
  for (const c of candidates) {
    if (await Bun.file(c).exists()) return c;
  }
  throw new Error(`Missing Wesnoth upstream file '${relPath}' in frames-r21 / frames-r15 / wesnoth`);
}

function toUpstreamPath(source: SpritePngSourceId, relPath: string): string {
  return source === 'wesnoth-7284df50'
    ? `data/core/images/units/${relPath}`
    : `crawl-ref/source/rltiles/mon/${relPath}`;
}

function toPublicPath(source: SpritePngSourceId, upstreamPath: string): string {
  return `sprites/${source}/${upstreamPath}`;
}

/** Parses `TILES_UNDER_UNKNOWN_LICENSE.md` into a sorted, unique list of excluded `.png` basenames. */
export function parseDcssUnknownBasenames(markdown: string): readonly string[] {
  const names = new Set<string>();
  for (const rawLine of markdown.split(/\r?\n/)) {
    const m = rawLine.match(/^\s*-\s+([^\s#]+\.png)\s*$/);
    if (!m) continue;
    names.add(baseName(m[1]!));
  }
  return [...names].sort();
}

/** Loads the committed upstream DCSS unknown-license basename set directly from `docs/sprites/upstream/` (L11). */
export function loadDcssUnknownSet(path: string = DCSS_UNKNOWN_LICENSE_PATH): ReadonlySet<string> {
  return new Set(parseDcssUnknownBasenames(readFileSync(path, 'utf8')));
}

type BuiltProvenance = {
  readonly source: SpritePngSourceId;
  readonly repo: string;
  readonly commit: string;
  readonly upstreamPath: string;
  readonly publicPath: string;
  readonly sha256: string;
  readonly carrier: 'eXIf' | 'tEXt' | 'none';
  readonly artist: string;
  readonly notice: string;
  readonly license: 'GNU GPL v2+' | 'CC BY-SA 4.0' | 'GPL-2.0-or-later';
  readonly embeddedDate: string | null;
  readonly drawEffects: string;
  readonly importDate: string;
  readonly docs: readonly string[];
};

type BuiltNotice = {
  readonly publicPath: string;
  readonly sha256: string;
};

function drawEffectsFor(spec: FigureSpec): string {
  const parts: string[] = [];
  if (spec.accent.kind === 'team' || spec.accent.kind === 'enemy-ramp') {
    parts.push('team colors replaced');
  }
  if (spec.draw.wesnothShadow === 'drop') {
    parts.push('ground shadow removed');
  }
  if (spec.draw.alpha === 'cut128') {
    parts.push('alpha cut at 128');
  }
  if (spec.draw.scale !== 1) {
    parts.push(`scaled ${spec.draw.scale}x`);
  }
  if (parts.length === 0) return 'file unchanged, and may be mirrored';
  const joined = parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
  return `file unchanged, drawn with ${joined}, and may be mirrored`;
}

function renderPngProvenanceTs(rows: readonly BuiltProvenance[], notices: readonly BuiltNotice[]): string {
  const lines = [
    '// png-provenance.ts: per-file provenance, served notice hashes, and generated credits formatter for PNG sprites.',
    '// Generated by scripts/sprite-png.ts. Pure core module (no DOM, no fs, no module-level let).',
    '// Credits are never pixels (Rule 1). Each file keeps its exact upstream license (Fable r18 #6).',
    "import type { SpritePngSourceId } from './types.ts';",
    '',
    '/** Permitted licenses for unchanged upstream PNG sprite files (Fable r18 #6; never relicensed). */',
    "export const PNG_ALLOWED_LICENSES = ['GNU GPL v2+', 'CC BY-SA 4.0', 'GPL-2.0-or-later'] as const;",
    '',
    '/** One permitted upstream license string for a PNG-backed sprite file. */',
    'export type SpritePngLicense = (typeof PNG_ALLOWED_LICENSES)[number];',
    '',
    '/** Official license reference URL for each permitted PNG sprite license. */',
    'export const PNG_LICENSE_URLS: Readonly<Record<SpritePngLicense, string>> = {',
    "  'GNU GPL v2+': 'https://www.gnu.org/licenses/old-licenses/gpl-2.0.html',",
    "  'CC BY-SA 4.0': 'https://creativecommons.org/licenses/by-sa/4.0/',",
    "  'GPL-2.0-or-later': 'https://www.gnu.org/licenses/old-licenses/gpl-2.0.html',",
    '};',
    '',
    '/** Provenance record for one unchanged upstream PNG file shipped under `public/sprites/`. */',
    'export type SpritePngProvenanceRow = {',
    '  readonly source: SpritePngSourceId;',
    '  readonly repo: string;',
    '  readonly commit: string;',
    '  readonly upstreamPath: string;',
    '  readonly publicPath: string;',
    '  readonly sha256: string;',
    "  readonly carrier: 'eXIf' | 'tEXt' | 'none';",
    '  readonly artist: string;',
    '  readonly notice: string;',
    '  readonly license: SpritePngLicense;',
    '  readonly embeddedDate: string | null;',
    '  readonly drawEffects: string;',
    '  readonly importDate: string;',
    '  readonly docs: readonly string[];',
    '};',
    '',
    '/** Provenance record for one served notice or license file shipped under `public/sprites/`. */',
    'export type SpritePngNoticeRow = {',
    '  readonly publicPath: string;',
    '  readonly sha256: string;',
    '};',
    '',
    '/** One provenance row per served notice or license file under `public/sprites/`, sorted by `publicPath`. */',
    'export const PNG_NOTICES: readonly SpritePngNoticeRow[] = [',
    ...notices.map(
      n => `  {\n    publicPath: ${JSON.stringify(n.publicPath)},\n    sha256: ${JSON.stringify(n.sha256)},\n  },`,
    ),
    '];',
    '',
    '/** One provenance row per upstream PNG file under `public/sprites/`, sorted by `publicPath`. */',
    'export const PNG_PROVENANCE: readonly SpritePngProvenanceRow[] = [',
    ...rows.map(
      r =>
        `  {\n` +
        `    source: ${JSON.stringify(r.source)},\n` +
        `    repo: ${JSON.stringify(r.repo)},\n` +
        `    commit: ${JSON.stringify(r.commit)},\n` +
        `    upstreamPath: ${JSON.stringify(r.upstreamPath)},\n` +
        `    publicPath: ${JSON.stringify(r.publicPath)},\n` +
        `    sha256: ${JSON.stringify(r.sha256)},\n` +
        `    carrier: ${JSON.stringify(r.carrier)},\n` +
        `    artist: ${JSON.stringify(r.artist)},\n` +
        `    notice: ${JSON.stringify(r.notice)},\n` +
        `    license: ${JSON.stringify(r.license)},\n` +
        `    embeddedDate: ${JSON.stringify(r.embeddedDate)},\n` +
        `    drawEffects: ${JSON.stringify(r.drawEffects)},\n` +
        `    importDate: ${JSON.stringify(r.importDate)},\n` +
        `    docs: ${JSON.stringify(r.docs)},\n` +
        `  },`,
    ),
    '];',
    '',
    '/** Formats the deterministic plain-text `public/sprites/CREDITS.txt` file from provenance rows. */',
    'export function formatPngCredits(rows: readonly SpritePngProvenanceRow[]): string {',
    '  const out: string[] = [',
    "    'THE HUNTER SYSTEM: UPSTREAM SPRITE CREDITS',",
    "    'Generated from src/core/registry/sprites/png-provenance.ts. Do not edit by hand.',",
    "    'Every PNG under public/sprites/ is an unchanged upstream file. Each keeps its own upstream license.',",
    "    'License texts beside this file: licenses/GPL-2.0.txt and licenses/CC-BY-SA-4.0.txt.',",
    "    'Upstream notices beside this file: wesnoth-7284df50/copyright, dcss-6c740408/LICENSE, and crawl-tiles-a6ea1655/ARTISTS.md.',",
    "    '',",
    '  ];',
    '  for (const row of rows) {',
    '    const upstreamUrl = `${row.repo}/blob/${row.commit}/${row.upstreamPath}`;',
    '    const licenseUrl = PNG_LICENSE_URLS[row.license];',
    '    out.push(',
    '      `${row.publicPath} | artist: ${row.artist} | license: ${row.license} (${licenseUrl}) | upstream: ${upstreamUrl} | changes: ${row.drawEffects}`,',
    '    );',
    '  }',
    "  return `${out.join('\\n')}\\n`;",
    '}',
    '',
  ];
  return lines.join('\n');
}

function renderPngManifestTs(docs: readonly SpritePngDoc[]): string {
  const hunters = docs.filter(d => d.role === 'hunter');
  const enemies = docs.filter(d => d.role === 'enemy');
  const lines = [
    '// png-manifest.ts: manifest of the 15 PNG-backed dark/horror sprite documents (8 hunters + 7 enemies),',
    '// plus hunter wardrobe, 36-class defaults, 34-seed table, and 16-type table (Fable r18 / Neon r23).',
    '// Generated by scripts/sprite-png.ts. Pure core module.',
    "import type { ClassName } from '../jobs.ts';",
    "import type { MonsterType } from '../monster-types.ts';",
    "import type { SpritePngDoc } from './types.ts';",
    '',
    '/** All 8 PNG-backed dark/horror hunter body documents (1x1 footprint, scale 1, soft alpha, Rule 11 shadow drop). */',
    `export const PNG_HUNTER_DOCS: readonly SpritePngDoc[] = ${JSON.stringify(hunters, null, 2)};`,
    '',
    '/** All 7 PNG-backed dark/horror enemy body documents (5 Wesnoth + 2 DCSS). */',
    `export const PNG_ENEMY_DOCS: readonly SpritePngDoc[] = ${JSON.stringify(enemies, null, 2)};`,
    '',
    '/** All 15 PNG-backed sprite documents (8 hunters + 7 enemies). */',
    'export const PNG_SPRITE_DOCS: readonly SpritePngDoc[] = [...PNG_HUNTER_DOCS, ...PNG_ENEMY_DOCS];',
    '',
    '/** Lookup map from PNG sprite document id to document manifest entry. */',
    'export const PNG_SPRITE_BY_ID: Readonly<Record<string, SpritePngDoc>> = Object.fromEntries(',
    '  PNG_SPRITE_DOCS.map(doc => [doc.id, doc]),',
    ');',
    '',
    '/** Selectable hunter wardrobe ids offered by the PNG-backed dark/horror set. */',
    'export const PNG_HUNTER_WARDROBE = [',
    "  'hunter-assassin',",
    "  'hunter-assassin-female',",
    "  'hunter-huntsman',",
    "  'hunter-adept',",
    "  'hunter-adept-female',",
    "  'hunter-necromancer',",
    "  'hunter-necromancer-female',",
    "  'hunter-shocktrooper',",
    '] as const;',
    '',
    '/** One hunter wardrobe document id from the PNG-backed set. */',
    'export type PngHunterWardrobeId = (typeof PNG_HUNTER_WARDROBE)[number];',
    '',
    '/** One enemy document id from the PNG-backed set. */',
    'export const PNG_ENEMY_IDS = [',
    "  'enemy-nightgaunt',",
    "  'enemy-igris',",
    "  'enemy-demon-knight',",
    "  'enemy-giant',",
    "  'enemy-kamish',",
    "  'enemy-flayed-ghost',",
    "  'enemy-beru',",
    '] as const;',
    '',
    '/** One enemy document id from the PNG-backed set. */',
    'export type PngEnemyDocId = (typeof PNG_ENEMY_IDS)[number];',
    '',
    '/** Default 1x1 hunter body document for every built-in class (all 36 classes in jobs.ts). */',
    'export const PNG_CLASS_DEFAULTS: Readonly<Record<ClassName, PngHunterWardrobeId>> = {',
    "  // Common (6)",
    "  Fighter: 'hunter-shocktrooper',",
    "  Assassin: 'hunter-assassin',",
    "  Mage: 'hunter-adept',",
    "  Tanker: 'hunter-shocktrooper',",
    "  Healer: 'hunter-adept-female',",
    "  Ranger: 'hunter-huntsman',",
    "  // Rare (12)",
    "  Berserker: 'hunter-shocktrooper',",
    "  Runeknight: 'hunter-shocktrooper',",
    "  Nightblade: 'hunter-assassin',",
    "  Duelist: 'hunter-assassin-female',",
    "  Pyromancer: 'hunter-adept',",
    "  Artificer: 'hunter-adept-female',",
    "  Brambleguard: 'hunter-shocktrooper',",
    "  Bastion: 'hunter-shocktrooper',",
    "  Cleric: 'hunter-adept-female',",
    "  Oracle: 'hunter-necromancer-female',",
    "  Sniper: 'hunter-huntsman',",
    "  Strider: 'hunter-huntsman',",
    "  // Epic (8)",
    "  Chronokeeper: 'hunter-necromancer',",
    "  Grimreaper: 'hunter-necromancer',",
    "  Stormcaller: 'hunter-adept',",
    "  Seraph: 'hunter-adept-female',",
    "  Voidstalker: 'hunter-assassin-female',",
    "  Ironclad: 'hunter-shocktrooper',",
    "  Packlord: 'hunter-huntsman',",
    "  Soulforger: 'hunter-necromancer-female',",
    "  // Mythic (10)",
    "  Hemomancer: 'hunter-necromancer-female',",
    "  Necromancer: 'hunter-necromancer',",
    "  Starforger: 'hunter-adept',",
    "  Bladefiend: 'hunter-assassin',",
    "  Dreadnought: 'hunter-shocktrooper',",
    "  Usurper: 'hunter-assassin-female',",
    "  Dawnbringer: 'hunter-shocktrooper',",
    "  Rifthunter: 'hunter-huntsman',",
    "  Nullweaver: 'hunter-necromancer',",
    "  Godfist: 'hunter-shocktrooper',",
    '};',
    '',
    '/** Bestiary seed slug to PNG enemy document id, or `icon` when no horror sprite is locked yet (all 34 SEEDS). */',
    "export const PNG_SEED_TABLE: Readonly<Record<string, PngEnemyDocId | 'icon'>> = {",
    "  goblin: 'icon',",
    "  'goblin-shaman': 'icon',",
    "  'giant-centipede': 'icon',",
    "  'brine-goblin-scrapper': 'icon',",
    "  'harpoon-skirmisher': 'icon',",
    "  'packing-brute': 'icon',",
    "  'bone-shaman': 'icon',",
    "  'ledger-goblin-chief': 'icon',",
    "  'goblin-chief': 'icon',",
    "  usher: 'enemy-flayed-ghost',",
    "  'head-usher': 'enemy-nightgaunt',",
    "  'steel-fanged-lycan': 'icon',",
    "  hobgoblin: 'icon',",
    "  lizardman: 'icon',",
    "  kasaka: 'icon',",
    "  'stone-golem': 'icon',",
    "  'ice-elf': 'icon',",
    "  'high-orc': 'icon',",
    "  cerberus: 'icon',",
    "  'red-gate-ice-bear': 'icon',",
    "  'demon-knight': 'enemy-demon-knight',",
    "  'gate-troll': 'enemy-giant',",
    "  vulcan: 'icon',",
    "  igris: 'enemy-igris',",
    "  giant: 'enemy-giant',",
    "  'ant-soldier': 'icon',",
    "  'ant-royal-guard': 'icon',",
    "  'ashen-drake': 'icon',",
    "  beru: 'enemy-beru',",
    "  kamish: 'enemy-kamish',",
    "  baran: 'icon',",
    "  'angel-of-the-last-trumpet': 'icon',",
    "  'zaratan-the-island-that-wakes': 'icon',",
    "  'the-fourth-rider': 'enemy-nightgaunt',",
    '};',
    '',
    '/** Generic MonsterType fallback table (1x1 PNG enemy docs or `icon` per Fable r18 #7 / Rule 19). */',
    "export const PNG_TYPE_TABLE: Readonly<Record<MonsterType, PngEnemyDocId | 'icon'>> = {",
    "  beast: 'icon',",
    "  undead: 'enemy-igris',",
    "  insect: 'enemy-beru',",
    "  construct: 'icon',",
    "  demon: 'enemy-demon-knight',",
    "  spirit: 'enemy-nightgaunt',",
    "  humanoid: 'icon',",
    "  dragon: 'icon',",
    "  giant: 'icon',",
    "  plant: 'icon',",
    "  elemental: 'icon',",
    "  fey: 'icon',",
    "  aquatic: 'icon',",
    "  aberration: 'enemy-flayed-ghost',",
    "  ooze: 'icon',",
    "  celestial: 'icon',",
    '};',
    '',
  ];
  return lines.join('\n');
}

/** Syncs upstream PNGs, verbatim licences, and notices byte-for-byte and generates core data modules + `CREDITS.txt`. */
export async function syncPngSprites(refsDir?: string): Promise<{
  readonly docCount: number;
  readonly pngCount: number;
  readonly noticeCount: number;
  readonly unknownCount: number;
}> {
  const refsRoot = refsDir ?? ossRefsDir();
  if (!refsRoot) {
    throw new Error(`Set ${SPRITE_OSS_REFS_ENV} to the upstream oss-refs mirror directory before running sprite-png sync.`);
  }

  // Verify the pinned 40-hex Wesnoth SHA against campaign-r21/SHA.txt.
  const wesnothShaFile = join(refsRoot, 'campaign-r21/SHA.txt');
  const wesnothSha = readFileSync(wesnothShaFile, 'utf8').trim();
  if (wesnothSha !== WESNOTH_COMMIT) {
    throw new Error(`Wesnoth SHA mismatch: ${wesnothShaFile} has '${wesnothSha}', expected '${WESNOTH_COMMIT}'`);
  }

  // Copy verbatim license texts and pinned upstream notice/cfg files byte-for-byte into public/sprites/ and docs/sprites/.
  for (const item of UPSTREAM_DOC_COPIES) {
    const srcAbs = join(refsRoot, item.from);
    if (!(await Bun.file(srcAbs).exists())) {
      throw new Error(`Missing required upstream notice/license file: ${srcAbs}`);
    }
    const dstAbs = join(PNG_REPO_ROOT, item.to);
    mkdirSync(dirname(dstAbs), { recursive: true });
    writeFileSync(dstAbs, new Uint8Array(readFileSync(srcAbs)));
  }

  const unknownBasenames = parseDcssUnknownBasenames(readFileSync(DCSS_UNKNOWN_LICENSE_PATH, 'utf8'));
  const unknownSet = new Set(unknownBasenames);

  const builtDocs: SpritePngDoc[] = [];
  const provByPublic = new Map<
    string,
    {
      source: SpritePngSourceId;
      repo: string;
      commit: string;
      upstreamPath: string;
      publicPath: string;
      sha256: string;
      carrier: 'eXIf' | 'tEXt' | 'none';
      artist: string;
      notice: string;
      license: 'GNU GPL v2+' | 'CC BY-SA 4.0' | 'GPL-2.0-or-later';
      embeddedDate: string | null;
      effects: Set<string>;
      docs: Set<string>;
    }
  >();

  for (const spec of FIGURE_SPECS) {
    const fileIndex = new Map<string, number>();
    const files: string[] = [];
    const registerFile = async (relPath: string): Promise<number> => {
      const upstreamPath = toUpstreamPath(spec.source, relPath);
      const publicPath = toPublicPath(spec.source, upstreamPath);
      const existing = fileIndex.get(publicPath);
      if (existing !== undefined) return existing;

      const srcAbs = await resolveUpstreamSourceFile(refsRoot, spec.source, relPath);
      const dstAbs = join(PNG_REPO_ROOT, 'public', publicPath);
      mkdirSync(dirname(dstAbs), { recursive: true });
      const bytes = new Uint8Array(readFileSync(srcAbs));
      writeFileSync(dstAbs, bytes);
      const sha256 = sha256Hex(bytes);

      let carrier: 'eXIf' | 'tEXt' | 'none' = 'none';
      let artist = 'not recorded per tile';
      let notice = 'GPL-2.0-or-later';
      let license: 'GNU GPL v2+' | 'CC BY-SA 4.0' | 'GPL-2.0-or-later' = 'GPL-2.0-or-later';
      let embeddedDate: string | null = null;

      if (spec.source === 'dcss-6c740408') {
        const base = baseName(relPath);
        if (unknownSet.has(base)) {
          throw new Error(`${spec.id}: DCSS file '${base}' is on TILES_UNDER_UNKNOWN_LICENSE.md (Rule 7)`);
        }
      } else {
        const meta = readPngMetadata(bytes);
        if (!meta.artist || !meta.notice) {
          throw new Error(`${spec.id}: Wesnoth file '${relPath}' missing required eXIf/tEXt artist or notice`);
        }
        if (meta.notice !== 'GNU GPL v2+' && meta.notice !== 'CC BY-SA 4.0') {
          throw new Error(`${spec.id}: unexpected Wesnoth notice '${meta.notice}' in '${relPath}'`);
        }
        carrier = meta.carrier;
        artist = meta.artist;
        notice = meta.notice;
        license = meta.notice;
        embeddedDate = meta.embeddedDate;
      }

      const prev = provByPublic.get(publicPath);
      const effectStr = drawEffectsFor(spec);
      if (prev) {
        if (prev.sha256 !== sha256) throw new Error(`SHA-256 mismatch for shared PNG ${publicPath}`);
        prev.docs.add(spec.id);
        prev.effects.add(effectStr);
      } else {
        provByPublic.set(publicPath, {
          source: spec.source,
          repo: spec.source === 'wesnoth-7284df50' ? WESNOTH_REPO : DCSS_REPO,
          commit: spec.source === 'wesnoth-7284df50' ? WESNOTH_COMMIT : DCSS_COMMIT,
          upstreamPath,
          publicPath,
          sha256,
          carrier,
          artist,
          notice,
          license,
          embeddedDate,
          effects: new Set([effectStr]),
          docs: new Set([spec.id]),
        });
      }

      const idx = files.length;
      fileIndex.set(publicPath, idx);
      files.push(publicPath);
      return idx;
    };

    // Index 0 is always the standing still.
    await registerFile(spec.still);

    const clips: Partial<Record<SpriteClipName, SpritePngClip>> = {};
    for (const clipName of SPRITE_CLIP_NAMES) {
      const cSpec = spec.clips[clipName];
      if (!cSpec) continue;
      let startTime: number | undefined;
      if (spec.source === 'wesnoth-7284df50') {
        if (!cSpec.cfg) throw new Error(`${spec.id}.${clipName}: Wesnoth clip missing cfg { file, block } (L6)`);
        const derived = deriveWesnothClipFromCfg(cSpec.cfg);
        if (JSON.stringify(derived.files) !== JSON.stringify(cSpec.files)) {
          throw new Error(
            `${spec.id}.${clipName}: spec files ${JSON.stringify(cSpec.files)} !== cfg derived ${JSON.stringify(derived.files)}`,
          );
        }
        if (JSON.stringify(derived.durations) !== JSON.stringify(cSpec.durations)) {
          throw new Error(
            `${spec.id}.${clipName}: spec durations ${JSON.stringify(cSpec.durations)} !== cfg derived ${JSON.stringify(derived.durations)}`,
          );
        }
        startTime = derived.startTime;
      }
      const frameIndices: number[] = [];
      for (const rel of cSpec.files) frameIndices.push(await registerFile(rel));
      let contact = cSpec.contact;
      if (SPRITE_ATTACK_CLIPS.includes(clipName) && startTime !== undefined) {
        if (cSpec.contactPick) {
          contact = cSpec.contactPick.index;
        } else {
          const derivedContact = deriveClipContact(startTime, cSpec.durations);
          if (derivedContact === null) {
            throw new Error(`${spec.id}.${clipName}: time 0 does not fall inside any entry and no contactPick is set`);
          }
          contact = derivedContact;
        }
      }
      clips[clipName] = {
        frames: frameIndices,
        durations: [...cSpec.durations],
        ...(contact !== undefined ? { contact } : {}),
        ...(startTime !== undefined ? { startTime } : {}),
        ...(cSpec.cfg ? { cfg: cSpec.cfg } : {}),
        ...(cSpec.contactPick ? { contactPick: cSpec.contactPick } : {}),
      };
    }

    // Measure still and full union across all files in the standing still's columns (Rule 13, L5).
    const dropShadow = shouldDropShadowForMeasure(spec.source);
    const fileMeta: SpritePngFrameMeta[] = [];
    let stillAnchor: SpriteAnchor | null = null;
    let stillMeasure: PngFrameMeasure | null = null;
    let uMinX = Number.POSITIVE_INFINITY;
    let uMaxX = Number.NEGATIVE_INFINITY;
    let uMinY = Number.POSITIVE_INFINITY;
    let uMaxY = Number.NEGATIVE_INFINITY;

    for (let i = 0; i < files.length; i += 1) {
      const bytes = new Uint8Array(readFileSync(join(PNG_REPO_ROOT, 'public', files[i]!)));
      const decoded = await decodePngRgba(bytes);
      const hex = frameHexPoint(decoded.width, decoded.height, spec.cfgOffset);
      if (i === 0) {
        stillAnchor = hex;
        if (stillAnchor.x !== spec.anchor.x || stillAnchor.y !== spec.anchor.y) {
          throw new Error(
            `${spec.id}: spec anchor (${spec.anchor.x}, ${spec.anchor.y}) !== Rule 13 hex point (${stillAnchor.x}, ${stillAnchor.y})`,
          );
        }
      }
      const { offsetX, offsetY } = frameStillOffset(stillAnchor!, hex);
      fileMeta.push({ w: decoded.width, h: decoded.height, offsetX, offsetY });
      const m = measurePngFrame(decoded, stillAnchor!.x, dropShadow, offsetX, offsetY);
      if (!m.bounds || m.feetY === null) {
        throw new Error(`${spec.id}: frame '${files[i]}' has no pixels at alpha >= 128`);
      }
      if (i === 0) stillMeasure = m;
      if (m.bounds.minX < uMinX) uMinX = m.bounds.minX;
      if (m.bounds.maxX > uMaxX) uMaxX = m.bounds.maxX;
      if (m.bounds.minY < uMinY) uMinY = m.bounds.minY;
      if (m.bounds.maxY > uMaxY) uMaxY = m.bounds.maxY;
    }

    if (!stillMeasure || !stillMeasure.bounds || stillMeasure.feetY === null || !stillAnchor) {
      throw new Error(`${spec.id}: missing standing still measurement`);
    }

    const doc: SpritePngDoc = {
      kind: 'png',
      id: spec.id,
      role: spec.role,
      source: spec.source,
      footprint: spec.footprint,
      canvas: { w: stillMeasure.width, h: stillMeasure.height },
      anchor: stillAnchor,
      feetY: stillMeasure.feetY,
      standingReach: stillMeasure.bounds,
      fullReach: { minX: uMinX, maxX: uMaxX, minY: uMinY, maxY: uMaxY },
      files,
      fileMeta,
      clips,
      accent: spec.accent,
      draw: spec.draw,
      ...(spec.notes ? { notes: spec.notes } : {}),
    };

    await validatePngDoc(doc, p => new Uint8Array(readFileSync(join(PNG_REPO_ROOT, 'public', p))));
    builtDocs.push(doc);
  }

  const provRows: BuiltProvenance[] = [...provByPublic.values()]
    .sort((a, b) => a.publicPath.localeCompare(b.publicPath))
    .map(p => ({
      source: p.source,
      repo: p.repo,
      commit: p.commit,
      upstreamPath: p.upstreamPath,
      publicPath: p.publicPath,
      sha256: p.sha256,
      carrier: p.carrier,
      artist: p.artist,
      notice: p.notice,
      license: p.license,
      embeddedDate: p.embeddedDate,
      drawEffects: [...p.effects].sort().join('. '),
      importDate: IMPORT_DATE,
      docs: [...p.docs].sort(),
    }));

  // Generate public/sprites/CREDITS.txt using the exact same format as formatPngCredits.
  const creditLines: string[] = [
    'THE HUNTER SYSTEM: UPSTREAM SPRITE CREDITS',
    'Generated from src/core/registry/sprites/png-provenance.ts. Do not edit by hand.',
    'Every PNG under public/sprites/ is an unchanged upstream file. Each keeps its own upstream license.',
    'License texts beside this file: licenses/GPL-2.0.txt and licenses/CC-BY-SA-4.0.txt.',
    'Upstream notices beside this file: wesnoth-7284df50/copyright, dcss-6c740408/LICENSE, and crawl-tiles-a6ea1655/ARTISTS.md.',
    '',
  ];
  const licenseUrls: Record<BuiltProvenance['license'], string> = {
    'GNU GPL v2+': 'https://www.gnu.org/licenses/old-licenses/gpl-2.0.html',
    'CC BY-SA 4.0': 'https://creativecommons.org/licenses/by-sa/4.0/',
    'GPL-2.0-or-later': 'https://www.gnu.org/licenses/old-licenses/gpl-2.0.html',
  };
  for (const row of provRows) {
    const upstreamUrl = `${row.repo}/blob/${row.commit}/${row.upstreamPath}`;
    creditLines.push(
      `${row.publicPath} | artist: ${row.artist} | license: ${row.license} (${licenseUrls[row.license]}) | upstream: ${upstreamUrl} | changes: ${row.drawEffects}`,
    );
  }
  const creditsText = `${creditLines.join('\n')}\n`;
  mkdirSync(dirname(SPRITE_CREDITS_PATH), { recursive: true });
  writeFileSync(SPRITE_CREDITS_PATH, creditsText);

  const noticeRows: BuiltNotice[] = [...SERVED_SPRITE_NOTICE_PATHS]
    .sort((a, b) => a.localeCompare(b))
    .map(publicPath => {
      const bytes = new Uint8Array(readFileSync(join(PNG_REPO_ROOT, 'public', publicPath)));
      return { publicPath, sha256: sha256Hex(bytes) };
    });

  const spritesSrcDir = join(PNG_REPO_ROOT, 'src/core/registry/sprites');
  writeFileSync(join(spritesSrcDir, 'png-provenance.ts'), renderPngProvenanceTs(provRows, noticeRows));
  writeFileSync(join(spritesSrcDir, 'png-manifest.ts'), renderPngManifestTs(builtDocs));

  return {
    docCount: builtDocs.length,
    pngCount: provRows.length,
    noticeCount: noticeRows.length,
    unknownCount: unknownBasenames.length,
  };
}

if (typeof Bun !== 'undefined' && Bun.main === __filename) {
  void syncPngSprites(process.argv[2]).then(res => {
    console.log(
      `Synced ${res.docCount} PNG sprite documents (${res.pngCount} unchanged upstream PNG files, ${res.noticeCount} verbatim licence/notice files, ${res.unknownCount} DCSS unknown-licence exclusions).`,
    );
  });
}
