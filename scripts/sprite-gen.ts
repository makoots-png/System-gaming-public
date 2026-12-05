// sprite-gen.ts: zero-dependency Bun tool that builds fine (40x48 @ 1:1) indexed sprite
// part documents under src/core/registry/sprites/ and renders comparison preview PNGs
// to an explicit directory outside the repository.
// Usage:
//   bun scripts/sprite-gen.ts --write
//   bun scripts/sprite-gen.ts --preview /abs/path/outside/repo
//   bun scripts/sprite-gen.ts --write --preview /abs/path/outside/repo
// A bare run with no flags writes nothing.
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { IconKey } from '../src/core/registry/icons.ts';
import {
  DEFAULT_SPRITE_LOOK,
  ENEMY_SPRITES,
  HUNTER_PARTS,
  SPRITE_FEET_WORLD_Y,
  SPRITE_ONESHOT_BOX,
  SPRITE_ONESHOT_SIDE_REACH,
  SPRITE_PROVENANCE,
  SPRITE_TILE,
  SPRITE_WORLD_BOX,
  parseHex,
  resolvePalette,
  type SpriteBodyDoc,
  type SpriteClip,
  type SpriteClipName,
  type SpriteEnemyDoc,
  type SpriteFrame,
  type SpriteHunterPartDoc,
  type SpritePalette,
  type SpritePaletteLook,
  type SpriteTintMode,
} from '../src/core/registry/sprites/index.ts';
import { ENEMY_SPECS, generateAllEnemyDocs } from './sprite-enemies.ts';
import {
  internFrame,
  rasterizeHunterSlot,
  rasterizeSingle,
  trimGrid,
  vNorm,
  vSub,
  type CutEvent,
  type MaterialRamp,
  type OutlineNotDrawnEvent,
  type Prim,
  type Vec3,
} from './sprite-raster.ts';

/** Absolute path to the repository root. */
export const REPO_ROOT = join(import.meta.dir, '..');
const SPRITES_DIR = join(REPO_ROOT, 'src/core/registry/sprites');

// ── 1. Path safety for preview output ───────────────────────────────────────

/** Normalizes a POSIX absolute path (resolving '.' and '..' segments). */
function normalizePosix(p: string): string {
  const parts = p.split('/');
  const out: string[] = [];
  for (const seg of parts) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return `/${out.join('/')}`;
}

/** Resolves the realpath of the deepest existing ancestor to catch symlink escapes into the repo. */
function resolveRealPath(absPath: string): string {
  const norm = normalizePosix(absPath);
  const trail: string[] = [];
  let cur = norm;
  while (cur !== '/') {
    try {
      const real = realpathSync(cur);
      return trail.length === 0 ? real : normalizePosix(`${real}/${trail.reverse().join('/')}`);
    } catch {
      const idx = cur.lastIndexOf('/');
      trail.push(cur.slice(idx + 1));
      cur = idx <= 0 ? '/' : cur.slice(0, idx);
    }
  }
  return norm;
}

/** Known normalized git remote slugs for checkouts of this repository (private working repo and public mirror). */
const KNOWN_REPO_SLUGS = new Set(['the-owner/systemgaming', 'the-owner/system-gaming-public']);

/** Extracts a lowercase `owner/repo` slug (or normalized URL) from a git remote URL string. */
export function normalizeRemoteSlug(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '').replace(/\.git$/i, '');
  const sshMatch = /^[^@]+@[^:]+:(.+)$/.exec(trimmed);
  if (sshMatch?.[1]) return sshMatch[1].toLowerCase();
  const httpsMatch = /^https?:\/\/[^/]+\/(.+)$/i.exec(trimmed);
  if (httpsMatch?.[1]) return httpsMatch[1].toLowerCase();
  return trimmed.toLowerCase();
}

