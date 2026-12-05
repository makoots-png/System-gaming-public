// sprite-png.ts: strict PNG decoder, Rule 3 eXIf/tEXt metadata reader, Reading B box & Rule 27 validator,
// and one-shot sync generator for PNG-backed upstream sprite documents (Fable round 18 / Neon round 23).
// Never mutates PNG bytes on disk: copies upstream PNGs byte-for-byte into public/sprites/<source>-<pin>/...
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isWesnothShadowPixel } from '../src/core/registry/sprites/palettes.ts';
import {
  SPRITE_ATTACK_CLIPS,
  SPRITE_CLIP_NAMES,
  SPRITE_FOOTPRINT_MAX,
  SPRITE_PNG_MAX_CLIP_ENTRIES,
  boundsInsideBox,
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
  type SpritePngClips,
  type SpritePngDoc,
  type SpritePngDrawOptions,
  type SpritePngFrameMeta,
  type SpritePngRole,
  type SpritePngSourceId,
} from '../src/core/registry/sprites/types.ts';

const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10] as const;
const UTF8_FATAL = new TextDecoder('utf-8', { fatal: true });
/** Repository root resolved from `scripts/sprite-png.ts`. */
export const PNG_REPO_ROOT = join(import.meta.dir, '..');
/** Public directory where unchanged upstream PNGs live. */
export const PUBLIC_SPRITES_DIR = join(PNG_REPO_ROOT, 'public/sprites');
/** Generated plain-text credits file path (kept outside `public/` because `scripts/build.ts` rejects `.txt`). */
export const SPRITE_CREDITS_PATH = join(PNG_REPO_ROOT, 'docs/sprites/CREDITS.txt');

function baseName(p: string): string {
  const clean = p.replace(/\\/g, '/');
  return clean.slice(clean.lastIndexOf('/') + 1);
}

/** Allowed upstream notices for Wesnoth PNGs (never relicensed). */
export const WESNOTH_ALLOWED_NOTICES = ['GNU GPL v2+', 'CC BY-SA 4.0'] as const;

/** Decoded 8-bit RGBA image returned by `decodePngRgba`. */
export type DecodedPng = {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
};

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

async function zlibInflate(input: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate');
  const writer = ds.writable.getWriter();
  await writer.write(new Uint8Array(input));
  await writer.close();
  const buf = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(buf);
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

function unfilterScanlines(raw: Uint8Array, height: number, stride: number, bpp: number): Uint8Array {
  const out = new Uint8Array(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)] ?? 0;
    const srcRow = y * (stride + 1) + 1;
    const dstRow = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const v = raw[srcRow + x] ?? 0;
      const a = x >= bpp ? (out[dstRow + x - bpp] ?? 0) : 0;
      const b = y > 0 ? (out[dstRow - stride + x] ?? 0) : 0;
      const c = y > 0 && x >= bpp ? (out[dstRow - stride + x - bpp] ?? 0) : 0;
      let recon = v;
      if (filter === 1) recon = (v + a) & 0xff;
      else if (filter === 2) recon = (v + b) & 0xff;
      else if (filter === 3) recon = (v + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) recon = (v + paeth(a, b, c)) & 0xff;
      else if (filter !== 0) throw new Error(`Unsupported PNG filter type ${filter}`);
      out[dstRow + x] = recon;
    }
  }
  return out;
}

function unpackSubByteSample(rowBytes: Uint8Array, rowOffset: number, x: number, bitDepth: number): number {
  if (bitDepth === 8) return rowBytes[rowOffset + x]!;
  const perByte = 8 / bitDepth;
  const byteVal = rowBytes[rowOffset + Math.floor(x / perByte)]!;
  const shift = 8 - bitDepth - (x % perByte) * bitDepth;
  const mask = (1 << bitDepth) - 1;
  return (byteVal >> shift) & mask;
}

