// sprite-credits.ts: shared writer for public/sprites/CREDITS.txt called last by both sprite-png.ts and
// sprite-original.ts (Fable review-5 ruling (a)). Keeps both scripts isolated from each other's modules.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { formatPngCredits } from '../src/core/registry/sprites/credits.ts';
import { PNG_ORIGINAL_PROVENANCE } from '../src/core/registry/sprites/png-original-provenance.ts';
import { PNG_PROVENANCE, type SpritePngProvenanceRow } from '../src/core/registry/sprites/png-provenance.ts';
import type { SpritePngOriginalRow } from '../src/core/registry/sprites/types.ts';

/** Generated plain-text credits file served beside the sprite art under `public/sprites/`. */
export const SPRITE_CREDITS_PATH = join(__dirname, '..', 'public/sprites/CREDITS.txt');

/** Rewrites `public/sprites/CREDITS.txt` (or `outPath`) from upstream + original provenance rows and returns its SHA-256. */
export function writeSpriteCredits(opts?: {
  readonly upstream?: readonly SpritePngProvenanceRow[];
  readonly originals?: readonly SpritePngOriginalRow[];
  readonly outPath?: string;
}): { readonly sha256: string; readonly bytes: number; readonly path: string } {
  const target = opts?.outPath ?? SPRITE_CREDITS_PATH;
  const text = formatPngCredits(opts?.upstream ?? PNG_PROVENANCE, opts?.originals ?? PNG_ORIGINAL_PROVENANCE);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text);
  const raw = new Uint8Array(readFileSync(target));
  const sha256 = new Bun.CryptoHasher('sha256').update(raw).digest('hex');
  return { sha256, bytes: raw.byteLength, path: target };
}