function readUtf8IfFile(path: string): string | null {
  try {
    if (statSync(path).isDirectory()) return null;
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

function existsAsFile(path: string): boolean {
  try {
    return !statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Resolves the realpath of the git common directory for a checkout root, or null if not a git checkout root. */
function gitCommonDirOf(checkoutRoot: string): string | null {
  const dotGit = join(checkoutRoot, '.git');
  try {
    if (statSync(dotGit).isDirectory()) return resolveRealPath(dotGit);
  } catch {
    return null;
  }
  const text = readUtf8IfFile(dotGit);
  if (!text) return null;
  const m = /^gitdir:\s*(.+)$/m.exec(text);
  if (!m?.[1]) return null;
  const rawGitDir = m[1].trim();
  const gitDir = rawGitDir.startsWith('/') ? resolveRealPath(rawGitDir) : resolveRealPath(join(checkoutRoot, rawGitDir));
  const commonText = readUtf8IfFile(join(gitDir, 'commondir'));
  if (!commonText) return gitDir;
  const rawCommon = commonText.trim();
  return rawCommon.startsWith('/') ? resolveRealPath(rawCommon) : resolveRealPath(join(gitDir, rawCommon));
}

/** Reads all normalized remote slugs from a git common directory's config file. */
function gitRemoteSlugsOf(commonDir: string): ReadonlySet<string> {
  const cfg = readUtf8IfFile(join(commonDir, 'config'));
  const slugs = new Set<string>();
  if (!cfg) return slugs;
  for (const line of cfg.split('\n')) {
    const m = /^\s*url\s*=\s*(.+)$/.exec(line);
    if (m?.[1]) slugs.add(normalizeRemoteSlug(m[1]));
  }
  return slugs;
}

/** Reads the `name` field of package.json in a directory, or null if missing/invalid. */
function packageNameOf(dir: string): string | null {
  const raw = readUtf8IfFile(join(dir, 'package.json'));
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && 'name' in parsed && typeof (parsed as { name?: unknown }).name === 'string') {
      return (parsed as { name: string }).name;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Checks whether a preview directory is allowed: it must be an explicit absolute path
 * that resolves strictly outside this checkout and outside any other checkout or copy
 * of this repository (detected via git commondir, git remote URL, or repo package fingerprint).
 */
export function isPreviewDirAllowed(previewDir: string, repoRoot: string = REPO_ROOT): boolean {
  if (!previewDir || !previewDir.startsWith('/')) return false;
  const normRepo = resolveRealPath(repoRoot);
  const normTarget = resolveRealPath(previewDir);
  if (normTarget === normRepo || normTarget.startsWith(`${normRepo}/`)) return false;

  const ownCommon = gitCommonDirOf(normRepo);
  const ownSlugs = new Set<string>(KNOWN_REPO_SLUGS);
  if (ownCommon) {
    for (const s of gitRemoteSlugsOf(ownCommon)) ownSlugs.add(s);
  }
  const ownPkg = packageNameOf(normRepo) ?? 'hunter-system';

  // Walk every ancestor of the target path to refuse paths inside any other worktree, clone, or clean copy of this repo
  let cur = normTarget;
  while (cur !== '/') {
    const common = gitCommonDirOf(cur);
    if (common) {
      if (ownCommon && common === ownCommon) return false;
      for (const s of gitRemoteSlugsOf(common)) {
        if (ownSlugs.has(s)) return false;
      }
    }
    if (packageNameOf(cur) === ownPkg && existsAsFile(join(cur, 'server.ts')) && existsAsFile(join(cur, 'src/core/protocol.ts'))) {
      return false;
    }
    const idx = cur.lastIndexOf('/');
    cur = idx <= 0 ? '/' : cur.slice(0, idx);
  }
  return true;
}

// ── 2. Zero-dependency PNG encoder (Web CompressionStream) ──────────────────

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i] ?? 0;
    c = (CRC_TABLE[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crc = crc32(out.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, crc, false);
  return out;
}

async function zlibDeflate(input: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('deflate');
  const writer = cs.writable.getWriter();
  await writer.write(new Uint8Array(input));
  await writer.close();
  const buf = await new Response(cs.readable).arrayBuffer();
  return new Uint8Array(buf);
}

export async function encodePng(width: number, height: number, rgba: Uint8Array): Promise<Uint8Array> {
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width, false);
  dv.setUint32(4, height, false);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const c1 = pngChunk('IHDR', ihdr);
  const c2 = pngChunk('IDAT', await zlibDeflate(raw));
  const c3 = pngChunk('IEND', new Uint8Array(0));
  const out = new Uint8Array(sig.length + c1.length + c2.length + c3.length);
  out.set(sig, 0);
  out.set(c1, sig.length);
  out.set(c2, sig.length + c1.length);
  out.set(c3, sig.length + c1.length + c2.length);
  return out;
}

// ── 3. Hunter Customizable Part Builders (independent part split!) ──────────

const HUNTER_BODY_PALETTE: SpritePalette = {
  k: { kind: 'fixed', hex: '#0d1729' },
  s: { kind: 'ramp', ramp: 'skin', shade: 0 },
  t: { kind: 'ramp', ramp: 'skin', shade: 1 },
  u: { kind: 'ramp', ramp: 'skin', shade: 2 },
  v: { kind: 'ramp', ramp: 'skin', shade: 3 },
  p: { kind: 'fixed', hex: '#141c2b' },
  q: { kind: 'fixed', hex: '#222f46' },
  r: { kind: 'fixed', hex: '#344766' },
  w: { kind: 'fixed', hex: '#546f96' },
  e: { kind: 'fixed', hex: '#eef8ff' },
};

const HUNTER_OUTFIT_PALETTE: SpritePalette = {
  k: { kind: 'fixed', hex: '#0d1729' },
  c: { kind: 'fixed', hex: '#131d30' },
  d: { kind: 'fixed', hex: '#1f2f4d' },
  f: { kind: 'fixed', hex: '#32486e' },
  g: { kind: 'fixed', hex: '#53709c' },
  a: { kind: 'ramp', ramp: 'accent', shade: 0 },
  b: { kind: 'ramp', ramp: 'accent', shade: 1 },
  m: { kind: 'ramp', ramp: 'accent', shade: 2 },
  n: { kind: 'ramp', ramp: 'accent', shade: 3 },
  z: { kind: 'fixed', hex: '#9eb6d1' },
  e: { kind: 'fixed', hex: '#eef9ff' },
};

const HUNTER_HAIR_PALETTE: SpritePalette = {
  k: { kind: 'fixed', hex: '#0d1729' },
  h: { kind: 'ramp', ramp: 'hair', shade: 0 },
  i: { kind: 'ramp', ramp: 'hair', shade: 1 },
  j: { kind: 'ramp', ramp: 'hair', shade: 2 },
  l: { kind: 'ramp', ramp: 'hair', shade: 3 },
};

const HUNTER_WEAPON_PALETTE: SpritePalette = {
  k: { kind: 'fixed', hex: '#0d1729' },
  x: { kind: 'fixed', hex: '#28364d' },
  y: { kind: 'fixed', hex: '#5a7294' },
  o: { kind: 'fixed', hex: '#a8c2de' },
  e: { kind: 'fixed', hex: '#eef9ff' },
  a: { kind: 'ramp', ramp: 'accent', shade: 0 },
  b: { kind: 'ramp', ramp: 'accent', shade: 1 },
  m: { kind: 'ramp', ramp: 'accent', shade: 2 },
  n: { kind: 'ramp', ramp: 'accent', shade: 3 },
};

const R_SKIN: MaterialRamp = ['s', 't', 'u', 'v'];
const R_SUIT: MaterialRamp = ['p', 'q', 'r', 'w'];
const R_COAT: MaterialRamp = ['c', 'd', 'f', 'g'];
const R_ACC: MaterialRamp = ['a', 'b', 'm', 'n'];
const R_HAIR: MaterialRamp = ['h', 'i', 'j', 'l'];
const R_STEEL: MaterialRamp = ['x', 'y', 'o', 'e'];

type HunterPose = {
  readonly hipX: number;
  readonly hipY: number;
  readonly leanX: number;
  readonly torsoDrop: number;
  readonly headTiltX: number;
  readonly headTiltY: number;
  readonly lFoot: readonly [number, number];
  readonly rFoot: readonly [number, number];
  readonly lHand: Vec3;
  readonly rHand: Vec3;
  readonly bladeTip: Vec3;
  readonly coatFlare: number;
  readonly hairWhip: number;
  readonly castSigil?: number;
  readonly bowDraw?: number;
  readonly shotStreak?: number;
  readonly slashArc?: {
    readonly cx: number;
    readonly cy: number;
    readonly rOuter: number;
    readonly rInner: number;
    readonly a0: number;
    readonly a1: number;
  };
  readonly prone?: boolean;
  readonly collapse?: number;
};

type HunterSkeleton = {
  readonly hip: Vec3;
  readonly shoulder: Vec3;
  readonly head: Vec3;
  readonly lFoot: Vec3;
  readonly rFoot: Vec3;
  readonly lKnee: Vec3;
  readonly rKnee: Vec3;
  readonly lShoulder: Vec3;
  readonly rShoulder: Vec3;
  readonly lElbow: Vec3;
  readonly rElbow: Vec3;
};

function hunterSkeleton(pose: HunterPose): HunterSkeleton {
  const drop = pose.collapse ?? 0;
  const hip: Vec3 = [pose.hipX, pose.hipY + drop, 0];
  const shoulder: Vec3 = [pose.hipX + pose.leanX, pose.hipY - 10.5 + pose.torsoDrop + drop * 0.85, 0.2];
  const head: Vec3 = [shoulder[0] + 0.8 + pose.headTiltX, shoulder[1] - 5.2 + pose.headTiltY, 0.6];
  const lFoot: Vec3 = [pose.lFoot[0], pose.lFoot[1], -1.8];
  const rFoot: Vec3 = [pose.rFoot[0], pose.rFoot[1], 1.8];
  const lKnee: Vec3 = [(hip[0] - 1.2 + lFoot[0]) * 0.5 + 1.1, (hip[1] + lFoot[1]) * 0.5 + drop * 0.3, -1.3];
  const rKnee: Vec3 = [(hip[0] + 1.4 + rFoot[0]) * 0.5 + 1.5, (hip[1] + rFoot[1]) * 0.5 + drop * 0.2, 1.6];
  const lShoulder: Vec3 = [shoulder[0] + 2.2, shoulder[1] + 0.8, -2.2];
  const rShoulder: Vec3 = [shoulder[0] - 2.0, shoulder[1] + 0.8, 2.4];
  const lElbow: Vec3 = [(lShoulder[0] + pose.lHand[0]) * 0.5 - 0.8, (lShoulder[1] + pose.lHand[1]) * 0.5 + 1.0, (lShoulder[2] + pose.lHand[2]) * 0.5];
  const rElbow: Vec3 = [(rShoulder[0] + pose.rHand[0]) * 0.5 - 1.2, (rShoulder[1] + pose.rHand[1]) * 0.5 + 1.1, (rShoulder[2] + pose.rHand[2]) * 0.5 + 0.5];
  return { hip, shoulder, head, lFoot, rFoot, lKnee, rKnee, lShoulder, rShoulder, lElbow, rElbow };
}

function buildHunterBodyPrims(pose: HunterPose): Prim[] {
  if (pose.prone) {
    // Lifted 1.0px uniformly across all 6 hunter parts so prone outline fits on row 47 with exact mix alignment
    return [
      { kind: 'capsule', ramp: R_SUIT, a: [5.5, 43.5, 0], b: [14.5, 42.2, 0.5], ra: 1.9, rb: 2.1 },
      { kind: 'capsule', ramp: R_SUIT, a: [7.5, 44.8, 1.5], b: [16.0, 43.2, 1.5], ra: 1.9, rb: 2.1 },
      { kind: 'capsule', ramp: R_SUIT, a: [13.0, 42.5, 1.0], b: [24.0, 40.8, 1.4], ra: 2.6, rb: 2.8 },
      { kind: 'ellipsoid', ramp: R_SKIN, c: [29.0, 41.4, 2.0], r: [3.2, 2.7, 2.8] },
      { kind: 'ellipsoid', ramp: R_SKIN, c: [27.2, 44.2, 3.4], r: [1.3, 1.2, 1.2] },
    ];
  }
  const s = hunterSkeleton(pose);
  return [
    { kind: 'capsule', ramp: R_SUIT, a: [s.hip[0] - 1.0, s.hip[1], -1.4], b: s.lKnee, ra: 2.2, rb: 1.8 },
    { kind: 'capsule', ramp: R_SUIT, a: s.lKnee, b: [s.lFoot[0], s.lFoot[1] - 1.6, -1.6], ra: 1.8, rb: 1.6 },
    { kind: 'ellipsoid', ramp: R_SUIT, c: [s.lFoot[0] + 0.9, s.lFoot[1] - 1.2, -1.6], r: [2.7, 1.4, 1.8] },
    { kind: 'capsule', ramp: R_SUIT, a: [s.hip[0] + 1.0, s.hip[1], 1.2], b: s.rKnee, ra: 2.3, rb: 1.9 },
    { kind: 'capsule', ramp: R_SUIT, a: s.rKnee, b: [s.rFoot[0], s.rFoot[1] - 1.6, 1.6], ra: 1.9, rb: 1.7 },
    { kind: 'ellipsoid', ramp: R_SUIT, c: [s.rFoot[0] + 1.0, s.rFoot[1] - 1.2, 1.8], r: [2.8, 1.4, 1.9] },
    { kind: 'capsule', ramp: R_SUIT, a: [s.hip[0], s.hip[1] - 0.5, 0], b: [s.shoulder[0], s.shoulder[1] + 1.0, 0], ra: 3.4, rb: 3.9 },
    { kind: 'capsule', ramp: R_SKIN, a: [s.shoulder[0] + 0.4, s.shoulder[1] - 0.5, 0.2], b: [s.head[0], s.head[1] + 2.5, 0.4], ra: 1.5, rb: 1.4 },
    { kind: 'ellipsoid', ramp: R_SKIN, c: s.head, r: [3.8, 4.0, 3.8] },
    { kind: 'dot', key: 'k', p: [s.head[0] + 1.8, s.head[1] + 0.1, s.head[2] + 3.9], r: 0.9 },
    { kind: 'dot', key: 'e', p: [s.head[0] + 2.3, s.head[1] + 0.0, s.head[2] + 4.3], r: 0.72 },
    { kind: 'capsule', ramp: R_SUIT, a: s.lShoulder, b: s.lElbow, ra: 1.5, rb: 1.3 },
    { kind: 'capsule', ramp: R_SUIT, a: s.lElbow, b: pose.lHand, ra: 1.3, rb: 1.1 },
    { kind: 'ellipsoid', ramp: R_SKIN, c: pose.lHand, r: [1.3, 1.3, 1.3] },
    { kind: 'capsule', ramp: R_SUIT, a: s.rShoulder, b: s.rElbow, ra: 1.6, rb: 1.4 },
    { kind: 'capsule', ramp: R_SUIT, a: s.rElbow, b: pose.rHand, ra: 1.4, rb: 1.2 },
    { kind: 'ellipsoid', ramp: R_SKIN, c: pose.rHand, r: [1.45, 1.45, 1.5] },
  ];
}

function buildHunterCoatPrims(pose: HunterPose): Prim[] {
  if (pose.prone) {
    return [
      { kind: 'capsule', ramp: R_COAT, a: [12.5, 42.4, 1.6], b: [24.2, 40.4, 2.2], ra: 3.1, rb: 3.3 },
      { kind: 'capsule', ramp: R_ACC, a: [12.5, 44.2, 2.4], b: [23.8, 42.4, 2.7], ra: 0.75, rb: 0.75, emissive: true },
      { kind: 'ellipsoid', ramp: R_COAT, c: [23.5, 39.6, 2.6], r: [2.8, 2.2, 2.4] },
      { kind: 'capsule', ramp: R_COAT, a: [22.5, 40.8, 3.0], b: [26.2, 44.0, 3.2], ra: 1.5, rb: 1.2 },
    ];
  }
  const s = hunterSkeleton(pose);
  const coatBotY = Math.min(42.8, s.hip[1] + 8.6);
  const coatDrop = coatBotY - (s.hip[1] + 0.5);
  const maxTilt = coatDrop * 0.62;
  const rawDx = -1.4 - pose.coatFlare;
  const coatBotX = Math.abs(rawDx) > maxTilt
    ? s.hip[0] - 0.2 + Math.sign(rawDx) * maxTilt
    : s.hip[0] - 1.6 - pose.coatFlare;
  const coatBot: Vec3 = [coatBotX, coatBotY, 0.1];
  const prims: Prim[] = [
    { kind: 'coat', ramp: R_COAT, trimRamp: R_ACC, top: [s.shoulder[0], s.shoulder[1] - 0.6, 0.9], bot: [s.hip[0], s.hip[1] + 1.2, 0.9], wTop: 4.5, wBot: 4.0, depth: 2.8, trimCenter: true },
    { kind: 'coat', ramp: R_COAT, trimRamp: R_ACC, top: [s.hip[0] - 0.2, s.hip[1] + 0.5, 0.4], bot: coatBot, wTop: 4.1, wBot: 5.8 + Math.abs(pose.coatFlare) * 0.6, depth: 2.3, split: true, trimBottom: true },
    { kind: 'capsule', ramp: R_COAT, a: [s.shoulder[0] - 2.8, s.shoulder[1] - 0.2, 1.6], b: [s.shoulder[0] - 2.2, s.shoulder[1] - 2.4, 1.8], ra: 1.5, rb: 1.2 },
    { kind: 'capsule', ramp: R_ACC, a: [s.shoulder[0] - 2.6, s.shoulder[1] - 2.0, 2.2], b: [s.shoulder[0] + 1.0, s.shoulder[1] - 0.7, 2.5], ra: 0.75, rb: 0.7, emissive: true },
    { kind: 'ellipsoid', ramp: R_COAT, c: [s.rShoulder[0] - 0.3, s.rShoulder[1] - 0.5, s.rShoulder[2] + 0.4], r: [2.5, 2.0, 2.4] },
    { kind: 'ellipsoid', ramp: R_ACC, c: [s.rShoulder[0] - 0.3, s.rShoulder[1] - 1.2, s.rShoulder[2] + 1.4], r: [1.5, 0.8, 1.2], emissive: true },
    { kind: 'ellipsoid', ramp: R_COAT, c: [s.lShoulder[0] + 0.3, s.lShoulder[1] - 0.5, s.lShoulder[2] + 0.2], r: [2.2, 1.8, 2.0] },
    { kind: 'capsule', ramp: R_COAT, a: s.rShoulder, b: s.rElbow, ra: 1.85, rb: 1.6 },
    {
      kind: 'capsule',
      ramp: R_COAT,
      a: s.rElbow,
      b: [s.rElbow[0] + (pose.rHand[0] - s.rElbow[0]) * 0.78, s.rElbow[1] + (pose.rHand[1] - s.rElbow[1]) * 0.78, s.rElbow[2] + (pose.rHand[2] - s.rElbow[2]) * 0.78],
      ra: 1.6,
      rb: 1.45,
    },
    {
      kind: 'ellipsoid',
      ramp: R_ACC,
      c: [s.rElbow[0] + (pose.rHand[0] - s.rElbow[0]) * 0.74, s.rElbow[1] + (pose.rHand[1] - s.rElbow[1]) * 0.74, pose.rHand[2] + 0.4],
      r: [1.3, 1.1, 1.3],
      emissive: true,
    },
    { kind: 'capsule', ramp: R_ACC, a: [s.hip[0] - 3.6, s.hip[1] - 0.2, 2.8], b: [s.hip[0] + 3.4, s.hip[1] - 0.2, 2.8], ra: 0.9, rb: 0.9 },
    { kind: 'dot', key: 'z', p: [s.hip[0] + 1.0, s.hip[1] - 0.2, 4.2], r: 0.95 },
  ];
  // Glowing System rune spell focus during cast clip (accent-colored so every hunter & weapon gets cast glow)
  if (pose.castSigil && pose.castSigil > 0) {
    const cx = pose.lHand[0] + 3.2;
    const cy = pose.lHand[1] - 1.5;
    prims.push(
      { kind: 'ring', ramp: R_ACC, c: [cx, cy, 6.2], rx: 3.4 * pose.castSigil, ry: 5.2 * pose.castSigil, tube: 1.25, emissive: true, outline: false },
      { kind: 'ellipsoid', ramp: R_ACC, c: [cx, cy, 6.8], r: [2.0 * pose.castSigil, 2.0 * pose.castSigil, 1.8], emissive: true, outline: false },
      { kind: 'dot', key: 'e', p: [cx, cy, 8.8], r: 1.1 * pose.castSigil },
    );
  }
  return prims;
}

function buildHunterHairSweptPrims(pose: HunterPose): Prim[] {
  if (pose.prone) {
    return [
      { kind: 'ellipsoid', ramp: R_HAIR, c: [27.8, 39.8, 2.8], r: [3.3, 2.1, 2.5] },
      { kind: 'capsule', ramp: R_HAIR, a: [26.2, 39.4, 2.8], b: [23.4, 38.2, 2.4], ra: 1.4, rb: 0.7 },
    ];
  }
  const { head } = hunterSkeleton(pose);
  return [
    { kind: 'ellipsoid', ramp: R_HAIR, c: [head[0] - 0.7, head[1] - 2.5, head[2] + 0.6], r: [4.2, 2.7, 3.8] },
    { kind: 'capsule', ramp: R_HAIR, a: [head[0] - 2.0, head[1] - 2.4, head[2] + 0.4], b: [head[0] - 5.6 - pose.hairWhip, head[1] - 1.2 + pose.hairWhip * 0.4, head[2] - 0.2], ra: 2.1, rb: 0.85 },
    { kind: 'capsule', ramp: R_HAIR, a: [head[0] - 2.2, head[1] - 0.7, head[2] + 0.2], b: [head[0] - 5.0 - pose.hairWhip, head[1] + 1.6, head[2] - 0.4], ra: 1.8, rb: 0.75 },
    { kind: 'capsule', ramp: R_HAIR, a: [head[0] - 0.4, head[1] - 3.6, head[2] + 0.9], b: [head[0] - 3.0 - pose.hairWhip * 0.5, head[1] - 4.5, head[2] + 0.5], ra: 1.4, rb: 0.65 },
    { kind: 'capsule', ramp: R_HAIR, a: [head[0] + 0.8, head[1] - 3.5, head[2] + 2.2], b: [head[0] + 3.6, head[1] - 2.3, head[2] + 2.4], ra: 1.3, rb: 0.65 },
  ];
}

/** Second hair style for mix proof: high tied-back flowing ponytail with side-swept fringe. */
function buildHunterHairPonytailPrims(pose: HunterPose): Prim[] {
  if (pose.prone) {
    return [
      { kind: 'ellipsoid', ramp: R_HAIR, c: [27.8, 39.8, 2.8], r: [3.2, 2.0, 2.5] },
      { kind: 'capsule', ramp: R_HAIR, a: [25.2, 39.5, 2.8], b: [19.5, 37.8, 2.2], ra: 1.8, rb: 0.9 },
    ];
  }
  const { head } = hunterSkeleton(pose);
  const w = pose.hairWhip;
  return [
    // Smooth crown & front side-swept bangs
    { kind: 'ellipsoid', ramp: R_HAIR, c: [head[0] - 0.4, head[1] - 2.4, head[2] + 0.8], r: [4.1, 2.5, 3.8] },
    { kind: 'capsule', ramp: R_HAIR, a: [head[0] + 0.6, head[1] - 3.4, head[2] + 2.2], b: [head[0] + 3.6, head[1] - 2.0, head[2] + 2.5], ra: 1.3, rb: 0.65 },
    // High ponytail knot & long cascading tail sweeping behind shoulders
    { kind: 'ellipsoid', ramp: R_HAIR, c: [head[0] - 4.2, head[1] - 2.2, head[2] + 0.5], r: [1.7, 1.7, 1.7] },
    { kind: 'capsule', ramp: R_HAIR, a: [head[0] - 4.6, head[1] - 2.2, head[2] + 0.4], b: [head[0] - 8.2 - w * 1.1, head[1] + 1.8 - w * 0.4, head[2] + 0.1], ra: 2.1, rb: 1.6 },
    { kind: 'capsule', ramp: R_HAIR, a: [head[0] - 8.2 - w * 1.1, head[1] + 1.8 - w * 0.4, head[2] + 0.1], b: [head[0] - 9.8 - w * 1.5, head[1] + 8.5 - w * 0.7, head[2] - 0.2], ra: 1.6, rb: 0.8 },
  ];
}

function buildHunterSwordPrims(pose: HunterPose): Prim[] {
  if (pose.prone) {
    return [
      { kind: 'blade', ramp: R_STEEL, edgeRamp: R_ACC, a: [28.2, 44.2, 3.8], b: [37.5, 44.8, 4.0], w0: 1.25, w1: 0.6 },
      { kind: 'capsule', ramp: R_ACC, a: [27.8, 42.4, 4.2], b: [28.4, 45.5, 4.2], ra: 0.85, rb: 0.85, emissive: true },
    ];
  }
  const dir = vNorm(vSub(pose.bladeTip, pose.rHand));
  const pommel: Vec3 = [pose.rHand[0] - dir[0] * 3.0, pose.rHand[1] - dir[1] * 3.0, pose.rHand[2] - dir[2] * 3.0];
  const guardCenter: Vec3 = [pose.rHand[0] + dir[0] * 1.8, pose.rHand[1] + dir[1] * 1.8, pose.rHand[2] + dir[2] * 1.8 + 0.8];
  const perpX = -dir[1];
  const perpY = dir[0];
  const prims: Prim[] = [
    { kind: 'capsule', ramp: R_STEEL, a: pommel, b: guardCenter, ra: 0.85, rb: 0.85 },
    { kind: 'capsule', ramp: R_ACC, a: [guardCenter[0] - perpX * 2.5, guardCenter[1] - perpY * 2.5, guardCenter[2] + 0.4], b: [guardCenter[0] + perpX * 2.5, guardCenter[1] + perpY * 2.5, guardCenter[2] + 0.4], ra: 0.95, rb: 0.95, emissive: true },
    { kind: 'blade', ramp: R_STEEL, edgeRamp: R_ACC, a: guardCenter, b: pose.bladeTip, w0: 1.55, w1: 0.55 },
  ];
  if (pose.slashArc) {
    prims.push(
      { kind: 'arc', ramp: R_ACC, cx: pose.slashArc.cx, cy: pose.slashArc.cy, cz: 7.0, rOuter: pose.slashArc.rOuter, rInner: pose.slashArc.rInner, a0: pose.slashArc.a0, a1: pose.slashArc.a1 },
      { kind: 'arc', ramp: R_STEEL, cx: pose.slashArc.cx, cy: pose.slashArc.cy, cz: 7.8, rOuter: pose.slashArc.rOuter, rInner: pose.slashArc.rOuter - 1.6, a0: pose.slashArc.a0 + (pose.slashArc.a1 - pose.slashArc.a0) * 0.35, a1: pose.slashArc.a1 },
    );
  }
  return prims;
}

/** Second weapon for mix proof: System recurve energy bow (Round 2: bow -> 'shot'). */
function buildHunterBowPrims(pose: HunterPose): Prim[] {
  if (pose.prone) {
    return [
      { kind: 'arc', ramp: R_STEEL, cx: 30.0, cy: 42.2, cz: 4.2, rOuter: 6.2, rInner: 4.6, a0: -0.8, a1: 0.72 },
      { kind: 'capsule', ramp: R_ACC, a: [33.5, 38.8, 4.4], b: [33.5, 44.6, 4.4], ra: 0.65, rb: 0.65, emissive: true },
    ];
  }
  const draw = pose.bowDraw ?? 0;
  // Held forward in grip hand; bow limbs curve cleanly with glowing accent bowstring
  const cx = pose.rHand[0] + 2.8 + draw * 2.0;
  const cy = pose.rHand[1] - 1.8;
  const topTip: Vec3 = [cx - 2.8, cy - 8.2, 4.8];
  const midGrip: Vec3 = [cx + 2.8, cy, 5.2];
  const botTip: Vec3 = [cx - 2.8, cy + 8.2, 4.8];
  const stringPull: Vec3 = [cx - 3.0 - draw * 4.5, cy, 5.0];
  const prims: Prim[] = [
    // Upper and lower recurve bow limbs
    { kind: 'capsule', ramp: R_STEEL, a: midGrip, b: [cx + 0.6, cy - 5.2, 5.0], ra: 1.15, rb: 1.0 },
    { kind: 'capsule', ramp: R_ACC, a: [cx + 0.6, cy - 5.2, 5.0], b: topTip, ra: 1.0, rb: 0.75, emissive: true },
    { kind: 'capsule', ramp: R_STEEL, a: midGrip, b: [cx + 0.6, cy + 5.2, 5.0], ra: 1.15, rb: 1.0 },
    { kind: 'capsule', ramp: R_ACC, a: [cx + 0.6, cy + 5.2, 5.0], b: botTip, ra: 1.0, rb: 0.75, emissive: true },
    // Glowing bowstring
    { kind: 'capsule', ramp: R_ACC, a: topTip, b: stringPull, ra: 0.55, rb: 0.55, emissive: true, outline: false },
    { kind: 'capsule', ramp: R_ACC, a: botTip, b: stringPull, ra: 0.55, rb: 0.55, emissive: true, outline: false },
  ];
  if (draw > 0.1) {
    // Nocked glowing energy arrow
    prims.push({ kind: 'blade', ramp: R_STEEL, edgeRamp: R_ACC, a: stringPull, b: [Math.min(37.5, cx + 6.5), cy, 5.6], w0: 0.9, w1: 0.5 });
  }
  if (pose.shotStreak && pose.shotStreak > 0) {
    prims.push(
      { kind: 'blade', ramp: R_ACC, a: [cx + 2.0, cy, 7.2], b: [38.8, cy, 7.6], w0: 2.2 * pose.shotStreak, w1: 0.7, outline: false },
      { kind: 'blade', ramp: R_STEEL, a: [cx + 4.5, cy, 7.8], b: [38.8, cy, 8.0], w0: 1.1 * pose.shotStreak, w1: 0.4, outline: false },
    );
  }
  return prims;
}

type HunterClipKey = 'idle' | 'move' | 'slash' | 'shot' | 'cast' | 'hurt' | 'down';

const HUNTER_CLIPS_SPEC: Readonly<Record<HunterClipKey, { readonly poses: readonly HunterPose[]; readonly contact?: number; readonly standing: boolean }>> = {
  idle: {
    standing: true,
    poses: [
      { hipX: 18.5, hipY: 34.0, leanX: 0.6, torsoDrop: 0.0, headTiltX: 0, headTiltY: 0, lFoot: [14.5, 46.8], rFoot: [22.5, 46.8], lHand: [24.2, 29.0, -2.0], rHand: [21.5, 31.5, 3.8], bladeTip: [33.5, 22.0, 4.5], coatFlare: 0.2, hairWhip: 0.0 },
      { hipX: 18.5, hipY: 33.4, leanX: 0.7, torsoDrop: -0.4, headTiltX: 0.1, headTiltY: -0.3, lFoot: [14.5, 46.8], rFoot: [22.5, 46.8], lHand: [24.4, 28.4, -2.0], rHand: [21.7, 30.8, 3.8], bladeTip: [33.8, 21.0, 4.5], coatFlare: 0.6, hairWhip: 0.4 },
      { hipX: 18.5, hipY: 33.2, leanX: 0.8, torsoDrop: -0.5, headTiltX: 0.2, headTiltY: -0.4, lFoot: [14.5, 46.8], rFoot: [22.5, 46.8], lHand: [24.5, 28.2, -2.0], rHand: [21.8, 30.5, 3.8], bladeTip: [34.0, 20.6, 4.5], coatFlare: 0.9, hairWhip: 0.7 },
      { hipX: 18.5, hipY: 33.6, leanX: 0.7, torsoDrop: -0.2, headTiltX: 0.1, headTiltY: -0.2, lFoot: [14.5, 46.8], rFoot: [22.5, 46.8], lHand: [24.3, 28.7, -2.0], rHand: [21.6, 31.1, 3.8], bladeTip: [33.7, 21.4, 4.5], coatFlare: 0.5, hairWhip: 0.3 },
    ],
  },
  move: {
    standing: true,
    poses: [
      { hipX: 19.0, hipY: 34.4, leanX: 2.2, torsoDrop: 0.4, headTiltX: 0.5, headTiltY: 0.3, lFoot: [12.0, 45.8], rFoot: [25.5, 46.8], lHand: [25.5, 28.0, -2.2], rHand: [17.5, 32.0, 4.0], bladeTip: [28.0, 26.5, 4.6], coatFlare: 2.6, hairWhip: 1.8 },
      { hipX: 19.0, hipY: 33.0, leanX: 1.4, torsoDrop: -0.3, headTiltX: 0.3, headTiltY: -0.2, lFoot: [17.5, 46.8], rFoot: [21.2, 46.0], lHand: [23.5, 29.5, -2.0], rHand: [21.0, 31.2, 3.8], bladeTip: [32.5, 23.0, 4.5], coatFlare: 1.4, hairWhip: 1.0 },
      { hipX: 19.0, hipY: 34.4, leanX: 2.2, torsoDrop: 0.4, headTiltX: 0.5, headTiltY: 0.3, lFoot: [25.0, 46.8], rFoot: [12.8, 45.8], lHand: [15.5, 31.5, -2.2], rHand: [24.5, 29.8, 4.0], bladeTip: [35.5, 23.5, 4.6], coatFlare: 2.8, hairWhip: 2.0 },
      { hipX: 19.0, hipY: 33.0, leanX: 1.4, torsoDrop: -0.3, headTiltX: 0.3, headTiltY: -0.2, lFoot: [20.5, 46.2], rFoot: [17.8, 46.8], lHand: [22.0, 29.5, -2.0], rHand: [21.0, 31.2, 3.8], bladeTip: [32.5, 23.0, 4.5], coatFlare: 1.4, hairWhip: 1.0 },
    ],
  },
  slash: {
    standing: false,
    contact: 2,
    poses: [
      { hipX: 16.5, hipY: 34.6, leanX: -1.4, torsoDrop: 0.6, headTiltX: 0.2, headTiltY: 0.4, lFoot: [12.5, 46.8], rFoot: [21.5, 46.8], lHand: [22.5, 28.5, -2.0], rHand: [15.5, 22.0, 4.2], bladeTip: [9.0, 5.2, 4.8], coatFlare: -0.8, hairWhip: -0.6 },
      { hipX: 19.0, hipY: 33.8, leanX: 1.5, torsoDrop: 0.2, headTiltX: 0.6, headTiltY: 0.2, lFoot: [13.5, 46.8], rFoot: [24.5, 46.8], lHand: [24.5, 27.5, -2.2], rHand: [22.0, 19.5, 4.5], bladeTip: [28.0, 3.0, 5.2], coatFlare: 2.0, hairWhip: 1.5 },
      {
        hipX: 21.0, hipY: 35.0, leanX: 3.4, torsoDrop: 1.2, headTiltX: 1.0, headTiltY: 0.5,
        lFoot: [13.0, 46.8], rFoot: [27.5, 46.8], lHand: [16.0, 30.0, -2.2], rHand: [27.5, 31.5, 4.8], bladeTip: [37.5, 38.0, 5.5], coatFlare: 3.8, hairWhip: 2.5,
        slashArc: { cx: 21.5, cy: 25.0, rOuter: 17.5, rInner: 10.5, a0: -1.35, a1: 0.88 },
      },
      {
        hipX: 20.5, hipY: 34.8, leanX: 2.8, torsoDrop: 0.9, headTiltX: 0.8, headTiltY: 0.4,
        lFoot: [13.5, 46.8], rFoot: [26.8, 46.8], lHand: [17.5, 29.8, -2.2], rHand: [26.0, 33.8, 4.6], bladeTip: [36.2, 41.2, 5.2], coatFlare: 3.0, hairWhip: 1.8,
        slashArc: { cx: 22.0, cy: 26.5, rOuter: 16.5, rInner: 13.8, a0: -0.15, a1: 0.92 },
      },
      { hipX: 19.2, hipY: 34.2, leanX: 1.2, torsoDrop: 0.3, headTiltX: 0.3, headTiltY: 0.1, lFoot: [14.2, 46.8], rFoot: [23.8, 46.8], lHand: [22.8, 29.2, -2.0], rHand: [22.5, 32.0, 4.0], bladeTip: [34.5, 26.5, 4.6], coatFlare: 1.0, hairWhip: 0.5 },
    ],
  },
  shot: {
    standing: false,
    contact: 2,
    poses: [
      // Frame 0: plant stance, draw bow half
      { hipX: 16.5, hipY: 34.2, leanX: -0.6, torsoDrop: 0.2, headTiltX: 0.4, headTiltY: 0.0, lFoot: [12.5, 46.8], rFoot: [22.0, 46.8], lHand: [24.5, 27.5, -2.0], rHand: [21.5, 28.0, 4.0], bladeTip: [33.0, 22.0, 4.5], coatFlare: 0.2, hairWhip: 0.2, bowDraw: 0.55 },
      // Frame 1: full draw
      { hipX: 15.8, hipY: 34.4, leanX: -1.2, torsoDrop: 0.4, headTiltX: 0.8, headTiltY: 0.0, lFoot: [11.8, 46.8], rFoot: [22.5, 46.8], lHand: [25.5, 26.8, -2.0], rHand: [21.0, 27.5, 4.2], bladeTip: [33.0, 22.0, 4.5], coatFlare: -0.4, hairWhip: 0.6, bowDraw: 1.0 },
      // Frame 2: CONTACT — release energy arrow streak!
      { hipX: 17.5, hipY: 34.0, leanX: 1.0, torsoDrop: 0.0, headTiltX: 0.6, headTiltY: -0.1, lFoot: [12.5, 46.8], rFoot: [23.5, 46.8], lHand: [26.5, 26.5, -2.0], rHand: [22.5, 27.5, 4.2], bladeTip: [34.0, 22.0, 4.5], coatFlare: 1.6, hairWhip: 1.4, bowDraw: 0.15, shotStreak: 1.0 },
      // Frame 3: follow-through
      { hipX: 18.2, hipY: 34.0, leanX: 0.8, torsoDrop: 0.0, headTiltX: 0.2, headTiltY: 0.0, lFoot: [14.0, 46.8], rFoot: [22.8, 46.8], lHand: [25.0, 28.0, -2.0], rHand: [21.8, 29.8, 4.0], bladeTip: [33.5, 22.0, 4.5], coatFlare: 0.8, hairWhip: 0.6, bowDraw: 0.0, shotStreak: 0.4 },
    ],
  },
  cast: {
    standing: false,
    contact: 2,
    poses: [
      // Frame 0: gather energy at chest
      { hipX: 17.5, hipY: 34.5, leanX: -0.4, torsoDrop: 0.5, headTiltX: 0.2, headTiltY: 0.2, lFoot: [13.5, 46.8], rFoot: [22.0, 46.8], lHand: [22.5, 26.0, 3.8], rHand: [19.0, 33.0, 4.0], bladeTip: [28.0, 38.0, 4.5], coatFlare: 0.4, hairWhip: 0.4, castSigil: 0.45 },
      // Frame 1: lift hand & charge System sigil
      { hipX: 18.2, hipY: 33.4, leanX: 0.8, torsoDrop: -0.4, headTiltX: 0.4, headTiltY: -0.3, lFoot: [14.0, 46.8], rFoot: [22.8, 46.8], lHand: [26.5, 21.5, 4.2], rHand: [19.2, 33.2, 4.0], bladeTip: [28.5, 38.5, 4.5], coatFlare: 1.6, hairWhip: 1.2, castSigil: 0.85 },
      // Frame 2: CONTACT — full radiant System rune burst
      { hipX: 19.2, hipY: 33.2, leanX: 1.8, torsoDrop: -0.5, headTiltX: 0.8, headTiltY: -0.2, lFoot: [13.5, 46.8], rFoot: [24.2, 46.8], lHand: [28.8, 22.5, 4.5], rHand: [19.0, 33.5, 4.0], bladeTip: [28.0, 39.0, 4.5], coatFlare: 2.8, hairWhip: 2.0, castSigil: 1.25 },
      // Frame 3: dissipate
      { hipX: 18.6, hipY: 33.8, leanX: 1.0, torsoDrop: 0.0, headTiltX: 0.3, headTiltY: 0.0, lFoot: [14.2, 46.8], rFoot: [23.0, 46.8], lHand: [26.0, 26.5, 3.8], rHand: [20.5, 32.2, 4.0], bladeTip: [31.5, 28.0, 4.5], coatFlare: 1.0, hairWhip: 0.6, castSigil: 0.5 },
    ],
  },
  hurt: {
    standing: true,
    poses: [
      { hipX: 16.2, hipY: 34.8, leanX: -2.6, torsoDrop: 0.8, headTiltX: -1.5, headTiltY: -0.4, lFoot: [12.5, 46.8], rFoot: [20.5, 46.8], lHand: [22.5, 27.0, -1.8], rHand: [19.5, 29.0, 4.2], bladeTip: [27.0, 17.5, 4.6], coatFlare: -1.4, hairWhip: -1.5 },
      { hipX: 17.2, hipY: 34.4, leanX: -1.2, torsoDrop: 0.4, headTiltX: -0.6, headTiltY: -0.1, lFoot: [13.5, 46.8], rFoot: [21.5, 46.8], lHand: [23.2, 28.2, -2.0], rHand: [20.5, 30.2, 4.0], bladeTip: [30.5, 20.5, 4.5], coatFlare: -0.5, hairWhip: -0.6 },
    ],
  },
  down: {
    standing: true,
    poses: [
      { hipX: 18.0, hipY: 34.5, leanX: 2.2, torsoDrop: 1.8, headTiltX: 1.2, headTiltY: 1.8, lFoot: [12.5, 46.8], rFoot: [23.5, 46.8], lHand: [23.5, 38.5, -1.5], rHand: [22.0, 39.5, 3.8], bladeTip: [34.0, 44.2, 4.4], coatFlare: 1.2, hairWhip: 0.4, collapse: 4.8 },
      { hipX: 18.0, hipY: 42.0, leanX: 0, torsoDrop: 0, headTiltX: 0, headTiltY: 0, lFoot: [10, 46], rFoot: [14, 46], lHand: [24, 44, 0], rHand: [26, 45, 3], bladeTip: [36, 46, 3], coatFlare: 0, hairWhip: 0, prone: true },
    ],
  },
};

/** Canonical hunter part keys generated in cut 1 (including mix proof: 2 hairs, 2 weapons). */
export type HunterPartKey = 'body' | 'coat' | 'hairSwept' | 'hairPonytail' | 'sword' | 'bow';

/** Builds all customizable hunter part documents independently at fine (40x48 @ 1:1). */
export function generateHunterParts(
  cuts: CutEvent[],
  outlineNotDrawn: OutlineNotDrawnEvent[],
): Readonly<Record<HunterPartKey, SpriteHunterPartDoc>> {
  const grid = { w: 40, h: 48, scale: 1 as const };
  const feet = { x: 20, y: 48 };
  const allClips: readonly HunterClipKey[] = ['idle', 'move', 'slash', 'shot', 'cast', 'hurt', 'down'];
  const swordClips: readonly HunterClipKey[] = ['idle', 'move', 'slash', 'cast', 'hurt', 'down'];
  const bowClips: readonly HunterClipKey[] = ['idle', 'move', 'shot', 'cast', 'hurt', 'down'];

  const buildBody = (): SpriteHunterPartDoc => {
    const id = 'hunter-body';
    const pool: SpriteFrame[] = [];
    const clips: Partial<Record<SpriteClipName, SpriteClip>> = {};
    for (const clipName of allClips) {
      const spec = HUNTER_CLIPS_SPEC[clipName];
      const idxs: number[] = [];
      for (let f = 0; f < spec.poses.length; f += 1) {
        const rows2d = rasterizeSingle({
          id,
          clip: clipName,
          frame: f,
          prims: buildHunterBodyPrims(spec.poses[f]!),
          outlineKey: 'k',
          standing: spec.standing,
          cuts,
          outlineNotDrawn,
        });
        idxs.push(internFrame(pool, trimGrid(rows2d)));
      }
      clips[clipName] = spec.contact !== undefined ? { frames: idxs, contact: spec.contact } : { frames: idxs };
    }
    return { kind: 'hunter-part', id, layer: 'body', density: 'fine', grid, feet, groundWidth: 22, palette: HUNTER_BODY_PALETTE, frames: pool, clips };
  };

  const buildSlot = (opts: {
    readonly id: string;
    readonly layer: 'outfit' | 'hair' | 'weapon';
    readonly palette: SpritePalette;
    readonly clipList: readonly HunterClipKey[];
    readonly outerOutlineOnly: boolean;
    readonly primsOf: (pose: HunterPose) => readonly Prim[];
  }): SpriteHunterPartDoc => {
    const pool: SpriteFrame[] = [];
    const clips: Partial<Record<SpriteClipName, SpriteClip>> = {};
    for (const clipName of opts.clipList) {
      const spec = HUNTER_CLIPS_SPEC[clipName];
      const idxs: number[] = [];
      for (let f = 0; f < spec.poses.length; f += 1) {
        const pose = spec.poses[f]!;
        const rows2d = rasterizeHunterSlot({
          id: opts.id,
          clip: clipName,
          frame: f,
          bodyPrims: buildHunterBodyPrims(pose),
          partPrims: opts.primsOf(pose),
          outlineKey: 'k',
          standing: spec.standing,
          outerOutlineOnly: opts.outerOutlineOnly,
          cuts,
          outlineNotDrawn,
        });
        idxs.push(internFrame(pool, trimGrid(rows2d)));
      }
      clips[clipName] = spec.contact !== undefined ? { frames: idxs, contact: spec.contact } : { frames: idxs };
    }
    return { kind: 'hunter-part', id: opts.id, layer: opts.layer, density: 'fine', grid, feet, groundWidth: 22, palette: opts.palette, frames: pool, clips };
  };

  return {
    body: buildBody(),
    coat: buildSlot({ id: 'hunter-coat', layer: 'outfit', palette: HUNTER_OUTFIT_PALETTE, clipList: allClips, outerOutlineOnly: true, primsOf: buildHunterCoatPrims }),
    hairSwept: buildSlot({ id: 'hunter-hair-swept', layer: 'hair', palette: HUNTER_HAIR_PALETTE, clipList: allClips, outerOutlineOnly: true, primsOf: buildHunterHairSweptPrims }),
    hairPonytail: buildSlot({ id: 'hunter-hair-ponytail', layer: 'hair', palette: HUNTER_HAIR_PALETTE, clipList: allClips, outerOutlineOnly: true, primsOf: buildHunterHairPonytailPrims }),
    sword: buildSlot({ id: 'hunter-sword', layer: 'weapon', palette: HUNTER_WEAPON_PALETTE, clipList: swordClips, outerOutlineOnly: false, primsOf: buildHunterSwordPrims }),
    bow: buildSlot({ id: 'hunter-bow', layer: 'weapon', palette: HUNTER_WEAPON_PALETTE, clipList: bowClips, outerOutlineOnly: false, primsOf: buildHunterBowPrims }),
  };
}

/** Returns true if a sprite document id is marked as hand-painted in SPRITE_PROVENANCE. */
export function isPaintedDocId(id: string): boolean {
  return SPRITE_PROVENANCE[id]?.source === 'painted';
}

/** Builds only the non-painted (generated) enemy sprite documents in memory with cut/outline diagnostics. */
export function buildGeneratedEnemyDocs(): {
  readonly enemies: readonly SpriteEnemyDoc[];
  readonly skippedPaintedIds: readonly string[];
  readonly cuts: readonly CutEvent[];
  readonly outlineNotDrawn: readonly OutlineNotDrawnEvent[];
} {
  const cuts: CutEvent[] = [];
  const outlineNotDrawn: OutlineNotDrawnEvent[] = [];
  const all = generateAllEnemyDocs(cuts, outlineNotDrawn);
  const enemies: SpriteEnemyDoc[] = [];
  const skippedPaintedIds: string[] = [];
  for (const doc of all) {
    if (isPaintedDocId(doc.id)) skippedPaintedIds.push(doc.id);
    else enemies.push(doc);
  }
  return {
    enemies,
    skippedPaintedIds,
    cuts: cuts.filter(c => !isPaintedDocId(c.id)),
    outlineNotDrawn: outlineNotDrawn.filter(o => !isPaintedDocId(o.id)),
  };
}

/** Builds all cut 1 sprite documents in memory (hunter parts + all 16 enemy types) with body-cut and outline-omission diagnostics. */
export function buildAllSpriteDocs(): {
  readonly hunterParts: Readonly<Record<HunterPartKey, SpriteHunterPartDoc>>;
  readonly enemies: readonly SpriteEnemyDoc[];
  readonly cuts: readonly CutEvent[];
  readonly outlineNotDrawn: readonly OutlineNotDrawnEvent[];
} {
  const cuts: CutEvent[] = [];
  const outlineNotDrawn: OutlineNotDrawnEvent[] = [];
  const hunterParts = generateHunterParts(cuts, outlineNotDrawn);
  const enemies = generateAllEnemyDocs(cuts, outlineNotDrawn);
  return { hunterParts, enemies, cuts, outlineNotDrawn };
}

// ── 4. TypeScript document serializers ──────────────────────────────────────

function formatPalette(p: SpritePalette): string {
  const lines = Object.entries(p).map(([k, v]) =>
    v.kind === 'fixed'
      ? `    ${k}: { kind: 'fixed', hex: '${v.hex}' },`
      : `    ${k}: { kind: 'ramp', ramp: '${v.ramp}', shade: ${v.shade} },`,
  );
  return `{\n${lines.join('\n')}\n  }`;
}

function formatFrames(frames: readonly SpriteFrame[]): string {
  const parts = frames.map(f => {
    if (f.rows.length === 0) return `    { x: ${f.x}, y: ${f.y}, rows: [] },`;
    const rows = f.rows.map(r => `        '${r}',`).join('\n');
    return `    {\n      x: ${f.x}, y: ${f.y},\n      rows: [\n${rows}\n      ],\n    },`;
  });
  return `[\n${parts.join('\n')}\n  ]`;
}

function formatClips(clips: SpriteBodyDoc['clips']): string {
  const lines = Object.entries(clips).map(([k, v]) => {
    if (!v) return '';
    const c = v.contact !== undefined ? `, contact: ${v.contact}` : '';
    return `    ${k}: { frames: [${v.frames.join(', ')}]${c} },`;
  });
  return `{\n${lines.filter(Boolean).join('\n')}\n  }`;
}

function emitHunterModule(parts: Readonly<Record<HunterPartKey, SpriteHunterPartDoc>>): string {
  const keys: readonly HunterPartKey[] = ['body', 'coat', 'hairSwept', 'hairPonytail', 'sword', 'bow'];
  const blocks = keys.map(key => {
    const d = parts[key];
    return `  ${key}: {
    kind: 'hunter-part',
    id: '${d.id}',
    layer: '${d.layer}',
    density: '${d.density}',
    grid: { w: ${d.grid.w}, h: ${d.grid.h}, scale: ${d.grid.scale} },
    feet: { x: ${d.feet.x}, y: ${d.feet.y} },
    groundWidth: ${d.groundWidth},
    palette: ${formatPalette(d.palette)},
    frames: ${formatFrames(d.frames)},
    clips: ${formatClips(d.clips)},
  },`;
  });
  return `// hunter.ts: customizable hunter part documents (40x48 at 1:1).
// Generated by scripts/sprite-gen.ts --write. Pure typed data; no DOM, storage or runtime dependencies.
import type { SpriteHunterPartDoc } from './types.ts';

/** Canonical keys for the built-in hunter part library. */
export type SpriteHunterPartKey = 'body' | 'coat' | 'hairSwept' | 'hairPonytail' | 'sword' | 'bow';

/** Modular hunter parts: base body, trenchcoat outfit, two hairstyles (swept, ponytail) and two weapons (sword, bow). */
export const HUNTER_PARTS: Readonly<Record<SpriteHunterPartKey, SpriteHunterPartDoc>> = {
${blocks.join('\n')}
};

/** Ordered list of every built-in hunter part document. */
export const HUNTER_PART_LIST: readonly SpriteHunterPartDoc[] = [
  HUNTER_PARTS.body,
  HUNTER_PARTS.coat,
  HUNTER_PARTS.hairSwept,
  HUNTER_PARTS.hairPonytail,
  HUNTER_PARTS.sword,
  HUNTER_PARTS.bow,
];
`;
}

function emitEnemyModule(doc: SpriteEnemyDoc, typeName: string): string {
  const constName = `ENEMY_${typeName.toUpperCase()}`;
  return `// enemy-${typeName}.ts: ${typeName} enemy sprite document (icon '${doc.icon}', 40x48 at 1:1).
// Generated by scripts/sprite-gen.ts --write. Pure typed data; no DOM, storage or runtime dependencies.
import type { SpriteEnemyDoc } from './types.ts';

/** Enemy sprite sheet for monster type '${typeName}' (icon '${doc.icon}'). */
export const ${constName}: SpriteEnemyDoc = {
  kind: 'enemy',
  id: '${doc.id}',
  icon: '${doc.icon}',
  density: '${doc.density}',
  grid: { w: ${doc.grid.w}, h: ${doc.grid.h}, scale: ${doc.grid.scale} },
  feet: { x: ${doc.feet.x}, y: ${doc.feet.y} },
  groundWidth: ${doc.groundWidth},
  palette: ${formatPalette(doc.palette)},
  frames: ${formatFrames(doc.frames)},
  clips: ${formatClips(doc.clips)},
};
`;
}

function emitEnemiesBarrel(): string {
  const imports = ENEMY_SPECS.map(s => `import { ENEMY_${s.type.toUpperCase()} } from './enemy-${s.type}.ts';`).join('\n');
  const listEntries = ENEMY_SPECS.map(s => `  ENEMY_${s.type.toUpperCase()},`).join('\n');
  const byIcon = ENEMY_SPECS.map(s => `  ${s.icon}: ENEMY_${s.type.toUpperCase()},`).join('\n');
  const reExports = ENEMY_SPECS.map(s => `export { ENEMY_${s.type.toUpperCase()} } from './enemy-${s.type}.ts';`).join('\n');
  return `// enemies.ts: registry of all 16 cut 1 enemy sprite sheets mapped 1-to-1 to TYPE_ICON.
// Generated by scripts/sprite-gen.ts --write.
import type { IconKey } from '../icons.ts';
import type { SpriteEnemyDoc } from './types.ts';
${imports}

${reExports}

/** All 16 cut 1 enemy sprite documents in canonical MonsterType order. */
export const ENEMY_SPRITES: readonly SpriteEnemyDoc[] = [
${listEntries}
];

/** Enemy sprite documents indexed by their TYPE_ICON icon key (one document per icon). */
export const ENEMY_BY_ICON: Readonly<Partial<Record<IconKey, SpriteEnemyDoc>>> = {
${byIcon}
};
`;
}

function emitIndexModule(): string {
  return `// index.ts: cut 1 sprite registry exports (40x48 standing / 64x48 one-shot at 1:1).
export * from './types.ts';
export * from './palettes.ts';
export * from './provenance.ts';
export * from './hunter.ts';
export * from './enemies.ts';
`;
}

// ── 5. Preview RGBA Canvas & Bitmap Font ────────────────────────────────────

class Canvas {
  readonly w: number;
  readonly h: number;
  readonly data: Uint8Array;

  constructor(w: number, h: number, bgHex = '#04070f') {
    this.w = w;
    this.h = h;
    this.data = new Uint8Array(w * h * 4);
    const bg = parseHex(bgHex);
    for (let i = 0; i < w * h; i += 1) {
      this.data[i * 4] = bg.r;
      this.data[i * 4 + 1] = bg.g;
      this.data[i * 4 + 2] = bg.b;
      this.data[i * 4 + 3] = 255;
    }
  }

  blendPx(x: number, y: number, r: number, g: number, b: number, a: number): void {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (ix < 0 || ix >= this.w || iy < 0 || iy >= this.h || a <= 0) return;
    const idx = (iy * this.w + ix) * 4;
    if (a >= 0.999) {
      this.data[idx] = r;
      this.data[idx + 1] = g;
      this.data[idx + 2] = b;
      this.data[idx + 3] = 255;
      return;
    }
    const inv = 1 - a;
    this.data[idx] = Math.round((this.data[idx] ?? 0) * inv + r * a);
    this.data[idx + 1] = Math.round((this.data[idx + 1] ?? 0) * inv + g * a);
    this.data[idx + 2] = Math.round((this.data[idx + 2] ?? 0) * inv + b * a);
    this.data[idx + 3] = 255;
  }

  fillRect(x: number, y: number, w: number, h: number, hex: string, alpha = 1): void {
    const c = parseHex(hex);
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.w, Math.ceil(x + w));
    const y1 = Math.min(this.h, Math.ceil(y + h));
    for (let py = y0; py < y1; py += 1) {
      for (let px = x0; px < x1; px += 1) this.blendPx(px, py, c.r, c.g, c.b, alpha);
    }
  }

  fillEllipse(cx: number, cy: number, rx: number, ry: number, hex: string, alpha = 1, softEdge = false): void {
    const c = parseHex(hex);
    const x0 = Math.max(0, Math.floor(cx - rx - 1));
    const x1 = Math.min(this.w - 1, Math.ceil(cx + rx + 1));
    const y0 = Math.max(0, Math.floor(cy - ry - 1));
    const y1 = Math.min(this.h - 1, Math.ceil(cy + ry + 1));
    for (let py = y0; py <= y1; py += 1) {
      for (let px = x0; px <= x1; px += 1) {
        const dx = (px + 0.5 - cx) / rx;
        const dy = (py + 0.5 - cy) / ry;
        const d = Math.hypot(dx, dy);
        if (d > 1) continue;
        const a = softEdge ? alpha * Math.pow(1 - d, 1.35) : d > 0.92 ? alpha * ((1 - d) / 0.08) : alpha;
        this.blendPx(px, py, c.r, c.g, c.b, a);
      }
    }
  }

  drawTokenRing(opts: {
    readonly cx: number;
    readonly cy: number;
    readonly rx: number;
    readonly ry: number;
    readonly cornerR: number;
    readonly thickness: number;
    readonly fillHex?: string;
    readonly fillAlpha?: number;
    readonly ringHex: string;
    readonly hpFrac: number;
    readonly startFront?: boolean;
  }): void {
    const { cx, cy, rx, ry, cornerR, thickness, fillHex, fillAlpha = 0, ringHex, hpFrac, startFront = false } = opts;
    const rc = parseHex(ringHex);
    const fc = fillHex ? parseHex(fillHex) : null;
    const outX = rx + thickness;
    const outY = ry + thickness;
    const x0 = Math.max(0, Math.floor(cx - outX - 1));
    const x1 = Math.min(this.w - 1, Math.ceil(cx + outX + 1));
    const y0 = Math.max(0, Math.floor(cy - outY - 1));
    const y1 = Math.min(this.h - 1, Math.ceil(cy + outY + 1));

    const sdfBox = (px: number, py: number, bx: number, by: number, rad: number): number => {
      const r = Math.min(rad, bx, by);
      const qx = Math.abs(px) - (bx - r);
      const qy = Math.abs(py) - (by - r);
      return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
    };
    const isOval = Math.abs(rx - ry) > 1 && cornerR >= Math.min(rx, ry) - 0.5;

    for (let py = y0; py <= y1; py += 1) {
      for (let px = x0; px <= x1; px += 1) {
        const dx = px + 0.5 - cx;
        const dy = py + 0.5 - cy;
        const dIn = isOval ? (Math.hypot(dx / rx, dy / ry) - 1) * Math.min(rx, ry) : sdfBox(dx, dy, rx, ry, cornerR);
        const dOut = isOval ? (Math.hypot(dx / outX, dy / outY) - 1) * Math.min(outX, outY) : sdfBox(dx, dy, outX, outY, cornerR + thickness);
        if (dIn < 0 && fc && fillAlpha > 0) this.blendPx(px, py, fc.r, fc.g, fc.b, fillAlpha);
        if (dIn >= -0.4 && dOut <= 0.4) {
          const edgeA = Math.min(1, Math.max(0, 0.5 - dOut)) * Math.min(1, Math.max(0, dIn + 0.5));
          const rawAng = Math.atan2(dy, dx);
          const startAng = startFront ? Math.PI / 2 : -Math.PI / 2;
          let frac = (rawAng - startAng) / (Math.PI * 2);
          while (frac < 0) frac += 1;
          while (frac >= 1) frac -= 1;
          this.blendPx(px, py, rc.r, rc.g, rc.b, edgeA * (frac <= hpFrac ? 0.95 : 0.2));
        }
      }
    }
  }
}

const FONT_5X7: Readonly<Record<string, readonly string[]>> = {
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  C: ['.####', '#....', '#....', '#....', '#....', '#....', '.####'],
  D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  G: ['.####', '#....', '#....', '#..##', '#...#', '#...#', '.###.'],
  H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['.###.', '..#..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  J: ['..###', '...#.', '...#.', '...#.', '#..#.', '#..#.', '.##..'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
  L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#...#', '#...#', '#...#', '#...#'],
  N: ['#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  W: ['#...#', '#...#', '#...#', '#...#', '#.#.#', '##.##', '#...#'],
  X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
  Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'],
  Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
  '0': ['.###.', '#..##', '#.#.#', '#.#.#', '##..#', '#...#', '.###.'],
  '1': ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  '2': ['.###.', '#...#', '....#', '..##.', '.#...', '#....', '#####'],
  '3': ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  '4': ['#...#', '#...#', '#...#', '#####', '....#', '....#', '....#'],
  '5': ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  '6': ['.###.', '#....', '####.', '#...#', '#...#', '#...#', '.###.'],
  '7': ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  '8': ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  '9': ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
  '.': ['.....', '.....', '.....', '.....', '.....', '.....', '..#..'],
  ':': ['.....', '..#..', '..#..', '.....', '..#..', '..#..', '.....'],
  '-': ['.....', '.....', '.....', '.###.', '.....', '.....', '.....'],
  '/': ['....#', '...#.', '...#.', '..#..', '.#...', '.#...', '#....'],
  '(': ['..#..', '.#...', '#....', '#....', '#....', '.#...', '..#..'],
  ')': ['..#..', '...#.', '....#', '....#', '....#', '...#.', '..#..'],
  '+': ['.....', '..#..', '..#..', '#####', '..#..', '..#..', '.....'],
  '#': ['.#.#.', '#####', '.#.#.', '.#.#.', '#####', '.#.#.', '.....'],
  ',': ['.....', '.....', '.....', '.....', '.....', '..#..', '.#...'],
  '&': ['.##..', '#..#.', '.##..', '#.#.#', '#..#.', '#..#.', '.##.#'],
  ' ': ['.....', '.....', '.....', '.....', '.....', '.....', '.....'],
};

function drawText(c: Canvas, text: string, x: number, y: number, hex = '#9fc2db', scale = 1): void {
  const up = text.toUpperCase();
  let cx = x;
  for (let i = 0; i < up.length; i += 1) {
    const glyph = FONT_5X7[up[i] ?? ' '] ?? FONT_5X7[' ']!;
    for (let gy = 0; gy < 7; gy += 1) {
      const row = glyph[gy] ?? '';
      for (let gx = 0; gx < 5; gx += 1) {
        if (row[gx] === '#') c.fillRect(cx + gx * scale, y + gy * scale, scale, scale, hex);
      }
    }
    cx += 6 * scale;
  }
}

function compositeWorldBitmap(
  docs: readonly SpriteBodyDoc[],
  clipName: SpriteClipName,
  frameIdxInClip: number,
  look: SpritePaletteLook,
  tint: SpriteTintMode,
  flipX = false,
  boxW: 40 | 64 = 40,
): Uint8Array {
  const w = boxW;
  const h = SPRITE_WORLD_BOX.h;
  const originX = boxW === SPRITE_ONESHOT_BOX.w ? -SPRITE_ONESHOT_SIDE_REACH : 0;
  const out = new Uint8Array(w * h * 4);
  for (const doc of docs) {
    const clip = doc.clips[clipName] ?? doc.clips.idle;
    if (!clip || clip.frames.length === 0) continue;
    const poolIdx = clip.frames[frameIdxInClip % clip.frames.length];
    if (poolIdx === undefined) continue;
    const frame = doc.frames[poolIdx];
    if (!frame) continue;
    const pal = resolvePalette(doc.palette, look, tint);
    for (let ry = 0; ry < frame.rows.length; ry += 1) {
      const row = frame.rows[ry];
      if (!row) continue;
      for (let rx = 0; rx < row.length; rx += 1) {
        const ch = row[rx];
        if (!ch || ch === '.') continue;
        const hex = pal[ch];
        if (!hex) continue;
        const rgb = parseHex(hex);
        const artX = frame.x + rx;
        const worldX = flipX ? SPRITE_WORLD_BOX.w - 1 - artX : artX;
        const bx = worldX - originX;
        const by = frame.y + ry;
        if (bx < 0 || bx >= w || by < 0 || by >= h) continue;
        const idx = (by * w + bx) * 4;
        out[idx] = rgb.r;
        out[idx + 1] = rgb.g;
        out[idx + 2] = rgb.b;
        out[idx + 3] = 255;
      }
    }
  }
  return out;
}

function blitPixelated(
  canvas: Canvas,
  bmp: Uint8Array,
  destX: number,
  destY: number,
  zoom: number,
  bw: 40 | 64 = 40,
): void {
  const bh = SPRITE_WORLD_BOX.h;
  const dw = Math.round(bw * zoom);
  const dh = Math.round(bh * zoom);
  const x0 = Math.round(destX);
  const y0 = Math.round(destY);
  for (let py = 0; py < dh; py += 1) {
    const sy = Math.min(bh - 1, Math.floor((py + 0.5) / zoom));
    for (let px = 0; px < dw; px += 1) {
      const sx = Math.min(bw - 1, Math.floor((px + 0.5) / zoom));
      const idx = (sy * bw + sx) * 4;
      const a = bmp[idx + 3] ?? 0;
      if (a === 0) continue;
      canvas.blendPx(x0 + px, y0 + py, bmp[idx] ?? 0, bmp[idx + 1] ?? 0, bmp[idx + 2] ?? 0, a / 255);
    }
  }
}

function drawMapFloor(canvas: Canvas, x0: number, y0: number, cols: number, rows: number, tileW: number, tileH: number, zoom: number): void {
  const pw = Math.round(cols * tileW * zoom);
  const ph = Math.round(rows * tileH * zoom);
  canvas.fillRect(x0, y0, pw, ph, '#060d16', 1);
  canvas.fillRect(x0, y0, pw, 1, '#1b4a6e', 0.8);
  canvas.fillRect(x0, y0 + ph - 1, pw, 1, '#1b4a6e', 0.8);
  canvas.fillRect(x0, y0, 1, ph, '#1b4a6e', 0.8);
  canvas.fillRect(x0 + pw - 1, y0, 1, ph, '#1b4a6e', 0.8);
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const cx = x0 + (c + 0.5) * tileW * zoom;
      const cy = y0 + (r + 0.5) * tileH * zoom;
      canvas.fillEllipse(cx, cy, Math.max(1.1, 1.5 * zoom), Math.max(1.1, 1.5 * zoom), '#4dd8ff', 0.28, true);
    }
  }
}

function drawWallTile(canvas: Canvas, tx: number, ty: number, tileW: number, tileH: number, zoom: number): void {
  const w = tileW * zoom;
  const h = tileH * zoom;
  const topH = h * 0.42;
  const faceH = h * 0.44;
  const footH = h - topH - faceH;
  canvas.fillRect(tx, ty, w, topH, '#122840', 1);
  const edge = Math.max(1, Math.round(2 * zoom));
  canvas.fillRect(tx, ty, w, edge, '#70d4ff', 0.92);
  canvas.fillRect(tx, ty + topH - edge, w, edge, '#70d4ff', 0.95);
  canvas.fillRect(tx, ty, edge, topH, '#52b8e8', 0.6);
  canvas.fillRect(tx + w - edge, ty, edge, topH, '#52b8e8', 0.6);
  canvas.fillRect(tx, ty + topH, w, faceH, '#1b4f70', 1);
  canvas.fillRect(tx + w * 0.33, ty + topH + edge, Math.max(1, zoom * 0.8), faceH - edge, '#103147', 0.55);
  canvas.fillRect(tx + w * 0.66, ty + topH + edge, Math.max(1, zoom * 0.8), faceH - edge, '#103147', 0.55);
  canvas.fillRect(tx, ty + topH + faceH, w, footH, '#1b4f70', 1);
  canvas.fillRect(tx, ty + topH + faceH, w, footH, '#04070f', 0.7);
}

type GroundMode = 'disc' | 'round' | 'oval';

function drawTokenAt(opts: {
  readonly canvas: Canvas;
  readonly tileX: number;
  readonly tileY: number;
  readonly tileW: number;
  readonly tileH: number;
  readonly zoom: number;
  readonly mode: GroundMode;
  readonly side: 'party' | 'foe';
  readonly bmp: Uint8Array;
  readonly bmpW?: 40 | 64;
  readonly groundWidth: number;
  readonly hpFrac: number;
}): void {
  const { canvas, tileX, tileY, tileW, tileH, zoom, mode, side, bmp, bmpW = 40, groundWidth, hpFrac } = opts;
  const ringHex = side === 'party' ? '#4dd8ff' : '#ff4d5e';
  const feetTileY = tileH === SPRITE_TILE ? SPRITE_FEET_WORLD_Y : Math.round(tileH * 0.7);
  const feetScreenX = tileX + (tileW / 2) * zoom;
  const feetScreenY = tileY + feetTileY * zoom;

  if (mode === 'disc') {
    const cx = tileX + (tileW / 2) * zoom;
    const cy = tileY + (tileH / 2) * zoom;
    canvas.drawTokenRing({ cx, cy, rx: 17 * zoom, ry: (tileH === SPRITE_TILE ? 17 : 13.5) * zoom, cornerR: side === 'party' ? 17 * zoom : 7 * zoom, thickness: 3 * zoom, fillHex: '#081426', fillAlpha: 0.82, ringHex, hpFrac, startFront: false });
    canvas.fillEllipse(feetScreenX, feetScreenY - 1 * zoom, groundWidth * 0.5 * zoom, 3.8 * zoom, '#02040a', 0.74, true);
  } else if (mode === 'round') {
    const cx = tileX + (tileW / 2) * zoom;
    const cy = tileY + (tileH / 2) * zoom;
    canvas.drawTokenRing({ cx, cy, rx: 17 * zoom, ry: (tileH === SPRITE_TILE ? 17 : 13.5) * zoom, cornerR: side === 'party' ? 17 * zoom : 7 * zoom, thickness: 2.6 * zoom, ringHex, hpFrac, startFront: true });
    canvas.fillEllipse(feetScreenX, feetScreenY - 0.6 * zoom, groundWidth * 0.6 * zoom, 4.6 * zoom, ringHex, 0.22, true);
    canvas.fillEllipse(feetScreenX, feetScreenY - 0.6 * zoom, groundWidth * 0.36 * zoom, 2.2 * zoom, '#04070f', 0.52, true);
  } else {
    const cy = feetScreenY - 1.0 * zoom;
    canvas.drawTokenRing({ cx: feetScreenX, cy, rx: 17.5 * zoom, ry: 8.5 * zoom, cornerR: side === 'party' ? 17.5 * zoom : 5.5 * zoom, thickness: 2.4 * zoom, ringHex, hpFrac, startFront: true });
    canvas.fillEllipse(feetScreenX, feetScreenY - 0.8 * zoom, groundWidth * 0.62 * zoom, 5.0 * zoom, ringHex, 0.24, true);
    canvas.fillEllipse(feetScreenX, feetScreenY - 0.8 * zoom, groundWidth * 0.34 * zoom, 2.2 * zoom, '#04070f', 0.5, true);
  }
  blitPixelated(canvas, bmp, feetScreenX - (bmpW / 2) * zoom, feetScreenY - SPRITE_WORLD_BOX.h * zoom, zoom, bmpW);
}

/** Fine-only map preview at zoom 1.1x or 1.8x (disc, open round, oval, overlap+wall, squashed 40x32). */
async function renderMapPreview(
  outPath: string,
  zoom: number,
  hunterSword: readonly SpriteBodyDoc[],
  hunterBow: readonly SpriteBodyDoc[],
  demon: SpriteEnemyDoc,
  dragon: SpriteEnemyDoc,
): Promise<void> {
  const pad = 20;
  const headerH = 26;
  const rowLabelH = 16;
  const gapY = 20;
  const cols = 4;
  const mapW = Math.round(cols * SPRITE_TILE * zoom);
  const std2H = Math.round(2 * SPRITE_TILE * zoom);
  const std3H = Math.round(3 * SPRITE_TILE * zoom);
  const sq3H = Math.round(3 * 32 * zoom);
  const totalW = Math.max(pad * 2 + mapW, 330);
  const totalH = pad + headerH + (rowLabelH + std2H + gapY) * 3 + (rowLabelH + std3H + gapY) + (rowLabelH + sq3H + pad);
  const canvas = new Canvas(totalW, totalH, '#04070f');

  drawText(canvas, `MAP PREVIEW ZOOM ${zoom.toFixed(1)}X - FINE 40X48 (1:1)`, pad, pad, '#dff3ff', 1);

  const hSword = compositeWorldBitmap(hunterSword, 'idle', 0, DEFAULT_SPRITE_LOOK, 'none', false);
  const hBow = compositeWorldBitmap(hunterBow, 'idle', 0, { skin: 'fair', hair: 'auburn', accentHex: '#59e6a8' }, 'none', false);
  const dIdleL = compositeWorldBitmap([demon], 'idle', 0, DEFAULT_SPRITE_LOOK, 'none', true);
  const drIdleL = compositeWorldBitmap([dragon], 'idle', 0, DEFAULT_SPRITE_LOOK, 'none', true);

  let curY = pad + headerH;
  const groundRows: readonly { readonly mode: GroundMode; readonly label: string }[] = [
    { mode: 'disc', label: '1. OLD FILLED DISC (#071222 + DARK SHADOW)' },
    { mode: 'round', label: '2. OPEN ROUND RING + LIT FOOT PATCH' },
    { mode: 'oval', label: '3. FLATTENED OVAL RING + LIT FOOT PATCH' },
  ];

  for (const gr of groundRows) {
    drawText(canvas, gr.label, pad, curY, '#8ab8d6', 1);
    curY += rowLabelH;
    drawMapFloor(canvas, pad, curY, cols, 2, SPRITE_TILE, SPRITE_TILE, zoom);
    drawTokenAt({ canvas, tileX: pad + 1 * SPRITE_TILE * zoom, tileY: curY + 1 * SPRITE_TILE * zoom, tileW: SPRITE_TILE, tileH: SPRITE_TILE, zoom, mode: gr.mode, side: 'party', bmp: hSword, groundWidth: 22, hpFrac: 0.85 });
    drawTokenAt({ canvas, tileX: pad + 2 * SPRITE_TILE * zoom, tileY: curY + 1 * SPRITE_TILE * zoom, tileW: SPRITE_TILE, tileH: SPRITE_TILE, zoom, mode: gr.mode, side: 'foe', bmp: dIdleL, groundWidth: 28, hpFrac: 0.75 });
    curY += std2H + gapY;
  }

  // Row 4: Front/back overlap + wall face
  drawText(canvas, '4. FRONT/BACK OVERLAP + WALL FACE (OVAL RING)', pad, curY, '#8ab8d6', 1);
  curY += rowLabelH;
  drawMapFloor(canvas, pad, curY, cols, 3, SPRITE_TILE, SPRITE_TILE, zoom);
  drawWallTile(canvas, pad + 0 * SPRITE_TILE * zoom, curY + 0 * SPRITE_TILE * zoom, SPRITE_TILE, SPRITE_TILE, zoom);
  drawWallTile(canvas, pad + 3 * SPRITE_TILE * zoom, curY + 0 * SPRITE_TILE * zoom, SPRITE_TILE, SPRITE_TILE, zoom);
  drawTokenAt({ canvas, tileX: pad + 0 * SPRITE_TILE * zoom, tileY: curY + 1 * SPRITE_TILE * zoom, tileW: SPRITE_TILE, tileH: SPRITE_TILE, zoom, mode: 'oval', side: 'party', bmp: hBow, groundWidth: 22, hpFrac: 0.9 });
  drawTokenAt({ canvas, tileX: pad + 1 * SPRITE_TILE * zoom, tileY: curY + 1 * SPRITE_TILE * zoom, tileW: SPRITE_TILE, tileH: SPRITE_TILE, zoom, mode: 'oval', side: 'foe', bmp: dIdleL, groundWidth: 28, hpFrac: 0.8 });
  drawTokenAt({ canvas, tileX: pad + 2 * SPRITE_TILE * zoom, tileY: curY + 1 * SPRITE_TILE * zoom, tileW: SPRITE_TILE, tileH: SPRITE_TILE, zoom, mode: 'oval', side: 'party', bmp: hSword, groundWidth: 22, hpFrac: 0.9 });
  drawTokenAt({ canvas, tileX: pad + 1 * SPRITE_TILE * zoom, tileY: curY + 2 * SPRITE_TILE * zoom, tileW: SPRITE_TILE, tileH: SPRITE_TILE, zoom, mode: 'oval', side: 'party', bmp: hSword, groundWidth: 22, hpFrac: 0.85 });
  drawTokenAt({ canvas, tileX: pad + 2 * SPRITE_TILE * zoom, tileY: curY + 2 * SPRITE_TILE * zoom, tileW: SPRITE_TILE, tileH: SPRITE_TILE, zoom, mode: 'oval', side: 'foe', bmp: drIdleL, groundWidth: 30, hpFrac: 0.7 });
  curY += std3H + gapY;

  // Row 5: Squashed rows (40x32 tiles)
  drawText(canvas, '5. SQUASHED ROWS (40X32 TILES, SAME SHEETS)', pad, curY, '#8ab8d6', 1);
  curY += rowLabelH;
  drawMapFloor(canvas, pad, curY, cols, 3, SPRITE_TILE, 32, zoom);
  drawWallTile(canvas, pad + 0 * SPRITE_TILE * zoom, curY + 0 * 32 * zoom, SPRITE_TILE, 32, zoom);
  drawWallTile(canvas, pad + 3 * SPRITE_TILE * zoom, curY + 0 * 32 * zoom, SPRITE_TILE, 32, zoom);
  drawTokenAt({ canvas, tileX: pad + 0 * SPRITE_TILE * zoom, tileY: curY + 1 * 32 * zoom, tileW: SPRITE_TILE, tileH: 32, zoom, mode: 'oval', side: 'party', bmp: hBow, groundWidth: 22, hpFrac: 0.9 });
  drawTokenAt({ canvas, tileX: pad + 1 * SPRITE_TILE * zoom, tileY: curY + 1 * 32 * zoom, tileW: SPRITE_TILE, tileH: 32, zoom, mode: 'oval', side: 'foe', bmp: dIdleL, groundWidth: 28, hpFrac: 0.8 });
  drawTokenAt({ canvas, tileX: pad + 2 * SPRITE_TILE * zoom, tileY: curY + 1 * 32 * zoom, tileW: SPRITE_TILE, tileH: 32, zoom, mode: 'oval', side: 'party', bmp: hSword, groundWidth: 22, hpFrac: 0.9 });
  drawTokenAt({ canvas, tileX: pad + 1 * SPRITE_TILE * zoom, tileY: curY + 2 * 32 * zoom, tileW: SPRITE_TILE, tileH: 32, zoom, mode: 'oval', side: 'party', bmp: hSword, groundWidth: 22, hpFrac: 0.85 });
  drawTokenAt({ canvas, tileX: pad + 2 * SPRITE_TILE * zoom, tileY: curY + 2 * 32 * zoom, tileW: SPRITE_TILE, tileH: 32, zoom, mode: 'oval', side: 'foe', bmp: drIdleL, groundWidth: 30, hpFrac: 0.7 });

  await mkdir(dirname(outPath), { recursive: true });
  await Bun.write(outPath, await encodePng(canvas.w, canvas.h, canvas.data));
}

/** Renders mix proof: 2 hairs x 2 weapons + unarmed/coat-only hole check + cast + palette/shadow swaps at 3x. */
async function renderMixPreview(
  outPath: string,
  parts: Readonly<Record<HunterPartKey, SpriteHunterPartDoc>>,
): Promise<void> {
  const scale = 3;
  const standW = SPRITE_WORLD_BOX.w * scale;
  const wideW = SPRITE_ONESHOT_BOX.w * scale;
  const cellH = SPRITE_WORLD_BOX.h * scale;
  const pad = 18;
  const gapX = 12;
  const gapY = 26;
  const labelW = 124;

  const mixes: readonly {
    readonly title: string;
    readonly docs: readonly SpriteBodyDoc[];
    readonly look: SpritePaletteLook;
    readonly tint: SpriteTintMode;
    readonly atkClip: SpriteClipName;
  }[] = [
    { title: 'SWEPT + SWORD', docs: [parts.body, parts.coat, parts.hairSwept, parts.sword], look: DEFAULT_SPRITE_LOOK, tint: 'none', atkClip: 'slash' },
    { title: 'PONYTAIL + SWORD', docs: [parts.body, parts.coat, parts.hairPonytail, parts.sword], look: { skin: 'fair', hair: 'auburn', accentHex: '#ffc94d' }, tint: 'none', atkClip: 'slash' },
    { title: 'SWEPT + BOW', docs: [parts.body, parts.coat, parts.hairSwept, parts.bow], look: { skin: 'deep', hair: 'silver', accentHex: '#59e6a8' }, tint: 'none', atkClip: 'shot' },
    { title: 'PONYTAIL + BOW', docs: [parts.body, parts.coat, parts.hairPonytail, parts.bow], look: { skin: 'tan', hair: 'gold', accentHex: '#ff4d5e' }, tint: 'none', atkClip: 'shot' },
    { title: 'NO WEAPON (CHECK)', docs: [parts.body, parts.coat, parts.hairPonytail], look: { skin: 'warm', hair: 'cobalt', accentHex: '#c79bff' }, tint: 'none', atkClip: 'slash' },
    { title: 'SHADOW SWAP', docs: [parts.body, parts.coat, parts.hairPonytail, parts.bow], look: DEFAULT_SPRITE_LOOK, tint: 'shadow', atkClip: 'shot' },
  ];

  const cols: readonly {
    readonly name: string;
    readonly boxW: 40 | 64;
    readonly pick: (m: (typeof mixes)[number]) => { clip: SpriteClipName; frame: number };
  }[] = [
    { name: 'IDLE F0', boxW: 40, pick: () => ({ clip: 'idle', frame: 0 }) },
    { name: 'MOVE F0', boxW: 40, pick: () => ({ clip: 'move', frame: 0 }) },
    { name: 'ATTACK IMPACT (64X48)', boxW: 64, pick: m => ({ clip: m.atkClip, frame: 2 }) },
    { name: 'CAST IMPACT (64X48)', boxW: 64, pick: () => ({ clip: 'cast', frame: 2 }) },
  ];

  const colXs: number[] = [];
  let curX = pad + labelW;
  for (const col of cols) {
    colXs.push(curX);
    curX += (col.boxW === 64 ? wideW : standW) + gapX;
  }
  const totalW = curX - gapX + pad;
  const totalH = pad * 2 + 34 + mixes.length * (cellH + gapY);
  const canvas = new Canvas(totalW, totalH, '#04070f');
  drawText(canvas, 'HUNTER MIX PROOF (3X) - 2 HAIRS X 2 WEAPONS + NO-WEAPON COAT CHECK + CAST + SHADOW SWAP', pad, pad, '#dff3ff', 1);

  for (let c = 0; c < cols.length; c += 1) {
    drawText(canvas, cols[c]!.name, colXs[c]! + 4, pad + 18, '#4dd8ff', 1);
  }

  for (let r = 0; r < mixes.length; r += 1) {
    const m = mixes[r]!;
    const ry = pad + 34 + r * (cellH + gapY);
    drawText(canvas, m.title, pad, ry + Math.round(cellH / 2) - 4, '#8ab8d6', 1);
    for (let c = 0; c < cols.length; c += 1) {
      const col = cols[c]!;
      const rx = colXs[c]!;
      const cw = col.boxW * scale;
      canvas.fillRect(rx, ry, cw, cellH, '#060d16', 1);
      if (col.boxW === 64) {
        canvas.fillRect(rx + SPRITE_ONESHOT_SIDE_REACH * scale, ry, 1, cellH, '#2c5a7a', 0.45);
        canvas.fillRect(rx + (SPRITE_ONESHOT_SIDE_REACH + SPRITE_WORLD_BOX.w) * scale, ry, 1, cellH, '#2c5a7a', 0.45);
      }
      canvas.fillRect(rx, ry + 8 * scale, cw, 1, '#3f7fb0', 0.25);
      canvas.fillRect(rx, ry + 20 * scale, cw, 1, '#4dd8ff', 0.35);
      canvas.fillRect(rx, ry + cellH - 1, cw, 1, '#59e6a8', 0.45);
      const sel = col.pick(m);
      const bmp = compositeWorldBitmap(m.docs, sel.clip, sel.frame, m.look, m.tint, false, col.boxW);
      blitPixelated(canvas, bmp, rx, ry, scale, col.boxW);
    }
  }

  await mkdir(dirname(outPath), { recursive: true });
  await Bun.write(outPath, await encodePng(canvas.w, canvas.h, canvas.data));
}

/** Renders all 16 cut 1 enemy sheets in a 2-column gallery at 2x (idle, move, attack impact 64x48, down). */
async function renderEnemyRosterPreview(outPath: string, enemies: readonly SpriteEnemyDoc[]): Promise<void> {
  const scale = 2;
  const standW = SPRITE_WORLD_BOX.w * scale;
  const wideW = SPRITE_ONESHOT_BOX.w * scale;
  const cellH = SPRITE_WORLD_BOX.h * scale;
  const pad = 18;
  const gapX = 8;
  const gapY = 20;
  const labelW = 104;
  const half = Math.ceil(enemies.length / 2);
  const colWidths = [standW, standW, wideW, standW] as const;
  const colOffs = [
    0,
    standW + gapX,
    standW * 2 + gapX * 2,
    standW * 2 + wideW + gapX * 3,
  ] as const;
  const blockW = labelW + standW * 3 + wideW + 3 * gapX;
  const colGap = 24;

  const totalW = pad * 2 + blockW * 2 + colGap;
  const totalH = pad * 2 + 34 + half * (cellH + gapY);
  const canvas = new Canvas(totalW, totalH, '#04070f');
  drawText(canvas, 'ALL 16 CUT 1 ENEMY TYPES (2X) - IDLE / MOVE / ATTACK IMPACT (64X48) / DOWN', pad, pad, '#dff3ff', 1);

  for (let b = 0; b < 2; b += 1) {
    const bx = pad + b * (blockW + colGap) + labelW;
    drawText(canvas, 'IDLE', bx + colOffs[0] + 4, pad + 18, '#4dd8ff', 1);
    drawText(canvas, 'MOVE', bx + colOffs[1] + 4, pad + 18, '#4dd8ff', 1);
    drawText(canvas, 'ATTACK (64X48)', bx + colOffs[2] + 4, pad + 18, '#ffc94d', 1);
    drawText(canvas, 'DOWN', bx + colOffs[3] + 4, pad + 18, '#ff4d5e', 1);
  }

  for (let i = 0; i < enemies.length; i += 1) {
    const doc = enemies[i]!;
    const spec = ENEMY_SPECS[i]!;
    const col = i < half ? 0 : 1;
    const row = i < half ? i : i - half;
    const bx = pad + col * (blockW + colGap);
    const ry = pad + 34 + row * (cellH + gapY);

    drawText(canvas, spec.type.toUpperCase(), bx, ry + 34, '#dff3ff', 1);
    drawText(canvas, `(${spec.icon})`, bx, ry + 46, '#7f9db5', 1);
    drawText(canvas, spec.attackClip.toUpperCase(), bx, ry + 58, '#ffc94d', 1);

    const poses: readonly { readonly clip: SpriteClipName; readonly f: number; readonly boxW: 40 | 64 }[] = [
      { clip: 'idle', f: 0, boxW: 40 },
      { clip: 'move', f: 0, boxW: 40 },
      { clip: spec.attackClip, f: 2, boxW: 64 },
      { clip: 'down', f: 1, boxW: 40 },
    ];
    for (let p = 0; p < poses.length; p += 1) {
      const rx = bx + labelW + colOffs[p]!;
      const cw = colWidths[p]!;
      canvas.fillRect(rx, ry, cw, cellH, '#060d16', 1);
      if (poses[p]!.boxW === 64) {
        canvas.fillRect(rx + SPRITE_ONESHOT_SIDE_REACH * scale, ry, 1, cellH, '#2c5a7a', 0.45);
        canvas.fillRect(rx + (SPRITE_ONESHOT_SIDE_REACH + SPRITE_WORLD_BOX.w) * scale, ry, 1, cellH, '#2c5a7a', 0.45);
      }
      canvas.fillRect(rx, ry + 8 * scale, cw, 1, '#3f7fb0', 0.25);
      canvas.fillRect(rx, ry + 20 * scale, cw, 1, '#4dd8ff', 0.35);
      canvas.fillRect(rx, ry + cellH - 1, cw, 1, '#59e6a8', 0.45);
      const pose = poses[p]!;
      const bmp = compositeWorldBitmap([doc], pose.clip, pose.f, DEFAULT_SPRITE_LOOK, 'none', false, pose.boxW);
      blitPixelated(canvas, bmp, rx, ry, scale, pose.boxW);
    }
  }

  await mkdir(dirname(outPath), { recursive: true });
  await Bun.write(outPath, await encodePng(canvas.w, canvas.h, canvas.data));
}

/** Renders full frame-by-frame clip strips for Hunter (Sword & Bow), Demon, and Dragon at 3x. */
async function renderClipStrips(
  outPath: string,
  parts: Readonly<Record<HunterPartKey, SpriteHunterPartDoc>>,
  demon: SpriteEnemyDoc,
  dragon: SpriteEnemyDoc,
): Promise<void> {
  const scale = 3;
  const cellH = SPRITE_WORLD_BOX.h * scale;
  const pad = 18;
  const gapX = 12;
  const gapY = 22;
  const labelW = 116;
  const maxFrames = 5;

  const swordHunter = [parts.body, parts.coat, parts.hairSwept, parts.sword];
  const bowHunter = [parts.body, parts.coat, parts.hairPonytail, parts.bow];

  const rows: readonly {
    readonly title: string;
    readonly docs: readonly SpriteBodyDoc[];
    readonly clip: SpriteClipName;
    readonly look: SpritePaletteLook;
    readonly boxW: 40 | 64;
  }[] = [
    { title: 'HUNTER IDLE', docs: swordHunter, clip: 'idle', look: DEFAULT_SPRITE_LOOK, boxW: 40 },
    { title: 'HUNTER MOVE', docs: swordHunter, clip: 'move', look: DEFAULT_SPRITE_LOOK, boxW: 40 },
    { title: 'HUNTER SLASH', docs: swordHunter, clip: 'slash', look: DEFAULT_SPRITE_LOOK, boxW: 64 },
    { title: 'HUNTER SHOT', docs: bowHunter, clip: 'shot', look: { skin: 'fair', hair: 'auburn', accentHex: '#59e6a8' }, boxW: 64 },
    { title: 'HUNTER CAST', docs: swordHunter, clip: 'cast', look: DEFAULT_SPRITE_LOOK, boxW: 64 },
    { title: 'HUNTER HURT', docs: swordHunter, clip: 'hurt', look: DEFAULT_SPRITE_LOOK, boxW: 40 },
    { title: 'HUNTER DOWN', docs: swordHunter, clip: 'down', look: DEFAULT_SPRITE_LOOK, boxW: 40 },
    { title: 'DEMON IDLE', docs: [demon], clip: 'idle', look: DEFAULT_SPRITE_LOOK, boxW: 40 },
    { title: 'DEMON MOVE', docs: [demon], clip: 'move', look: DEFAULT_SPRITE_LOOK, boxW: 40 },
    { title: 'DEMON CLEAVE', docs: [demon], clip: 'cleave', look: DEFAULT_SPRITE_LOOK, boxW: 64 },
    { title: 'DEMON HURT', docs: [demon], clip: 'hurt', look: DEFAULT_SPRITE_LOOK, boxW: 40 },
    { title: 'DEMON DOWN', docs: [demon], clip: 'down', look: DEFAULT_SPRITE_LOOK, boxW: 40 },
    { title: 'DRAGON IDLE', docs: [dragon], clip: 'idle', look: DEFAULT_SPRITE_LOOK, boxW: 40 },
    { title: 'DRAGON MOVE', docs: [dragon], clip: 'move', look: DEFAULT_SPRITE_LOOK, boxW: 40 },
    { title: 'DRAGON CAST', docs: [dragon], clip: 'cast', look: DEFAULT_SPRITE_LOOK, boxW: 64 },
    { title: 'DRAGON HURT', docs: [dragon], clip: 'hurt', look: DEFAULT_SPRITE_LOOK, boxW: 40 },
    { title: 'DRAGON DOWN', docs: [dragon], clip: 'down', look: DEFAULT_SPRITE_LOOK, boxW: 40 },
  ];

  const widestRowW = maxFrames * SPRITE_ONESHOT_BOX.w * scale + (maxFrames - 1) * gapX;
  const totalW = pad * 2 + labelW + widestRowW;
  const totalH = pad * 2 + 26 + rows.length * (cellH + gapY);
  const canvas = new Canvas(totalW, totalH, '#04070f');
  drawText(canvas, 'PROOF SET CLIP STRIPS AT 3X - STANDING 40X48 / ONE-SHOT 64X48 (1:1)', pad, pad, '#dff3ff', 1);

  for (let r = 0; r < rows.length; r += 1) {
    const row = rows[r]!;
    const ry = pad + 26 + r * (cellH + gapY);
    const cellW = row.boxW * scale;
    drawText(canvas, row.title, pad, ry + Math.round(cellH / 2) - 4, '#8ab8d6', 1);
    const clip = row.docs[0]?.clips[row.clip];
    if (!clip) continue;
    for (let f = 0; f < clip.frames.length; f += 1) {
      const rx = pad + labelW + f * (cellW + gapX);
      canvas.fillRect(rx, ry, cellW, cellH, '#060d16', 1);
      if (row.boxW === 64) {
        canvas.fillRect(rx + SPRITE_ONESHOT_SIDE_REACH * scale, ry, 1, cellH, '#2c5a7a', 0.45);
        canvas.fillRect(rx + (SPRITE_ONESHOT_SIDE_REACH + SPRITE_WORLD_BOX.w) * scale, ry, 1, cellH, '#2c5a7a', 0.45);
      }
      canvas.fillRect(rx, ry + 8 * scale, cellW, 1, '#3f7fb0', 0.25);
      canvas.fillRect(rx, ry + 20 * scale, cellW, 1, '#4dd8ff', 0.35);
      canvas.fillRect(rx, ry + cellH - 1, cellW, 1, '#59e6a8', 0.45);
      const bmp = compositeWorldBitmap(row.docs, row.clip, f, row.look, 'none', false, row.boxW);
      blitPixelated(canvas, bmp, rx, ry, scale, row.boxW);
      drawText(canvas, clip.contact === f ? `F${f} IMPACT` : `F${f}`, rx + 4, ry + cellH + 4, clip.contact === f ? '#ffc94d' : '#7f9db5', 1);
    }
  }

  await mkdir(dirname(outPath), { recursive: true });
  await Bun.write(outPath, await encodePng(canvas.w, canvas.h, canvas.data));
}

/** Renders the widest 64x48 one-shot frames (slash, shot, cleave, cast) with a neighbour token standing on each side. */
async function renderOneShotNeighboursPreview(
  outPath: string,
  parts: Readonly<Record<HunterPartKey, SpriteHunterPartDoc>>,
  demon: SpriteEnemyDoc,
  dragon: SpriteEnemyDoc,
): Promise<void> {
  const zoom = 2.0;
  const pad = 20;
  const headerH = 26;
  const rowLabelH = 16;
  const gapY = 20;
  const cols = 3;
  const mapW = Math.round(cols * SPRITE_TILE * zoom);
  const mapH = Math.round(2 * SPRITE_TILE * zoom);

  const swordHunter = [parts.body, parts.coat, parts.hairSwept, parts.sword];
  const bowHunter = [parts.body, parts.coat, parts.hairPonytail, parts.bow];
  const bowLook: SpritePaletteLook = { skin: 'fair', hair: 'auburn', accentHex: '#59e6a8' };

  const leftPartyIdle = compositeWorldBitmap(bowHunter, 'idle', 0, bowLook, 'none', false, 40);
  const rightPartyIdle = compositeWorldBitmap(swordHunter, 'idle', 0, DEFAULT_SPRITE_LOOK, 'none', true, 40);
  const leftDemonIdle = compositeWorldBitmap([demon], 'idle', 0, DEFAULT_SPRITE_LOOK, 'none', false, 40);
  const rightDemonIdle = compositeWorldBitmap([demon], 'idle', 0, DEFAULT_SPRITE_LOOK, 'none', true, 40);
  const rightDragonIdle = compositeWorldBitmap([dragon], 'idle', 0, DEFAULT_SPRITE_LOOK, 'none', true, 40);

  const cases: readonly {
    readonly label: string;
    readonly leftBmp: Uint8Array;
    readonly leftSide: 'party' | 'foe';
    readonly leftW: number;
    readonly midBmp: Uint8Array;
    readonly midSide: 'party' | 'foe';
    readonly midW: number;
    readonly rightBmp: Uint8Array;
    readonly rightSide: 'party' | 'foe';
    readonly rightW: number;
  }[] = [
    {
      label: '1. HUNTER SLASH F2 (64X48) WITH NEIGHBOURS EACH SIDE',
      leftBmp: leftPartyIdle, leftSide: 'party', leftW: 22,
      midBmp: compositeWorldBitmap(swordHunter, 'slash', 2, DEFAULT_SPRITE_LOOK, 'none', false, 64), midSide: 'party', midW: 22,
      rightBmp: rightDemonIdle, rightSide: 'foe', rightW: 28,
    },
    {
      label: '2. HUNTER SHOT F2 (64X48) WITH NEIGHBOURS EACH SIDE',
      leftBmp: leftPartyIdle, leftSide: 'party', leftW: 22,
      midBmp: compositeWorldBitmap(bowHunter, 'shot', 2, bowLook, 'none', false, 64), midSide: 'party', midW: 22,
      rightBmp: rightDragonIdle, rightSide: 'foe', rightW: 30,
    },
    {
      label: '3. HUNTER CAST F2 (64X48) WITH NEIGHBOURS EACH SIDE',
      leftBmp: leftPartyIdle, leftSide: 'party', leftW: 22,
      midBmp: compositeWorldBitmap(swordHunter, 'cast', 2, DEFAULT_SPRITE_LOOK, 'none', false, 64), midSide: 'party', midW: 22,
      rightBmp: rightDemonIdle, rightSide: 'foe', rightW: 28,
    },
    {
      label: '4. DEMON CLEAVE F2 (64X48) WITH NEIGHBOURS EACH SIDE',
      leftBmp: leftDemonIdle, leftSide: 'foe', leftW: 28,
      midBmp: compositeWorldBitmap([demon], 'cleave', 2, DEFAULT_SPRITE_LOOK, 'none', false, 64), midSide: 'foe', midW: 28,
      rightBmp: rightPartyIdle, rightSide: 'party', rightW: 22,
    },
    {
      label: '5. DRAGON CAST F2 (64X48) WITH NEIGHBOURS EACH SIDE',
      leftBmp: leftDemonIdle, leftSide: 'foe', leftW: 28,
      midBmp: compositeWorldBitmap([dragon], 'cast', 2, DEFAULT_SPRITE_LOOK, 'none', false, 64), midSide: 'foe', midW: 30,
      rightBmp: rightPartyIdle, rightSide: 'party', rightW: 22,
    },
    {
      label: '6. DEMON CLEAVE F0 BACKSWING (-8PX LEFT) WITH NEIGHBOURS',
      leftBmp: leftPartyIdle, leftSide: 'party', leftW: 22,
      midBmp: compositeWorldBitmap([demon], 'cleave', 0, DEFAULT_SPRITE_LOOK, 'none', false, 64), midSide: 'foe', midW: 28,
      rightBmp: rightPartyIdle, rightSide: 'party', rightW: 22,
    },
  ];

  const colGap = 24;
  const blockW = Math.max(mapW, 340);
  const totalW = pad * 2 + blockW * 2 + colGap;
  const rowsCount = Math.ceil(cases.length / 2);
  const totalH = pad + headerH + rowsCount * (rowLabelH + mapH + gapY);
  const canvas = new Canvas(totalW, totalH, '#04070f');
  drawText(canvas, 'ONE-SHOT 64X48 REACH WITH NEIGHBOUR TOKENS ON EACH SIDE (2X, #04070F)', pad, pad, '#dff3ff', 1);

  for (let i = 0; i < cases.length; i += 1) {
    const c = cases[i]!;
    const col = i % 2;
    const row = Math.floor(i / 2);
    const bx = pad + col * (blockW + colGap);
    const by = pad + headerH + row * (rowLabelH + mapH + gapY);
    drawText(canvas, c.label, bx, by, '#8ab8d6', 1);
    const fy = by + rowLabelH;
    drawMapFloor(canvas, bx, fy, cols, 2, SPRITE_TILE, SPRITE_TILE, zoom);
    // Draw left and right standing neighbours first; acting center token draws on top for the one-shot clip!
    drawTokenAt({ canvas, tileX: bx + 0 * SPRITE_TILE * zoom, tileY: fy + 1 * SPRITE_TILE * zoom, tileW: SPRITE_TILE, tileH: SPRITE_TILE, zoom, mode: 'oval', side: c.leftSide, bmp: c.leftBmp, bmpW: 40, groundWidth: c.leftW, hpFrac: 0.9 });
    drawTokenAt({ canvas, tileX: bx + 2 * SPRITE_TILE * zoom, tileY: fy + 1 * SPRITE_TILE * zoom, tileW: SPRITE_TILE, tileH: SPRITE_TILE, zoom, mode: 'oval', side: c.rightSide, bmp: c.rightBmp, bmpW: 40, groundWidth: c.rightW, hpFrac: 0.85 });
    drawTokenAt({ canvas, tileX: bx + 1 * SPRITE_TILE * zoom, tileY: fy + 1 * SPRITE_TILE * zoom, tileW: SPRITE_TILE, tileH: SPRITE_TILE, zoom, mode: 'oval', side: c.midSide, bmp: c.midBmp, bmpW: 64, groundWidth: c.midW, hpFrac: 0.8 });
  }

  await mkdir(dirname(outPath), { recursive: true });
  await Bun.write(outPath, await encodePng(canvas.w, canvas.h, canvas.data));
}

// ── 6. CLI Entrypoint (never runs on import; bare run writes nothing) ───────

function parseArgs(argv: readonly string[]): { readonly write: boolean; readonly previewDir: string | null; readonly prefix: string } {
  let write = false;
  let previewDir: string | null = null;
  let prefix = '';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--write') {
      write = true;
    } else if (arg === '--preview') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) throw new Error('--preview requires an explicit absolute output directory outside the repo');
      previewDir = next;
      i += 1;
    } else if (arg.startsWith('--preview=')) {
      const val = arg.slice('--preview='.length);
      if (!val) throw new Error('--preview= requires an explicit absolute output directory outside the repo');
      previewDir = val;
    } else if (arg === '--prefix') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--') || !/^[a-zA-Z0-9_-]+$/.test(next)) {
        throw new Error('--prefix requires a plain filename prefix (letters, digits, _ or -)');
      }
      prefix = next;
      i += 1;
    } else if (arg.startsWith('--prefix=')) {
      const val = arg.slice('--prefix='.length);
      if (!val || !/^[a-zA-Z0-9_-]+$/.test(val)) {
        throw new Error('--prefix= requires a plain filename prefix (letters, digits, _ or -)');
      }
      prefix = val;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { write, previewDir, prefix };
}