/** Decodes a non-interlaced PNG (color types 0, 2, 3, 4, 6; bit depths 1/2/4/8) into straight 8-bit RGBA. */
export async function decodePngRgba(pngBytes: Uint8Array): Promise<DecodedPng> {
  if (pngBytes.length < 33) throw new Error('Invalid PNG: file too short');
  for (let i = 0; i < PNG_SIG.length; i += 1) {
    if (pngBytes[i] !== PNG_SIG[i]) throw new Error('Invalid PNG signature');
  }
  const dv = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength);
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let plte: Uint8Array | null = null;
  let trns: Uint8Array | null = null;
  const idatChunks: Uint8Array[] = [];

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
    if (type === 'IHDR') {
      width = dv.getUint32(dataStart, false);
      height = dv.getUint32(dataStart + 4, false);
      bitDepth = pngBytes[dataStart + 8]!;
      colorType = pngBytes[dataStart + 9]!;
      interlace = pngBytes[dataStart + 12]!;
      if (interlace !== 0) throw new Error(`Unsupported interlaced PNG (interlace=${interlace})`);
      if (![1, 2, 4, 8].includes(bitDepth)) {
        throw new Error(`Unsupported PNG bit depth ${bitDepth}`);
      }
      if (![0, 2, 3, 4, 6].includes(colorType)) {
        throw new Error(`Unsupported PNG color type ${colorType}`);
      }
    } else if (type === 'PLTE') {
      plte = chunk;
    } else if (type === 'tRNS') {
      trns = chunk;
    } else if (type === 'IDAT') {
      idatChunks.push(chunk);
    } else if (type === 'IEND') {
      break;
    }
    pos = dataEnd + 4;
  }

  if (width <= 0 || height <= 0) throw new Error('PNG missing valid IHDR dimensions');
  const totalIdat = idatChunks.reduce((s, c) => s + c.length, 0);
  const joined = new Uint8Array(totalIdat);
  let off = 0;
  for (const c of idatChunks) {
    joined.set(c, off);
    off += c.length;
  }
  const inflated = await zlibInflate(joined);
  const channels = colorType === 0 || colorType === 3 ? 1 : colorType === 4 ? 2 : colorType === 2 ? 3 : 4;
  const bitsPerPixel = channels * bitDepth;
  const stride = Math.ceil((width * bitsPerPixel) / 8);
  const bpp = Math.max(1, Math.ceil(bitsPerPixel / 8));
  const raw = unfilterScanlines(inflated, height, stride, bpp);

  const rgba = new Uint8Array(width * height * 4);
  const grayScaleMax = (1 << bitDepth) - 1;
  const trnsGray =
    colorType === 0 && trns && trns.length >= 2 ? ((trns[0]! << 8) | trns[1]!) : -1;
  const trnsRgb =
    colorType === 2 && trns && trns.length >= 6
      ? [
          (trns[0]! << 8) | trns[1]!,
          (trns[2]! << 8) | trns[3]!,
          (trns[4]! << 8) | trns[5]!,
        ]
      : null;

  for (let y = 0; y < height; y += 1) {
    const rowOff = y * stride;
    for (let x = 0; x < width; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 255;
      if (colorType === 3) {
        if (!plte) throw new Error('Indexed PNG missing PLTE chunk');
        const idx = unpackSubByteSample(raw, rowOff, x, bitDepth);
        r = plte[idx * 3] ?? 0;
        g = plte[idx * 3 + 1] ?? 0;
        b = plte[idx * 3 + 2] ?? 0;
        a = trns && idx < trns.length ? (trns[idx] ?? 255) : 255;
      } else if (colorType === 0) {
        const sample = unpackSubByteSample(raw, rowOff, x, bitDepth);
        const lum = Math.round((sample * 255) / grayScaleMax);
        r = lum;
        g = lum;
        b = lum;
        if (trnsGray === sample) a = 0;
      } else if (colorType === 4) {
        const i = rowOff + x * 2;
        const lum = raw[i]!;
        r = lum;
        g = lum;
        b = lum;
        a = raw[i + 1]!;
      } else if (colorType === 2) {
        const i = rowOff + x * 3;
        r = raw[i]!;
        g = raw[i + 1]!;
        b = raw[i + 2]!;
        if (trnsRgb && r === trnsRgb[0] && g === trnsRgb[1] && b === trnsRgb[2]) a = 0;
      } else {
        const i = rowOff + x * 4;
        r = raw[i]!;
        g = raw[i + 1]!;
        b = raw[i + 2]!;
        a = raw[i + 3]!;
      }
      const dst = (y * width + x) * 4;
      rgba[dst] = r;
      rgba[dst + 1] = g;
      rgba[dst + 2] = b;
      rgba[dst + 3] = a;
    }
  }
  return { width, height, rgba };
}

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

  const dropShadow = doc.draw.wesnothShadow === 'drop';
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
    if (SPRITE_ATTACK_CLIPS.includes(clipName)) {
      if (clip.contact === undefined || !Number.isInteger(clip.contact) || clip.contact < 0 || clip.contact >= clip.frames.length) {
        throw new Error(`${doc.id}.${clipName}: missing or invalid contact index`);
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

/** One verbatim licence or upstream notice/cfg copy from `SPRITE_OSS_REFS` into `docs/sprites/`. */
export type UpstreamDocCopy = {
  /** Path relative to `SPRITE_OSS_REFS`. */
  readonly from: string;
  /** Path relative to repo root under `docs/sprites/`. */
  readonly to: string;
};

/** Verbatim licence texts and pinned upstream notice/cfg files copied byte-for-byte into `docs/sprites/` (L2). */
export const UPSTREAM_DOC_COPIES: readonly UpstreamDocCopy[] = [
  // Verbatim licence texts (copied from /usr/share/common-licenses/ into oss-refs/licenses/)
  { from: 'licenses/GPL-2.0.txt', to: 'docs/sprites/licenses/GPL-2.0.txt' },
  { from: 'licenses/CC-BY-SA-4.0.txt', to: 'docs/sprites/licenses/CC-BY-SA-4.0.txt' },
  // Wesnoth 7284df50 notices, team-colors, macros, and all 10 unit cfgs cited by the 13 Wesnoth documents
  { from: 'pull-oss1/wesnoth-copyright', to: 'docs/sprites/upstream/wesnoth-7284df50/copyright' },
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
  // DCSS 6c740408 licence notice
  { from: 'pull-oss1/dcss-LICENSE-6c740408.txt', to: 'docs/sprites/upstream/dcss-6c740408/LICENSE' },
  // crawl/tiles a6ea1655 credits and unknown-licence exclusion list
  { from: 'pull-oss1/dcss-tiles-ARTISTS.md', to: 'docs/sprites/upstream/crawl-tiles-a6ea1655/ARTISTS.md' },
  { from: 'pull-oss1/dcss-tiles-TILES_UNDER_UNKNOWN_LICENSE.md', to: 'docs/sprites/upstream/crawl-tiles-a6ea1655/TILES_UNDER_UNKNOWN_LICENSE.md' },
];

type ClipSpec = {
  readonly files: readonly string[];
  readonly durations: readonly number[];
  readonly contact?: number;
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
      idle: { files: ['human-outlaws/assassin.png'], durations: [1000] },
      slash: {
        files: [
          'human-outlaws/assassin.png',
          'human-outlaws/assassin-melee-1-1.png',
          'human-outlaws/assassin-melee-1-2.png',
          'human-outlaws/assassin.png',
        ],
        durations: [25, 100, 250, 50],
        contact: 2,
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
      },
      shot: {
        files: [
          'human-outlaws/assassin-throwknife1.png',
          'human-outlaws/assassin-throwknife2.png',
          'human-outlaws/assassin.png',
        ],
        durations: [250, 150, 100],
        contact: 1,
      },
      hurt: {
        files: [
          'human-outlaws/assassin-defend-1.png',
          'human-outlaws/assassin-defend-2.png',
          'human-outlaws/assassin-defend-1.png',
        ],
        durations: [1, 250, 1],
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
      idle: { files: ['human-outlaws/assassin+female.png'], durations: [1000] },
      slash: {
        files: [
          'human-outlaws/assassin+female.png',
          'human-outlaws/assassin+female-melee-1-1.png',
          'human-outlaws/assassin+female-melee-1-2.png',
          'human-outlaws/assassin+female.png',
        ],
        durations: [25, 100, 250, 50],
        contact: 2,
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
      },
      shot: {
        files: [
          'human-outlaws/assassin+female-throwknife1.png',
          'human-outlaws/assassin+female-throwknife2.png',
          'human-outlaws/assassin+female.png',
        ],
        durations: [250, 150, 100],
        contact: 1,
      },
      hurt: {
        files: [
          'human-outlaws/assassin+female-defend-1.png',
          'human-outlaws/assassin+female-defend-2.png',
          'human-outlaws/assassin+female-defend-1.png',
        ],
        durations: [1, 250, 1],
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
      idle: { files: ['human-outlaws/huntsman.png'], durations: [1000] },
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
      },
      slash: {
        files: [
          'human-outlaws/huntsman.png',
          'human-outlaws/huntsman-attack-melee.png',
          'human-outlaws/huntsman.png',
        ],
        durations: [50, 250, 50],
        contact: 1,
      },
      hurt: {
        files: [
          'human-outlaws/huntsman.png',
          'human-outlaws/huntsman-defend.png',
          'human-outlaws/huntsman.png',
        ],
        durations: [1, 250, 1],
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
      idle: { files: ADEPT_IDLE_LONG_FILES, durations: ADEPT_IDLE_LONG_DURS },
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
      },
      hurt: {
        files: [
          'undead-necromancers/adept-defend-1.png',
          'undead-necromancers/adept-defend-2.png',
          'undead-necromancers/adept-defend-1.png',
        ],
        durations: [1, 250, 1],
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
      idle: { files: ['undead-necromancers/adept+female.png'], durations: [150] },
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
      },
      hurt: {
        files: [
          'undead-necromancers/adept+female-defend-1.png',
          'undead-necromancers/adept+female-defend-2.png',
          'undead-necromancers/adept+female-defend-1.png',
        ],
        durations: [1, 250, 1],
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
      idle: { files: ['undead-necromancers/necromancer.png'], durations: [1000] },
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
      },
      hurt: {
        files: [
          'undead-necromancers/necromancer.png',
          'undead-necromancers/necromancer-defend.png',
          'undead-necromancers/necromancer.png',
        ],
        durations: [1, 250, 1],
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
      idle: { files: ['undead-necromancers/necromancer+female.png'], durations: [1000] },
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
      },
      hurt: {
        files: [
          'undead-necromancers/necromancer+female.png',
          'undead-necromancers/necromancer+female-defend.png',
          'undead-necromancers/necromancer+female.png',
        ],
        durations: [1, 250, 1],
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
      idle: { files: ['human-loyalists/shocktrooper.png'], durations: [1000] },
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
      },
      hurt: {
        files: [
          'human-loyalists/shocktrooper-defend-2.png',
          'human-loyalists/shocktrooper-defend-1.png',
          'human-loyalists/shocktrooper-defend-2.png',
        ],
        durations: [1, 250, 1],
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
      },
      hurt: {
        files: [
          'undead-spirit/nightgaunt-defend-1.png',
          'undead-spirit/nightgaunt-defend-2.png',
          'undead-spirit/nightgaunt-defend-1.png',
        ],
        durations: [1, 250, 1],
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
      idle: { files: ['undead-skeletal/deathknight.png'], durations: [1000] },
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
        contact: 3,
      },
      shot: {
        files: [
          'undead-skeletal/deathknight-crossbow.png',
          'undead-skeletal/deathknight-crossbow-attack1.png',
          'undead-skeletal/deathknight-crossbow-attack2.png',
        ],
        durations: [100, 150, 150],
        contact: 1,
      },
      hurt: {
        files: [
          'undead-skeletal/deathknight-defend-1.png',
          'undead-skeletal/deathknight-defend-2.png',
          'undead-skeletal/deathknight-defend-1.png',
        ],
        durations: [1, 250, 1],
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
      idle: { files: ['human-loyalists/siegetrooper.png'], durations: [1000] },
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
      },
      hurt: {
        files: [
          'human-loyalists/siegetrooper-defend-2.png',
          'human-loyalists/siegetrooper-defend-1.png',
          'human-loyalists/siegetrooper-defend-2.png',
        ],
        durations: [1, 250, 1],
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
      idle: { files: ['trolls/great-troll.png'], durations: [1000] },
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
      },
      hurt: {
        files: [
          'trolls/great-troll-defend1.png',
          'trolls/great-troll-defend2.png',
          'trolls/great-troll-defend1.png',
        ],
        durations: [1, 250, 1],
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
      },
      hurt: {
        files: [
          'monsters/skeletal-dragon/skeletal-dragon-defend1.png',
          'monsters/skeletal-dragon/skeletal-dragon-defend2.png',
          'monsters/skeletal-dragon/skeletal-dragon-defend1.png',
        ],
        durations: [1, 250, 1],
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

/** Parses `dcss-tiles-TILES_UNDER_UNKNOWN_LICENSE.md` into a sorted, unique list of excluded `.png` basenames. */
export function parseDcssUnknownBasenames(markdown: string): readonly string[] {
  const names = new Set<string>();
  for (const rawLine of markdown.split(/\r?\n/)) {
    const m = rawLine.match(/^\s*-\s+([^\s#]+\.png)\s*$/);
    if (!m) continue;
    names.add(baseName(m[1]!));
  }
  return [...names].sort();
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
  if (parts.length === 0) return 'file unchanged';
  const joined = parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
  return `file unchanged, drawn with ${joined}`;
}

function renderDcssUnknownTs(basenames: readonly string[]): string {
  const lines = [
    '// dcss-unknown.ts: basenames excluded from DCSS imports per crawl/tiles TILES_UNDER_UNKNOWN_LICENSE.md (pin a6ea1655db5c044829d9eea19a232fa6fcac87b0).',
    '// Generated by scripts/sprite-png.ts. Pure core data module.',
    '',
    '/** Sorted basenames of DCSS tiles with unknown licence/authorship (Rule 7 — always refused). */',
    'export const DCSS_UNKNOWN_LICENSE_BASENAMES: readonly string[] = [',
    ...basenames.map(b => `  ${JSON.stringify(b)},`),
    '];',
    '',
    'const DCSS_UNKNOWN_SET: ReadonlySet<string> = new Set(DCSS_UNKNOWN_LICENSE_BASENAMES);',
    '',
    '/** Returns true when `filename` (path or basename) appears on DCSS TILES_UNDER_UNKNOWN_LICENSE.md. */',
    'export function isDcssUnknownLicense(filename: string): boolean {',
    "  const base = filename.split('/').pop() ?? filename;",
    '  return DCSS_UNKNOWN_SET.has(base);',
    '}',
    '',
  ];
  return lines.join('\n');
}

function renderPngProvenanceTs(rows: readonly BuiltProvenance[]): string {
  const lines = [
    '// png-provenance.ts: per-file provenance and generated credits formatter for PNG-backed upstream sprites.',
    '// Generated by scripts/sprite-png.ts. Pure core module (no DOM, no fs, no module-level let).',
    '// Credits are never pixels (Rule 1). Each file keeps its exact upstream licence (Fable r18 #6).',
    "import type { SpritePngSourceId } from './types.ts';",
    '',
    '/** Permitted licences for unchanged upstream PNG sprite files (Fable r18 #6; never relicensed). */',
    "export const PNG_ALLOWED_LICENSES = ['GNU GPL v2+', 'CC BY-SA 4.0', 'GPL-2.0-or-later'] as const;",
    '',
    '/** One permitted upstream licence string for a PNG-backed sprite file. */',
    'export type SpritePngLicense = (typeof PNG_ALLOWED_LICENSES)[number];',
    '',
    '/** Official licence reference URL for each permitted PNG sprite licence. */',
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
    '/** Formats the deterministic plain-text `docs/sprites/CREDITS.txt` file from provenance rows. */',
    'export function formatPngCredits(rows: readonly SpritePngProvenanceRow[]): string {',
    '  const out: string[] = [',
    "    'THE HUNTER SYSTEM: UPSTREAM SPRITE CREDITS',",
    "    'Generated from src/core/registry/sprites/png-provenance.ts. Do not edit by hand.',",
    "    'Every PNG under public/sprites/ is an unchanged upstream file. Each keeps its own upstream license.',",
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
    '// Generated by scripts/sprite-png.ts. Pure core module; not wired into the app bundle yet.',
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

  // Copy verbatim licence texts and pinned upstream notice/cfg files byte-for-byte into docs/sprites/.
  for (const item of UPSTREAM_DOC_COPIES) {
    const srcAbs = join(refsRoot, item.from);
    if (!(await Bun.file(srcAbs).exists())) {
      throw new Error(`Missing required upstream notice/licence file: ${srcAbs}`);
    }
    const dstAbs = join(PNG_REPO_ROOT, item.to);
    mkdirSync(dirname(dstAbs), { recursive: true });
    writeFileSync(dstAbs, new Uint8Array(readFileSync(srcAbs)));
  }

  const dcssUnknownPath = join(refsRoot, 'pull-oss1/dcss-tiles-TILES_UNDER_UNKNOWN_LICENSE.md');
  const unknownBasenames = parseDcssUnknownBasenames(readFileSync(dcssUnknownPath, 'utf8'));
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
      const frameIndices: number[] = [];
      for (const rel of cSpec.files) frameIndices.push(await registerFile(rel));
      clips[clipName] =
        cSpec.contact !== undefined
          ? { frames: frameIndices, durations: [...cSpec.durations], contact: cSpec.contact }
          : { frames: frameIndices, durations: [...cSpec.durations] };
    }

    // Measure still and full union across all files in the standing still's columns (Rule 13).
    const dropShadow = spec.draw.wesnothShadow === 'drop';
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

  const spritesSrcDir = join(PNG_REPO_ROOT, 'src/core/registry/sprites');
  writeFileSync(join(spritesSrcDir, 'dcss-unknown.ts'), renderDcssUnknownTs(unknownBasenames));
  writeFileSync(join(spritesSrcDir, 'png-provenance.ts'), renderPngProvenanceTs(provRows));
  writeFileSync(join(spritesSrcDir, 'png-manifest.ts'), renderPngManifestTs(builtDocs));

  // Generate CREDITS.txt using the exact same format as formatPngCredits.
  const creditLines: string[] = [
    'THE HUNTER SYSTEM: UPSTREAM SPRITE CREDITS',
    'Generated from src/core/registry/sprites/png-provenance.ts. Do not edit by hand.',
    'Every PNG under public/sprites/ is an unchanged upstream file. Each keeps its own upstream license.',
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
  mkdirSync(dirname(SPRITE_CREDITS_PATH), { recursive: true });
  writeFileSync(SPRITE_CREDITS_PATH, `${creditLines.join('\n')}\n`);
  rmSync(join(PUBLIC_SPRITES_DIR, 'CREDITS.txt'), { force: true });

  return {
    docCount: builtDocs.length,
    pngCount: provRows.length,
    noticeCount: UPSTREAM_DOC_COPIES.length,
    unknownCount: unknownBasenames.length,
  };
}

if (import.meta.main) {
  const res = await syncPngSprites(process.argv[2]);
  console.log(
    `Synced ${res.docCount} PNG sprite documents (${res.pngCount} unchanged upstream PNG files, ${res.noticeCount} verbatim licence/notice files, ${res.unknownCount} DCSS unknown-licence exclusions).`,
  );
}
