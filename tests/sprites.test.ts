// sprites.test.ts: validates all cut 1 sprite documents (40x48 standing / 64x48 one-shot at 1:1):
// single density pinned, id naming, palette bounds/indexes (up to 6-stop ramps), 16 enemy TYPE_ICON coverage,
// full hunter library clip parity, fallback rules, standing 40x48 & one-shot 64x48 overhang/reach caps,
// provenance table & allowed licences, painted-vs-generated source protection, strict 36-color PNG import,
// preview path guard, customization/tint resolution, and the 900,000 JSON.stringify size limit.
import { describe, expect, test } from 'bun:test';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildGeneratedEnemyDocs,
  encodePng,
  isPaintedDocId,
  isPreviewDirAllowed,
  normalizeRemoteSlug,
  REPO_ROOT,
} from '../scripts/sprite-gen.ts';
import { importPngToIndexed } from '../scripts/sprite-import.ts';
import { buildPaintedProofDocs } from '../scripts/sprite-paint.ts';
import {
  rasterizeHunterSlot,
  rasterizeSingle,
  type CutEvent,
  type OutlineNotDrawnEvent,
  type Prim,
} from '../scripts/sprite-raster.ts';
import { monsterIcon } from '../src/core/registry/icon-defaults.ts';
import type { IconKey } from '../src/core/registry/icons.ts';
import { MONSTER_TYPES, type MonsterType } from '../src/core/registry/monster-types.ts';
import {
  DEFAULT_SPRITE_LOOK,
  ENEMY_BY_ICON,
  ENEMY_SPRITES,
  HUNTER_PARTS,
  HUNTER_PART_LIST,
  SPRITE_ALLOWED_LICENSES,
  SPRITE_ATTACK_CLIPS,
  SPRITE_CLIP_NAMES,
  SPRITE_FEET_WORLD_Y,
  SPRITE_HAIR_KEYS,
  SPRITE_MAX_CLIP_FRAMES,
  SPRITE_MAX_PALETTE,
  SPRITE_ONESHOT_SIDE_REACH,
  SPRITE_OVERHANG_CAP,
  SPRITE_PROVENANCE,
  SPRITE_SKIN_KEYS,
  SPRITE_STANDING_CLIPS,
  SPRITE_WORLD_BOX,
  accentRampOf,
  artXToTileWorldX,
  artYToTileWorldY,
  frameBounds,
  measureTrimmed,
  resolveClip,
  resolvePalette,
  type SpriteBodyDoc,
  type SpriteClipName,
} from '../src/core/registry/sprites/index.ts';
import { HUNTER_COLORS } from '../src/core/rules.ts';

const ALL_BODY_DOCS: readonly SpriteBodyDoc[] = [...HUNTER_PART_LIST, ...ENEMY_SPRITES];
const HEX_RE = /^#[0-9a-f]{6}$/;
const SIZE_LIMIT_JSON_BYTES = 900_000;

