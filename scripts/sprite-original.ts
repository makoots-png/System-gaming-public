// sprite-original.ts: measures, validates, and syncs original generated PNG sprites listed in
// docs/sprites/original-art.json into public/sprites/CREDITS.txt and verifies PNG manifest/provenance parity.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  PNG_REPO_ROOT,
  SPRITE_CREDITS_PATH,
  decodePngRgba,
  measurePngFrame,
  sha256Hex,
  validatePngDoc,
} from './sprite-png.ts';
import {
  PNG_ORIGINAL_PROVENANCE,
  PNG_PROVENANCE,
  formatPngCredits,
} from '../src/core/registry/sprites/png-provenance.ts';
import { PNG_SPRITE_BY_ID } from '../src/core/registry/sprites/png-manifest.ts';
import type { SpritePngDoc } from '../src/core/registry/sprites/types.ts';

/** Path to the committed generation prompts and post-process recipe catalog for original sprites. */
export const ORIGINAL_ART_SPEC_PATH = join(PNG_REPO_ROOT, 'docs/sprites/original-art.json');

/** Maximum file size in bytes for one 1x1 original sprite PNG under `public/sprites/original/`. */
export const ORIGINAL_PNG_MAX_BYTES = 8192;

export type OriginalArtEntry = {
  readonly id: string;
  readonly label: string;
  readonly seeds: readonly string[];
  readonly footprint?: { readonly w: number; readonly h: number };
  readonly publicPath: string;
  readonly rawName: string;
  readonly createdDate: string;
  readonly references?: readonly string[];
  readonly prompt: string;
  readonly postprocess: {
    readonly canvasW?: number;
    readonly canvasH?: number;
    readonly anchorX?: number;
    readonly feetY?: number;
    readonly targetH: number;
    readonly maxW: number;
    readonly colors: number;
    readonly minStep?: number;
    readonly targetP95?: number;
    readonly satBoost?: number;
    readonly breakLum?: number;
    readonly maxInteriorInk?: number;
    readonly alphaCut: number;
    readonly erode: number;
    readonly contrast?: number;
    readonly noDarkEdge?: boolean;
    readonly noExteriorOutline?: boolean;
    readonly centerMode: 'feet' | 'bbox';
  };
};

export type OriginalArtSpec = {
  readonly schema: number;
  readonly generator: string;
  readonly postprocessScript: string;
  readonly maxFileBytes: number;
  readonly figures: readonly OriginalArtEntry[];
};

/** Loads and parses `docs/sprites/original-art.json`. */
export function loadOriginalArtSpec(path: string = ORIGINAL_ART_SPEC_PATH): OriginalArtSpec {
  return JSON.parse(readFileSync(path, 'utf8')) as OriginalArtSpec;
}

/** Builds a `SpritePngDoc` by decoding and measuring an original still PNG on disk. */
export async function measureOriginalDoc(entry: OriginalArtEntry): Promise<{
  readonly doc: SpritePngDoc;
  readonly bytes: number;
  readonly sha256: string;
}> {
  const abs = join(PNG_REPO_ROOT, 'public', entry.publicPath);
  const raw = new Uint8Array(readFileSync(abs));
  if (raw.byteLength > ORIGINAL_PNG_MAX_BYTES) {
    throw new Error(`${entry.id}: ${entry.publicPath} is ${raw.byteLength} bytes (max ${ORIGINAL_PNG_MAX_BYTES})`);
  }
  const decoded = await decodePngRgba(raw);
  const anchor = { x: Math.floor(decoded.width / 2), y: Math.floor(decoded.height / 2) };
  const m = measurePngFrame(decoded, anchor.x, false, 0, 0);
  if (!m.bounds || m.feetY === null) {
    throw new Error(`${entry.id}: ${entry.publicPath} has no pixels at alpha >= 128`);
  }
  const doc: SpritePngDoc = {
    kind: 'png',
    id: entry.id,
    role: 'enemy',
    source: 'original',
    footprint: entry.footprint ?? { w: 1, h: 1 },
    canvas: { w: decoded.width, h: decoded.height },
    anchor,
    feetY: m.feetY,
    standingReach: m.bounds,
    fullReach: m.bounds,
    files: [entry.publicPath],
    fileMeta: [{ w: decoded.width, h: decoded.height, offsetX: 0, offsetY: 0 }],
    clips: {
      idle: { frames: [0], durations: [1000] },
    },
    accent: { kind: 'none' },
    draw: { scale: 1, alpha: 'soft', wesnothShadow: 'keep' },
  };
  await validatePngDoc(doc, p => new Uint8Array(readFileSync(join(PNG_REPO_ROOT, 'public', p))));
  return { doc, bytes: raw.byteLength, sha256: sha256Hex(raw) };
}

/** Rewrites `public/sprites/CREDITS.txt` from `PNG_PROVENANCE` + `PNG_ORIGINAL_PROVENANCE` and returns its SHA-256. */
export function writeSpriteCredits(): { readonly sha256: string; readonly bytes: number } {
  const text = formatPngCredits(PNG_PROVENANCE, PNG_ORIGINAL_PROVENANCE);
  writeFileSync(SPRITE_CREDITS_PATH, text);
  const raw = new Uint8Array(readFileSync(SPRITE_CREDITS_PATH));
  return { sha256: sha256Hex(raw), bytes: raw.byteLength };
}

if (typeof Bun !== 'undefined' && Bun.main === __filename) {
  const cmd = process.argv[2] ?? 'check';
  const spec = loadOriginalArtSpec();
  if (cmd === 'measure') {
    const out = [];
    for (const fig of spec.figures) {
      const m = await measureOriginalDoc(fig);
      out.push({ id: fig.id, bytes: m.bytes, sha256: m.sha256, doc: m.doc });
    }
    console.log(JSON.stringify(out, null, 2));
  } else if (cmd === 'credits') {
    const res = writeSpriteCredits();
    console.log(`Wrote public/sprites/CREDITS.txt (${res.bytes} bytes, sha256 ${res.sha256}).`);
  } else {
    for (const fig of spec.figures) {
      const doc = PNG_SPRITE_BY_ID[fig.id];
      if (!doc) throw new Error(`Missing manifest doc for ${fig.id}`);
      await validatePngDoc(doc, p => new Uint8Array(readFileSync(join(PNG_REPO_ROOT, 'public', p))));
    }
    console.log(`Validated ${spec.figures.length} original PNG sprite documents.`);
  }
}
