// sprite-raster.ts: volumetric 3D pixel-art rasterizer, independent part splitter,
// cap-cut reporter, frame trimmer, and frame deduplicator for scripts/sprite-gen.ts.
import {
  SPRITE_WORLD_BOX,
  type SpriteFrame,
  type SpriteShade,
} from '../src/core/registry/sprites/types.ts';

export type Vec3 = readonly [number, number, number];
export type MaterialRamp = readonly [string, string, string, string];

/** Light from above and slightly on the camera side: consistent under horizontal mirroring. */
export const LIGHT_DIR: Vec3 = (() => {
  const x = 0.08;
  const y = -0.82;
  const z = 0.57;
  const len = Math.hypot(x, y, z);
  return [x / len, y / len, z / len] as const;
})();

export const vSub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const vDot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const vNorm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** One 3D volumetric primitive used to sculpt upright pixel-art figures at 40x48. */
export type Prim =
  | {
      readonly kind: 'ellipsoid';
      readonly ramp: MaterialRamp;
      readonly c: Vec3;
      readonly r: Vec3;
      readonly emissive?: boolean;
      readonly bias?: number;
      readonly outline?: boolean;
    }
  | {
      readonly kind: 'capsule';
      readonly ramp: MaterialRamp;
      readonly a: Vec3;
      readonly b: Vec3;
      readonly ra: number;
      readonly rb: number;
      readonly emissive?: boolean;
      readonly bias?: number;
      readonly outline?: boolean;
    }
  | {
      readonly kind: 'blade';
      readonly ramp: MaterialRamp;
      readonly edgeRamp?: MaterialRamp;
      readonly a: Vec3;
      readonly b: Vec3;
      readonly w0: number;
      readonly w1: number;
      readonly outline?: boolean;
    }
  | {
      readonly kind: 'coat';
      readonly ramp: MaterialRamp;
      readonly trimRamp?: MaterialRamp;
      readonly top: Vec3;
      readonly bot: Vec3;
      readonly wTop: number;
      readonly wBot: number;
      readonly depth: number;
      readonly split?: boolean;
      readonly trimBottom?: boolean;
      readonly trimCenter?: boolean;
      readonly outline?: boolean;
    }
  | {
      readonly kind: 'arc';
      readonly ramp: MaterialRamp;
      readonly cx: number;
      readonly cy: number;
      readonly cz: number;
      readonly rOuter: number;
      readonly rInner: number;
      readonly a0: number;
      readonly a1: number;
    }
  | {
      readonly kind: 'wing';
      readonly ramp: MaterialRamp;
      readonly root: Vec3;
      readonly tip: Vec3;
      readonly bot: Vec3;
      readonly depth?: number;
      readonly outline?: boolean;
    }
  | {
      readonly kind: 'ring';
      readonly ramp: MaterialRamp;
      readonly c: Vec3;
      readonly rx: number;
      readonly ry: number;
      readonly tube: number;
      readonly emissive?: boolean;
      readonly outline?: boolean;
    }
  | {
      readonly kind: 'dot';
      readonly key: string;
      readonly p: Vec3;
      readonly r: number;
    };

type SampleHit = {
  readonly z: number;
  readonly key: string;
  readonly outline: boolean;
};

/** One limit edge where body pixels or outline pixels can fall outside the allowed box. */
export type CapEdge = 'standing-12px' | 'oneshot-20px' | 'box-side' | 'below-feet';

/** One body-cut event recorded when a sculpted primitive's filled pixel crosses a limit. */
export type CutEvent = {
  readonly id: string;
  readonly clip: string;
  readonly frame: number;
  readonly cap: CapEdge;
  readonly pixelsCut: number;
};

/** One outline-omission event recorded when an outline pixel is not drawn because its cell lies outside a limit. */
export type OutlineNotDrawnEvent = {
  readonly id: string;
  readonly clip: string;
  readonly frame: number;
  readonly edge: CapEdge;
  readonly pixelsNotDrawn: number;
};

type RasterShade = 0 | 1 | 2 | 3;

function shadeIndex(normal: Vec3, bias = 0): RasterShade {
  const ndl = vDot(normal, LIGHT_DIR) + bias;
  if (ndl > 0.56) return 3;
  if (ndl > 0.14) return 2;
  if (ndl > -0.26) return 1;
  return 0;
}

