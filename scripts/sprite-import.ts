// sprite-import.ts: strict non-quantizing indexed-PNG importer (refuses > 36 colours)
// and pure pixel-grid assembly/trimming helpers for hand-painted sprite documents.
// Zero procedural shape math (no ellipses, lines, capsules, or 3D shading).
import {
  SPRITE_MAX_PALETTE,
  SPRITE_ONESHOT_SIDE_REACH,
  SPRITE_WORLD_BOX,
  type SpriteFrame,
  type SpritePalette,
} from '../src/core/registry/sprites/types.ts';

const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10] as const;
const DEFAULT_KEYS = 'kabcdefghijlmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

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

function unfilterScanlines(raw: Uint8Array, width: number, height: number, bpp: number): Uint8Array {
  const stride = width * bpp;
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

function rgbToHex(r: number, g: number, b: number): string {
  const h = (n: number) => n.toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

/** Result of importing a PNG into an indexed palette and trimmed frame without quantizing. */
export type ImportedPngSprite = {
  readonly width: number;
  readonly height: number;
  readonly palette: SpritePalette;
  readonly frame: SpriteFrame;
  readonly colorCount: number;
};

/**
 * Decodes an 8-bit PNG (indexed color type 3, RGB type 2, or RGBA type 6) into a trimmed
 * indexed sprite frame. Refuses any image with more than 36 non-transparent colours and never quantizes.
 */
export async function importPngToIndexed(
  pngBytes: Uint8Array,
  offsetX = 0,
  offsetY = 0,
): Promise<ImportedPngSprite> {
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
      if (bitDepth !== 8) throw new Error(`Unsupported PNG bit depth ${bitDepth}; expected 8-bit`);
      if (colorType !== 2 && colorType !== 3 && colorType !== 6) {
        throw new Error(`Unsupported PNG color type ${colorType}; expected indexed (3), RGB (2), or RGBA (6)`);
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
  const bpp = colorType === 3 ? 1 : colorType === 2 ? 3 : 4;
  const pixels = unfilterScanlines(inflated, width, height, bpp);

  const hexToKey = new Map<string, string>();
  const palette: Record<string, { readonly kind: 'fixed'; readonly hex: string }> = {};
  const rows: string[] = [];

  for (let y = 0; y < height; y += 1) {
    let row = '';
    for (let x = 0; x < width; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 255;
      if (colorType === 3) {
        if (!plte) throw new Error('Indexed PNG missing PLTE chunk');
        const idx = pixels[y * width + x]!;
        r = plte[idx * 3] ?? 0;
        g = plte[idx * 3 + 1] ?? 0;
        b = plte[idx * 3 + 2] ?? 0;
        a = trns && idx < trns.length ? (trns[idx] ?? 255) : 255;
      } else if (colorType === 2) {
        const i = (y * width + x) * 3;
        r = pixels[i]!;
        g = pixels[i + 1]!;
        b = pixels[i + 2]!;
      } else {
        const i = (y * width + x) * 4;
        r = pixels[i]!;
        g = pixels[i + 1]!;
        b = pixels[i + 2]!;
        a = pixels[i + 3]!;
      }
      if (a === 0) {
        row += '.';
        continue;
      }
      if (a < 255) {
        throw new Error(`PNG has semi-transparent pixel (alpha=${a}) at (${x}, ${y}); indexed sprites require opaque or transparent pixels`);
      }
      const hex = rgbToHex(r, g, b);
      let key = hexToKey.get(hex);
      if (!key) {
        if (hexToKey.size >= SPRITE_MAX_PALETTE) {
          throw new Error(`PNG has more than ${SPRITE_MAX_PALETTE} non-transparent colours (refused without quantizing)`);
        }
        key = DEFAULT_KEYS[hexToKey.size]!;
        hexToKey.set(hex, key);
        palette[key] = { kind: 'fixed', hex };
      }
      row += key;
    }
    rows.push(row);
  }

  return {
    width,
    height,
    palette,
    frame: trimRows(rows, offsetX, offsetY),
    colorCount: hexToKey.size,
  };
}

/** Trims leading/trailing empty rows and columns from an ASCII pixel grid. */
export function trimRows(rows: readonly string[], originX = 0, originY = 0): SpriteFrame {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let y = 0; y < rows.length; y += 1) {
    const row = rows[y]!;
    for (let x = 0; x < row.length; x += 1) {
      if (row[x] !== '.') {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (minX === Number.POSITIVE_INFINITY) return { x: 0, y: 0, rows: [] };
  const out: string[] = [];
  for (let y = minY; y <= maxY; y += 1) {
    out.push(rows[y]!.slice(minX, maxX + 1));
  }
  return { x: originX + minX, y: originY + minY, rows: out };
}

/** Pure character-grid canvas covering the 64x48 one-shot space (art X in [-12, 51], Y in [0, 47]). */
export class PaintCanvas {
  readonly minX = -SPRITE_ONESHOT_SIDE_REACH;
  readonly maxX = SPRITE_WORLD_BOX.w + SPRITE_ONESHOT_SIDE_REACH - 1;
  readonly w = SPRITE_WORLD_BOX.w + SPRITE_ONESHOT_SIDE_REACH * 2;
  readonly h = SPRITE_WORLD_BOX.h;
  readonly cells: string[];

  constructor() {
    this.cells = new Array<string>(this.w * this.h).fill('.');
  }

  set(artX: number, artY: number, ch: string): void {
    if (ch === '.') return;
    const gx = artX - this.minX;
    if (gx < 0 || gx >= this.w || artY < 0 || artY >= this.h) {
      throw new Error(`Painted pixel '${ch}' at (${artX}, ${artY}) lies outside 64x48 box`);
    }
    this.cells[artY * this.w + gx] = ch;
  }

  get(artX: number, artY: number): string {
    const gx = artX - this.minX;
    if (gx < 0 || gx >= this.w || artY < 0 || artY >= this.h) return '.';
    return this.cells[artY * this.w + gx] ?? '.';
  }

  /** Copies literal hand-painted ASCII rows onto the canvas at art coordinates (ox, oy). */
  stamp(rows: readonly string[], ox: number, oy: number, opts?: { readonly behind?: PaintCanvas }): void {
    const behind = opts?.behind;
    for (let ry = 0; ry < rows.length; ry += 1) {
      const row = rows[ry]!;
      for (let rx = 0; rx < row.length; rx += 1) {
        const ch = row[rx]!;
        if (ch === '.' || ch === ' ') continue;
        const ax = ox + rx;
        const ay = oy + ry;
        if (behind && behind.get(ax, ay) !== '.') continue;
        this.set(ax, ay, ch);
      }
    }
  }

  /** Removes pixels on this canvas where another mask canvas is opaque (e.g. body occluding back-layer coat/hair). */
  eraseWhere(mask: PaintCanvas): void {
    for (let i = 0; i < this.cells.length; i += 1) {
      if (mask.cells[i] !== '.') this.cells[i] = '.';
    }
  }

  /** Extracts a trimmed SpriteFrame preserving exact art coordinates (x in [-12, 51], y in [0, 47]). */
  trim(): SpriteFrame {
    const rows: string[] = [];
    for (let y = 0; y < this.h; y += 1) {
      rows.push(this.cells.slice(y * this.w, (y + 1) * this.w).join(''));
    }
    return trimRows(rows, this.minX, 0);
  }
}

/** Deduplicates identical trimmed frames and returns the compacted pool plus clip frame indices. */
export function dedupPaintFrames(frames: readonly SpriteFrame[]): {
  readonly pool: SpriteFrame[];
  readonly indices: number[];
} {
  const pool: SpriteFrame[] = [];
  const keyToIdx = new Map<string, number>();
  const indices: number[] = [];
  for (const frame of frames) {
    const sig = `${frame.x},${frame.y}|${frame.rows.join('/')}`;
    let idx = keyToIdx.get(sig);
    if (idx === undefined) {
      idx = pool.length;
      keyToIdx.set(sig, idx);
      pool.push(frame);
    }
    indices.push(idx);
  }
  return { pool, indices };
}
