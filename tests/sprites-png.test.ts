// sprites-png.test.ts: validates PNG-backed upstream sprite documents, unchanged PNG files under public/sprites/,
// embedded eXIf/tEXt attribution (Rule 3), DCSS unknown-licence exclusion (Rule 7), generated CREDITS.txt freshness,
// whole cfg clips & durations (Fable r18 #3), Rule 27 contact, Reading B box (Rule 13) & out-of-box refusal,
// draw-time recolour & Rule 11 shadow drop without mutating PNG bytes on disk, and class/seed/type table coverage.
import { describe, expect, test } from 'bun:test';
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isProtectedSpritePath, parseScrubRules, scrubTree } from '../scripts/publish-clean.ts';
import { encodePng } from '../scripts/sprite-gen.ts';
import {
  DCSS_COMMIT,
  PNG_REPO_ROOT,
  PUBLIC_SPRITES_DIR,
  SPRITE_CREDITS_PATH,
  UPSTREAM_DOC_COPIES,
  WESNOTH_COMMIT,
  decodePngRgba,
  measurePngFrame,
  ossRefsDir,
  readPngMetadata,
  sha256Hex,
  validatePngDoc,
} from '../scripts/sprite-png.ts';
import { CLASS_NAMES } from '../src/core/registry/jobs.ts';
import { MONSTER_TYPES, type MonsterType } from '../src/core/registry/monster-types.ts';
import { SEEDS } from '../src/core/registry/monsters.ts';
import { isDcssUnknownLicense } from '../src/core/registry/sprites/dcss-unknown.ts';
import {
  PNG_CLASS_DEFAULTS,
  PNG_ENEMY_DOCS,
  PNG_HUNTER_DOCS,
  PNG_HUNTER_WARDROBE,
  PNG_SEED_TABLE,
  PNG_SPRITE_BY_ID,
  PNG_SPRITE_DOCS,
  PNG_TYPE_TABLE,
} from '../src/core/registry/sprites/png-manifest.ts';
import {
  PNG_ALLOWED_LICENSES,
  PNG_PROVENANCE,
  formatPngCredits,
} from '../src/core/registry/sprites/png-provenance.ts';
import {
  SPRITE_ENEMY_RAMPS,
  WESNOTH_TEAM_COLORS,
  accentRampOf,
  isWesnothShadowPixel,
  parseHex,
  recolorPngRgba,
} from '../src/core/registry/sprites/palettes.ts';
import {
  SPRITE_ATTACK_CLIPS,
  SPRITE_PNG_MAX_CLIP_ENTRIES,
  pngDocBox,
  resolvePngClip,
  type SpritePngDoc,
} from '../src/core/registry/sprites/types.ts';
import { HUNTER_COLORS } from '../src/core/rules.ts';

function baseName(p: string): string {
  const clean = p.replace(/\\/g, '/');
  return clean.slice(clean.lastIndexOf('/') + 1);
}