function evalPrim(p: Prim, wx: number, wy: number): SampleHit | null {
  const minR = 0.65;
  if (p.kind === 'ellipsoid') {
    const rx = Math.max(p.r[0], minR);
    const ry = Math.max(p.r[1], minR);
    const rz = Math.max(p.r[2], minR);
    const dx = (wx - p.c[0]) / rx;
    const dy = (wy - p.c[1]) / ry;
    const d2 = dx * dx + dy * dy;
    if (d2 > 1) return null;
    const dz = Math.sqrt(1 - d2);
    const z = p.c[2] + dz * rz;
    const n = vNorm([dx / rx, dy / ry, dz / rz]);
    const sh = p.emissive ? (dz > 0.65 ? 3 : 2) : shadeIndex(n, p.bias ?? 0);
    return { z, key: p.ramp[sh], outline: p.outline ?? true };
  }
  if (p.kind === 'capsule') {
    const abx = p.b[0] - p.a[0];
    const aby = p.b[1] - p.a[1];
    const len2 = abx * abx + aby * aby;
    const t = len2 > 1e-6 ? Math.max(0, Math.min(1, ((wx - p.a[0]) * abx + (wy - p.a[1]) * aby) / len2)) : 0;
    const cx = p.a[0] + abx * t;
    const cy = p.a[1] + aby * t;
    const cz = p.a[2] + (p.b[2] - p.a[2]) * t;
    const rad = Math.max(p.ra + (p.rb - p.ra) * t, minR);
    const dx = wx - cx;
    const dy = wy - cy;
    const d2 = (dx * dx + dy * dy) / (rad * rad);
    if (d2 > 1) return null;
    const dz = Math.sqrt(1 - d2);
    const z = cz + dz * rad;
    const n = vNorm([dx / rad, dy / rad, dz]);
    const sh = p.emissive ? (dz > 0.55 ? 3 : 2) : shadeIndex(n, p.bias ?? 0);
    return { z, key: p.ramp[sh], outline: p.outline ?? true };
  }
  if (p.kind === 'blade') {
    const abx = p.b[0] - p.a[0];
    const aby = p.b[1] - p.a[1];
    const len = Math.hypot(abx, aby) || 1;
    const ux = abx / len;
    const uy = aby / len;
    const px = -uy;
    const py = ux;
    const relx = wx - p.a[0];
    const rely = wy - p.a[1];
    const along = relx * ux + rely * uy;
    if (along < -minR * 0.4 || along > len + minR * 0.4) return null;
    const t = Math.max(0, Math.min(1, along / len));
    const halfW = Math.max(p.w0 + (p.w1 - p.w0) * t, minR * 0.9);
    const across = relx * px + rely * py;
    if (Math.abs(across) > halfW) return null;
    const z = p.a[2] + (p.b[2] - p.a[2]) * t + (1 - Math.abs(across) / halfW) * 1.2;
    const useEdge = p.edgeRamp && across > 0.05 && t > 0.12 && t < 0.94;
    const ramp = useEdge && p.edgeRamp ? p.edgeRamp : p.ramp;
    const sh: RasterShade = across > halfW * 0.25 ? 3 : across > -halfW * 0.2 ? 2 : 1;
    return { z, key: ramp[sh], outline: p.outline ?? true };
  }
  if (p.kind === 'coat') {
    const abx = p.bot[0] - p.top[0];
    const aby = p.bot[1] - p.top[1];
    const len2 = abx * abx + aby * aby;
    if (len2 < 1e-4) return null;
    const t = ((wx - p.top[0]) * abx + (wy - p.top[1]) * aby) / len2;
    if (t < 0 || t > 1) return null;
    const cx = p.top[0] + abx * t;
    const cz = p.top[2] + (p.bot[2] - p.top[2]) * t;
    const halfW = Math.max(p.wTop + (p.wBot - p.wTop) * t, minR);
    const dx = wx - cx;
    if (Math.abs(dx) > halfW) return null;
    if (p.split && t > 0.62 && dx > -0.8 && dx < 1.8) return null;
    const nx = dx / halfW;
    const nz = Math.sqrt(Math.max(0.05, 1 - nx * nx * 0.72));
    const z = cz + nz * p.depth;
    const isBottomTrim = p.trimBottom && p.trimRamp && t > 0.87;
    const isCenterTrim = p.trimCenter && p.trimRamp && Math.abs(dx - 0.8) < 0.85 && t < 0.88;
    const n = vNorm([nx * 0.75, -0.25 + t * 0.35, nz]);
    const sh = shadeIndex(n, 0.05);
    const key = (isBottomTrim || isCenterTrim) && p.trimRamp ? p.trimRamp[Math.min(3, sh + 1) as RasterShade] : p.ramp[sh];
    return { z, key, outline: p.outline ?? true };
  }
  if (p.kind === 'arc') {
    const dx = wx - p.cx;
    const dy = wy - p.cy;
    const dist = Math.hypot(dx, dy);
    const rIn = Math.min(p.rInner, p.rOuter - minR * 1.15);
    if (dist < rIn || dist > p.rOuter) return null;
    const ang = Math.atan2(dy, dx);
    const span = p.a1 - p.a0;
    let rel = ang - p.a0;
    while (rel < -Math.PI) rel += Math.PI * 2;
    while (rel > Math.PI) rel -= Math.PI * 2;
    if (span >= 0 ? rel < 0 || rel > span : rel > 0 || rel < span) return null;
    const radial = (dist - rIn) / Math.max(0.5, p.rOuter - rIn);
    const prog = Math.abs(rel / (span || 1));
    const thickness = Math.sin(prog * Math.PI * 0.88 + 0.2);
    if (radial < 1 - thickness) return null;
    const sh: RasterShade = radial > 0.74 ? 3 : radial > 0.42 ? 2 : 1;
    return { z: p.cz + radial * 2, key: p.ramp[sh], outline: false };
  }
  if (p.kind === 'wing') {
    // 2D triangle membrane (root, tip, bot) with curved depth shading
    const [ax, ay, az] = p.root;
    const [bx, by, bz] = p.tip;
    const [cx, cy, cz] = p.bot;
    const v0x = cx - ax;
    const v0y = cy - ay;
    const v1x = bx - ax;
    const v1y = by - ay;
    const v2x = wx - ax;
    const v2y = wy - ay;
    const d00 = v0x * v0x + v0y * v0y;
    const d01 = v0x * v1x + v0y * v1y;
    const d11 = v1x * v1x + v1y * v1y;
    const d20 = v2x * v0x + v2y * v0y;
    const d21 = v2x * v1x + v2y * v1y;
    const denom = d00 * d11 - d01 * d01;
    if (Math.abs(denom) < 1e-5) return null;
    const u = (d11 * d20 - d01 * d21) / denom;
    const v = (d00 * d21 - d01 * d20) / denom;
    if (u < 0 || v < 0 || u + v > 1) return null;
    const w0 = 1 - u - v;
    const z = w0 * az + v * bz + u * cz + (p.depth ?? 0.6) * Math.sin(v * Math.PI);
    const sh: RasterShade = v > 0.65 ? 3 : u < 0.32 ? 2 : u < 0.65 ? 1 : 0;
    return { z, key: p.ramp[sh], outline: p.outline ?? true };
  }
  if (p.kind === 'ring') {
    const dx = (wx - p.c[0]) / Math.max(p.rx, 1);
    const dy = (wy - p.c[1]) / Math.max(p.ry, 1);
    const d = Math.hypot(dx, dy);
    const band = Math.abs(d - 1) * Math.min(p.rx, p.ry);
    if (band > p.tube) return null;
    const t = 1 - band / p.tube;
    const z = p.c[2] + (dy > 0 ? 1.5 : -1.5) + t * 1.2;
    const sh: RasterShade = p.emissive ? (t > 0.5 ? 3 : 2) : dy < -0.2 ? 3 : dy < 0.35 ? 2 : 1;
    return { z, key: p.ramp[sh], outline: p.outline ?? true };
  }
  if (p.kind === 'dot') {
    const rad = Math.max(p.r, minR * 0.9);
    const dx = wx - p.p[0];
    const dy = wy - p.p[1];
    if (dx * dx + dy * dy > rad * rad) return null;
    return { z: p.p[2], key: p.key, outline: false };
  }
  return null;
}