async function main(): Promise<void> {
  const { write, previewDir, prefix } = parseArgs(process.argv.slice(2));
  if (!write && !previewDir) {
    console.log('No action flags given; wrote nothing. Pass --write and/or --preview <abs-dir-outside-repo>.');
    return;
  }
  if (previewDir !== null && !isPreviewDirAllowed(previewDir, REPO_ROOT)) {
    throw new Error(`Refused preview directory inside or relative to repository: ${previewDir}`);
  }

  if (write) {
    const { enemies, skippedPaintedIds, cuts, outlineNotDrawn } = buildGeneratedEnemyDocs();
    if (cuts.length > 0) {
      console.warn(`Cap cuts detected (${cuts.length} events):`);
      for (const c of cuts) console.warn(`  - ${c.id}.${c.clip}[${c.frame}]: ${c.pixelsCut} px cut at ${c.cap}`);
    } else {
      console.log('Cap cuts: 0 (every generated frame fits cleanly inside caps and box)');
    }
    if (outlineNotDrawn.length > 0) {
      const totalPx = outlineNotDrawn.reduce((sum, o) => sum + o.pixelsNotDrawn, 0);
      console.log(`Outline not drawn (${outlineNotDrawn.length} events, ${totalPx} px):`);
      for (const o of outlineNotDrawn) {
        console.log(`  - ${o.id}.${o.clip}[${o.frame}]: ${o.pixelsNotDrawn} px outline not drawn at ${o.edge}`);
      }
    } else {
      console.log('Outline not drawn: 0');
    }

    await mkdir(SPRITES_DIR, { recursive: true });
    // Never rewrite painted documents (hunter.ts, enemy-demon.ts, enemy-dragon.ts).
    const hunterPainted = Object.values(HUNTER_PARTS).some(p => isPaintedDocId(p.id));
    const writtenFiles: string[] = [];
    if (!hunterPainted) {
      const { hunterParts } = buildAllSpriteDocs();
      await Bun.write(join(SPRITES_DIR, 'hunter.ts'), emitHunterModule(hunterParts));
      writtenFiles.push('hunter.ts');
    }
    const genById = new Map(enemies.map(e => [e.id, e]));
    for (const spec of ENEMY_SPECS) {
      const id = `enemy-${spec.type}`;
      if (isPaintedDocId(id)) continue;
      const doc = genById.get(id);
      if (doc) {
        await Bun.write(join(SPRITES_DIR, `${id}.ts`), emitEnemyModule(doc, spec.type));
        writtenFiles.push(`${id}.ts`);
      }
    }
    await Bun.write(join(SPRITES_DIR, 'enemies.ts'), emitEnemiesBarrel());
    await Bun.write(join(SPRITES_DIR, 'index.ts'), emitIndexModule());
    console.log(`Wrote ${writtenFiles.length} generated modules (skipped painted: hunter.ts, ${skippedPaintedIds.join(', ')})`);
  }

  if (previewDir) {
    // Render previews directly from the shipped registry documents (painted + generated).
    const byIcon = new Map<IconKey, SpriteEnemyDoc>(ENEMY_SPRITES.map(e => [e.icon, e]));
    const demon = byIcon.get('horns')!;
    const dragon = byIcon.get('dragon')!;
    const hunterSword = [HUNTER_PARTS.body, HUNTER_PARTS.coat, HUNTER_PARTS.hairSwept, HUNTER_PARTS.sword];
    const hunterBow = [HUNTER_PARTS.body, HUNTER_PARTS.coat, HUNTER_PARTS.hairPonytail, HUNTER_PARTS.bow];
    await renderMapPreview(join(previewDir, `${prefix}map-zoom-1.1.png`), 1.1, hunterSword, hunterBow, demon, dragon);
    await renderMapPreview(join(previewDir, `${prefix}map-zoom-1.8.png`), 1.8, hunterSword, hunterBow, demon, dragon);
    await renderMixPreview(join(previewDir, `${prefix}hunter-mix.png`), HUNTER_PARTS);
    await renderEnemyRosterPreview(join(previewDir, `${prefix}enemies-roster.png`), ENEMY_SPRITES);
    await renderClipStrips(join(previewDir, `${prefix}strips-fine.png`), HUNTER_PARTS, demon, dragon);
    await renderOneShotNeighboursPreview(join(previewDir, `${prefix}oneshot-neighbours.png`), HUNTER_PARTS, demon, dragon);
    console.log(`Wrote preview PNGs under ${previewDir}`);
  }
}

if (import.meta.main) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
