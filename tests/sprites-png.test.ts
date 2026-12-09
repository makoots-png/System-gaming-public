// sprites-png.test.ts: validates PNG-backed upstream sprite documents, unchanged PNG files under public/sprites/,
// embedded eXIf/tEXt attribution (Rule 3), DCSS unknown-licence exclusion (Rule 7), generated CREDITS.txt freshness,
// whole cfg clips & durations (Fable r18 #3), Rule 27 contact, Reading B box (Rule 13) & out-of-box refusal,
// draw-time recolour & Rule 11 shadow drop without mutating PNG bytes on disk, and class/seed/type table coverage.
import { describe, expect, test } from 'bun:test';
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildApp } from '../scripts/build.ts';
import { isProtectedSpritePath, parseScrubRules, scrubTree } from '../scripts/publish-clean.ts';
import { encodePng } from '../scripts/sprite-gen.ts';
import {
  DCSS_COMMIT,
  DCSS_UNKNOWN_LICENSE_PATH,
  PNG_REPO_ROOT,
  PUBLIC_SPRITES_DIR,
  SERVED_SPRITE_NOTICE_PATHS,
  SPRITE_CREDITS_PATH,
  UNPARSEABLE_CFG_CLIPS,
  UPSTREAM_DOC_COPIES,
  WESNOTH_ALLOWED_MACROS,
  WESNOTH_ANIMATION_MACROS_PATH,
  WESNOTH_COMMIT,
  WESNOTH_UPSTREAM_DIR,
  buildUpstreamSpriteModules,
  decodePngRgba,
  deriveWesnothClipFromCfg,
  expandWmlMacros,
  loadDcssUnknownSet,
  measurePngFrame,
  ossRefsDir,
  parseWmlMacroDefs,
  parseWmlTree,
  readPngMetadata,
  renderPngManifestTs,
  renderPngProvenanceTs,
  sha256Hex,
  shouldDropShadowForMeasure,
  validatePngDoc,
  zlibInflate,
} from '../scripts/sprite-png.ts';
import { writeSpriteCredits } from '../scripts/sprite-credits.ts';
import { decodePngRgba as decodePngCore } from '../src/core/registry/sprites/png-decode.ts';
import { CLASS_NAMES } from '../src/core/registry/jobs.ts';
import { MONSTER_TYPES, type MonsterType } from '../src/core/registry/monster-types.ts';
import { SEEDS } from '../src/core/registry/monsters.ts';
import {
  PNG_CLASS_DEFAULTS,
  PNG_ENEMY_DOCS,
  PNG_HUNTER_DOCS,
  PNG_HUNTER_WARDROBE,
  PNG_ORIGINAL_DOCS,
  PNG_SEED_TABLE,
  PNG_SPRITE_BY_ID,
  PNG_SPRITE_DOCS,
  PNG_TYPE_TABLE,
  PNG_UPSTREAM_ENEMY_DOCS,
} from '../src/core/registry/sprites/figures.ts';
import {
  ORIGINAL_PNG_MAX_BYTES,
  PNG_ORIGINAL_PATH,
  PNG_ORIGINAL_PROVENANCE_PATH,
  buildOriginalSpriteModules,
  deriveOriginalAttribution,
  loadOriginalArtSpec,
} from '../scripts/sprite-original.ts';
import {
  PNG_NOTICES,
  PNG_PROVENANCE,
} from '../src/core/registry/sprites/png-provenance.ts';
import { PNG_ORIGINAL_PROVENANCE } from '../src/core/registry/sprites/png-original-provenance.ts';
import { formatPngCredits } from '../src/core/registry/sprites/credits.ts';
import {
  DEFAULT_SPRITE_LOOK,
  SPRITE_ENEMY_RAMPS,
  WESNOTH_TEAM_COLORS,
  accentRampOf,
  buildTeamColorLookup,
  isWesnothShadowPixel,
  parseHex,
  recolorPngRgba,
} from '../src/core/registry/sprites/palettes.ts';
import {
  PNG_ALLOWED_LICENSES,
  PNG_LICENSE_URLS,
  SPRITE_ATTACK_CLIPS,
  SPRITE_CLIP_NAMES,
  SPRITE_PNG_MAX_CLIP_ENTRIES,
  deriveClipContact,
  frameHexPoint,
  frameStillOffset,
  pngDocBox,
  resolvePngClip,
  type SpritePngDoc,
  type SpriteTeamOverride,
} from '../src/core/registry/sprites/types.ts';
import { HUNTER_COLORS } from '../src/core/rules.ts';

function baseName(p: string): string {
  const clean = p.replace(/\\/g, '/');
  return clean.slice(clean.lastIndexOf('/') + 1);
}

function walkAllFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const abs = join(dir, entry);
    const st = statSync(abs);
    if (st.isDirectory()) out.push(...walkAllFiles(abs));
    else out.push(abs);
  }
  return out.sort();
}

const UTF8_STRICT = new TextDecoder('utf-8', { fatal: true });

function checkSpriteCreditsGate(opts: {
  readonly srcImportsManifest: boolean;
  readonly builtFiles: ReadonlyMap<string, { readonly type: string; readonly body: Uint8Array }>;
  readonly rulesrefSource: string;
  readonly rulesTextSource: string;
}): void {
  if (!opts.srcImportsManifest) return;
  for (const rel of SERVED_SPRITE_NOTICE_PATHS) {
    const served = opts.builtFiles.get(`/${rel}`);
    if (!served) throw new Error(`sprite credits gate: build does not serve /${rel}`);
    if (served.type !== 'text/plain; charset=utf-8') {
      throw new Error(`sprite credits gate: /${rel} served as ${served.type}, expected text/plain; charset=utf-8`);
    }
    UTF8_STRICT.decode(served.body);
  }
  const linksCredits =
    opts.rulesrefSource.includes('SPRITE_CREDIT') && opts.rulesTextSource.includes('sprites/CREDITS.txt');
  if (!linksCredits) {
    throw new Error('sprite credits gate: src/views/rulesref.js does not link sprites/CREDITS.txt');
  }
}

function loadPublicPng(publicPath: string): Uint8Array {
  return new Uint8Array(readFileSync(join(PNG_REPO_ROOT, 'public', publicPath)));
}

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i]!;
    for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crc = crc32(out.subarray(4, 8 + data.length));
  dv.setUint32(8 + data.length, crc, false);
  return out;
}

function injectChunkBeforeIend(pngBytes: Uint8Array, extraChunk: Uint8Array): Uint8Array {
  // IEND chunk is always the final 12 bytes of a valid PNG.
  const iendStart = pngBytes.length - 12;
  const out = new Uint8Array(pngBytes.length + extraChunk.length);
  out.set(pngBytes.subarray(0, iendStart), 0);
  out.set(extraChunk, iendStart);
  out.set(pngBytes.subarray(iendStart), iendStart + extraChunk.length);
  return out;
}