function bestHit(prims: readonly Prim[], wx: number, wy: number): SampleHit | null {
  let best: SampleHit | null = null;
  for (const p of prims) {
    const hit = evalPrim(p, wx, wy);
    if (hit && (!best || hit.z > best.z)) best = hit;
  }
  return best;
}

/**
 * Rasterizes one standalone document (an enemy or the hunter base body) at 40x48
 * and records any pixels cut by the standing cap, one-shot cap, box sides, or feet line.
 */
export function rasterizeSingle(opts: {
  readonly id: string;
  readonly clip: string;
  readonly frame: number;
  readonly prims: readonly Prim[];
  readonly outlineKey: string;
  readonly standing: boolean;
  readonly cuts: CutEvent[];
  readonly outlineNotDrawn: OutlineNotDrawnEvent[];
}): string[][] {
  const { id, clip, frame, prims, outlineKey, standing, cuts, outlineNotDrawn } = opts;
  const w = SPRITE_WORLD_BOX.w;
  const h = SPRITE_WORLD_BOX.h;
  const minY = standing ? 8 : 0;

  const grid = Array.from({ length: h }, () => Array.from({ length: w }, () => '.'));
  const mask = Array.from({ length: h }, () => Array.from({ length: w }, () => false));

  let cutTop = 0;
  let cutSide = 0;
  let cutFeet = 0;

  // Scan slightly outside the 40x48 box to detect and report any geometry that gets cut at caps
  for (let py = -8; py < h + 6; py += 1) {
    const wy = py + 0.5;
    for (let px = -6; px < w + 6; px += 1) {
      const wx = px + 0.5;
      const hit = bestHit(prims, wx, wy);
      if (!hit) continue;
      if (py < minY) {
        cutTop += 1;
        continue;
      }
      if (py >= h) {
        cutFeet += 1;
        continue;
      }
      if (px < 0 || px >= w) {
        cutSide += 1;
        continue;
      }
      grid[py]![px] = hit.key;
      mask[py]![px] = hit.outline;
    }
  }

  // 1px dark structural outline staying inside [0..w-1] and [minY..h-1]
  const out = grid.map(r => [...r]);
  const dirs = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ] as const;

  for (let py = minY; py < h; py += 1) {
    for (let px = 0; px < w; px += 1) {
      if (grid[py]![px] !== '.') continue;
      for (const [dx, dy] of dirs) {
        const nx = px + dx;
        const ny = py + dy;
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        if (grid[ny]![nx] !== '.' && mask[ny]![nx]) {
          out[py]![px] = outlineKey;
          break;
        }
      }
    }
  }

  // Count outline pixels not drawn because their neighbor cell lies outside a boundary
  let outlineTop = 0;
  let outlineSide = 0;
  let outlineFeet = 0;
  for (let px = 0; px < w; px += 1) {
    if (grid[minY]?.[px] !== '.' && mask[minY]?.[px]) outlineTop += 1;
    if (grid[h - 1]?.[px] !== '.' && mask[h - 1]?.[px]) outlineFeet += 1;
  }
  for (let py = minY; py < h; py += 1) {
    if (grid[py]?.[0] !== '.' && mask[py]?.[0]) outlineSide += 1;
    if (grid[py]?.[w - 1] !== '.' && mask[py]?.[w - 1]) outlineSide += 1;
  }

  const topEdge: CapEdge = standing ? 'standing-12px' : 'oneshot-20px';
  if (cutTop > 0) cuts.push({ id, clip, frame, cap: topEdge, pixelsCut: cutTop });
  if (cutSide > 0) cuts.push({ id, clip, frame, cap: 'box-side', pixelsCut: cutSide });
  if (cutFeet > 0) cuts.push({ id, clip, frame, cap: 'below-feet', pixelsCut: cutFeet });

  if (outlineTop > 0) outlineNotDrawn.push({ id, clip, frame, edge: topEdge, pixelsNotDrawn: outlineTop });
  if (outlineSide > 0) outlineNotDrawn.push({ id, clip, frame, edge: 'box-side', pixelsNotDrawn: outlineSide });
  if (outlineFeet > 0) outlineNotDrawn.push({ id, clip, frame, edge: 'below-feet', pixelsNotDrawn: outlineFeet });

  return out;
}

