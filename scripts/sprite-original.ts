// sprite-original.ts: measures, validates, and generates original PNG sprite modules
// (`src/core/registry/sprites/png-original.ts`, `src/core/registry/sprites/png-original-provenance.ts`)
// from `docs/sprites/original-art.json` plus PNG bytes under `public/sprites/original/`, then calls the
// shared `writeSpriteCredits` writer last (Fable review-5 ruling (a)).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { writeSpriteCredits } from './sprite-credits.ts';
import {
  PNG_REPO_ROOT,
  decodePngRgba,
  measurePngFrame,
  sha256Hex,
  validatePngDoc,
} from './sprite-png.ts';
import { PNG_PROVENANCE, type SpritePngProvenanceRow } from '../src/core/registry/sprites/png-provenance.ts';
import {
  PNG_ALLOWED_LICENSES,
  type SpritePngDoc,
  type SpritePngLicense,
  type SpritePngOriginalRow,
} from '../src/core/registry/sprites/types.ts';

export { writeSpriteCredits };

/** Path to the committed generation prompts and post-process recipe catalog for original sprites. */
export const ORIGINAL_ART_SPEC_PATH = join(PNG_REPO_ROOT, 'docs/sprites/original-art.json');

/** Generated manifest module for original PNG sprite documents and ids. */
export const PNG_ORIGINAL_PATH = join(PNG_REPO_ROOT, 'src/core/registry/sprites/png-original.ts');

/** Generated provenance module (not bundled) for original PNG sprites. */
export const PNG_ORIGINAL_PROVENANCE_PATH = join(PNG_REPO_ROOT, 'src/core/registry/sprites/png-original-provenance.ts');

/** Maximum file size in bytes for one original sprite PNG under `public/sprites/original/`. */
export const ORIGINAL_PNG_MAX_BYTES = 8192;

/** Standard plain-English draw-effects note recorded on unreferenced original PNG provenance rows. */
export const ORIGINAL_DRAW_EFFECTS = 'original art, and may be mirrored';

/** Explicit license assigned to project-made sprites generated with zero upstream image references. */
export const UNREFERENCED_ORIGINAL_LICENSE: SpritePngLicense = 'CC BY-SA 4.0';

/** Human-readable upstream project names keyed by upstream `source` pin id. */
const UPSTREAM_SOURCE_NAMES: Readonly<Record<string, string>> = {
  'wesnoth-7284df50': 'Battle for Wesnoth',
  'dcss-6c740408': 'Dungeon Crawl Stone Soup',
};