describe('cut 1 sprite registry: architecture, art bounds, freshness, and size cap', () => {
  test('every shipped document is pinned to fine 40x48 @ 1x with feet at (20, 48) and no density suffix in its id', () => {
    const ids = new Set<string>();
    for (const doc of ALL_BODY_DOCS) {
      expect(doc.density).toBe('fine');
      expect(doc.grid).toEqual({ w: 40, h: 48, scale: 1 });
      expect(doc.feet).toEqual({ x: 20, y: 48 });
      expect(artYToTileWorldY(doc.feet.y, doc.grid, doc.feet)).toBe(SPRITE_FEET_WORLD_Y);
      expect(doc.groundWidth).toBeGreaterThan(0);
      expect(doc.groundWidth).toBeLessThanOrEqual(SPRITE_WORLD_BOX.w);
      expect(doc.id).not.toMatch(/-(fine|coarse)$/);
      expect(ids.has(doc.id), `duplicate doc id ${doc.id}`).toBe(false);
      ids.add(doc.id);
    }
  });

  test('every palette has <= 36 valid single-char entries (excluding ".") and every frame pixel is in range', () => {
    for (const doc of ALL_BODY_DOCS) {
      const keys = Object.keys(doc.palette);
      expect(keys.length).toBeGreaterThan(0);
      expect(keys.length).toBeLessThanOrEqual(SPRITE_MAX_PALETTE);
      expect(keys).not.toContain('.');
      for (const key of keys) {
        expect(key.length).toBe(1);
        const entry = doc.palette[key];
        expect(entry).toBeDefined();
        if (entry?.kind === 'fixed') {
          expect(entry.hex).toMatch(HEX_RE);
        } else if (entry?.kind === 'ramp') {
          expect(['skin', 'hair', 'accent']).toContain(entry.ramp);
          expect([0, 1, 2, 3, 4, 5]).toContain(entry.shade);
        }
      }

      expect(doc.frames.length).toBeGreaterThan(0);
      for (const frame of doc.frames) {
        expect(frame.x).toBeGreaterThanOrEqual(-SPRITE_ONESHOT_SIDE_REACH);
        expect(frame.y).toBeGreaterThanOrEqual(0);
        if (frame.rows.length === 0) continue;
        const rowW = frame.rows[0]?.length ?? 0;
        expect(rowW).toBeGreaterThan(0);
        expect(frame.x + rowW).toBeLessThanOrEqual(doc.grid.w + SPRITE_ONESHOT_SIDE_REACH);
        expect(frame.y + frame.rows.length).toBeLessThanOrEqual(doc.grid.h);
        for (const row of frame.rows) {
          expect(row.length).toBe(rowW);
          for (let i = 0; i < row.length; i += 1) {
            const ch = row[i]!;
            if (ch === '.') continue;
            expect(Object.hasOwn(doc.palette, ch), `${doc.id}: unknown palette index '${ch}'`).toBe(true);
          }
        }
      }
    }
  });

  test('enemy library has exactly one sheet per MonsterType TYPE_ICON (16 total) and no archetype or duplicate icons', () => {
    const monsterTypeKeys = Object.keys(MONSTER_TYPES) as MonsterType[];
    const expectedIcons = new Set<IconKey>(monsterTypeKeys.map(type => monsterIcon({ type, archetype: 'brute' })));
    expect(expectedIcons.size).toBe(16);
    expect(ENEMY_SPRITES.length).toBe(16);

    const seenIcons = new Set<IconKey>();
    for (const enemy of ENEMY_SPRITES) {
      expect(expectedIcons.has(enemy.icon), `unexpected enemy icon '${enemy.icon}'`).toBe(true);
      expect(seenIcons.has(enemy.icon), `duplicate enemy sheet for icon '${enemy.icon}'`).toBe(false);
      seenIcons.add(enemy.icon);
      expect(ENEMY_BY_ICON[enemy.icon]).toBe(enemy);
      // Every enemy holds idle, move, down, hurt (matching library rule), and at least one attack clip
      expect(enemy.clips.idle).toBeDefined();
      expect(enemy.clips.move).toBeDefined();
      expect(enemy.clips.down).toBeDefined();
      expect(enemy.clips.hurt).toBeDefined();
      const attacks = SPRITE_ATTACK_CLIPS.filter(c => enemy.clips[c] !== undefined);
      expect(attacks.length, `${enemy.id} must hold at least one attack clip`).toBeGreaterThanOrEqual(1);
    }
    expect(seenIcons.size).toBe(16);
    // Archetype fallback icons are intentionally not shipped in this run
    expect(ENEMY_BY_ICON.claw).toBeUndefined();
    expect(ENEMY_BY_ICON.orb).toBeUndefined();
    expect(ENEMY_BY_ICON.dagger).toBeUndefined();
  });

  test('every hunter part in the library satisfies clip parity, mix proof (2 hairs, 2 weapons), and shared anchors', () => {
    const hairs = HUNTER_PART_LIST.filter(p => p.layer === 'hair');
    const weapons = HUNTER_PART_LIST.filter(p => p.layer === 'weapon');
    const nonWeapons = HUNTER_PART_LIST.filter(p => p.layer !== 'weapon');
    expect(hairs.length).toBeGreaterThanOrEqual(2);
    expect(weapons.length).toBeGreaterThanOrEqual(2);

    const base = HUNTER_PARTS.body;
    const requiredEveryPart: readonly SpriteClipName[] = ['idle', 'move', 'down', 'hurt', 'cast'];
    const weaponClips = new Set<SpriteClipName>();
    for (const w of weapons) {
      const attacks = SPRITE_ATTACK_CLIPS.filter(c => w.clips[c] !== undefined);
      expect(attacks.length, `${w.id} must hold its weapon attack clip`).toBeGreaterThanOrEqual(1);
      for (const k of Object.keys(w.clips) as SpriteClipName[]) weaponClips.add(k);
    }
    expect(HUNTER_PARTS.sword.clips.slash).toBeDefined();
    expect(HUNTER_PARTS.bow.clips.shot).toBeDefined();

    for (const part of HUNTER_PART_LIST) {
      expect(part.grid).toEqual(base.grid);
      expect(part.feet).toEqual(base.feet);
      expect(part.groundWidth).toBe(base.groundWidth);
      for (const key of Object.keys(part.clips)) {
        expect(SPRITE_CLIP_NAMES as readonly string[]).toContain(key);
      }
      for (const clipName of requiredEveryPart) {
        const c = part.clips[clipName];
        const b = base.clips[clipName];
        expect(c, `${part.id} missing required clip '${clipName}'`).toBeDefined();
        expect(c!.frames.length).toBe(b!.frames.length);
        expect(c!.contact).toBe(b!.contact);
      }
    }

    // Every body, outfit, and hair part holds every clip that any weapon part holds, with matching length/contact
    for (const part of nonWeapons) {
      for (const clipName of weaponClips) {
        const c = part.clips[clipName];
        const b = base.clips[clipName];
        expect(c, `${part.id} missing weapon-required clip '${clipName}'`).toBeDefined();
        expect(c!.frames.length).toBe(b!.frames.length);
        expect(c!.contact).toBe(b!.contact);
      }
    }

    // Every weapon part's own clips (including its attack clips) also match the body's frame count and contact index
    for (const w of weapons) {
      for (const clipName of Object.keys(w.clips) as SpriteClipName[]) {
        const wc = w.clips[clipName];
        const bc = base.clips[clipName];
        expect(bc, `body missing clip '${clipName}' declared on weapon '${w.id}'`).toBeDefined();
        expect(wc!.frames.length, `${w.id}.${clipName} frame count vs body`).toBe(bc!.frames.length);
        expect(wc!.contact, `${w.id}.${clipName} contact vs body`).toBe(bc!.contact);
      }
    }
  });

  test('clip bounds and fallback rules: only missing attack clips fall back to another attack clip; missing hurt/down go to idle frame 0', () => {
    for (const doc of ALL_BODY_DOCS) {
      for (const clipName of SPRITE_CLIP_NAMES) {
        const clip = doc.clips[clipName];
        if (!clip) continue;
        expect(clip.frames.length).toBeGreaterThanOrEqual(1);
        expect(clip.frames.length).toBeLessThanOrEqual(SPRITE_MAX_CLIP_FRAMES);
        for (const idx of clip.frames) {
          expect(Number.isInteger(idx)).toBe(true);
          expect(idx).toBeGreaterThanOrEqual(0);
          expect(idx).toBeLessThan(doc.frames.length);
        }
        if (SPRITE_ATTACK_CLIPS.includes(clipName)) {
          expect(clip.contact, `${doc.id}.${clipName} must name contact frame`).toBeDefined();
          expect(clip.contact!).toBeGreaterThanOrEqual(0);
          expect(clip.contact!).toBeLessThan(clip.frames.length);
        }
      }
    }

    // Missing attack clip falls back to another attack clip on the sheet
    expect(resolveClip(HUNTER_PARTS.sword.clips, 'shot')).toEqual(HUNTER_PARTS.sword.clips.slash!);
    expect(resolveClip(HUNTER_PARTS.bow.clips, 'slash')).toEqual(HUNTER_PARTS.bow.clips.shot!);
    expect(resolveClip(ENEMY_BY_ICON.horns!.clips, 'shot')).toEqual(ENEMY_BY_ICON.horns!.clips.cleave!);

    // Missing non-attack clip (hurt, down, move) MUST NOT fall back to an attack clip -> goes to idle frame 0
    const noHurtOrDown = {
      idle: { frames: [2, 3] },
      cleave: { frames: [4, 5, 6], contact: 1 },
    };
    expect(resolveClip(noHurtOrDown, 'hurt')).toEqual({ frames: [2] });
    expect(resolveClip(noHurtOrDown, 'down')).toEqual({ frames: [2] });
    expect(resolveClip(noHurtOrDown, 'move')).toEqual({ frames: [2] });
    expect(resolveClip(noHurtOrDown, 'slash')).toEqual({ frames: [4, 5, 6], contact: 1 });

    // Missing attack clip when no attack clip exists falls back to idle frame 0
    expect(resolveClip({ idle: { frames: [1, 2] } }, 'cast')).toEqual({ frames: [1] });
  });

  test('frame box, sideways reach, and overhang limits hold for every frame (standing 40x48 <= 12 px, one-shot 64x48 <= 20 px, last frame back inside 40)', () => {
    for (const doc of ALL_BODY_DOCS) {
      for (const clipName of SPRITE_CLIP_NAMES) {
        const clip = doc.clips[clipName];
        if (!clip) continue;
        const isStanding = SPRITE_STANDING_CLIPS.includes(clipName);
        const cap = isStanding ? SPRITE_OVERHANG_CAP.standing : SPRITE_OVERHANG_CAP.oneShot;
        for (let fi = 0; fi < clip.frames.length; fi += 1) {
          const idx = clip.frames[fi]!;
          const b = frameBounds(doc.frames[idx]!);
          if (!b) continue;
          const isLastOneShot = !isStanding && fi === clip.frames.length - 1;
          const sideReach = isStanding || isLastOneShot ? 0 : SPRITE_ONESHOT_SIDE_REACH;
          const worldLeft = artXToTileWorldX(b.minX, doc.grid, doc.feet);
          const worldRight = artXToTileWorldX(b.maxX + 1, doc.grid, doc.feet);
          expect(worldLeft, `${doc.id}.${clipName}[${fi}] left (reach ${sideReach}px)`).toBeGreaterThanOrEqual(-sideReach);
          expect(worldRight, `${doc.id}.${clipName}[${fi}] right (reach ${sideReach}px)`).toBeLessThanOrEqual(SPRITE_WORLD_BOX.w + sideReach);
          const worldTop = artYToTileWorldY(b.minY, doc.grid, doc.feet);
          const worldBottom = artYToTileWorldY(b.maxY + 1, doc.grid, doc.feet);
          expect(worldTop, `${doc.id}.${clipName}[${fi}] overhang cap (${cap}px)`).toBeGreaterThanOrEqual(-cap);
          expect(worldBottom, `${doc.id}.${clipName}[${fi}] below feet`).toBeLessThanOrEqual(SPRITE_FEET_WORLD_Y);
        }
      }
    }
  });

  test('provenance table covers every shipped document with an allowed licence and matching painted/generated file header', () => {
    const spritesDir = join(REPO_ROOT, 'src/core/registry/sprites');
    for (const doc of ALL_BODY_DOCS) {
      const row = SPRITE_PROVENANCE[doc.id];
      expect(row, `missing SPRITE_PROVENANCE row for ${doc.id}`).toBeDefined();
      expect(row!.id).toBe(doc.id);
      expect(SPRITE_ALLOWED_LICENSES as readonly string[]).toContain(row!.license);
      if (row!.origin === 'adapted') {
        expect(row!.sourceFile.length).toBeGreaterThan(0);
        expect(row!.upstreamCommit.length).toBeGreaterThan(0);
        expect(row!.author.length).toBeGreaterThan(0);
        expect(row!.changes.length).toBeGreaterThan(0);
      }
      const header = readFileSync(join(spritesDir, row!.file), 'utf8').split('\n').slice(0, 4).join('\n');
      if (row!.source === 'painted') {
        expect(header, `${row!.file} header must state painted source`).toMatch(/Source:\s*painted/i);
      } else {
        expect(header, `${row!.file} header must state generated source`).toMatch(/Generated by scripts\/sprite-gen\.ts|Source:\s*generated/i);
      }
    }
    // Proof set documents are painted and original
    for (const proofId of [
      'hunter-body',
      'hunter-coat',
      'hunter-hair-swept',
      'hunter-hair-ponytail',
      'hunter-sword',
      'hunter-bow',
      'enemy-demon',
      'enemy-dragon',
    ]) {
      expect(SPRITE_PROVENANCE[proofId]?.source).toBe('painted');
      expect(SPRITE_PROVENANCE[proofId]?.license).toBe('original');
    }
  });

  test('generated documents match sprite-gen with zero cuts/omissions, painted documents match painted source and are never overwritten by sprite-gen', () => {
    const builtGen = buildGeneratedEnemyDocs();
    expect(builtGen.skippedPaintedIds).toEqual(['enemy-demon', 'enemy-dragon']);
    expect(isPaintedDocId('hunter-body')).toBe(true);
    expect(isPaintedDocId('enemy-demon')).toBe(true);
    expect(isPaintedDocId('enemy-dragon')).toBe(true);
    expect(isPaintedDocId('enemy-beast')).toBe(false);

    const diskGenerated = ENEMY_SPRITES.filter(e => !isPaintedDocId(e.id));
    expect(builtGen.enemies).toEqual(diskGenerated);
    expect(builtGen.cuts).toEqual([]);
    expect(builtGen.outlineNotDrawn).toEqual([]);

    const painted = buildPaintedProofDocs();
    expect(painted.hunterParts).toEqual(HUNTER_PARTS);
    expect(painted.demon).toEqual(ENEMY_BY_ICON.horns!);
    expect(painted.dragon).toEqual(ENEMY_BY_ICON.dragon!);
  });

  test('strict indexed PNG importer preserves exact colours up to 36 and refuses 37+ colours without quantizing', async () => {
    const makeColorStripPng = async (count: number): Promise<Uint8Array> => {
      const rgba = new Uint8Array(count * 4);
      for (let i = 0; i < count; i += 1) {
        rgba[i * 4] = (i * 7) & 0xff;
        rgba[i * 4 + 1] = (i * 13 + 20) & 0xff;
        rgba[i * 4 + 2] = (i * 19 + 40) & 0xff;
        rgba[i * 4 + 3] = 255;
      }
      return encodePng(count, 1, rgba);
    };

    const okPng = await makeColorStripPng(SPRITE_MAX_PALETTE);
    const imported = await importPngToIndexed(okPng);
    expect(imported.colorCount).toBe(SPRITE_MAX_PALETTE);
    expect(Object.keys(imported.palette).length).toBe(SPRITE_MAX_PALETTE);
    expect(imported.frame.rows[0]?.length).toBe(SPRITE_MAX_PALETTE);

    const tooManyPng = await makeColorStripPng(SPRITE_MAX_PALETTE + 1);
    await expect(importPngToIndexed(tooManyPng)).rejects.toThrow(/36/);
  });

  test('cut and outline-not-drawn reports separate body cuts from omitted outlines on all four edges', () => {
    const ramp = ['a', 'a', 'a', 'a'] as const;
    const edgePrims: readonly Prim[] = [
      { kind: 'ellipsoid', ramp, c: [20, 8.5, 0], r: [1.0, 0.7, 1.0] }, // touches standing top minY=8
      { kind: 'ellipsoid', ramp, c: [20, 47.4, 0], r: [1.0, 0.7, 1.0] }, // touches bottom y=47 (below-feet)
      { kind: 'ellipsoid', ramp, c: [0.5, 25.5, 0], r: [0.7, 1.0, 1.0] }, // touches left x=0
      { kind: 'ellipsoid', ramp, c: [39.4, 25.5, 0], r: [0.7, 1.0, 1.0] }, // touches right x=39
    ];
    const row46Prims: readonly Prim[] = [
      { kind: 'ellipsoid', ramp, c: [20, 46.0, 0], r: [1.0, 0.7, 1.0] }, // ends on row 46, outline lands cleanly on row 47
    ];
    const crossFeetPrims: readonly Prim[] = [
      { kind: 'ellipsoid', ramp, c: [20, 48.5, 0], r: [2.0, 1.8, 1.0] }, // crosses y=48 (8 body px cut, 4 row-47 outlines omitted)
    ];

    const runBoth = (id: string, prims: readonly Prim[]) => {
      const singleCuts: CutEvent[] = [];
      const singleOutline: OutlineNotDrawnEvent[] = [];
      rasterizeSingle({ id, clip: 'idle', frame: 0, prims, outlineKey: 'k', standing: true, cuts: singleCuts, outlineNotDrawn: singleOutline });

      const slotCuts: CutEvent[] = [];
      const slotOutline: OutlineNotDrawnEvent[] = [];
      rasterizeHunterSlot({
        id,
        clip: 'idle',
        frame: 0,
        bodyPrims: [],
        partPrims: prims,
        outlineKey: 'k',
        standing: true,
        outerOutlineOnly: false,
        cuts: slotCuts,
        outlineNotDrawn: slotOutline,
      });
      return { singleCuts, singleOutline, slotCuts, slotOutline };
    };

    // Case 1: four edge shapes produce 0 body cuts and exact outline-not-drawn counts (top 2, sides 4, bottom 2)
    const edge = runBoth('edge', edgePrims);
    const expectedEdgeOutline: OutlineNotDrawnEvent[] = [
      { id: 'edge', clip: 'idle', frame: 0, edge: 'standing-12px', pixelsNotDrawn: 2 },
      { id: 'edge', clip: 'idle', frame: 0, edge: 'box-side', pixelsNotDrawn: 4 },
      { id: 'edge', clip: 'idle', frame: 0, edge: 'below-feet', pixelsNotDrawn: 2 },
    ];
    expect(edge.singleCuts).toEqual([]);
    expect(edge.slotCuts).toEqual([]);
    expect(edge.singleOutline).toEqual(expectedEdgeOutline);
    expect(edge.slotOutline).toEqual(expectedEdgeOutline);

    // Case 2: shape ending on row 46 reports nothing in either list
    const row46 = runBoth('row46', row46Prims);
    expect(row46.singleCuts).toEqual([]);
    expect(row46.singleOutline).toEqual([]);
    expect(row46.slotCuts).toEqual([]);
    expect(row46.slotOutline).toEqual([]);

    // Case 3: shape crossing the feet line reports body cuts (8) and outline-not-drawn (4) separately
    const cross = runBoth('cross', crossFeetPrims);
    const expectedCrossCuts: CutEvent[] = [{ id: 'cross', clip: 'idle', frame: 0, cap: 'below-feet', pixelsCut: 8 }];
    const expectedCrossOutline: OutlineNotDrawnEvent[] = [{ id: 'cross', clip: 'idle', frame: 0, edge: 'below-feet', pixelsNotDrawn: 4 }];
    expect(cross.singleCuts).toEqual(expectedCrossCuts);
    expect(cross.singleOutline).toEqual(expectedCrossOutline);
    expect(cross.slotCuts).toEqual(expectedCrossCuts);
    expect(cross.slotOutline).toEqual(expectedCrossOutline);
  });

  test('preview path guard refuses any path inside this checkout or any other checkout of this repository', () => {
    expect(isPreviewDirAllowed('', REPO_ROOT)).toBe(false);
    expect(isPreviewDirAllowed('public/sprites', REPO_ROOT)).toBe(false);
    expect(isPreviewDirAllowed('./preview', REPO_ROOT)).toBe(false);
    expect(isPreviewDirAllowed(REPO_ROOT, REPO_ROOT)).toBe(false);
    expect(isPreviewDirAllowed(join(REPO_ROOT, 'public'), REPO_ROOT)).toBe(false);
    expect(isPreviewDirAllowed(join(REPO_ROOT, 'public/sprites'), REPO_ROOT)).toBe(false);
    expect(isPreviewDirAllowed(join(REPO_ROOT, 'src/core/registry/sprites'), REPO_ROOT)).toBe(false);
    expect(isPreviewDirAllowed(`${REPO_ROOT}/public/../public/sprites`, REPO_ROOT)).toBe(false);
    // Even when repoRoot points elsewhere, a target inside any checkout of this repo is refused via git/package detection
    expect(isPreviewDirAllowed(REPO_ROOT, '/tmp/unrelated-root')).toBe(false);
    expect(isPreviewDirAllowed(join(REPO_ROOT, 'public/sprites'), '/tmp/unrelated-root')).toBe(false);
    expect(normalizeRemoteSlug('git@github.com:the-owner/systemgaming.git')).toBe('the-owner/systemgaming');
    expect(normalizeRemoteSlug('https://github.com/the-owner/System-gaming-public.git')).toBe('the-owner/system-gaming-public');

    // Another checkout or clean copy built in a temp directory (independent of the local checkout folder name)
    const tmpBase = `/tmp/sg-preview-guard-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    try {
      const cleanCopy = join(tmpBase, 'other-clean-copy');
      mkdirSync(join(cleanCopy, 'src/core'), { recursive: true });
      writeFileSync(join(cleanCopy, 'package.json'), JSON.stringify({ name: 'hunter-system' }));
      writeFileSync(join(cleanCopy, 'server.ts'), '// marker\n');
      writeFileSync(join(cleanCopy, 'src/core/protocol.ts'), '// marker\n');
      expect(isPreviewDirAllowed(cleanCopy, REPO_ROOT)).toBe(false);
      expect(isPreviewDirAllowed(join(cleanCopy, 'public'), REPO_ROOT)).toBe(false);

      const remoteClone = join(tmpBase, 'other-git-clone');
      mkdirSync(join(remoteClone, '.git'), { recursive: true });
      writeFileSync(
        join(remoteClone, '.git/config'),
        '[remote "origin"]\n\turl = https://github.com/the-owner/System-gaming-public.git\n',
      );
      expect(isPreviewDirAllowed(remoteClone, REPO_ROOT)).toBe(false);
      expect(isPreviewDirAllowed(join(remoteClone, 'public/sprites'), REPO_ROOT)).toBe(false);

      const outsideDir = join(tmpBase, 'outside-preview');
      mkdirSync(outsideDir, { recursive: true });
      expect(isPreviewDirAllowed(outsideDir, REPO_ROOT)).toBe(true);
    } finally {
      rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  test('hunter customization ramps (skin, hair, all HUNTER_COLORS) and summon/shadow tint resolve cleanly', () => {
    for (const skin of SPRITE_SKIN_KEYS) {
      for (const hair of SPRITE_HAIR_KEYS) {
        const palBody = resolvePalette(HUNTER_PARTS.body.palette, { skin, hair, accentHex: HUNTER_COLORS[0]! }, 'none');
        const palHair = resolvePalette(HUNTER_PARTS.hairPonytail.palette, { skin, hair, accentHex: HUNTER_COLORS[0]! }, 'none');
        for (const hex of Object.values(palBody)) expect(hex).toMatch(HEX_RE);
        for (const hex of Object.values(palHair)) expect(hex).toMatch(HEX_RE);
      }
    }
    for (const accentHex of HUNTER_COLORS) {
      const ramp = accentRampOf(accentHex);
      expect(ramp.length).toBe(6);
      for (const hex of ramp) expect(hex).toMatch(HEX_RE);
      const outfitPal = resolvePalette(HUNTER_PARTS.coat.palette, { ...DEFAULT_SPRITE_LOOK, accentHex }, 'none');
      expect(outfitPal['m']).toBe(accentHex.toLowerCase());
    }
    const baseDemon = resolvePalette(ENEMY_BY_ICON.horns!.palette, DEFAULT_SPRITE_LOOK, 'none');
    const shadowDemon = resolvePalette(ENEMY_BY_ICON.horns!.palette, DEFAULT_SPRITE_LOOK, 'shadow');
    const summonDemon = resolvePalette(ENEMY_BY_ICON.horns!.palette, DEFAULT_SPRITE_LOOK, 'summon');
    expect(shadowDemon['c']).not.toBe(baseDemon['c']);
    expect(summonDemon['c']).not.toBe(baseDemon['c']);
  });

  test('sum of JSON.stringify over every shipped sprite document stays strictly under 900,000', () => {
    let hunterBytes = 0;
    let enemyBytes = 0;
    for (const doc of HUNTER_PART_LIST) hunterBytes += JSON.stringify(doc).length;
    for (const doc of ENEMY_SPRITES) enemyBytes += JSON.stringify(doc).length;
    const totalBytes = hunterBytes + enemyBytes;

    // Trimmed frames remain strictly smaller than full 40x48 box (1920 chars)
    for (const doc of ALL_BODY_DOCS) {
      const r = measureTrimmed(doc);
      expect(r.avgCharsPerUniqueFrame).toBeLessThan(1920);
    }

    console.log(
      `--- CUT 1 SPRITE SIZE SUMMARY ---\n` +
        `Hunter parts (${HUNTER_PART_LIST.length}): ${hunterBytes} JSON bytes\n` +
        `Enemy sheets (${ENEMY_SPRITES.length}): ${enemyBytes} JSON bytes\n` +
        `Total JSON.stringify sum: ${totalBytes} / ${SIZE_LIMIT_JSON_BYTES}`,
    );

    expect(totalBytes).toBeLessThan(SIZE_LIMIT_JSON_BYTES);
  });
});