/**
 * Rasterizes one customizable hunter slot (outfit, hair, or weapon) using ONLY bodyPrims + that slot's own prims.
 * Never reads any other slot, so swapping hair or weapon can never cut holes in outfit or hair.
 */
export function rasterizeHunterSlot(opts: {
  readonly id: string;
  readonly clip: string;
  readonly frame: number;
  readonly bodyPrims: readonly Prim[];
  readonly partPrims: readonly Prim[];
  readonly outlineKey: string;
  readonly standing: boolean;
  readonly outerOutlineOnly: boolean;
  readonly cuts: CutEvent[];
  readonly outlineNotDrawn: OutlineNotDrawnEvent[];
}): string[][] {
  const { id, clip, frame, bodyPrims, partPrims, outlineKey, standing, outerOutlineOnly, cuts, outlineNotDrawn } = opts;
  const w = SPRITE_WORLD_BOX.w;
  const h = SPRITE_WORLD_BOX.h;
  const minY = standing ? 8 : 0;

  const grid = Array.from({ length: h }, () => Array.from({ length: w }, () => '.'));
  const mask = Array.from({ length: h }, () => Array.from({ length: w }, () => false));
  const bodyOcc = Array.from({ length: h }, () => Array.from({ length: w }, () => false));

  let cutTop = 0;
  let cutSide = 0;
  let cutFeet = 0;

  for (let py = -8; py < h + 6; py += 1) {
    const wy = py + 0.5;
    for (let px = -6; px < w + 6; px += 1) {
      const wx = px + 0.5;
      const pHit = bestHit(partPrims, wx, wy);
      const bHit = bestHit(bodyPrims, wx, wy);
      const inBox = py >= minY && py < h && px >= 0 && px < w;
      if (inBox && bHit) bodyOcc[py]![px] = true;
      if (!pHit) continue;
      // Keep this slot's pixel only when it is in front of (or equal to) the base body
      if (bHit && bHit.z > pHit.z) continue;
      if (py < minY) {
        cutTop += 1;
        continue;
      }
      if (py >= h) {
        cutFeet += 1;
        continue;
      }
      if (px < 0 || px >= w) {
        cutSide += 1;
        continue;
      }
      grid[py]![px] = pHit.key;
      mask[py]![px] = pHit.outline;
    }
  }

  const out = grid.map(r => [...r]);
  const dirs = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ] as const;

  for (let py = minY; py < h; py += 1) {
    for (let px = 0; px < w; px += 1) {
      if (grid[py]![px] !== '.') continue;
      // For hair and outfit, do not stamp a dark border on top of base body pixels (face/neck/hands)
      if (outerOutlineOnly && bodyOcc[py]![px]) continue;
      for (const [dx, dy] of dirs) {
        const nx = px + dx;
        const ny = py + dy;
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        if (grid[ny]![nx] !== '.' && mask[ny]![nx]) {
          out[py]![px] = outlineKey;
          break;
        }
      }
    }
  }

  // Count outline pixels not drawn because their neighbor cell lies outside a boundary
  let outlineTop = 0;
  let outlineSide = 0;
  let outlineFeet = 0;
  for (let px = 0; px < w; px += 1) {
    if (grid[minY]?.[px] !== '.' && mask[minY]?.[px]) outlineTop += 1;
    if (grid[h - 1]?.[px] !== '.' && mask[h - 1]?.[px]) outlineFeet += 1;
  }
  for (let py = minY; py < h; py += 1) {
    if (grid[py]?.[0] !== '.' && mask[py]?.[0]) outlineSide += 1;
    if (grid[py]?.[w - 1] !== '.' && mask[py]?.[w - 1]) outlineSide += 1;
  }

  const topEdge: CapEdge = standing ? 'standing-12px' : 'oneshot-20px';
  if (cutTop > 0) cuts.push({ id, clip, frame, cap: topEdge, pixelsCut: cutTop });
  if (cutSide > 0) cuts.push({ id, clip, frame, cap: 'box-side', pixelsCut: cutSide });
  if (cutFeet > 0) cuts.push({ id, clip, frame, cap: 'below-feet', pixelsCut: cutFeet });

  if (outlineTop > 0) outlineNotDrawn.push({ id, clip, frame, edge: topEdge, pixelsNotDrawn: outlineTop });
  if (outlineSide > 0) outlineNotDrawn.push({ id, clip, frame, edge: 'box-side', pixelsNotDrawn: outlineSide });
  if (outlineFeet > 0) outlineNotDrawn.push({ id, clip, frame, edge: 'below-feet', pixelsNotDrawn: outlineFeet });

  return out;
}

/** Trims empty margins from a 2D character grid into a compact SpriteFrame. */
export function trimGrid(rows2d: readonly (readonly string[])[]): SpriteFrame {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = -1;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = -1;
  for (let y = 0; y < rows2d.length; y += 1) {
    const row = rows2d[y];
    if (!row) continue;
    for (let x = 0; x < row.length; x += 1) {
      if (row[x] !== '.') {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0 || maxY < 0) return { x: 0, y: 0, rows: [] };
  const rows: string[] = [];
  for (let y = minY; y <= maxY; y += 1) {
    const row = rows2d[y];
    if (!row) continue;
    rows.push(row.slice(minX, maxX + 1).join(''));
  }
  return { x: minX, y: minY, rows };
}

/** Deduplicates identical trimmed frames into a frame pool and returns frame index. */
export function internFrame(pool: SpriteFrame[], frame: SpriteFrame): number {
  const sig = `${frame.x},${frame.y}|${frame.rows.join('/')}`;
  for (let i = 0; i < pool.length; i += 1) {
    const f = pool[i];
    if (f && `${f.x},${f.y}|${f.rows.join('/')}` === sig) return i;
  }
  pool.push(frame);
  return pool.length - 1;
}