describe('PNG-backed upstream sprite registry (Fable r18 / Neon r23)', () => {
  test('every file under public/sprites/ is a provenanced upstream PNG, a provenanced original PNG, or one of the six served notices, with exact SHA-256 and no orphans (L11)', async () => {
    const allDiskFiles = walkAllFiles(PUBLIC_SPRITES_DIR);
    expect(PNG_PROVENANCE.length).toBe(140);
    expect(PNG_ORIGINAL_PROVENANCE.length).toBe(37);
    // PNG_NOTICES holds the 5 verbatim upstream notices; generated CREDITS.txt is pinned byte-for-byte separately (Fable review-5 ruling (a)).
    expect(PNG_NOTICES.length).toBe(SERVED_SPRITE_NOTICE_PATHS.length - 1);
    expect(PNG_NOTICES.length).toBe(5);
    expect(PNG_NOTICES.some(n => n.publicPath === 'sprites/CREDITS.txt')).toBe(false);
    expect(allDiskFiles.length).toBe(PNG_PROVENANCE.length + PNG_ORIGINAL_PROVENANCE.length + PNG_NOTICES.length + 1);

    const provByPath = new Map(PNG_PROVENANCE.map(row => [row.publicPath, row]));
    const origByPath = new Map(PNG_ORIGINAL_PROVENANCE.map(row => [row.publicPath, row]));
    const noticeByPath = new Map(PNG_NOTICES.map(row => [row.publicPath, row]));
    const expectedCredits = formatPngCredits(PNG_PROVENANCE, PNG_ORIGINAL_PROVENANCE);
    const referencedFiles = new Set<string>();
    for (const doc of PNG_SPRITE_DOCS) {
      for (const f of doc.files) referencedFiles.add(f);
    }

    const publicPrefix = `${join(PNG_REPO_ROOT, 'public').replace(/\\/g, '/')}/`;
    let seenUpstreamPngs = 0;
    let seenOriginalPngs = 0;
    let seenNotices = 0;
    for (const abs of allDiskFiles) {
      const normalized = abs.replace(/\\/g, '/');
      const publicPath = normalized.startsWith(publicPrefix) ? normalized.slice(publicPrefix.length) : normalized;
      const bytes = new Uint8Array(readFileSync(abs));
      const pngRow = provByPath.get(publicPath);
      const origRow = origByPath.get(publicPath);
      const noticeRow = noticeByPath.get(publicPath);
      const isCredits = publicPath === 'sprites/CREDITS.txt';
      expect(
        pngRow !== undefined || origRow !== undefined || noticeRow !== undefined || isCredits,
        `orphan file under public/sprites: ${publicPath}`,
      ).toBe(true);
      if (pngRow) {
        seenUpstreamPngs += 1;
        expect(referencedFiles.has(publicPath), `orphan PNG not referenced by any doc: ${publicPath}`).toBe(true);
        expect(sha256Hex(bytes), `SHA-256 drift on ${publicPath}`).toBe(pngRow.sha256);
        expect(PNG_ALLOWED_LICENSES as readonly string[]).toContain(pngRow.license);
      } else if (origRow) {
        seenOriginalPngs += 1;
        expect(publicPath.startsWith('sprites/original/'), `original PNG outside sprites/original/: ${publicPath}`).toBe(true);
        expect(referencedFiles.has(publicPath), `orphan original PNG not referenced by any doc: ${publicPath}`).toBe(true);
        expect(sha256Hex(bytes), `SHA-256 drift on original ${publicPath}`).toBe(origRow.sha256);
        expect(bytes.byteLength, `original PNG exceeds ${ORIGINAL_PNG_MAX_BYTES} bytes: ${publicPath}`).toBeLessThanOrEqual(
          ORIGINAL_PNG_MAX_BYTES,
        );
      } else if (noticeRow) {
        seenNotices += 1;
        expect(sha256Hex(bytes), `SHA-256 drift on notice ${publicPath}`).toBe(noticeRow.sha256);
        expect(() => UTF8_STRICT.decode(bytes), `invalid UTF-8 in notice ${publicPath}`).not.toThrow();
        expect(bytes.byteLength).toBeGreaterThan(0);
      } else if (isCredits) {
        seenNotices += 1;
        expect(UTF8_STRICT.decode(bytes)).toBe(expectedCredits);
        expect(bytes.byteLength).toBeGreaterThan(0);
      }
    }
    expect(seenUpstreamPngs).toBe(140);
    expect(seenOriginalPngs).toBe(PNG_ORIGINAL_PROVENANCE.length);
    expect(seenNotices).toBe(SERVED_SPRITE_NOTICE_PATHS.length);

    for (const doc of PNG_SPRITE_DOCS) {
      for (const f of doc.files) {
        if (doc.source === 'original') {
          expect(origByPath.has(f), `${doc.id} references original file without provenance row: ${f}`).toBe(true);
        } else {
          expect(provByPath.has(f), `${doc.id} references file without provenance row: ${f}`).toBe(true);
        }
      }
    }

    // One copy only: none of the six moved notices remain under docs/sprites/.
    const movedFromDocs = [
      'docs/sprites/CREDITS.txt',
      'docs/sprites/licenses/GPL-2.0.txt',
      'docs/sprites/licenses/CC-BY-SA-4.0.txt',
      'docs/sprites/upstream/wesnoth-7284df50/copyright',
      'docs/sprites/upstream/dcss-6c740408/LICENSE',
      'docs/sprites/upstream/crawl-tiles-a6ea1655/ARTISTS.md',
    ];
    for (const oldRel of movedFromDocs) {
      expect(await Bun.file(join(PNG_REPO_ROOT, oldRel)).exists(), `duplicate copy left at ${oldRel}`).toBe(false);
    }
  });

  test('every Wesnoth PNG embedded eXIf/tEXt matches provenance verbatim and every DCSS PNG clears unknown-license exclusion parsed from upstream list (L11)', async () => {
    // L11: dcss-unknown.ts is deleted from src/core; the committed upstream list is parsed directly.
    expect(await Bun.file(join(PNG_REPO_ROOT, 'src/core/registry/sprites/dcss-unknown.ts')).exists()).toBe(false);
    const unknownSet = loadDcssUnknownSet(DCSS_UNKNOWN_LICENSE_PATH);
    const isUnknown = (p: string) => unknownSet.has(baseName(p));
    expect(unknownSet.size).toBeGreaterThan(1000);

    let wesnothCount = 0;
    let dcssCount = 0;

    for (const row of PNG_PROVENANCE) {
      const bytes = loadPublicPng(row.publicPath);
      if (row.source === 'wesnoth-7284df50') {
        wesnothCount += 1;
        const meta = readPngMetadata(bytes);
        expect(meta.carrier, `${row.publicPath} carrier`).toBe(row.carrier);
        expect(meta.carrier).not.toBe('none');
        expect(meta.artist, `${row.publicPath} artist`).toBe(row.artist);
        expect(meta.notice, `${row.publicPath} notice`).toBe(row.notice);
        expect(row.notice).toBe(row.license);
        expect(['GNU GPL v2+', 'CC BY-SA 4.0']).toContain(row.license);
        expect(meta.embeddedDate).toBe(row.embeddedDate);
      } else {
        dcssCount += 1;
        expect(isUnknown(row.upstreamPath), `${row.upstreamPath} on unknown-license list`).toBe(false);
        expect(row.license).toBe('GPL-2.0-or-later');
        expect(row.artist).toBe('not recorded per tile');
      }
    }

    expect(wesnothCount).toBe(138);
    expect(dcssCount).toBe(2);

    // Spot-check UTF-8 preservation on Marcus Rosén and Rule 7 exclusions on known DCSS tiles.
    const shockStill = PNG_PROVENANCE.find(r => r.upstreamPath.endsWith('shocktrooper.png'));
    expect(shockStill?.artist).toBe('Marcus Rosén(sleepwalker);(doofus-01)');
    expect(isUnknown('mummy.png')).toBe(true);
    expect(isUnknown('crawl-ref/source/rltiles/mon/demons/shadow_demon.png')).toBe(true);
    expect(isUnknown('orc_warlord.png')).toBe(true);
    expect(isUnknown('flayed_ghost.png')).toBe(false);
    expect(isUnknown('shadow_formicid.png')).toBe(false);
  });

  test('metadata reader refuses duplicate tEXt keywords, conflicting eXIf/tEXt, and invalid UTF-8', async () => {
    const basePng = await encodePng(1, 1, new Uint8Array([255, 255, 255, 255]));
    const enc = new TextEncoder();
    const textChunk = (k: string, v: string) =>
      makePngChunk('tEXt', new Uint8Array([...enc.encode(k), 0, ...enc.encode(v)]));

    // Duplicate Artist tEXt -> refused
    const dupPng = injectChunkBeforeIend(
      injectChunkBeforeIend(basePng, textChunk('Artist', 'A')),
      textChunk('Artist', 'B'),
    );
    expect(() => readPngMetadata(dupPng)).toThrow(/Duplicate tEXt/);

    // Invalid UTF-8 bytes in tEXt value -> refused
    const badUtf8Data = new Uint8Array([...enc.encode('Artist'), 0, 0xff, 0xfe]);
    const badUtf8Png = injectChunkBeforeIend(basePng, makePngChunk('tEXt', badUtf8Data));
    expect(() => readPngMetadata(badUtf8Png)).toThrow();

    // Conflicting eXIf + tEXt Artist on a real Wesnoth PNG -> refused
    const realWesnoth = loadPublicPng(
      'sprites/wesnoth-7284df50/data/core/images/units/human-outlaws/assassin.png',
    );
    const conflictPng = injectChunkBeforeIend(realWesnoth, textChunk('Artist', 'Different Artist'));
    expect(() => readPngMetadata(conflictPng)).toThrow(/Conflicting Artist/);
  });

  test('public/sprites/CREDITS.txt matches formatPngCredits(PNG_PROVENANCE, PNG_ORIGINAL_PROVENANCE) byte-for-byte with honest references, edits, licenses, and no prompts (F2/F3)', () => {
    const diskCredits = readFileSync(SPRITE_CREDITS_PATH, 'utf8');
    const expected = formatPngCredits(PNG_PROVENANCE, PNG_ORIGINAL_PROVENANCE);
    expect(diskCredits).toBe(expected);
    expect(diskCredits).not.toContain('TODO(copy)');
    expect(diskCredits).not.toContain('| prompt:');
    expect(new TextEncoder().encode(diskCredits).byteLength).toBeLessThan(95_000);

    const creditLines = diskCredits.split('\n');
    expect(creditLines[1]).toContain('src/core/registry/sprites/credits.ts');
    expect(creditLines[1]).toContain('src/core/registry/sprites/png-provenance.ts');
    expect(creditLines[1]).toContain('src/core/registry/sprites/png-original-provenance.ts');

    expect(diskCredits).toContain('licenses/GPL-2.0.txt');
    expect(diskCredits).toContain('licenses/CC-BY-SA-4.0.txt');
    expect(diskCredits).toContain('wesnoth-7284df50/copyright');
    expect(diskCredits).toContain('dcss-6c740408/LICENSE');
    expect(diskCredits).toContain('crawl-tiles-a6ea1655/ARTISTS.md');
    const upstreamByPath = new Map(PNG_PROVENANCE.map(r => [r.publicPath, r]));
    for (const row of PNG_PROVENANCE) {
      expect(diskCredits).toContain(row.artist);
      expect(diskCredits).toContain(row.license);
      expect(diskCredits).toContain(`${row.repo}/blob/${row.commit}/${row.upstreamPath}`);
      expect(row.drawEffects).toContain('and may be mirrored');
    }
    expect(diskCredits).toContain('PROJECT SPRITE ART (public/sprites/original/)');
    const lineByPath = new Map<string, string>();
    for (const line of creditLines) {
      const idx = line.indexOf(' | ');
      if (idx > 0) lineByPath.set(line.slice(0, idx), line);
    }
    for (const row of PNG_ORIGINAL_PROVENANCE) {
      expect('prompt' in row, `served provenance row ${row.publicPath} must not carry prompt (F3)`).toBe(false);
      const line = lineByPath.get(row.publicPath);
      expect(line, `missing CREDITS.txt line for ${row.publicPath}`).toBeDefined();
      expect(line).toContain(`made with: ${row.generator}`);
      expect(line).toContain(`date: ${row.createdDate}`);
      expect(row.createdDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(row.artist.length).toBeGreaterThan(0);
      expect(line).toContain(`artist: ${row.artist}`);
      expect(row.licenses.length).toBeGreaterThan(0);
      for (const lic of row.licenses) {
        expect(PNG_ALLOWED_LICENSES as readonly string[]).toContain(lic);
        expect(line).toContain(`${lic} (${PNG_LICENSE_URLS[lic]})`);
      }
      if (row.references.length > 0) {
        expect(row.derivedFrom).toBe('Battle for Wesnoth');
        expect(line).toContain('derived from: Battle for Wesnoth');
        for (const ref of row.references) {
          expect(upstreamByPath.has(ref), `unknown reference ${ref} on ${row.publicPath}`).toBe(true);
          expect(line).toContain(ref);
        }
      } else {
        expect(line).toContain('references: none');
      }
      if (row.edits.length > 0) {
        for (const edit of row.edits) expect(line).toContain(edit);
      } else {
        expect(line).toContain('edits: none');
      }
      expect(row.drawEffects).toContain('and may be mirrored');
      expect(line).toContain(`changes: ${row.drawEffects}`);
    }

    // Reproducible prompts catalog keeps prompts while matching references, edits, and dates on every served row.
    const spec = loadOriginalArtSpec();
    expect(spec.figures.length).toBe(PNG_ORIGINAL_PROVENANCE.length);
    for (const fig of spec.figures) {
      expect(fig.prompt.trim().length).toBeGreaterThan(20);
      expect(diskCredits).not.toContain(fig.prompt);
      expect(Array.isArray(fig.references)).toBe(true);
      expect(fig.references.length, `all 37 current figures were generated with Wesnoth references: ${fig.id}`).toBeGreaterThan(0);
      expect(Array.isArray(fig.edits)).toBe(true);
      const prov = PNG_ORIGINAL_PROVENANCE.find(r => r.publicPath === fig.publicPath);
      expect(prov, `missing original provenance row for ${fig.id}`).toBeDefined();
      expect(prov?.docs).toContain(fig.id);
      expect(prov?.createdDate).toBe(fig.createdDate);
      expect(prov?.references).toEqual(fig.references);
      expect(prov?.edits).toEqual(fig.edits);
    }

    // F2 spot checks: the 4 A6 figures carry explicit Wesnoth references, and A8 hand edits are recorded on Vulcan + Ant Soldier.
    for (const id of ['enemy-ice-bear', 'enemy-ant-guard', 'enemy-last-angel', 'enemy-head-usher']) {
      const prov = PNG_ORIGINAL_PROVENANCE.find(r => r.docs.includes(id));
      expect(prov?.references.length, `${id} references`).toBe(2);
    }
    const vulcan = PNG_ORIGINAL_PROVENANCE.find(r => r.docs.includes('enemy-vulcan'));
    const antSoldier = PNG_ORIGINAL_PROVENANCE.find(r => r.docs.includes('enemy-ant-soldier'));
    expect(vulcan?.edits.length).toBe(1);
    expect(vulcan?.edits[0]).toContain('whip');
    expect(vulcan?.edits[0]).toContain('2026-12-09');
    expect(antSoldier?.edits.length).toBe(1);
    expect(antSoldier?.edits[0]).toContain('antennae');
    expect(antSoldier?.edits[0]).toContain('2026-12-09');
    expect(PNG_ORIGINAL_PROVENANCE.filter(r => r.edits.length > 0).length).toBe(2);
  });

  test('deriveOriginalAttribution handles unreferenced originals, Wesnoth-derived rows, and rejects invalid catalog entries (F2)', () => {
    const upstreamByPath = new Map(PNG_PROVENANCE.map(r => [r.publicPath, r]));

    // 1. Zero-reference original keeps original statement and gets an explicit CC BY-SA 4.0 license.
    const unref = deriveOriginalAttribution({ id: 'enemy-test-unref', references: [], edits: [] }, upstreamByPath);
    expect(unref).toEqual({
      derivedFrom: null,
      artist: 'The Hunter System',
      references: [],
      edits: [],
      licenses: ['CC BY-SA 4.0'],
      drawEffects: 'original art, and may be mirrored',
    });
    const unrefCredits = formatPngCredits([], [
      {
        source: 'original',
        publicPath: 'sprites/original/test-unref.png',
        sha256: '0'.repeat(64),
        generator: 'Nano Banana 3 via Antigravity',
        createdDate: '2026-12-09',
        ...unref,
        docs: ['enemy-test-unref'],
      },
    ]);
    expect(unrefCredits).toContain(
      'sprites/original/test-unref.png | made with: Nano Banana 3 via Antigravity | date: 2026-12-09 | artist: The Hunter System | references: none | edits: none | license: CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/) | changes: original art, and may be mirrored',
    );
    expect(unrefCredits).not.toContain('derived from: ');

    // 2. GPL-only Wesnoth refs derive GNU GPL v2+ only; mixed refs derive GNU GPL v2+ and CC BY-SA 4.0.
    const gplOnly = deriveOriginalAttribution(
      {
        id: 'enemy-test-gpl',
        references: [
          'sprites/wesnoth-7284df50/data/core/images/units/undead-necromancers/necromancer.png',
          'sprites/wesnoth-7284df50/data/core/images/units/human-loyalists/siegetrooper.png',
        ],
        edits: [],
      },
      upstreamByPath,
    );
    expect(gplOnly.derivedFrom).toBe('Battle for Wesnoth');
    expect(gplOnly.licenses).toEqual(['GNU GPL v2+']);
    expect(gplOnly.artist).toBe('unknown;(doofus-01);Marcus Rosén(sleepwalker)');

    const mixed = deriveOriginalAttribution(
      {
        id: 'enemy-test-mixed',
        references: [
          'sprites/wesnoth-7284df50/data/core/images/units/trolls/great-troll.png',
          'sprites/wesnoth-7284df50/data/core/images/units/human-loyalists/shocktrooper.png',
        ],
        edits: ['horn tip cleaned by hand, 2026-12-09'],
      },
      upstreamByPath,
    );
    expect(mixed.licenses).toEqual(['GNU GPL v2+', 'CC BY-SA 4.0']);
    expect(mixed.edits).toEqual(['horn tip cleaned by hand, 2026-12-09']);

    // 3. Invalid inputs fail closed.
    expect(() =>
      deriveOriginalAttribution({ id: 'bad-ref', references: ['sprites/wesnoth-7284df50/missing.png'], edits: [] }, upstreamByPath),
    ).toThrow(/not in PNG_PROVENANCE/);
    expect(() =>
      deriveOriginalAttribution(
        {
          id: 'dup-ref',
          references: [
            'sprites/wesnoth-7284df50/data/core/images/units/trolls/great-troll.png',
            'sprites/wesnoth-7284df50/data/core/images/units/trolls/great-troll.png',
          ],
          edits: [],
        },
        upstreamByPath,
      ),
    ).toThrow(/duplicate reference/);
    expect(() =>
      deriveOriginalAttribution({ id: 'blank-edit', references: [], edits: ['   '] }, upstreamByPath),
    ).toThrow(/non-empty strings/);
  });

  test('credits gate (Fable r29): src/ cannot import sprite figure manifests unless build serves all six notices and rulesref links CREDITS.txt', async () => {
    const { files } = await buildApp();
    const rulesrefSource = readFileSync(join(PNG_REPO_ROOT, 'src/views/rulesref.js'), 'utf8');
    const rulesTextSource = readFileSync(join(PNG_REPO_ROOT, 'src/core/rules-text.ts'), 'utf8');

    const srcFiles = walkAllFiles(join(PNG_REPO_ROOT, 'src')).filter(p => /\.(?:ts|js)$/.test(p));
    const srcImportsManifest = srcFiles.some(p => {
      if (p.replace(/\\/g, '/').includes('/src/core/registry/sprites/')) return false;
      const src = readFileSync(p, 'utf8');
      return /sprites\/(?:figures|png-manifest|png-original)\.ts/.test(src);
    });
    expect(srcImportsManifest).toBe(true);

    // Live repo check (runs both unconditionally on the served notices and when src imports png-manifest).
    expect(() =>
      checkSpriteCreditsGate({ srcImportsManifest: true, builtFiles: files, rulesrefSource, rulesTextSource }),
    ).not.toThrow();
    expect(() =>
      checkSpriteCreditsGate({ srcImportsManifest, builtFiles: files, rulesrefSource, rulesTextSource }),
    ).not.toThrow();

    // Gate refusal checks: missing notice file or missing rulesref link must throw when src imports manifest.
    const missingOne = new Map(files);
    missingOne.delete('/sprites/CREDITS.txt');
    expect(() =>
      checkSpriteCreditsGate({ srcImportsManifest: true, builtFiles: missingOne, rulesrefSource, rulesTextSource }),
    ).toThrow(/build does not serve \/sprites\/CREDITS\.txt/);

    expect(() =>
      checkSpriteCreditsGate({
        srcImportsManifest: true,
        builtFiles: files,
        rulesrefSource: 'const creditHtml = () => iconCreditLine();',
        rulesTextSource,
      }),
    ).toThrow(/does not link sprites\/CREDITS\.txt/);
  });

  test('all PNG documents pass Reading B box, Rule 27 contact, clip caps, and feel defaults (scale 1, soft alpha)', async () => {
    expect(PNG_HUNTER_DOCS.length).toBe(8);
    expect(PNG_ENEMY_DOCS.length).toBe(44);
    expect(PNG_SPRITE_DOCS.length).toBe(52);

    const ids = new Set<string>();
    for (const doc of PNG_SPRITE_DOCS) {
      expect(ids.has(doc.id), `duplicate PNG doc id ${doc.id}`).toBe(false);
      ids.add(doc.id);
      expect(doc.draw.scale).toBe(1);
      expect(doc.draw.alpha).toBe('soft');
      if (doc.source === 'wesnoth-7284df50') {
        expect(doc.draw.wesnothShadow).toBe('drop');
      } else {
        expect(doc.draw.wesnothShadow).toBe('keep');
      }

      // Rule 20: every hunter has at least one upstream attack or cast clip.
      if (doc.role === 'hunter') {
        expect(doc.footprint).toEqual({ w: 1, h: 1 });
        const hasAttack = SPRITE_ATTACK_CLIPS.some(c => doc.clips[c] !== undefined);
        expect(hasAttack, `${doc.id} missing upstream attack/cast clip (Rule 20)`).toBe(true);
      }

      const res = await validatePngDoc(doc, loadPublicPng);
      expect(res.box).toEqual(pngDocBox(doc.footprint, doc.anchor, doc.feetY));
    }

    // Verify expected multi-tile footprints on boss/large enemies.
    expect(PNG_SPRITE_BY_ID['enemy-giant']?.footprint).toEqual({ w: 2, h: 2 });
    expect(PNG_SPRITE_BY_ID['enemy-gate-troll']?.footprint).toEqual({ w: 2, h: 2 });
    expect(PNG_SPRITE_BY_ID['enemy-vault-giant']?.footprint).toEqual({ w: 2, h: 2 });
    expect(PNG_SPRITE_BY_ID['enemy-kamish']?.footprint).toEqual({ w: 3, h: 3 });
  });

  test('great-troll-attack-2 measures x -10..57 in still columns, and validatePngDoc refuses PNG header mismatches', async () => {
    const giant = PNG_SPRITE_BY_ID['enemy-giant']!;
    expect(giant.canvas).toEqual({ w: 82, h: 82 });
    expect(giant.anchor).toEqual({ x: 41, y: 41 });
    expect(giant.fullReach).toEqual({ minX: -10, maxX: 84, minY: 0, maxY: 71 });

    const atk2Idx = giant.files.findIndex(f => f.endsWith('/great-troll-attack-2.png'));
    expect(atk2Idx).toBeGreaterThan(0);
    const atk2Meta = giant.fileMeta[atk2Idx]!;
    expect(atk2Meta).toEqual({ w: 104, h: 82, offsetX: -11, offsetY: 0 });

    const atk2Decoded = await decodePngRgba(loadPublicPng(giant.files[atk2Idx]!));
    expect(atk2Decoded.width).toBe(104);
    expect(atk2Decoded.height).toBe(82);
    const atk2Measure = measurePngFrame(
      atk2Decoded,
      giant.anchor.x,
      giant.draw.wesnothShadow === 'drop',
      atk2Meta.offsetX,
      atk2Meta.offsetY,
    );
    expect(atk2Measure.bounds).not.toBeNull();
    expect(atk2Measure.bounds!.minX).toBe(-10);
    expect(atk2Measure.bounds!.maxX).toBe(57);

    // Every file of every document matches its recorded PNG header dimensions.
    const badGiant: SpritePngDoc = {
      ...giant,
      fileMeta: giant.fileMeta.map((m, idx) => (idx === atk2Idx ? { ...m, w: 82 } : m)),
    };
    await expect(validatePngDoc(badGiant, loadPublicPng)).rejects.toThrow(/PNG header 104x82 does not match recorded 82x82/);

    // Reading B is ruled on kamish, and DCSS unknown-license list lives in docs/sprites/upstream/ (L11).
    expect(PNG_SPRITE_BY_ID['enemy-kamish']?.notes ?? '').not.toContain('not a ruling');

    // L12: validator re-derives every frame offset from still center minus frame center; troll's -11 is derived and tampered offsets fail.
    expect(frameStillOffset(frameHexPoint(82, 82), frameHexPoint(104, 82))).toEqual({ offsetX: -11, offsetY: 0 });
    const badOffsetGiant: SpritePngDoc = {
      ...giant,
      fileMeta: giant.fileMeta.map((m, idx) => (idx === atk2Idx ? { ...m, offsetX: 0 } : m)),
    };
    await expect(validatePngDoc(badOffsetGiant, loadPublicPng)).rejects.toThrow(
      /recorded offset \(0, 0\) does not match derived \(-11, 0\)/,
    );
    const badOffsetYGiant: SpritePngDoc = {
      ...giant,
      fileMeta: giant.fileMeta.map((m, idx) => (idx === atk2Idx ? { ...m, offsetY: 1 } : m)),
    };
    await expect(validatePngDoc(badOffsetYGiant, loadPublicPng)).rejects.toThrow(
      /recorded offset \(-11, 1\) does not match derived \(-11, 0\)/,
    );
  });

  test('L5 and L8: Wesnoth shadow measuring keys on source (keep measures identical feet) and team overrides refuse unknown keys', async () => {
    const assassin = PNG_SPRITE_BY_ID['hunter-assassin']!;
    expect(shouldDropShadowForMeasure('wesnoth-7284df50')).toBe(true);
    expect(shouldDropShadowForMeasure('dcss-6c740408')).toBe(false);

    // L5: setting wesnothShadow: 'keep' on a Wesnoth doc still drops shadows when measuring, producing identical feet/box/Rule 27.
    const dropRes = await validatePngDoc(assassin, loadPublicPng);
    const keepDoc: SpritePngDoc = {
      ...assassin,
      draw: { ...assassin.draw, wesnothShadow: 'keep' },
    };
    const keepRes = await validatePngDoc(keepDoc, loadPublicPng);
    expect(keepRes).toEqual(dropRes);

    // L8: valid key from the 19 WESNOTH_TEAM_COLORS validates; mistyped/unknown key is refused by validator and lookup builder.
    const validOverrideDoc: SpritePngDoc = {
      ...assassin,
      accent: { kind: 'team', overrides: { '#ec008c': 3 } },
    };
    await expect(validatePngDoc(validOverrideDoc, loadPublicPng)).resolves.toEqual(dropRes);

    const badOverride = { '#ec008d': 4 } as unknown as SpriteTeamOverride;
    const badOverrideDoc: SpritePngDoc = {
      ...assassin,
      accent: { kind: 'team', overrides: badOverride },
    };
    await expect(validatePngDoc(badOverrideDoc, loadPublicPng)).rejects.toThrow(
      /invalid team-color override key '#ec008d'/,
    );
    expect(() => buildTeamColorLookup(accentRampOf('#4dd8ff'), { '#ff00ff': 2 } as unknown as SpriteTeamOverride)).toThrow(
      /invalid team-color override key '#ff00ff'/,
    );
  });

  test('L9 (unit part): core PNG decoder + recolorPngRgba match checker decode byte-for-byte across all 148 files', async () => {
    const seen = new Set<string>();
    const edgeInflate = async (zlibBytes: Uint8Array): Promise<Uint8Array> => {
      const ds = new DecompressionStream('deflate');
      const writer = ds.writable.getWriter();
      await writer.write(new Uint8Array(zlibBytes));
      await writer.close();
      return new Uint8Array(await new Response(ds.readable).arrayBuffer());
    };

    for (const doc of PNG_SPRITE_DOCS) {
      for (const relPath of doc.files) {
        const bytes = loadPublicPng(relPath);
        const checkerDecoded = await decodePngRgba(bytes);
        const coreDecomp = await decodePngCore(bytes, zlibInflate);
        const edgeDecoded = await decodePngCore(bytes, edgeInflate);

        expect(coreDecomp.width).toBe(checkerDecoded.width);
        expect(coreDecomp.height).toBe(checkerDecoded.height);
        expect(edgeDecoded.width).toBe(checkerDecoded.width);
        expect(edgeDecoded.height).toBe(checkerDecoded.height);

        const checkerRgbaHash = sha256Hex(checkerDecoded.rgba);
        expect(sha256Hex(coreDecomp.rgba), `${relPath} core decode hash`).toBe(checkerRgbaHash);
        expect(sha256Hex(edgeDecoded.rgba), `${relPath} edge inflate decode hash`).toBe(checkerRgbaHash);

        const checkerRecolored = recolorPngRgba(
          checkerDecoded.rgba,
          doc.draw,
          doc.accent,
          DEFAULT_SPRITE_LOOK.accentHex,
        );
        const edgeRecolored = recolorPngRgba(
          edgeDecoded.rgba,
          doc.draw,
          doc.accent,
          DEFAULT_SPRITE_LOOK.accentHex,
        );
        expect(sha256Hex(edgeRecolored), `${doc.id} ${relPath} recolored hash`).toBe(sha256Hex(checkerRecolored));
        seen.add(relPath);
      }
    }
    expect(seen.size).toBe(PNG_PROVENANCE.length + PNG_ORIGINAL_PROVENANCE.length);
  });

  test('validatePngDoc refuses out-of-box frames, undersized dragon footprint, Rule 27 violations, and >32-entry clips', async () => {
    const kamish = PNG_SPRITE_BY_ID['enemy-kamish']!;
    // Under Reading B box (Rule 13), skeletal dragon fits 3x3 and MUST be refused at 2x2.
    const kamish2x2: SpritePngDoc = { ...kamish, footprint: { w: 2, h: 2 } };
    await expect(validatePngDoc(kamish2x2, loadPublicPng)).rejects.toThrow(/exceed box/);

    // Synthetic out-of-box frame: 100x100 canvas with standing feet at (50, 50), 1x1 box is x 2..97, y -41..58.
    // A second frame with one pixel at (0, 50) (x=0 < minX=2) MUST be refused.
    const stillRgba = new Uint8Array(100 * 100 * 4);
    const setPx = (buf: Uint8Array, w: number, x: number, y: number) => {
      const i = (y * w + x) * 4;
      buf[i] = 200;
      buf[i + 1] = 200;
      buf[i + 2] = 200;
      buf[i + 3] = 255;
    };
    setPx(stillRgba, 100, 50, 50);
    const stillPng = await encodePng(100, 100, stillRgba);

    const outRgba = new Uint8Array(100 * 100 * 4);
    setPx(outRgba, 100, 0, 50); // outside box minX = 50 - 20 - 28 = 2
    const outPng = await encodePng(100, 100, outRgba);

    const syntheticDoc: SpritePngDoc = {
      kind: 'png',
      id: 'test-out-of-box',
      role: 'enemy',
      source: 'dcss-6c740408',
      footprint: { w: 1, h: 1 },
      canvas: { w: 100, h: 100 },
      anchor: { x: 50, y: 50 },
      feetY: 50,
      standingReach: { minX: 50, maxX: 50, minY: 50, maxY: 50 },
      fullReach: { minX: 0, maxX: 50, minY: 50, maxY: 50 },
      files: ['synthetic/still.png', 'synthetic/out.png'],
      fileMeta: [
        { w: 100, h: 100, offsetX: 0, offsetY: 0 },
        { w: 100, h: 100, offsetX: 0, offsetY: 0 },
      ],
      clips: {
        idle: { frames: [0], durations: [1000] },
        slash: { frames: [0, 1], durations: [100, 100], contact: 1 },
      },
      accent: { kind: 'none' },
      draw: { scale: 1, alpha: 'soft', wesnothShadow: 'keep' },
    };
    const memLoader = (p: string) => (p === 'synthetic/still.png' ? stillPng : outPng);
    await expect(validatePngDoc(syntheticDoc, memLoader)).rejects.toThrow(/exceed box/);

    // Synthetic Rule 27 violation: standing pixel at x = 29 when anchor.x = 50 (leftReach = 21 > max 20).
    const wideFeetRgba = new Uint8Array(100 * 100 * 4);
    setPx(wideFeetRgba, 100, 29, 50);
    setPx(wideFeetRgba, 100, 50, 50);
    const wideFeetPng = await encodePng(100, 100, wideFeetRgba);
    const r27Doc: SpritePngDoc = {
      ...syntheticDoc,
      id: 'test-rule27-fail',
      standingReach: { minX: 29, maxX: 50, minY: 50, maxY: 50 },
      fullReach: { minX: 29, maxX: 50, minY: 50, maxY: 50 },
      files: ['synthetic/wide.png'],
      fileMeta: [{ w: 100, h: 100, offsetX: 0, offsetY: 0 }],
      clips: { idle: { frames: [0], durations: [1000] } },
    };
    await expect(validatePngDoc(r27Doc, () => wideFeetPng)).rejects.toThrow(/Rule 27/);

    // Synthetic >32 clip entries refusal.
    const tooLongDoc: SpritePngDoc = {
      ...syntheticDoc,
      id: 'test-clip-cap',
      fullReach: { minX: 50, maxX: 50, minY: 50, maxY: 50 },
      files: ['synthetic/still.png'],
      fileMeta: [{ w: 100, h: 100, offsetX: 0, offsetY: 0 }],
      clips: {
        idle: {
          frames: Array.from({ length: SPRITE_PNG_MAX_CLIP_ENTRIES + 1 }, () => 0),
          durations: Array.from({ length: SPRITE_PNG_MAX_CLIP_ENTRIES + 1 }, () => 100),
        },
      },
    };
    await expect(validatePngDoc(tooLongDoc, () => stillPng)).rejects.toThrow(/entry count/);
  });

  test('Wesnoth clips carry whole upstream cfg sequences and durations (with adept+female down omitted as feel pick)', () => {
    const namesOf = (docId: string, clipName: keyof SpritePngDoc['clips']) => {
      const doc = PNG_SPRITE_BY_ID[docId]!;
      const clip = doc.clips[clipName]!;
      return {
        files: clip.frames.map(i => baseName(doc.files[i]!)),
        durations: [...clip.durations],
        contact: clip.contact,
      };
    };

    // Adept male: full 21-frame idle_long, 8-frame cast, 3-frame hurt, 8-frame die.
    const adeptIdle = namesOf('hunter-adept', 'idle');
    expect(adeptIdle.files.length).toBe(21);
    expect(adeptIdle.files[0]).toBe('adept-idle-long-1.png');
    expect(adeptIdle.files[20]).toBe('adept-idle-long-21.png');
    expect(adeptIdle.durations.every(d => d === 125)).toBe(true);
    expect(namesOf('hunter-adept', 'cast')).toEqual({
      files: [
        'adept.png',
        'adept-magic-1.png',
        'adept-magic-2.png',
        'adept-magic-3.png',
        'adept-magic-3.png',
        'adept-magic-2.png',
        'adept-magic-1.png',
        'adept.png',
      ],
      durations: [25, 35, 75, 15, 300, 50, 50, 60],
      contact: 4,
    });
    expect(namesOf('hunter-adept', 'down').durations).toEqual([100, 100, 100, 100, 120, 120, 140, 120]);

    // Adept female: cfg idle (150ms), cfg chill wave (20ms on magic-3 entry), down omitted as feel pick.
    expect(namesOf('hunter-adept-female', 'idle')).toEqual({
      files: ['adept+female.png'],
      durations: [150],
      contact: undefined,
    });
    expect(namesOf('hunter-adept-female', 'cast').durations).toEqual([25, 35, 75, 20, 300, 50, 50, 60]);
    expect(PNG_SPRITE_BY_ID['hunter-adept-female']!.clips.down).toBeUndefined();

    // Nightgaunt: 8-frame hover idle + 8-frame move + dual claw attacks + defend.
    expect(namesOf('enemy-nightgaunt', 'idle').durations).toEqual([450, 350, 500, 300, 450, 350, 500, 300]);
    expect(namesOf('enemy-nightgaunt', 'move').durations).toEqual([500, 500, 500, 500, 500, 500, 500, 500]);
    expect(namesOf('enemy-nightgaunt', 'slash').files).toEqual([
      'nightgaunt-attack-1.png',
      'nightgaunt-attack-2.png',
      'nightgaunt-attack-3a.png',
      'nightgaunt-attack-4a.png',
      'nightgaunt.png',
    ]);

    // Skeletal dragon: 9-frame combat stance + 3-frame defend (no trim).
    expect(namesOf('enemy-kamish', 'idle').durations).toEqual([700, 400, 800, 400, 250, 350, 600, 900, 400]);
    expect(namesOf('enemy-kamish', 'hurt')).toEqual({
      files: ['skeletal-dragon-defend1.png', 'skeletal-dragon-defend2.png', 'skeletal-dragon-defend1.png'],
      durations: [1, 250, 1],
      contact: undefined,
    });

    // resolvePngClip fallback rules mirror cut-1 resolveClip.
    const shock = PNG_SPRITE_BY_ID['hunter-shocktrooper']!;
    expect(resolvePngClip(shock.clips, 'slash')).toEqual(shock.clips.cleave!);
    expect(resolvePngClip(shock.clips, 'down')).toEqual({ frames: [0], durations: [1000] });
  });

  test('L6 macro expansion: expands only DEFENSE_ANIM, DEFENSE_ANIM_RANGE, and DEFENSE_ANIM_FILTERED from animation-utils.cfg', () => {
    const macroSource = readFileSync(WESNOTH_ANIMATION_MACROS_PATH, 'utf8');
    const macros = parseWmlMacroDefs(macroSource, WESNOTH_ALLOWED_MACROS);
    expect([...macros.keys()].sort()).toEqual(['DEFENSE_ANIM', 'DEFENSE_ANIM_FILTERED', 'DEFENSE_ANIM_RANGE']);

    // 1. DEFENSE_ANIM
    const defExpanded = expandWmlMacros(
      '[unit_type]\n{DEFENSE_ANIM "units/a-def2.png" "units/a-def1.png" {SOUND_LIST:HUMAN_HIT} }\n[/unit_type]',
      macros,
    );
    const defNode = parseWmlTree(defExpanded).children[0]!.children.find(c => c.tag === 'defend')!;
    expect(defNode.attrs.start_time).toBe('-126');
    expect(defNode.children.find(c => c.tag === 'frame')?.attrs.image).toBe('units/a-def1.png:1,units/a-def2.png:250,units/a-def1.png:1');

    // 2. DEFENSE_ANIM_RANGE
    const rangeExpanded = expandWmlMacros(
      '[unit_type]\n{DEFENSE_ANIM_RANGE "units/b-def.png" "units/b.png" {SOUND_LIST:HUMAN_HIT} melee}\n[/unit_type]',
      macros,
    );
    const rangeNode = parseWmlTree(rangeExpanded).children[0]!.children.find(c => c.tag === 'defend')!;
    expect(rangeNode.attrs.start_time).toBe('-126');
    expect(rangeNode.children.find(c => c.tag === 'filter_attack')?.attrs.range).toBe('melee');
    expect(rangeNode.children.find(c => c.tag === 'frame')?.attrs.image).toBe('units/b.png:1,units/b-def.png:250,units/b.png:1');

    // 3. DEFENSE_ANIM_FILTERED
    const filtExpanded = expandWmlMacros(
      '[unit_type]\n{DEFENSE_ANIM_FILTERED "units/d-def2.png" "units/d-def1.png" {SOUND_LIST:SKELETON_BIG_HIT} directional_x,y=2,-22}\n[/unit_type]',
      macros,
    );
    const filtNode = parseWmlTree(filtExpanded).children[0]!.children.find(c => c.tag === 'defend')!;
    expect(filtNode.attrs.start_time).toBe('-126');
    expect(filtNode.attrs['directional_x,y']).toBe('2,-22');
    expect(filtNode.children.find(c => c.tag === 'frame')?.attrs.image).toBe('units/d-def1.png:1,units/d-def2.png:250,units/d-def1.png:1');

    // Unlisted macros (such as LEADING_ANIM) stay unexpanded.
    const unlisted = expandWmlMacros('{LEADING_ANIM "units/x.png" "units/y.png" -1,-2}', macros);
    expect(unlisted).toContain('{LEADING_ANIM');
  });

  test('L6 and L7: every Wesnoth clip re-derives files, durations, and startTime from committed cfgs, and every contact is time-0 derived or marked contactPick', async () => {
    expect(UNPARSEABLE_CFG_CLIPS).toEqual([]);
    const macrosSource = readFileSync(WESNOTH_ANIMATION_MACROS_PATH, 'utf8');
    const wesnothPrefix = 'sprites/wesnoth-7284df50/data/core/images/units/';
    let wesnothClipCount = 0;
    let derivedContactCount = 0;
    const markedPicks: string[] = [];

    for (const doc of PNG_SPRITE_DOCS) {
      if (doc.source !== 'wesnoth-7284df50') continue;
      for (const clipName of SPRITE_CLIP_NAMES) {
        const clip = doc.clips[clipName];
        if (!clip) continue;
        wesnothClipCount += 1;
        expect(clip.cfg, `${doc.id}.${clipName} missing cfg`).toBeDefined();
        expect(clip.startTime, `${doc.id}.${clipName} missing startTime`).toBeDefined();
        const cfgAbs = join(WESNOTH_UPSTREAM_DIR, clip.cfg!.file);
        expect(await Bun.file(cfgAbs).exists(), `missing committed cfg ${clip.cfg!.file}`).toBe(true);

        const derived = deriveWesnothClipFromCfg(clip.cfg!, { macrosSource });
        const recordedFiles = clip.frames.map(idx => {
          const p = doc.files[idx]!;
          expect(p.startsWith(wesnothPrefix)).toBe(true);
          return p.slice(wesnothPrefix.length);
        });
        expect(recordedFiles, `${doc.id}.${clipName} files`).toEqual([...derived.files]);
        expect([...clip.durations], `${doc.id}.${clipName} durations`).toEqual([...derived.durations]);
        expect(clip.startTime, `${doc.id}.${clipName} startTime`).toBe(derived.startTime);

        if (SPRITE_ATTACK_CLIPS.includes(clipName)) {
          if (clip.contactPick) {
            expect(clip.contact).toBeDefined();
            expect(clip.contactPick.index).toBe(clip.contact!);
            expect(clip.contactPick.note.trim().length).toBeGreaterThan(0);
            markedPicks.push(`${doc.id}.${clipName}`);
          } else {
            expect(deriveClipContact(clip.startTime!, clip.durations), `${doc.id}.${clipName} derived contact`).toBe(
              clip.contact!,
            );
            derivedContactCount += 1;
          }
        }
      }
    }

    expect(wesnothClipCount).toBe(49);
    expect(derivedContactCount).toBe(16);
    expect(markedPicks.sort()).toEqual([
      'enemy-igris.shot',
      'hunter-adept.cast',
      'hunter-assassin-female.shot',
      'hunter-assassin.shot',
      'hunter-huntsman.shot',
    ]);
    // L7 specific check: enemy-igris cleave moved from 3 to 4 (derived from start_time=-300, entry 4 is [-25, +75)).
    expect(PNG_SPRITE_BY_ID['enemy-igris']!.clips.cleave!.contact).toBe(4);
    expect(PNG_SPRITE_BY_ID['enemy-igris']!.clips.cleave!.contactPick).toBeUndefined();

    // Validator refusals for L6/L7 violations.
    const igris = PNG_SPRITE_BY_ID['enemy-igris']!;
    const badContact: SpritePngDoc = {
      ...igris,
      clips: { ...igris.clips, cleave: { ...igris.clips.cleave!, contact: 3 } },
    };
    await expect(validatePngDoc(badContact, loadPublicPng)).rejects.toThrow(/contact 3 !== derived time-0 entry 4/);

    const badPickMismatch: SpritePngDoc = {
      ...igris,
      clips: {
        ...igris.clips,
        shot: { ...igris.clips.shot!, contactPick: { index: 2, note: 'mismatch' } },
      },
    };
    await expect(validatePngDoc(badPickMismatch, loadPublicPng)).rejects.toThrow(/contactPick\.index 2 !== contact 1/);

    const missingCfg: SpritePngDoc = {
      ...igris,
      clips: {
        ...igris.clips,
        idle: { frames: igris.clips.idle!.frames, durations: igris.clips.idle!.durations },
      },
    };
    await expect(validatePngDoc(missingCfg, loadPublicPng)).rejects.toThrow(/missing cfg/);
  });

  test('draw-time recolour and Rule 11 shadow drop preserve soft alpha and never mutate PNG bytes on disk', async () => {
    expect(WESNOTH_TEAM_COLORS.length).toBe(19);

    // 1. Hunter team recolour + Rule 11 shadow drop on assassin still.
    const assassin = PNG_SPRITE_BY_ID['hunter-assassin']!;
    const assassinPath = assassin.files[0]!;
    const diskBytesBefore = loadPublicPng(assassinPath);
    const shaBefore = sha256Hex(diskBytesBefore);
    const decoded = await decodePngRgba(diskBytesBefore);
    const rgbaCopy = new Uint8Array(decoded.rgba);

    const beforeMeasure = measurePngFrame(decoded, assassin.anchor.x, true);
    expect(beforeMeasure.droppedShadowPixels).toBeGreaterThan(0);

    for (const accentHex of HUNTER_COLORS) {
      const drawn = recolorPngRgba(decoded.rgba, assassin.draw, assassin.accent, accentHex);
      expect(drawn).not.toBe(decoded.rgba);
      // Zero Rule 11 shadow pixels remain after drop.
      for (let i = 0; i < drawn.length; i += 4) {
        expect(isWesnothShadowPixel(drawn[i]!, drawn[i + 1]!, drawn[i + 2]!, drawn[i + 3]!)).toBe(false);
      }
      // At least one pixel was remapped to the target ramp's base accent colour (shade 3 = exact accentHex).
      const target = parseHex(accentHex);
      let matchedBase = 0;
      for (let i = 0; i < drawn.length; i += 4) {
        if (drawn[i + 3]! > 0 && drawn[i] === target.r && drawn[i + 1] === target.g && drawn[i + 2] === target.b) {
          matchedBase += 1;
        }
      }
      expect(matchedBase, `assassin accent ${accentHex} produced 0 base pixels`).toBeGreaterThan(0);
    }

    // Input buffer and disk PNG are 100% untouched.
    expect(decoded.rgba).toEqual(rgbaCopy);
    expect(sha256Hex(loadPublicPng(assassinPath))).toBe(shaBefore);

    // 2. Enemy dark ramps (blood-crimson on igris, charred-ash on giant) remap upstream magenta out.
    const igris = PNG_SPRITE_BY_ID['enemy-igris']!;
    const igrisDecoded = await decodePngRgba(loadPublicPng(igris.files[0]!));
    const igrisDrawn = recolorPngRgba(igrisDecoded.rgba, igris.draw, igris.accent);
    const crimsonRgb = SPRITE_ENEMY_RAMPS['blood-crimson'].map(parseHex);
    let crimsonPixels = 0;
    for (let i = 0; i < igrisDrawn.length; i += 4) {
      if (igrisDrawn[i + 3]! === 0) continue;
      if (crimsonRgb.some(c => c.r === igrisDrawn[i] && c.g === igrisDrawn[i + 1] && c.b === igrisDrawn[i + 2])) {
        crimsonPixels += 1;
      }
    }
    expect(crimsonPixels).toBeGreaterThan(0);

    // 3. Rule 11 stays closed at (23, 0, 53) and (22, 0, 52) with alpha < 250 — (22, 1, 52) is NOT dropped.
    expect(isWesnothShadowPixel(23, 0, 53, 153)).toBe(true);
    expect(isWesnothShadowPixel(22, 0, 52, 153)).toBe(true);
    expect(isWesnothShadowPixel(23, 0, 53, 250)).toBe(false);
    expect(isWesnothShadowPixel(22, 1, 52, 153)).toBe(false);
    expect(isWesnothShadowPixel(21, 0, 55, 153)).toBe(false);
    expect(isWesnothShadowPixel(18, 0, 47, 162)).toBe(false);

    // 4. Soft upstream alpha on DCSS flayed_ghost is preserved intact under draw.alpha === 'soft'.
    const flayed = PNG_SPRITE_BY_ID['enemy-flayed-ghost']!;
    const flayedDecoded = await decodePngRgba(loadPublicPng(flayed.files[0]!));
    const flayedDrawn = recolorPngRgba(flayedDecoded.rgba, flayed.draw, flayed.accent);
    let softCount = 0;
    for (let i = 0; i < flayedDrawn.length; i += 4) {
      const a = flayedDrawn[i + 3]!;
      if (a > 0 && a < 255) softCount += 1;
    }
    expect(softCount).toBeGreaterThan(0);
    expect(flayedDrawn).toEqual(flayedDecoded.rgba);

    // 5. Sanity check accentRampOf length.
    expect(accentRampOf('#4dd8ff').length).toBe(6);
  });

  test('class defaults (36), seed table (43), and type table (16) cover every registry entry validly', () => {
    // 1. Hunter wardrobe and all 36 classes.
    expect(PNG_HUNTER_WARDROBE.length).toBe(8);
    expect(Object.keys(PNG_CLASS_DEFAULTS).length).toBe(CLASS_NAMES.length);
    for (const cls of CLASS_NAMES) {
      const id = PNG_CLASS_DEFAULTS[cls];
      expect(PNG_HUNTER_WARDROBE as readonly string[]).toContain(id);
      const doc = PNG_SPRITE_BY_ID[id];
      expect(doc?.role).toBe('hunter');
      expect(doc?.footprint).toEqual({ w: 1, h: 1 });
    }

    // 2. All 43 bestiary SEEDS have their own PNG figure (zero 'icon' rows remain after art unit A4, zero shared figures remain after A5).
    const seedSlugs = new Set(SEEDS.map(s => s[0]));
    expect(Object.keys(PNG_SEED_TABLE).length).toBe(seedSlugs.size);
    for (const slug of seedSlugs) {
      const target = PNG_SEED_TABLE[slug];
      expect(target, `missing PNG_SEED_TABLE row for seed '${slug}'`).toBeDefined();
      expect(target, `seed '${slug}' must map to a PNG figure, not 'icon'`).not.toBe('icon');
      expect(PNG_SPRITE_BY_ID[target!]?.role, `seed '${slug}' -> '${target}'`).toBe('enemy');
    }

    // 2b. No two seeds in PNG_SEED_TABLE share a figure unless explicitly exempted here with a reason (none after art unit A5).
    const SHARED_SEED_FIGURE_REASONS: Readonly<Record<string, string>> = {};
    const seedsByFigure = new Map<string, string[]>();
    for (const [slug, figure] of Object.entries(PNG_SEED_TABLE)) {
      const list = seedsByFigure.get(figure) ?? [];
      list.push(slug);
      seedsByFigure.set(figure, list);
    }
    for (const [figure, slugs] of seedsByFigure) {
      if (slugs.length <= 1) continue;
      expect(
        SHARED_SEED_FIGURE_REASONS[figure],
        `seeds [${slugs.join(', ')}] share PNG figure '${figure}' without a listed reason`,
      ).toBeDefined();
    }

    // 3. All 16 MonsterTypes (each row is either a 1x1 enemy doc or 'icon').
    const types = Object.keys(MONSTER_TYPES) as MonsterType[];
    expect(Object.keys(PNG_TYPE_TABLE).length).toBe(types.length);
    for (const t of types) {
      const target = PNG_TYPE_TABLE[t];
      expect(target, `missing PNG_TYPE_TABLE row for type '${t}'`).toBeDefined();
      if (target !== 'icon') {
        const doc = PNG_SPRITE_BY_ID[target!];
        expect(doc?.role).toBe('enemy');
        expect(doc?.footprint, `type '${t}' must use a 1x1 doc or 'icon'`).toEqual({ w: 1, h: 1 });
      }
    }
  });

  test('every provenance row carries a full 40-hex pin, plain-English draw changes, and verbatim licence/notice files exist (L2)', async () => {
    const HEX40 = /^[0-9a-f]{40}$/;
    for (const row of PNG_PROVENANCE) {
      expect(row.commit, `${row.publicPath} commit must be 40-hex SHA`).toMatch(HEX40);
      if (row.source === 'wesnoth-7284df50') {
        expect(row.commit).toBe(WESNOTH_COMMIT);
        if (row.docs.includes('enemy-kamish')) {
          expect(row.drawEffects).toBe('file unchanged, drawn with ground shadow removed, and may be mirrored');
        } else {
          expect(row.drawEffects).toBe(
            'file unchanged, drawn with team colors replaced and ground shadow removed, and may be mirrored',
          );
        }
      } else {
        expect(row.commit).toBe(DCSS_COMMIT);
        expect(row.drawEffects).toBe('file unchanged, and may be mirrored');
      }
      expect(row.drawEffects).not.toContain('Rule 11');
    }

    for (const item of UPSTREAM_DOC_COPIES) {
      const abs = join(PNG_REPO_ROOT, item.to);
      expect(await Bun.file(abs).exists(), `missing copied licence/notice file: ${item.to}`).toBe(true);
      expect(readFileSync(abs).length, `empty licence/notice file: ${item.to}`).toBeGreaterThan(0);
    }
  });

  test('publish-clean refuses to rewrite private-term matches under public/sprites/ or docs/sprites/ (L3)', async () => {
    expect(isProtectedSpritePath('public/sprites/wesnoth-7284df50/a.png')).toBe(true);
    expect(isProtectedSpritePath('public/sprites/CREDITS.txt')).toBe(true);
    expect(isProtectedSpritePath('public/sprites/licenses/GPL-2.0.txt')).toBe(true);
    expect(isProtectedSpritePath('public/sprites/wesnoth-7284df50/copyright')).toBe(true);
    expect(isProtectedSpritePath('docs/sprites/upstream/wesnoth-7284df50/data/core/team-colors.cfg')).toBe(true);
    expect(isProtectedSpritePath('README.md')).toBe(false);

    const rules = parseScrubRules('zzsecret\tredacted\n');
    const tmp = `/tmp/sg-publish-clean-sprite-test-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    try {
      // 1. Clean sprite files + matching non-sprite file -> only non-sprite file is rewritten; sprite files untouched.
      mkdirSync(join(tmp, 'docs/sprites'), { recursive: true });
      mkdirSync(join(tmp, 'public/sprites'), { recursive: true });
      writeFileSync(join(tmp, 'notes.txt'), 'hello zzsecret world\n');
      writeFileSync(join(tmp, 'docs/sprites/CREDITS.txt'), 'verbatim artist credit\n');
      writeFileSync(join(tmp, 'public/sprites/clean.png'), new Uint8Array([137, 80, 78, 71, 0, 1, 2]));
      const ok = scrubTree(tmp, rules);
      expect(ok.changed).toBe(1);
      expect(readFileSync(join(tmp, 'notes.txt'), 'utf8')).toBe('hello redacted world\n');
      expect(readFileSync(join(tmp, 'docs/sprites/CREDITS.txt'), 'utf8')).toBe('verbatim artist credit\n');

      // 2. Private term inside docs/sprites/ text -> refuses loudly without rewriting.
      writeFileSync(join(tmp, 'docs/sprites/CREDITS.txt'), 'artist zzsecret credit\n');
      expect(() => scrubTree(tmp, rules)).toThrow(/refusing to rewrite.*docs\/sprites\/CREDITS\.txt/s);
      expect(readFileSync(join(tmp, 'docs/sprites/CREDITS.txt'), 'utf8')).toBe('artist zzsecret credit\n');

      // 3. Private term inside public/sprites/ filename -> refuses loudly without renaming.
      writeFileSync(join(tmp, 'docs/sprites/CREDITS.txt'), 'verbatim artist credit\n');
      writeFileSync(join(tmp, 'public/sprites/zzsecret.png'), new Uint8Array([137, 80, 78, 71, 0, 1, 2]));
      expect(() => scrubTree(tmp, rules)).toThrow(/refusing to rewrite.*public\/sprites\/zzsecret\.png/s);
      expect(await Bun.file(join(tmp, 'public/sprites/zzsecret.png')).exists()).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }

    // 4. Real repo check: when .private/scrub-terms.tsv exists, zero files under docs/sprites/ or public/sprites/ match.
    const realTsvPath = join(PNG_REPO_ROOT, '.private/scrub-terms.tsv');
    if (await Bun.file(realTsvPath).exists()) {
      const realRules = parseScrubRules(readFileSync(realTsvPath, 'utf8'));
      const walkAll = (dir: string): string[] =>
        readdirSync(dir).flatMap(n => {
          const p = join(dir, n);
          return statSync(p).isDirectory() ? walkAll(p) : [p];
        });
      const rootPrefix = `${PNG_REPO_ROOT.replace(/\\/g, '/')}/`;
      for (const dir of [join(PNG_REPO_ROOT, 'public/sprites'), join(PNG_REPO_ROOT, 'docs/sprites')]) {
        for (const abs of walkAll(dir)) {
          const rel = abs.replace(/\\/g, '/').slice(rootPrefix.length);
          const buf = readFileSync(abs);
          const isTxt = !buf.subarray(0, 8000).includes(0);
          const text = isTxt ? buf.toString('utf8') : null;
          for (const r of realRules) {
            r.find.lastIndex = 0;
            expect(r.find.test(rel), `protected sprite path ${rel} matches /${r.find.source}/`).toBe(false);
            r.find.lastIndex = 0;
            if (text !== null) {
              expect(r.find.test(text), `protected sprite text ${rel} matches /${r.find.source}/`).toBe(false);
            }
          }
        }
      }
    }
  });

  test('generator parity and one-writer isolation (Fable review-5 ruling (a)): png-original*.ts and png-manifest/provenance match their generators, and sprite-png.ts never touches originals', async () => {
    // 1. Original generator parity (runs anywhere, no upstream mirror required).
    const builtOrig = await buildOriginalSpriteModules();
    expect(builtOrig.docs.length).toBe(PNG_ORIGINAL_DOCS.length);
    expect(builtOrig.rows.length).toBe(PNG_ORIGINAL_PROVENANCE.length);
    expect(readFileSync(PNG_ORIGINAL_PATH, 'utf8')).toBe(builtOrig.originalTs);
    expect(readFileSync(PNG_ORIGINAL_PROVENANCE_PATH, 'utf8')).toBe(builtOrig.provenanceTs);

    // 2. Upstream renderer parity against committed png-manifest.ts and png-provenance.ts (no mirror required).
    const spritesSrcDir = join(PNG_REPO_ROOT, 'src/core/registry/sprites');
    expect(readFileSync(join(spritesSrcDir, 'png-manifest.ts'), 'utf8')).toBe(
      renderPngManifestTs([...PNG_HUNTER_DOCS, ...PNG_UPSTREAM_ENEMY_DOCS]),
    );
    expect(readFileSync(join(spritesSrcDir, 'png-provenance.ts'), 'utf8')).toBe(
      renderPngProvenanceTs(PNG_PROVENANCE, PNG_NOTICES),
    );

    // 3. One-writer isolation: scripts/sprite-png.ts targets only png-manifest.ts, png-provenance.ts, and shared writeSpriteCredits.
    const spritePngSrc = readFileSync(join(PNG_REPO_ROOT, 'scripts/sprite-png.ts'), 'utf8');
    for (const forbidden of [
      'png-original.ts',
      'png-original-provenance.ts',
      'PNG_ORIGINAL_PROVENANCE',
      'PNG_ORIGINAL_DOCS',
      'SpritePngOriginalRow',
      'sprites/figures.ts',
      "'figures.ts'",
      'sprites/credits.ts',
      "'credits.ts'",
      'public/sprites/original',
      'writeFileSync(SPRITE_CREDITS_PATH',
    ]) {
      expect(spritePngSrc, `scripts/sprite-png.ts must not reference ${forbidden}`).not.toContain(forbidden);
    }
    const srcWrites = [...spritePngSrc.matchAll(/writeFileSync\(join\(spritesSrcDir,\s*'([^']+)'\)/g)].map(m => m[1]);
    expect(srcWrites.sort()).toEqual(['png-manifest.ts', 'png-provenance.ts']);
    const provWriteIdx = spritePngSrc.indexOf("writeFileSync(join(spritesSrcDir, 'png-provenance.ts')");
    const manWriteIdx = spritePngSrc.indexOf("writeFileSync(join(spritesSrcDir, 'png-manifest.ts')");
    const creditsCallIdx = spritePngSrc.indexOf('writeSpriteCredits({ upstream: data.provRows })');
    expect(provWriteIdx).toBeGreaterThan(-1);
    expect(manWriteIdx).toBeGreaterThan(-1);
    expect(creditsCallIdx).toBeGreaterThan(provWriteIdx);
    expect(creditsCallIdx).toBeGreaterThan(manWriteIdx);

    // 4. Shared CREDITS writer called from upstream side keeps all 140 upstream + 37 original rows byte-identical.
    const tmpCredits = `/tmp/sg-credits-parity-${Date.now()}-${Math.random().toString(16).slice(2)}.txt`;
    try {
      writeSpriteCredits({ upstream: PNG_PROVENANCE, outPath: tmpCredits });
      expect(readFileSync(tmpCredits, 'utf8')).toBe(readFileSync(SPRITE_CREDITS_PATH, 'utf8'));
    } finally {
      rmSync(tmpCredits, { force: true });
    }
  });

  const MIRROR_DIR = ossRefsDir();
  test.skipIf(!MIRROR_DIR)(
    'every PNG and copied licence/notice matches upstream SPRITE_OSS_REFS mirror byte-for-byte, and upstream generator matches png-manifest.ts + png-provenance.ts (L4)',
    async () => {
      const lookWide = join(MIRROR_DIR!, 'look-wide');
      for (const row of PNG_PROVENANCE) {
        const diskBytes = loadPublicPng(row.publicPath);
        let srcAbs: string | null = null;
        if (row.source === 'dcss-6c740408') {
          const rel = row.upstreamPath.replace(/^crawl-ref\/source\/rltiles\/mon\//, '');
          const candidate = join(lookWide, 'dcss', rel);
          srcAbs = (await Bun.file(candidate).exists()) ? candidate : null;
        } else {
          const rel = row.upstreamPath.replace(/^data\/core\/images\/units\//, '');
          const candidates = [
            join(lookWide, 'frames-r21/data/core/images/units', rel),
            join(lookWide, 'frames-r15/units', rel),
            join(lookWide, 'wesnoth', rel),
          ];
          for (const c of candidates) {
            if (await Bun.file(c).exists()) {
              srcAbs = c;
              break;
            }
          }
        }
        expect(srcAbs, `missing upstream mirror file for ${row.publicPath}`).not.toBeNull();
        const srcBytes = new Uint8Array(readFileSync(srcAbs!));
        expect(diskBytes.length, `byte length mismatch for ${row.publicPath}`).toBe(srcBytes.length);
        expect(sha256Hex(diskBytes), `byte-for-byte SHA-256 mismatch for ${row.publicPath}`).toBe(sha256Hex(srcBytes));
      }

      for (const item of UPSTREAM_DOC_COPIES) {
        const srcBytes = new Uint8Array(readFileSync(join(MIRROR_DIR!, item.from)));
        const dstBytes = new Uint8Array(readFileSync(join(PNG_REPO_ROOT, item.to)));
        expect(dstBytes.length, `byte length mismatch for ${item.to}`).toBe(srcBytes.length);
        expect(sha256Hex(dstBytes), `byte-for-byte SHA-256 mismatch for ${item.to}`).toBe(sha256Hex(srcBytes));
      }

      const builtUpstream = await buildUpstreamSpriteModules(MIRROR_DIR!);
      const spritesSrcDir = join(PNG_REPO_ROOT, 'src/core/registry/sprites');
      expect(readFileSync(join(spritesSrcDir, 'png-manifest.ts'), 'utf8')).toBe(builtUpstream.manifestTs);
      expect(readFileSync(join(spritesSrcDir, 'png-provenance.ts'), 'utf8')).toBe(builtUpstream.provenanceTs);
    },
  );
});
