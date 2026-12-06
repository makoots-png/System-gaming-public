// png-decode.ts: pure PNG chunk parser, scanline unfilter, and straight 8-bit RGBA unpacker (L9).
// Pure core module: no DOM, no storage, no network, no browser APIs; caller passes the zlib inflate function.
// Shared by the importer, validator, and browser edge loader so decoded pixels agree byte-for-byte everywhere.

const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10] as const;

/** Decoded 8-bit straight RGBA image returned by `decodePngRgba`. */
export type DecodedPng = {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
};

/** Zlib-stream inflate function supplied by the runtime (for example `DecompressionStream('deflate')`). */
export type PngInflate = (zlibBytes: Uint8Array) => Promise<Uint8Array> | Uint8Array;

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

/**
 * Decodes a non-interlaced PNG (color types 0, 2, 3, 4, 6; bit depths 1/2/4/8) into straight 8-bit RGBA
 * using the caller's `inflate` function so core stays free of browser/Node APIs.
 */
export async function decodePngRgba(pngBytes: Uint8Array, inflate: PngInflate): Promise<DecodedPng> {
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
  const inflated = await inflate(joined);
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