export type OriginalArtEntry = {
  readonly id: string;
  readonly label: string;
  readonly seeds: readonly string[];
  readonly footprint?: { readonly w: number; readonly h: number };
  readonly publicPath: string;
  readonly rawName: string;
  readonly createdDate: string;
  readonly references: readonly string[];
  readonly edits: readonly string[];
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

/** Derives honest attribution, licenses, and draw note for one original sprite entry from its upstream references. */
export function deriveOriginalAttribution(
  entry: Pick<OriginalArtEntry, 'id' | 'references' | 'edits'>,
  upstreamByPath: ReadonlyMap<string, SpritePngProvenanceRow>,
): Pick<SpritePngOriginalRow, 'derivedFrom' | 'artist' | 'references' | 'edits' | 'licenses' | 'drawEffects'> {
  if (!Array.isArray(entry.references)) {
    throw new Error(`${entry.id}: missing required references array in original-art.json`);
  }
  if (!Array.isArray(entry.edits)) {
    throw new Error(`${entry.id}: missing required edits array in original-art.json`);
  }
  const edits: string[] = [];
  for (const edit of entry.edits) {
    if (typeof edit !== 'string' || edit.trim().length === 0) {
      throw new Error(`${entry.id}: edits must contain non-empty strings`);
    }
    edits.push(edit);
  }
  const seenRefs = new Set<string>();
  const references: string[] = [];
  const sourceNames: string[] = [];
  const artists: string[] = [];
  const licenseSet = new Set<SpritePngLicense>();
  for (const ref of entry.references) {
    if (typeof ref !== 'string' || ref.trim().length === 0) {
      throw new Error(`${entry.id}: references must contain non-empty upstream publicPath strings`);
    }
    if (seenRefs.has(ref)) {
      throw new Error(`${entry.id}: duplicate reference ${ref}`);
    }
    seenRefs.add(ref);
    const up = upstreamByPath.get(ref);
    if (!up) {
      throw new Error(`${entry.id}: reference ${ref} is not in PNG_PROVENANCE`);
    }
    references.push(ref);
    const sourceName = UPSTREAM_SOURCE_NAMES[up.source] ?? up.source;
    if (!sourceNames.includes(sourceName)) sourceNames.push(sourceName);
    for (const part of up.artist.split(';')) {
      const trimmed = part.trim();
      if (trimmed.length > 0 && !artists.includes(trimmed)) artists.push(trimmed);
    }
    licenseSet.add(up.license);
  }
  if (references.length === 0) {
    return {
      derivedFrom: null,
      artist: 'The Hunter System',
      references,
      edits,
      licenses: [UNREFERENCED_ORIGINAL_LICENSE],
      drawEffects: ORIGINAL_DRAW_EFFECTS,
    };
  }
  const derivedFrom = sourceNames.join(', ');
  const licenses = PNG_ALLOWED_LICENSES.filter(lic => licenseSet.has(lic));
  return {
    derivedFrom,
    artist: artists.join(';'),
    references,
    edits,
    licenses,
    drawEffects: `derived from ${derivedFrom} sprites, and may be mirrored`,
  };
}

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

/** Renders `src/core/registry/sprites/png-original.ts` from measured original sprite documents. */
export function renderPngOriginalTs(docs: readonly SpritePngDoc[]): string {
  const lines = [
    `// png-original.ts: manifest of the ${docs.length} original PNG sprite documents and ids under public/sprites/original/.`,
    '// Generated by scripts/sprite-original.ts write. Pure core module (no DOM, no fs, no module-level let).',
    "import type { SpritePngDoc } from './types.ts';",
    '',
    `/** All ${docs.length} original PNG enemy body documents under \`public/sprites/original/\`. */`,
    `export const PNG_ORIGINAL_DOCS: readonly SpritePngDoc[] = ${JSON.stringify(docs, null, 2)};`,
    '',
    `/** All ${docs.length} original PNG enemy document ids. */`,
    'export const PNG_ORIGINAL_IDS = [',
    ...docs.map(d => `  ${JSON.stringify(d.id).replace(/"/g, "'")},`),
    '] as const;',
    '',
    '/** One original PNG enemy document id. */',
    'export type PngOriginalDocId = (typeof PNG_ORIGINAL_IDS)[number];',
    '',
  ];
  return lines.join('\n');
}

/** Renders `src/core/registry/sprites/png-original-provenance.ts` from sorted original provenance rows. */
export function renderPngOriginalProvenanceTs(rows: readonly SpritePngOriginalRow[]): string {
  const lines = [
    `// png-original-provenance.ts: per-file provenance for the ${rows.length} project PNG sprites under public/sprites/original/.`,
    '// Generated by scripts/sprite-original.ts write. Pure core module (no DOM, no fs, no module-level let). Not bundled.',
    "import type { SpritePngOriginalRow } from './types.ts';",
    '',
    '/** One provenance row per project PNG sprite under `public/sprites/original/`, sorted by `publicPath`. */',
    'export const PNG_ORIGINAL_PROVENANCE: readonly SpritePngOriginalRow[] = [',
    ...rows.map(
      r =>
        `  {\n` +
        `    source: ${JSON.stringify(r.source)},\n` +
        `    publicPath: ${JSON.stringify(r.publicPath)},\n` +
        `    sha256: ${JSON.stringify(r.sha256)},\n` +
        `    generator: ${JSON.stringify(r.generator)},\n` +
        `    createdDate: ${JSON.stringify(r.createdDate)},\n` +
        `    derivedFrom: ${JSON.stringify(r.derivedFrom)},\n` +
        `    artist: ${JSON.stringify(r.artist)},\n` +
        `    references: ${JSON.stringify(r.references)},\n` +
        `    edits: ${JSON.stringify(r.edits)},\n` +
        `    licenses: ${JSON.stringify(r.licenses)},\n` +
        `    drawEffects: ${JSON.stringify(r.drawEffects)},\n` +
        `    docs: ${JSON.stringify(r.docs)},\n` +
        `  },`,
    ),
    '];',
    '',
  ];
  return lines.join('\n');
}

/** Measures all cataloged original PNGs and renders `png-original.ts` + `png-original-provenance.ts` in memory (no writes). */
export async function buildOriginalSpriteModules(
  specPath: string = ORIGINAL_ART_SPEC_PATH,
  upstreamRows: readonly SpritePngProvenanceRow[] = PNG_PROVENANCE,
): Promise<{
  readonly docs: readonly SpritePngDoc[];
  readonly rows: readonly SpritePngOriginalRow[];
  readonly originalTs: string;
  readonly provenanceTs: string;
}> {
  const spec = loadOriginalArtSpec(specPath);
  const upstreamByPath = new Map(upstreamRows.map(r => [r.publicPath, r]));
  const docs: SpritePngDoc[] = [];
  const rows: SpritePngOriginalRow[] = [];
  for (const fig of spec.figures) {
    const m = await measureOriginalDoc(fig);
    const attr = deriveOriginalAttribution(fig, upstreamByPath);
    docs.push(m.doc);
    rows.push({
      source: 'original',
      publicPath: fig.publicPath,
      sha256: m.sha256,
      generator: spec.generator,
      createdDate: fig.createdDate,
      derivedFrom: attr.derivedFrom,
      artist: attr.artist,
      references: attr.references,
      edits: attr.edits,
      licenses: attr.licenses,
      drawEffects: attr.drawEffects,
      docs: [fig.id],
    });
  }
  rows.sort((a, b) => a.publicPath.localeCompare(b.publicPath));
  return {
    docs,
    rows,
    originalTs: renderPngOriginalTs(docs),
    provenanceTs: renderPngOriginalProvenanceTs(rows),
  };
}

/** Writes `png-original.ts`, `png-original-provenance.ts`, and (via shared writer last) `public/sprites/CREDITS.txt`. */
export async function writeOriginalSprites(specPath: string = ORIGINAL_ART_SPEC_PATH): Promise<{
  readonly docCount: number;
  readonly rowCount: number;
  readonly credits: { readonly sha256: string; readonly bytes: number; readonly path: string };
}> {
  const built = await buildOriginalSpriteModules(specPath);
  mkdirSync(dirname(PNG_ORIGINAL_PATH), { recursive: true });
  writeFileSync(PNG_ORIGINAL_PATH, built.originalTs);
  writeFileSync(PNG_ORIGINAL_PROVENANCE_PATH, built.provenanceTs);
  const credits = writeSpriteCredits({ originals: built.rows });
  return {
    docCount: built.docs.length,
    rowCount: built.rows.length,
    credits,
  };
}

if (typeof Bun !== 'undefined' && Bun.main === __filename) {
  const cmd = process.argv[2] ?? 'check';
  if (cmd === 'write') {
    const res = await writeOriginalSprites();
    console.log(
      `Wrote png-original.ts (${res.docCount} docs), png-original-provenance.ts (${res.rowCount} rows), and public/sprites/CREDITS.txt (${res.credits.bytes} bytes, sha256 ${res.credits.sha256}).`,
    );
  } else if (cmd === 'measure') {
    const spec = loadOriginalArtSpec();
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
    const built = await buildOriginalSpriteModules();
    const diskOriginal = readFileSync(PNG_ORIGINAL_PATH, 'utf8');
    if (diskOriginal !== built.originalTs) {
      throw new Error('png-original.ts drifted from scripts/sprite-original.ts write');
    }
    const diskProv = readFileSync(PNG_ORIGINAL_PROVENANCE_PATH, 'utf8');
    if (diskProv !== built.provenanceTs) {
      throw new Error('png-original-provenance.ts drifted from scripts/sprite-original.ts write');
    }
    console.log(`Validated ${built.docs.length} original PNG sprite documents and provenance parity.`);
  }
}