function walkPngs(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const abs = join(dir, entry);
    const st = statSync(abs);
    if (st.isDirectory()) out.push(...walkPngs(abs));
    else if (entry.endsWith('.png')) out.push(abs);
  }
  return out.sort();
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
  test('every PNG under public/sprites/ has an exact SHA-256 provenance row and no orphan PNG exists', () => {
    const diskPngs = walkPngs(PUBLIC_SPRITES_DIR);
    expect(diskPngs.length).toBe(140);
    expect(PNG_PROVENANCE.length).toBe(diskPngs.length);

    const provByPath = new Map(PNG_PROVENANCE.map(row => [row.publicPath, row]));
    const referencedFiles = new Set<string>();
    for (const doc of PNG_SPRITE_DOCS) {
      for (const f of doc.files) referencedFiles.add(f);
    }

    const publicPrefix = `${join(PNG_REPO_ROOT, 'public').replace(/\\/g, '/')}/`;
    for (const abs of diskPngs) {
      const normalized = abs.replace(/\\/g, '/');
      const publicPath = normalized.startsWith(publicPrefix) ? normalized.slice(publicPrefix.length) : normalized;
      const row = provByPath.get(publicPath);
      expect(row, `unrecorded PNG under public/sprites: ${publicPath}`).toBeDefined();
      expect(referencedFiles.has(publicPath), `orphan PNG not referenced by any doc: ${publicPath}`).toBe(true);
      const bytes = new Uint8Array(readFileSync(abs));
      expect(sha256Hex(bytes), `SHA-256 drift on ${publicPath}`).toBe(row!.sha256);
      expect(PNG_ALLOWED_LICENSES as readonly string[]).toContain(row!.license);
    }

    for (const doc of PNG_SPRITE_DOCS) {
      for (const f of doc.files) {
        expect(provByPath.has(f), `${doc.id} references file without provenance row: ${f}`).toBe(true);
      }
    }
  });

  test('every Wesnoth PNG embedded eXIf/tEXt matches provenance verbatim and every DCSS PNG clears unknown-licence exclusion', () => {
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
        expect(isDcssUnknownLicense(row.upstreamPath), `${row.upstreamPath} on unknown-licence list`).toBe(false);
        expect(row.license).toBe('GPL-2.0-or-later');
        expect(row.artist).toBe('not recorded per tile');
      }
    }

    expect(wesnothCount).toBe(138);
    expect(dcssCount).toBe(2);

    // Spot-check UTF-8 preservation on Marcus Rosén and Rule 7 exclusions on known DCSS tiles.
    const shockStill = PNG_PROVENANCE.find(r => r.upstreamPath.endsWith('shocktrooper.png'));
    expect(shockStill?.artist).toBe('Marcus Rosén(sleepwalker);(doofus-01)');
    expect(isDcssUnknownLicense('mummy.png')).toBe(true);
    expect(isDcssUnknownLicense('crawl-ref/source/rltiles/mon/demons/shadow_demon.png')).toBe(true);
    expect(isDcssUnknownLicense('orc_warlord.png')).toBe(true);
    expect(isDcssUnknownLicense('flayed_ghost.png')).toBe(false);
    expect(isDcssUnknownLicense('shadow_formicid.png')).toBe(false);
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

  test('docs/sprites/CREDITS.txt matches formatPngCredits(PNG_PROVENANCE) byte-for-byte with verbatim credits', () => {
    const diskCredits = readFileSync(SPRITE_CREDITS_PATH, 'utf8');
    const expected = formatPngCredits(PNG_PROVENANCE);
    expect(diskCredits).toBe(expected);
    expect(diskCredits).not.toContain('TODO(copy)');
    for (const row of PNG_PROVENANCE) {
      expect(diskCredits).toContain(row.artist);
      expect(diskCredits).toContain(row.license);
      expect(diskCredits).toContain(`${row.repo}/blob/${row.commit}/${row.upstreamPath}`);
    }
  });

  test('all 15 documents pass Reading B box, Rule 27 contact, clip caps, and feel defaults (scale 1, soft alpha)', async () => {
    expect(PNG_HUNTER_DOCS.length).toBe(8);
    expect(PNG_ENEMY_DOCS.length).toBe(7);
    expect(PNG_SPRITE_DOCS.length).toBe(15);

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

    // Verify expected multi-tile footprints on boss enemies.
    expect(PNG_SPRITE_BY_ID['enemy-giant']?.footprint).toEqual({ w: 2, h: 2 });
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

    // MUST FIX 2: dcss-unknown.ts names crawl/tiles at a6ea1655db5c044829d9eea19a232fa6fcac87b0, and Reading B is ruled.
    const dcssHeader = readFileSync(join(PNG_REPO_ROOT, 'src/core/registry/sprites/dcss-unknown.ts'), 'utf8').split('\n')[0]!;
    expect(dcssHeader).toContain('crawl/tiles');
    expect(dcssHeader).toContain('a6ea1655db5c044829d9eea19a232fa6fcac87b0');
    expect(dcssHeader).not.toContain('6c740408');
    expect(PNG_SPRITE_BY_ID['enemy-kamish']?.notes ?? '').not.toContain('not a ruling');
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

  test('class defaults (36), seed table (34), and type table (16) cover every registry entry validly', () => {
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

    // 2. All 34 bestiary SEEDS.
    const seedSlugs = new Set(SEEDS.map(s => s[0]));
    expect(Object.keys(PNG_SEED_TABLE).length).toBe(seedSlugs.size);
    for (const slug of seedSlugs) {
      const target = PNG_SEED_TABLE[slug];
      expect(target, `missing PNG_SEED_TABLE row for seed '${slug}'`).toBeDefined();
      if (target !== 'icon') {
        expect(PNG_SPRITE_BY_ID[target!]?.role, `seed '${slug}' -> '${target}'`).toBe('enemy');
      }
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
          expect(row.drawEffects).toBe('file unchanged, drawn with ground shadow removed');
        } else {
          expect(row.drawEffects).toBe('file unchanged, drawn with team colors replaced and ground shadow removed');
        }
      } else {
        expect(row.commit).toBe(DCSS_COMMIT);
        expect(row.drawEffects).toBe('file unchanged');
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
    expect(isProtectedSpritePath('docs/sprites/CREDITS.txt')).toBe(true);
    expect(isProtectedSpritePath('docs/sprites/licenses/GPL-2.0.txt')).toBe(true);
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

  const MIRROR_DIR = ossRefsDir();
  test.skipIf(!MIRROR_DIR)(
    'every PNG and copied licence/notice matches upstream SPRITE_OSS_REFS mirror byte-for-byte (L4)',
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
    },
  );
});
