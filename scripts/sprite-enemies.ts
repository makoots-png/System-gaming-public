// sprite-enemies.ts: sculpted 3D volumetric definitions for all 16 cut 1 enemy types
// mapped 1-to-1 to TYPE_ICON in src/core/registry/icon-defaults.ts.
import type { IconKey } from '../src/core/registry/icons.ts';
import type { MonsterType } from '../src/core/registry/monster-types.ts';
import type {
  SpriteClip,
  SpriteClipName,
  SpriteEnemyDoc,
  SpriteFrame,
  SpritePalette,
} from '../src/core/registry/sprites/types.ts';
import {
  internFrame,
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

type EnemyClipKey = 'idle' | 'move' | 'hurt' | 'down' | 'slash' | 'thrust' | 'cleave' | 'cast';

type EnemySpec = {
  readonly type: MonsterType;
  readonly icon: IconKey;
  readonly attackClip: 'slash' | 'thrust' | 'cleave' | 'cast';
  readonly groundWidth: number;
  readonly palette: SpritePalette;
  readonly buildClip: (clip: EnemyClipKey) => readonly (readonly Prim[])[];
};

/** Helper: converts 4 hex stops into fixed palette entries keyed by the 4 characters of `keys`. */
function rampPal(keys: string, hexes: readonly [string, string, string, string]): Record<string, { readonly kind: 'fixed'; readonly hex: string }> {
  return {
    [keys[0]!]: { kind: 'fixed', hex: hexes[0] },
    [keys[1]!]: { kind: 'fixed', hex: hexes[1] },
    [keys[2]!]: { kind: 'fixed', hex: hexes[2] },
    [keys[3]!]: { kind: 'fixed', hex: hexes[3] },
  };
}

const R = (s: string): MaterialRamp => [s[0]!, s[1]!, s[2]!, s[3]!];
const INK = { k: { kind: 'fixed' as const, hex: '#0d1424' } };

/** Builds a clean 4-frame breathing offset sequence [0, -0.5, -0.8, -0.3]. */
const IDLE_BOB = [0, -0.5, -0.8, -0.3] as const;

// ── 1. BEAST ('wolf'): armored shadow dire-wolf ─────────────────────────────
const BEAST_SPEC: EnemySpec = {
  type: 'beast',
  icon: 'wolf',
  attackClip: 'slash',
  groundWidth: 28,
  palette: {
    ...INK,
    ...rampPal('abcd', ['#1e2536', '#394661', '#5c6f91', '#95acd1']), // slate-blue wolf fur
    ...rampPal('efgh', ['#362d2c', '#63534d', '#99847a', '#d4c3b8']), // mane / belly light fur
    ...rampPal('mnop', ['#8f3812', '#d9691e', '#ffb838', '#fff4b8']), // amber eyes & bite flash
  },
  buildClip(clip) {
    const FUR = R('abcd');
    const MANE = R('efgh');
    const GLOW = R('mnop');
    const pose = (o: {
      bx: number; by: number; headX: number; headY: number; jaw: number;
      lf1: number; lf2: number; rb1: number; rb2: number; tailY: number;
      arc?: boolean; trail?: boolean; collapse?: number; prone?: boolean;
    }): Prim[] => {
      if (o.prone) {
        return [
          { kind: 'ellipsoid', ramp: FUR, c: [17, 43.2, 1], r: [8.8, 3.2, 3.5] },
          { kind: 'ellipsoid', ramp: MANE, c: [23, 42.6, 1.5], r: [4.2, 2.8, 3.2] },
          { kind: 'ellipsoid', ramp: FUR, c: [28.5, 43.5, 2], r: [3.6, 2.4, 2.6] },
          { kind: 'capsule', ramp: FUR, a: [8.5, 43.5, 0], b: [3.5, 44.8, 0], ra: 1.5, rb: 0.9 },
          { kind: 'capsule', ramp: FUR, a: [24, 45.2, 2.5], b: [32.5, 45.6, 2.5], ra: 1.4, rb: 1.1 },
          { kind: 'capsule', ramp: FUR, a: [11, 45.2, 2], b: [18, 45.8, 2], ra: 1.4, rb: 1.1 },
        ];
      }
      const d = (o.collapse ?? 0) - 1.0;
      const by = o.by + d;
      const hx = o.headX;
      const hy = o.headY + d;
      const prims: Prim[] = [
        // Bushy tail
        { kind: 'capsule', ramp: FUR, a: [o.bx - 7.0, by - 0.8, -0.5], b: [o.bx - 12.2, o.tailY + d, -0.8], ra: 2.0, rb: 1.1 },
        // Back hind & front legs (lifted 1.0px so sole outline fits on row 47)
        { kind: 'capsule', ramp: FUR, a: [o.bx - 5.2, by + 1.2, -1.8], b: [o.rb1, 44.8, -1.8], ra: 2.2, rb: 1.4 },
        { kind: 'capsule', ramp: FUR, a: [o.bx + 4.0, by + 1.0, -1.8], b: [o.lf1, 44.8, -1.8], ra: 2.0, rb: 1.4 },
        // Torso & thick ruff/mane
        { kind: 'ellipsoid', ramp: FUR, c: [o.bx, by, 0.2], r: [7.8, 4.4, 4.2] },
        { kind: 'ellipsoid', ramp: MANE, c: [o.bx + 4.4, by - 1.2, 1.0], r: [4.8, 4.6, 4.4] },
        // Front hind & fore legs
        { kind: 'capsule', ramp: FUR, a: [o.bx - 4.5, by + 1.5, 2.0], b: [o.rb2, 45.0, 2.0], ra: 2.3, rb: 1.5 },
        { kind: 'capsule', ramp: FUR, a: [o.bx + 4.6, by + 1.2, 2.2], b: [o.lf2, 45.0, 2.2], ra: 2.1, rb: 1.5 },
        // Head, ears, snout & fangs
        { kind: 'ellipsoid', ramp: FUR, c: [hx, hy, 2.2], r: [3.9, 3.3, 3.5] },
        { kind: 'capsule', ramp: FUR, a: [hx - 1.5, hy - 2.4, 1.4], b: [hx - 3.0, hy - 6.0, 1.2], ra: 1.3, rb: 0.6 },
        { kind: 'capsule', ramp: FUR, a: [hx + 0.6, hy - 2.4, 2.8], b: [hx - 0.6, hy - 5.8, 2.8], ra: 1.2, rb: 0.6 },
        { kind: 'ellipsoid', ramp: FUR, c: [hx + 3.4, hy + 0.3, 2.6], r: [2.8, 1.7, 2.0] },
        { kind: 'ellipsoid', ramp: MANE, c: [hx + 3.0, hy + 1.8 + o.jaw, 2.5], r: [2.3, 1.1, 1.6] },
        { kind: 'dot', key: 'k', p: [hx + 1.4, hy - 0.8, 5.2], r: 1.05 },
        { kind: 'dot', key: 'o', p: [hx + 1.8, hy - 0.8, 5.6], r: 0.78 },
      ];
      if (o.arc) {
        prims.push({ kind: 'arc', ramp: GLOW, cx: hx + 1.0, cy: hy + 1.5, cz: 7, rOuter: 9.2, rInner: 4.8, a0: -1.1, a1: 0.95 });
      } else if (o.trail) {
        prims.push({ kind: 'arc', ramp: GLOW, cx: hx + 1.0, cy: hy + 1.5, cz: 7, rOuter: 8.8, rInner: 6.8, a0: -0.2, a1: 0.95 });
      }
      return prims;
    };
    if (clip === 'idle') return IDLE_BOB.map(b => pose({ bx: 17.5, by: 34.5 + b, headX: 25.5, headY: 29.0 + b, jaw: 0.2, lf1: 23.0, lf2: 26.0, rb1: 11.5, rb2: 14.5, tailY: 30.5 + b * 1.4 }));
    if (clip === 'move') return [
      pose({ bx: 18.0, by: 34.8, headX: 26.5, headY: 29.5, jaw: 0.4, lf1: 29.5, lf2: 20.5, rb1: 8.5, rb2: 16.5, tailY: 32.0 }),
      pose({ bx: 18.0, by: 33.4, headX: 26.2, headY: 28.4, jaw: 0.3, lf1: 24.5, lf2: 25.5, rb1: 12.5, rb2: 13.5, tailY: 30.0 }),
      pose({ bx: 18.0, by: 34.8, headX: 26.5, headY: 29.5, jaw: 0.4, lf1: 20.0, lf2: 29.5, rb1: 16.5, rb2: 8.5, tailY: 32.0 }),
      pose({ bx: 18.0, by: 33.4, headX: 26.2, headY: 28.4, jaw: 0.3, lf1: 25.5, lf2: 24.5, rb1: 13.5, rb2: 12.5, tailY: 30.0 }),
    ];
    if (clip === 'slash') return [
      pose({ bx: 14.5, by: 36.5, headX: 22.0, headY: 31.8, jaw: 0.8, lf1: 20.5, lf2: 23.0, rb1: 8.5, rb2: 11.5, tailY: 31.5 }),
      pose({ bx: 17.5, by: 31.0, headX: 25.5, headY: 25.5, jaw: 1.5, lf1: 27.5, lf2: 29.5, rb1: 9.5, rb2: 12.5, tailY: 33.0 }),
      pose({ bx: 18.8, by: 32.2, headX: 26.8, headY: 28.2, jaw: 1.8, lf1: 29.5, lf2: 31.5, rb1: 11.0, rb2: 14.5, tailY: 31.0, arc: true }),
      pose({ bx: 18.5, by: 34.0, headX: 26.5, headY: 29.2, jaw: 0.7, lf1: 26.5, lf2: 28.8, rb1: 11.5, rb2: 14.5, tailY: 30.5, trail: true }),
      pose({ bx: 17.8, by: 34.5, headX: 25.5, headY: 29.0, jaw: 0.3, lf1: 23.5, lf2: 26.2, rb1: 11.5, rb2: 14.5, tailY: 30.5 }),
    ];
    if (clip === 'hurt') return [
      pose({ bx: 14.5, by: 34.2, headX: 21.5, headY: 27.5, jaw: 1.2, lf1: 20.0, lf2: 23.5, rb1: 9.0, rb2: 12.5, tailY: 35.0 }),
      pose({ bx: 16.2, by: 34.5, headX: 23.8, headY: 28.5, jaw: 0.6, lf1: 21.8, lf2: 24.8, rb1: 10.5, rb2: 13.5, tailY: 32.5 }),
    ];
    return [
      pose({ bx: 17.0, by: 34.5, headX: 25.0, headY: 31.0, jaw: 0.8, lf1: 23.0, lf2: 26.0, rb1: 11.0, rb2: 14.0, tailY: 36.0, collapse: 4.5 }),
      pose({ bx: 17.0, by: 42.0, headX: 28.0, headY: 43.0, jaw: 0, lf1: 24, lf2: 26, rb1: 10, rb2: 12, tailY: 44, prone: true }),
    ];
  },
};

// ── 2. UNDEAD ('skull'): skeletal death-knight with tattered cloak & soul-blade ──
const UNDEAD_SPEC: EnemySpec = {
  type: 'undead',
  icon: 'skull',
  attackClip: 'slash',
  groundWidth: 22,
  palette: {
    ...INK,
    ...rampPal('abcd', ['#4a463d', '#827c6e', '#bdb6a4', '#ede8d8']), // aged bone
    ...rampPal('efgh', ['#121821', '#1f2b3a', '#314357', '#4f6882']), // tattered shroud cloak
    ...rampPal('mnop', ['#0f5e59', '#1ca89a', '#4df0d5', '#d6fff7']), // soul-fire teal
    ...rampPal('wxyz', ['#252e3a', '#4b5a6e', '#8497b0', '#cad8e8']), // rusted blade steel
  },
  buildClip(clip) {
    const BONE = R('abcd');
    const CLOAK = R('efgh');
    const SOUL = R('mnop');
    const STEEL = R('wxyz');
    const pose = (o: {
      hx: number; hy: number; lean: number; lf: number; rf: number;
      hand: Vec3; tip: Vec3; arc?: boolean; trail?: boolean; collapse?: number; prone?: boolean;
    }): Prim[] => {
      if (o.prone) {
        return [
          { kind: 'capsule', ramp: CLOAK, a: [7, 44.5, 0.5], b: [23, 42.2, 1.5], ra: 3.0, rb: 3.2 },
          { kind: 'ellipsoid', ramp: BONE, c: [28.5, 42.8, 2.2], r: [3.2, 2.8, 2.8] },
          { kind: 'dot', key: 'o', p: [29.8, 42.4, 5.2], r: 0.7 },
          { kind: 'blade', ramp: STEEL, edgeRamp: SOUL, a: [24, 45.2, 3.0], b: [36.5, 46.0, 3.2], w0: 1.5, w1: 0.7 },
        ];
      }
      const d = o.collapse ?? 0;
      const hip: Vec3 = [o.hx, o.hy + d, 0];
      const sh: Vec3 = [o.hx + o.lean, o.hy - 10.5 + d * 0.85, 0.4];
      const head: Vec3 = [sh[0] + 1.0, sh[1] - 5.2, 1.0];
      const prims: Prim[] = [
        // Skeletal legs
        { kind: 'capsule', ramp: BONE, a: [hip[0] - 1.5, hip[1], -1.4], b: [o.lf, 46.2, -1.6], ra: 1.5, rb: 1.2 },
        { kind: 'capsule', ramp: BONE, a: [hip[0] + 1.5, hip[1], 1.4], b: [o.rf, 46.2, 1.6], ra: 1.6, rb: 1.2 },
        // Tattered grave cloak & ribcage torso
        { kind: 'coat', ramp: CLOAK, trimRamp: SOUL, top: [sh[0] - 0.8, sh[1] - 0.5, -0.4], bot: [hip[0] - 2.6, Math.min(44.5, hip[1] + 9.5), -0.6], wTop: 4.6, wBot: 6.2, depth: 2.0, split: true, trimBottom: true },
        { kind: 'ellipsoid', ramp: BONE, c: [sh[0] + 0.6, sh[1] + 3.0, 1.4], r: [3.5, 4.4, 2.8] },
        { kind: 'ellipsoid', ramp: CLOAK, c: [sh[0] - 2.4, sh[1] + 0.2, 2.2], r: [2.6, 2.1, 2.2] },
        // Skull head & glowing teal eye sockets
        { kind: 'ellipsoid', ramp: BONE, c: head, r: [3.7, 3.8, 3.6] },
        { kind: 'ellipsoid', ramp: BONE, c: [head[0] + 1.2, head[1] + 2.6, head[2] + 0.8], r: [2.3, 1.4, 2.0] },
        { kind: 'dot', key: 'k', p: [head[0] + 1.8, head[1] - 0.1, head[2] + 3.8], r: 1.25 },
        { kind: 'dot', key: 'o', p: [head[0] + 2.1, head[1] - 0.1, head[2] + 4.2], r: 0.85 },
        // Bony sword arm
        { kind: 'capsule', ramp: BONE, a: [sh[0] - 1.8, sh[1] + 0.8, 2.4], b: o.hand, ra: 1.3, rb: 1.1 },
        // Rusted soul-edged broadsword
        { kind: 'blade', ramp: STEEL, edgeRamp: SOUL, a: o.hand, b: o.tip, w0: 1.8, w1: 0.7 },
      ];
      if (o.arc) prims.push({ kind: 'arc', ramp: SOUL, cx: 21, cy: 25, cz: 7, rOuter: 17.0, rInner: 10.5, a0: -1.3, a1: 0.9 });
      else if (o.trail) prims.push({ kind: 'arc', ramp: SOUL, cx: 21, cy: 26, cz: 7, rOuter: 16.0, rInner: 13.5, a0: -0.1, a1: 0.9 });
      return prims;
    };
    if (clip === 'idle') return IDLE_BOB.map(b => pose({ hx: 18, hy: 33.8 + b, lean: 0.8, lf: 14, rf: 22.5, hand: [22, 31 + b, 4], tip: [34, 21 + b, 4.5] }));
    if (clip === 'move') return [
      pose({ hx: 18.5, hy: 34.2, lean: 2.0, lf: 12, rf: 25, hand: [18.5, 31.5, 4], tip: [30, 24.5, 4.5] }),
      pose({ hx: 18.5, hy: 33.0, lean: 1.2, lf: 17, rf: 21, hand: [21.5, 31.0, 4], tip: [33, 22.0, 4.5] }),
      pose({ hx: 18.5, hy: 34.2, lean: 2.0, lf: 24.5, rf: 13, hand: [24.0, 30.0, 4], tip: [35.5, 22.5, 4.5] }),
      pose({ hx: 18.5, hy: 33.0, lean: 1.2, lf: 20, rf: 17.5, hand: [21.5, 31.0, 4], tip: [33, 22.0, 4.5] }),
    ];
    if (clip === 'slash') return [
      pose({ hx: 16, hy: 34.5, lean: -1.4, lf: 12.5, rf: 21.5, hand: [15.5, 21.5, 4.2], tip: [9.0, 4.5, 4.8] }),
      pose({ hx: 19, hy: 33.5, lean: 1.5, lf: 13.5, rf: 24.5, hand: [22.0, 19.0, 4.5], tip: [28.0, 3.0, 5.0] }),
      pose({ hx: 20.5, hy: 34.8, lean: 3.2, lf: 13.0, rf: 27.0, hand: [27.0, 31.5, 4.8], tip: [37.5, 38.0, 5.2], arc: true }),
      pose({ hx: 20.0, hy: 34.6, lean: 2.5, lf: 13.5, rf: 26.2, hand: [25.5, 33.5, 4.6], tip: [36.0, 41.0, 5.0], trail: true }),
      pose({ hx: 18.5, hy: 34.0, lean: 1.0, lf: 14.0, rf: 23.0, hand: [22.5, 31.5, 4.2], tip: [34.0, 24.0, 4.5] }),
    ];
    if (clip === 'hurt') return [
      pose({ hx: 15.5, hy: 34.6, lean: -2.2, lf: 12.5, rf: 20.5, hand: [19.5, 28.5, 4.2], tip: [28.0, 17.5, 4.5] }),
      pose({ hx: 17.0, hy: 34.2, lean: -0.8, lf: 13.5, rf: 21.5, hand: [21.0, 30.0, 4.0], tip: [31.5, 20.0, 4.5] }),
    ];
    return [
      pose({ hx: 18.0, hy: 34.5, lean: 2.0, lf: 13, rf: 23, hand: [22, 39, 4], tip: [34, 44.5, 4.2], collapse: 5.5 }),
      pose({ hx: 18, hy: 42, lean: 0, lf: 10, rf: 14, hand: [24, 45, 3], tip: [36, 46, 3], prone: true }),
    ];
  },
};

// ── 3. INSECT ('beetle'): armored iridescent stag-beetle stalker ────────────
const INSECT_SPEC: EnemySpec = {
  type: 'insect',
  icon: 'beetle',
  attackClip: 'thrust',
  groundWidth: 28,
  palette: {
    ...INK,
    ...rampPal('abcd', ['#0d2e28', '#1b5e4e', '#2ea37e', '#7af2c2']), // iridescent emerald carapace
    ...rampPal('efgh', ['#1d2233', '#343f5c', '#56688f', '#8fa5cf']), // dark chitin legs & horn
    ...rampPal('mnop', ['#804f0b', '#cc8418', '#ffcf4d', '#fff6bd']), // amber eyes & thrust flash
  },
  buildClip(clip) {
    const SHELL = R('abcd');
    const CHITIN = R('efgh');
    const GLOW = R('mnop');
    const pose = (o: { bx: number; by: number; step: number; hornX: number; thrust?: boolean; prone?: boolean }): Prim[] => {
      if (o.prone) {
        return [
          { kind: 'ellipsoid', ramp: CHITIN, c: [19, 42.5, 1.2], r: [9.5, 3.8, 3.5] },
          { kind: 'ellipsoid', ramp: SHELL, c: [18, 44.2, 2.0], r: [9.0, 2.6, 3.0] },
          { kind: 'capsule', ramp: CHITIN, a: [12, 41, 2.5], b: [10, 36.5, 2.5], ra: 1.1, rb: 0.7 },
          { kind: 'capsule', ramp: CHITIN, a: [19, 40.5, 2.5], b: [20, 35.8, 2.5], ra: 1.1, rb: 0.7 },
          { kind: 'capsule', ramp: CHITIN, a: [26, 41, 2.5], b: [28, 36.5, 2.5], ra: 1.1, rb: 0.7 },
        ];
      }
      const s = o.step;
      const prims: Prim[] = [
        // 6 jointed chitin legs
        { kind: 'capsule', ramp: CHITIN, a: [o.bx - 6, o.by + 2, -2], b: [o.bx - 10 + s, 45.8, -2], ra: 1.4, rb: 1.0 },
        { kind: 'capsule', ramp: CHITIN, a: [o.bx, o.by + 2.5, -2], b: [o.bx - 1 - s, 46.0, -2], ra: 1.4, rb: 1.0 },
        { kind: 'capsule', ramp: CHITIN, a: [o.bx + 5, o.by + 2, -2], b: [o.bx + 8 + s, 45.8, -2], ra: 1.4, rb: 1.0 },
        // Domed iridescent carapace + abdomen + thorax
        { kind: 'ellipsoid', ramp: SHELL, c: [o.bx - 2.5, o.by - 0.8, 0.5], r: [8.4, 6.2, 5.2] },
        { kind: 'ellipsoid', ramp: CHITIN, c: [o.bx + 5.8, o.by + 0.4, 1.4], r: [4.2, 4.0, 4.0] },
        // Front 3 legs
        { kind: 'capsule', ramp: CHITIN, a: [o.bx - 5.5, o.by + 2.5, 2.5], b: [o.bx - 8.5 - s, 46.2, 2.5], ra: 1.5, rb: 1.1 },
        { kind: 'capsule', ramp: CHITIN, a: [o.bx + 0.5, o.by + 3.0, 2.8], b: [o.bx + 1.5 + s, 46.2, 2.8], ra: 1.5, rb: 1.1 },
        { kind: 'capsule', ramp: CHITIN, a: [o.bx + 5.5, o.by + 2.5, 2.6], b: [o.bx + 9.5 - s, 46.2, 2.6], ra: 1.5, rb: 1.1 },
        // Curved stag horn & mandibles
        { kind: 'capsule', ramp: CHITIN, a: [o.bx + 7.5, o.by - 1.5, 2.2], b: [o.hornX, o.by - 7.0, 2.5], ra: 1.6, rb: 0.7 },
        { kind: 'capsule', ramp: CHITIN, a: [o.bx + 8.5, o.by + 1.8, 2.6], b: [o.hornX + 1.5, o.by + 0.4, 2.8], ra: 1.3, rb: 0.6 },
        { kind: 'dot', key: 'o', p: [o.bx + 7.4, o.by - 0.3, 5.6], r: 0.9 },
      ];
      if (o.thrust) {
        prims.push({ kind: 'blade', ramp: GLOW, a: [o.hornX - 2, o.by - 2.5, 6.5], b: [38.5, o.by - 2.5, 7.0], w0: 2.6, w1: 0.6, outline: false });
      }
      return prims;
    };
    if (clip === 'idle') return IDLE_BOB.map(b => pose({ bx: 16.5, by: 36.2 + b, step: 0, hornX: 29.0 }));
    if (clip === 'move') return [
      pose({ bx: 17, by: 36.4, step: 2.2, hornX: 29.8 }),
      pose({ bx: 17, by: 35.6, step: 0, hornX: 29.5 }),
      pose({ bx: 17, by: 36.4, step: -2.2, hornX: 29.8 }),
      pose({ bx: 17, by: 35.6, step: 0, hornX: 29.5 }),
    ];
    if (clip === 'thrust') return [
      pose({ bx: 13.5, by: 37.0, step: -1.0, hornX: 25.0 }),
      pose({ bx: 17.5, by: 35.8, step: 1.5, hornX: 30.5 }),
      pose({ bx: 20.5, by: 35.4, step: 2.5, hornX: 34.5, thrust: true }),
      pose({ bx: 19.0, by: 36.0, step: 1.2, hornX: 31.5 }),
      pose({ bx: 17.0, by: 36.2, step: 0, hornX: 29.0 }),
    ];
    if (clip === 'hurt') return [
      pose({ bx: 14.0, by: 35.4, step: -1.5, hornX: 25.5 }),
      pose({ bx: 15.5, by: 36.0, step: -0.5, hornX: 27.5 }),
    ];
    return [
      pose({ bx: 16.5, by: 39.2, step: 0.5, hornX: 28.0 }),
      pose({ bx: 18, by: 42, step: 0, hornX: 28, prone: true }),
    ];
  },
};

// ── 4. CONSTRUCT ('golem'): hulking runic stone & iron golem ────────────────
const CONSTRUCT_SPEC: EnemySpec = {
  type: 'construct',
  icon: 'golem',
  attackClip: 'cleave',
  groundWidth: 30,
  palette: {
    ...INK,
    ...rampPal('abcd', ['#232a36', '#424e61', '#6e7e96', '#a9bacf']), // carved stone slabs
    ...rampPal('efgh', ['#181f2b', '#2d3a4f', '#4c6080', '#7c96bd']), // forged iron bands
    ...rampPal('mnop', ['#0f4f73', '#2394cc', '#4dd8ff', '#dff7ff']), // glowing System rune core
  },
  buildClip(clip) {
    const STONE = R('abcd');
    const IRON = R('efgh');
    const RUNE = R('mnop');
    const pose = (o: {
      cx: number; cy: number; lf: number; rf: number;
      lFist: Vec3; rFist: Vec3; smash?: boolean; trail?: boolean; prone?: boolean;
    }): Prim[] => {
      if (o.prone) {
        return [
          { kind: 'ellipsoid', ramp: STONE, c: [14, 43.2, 1], r: [6.5, 3.6, 3.8] },
          { kind: 'ellipsoid', ramp: STONE, c: [23.5, 42.6, 1.8], r: [6.8, 4.0, 4.0] },
          { kind: 'ellipsoid', ramp: IRON, c: [30.5, 43.8, 2.2], r: [3.6, 2.8, 3.0] },
          { kind: 'dot', key: 'o', p: [24.0, 42.2, 6.0], r: 1.5 },
        ];
      }
      const prims: Prim[] = [
        // Pillar legs (base at 43.8 + rb 2.5 = 46.3 -> 1px outline at y=47, 0 cuts!)
        { kind: 'capsule', ramp: STONE, a: [o.cx - 3.0, o.cy + 8.0, -2.0], b: [o.lf, 43.8, -2.0], ra: 3.3, rb: 2.5 },
        { kind: 'capsule', ramp: STONE, a: [o.cx + 3.0, o.cy + 8.0, 2.0], b: [o.rf, 43.8, 2.0], ra: 3.4, rb: 2.6 },
        // Massive stone torso + iron shoulder blocks
        { kind: 'ellipsoid', ramp: STONE, c: [o.cx, o.cy, 0.5], r: [8.4, 8.8, 6.2] },
        { kind: 'ellipsoid', ramp: IRON, c: [o.cx - 5.2, o.cy - 5.8, 3.0], r: [4.6, 3.8, 4.2] },
        { kind: 'ellipsoid', ramp: IRON, c: [o.cx + 5.2, o.cy - 5.8, -2.2], r: [4.0, 3.4, 3.6] },
        // Recessed monolith head + glowing rune visor + chest core
        { kind: 'ellipsoid', ramp: STONE, c: [o.cx + 1.8, o.cy - 8.6, 1.8], r: [3.8, 3.4, 3.6] },
        { kind: 'capsule', ramp: RUNE, a: [o.cx + 2.0, o.cy - 8.8, 5.4], b: [o.cx + 4.4, o.cy - 8.8, 5.4], ra: 0.9, rb: 0.9, emissive: true },
        { kind: 'ellipsoid', ramp: RUNE, c: [o.cx + 2.8, o.cy - 0.5, 6.4], r: [2.3, 2.6, 1.5], emissive: true },
        // Massive stone boulder arms & fists
        { kind: 'capsule', ramp: STONE, a: [o.cx + 5.2, o.cy - 4.5, -2.2], b: o.lFist, ra: 2.8, rb: 3.2 },
        { kind: 'ellipsoid', ramp: IRON, c: o.lFist, r: [3.5, 3.4, 3.2] },
        { kind: 'capsule', ramp: STONE, a: [o.cx - 4.8, o.cy - 4.2, 3.2], b: o.rFist, ra: 3.0, rb: 3.5 },
        { kind: 'ellipsoid', ramp: IRON, c: o.rFist, r: [3.8, 3.6, 3.6] },
      ];
      if (o.smash) {
        prims.push({ kind: 'arc', ramp: RUNE, cx: 22, cy: 27, cz: 8.5, rOuter: 17.5, rInner: 11.2, a0: -1.25, a1: 1.0 });
      } else if (o.trail) {
        prims.push({ kind: 'arc', ramp: RUNE, cx: 22, cy: 29, cz: 8.5, rOuter: 16.5, rInner: 13.8, a0: 0.0, a1: 1.0 });
      }
      return prims;
    };
    if (clip === 'idle') return IDLE_BOB.map(b => pose({ cx: 17.5, cy: 24.5 + b, lf: 12.5, rf: 23.0, lFist: [27.5, 30.5 + b, -2.5], rFist: [19.0, 32.0 + b, 5.2] }));
    if (clip === 'move') return [
      pose({ cx: 18, cy: 25.2, lf: 10.5, rf: 25.5, lFist: [28.5, 29.0, -2.5], rFist: [16.0, 32.8, 5.2] }),
      pose({ cx: 18, cy: 23.8, lf: 15.5, rf: 20.5, lFist: [26.5, 30.5, -2.5], rFist: [19.0, 31.8, 5.2] }),
      pose({ cx: 18, cy: 25.2, lf: 25.0, rf: 11.0, lFist: [23.0, 32.5, -2.5], rFist: [23.5, 30.0, 5.2] }),
      pose({ cx: 18, cy: 23.8, lf: 20.0, rf: 15.5, lFist: [26.5, 30.5, -2.5], rFist: [19.0, 31.8, 5.2] }),
    ];
    if (clip === 'cleave') return [
      pose({ cx: 15.5, cy: 24.0, lf: 11.5, rf: 22.0, lFist: [23.0, 12.0, -2.0], rFist: [16.0, 9.0, 5.2] }),
      pose({ cx: 17.5, cy: 23.5, lf: 12.0, rf: 24.0, lFist: [27.0, 10.5, -2.0], rFist: [23.5, 7.5, 5.5] }),
      pose({ cx: 19.5, cy: 26.8, lf: 11.5, rf: 26.0, lFist: [29.0, 40.5, -1.5], rFist: [31.5, 41.5, 5.8], smash: true }),
      pose({ cx: 19.0, cy: 27.0, lf: 12.0, rf: 25.5, lFist: [28.0, 41.5, -1.5], rFist: [30.5, 42.2, 5.6], trail: true }),
      pose({ cx: 18.0, cy: 25.2, lf: 12.5, rf: 23.5, lFist: [27.5, 33.0, -2.0], rFist: [22.0, 34.5, 5.2] }),
    ];
    if (clip === 'hurt') return [
      pose({ cx: 15.0, cy: 25.0, lf: 11.0, rf: 21.0, lFist: [25.5, 28.0, -2.0], rFist: [17.0, 29.0, 5.2] }),
      pose({ cx: 16.5, cy: 24.8, lf: 12.0, rf: 22.0, lFist: [26.8, 29.5, -2.2], rFist: [18.2, 30.8, 5.2] }),
    ];
    return [
      pose({ cx: 17.5, cy: 30.0, lf: 11.5, rf: 24.0, lFist: [27.5, 41.0, -1.5], rFist: [22.0, 42.0, 5.0] }),
      pose({ cx: 18, cy: 42, lf: 10, rf: 14, lFist: [28, 44, 0], rFist: [30, 44, 3], prone: true }),
    ];
  },
};

// ── 5. DEMON ('horns'): horned crimson demon brute (horns sculpted cleanly under 12px cap) ──
const DEMON_SPEC: EnemySpec = {
  type: 'demon',
  icon: 'horns',
  attackClip: 'cleave',
  groundWidth: 28,
  palette: {
    ...INK,
    ...rampPal('abcd', ['#2e0e18', '#5e1c2c', '#942e40', '#cc5263']), // crimson hide
    ...rampPal('pqrs', ['#141926', '#263047', '#415070', '#7084ab']), // obsidian iron
    ...rampPal('hijl', ['#47362a', '#826750', '#bfa486', '#f0e4d1']), // bone horns
    ...rampPal('mnoe', ['#9c1e2e', '#ff4d5e', '#ff9b54', '#fff0b8']), // molten ember
    ...rampPal('wxyz', ['#263042', '#506280', '#91a7c7', '#dce9fa']), // cleaver steel
  },
  buildClip(clip) {
    const HIDE = R('abcd');
    const IRON = R('pqrs');
    const HORN = R('hijl');
    const EMBER = R('mnoe');
    const AXE = R('wxyz');
    const pose = (o: {
      hipX: number; hipY: number; hunchX: number; heaveY: number;
      lFoot: readonly [number, number]; rFoot: readonly [number, number];
      lHand: Vec3; rHand: Vec3; axeTip: Vec3;
      cleaveArc?: { cx: number; cy: number; rOuter: number; rInner: number; a0: number; a1: number };
      prone?: boolean; collapse?: number;
    }): Prim[] => {
      if (o.prone) {
        return [
          { kind: 'capsule', ramp: HIDE, a: [5, 44, 0], b: [14, 42, 0.5], ra: 2.5, rb: 3.0 },
          { kind: 'ellipsoid', ramp: HIDE, c: [18, 41.5, 1.5], r: [7.5, 4.4, 4.2] },
          { kind: 'ellipsoid', ramp: IRON, c: [22, 39.5, 2.5], r: [4.2, 3.4, 3.6] },
          { kind: 'ellipsoid', ramp: HIDE, c: [28.5, 42.2, 2.0], r: [3.8, 3.2, 3.4] },
          { kind: 'capsule', ramp: HORN, a: [27.5, 40.0, 2.5], b: [24.0, 35.8, 2.8], ra: 1.5, rb: 0.7 },
          { kind: 'capsule', ramp: HORN, a: [29.8, 40.2, 3.0], b: [33.5, 36.8, 3.2], ra: 1.4, rb: 0.6 },
          { kind: 'capsule', ramp: IRON, a: [16, 45.2, 3.5], b: [36.5, 45.8, 3.5], ra: 1.0, rb: 1.0 },
          { kind: 'blade', ramp: AXE, edgeRamp: EMBER, a: [30.5, 43.8, 4.0], b: [36.5, 45.6, 4.2], w0: 3.0, w1: 1.6 },
        ];
      }
      const drop = o.collapse ?? 0;
      const hip: Vec3 = [o.hipX, o.hipY + drop, 0];
      const chest: Vec3 = [o.hipX + o.hunchX, o.hipY - 9.8 + o.heaveY + drop * 0.8, 0.5];
      // Lowered 1.5px vs gen3 so horn tips naturally round at y=9.5 (outline at y=8, exact 12px cap, 0 pixels cut!)
      const head: Vec3 = [chest[0] + 2.8, chest[1] - 4.2, 1.4];
      const lFoot: Vec3 = [o.lFoot[0], o.lFoot[1], -2.4];
      const rFoot: Vec3 = [o.rFoot[0], o.rFoot[1], 2.4];
      const lKnee: Vec3 = [(hip[0] - 1.8 + lFoot[0]) * 0.5 + 1.4, (hip[1] + lFoot[1]) * 0.5, -1.8];
      const rKnee: Vec3 = [(hip[0] + 1.8 + rFoot[0]) * 0.5 + 1.8, (hip[1] + rFoot[1]) * 0.5, 2.0];
      const lShoulder: Vec3 = [chest[0] + 3.2, chest[1] - 1.0, -3.2];
      const rShoulder: Vec3 = [chest[0] - 3.6, chest[1] - 1.0, 3.4];
      const lElbow: Vec3 = [(lShoulder[0] + o.lHand[0]) * 0.5 + 1.2, (lShoulder[1] + o.lHand[1]) * 0.5 + 1.2, (lShoulder[2] + o.lHand[2]) * 0.5];
      const rElbow: Vec3 = [(rShoulder[0] + o.rHand[0]) * 0.5 - 2.0, (rShoulder[1] + o.rHand[1]) * 0.5 + 1.2, (rShoulder[2] + o.rHand[2]) * 0.5 + 0.8];

      const prims: Prim[] = [
        { kind: 'capsule', ramp: HIDE, a: [hip[0] - 2.0, hip[1], -2.0], b: lKnee, ra: 3.0, rb: 2.4 },
        { kind: 'capsule', ramp: IRON, a: lKnee, b: [lFoot[0], lFoot[1] - 1.8, -2.2], ra: 2.4, rb: 2.1 },
        { kind: 'ellipsoid', ramp: IRON, c: [lFoot[0] + 1.1, lFoot[1] - 1.5, -2.2], r: [3.3, 1.7, 2.1] },
        { kind: 'capsule', ramp: HIDE, a: [hip[0] + 2.0, hip[1], 1.8], b: rKnee, ra: 3.2, rb: 2.5 },
        { kind: 'capsule', ramp: IRON, a: rKnee, b: [rFoot[0], rFoot[1] - 1.8, 2.2], ra: 2.5, rb: 2.2 },
        { kind: 'ellipsoid', ramp: IRON, c: [rFoot[0] + 1.2, rFoot[1] - 1.5, 2.4], r: [3.5, 1.7, 2.3] },
        { kind: 'ellipsoid', ramp: IRON, c: [hip[0], hip[1] - 0.5, 1.2], r: [5.2, 2.9, 3.8] },
        { kind: 'coat', ramp: IRON, trimRamp: EMBER, top: [hip[0] + 0.4, hip[1] + 0.4, 2.4], bot: [hip[0] + 0.6, Math.min(43.8, hip[1] + 6.5), 2.4], wTop: 2.7, wBot: 2.1, depth: 1.5, trimBottom: true },
        { kind: 'ellipsoid', ramp: HIDE, c: [chest[0], chest[1] + 1.2, chest[2]], r: [6.6, 6.8, 5.2] },
        { kind: 'ellipsoid', ramp: EMBER, c: [chest[0] + 2.4, chest[1] + 1.4, chest[2] + 4.4], r: [2.0, 2.4, 1.4], emissive: true },
        { kind: 'ellipsoid', ramp: IRON, c: [rShoulder[0] - 0.5, rShoulder[1] - 0.5, rShoulder[2] + 0.6], r: [4.1, 3.3, 3.7] },
        { kind: 'capsule', ramp: HORN, a: [rShoulder[0] - 1.5, rShoulder[1] - 2.2, rShoulder[2] + 0.8], b: [rShoulder[0] - 4.3, rShoulder[1] - 5.0, rShoulder[2] + 0.5], ra: 1.4, rb: 0.7 },
        { kind: 'ellipsoid', ramp: IRON, c: [lShoulder[0] + 0.4, lShoulder[1] - 0.5, lShoulder[2] + 0.2], r: [3.5, 2.9, 3.1] },
        { kind: 'capsule', ramp: HORN, a: [lShoulder[0] + 1.3, lShoulder[1] - 2.0, lShoulder[2] + 0.4], b: [lShoulder[0] + 3.7, lShoulder[1] - 4.4, lShoulder[2] + 0.2], ra: 1.3, rb: 0.7 },
        { kind: 'ellipsoid', ramp: HIDE, c: head, r: [4.1, 3.8, 4.1] },
        { kind: 'ellipsoid', ramp: HIDE, c: [head[0] + 2.2, head[1] + 1.4, head[2] + 1.4], r: [2.4, 1.9, 2.1] },
        { kind: 'dot', key: 'k', p: [head[0] + 2.2, head[1] - 0.4, head[2] + 4.3], r: 1.3 },
        { kind: 'dot', key: 'e', p: [head[0] + 2.6, head[1] - 0.3, head[2] + 4.8], r: 0.95 },
        // Curved horns staying cleanly below standing cap (tips around y=10.0, outline at y=9 -> tileY=-11!)
        { kind: 'capsule', ramp: HORN, a: [head[0] - 1.5, head[1] - 2.4, head[2] - 0.6], b: [head[0] - 4.6, head[1] - 5.6, head[2] - 1.2], ra: 1.6, rb: 1.1 },
        { kind: 'capsule', ramp: HORN, a: [head[0] - 4.6, head[1] - 5.6, head[2] - 1.2], b: [head[0] - 2.2, head[1] - 8.2, head[2] - 0.8], ra: 1.1, rb: 0.6 },
        { kind: 'capsule', ramp: HORN, a: [head[0] + 1.2, head[1] - 2.6, head[2] + 1.8], b: [head[0] + 4.4, head[1] - 5.4, head[2] + 2.2], ra: 1.5, rb: 1.0 },
        { kind: 'capsule', ramp: HORN, a: [head[0] + 4.4, head[1] - 5.4, head[2] + 2.2], b: [head[0] + 2.4, head[1] - 8.0, head[2] + 2.4], ra: 1.0, rb: 0.6 },
        { kind: 'capsule', ramp: HIDE, a: lShoulder, b: lElbow, ra: 2.2, rb: 1.9 },
        { kind: 'capsule', ramp: HIDE, a: lElbow, b: o.lHand, ra: 1.9, rb: 1.7 },
        { kind: 'ellipsoid', ramp: IRON, c: o.lHand, r: [2.0, 1.9, 1.9] },
        { kind: 'capsule', ramp: HIDE, a: rShoulder, b: rElbow, ra: 2.4, rb: 2.1 },
        { kind: 'capsule', ramp: HIDE, a: rElbow, b: o.rHand, ra: 2.1, rb: 1.9 },
        { kind: 'ellipsoid', ramp: IRON, c: o.rHand, r: [2.1, 2.0, 2.1] },
      ];
      const dir = vNorm(vSub(o.axeTip, o.rHand));
      const butt: Vec3 = [o.rHand[0] - dir[0] * 4.2, o.rHand[1] - dir[1] * 4.2, o.rHand[2] - dir[2] * 4.2];
      const headBase: Vec3 = [o.rHand[0] + dir[0] * 6.2, o.rHand[1] + dir[1] * 6.2, o.rHand[2] + dir[2] * 6.2 + 0.5];
      const perpX = -dir[1];
      const perpY = dir[0];
      prims.push(
        { kind: 'capsule', ramp: IRON, a: butt, b: o.axeTip, ra: 1.1, rb: 1.0 },
        { kind: 'blade', ramp: AXE, edgeRamp: EMBER, a: [headBase[0] + perpX * 1.4, headBase[1] + perpY * 1.4, headBase[2] + 0.6], b: [o.axeTip[0] + perpX * 1.9, o.axeTip[1] + perpY * 1.9, o.axeTip[2] + 0.8], w0: 3.3, w1: 2.1 },
      );
      if (o.cleaveArc) {
        prims.push({ kind: 'arc', ramp: EMBER, cx: o.cleaveArc.cx, cy: o.cleaveArc.cy, cz: 8.5, rOuter: o.cleaveArc.rOuter, rInner: o.cleaveArc.rInner, a0: o.cleaveArc.a0, a1: o.cleaveArc.a1 });
      }
      return prims;
    };
    if (clip === 'idle') return IDLE_BOB.map(b => pose({ hipX: 17.5, hipY: 34.4 + b * 0.5, hunchX: 1.5, heaveY: b * 0.6, lFoot: [12.0, 46.8], rFoot: [23.0, 46.8], lHand: [27.5, 30.0 + b, -2.5], rHand: [19.5, 32.0 + b, 4.8], axeTip: [32.5, 39.0 + b, 5.6] }));
    if (clip === 'move') return [
      pose({ hipX: 18.0, hipY: 34.8, hunchX: 2.8, heaveY: 0.6, lFoot: [10.0, 45.8], rFoot: [25.5, 46.8], lHand: [29.0, 28.5, -2.5], rHand: [16.5, 32.8, 4.8], axeTip: [28.5, 40.5, 5.5] }),
      pose({ hipX: 18.0, hipY: 33.8, hunchX: 2.0, heaveY: -0.2, lFoot: [15.5, 46.8], rFoot: [20.5, 45.8], lHand: [26.8, 30.2, -2.5], rHand: [19.5, 31.8, 4.8], axeTip: [32.0, 39.2, 5.5] }),
      pose({ hipX: 18.0, hipY: 34.8, hunchX: 2.8, heaveY: 0.6, lFoot: [25.0, 46.8], rFoot: [11.0, 45.8], lHand: [18.5, 32.2, -2.5], rHand: [23.5, 30.8, 4.8], axeTip: [35.0, 38.2, 5.5] }),
      pose({ hipX: 18.0, hipY: 33.8, hunchX: 2.0, heaveY: -0.2, lFoot: [20.0, 45.8], rFoot: [16.0, 46.8], lHand: [25.5, 30.2, -2.5], rHand: [19.5, 31.8, 4.8], axeTip: [32.0, 39.2, 5.5] }),
    ];
    if (clip === 'cleave') return [
      pose({ hipX: 15.5, hipY: 34.2, hunchX: -0.8, heaveY: -0.3, lFoot: [10.5, 46.8], rFoot: [21.5, 46.8], lHand: [24.0, 24.5, -2.5], rHand: [15.0, 18.0, 5.0], axeTip: [11.5, 4.5, 5.6] }),
      pose({ hipX: 17.5, hipY: 33.8, hunchX: 1.8, heaveY: -0.3, lFoot: [11.5, 46.8], rFoot: [24.0, 46.8], lHand: [27.0, 23.5, -2.5], rHand: [22.0, 17.0, 5.2], axeTip: [30.0, 4.8, 6.0] }),
      pose({ hipX: 19.5, hipY: 35.4, hunchX: 4.0, heaveY: 1.6, lFoot: [11.0, 46.8], rFoot: [26.8, 46.8], lHand: [14.5, 30.2, -2.8], rHand: [26.0, 32.8, 5.4], axeTip: [36.0, 43.2, 6.0], cleaveArc: { cx: 20.0, cy: 25.5, rOuter: 18.4, rInner: 10.8, a0: -1.4, a1: 1.02 } }),
      pose({ hipX: 19.0, hipY: 35.5, hunchX: 3.6, heaveY: 1.8, lFoot: [11.5, 46.8], rFoot: [26.2, 46.8], lHand: [16.5, 31.2, -2.5], rHand: [24.5, 34.8, 5.2], axeTip: [35.0, 44.2, 5.8], cleaveArc: { cx: 20.5, cy: 27.0, rOuter: 17.4, rInner: 14.2, a0: -0.05, a1: 1.0 } }),
      pose({ hipX: 18.0, hipY: 34.6, hunchX: 2.2, heaveY: 0.6, lFoot: [12.0, 46.8], rFoot: [24.0, 46.8], lHand: [24.5, 30.0, -2.5], rHand: [21.0, 32.8, 5.0], axeTip: [33.5, 40.5, 5.6] }),
    ];
    if (clip === 'hurt') return [
      pose({ hipX: 15.2, hipY: 35.0, hunchX: -1.8, heaveY: 0.8, lFoot: [10.0, 46.8], rFoot: [20.5, 46.8], lHand: [25.5, 27.0, -2.0], rHand: [17.0, 29.5, 4.8], axeTip: [28.0, 35.5, 5.4] }),
      pose({ hipX: 16.5, hipY: 34.6, hunchX: 0.2, heaveY: 0.3, lFoot: [11.2, 46.8], rFoot: [22.0, 46.8], lHand: [26.8, 28.5, -2.2], rHand: [18.5, 31.2, 4.8], axeTip: [30.8, 37.5, 5.5] }),
    ];
    return [
      pose({ hipX: 17.5, hipY: 34.4, hunchX: 3.0, heaveY: 1.5, lFoot: [10.5, 46.8], rFoot: [24.0, 46.8], lHand: [26.0, 39.0, -2.0], rHand: [21.5, 40.0, 4.8], axeTip: [34.0, 42.8, 5.4], collapse: 4.8 }),
      pose({ hipX: 18.0, hipY: 42.0, hunchX: 0, heaveY: 0, lFoot: [8, 46], rFoot: [14, 46], lHand: [24, 44, 0], rHand: [26, 45, 3], axeTip: [36.5, 45.8, 4], prone: true }),
    ];
  },
};

// ── 6. SPIRIT ('ghost'): hooded ectoplasmic wraith ──────────────────────────
const SPIRIT_SPEC: EnemySpec = {
  type: 'spirit',
  icon: 'ghost',
  attackClip: 'cast',
  groundWidth: 20,
  palette: {
    ...INK,
    ...rampPal('abcd', ['#162447', '#2b4d8a', '#5796e0', '#b5e2ff']), // spectral wraith cloak
    ...rampPal('efgh', ['#28184d', '#543299', '#9266e8', '#dec9ff']), // violet ectoplasm wisps
    ...rampPal('mnop', ['#308299', '#5ce6ff', '#b8f7ff', '#ffffff']), // spectral cast core
  },
  buildClip(clip) {
    const WRAITH = R('abcd');
    const ECTO = R('efgh');
    const GLOW = R('mnop');
    const pose = (o: { x: number; y: number; sway: number; hand: Vec3; burst?: number; prone?: boolean }): Prim[] => {
      if (o.prone) {
        return [
          { kind: 'ellipsoid', ramp: ECTO, c: [19, 44.5, 1], r: [10.5, 2.2, 2.5] },
          { kind: 'ellipsoid', ramp: WRAITH, c: [20, 43.2, 2], r: [7.0, 1.8, 2.2] },
          { kind: 'dot', key: 'o', p: [22, 43.0, 4.5], r: 1.0 },
        ];
      }
      const prims: Prim[] = [
        // Tapered floating spectral tail (clamped cleanly above feet line)
        { kind: 'capsule', ramp: ECTO, a: [o.x, o.y + 8, 0], b: [o.x - 4.5 - o.sway, Math.min(45.5, o.y + 18.5), -0.5], ra: 4.5, rb: 1.0 },
        { kind: 'capsule', ramp: ECTO, a: [o.x + 1.5, o.y + 9, 0.5], b: [o.x + 1.0 - o.sway * 0.6, Math.min(45.2, o.y + 16.5), 0.5], ra: 2.8, rb: 0.8 },
        // Flowing hooded robe
        { kind: 'coat', ramp: WRAITH, trimRamp: ECTO, top: [o.x, o.y - 3.5, 0.8], bot: [o.x - o.sway * 0.6, o.y + 12.0, 0.4], wTop: 4.6, wBot: 6.4, depth: 2.6, trimBottom: true },
        // Deep peaked hood & dark void face with twin glowing eyes
        { kind: 'ellipsoid', ramp: WRAITH, c: [o.x + 0.5, o.y - 7.0, 1.5], r: [4.6, 4.4, 4.2] },
        { kind: 'capsule', ramp: WRAITH, a: [o.x - 1.5, o.y - 9.5, 1.0], b: [o.x - 5.2, o.y - 8.2, 0.5], ra: 2.0, rb: 0.8 },
        { kind: 'ellipsoid', ramp: R('kkkk'), c: [o.x + 2.4, o.y - 6.6, 4.5], r: [2.2, 2.3, 1.5], outline: false },
        { kind: 'dot', key: 'p', p: [o.x + 3.0, o.y - 7.0, 6.4], r: 0.85 },
        // Outstretched spectral arm
        { kind: 'capsule', ramp: WRAITH, a: [o.x + 1.5, o.y - 2.0, 2.4], b: o.hand, ra: 2.0, rb: 1.3 },
        { kind: 'ellipsoid', ramp: GLOW, c: o.hand, r: [1.7, 1.6, 1.6], emissive: true, outline: false },
      ];
      if (o.burst && o.burst > 0) {
        prims.push(
          { kind: 'ring', ramp: GLOW, c: [o.hand[0] + 3.5, o.hand[1], 7.0], rx: 3.5 * o.burst, ry: 5.0 * o.burst, tube: 1.4, emissive: true, outline: false },
          { kind: 'ellipsoid', ramp: GLOW, c: [o.hand[0] + 3.5, o.hand[1], 7.5], r: [2.2 * o.burst, 2.2 * o.burst, 2.0], emissive: true, outline: false },
        );
      }
      return prims;
    };
    if (clip === 'idle') return [0, -1.2, -1.8, -0.8].map((b, i) => pose({ x: 18.5, y: 24.5 + b, sway: (i - 1.5) * 0.7, hand: [26.0, 24.5 + b, 3.8] }));
    if (clip === 'move') return [
      pose({ x: 19.5, y: 24.0, sway: 2.5, hand: [28.0, 24.5, 3.8] }),
      pose({ x: 19.5, y: 22.8, sway: 3.2, hand: [28.5, 23.5, 3.8] }),
      pose({ x: 19.5, y: 24.2, sway: 2.8, hand: [27.5, 24.8, 3.8] }),
      pose({ x: 19.5, y: 23.2, sway: 2.2, hand: [28.0, 24.0, 3.8] }),
    ];
    if (clip === 'cast') return [
      pose({ x: 16.5, y: 24.5, sway: -1.2, hand: [21.0, 21.5, 4.0], burst: 0.45 }),
      pose({ x: 18.0, y: 23.2, sway: 0.5, hand: [26.5, 19.5, 4.4], burst: 0.8 }),
      pose({ x: 20.0, y: 23.0, sway: 2.2, hand: [29.5, 21.5, 4.8], burst: 1.35 }),
      pose({ x: 19.0, y: 24.0, sway: 1.2, hand: [27.0, 23.5, 4.2], burst: 0.55 }),
    ];
    if (clip === 'hurt') return [
      pose({ x: 15.5, y: 24.8, sway: -2.5, hand: [22.0, 22.0, 3.8] }),
      pose({ x: 17.0, y: 24.5, sway: -1.0, hand: [24.0, 23.5, 3.8] }),
    ];
    return [
      pose({ x: 18.5, y: 31.0, sway: 0.5, hand: [25.0, 35.0, 3.5] }),
      pose({ x: 19, y: 43, sway: 0, hand: [24, 44, 2], prone: true }),
    ];
  },
};

// ── 7. HUMANOID ('warrior'): crested iron-helm raider with shield & battle-axe ──
const HUMANOID_SPEC: EnemySpec = {
  type: 'humanoid',
  icon: 'warrior',
  attackClip: 'slash',
  groundWidth: 23,
  palette: {
    ...INK,
    ...rampPal('abcd', ['#232a36', '#46546b', '#7c91b0', '#c7d8ed']), // iron plate & helm
    ...rampPal('efgh', ['#3d131a', '#78222f', '#b83546', '#f06777']), // crimson raider tabard & plume
    ...rampPal('ijkl', ['#3b2517', '#6e452a', '#a66b43', '#d99e70']), // leather & shield wood
    ...rampPal('mnop', ['#8c4514', '#d97826', '#ffc252', '#fff4cc']), // gold trim & steel flash
  },
  buildClip(clip) {
    const IRON = R('abcd');
    const TABARD = R('efgh');
    const WOOD = R('ijkl');
    const GOLD = R('mnop');
    const pose = (o: {
      hx: number; hy: number; lean: number; lf: number; rf: number;
      rHand: Vec3; tip: Vec3; shield: Vec3; arc?: boolean; trail?: boolean; collapse?: number; prone?: boolean;
    }): Prim[] => {
      if (o.prone) {
        return [
          { kind: 'capsule', ramp: IRON, a: [6.5, 44.5, 0.5], b: [23.5, 42.5, 1.5], ra: 2.6, rb: 3.1 },
          { kind: 'ellipsoid', ramp: TABARD, c: [18, 42.8, 2.2], r: [5.0, 2.6, 2.6] },
          { kind: 'ellipsoid', ramp: IRON, c: [28.5, 42.6, 2.2], r: [3.4, 2.8, 2.8] },
          { kind: 'ellipsoid', ramp: WOOD, c: [20, 45.0, 3.2], r: [4.2, 2.0, 1.8] },
          { kind: 'blade', ramp: IRON, edgeRamp: GOLD, a: [28, 45.2, 3.5], b: [36.5, 45.8, 3.6], w0: 2.0, w1: 1.4 },
        ];
      }
      const lift = -1.0;
      const d = o.collapse ?? 0;
      const hip: Vec3 = [o.hx, o.hy + d + lift, 0];
      const sh: Vec3 = [o.hx + o.lean, o.hy - 10.2 + d * 0.85 + lift, 0.3];
      const head: Vec3 = [sh[0] + 0.8, sh[1] - 5.0, 0.8];
      const rHand: Vec3 = [o.rHand[0], o.rHand[1] + lift, o.rHand[2]];
      const tip: Vec3 = [o.tip[0], o.tip[1] + lift, o.tip[2]];
      const shield: Vec3 = [o.shield[0], o.shield[1] + lift, o.shield[2]];
      const prims: Prim[] = [
        // Armored legs & greaves (lifted 1.0px so sole outline fits on row 47)
        { kind: 'capsule', ramp: IRON, a: [hip[0] - 1.5, hip[1], -1.6], b: [o.lf, 45.2, -1.6], ra: 2.2, rb: 1.7 },
        { kind: 'capsule', ramp: IRON, a: [hip[0] + 1.5, hip[1], 1.6], b: [o.rf, 45.2, 1.6], ra: 2.3, rb: 1.8 },
        // Kite shield on back/left arm
        { kind: 'ellipsoid', ramp: WOOD, c: shield, r: [2.8, 5.2, 1.8] },
        { kind: 'ellipsoid', ramp: IRON, c: [shield[0] + 0.6, shield[1], shield[2] + 1.0], r: [1.6, 3.4, 1.2] },
        // Tabard & breastplate
        { kind: 'coat', ramp: TABARD, trimRamp: GOLD, top: [sh[0], sh[1] - 0.5, 0.8], bot: [hip[0] - 0.6, Math.min(42.8, hip[1] + 8.0), 0.8], wTop: 4.8, wBot: 5.2, depth: 2.8, trimBottom: true, trimCenter: true },
        { kind: 'ellipsoid', ramp: IRON, c: [sh[0] - 2.6, sh[1] + 0.2, 2.6], r: [2.8, 2.2, 2.6] },
        // Great iron helm + crimson plume crest + dark visor slit
        { kind: 'ellipsoid', ramp: IRON, c: head, r: [3.9, 4.0, 3.8] },
        { kind: 'capsule', ramp: TABARD, a: [head[0] - 0.5, head[1] - 3.6, head[2] + 0.2], b: [head[0] - 4.8, head[1] - 4.6, head[2] - 0.2], ra: 1.6, rb: 0.9 },
        { kind: 'capsule', ramp: R('kkkk'), a: [head[0] + 1.2, head[1] - 0.2, head[2] + 3.8], b: [head[0] + 3.4, head[1] - 0.2, head[2] + 3.8], ra: 0.7, rb: 0.7, outline: false },
        // Weapon arm + battle-axe
        { kind: 'capsule', ramp: IRON, a: [sh[0] - 2.2, sh[1] + 0.8, 2.8], b: rHand, ra: 1.7, rb: 1.4 },
        { kind: 'capsule', ramp: WOOD, a: [rHand[0] - 2, rHand[1] + 2, rHand[2]], b: tip, ra: 0.9, rb: 0.9 },
        { kind: 'blade', ramp: IRON, edgeRamp: GOLD, a: [(rHand[0] + tip[0]) * 0.55, (o.rHand[1] + o.tip[1]) * 0.55 + lift, tip[2] + 0.6], b: tip, w0: 2.8, w1: 1.6 },
      ];
      if (o.arc) prims.push({ kind: 'arc', ramp: GOLD, cx: 21, cy: 25 + lift, cz: 7.5, rOuter: 16.5, rInner: 10.5, a0: -1.3, a1: 0.9 });
      else if (o.trail) prims.push({ kind: 'arc', ramp: GOLD, cx: 21, cy: 26 + lift, cz: 7.5, rOuter: 15.8, rInner: 13.5, a0: -0.1, a1: 0.9 });
      return prims;
    };
    if (clip === 'idle') return IDLE_BOB.map(b => pose({ hx: 18, hy: 34.0 + b, lean: 0.6, lf: 13.5, rf: 22.5, rHand: [20.5, 31.2 + b, 4.2], tip: [32.0, 22.0 + b, 4.8], shield: [25.5, 29.5 + b, -1.8] }));
    if (clip === 'move') return [
      pose({ hx: 18.5, hy: 34.4, lean: 2.0, lf: 11.5, rf: 25.0, rHand: [17.5, 31.8, 4.2], tip: [28.0, 25.0, 4.8], shield: [26.8, 29.0, -1.8] }),
      pose({ hx: 18.5, hy: 33.2, lean: 1.2, lf: 16.5, rf: 21.0, rHand: [20.5, 31.0, 4.2], tip: [31.5, 22.5, 4.8], shield: [25.8, 29.2, -1.8] }),
      pose({ hx: 18.5, hy: 34.4, lean: 2.0, lf: 24.5, rf: 12.5, rHand: [23.0, 30.0, 4.2], tip: [34.0, 23.0, 4.8], shield: [24.0, 30.0, -1.8] }),
      pose({ hx: 18.5, hy: 33.2, lean: 1.2, lf: 20.0, rf: 17.0, rHand: [20.5, 31.0, 4.2], tip: [31.5, 22.5, 4.8], shield: [25.8, 29.2, -1.8] }),
    ];
    if (clip === 'slash') return [
      pose({ hx: 16, hy: 34.5, lean: -1.4, lf: 12.0, rf: 21.5, rHand: [15.0, 21.0, 4.5], tip: [10.0, 5.5, 5.0], shield: [24.5, 29.5, -1.8] }),
      pose({ hx: 19, hy: 33.6, lean: 1.6, lf: 13.0, rf: 24.5, rHand: [22.0, 18.5, 4.8], tip: [28.5, 4.5, 5.2], shield: [25.0, 29.0, -1.8] }),
      pose({ hx: 20.5, hy: 34.8, lean: 3.2, lf: 12.5, rf: 27.0, rHand: [26.8, 31.5, 5.0], tip: [36.8, 38.0, 5.4], shield: [21.5, 30.5, -2.0], arc: true }),
      pose({ hx: 20.0, hy: 34.6, lean: 2.5, lf: 13.0, rf: 26.0, rHand: [25.0, 33.5, 4.8], tip: [35.0, 40.5, 5.2], shield: [22.5, 30.0, -2.0], trail: true }),
      pose({ hx: 18.5, hy: 34.2, lean: 1.0, lf: 13.5, rf: 23.0, rHand: [21.5, 31.5, 4.4], tip: [32.5, 25.0, 4.8], shield: [25.0, 29.5, -1.8] }),
    ];
    if (clip === 'hurt') return [
      pose({ hx: 15.5, hy: 34.8, lean: -2.2, lf: 12.0, rf: 20.5, rHand: [18.5, 29.0, 4.2], tip: [27.0, 18.5, 4.6], shield: [23.5, 27.5, -1.5] }),
      pose({ hx: 17.0, hy: 34.4, lean: -0.8, lf: 13.0, rf: 21.5, rHand: [19.8, 30.2, 4.2], tip: [30.0, 20.5, 4.6], shield: [24.5, 28.5, -1.6] }),
    ];
    return [
      pose({ hx: 18.0, hy: 34.5, lean: 2.2, lf: 12.5, rf: 23.0, rHand: [21.5, 39.5, 4.2], tip: [33.5, 44.0, 4.4], shield: [24.5, 38.5, -1.5], collapse: 4.8 }),
      pose({ hx: 18, hy: 42, lean: 0, lf: 10, rf: 14, rHand: [25, 45, 3], tip: [36, 46, 3], shield: [20, 44, 3], prone: true }),
    ];
  },
};

// ── 8. DRAGON ('dragon'): upright winged crimson-gold wyrmkin with flame breath ──
const DRAGON_SPEC: EnemySpec = {
  type: 'dragon',
  icon: 'dragon',
  attackClip: 'cast',
  groundWidth: 30,
  palette: {
    ...INK,
    ...rampPal('abcd', ['#3d0d13', '#7a1c22', '#bd3335', '#f26b5c']), // dragon crimson scales
    ...rampPal('efgh', ['#4a3514', '#8f6924', '#d4a644', '#fae18c']), // golden belly plates & horns
    ...rampPal('ijkl', ['#241121', '#4a213d', '#753459', '#ab547c']), // wing membrane
    ...rampPal('mnop', ['#a82214', '#ff5926', '#ffba38', '#fff7cc']), // dragonfire breath
  },
  buildClip(clip) {
    const SCALE = R('abcd');
    const GOLD = R('efgh');
    const WING = R('ijkl');
    const FIRE = R('mnop');
    const pose = (o: {
      x: number; y: number; wingLift: number; lf: number; rf: number;
      jaw: number; breath?: number; prone?: boolean;
    }): Prim[] => {
      if (o.prone) {
        return [
          { kind: 'ellipsoid', ramp: SCALE, c: [17, 42.5, 1.2], r: [9.0, 3.8, 3.8] },
          { kind: 'wing', ramp: WING, root: [16, 41, 2.2], tip: [5, 36.5, 2.5], bot: [20, 44.5, 2.0] },
          { kind: 'ellipsoid', ramp: SCALE, c: [28.5, 42.8, 2.2], r: [3.8, 2.6, 2.8] },
          { kind: 'capsule', ramp: GOLD, a: [27, 41, 2.6], b: [22.5, 38.2, 2.4], ra: 1.2, rb: 0.6 },
        ];
      }
      const y = o.y - 1.0;
      const head: Vec3 = [o.x + 5.8, y - 10.2, 2.4];
      const prims: Prim[] = [
        // Sweeping spiked tail behind
        { kind: 'capsule', ramp: SCALE, a: [o.x - 3.5, y + 6.5, -1.0], b: [Math.max(3.0, o.x - 13.0), 43.2, -1.5], ra: 2.6, rb: 1.0 },
        // Large dragon wings kept cleanly inside [2..38] and [9.5..45]
        { kind: 'wing', ramp: WING, root: [o.x - 1.5, y - 3.5, -2.2], tip: [Math.max(3.0, o.x - 13.5), Math.max(9.5, y - 14.0 - o.wingLift), -2.5], bot: [Math.max(5.0, o.x - 10.5), y + 3.5, -2.0] },
        { kind: 'capsule', ramp: SCALE, a: [o.x - 1.5, y - 3.5, -1.8], b: [Math.max(3.0, o.x - 13.5), Math.max(9.5, y - 14.0 - o.wingLift), -2.1], ra: 1.3, rb: 0.7 },
        // Legs & clawed feet (lifted 1.0px so sole outline fits on row 47)
        { kind: 'capsule', ramp: SCALE, a: [o.x - 2.0, y + 6.0, -1.8], b: [o.lf, 44.8, -1.8], ra: 2.8, rb: 2.0 },
        { kind: 'capsule', ramp: SCALE, a: [o.x + 2.5, y + 6.0, 1.8], b: [o.rf, 44.8, 1.8], ra: 2.9, rb: 2.1 },
        // Muscular drake torso + golden armored belly scales
        { kind: 'ellipsoid', ramp: SCALE, c: [o.x, y, 0.4], r: [6.4, 7.6, 5.0] },
        { kind: 'ellipsoid', ramp: GOLD, c: [o.x + 3.2, y + 0.8, 3.6], r: [3.2, 5.4, 2.2] },
        // Curved neck & crested horned dragon head
        { kind: 'capsule', ramp: SCALE, a: [o.x + 1.5, y - 4.8, 1.2], b: head, ra: 3.1, rb: 2.5 },
        { kind: 'ellipsoid', ramp: SCALE, c: head, r: [3.6, 3.0, 3.2] },
        { kind: 'ellipsoid', ramp: SCALE, c: [head[0] + 3.4, head[1] + 0.2, head[2] + 0.6], r: [2.8, 1.7, 2.0] },
        { kind: 'ellipsoid', ramp: GOLD, c: [head[0] + 2.8, head[1] + 1.8 + o.jaw, head[2] + 0.5], r: [2.2, 1.0, 1.5] },
        // Swept golden horns
        { kind: 'capsule', ramp: GOLD, a: [head[0] - 1.0, head[1] - 2.0, head[2] + 0.5], b: [head[0] - 6.0, head[1] - 5.2, head[2] + 0.2], ra: 1.3, rb: 0.6 },
        { kind: 'dot', key: 'o', p: [head[0] + 1.6, head[1] - 0.6, head[2] + 3.6], r: 0.9 },
        // Front claws
        { kind: 'capsule', ramp: SCALE, a: [o.x + 3.5, y - 1.0, 3.0], b: [o.x + 8.5, y + 3.0, 3.6], ra: 1.8, rb: 1.3 },
      ];
      if (o.breath && o.breath > 0) {
        const bx = head[0] + 5.2;
        const by = head[1] + 1.2;
        prims.push(
          { kind: 'blade', ramp: FIRE, a: [bx, by, 7.0], b: [Math.min(38.8, bx + 11.5 * o.breath), by + 3.2, 7.5], w0: 1.5, w1: 4.5 * o.breath, outline: false },
        );
      }
      return prims;
    };
    if (clip === 'idle') return IDLE_BOB.map((b, i) => pose({ x: 17.0, y: 27.5 + b, wingLift: i === 2 ? 1.8 : 0, lf: 13.0, rf: 23.0, jaw: 0.2 }));
    if (clip === 'move') return [
      pose({ x: 17.5, y: 27.8, wingLift: 2.2, lf: 11.0, rf: 25.5, jaw: 0.4 }),
      pose({ x: 17.5, y: 26.6, wingLift: 0.5, lf: 15.5, rf: 20.5, jaw: 0.3 }),
      pose({ x: 17.5, y: 27.8, wingLift: 2.2, lf: 24.5, rf: 11.5, jaw: 0.4 }),
      pose({ x: 17.5, y: 26.6, wingLift: 0.5, lf: 20.0, rf: 16.0, jaw: 0.3 }),
    ];
    if (clip === 'cast') return [
      pose({ x: 14.5, y: 27.2, wingLift: 3.5, lf: 11.5, rf: 21.5, jaw: 1.2, breath: 0.3 }),
      pose({ x: 16.5, y: 27.0, wingLift: 2.5, lf: 12.5, rf: 23.5, jaw: 1.8, breath: 0.75 }),
      pose({ x: 18.0, y: 27.4, wingLift: 4.0, lf: 13.0, rf: 25.0, jaw: 2.2, breath: 1.1 }),
      pose({ x: 17.2, y: 27.6, wingLift: 1.5, lf: 13.0, rf: 23.5, jaw: 0.8, breath: 0.45 }),
    ];
    if (clip === 'hurt') return [
      pose({ x: 14.5, y: 28.0, wingLift: -1.5, lf: 11.5, rf: 21.0, jaw: 1.2 }),
      pose({ x: 16.0, y: 27.6, wingLift: -0.5, lf: 12.5, rf: 22.0, jaw: 0.6 }),
    ];
    return [
      pose({ x: 17.0, y: 33.0, wingLift: -2.5, lf: 12.0, rf: 23.0, jaw: 1.0 }),
      pose({ x: 17, y: 42, wingLift: 0, lf: 10, rf: 14, jaw: 0, prone: true }),
    ];
  },
};

// ── 9. GIANT ('giant'): towering frost-stone hill giant with spiked war-club ──
const GIANT_SPEC: EnemySpec = {
  type: 'giant',
  icon: 'giant',
  attackClip: 'cleave',
  groundWidth: 30,
  palette: {
    ...INK,
    ...rampPal('abcd', ['#28364a', '#4a6280', '#7999bd', '#b8d4f2']), // frost-giant skin
    ...rampPal('efgh', ['#2e221b', '#574133', '#876852', '#bda088']), // fur pauldrons & kilt
    ...rampPal('ijkl', ['#332014', '#633f26', '#99643c', '#cf9665']), // heavy timber club
    ...rampPal('mnop', ['#577894', '#8eb8db', '#c7e5ff', '#ffffff']), // frost spikes & smash arc
  },
  buildClip(clip) {
    const SKIN = R('abcd');
    const FUR = R('efgh');
    const CLUB = R('ijkl');
    const ICE = R('mnop');
    const pose = (o: {
      cx: number; cy: number; lf: number; rf: number;
      rHand: Vec3; clubTip: Vec3; arc?: boolean; trail?: boolean; prone?: boolean; holdClubY?: boolean;
    }): Prim[] => {
      if (o.prone) {
        return [
          { kind: 'ellipsoid', ramp: SKIN, c: [17, 41.2, 1.2], r: [8.8, 4.2, 4.2] },
          { kind: 'ellipsoid', ramp: FUR, c: [14, 41.6, 2.0], r: [4.5, 3.6, 3.4] },
          { kind: 'ellipsoid', ramp: SKIN, c: [28.0, 41.5, 2.2], r: [3.6, 3.2, 3.2] },
          { kind: 'capsule', ramp: CLUB, a: [24, 43.8, 3.2], b: [36.5, 44.4, 3.4], ra: 1.4, rb: 2.4 },
        ];
      }
      const cy = o.cy - 1.0;
      const rHand: Vec3 = [o.rHand[0], o.rHand[1] - 1.0, o.rHand[2]];
      const clubTip: Vec3 = [o.clubTip[0], o.holdClubY ? o.clubTip[1] : o.clubTip[1] - 1.0, o.clubTip[2]];
      const head: Vec3 = [o.cx + 1.2, cy - 9.8, 1.6];
      const prims: Prim[] = [
        // Heavy legs & fur boots (lifted 1.0px so sole outline fits on row 47)
        { kind: 'capsule', ramp: SKIN, a: [o.cx - 2.6, cy + 7.2, -2.0], b: [o.lf, 44.8, -2.0], ra: 3.3, rb: 2.6 },
        { kind: 'capsule', ramp: SKIN, a: [o.cx + 2.6, cy + 7.2, 2.0], b: [o.rf, 44.8, 2.0], ra: 3.4, rb: 2.7 },
        { kind: 'ellipsoid', ramp: FUR, c: [o.lf + 1.0, 44.2, -2.0], r: [3.4, 1.8, 2.2] },
        { kind: 'ellipsoid', ramp: FUR, c: [o.rf + 1.0, 44.2, 2.0], r: [3.5, 1.8, 2.3] },
        // Hulking barrel chest + fur kilt + shoulder fur mantle
        { kind: 'ellipsoid', ramp: SKIN, c: [o.cx, cy, 0.5], r: [7.6, 8.2, 5.8] },
        { kind: 'coat', ramp: FUR, top: [o.cx, cy + 4.5, 1.2], bot: [o.cx, Math.min(43.5, cy + 13.0), 1.2], wTop: 6.4, wBot: 7.2, depth: 3.2 },
        { kind: 'ellipsoid', ramp: FUR, c: [o.cx - 4.2, cy - 5.2, 2.8], r: [4.2, 3.2, 3.6] },
        { kind: 'ellipsoid', ramp: FUR, c: [o.cx + 4.0, cy - 5.2, -2.0], r: [3.6, 2.8, 3.2] },
        // Bearded giant head (reaches y ~ 9.5 -> outline at y=8, exact 12px standing cap!)
        { kind: 'ellipsoid', ramp: SKIN, c: head, r: [3.8, 3.8, 3.6] },
        { kind: 'ellipsoid', ramp: ICE, c: [head[0] + 1.4, head[1] + 2.4, head[2] + 1.6], r: [2.8, 2.4, 2.2] },
        { kind: 'dot', key: 'p', p: [head[0] + 2.2, head[1] - 0.6, head[2] + 3.8], r: 0.85 },
        // Arms & massive spiked war-club
        { kind: 'capsule', ramp: SKIN, a: [o.cx + 4.0, cy - 4.0, -2.2], b: [o.cx + 9.2, cy + 3.0, -2.2], ra: 2.5, rb: 2.1 },
        { kind: 'capsule', ramp: SKIN, a: [o.cx - 4.0, cy - 4.0, 3.0], b: rHand, ra: 2.7, rb: 2.2 },
        { kind: 'capsule', ramp: CLUB, a: rHand, b: clubTip, ra: 1.3, rb: 3.0 },
        { kind: 'dot', key: 'o', p: [clubTip[0] + 0.6, clubTip[1] - 1.2, clubTip[2] + 2.6], r: 1.1 },
      ];
      if (o.arc) prims.push({ kind: 'arc', ramp: ICE, cx: 21, cy: 25, cz: 8.5, rOuter: 18.0, rInner: 11.2, a0: -1.35, a1: 1.0 });
      else if (o.trail) prims.push({ kind: 'arc', ramp: ICE, cx: 21, cy: 26, cz: 8.5, rOuter: 17.0, rInner: 14.0, a0: 0.0, a1: 1.0 });
      return prims;
    };
    if (clip === 'idle') return IDLE_BOB.map(b => pose({ cx: 17.0, cy: 24.8 + b, lf: 11.5, rf: 22.5, rHand: [20.5, 31.5 + b, 4.8], clubTip: [32.5, 38.5 + b, 5.5] }));
    if (clip === 'move') return [
      pose({ cx: 17.5, cy: 25.4, lf: 9.5, rf: 25.0, rHand: [17.5, 32.5, 4.8], clubTip: [29.0, 39.8, 5.5] }),
      pose({ cx: 17.5, cy: 24.2, lf: 15.0, rf: 20.0, rHand: [20.5, 31.5, 4.8], clubTip: [32.0, 38.5, 5.5] }),
      pose({ cx: 17.5, cy: 25.4, lf: 24.5, rf: 10.5, rHand: [23.5, 30.5, 4.8], clubTip: [34.5, 37.2, 5.5] }),
      pose({ cx: 17.5, cy: 24.2, lf: 19.5, rf: 15.5, rHand: [20.5, 31.5, 4.8], clubTip: [32.0, 38.5, 5.5] }),
    ];
    if (clip === 'cleave') return [
      pose({ cx: 15.0, cy: 24.6, lf: 10.5, rf: 21.5, rHand: [14.5, 17.5, 5.0], clubTip: [10.0, 4.5, 5.6] }),
      pose({ cx: 17.0, cy: 24.2, lf: 11.5, rf: 23.5, rHand: [22.0, 16.0, 5.2], clubTip: [29.5, 4.5, 5.8], holdClubY: true }),
      pose({ cx: 19.5, cy: 26.8, lf: 11.0, rf: 26.5, rHand: [26.0, 32.5, 5.4], clubTip: [35.0, 42.5, 6.0], arc: true }),
      pose({ cx: 19.0, cy: 27.0, lf: 11.5, rf: 25.8, rHand: [24.8, 34.5, 5.2], clubTip: [34.2, 43.2, 5.8], trail: true }),
      pose({ cx: 17.5, cy: 25.4, lf: 11.5, rf: 23.0, rHand: [21.5, 32.5, 5.0], clubTip: [33.0, 39.5, 5.5] }),
    ];
    if (clip === 'hurt') return [
      pose({ cx: 14.5, cy: 25.4, lf: 10.0, rf: 20.5, rHand: [17.5, 29.0, 4.8], clubTip: [28.0, 35.5, 5.4] }),
      pose({ cx: 16.0, cy: 25.0, lf: 11.0, rf: 21.5, rHand: [19.2, 30.5, 4.8], clubTip: [30.5, 37.2, 5.4] }),
    ];
    return [
      pose({ cx: 17.0, cy: 30.5, lf: 10.5, rf: 23.5, rHand: [21.5, 39.5, 4.8], clubTip: [33.5, 43.8, 5.2] }),
      pose({ cx: 18, cy: 42, lf: 10, rf: 14, rHand: [24, 44, 3], clubTip: [36, 45, 3], prone: true }),
    ];
  },
};

// ── 10. PLANT ('vine'): thorny briar treant with magenta blossom & vine whip ──
const PLANT_SPEC: EnemySpec = {
  type: 'plant',
  icon: 'vine',
  attackClip: 'slash',
  groundWidth: 26,
  palette: {
    ...INK,
    ...rampPal('abcd', ['#261b12', '#4d3724', '#7a583a', '#ad835c']), // gnarled bark
    ...rampPal('efgh', ['#12361c', '#246b34', '#40a852', '#8ce884']), // emerald briar & leaves
    ...rampPal('mnop', ['#6e1345', '#bd2674', '#ff61b0', '#ffd1eb']), // glowing magenta blossom
  },
  buildClip(clip) {
    const BARK = R('abcd');
    const LEAF = R('efgh');
    const BLOOM = R('mnop');
    const pose = (o: { x: number; y: number; sway: number; whipTip: Vec3; arc?: boolean; prone?: boolean }): Prim[] => {
      if (o.prone) {
        return [
          { kind: 'capsule', ramp: BARK, a: [6, 44.5, 1], b: [26, 43.5, 1.5], ra: 3.0, rb: 2.8 },
          { kind: 'ellipsoid', ramp: LEAF, c: [26, 41.5, 2.2], r: [5.5, 3.0, 3.0] },
          { kind: 'ellipsoid', ramp: BLOOM, c: [30, 42.8, 3.0], r: [2.4, 2.0, 2.0], emissive: true },
        ];
      }
      const y = o.y - 1.0;
      const whipTip: Vec3 = [o.whipTip[0], o.whipTip[1] - 1.0, o.whipTip[2]];
      const prims: Prim[] = [
        // Twisted root legs (lifted 1.0px so sole outline fits on row 47)
        { kind: 'capsule', ramp: BARK, a: [o.x - 1.5, y + 7.5, -1.5], b: [o.x - 7.0 - o.sway, 45.0, -1.5], ra: 2.4, rb: 1.4 },
        { kind: 'capsule', ramp: BARK, a: [o.x + 1.0, y + 8.0, 0.5], b: [o.x - 0.5, 45.2, 0.5], ra: 2.4, rb: 1.5 },
        { kind: 'capsule', ramp: BARK, a: [o.x + 2.5, y + 7.5, 1.8], b: [o.x + 6.5 + o.sway, 45.0, 1.8], ra: 2.3, rb: 1.4 },
        // Gnarled trunk + leaf canopy crown
        { kind: 'capsule', ramp: BARK, a: [o.x, y + 8.0, 0.2], b: [o.x + o.sway, y - 5.0, 0.5], ra: 4.4, rb: 3.8 },
        { kind: 'ellipsoid', ramp: LEAF, c: [o.x - 2.0 + o.sway, y - 8.5, 1.0], r: [6.4, 5.2, 4.8] },
        { kind: 'ellipsoid', ramp: LEAF, c: [o.x + 3.2 + o.sway, y - 6.8, 1.4], r: [4.8, 4.4, 4.2] },
        // Glowing magenta carnivorous blossom head & eyes
        { kind: 'ellipsoid', ramp: BLOOM, c: [o.x + 3.5 + o.sway, y - 5.2, 3.2], r: [3.2, 3.2, 2.8], emissive: true },
        { kind: 'dot', key: 'k', p: [o.x + 4.4 + o.sway, y - 5.2, 6.2], r: 1.2 },
        // Thorny vine whip arm
        { kind: 'capsule', ramp: LEAF, a: [o.x + 1.5 + o.sway, y - 1.0, 2.5], b: [(o.x + whipTip[0]) * 0.52, (y + whipTip[1]) * 0.5 + 3.0, 3.2], ra: 1.7, rb: 1.3 },
        { kind: 'capsule', ramp: LEAF, a: [(o.x + whipTip[0]) * 0.52, (y + whipTip[1]) * 0.5 + 3.0, 3.2], b: whipTip, ra: 1.3, rb: 0.9 },
      ];
      if (o.arc) prims.push({ kind: 'arc', ramp: LEAF, cx: 21, cy: 25, cz: 7.5, rOuter: 17.5, rInner: 11.8, a0: -1.1, a1: 0.95 });
      return prims;
    };
    if (clip === 'idle') return IDLE_BOB.map((b, i) => pose({ x: 17.5, y: 27.0 + b, sway: (i - 1.5) * 0.5, whipTip: [32.0, 28.0 + b * 2, 4.0] }));
    if (clip === 'move') return [
      pose({ x: 18, y: 27.4, sway: 1.8, whipTip: [31.5, 29.0, 4.0] }),
      pose({ x: 18, y: 26.2, sway: 0.2, whipTip: [32.0, 27.0, 4.0] }),
      pose({ x: 18, y: 27.4, sway: -1.6, whipTip: [33.5, 28.5, 4.0] }),
      pose({ x: 18, y: 26.2, sway: 0.2, whipTip: [32.0, 27.0, 4.0] }),
    ];
    if (clip === 'slash') return [
      pose({ x: 15.5, y: 27.5, sway: -2.0, whipTip: [10.0, 8.0, 4.5] }),
      pose({ x: 18.0, y: 26.5, sway: 1.0, whipTip: [26.0, 4.5, 5.0] }),
      pose({ x: 20.0, y: 27.8, sway: 2.8, whipTip: [37.5, 36.0, 5.4], arc: true }),
      pose({ x: 19.0, y: 27.5, sway: 1.8, whipTip: [35.5, 39.5, 5.0] }),
      pose({ x: 17.8, y: 27.0, sway: 0.5, whipTip: [32.5, 29.5, 4.2] }),
    ];
    if (clip === 'hurt') return [
      pose({ x: 15.0, y: 27.8, sway: -2.2, whipTip: [27.0, 24.0, 4.0] }),
      pose({ x: 16.5, y: 27.2, sway: -0.8, whipTip: [30.0, 26.5, 4.0] }),
    ];
    return [
      pose({ x: 17.5, y: 33.5, sway: 1.5, whipTip: [33.0, 43.0, 4.0] }),
      pose({ x: 18, y: 42, sway: 0, whipTip: [34, 44, 3], prone: true }),
    ];
  },
};

// ── 11. ELEMENTAL ('vortex'): swirling arcane storm-shard vortex ────────────
const ELEMENTAL_SPEC: EnemySpec = {
  type: 'elemental',
  icon: 'vortex',
  attackClip: 'cast',
  groundWidth: 22,
  palette: {
    ...INK,
    ...rampPal('abcd', ['#162c54', '#2a5ca8', '#4fa3f7', '#b5e3ff']), // storm cyclone body
    ...rampPal('efgh', ['#2c1c5c', '#5a38b8', '#966bff', '#e0ccff']), // orbiting arcane shards
    ...rampPal('mnop', ['#308cc9', '#61e2ff', '#c9f8ff', '#ffffff']), // lightning core & bolts
  },
  buildClip(clip) {
    const STORM = R('abcd');
    const SHARD = R('efgh');
    const BOLT = R('mnop');
    const pose = (o: { x: number; y: number; phase: number; bolt?: number; prone?: boolean }): Prim[] => {
      if (o.prone) {
        return [
          { kind: 'ellipsoid', ramp: STORM, c: [19.5, 44.5, 1.0], r: [9.5, 2.2, 2.2] },
          { kind: 'ellipsoid', ramp: SHARD, c: [14, 43.5, 2.0], r: [2.5, 1.8, 1.8] },
          { kind: 'ellipsoid', ramp: SHARD, c: [25, 43.8, 2.2], r: [2.4, 1.6, 1.6] },
          { kind: 'dot', key: 'o', p: [20, 43.5, 4.0], r: 1.2 },
        ];
      }
      const p = o.phase;
      const sx1 = o.x + Math.cos(p) * 10.5;
      const sy1 = o.y - 3 + Math.sin(p) * 3.2;
      const sx2 = o.x + Math.cos(p + 2.1) * 10.5;
      const sy2 = o.y - 3 + Math.sin(p + 2.1) * 3.2;
      const sx3 = o.x + Math.cos(p + 4.2) * 9.5;
      const sy3 = o.y + 4 + Math.sin(p + 4.2) * 2.6;
      const prims: Prim[] = [
        // Swirling tapered funnel rings from base to wide shoulders
        { kind: 'capsule', ramp: STORM, a: [o.x, o.y + 15.0, 0], b: [o.x, o.y - 7.0, 0.5], ra: 1.8, rb: 6.8 },
        { kind: 'ring', ramp: STORM, c: [o.x, o.y + 9.0, 1.5], rx: 4.5, ry: 2.0, tube: 1.4 },
        { kind: 'ring', ramp: STORM, c: [o.x, o.y + 2.5, 2.0], rx: 7.5, ry: 2.6, tube: 1.6 },
        { kind: 'ring', ramp: BOLT, c: [o.x, o.y - 4.0, 2.5], rx: 9.2, ry: 3.0, tube: 1.5, emissive: true },
        // Radiant storm core head & lightning eyes
        { kind: 'ellipsoid', ramp: BOLT, c: [o.x + 0.5, o.y - 8.2, 3.0], r: [4.2, 4.4, 4.0], emissive: true },
        { kind: 'dot', key: 'k', p: [o.x + 2.2, o.y - 8.4, 7.2], r: 1.0 },
        // Orbiting arcane crystal shards
        { kind: 'ellipsoid', ramp: SHARD, c: [sx1, sy1, Math.sin(p) * 4 + 2], r: [2.2, 3.4, 2.2] },
        { kind: 'ellipsoid', ramp: SHARD, c: [sx2, sy2, Math.sin(p + 2.1) * 4 + 2], r: [2.0, 3.0, 2.0] },
        { kind: 'ellipsoid', ramp: SHARD, c: [sx3, sy3, Math.sin(p + 4.2) * 3 + 1], r: [1.8, 2.5, 1.8] },
      ];
      if (o.bolt && o.bolt > 0) {
        prims.push(
          { kind: 'blade', ramp: BOLT, a: [o.x + 4, o.y - 5, 7.5], b: [o.x + 12 * o.bolt, o.y - 9, 7.8], w0: 1.8, w1: 1.2, outline: false },
          { kind: 'blade', ramp: BOLT, a: [o.x + 12 * o.bolt, o.y - 9, 7.8], b: [Math.min(38.5, o.x + 18 * o.bolt), o.y - 2, 8.0], w0: 1.5, w1: 0.7, outline: false },
        );
      }
      return prims;
    };
    if (clip === 'idle') return [0, 1.57, 3.14, 4.71].map((ph, i) => pose({ x: 18.5, y: 26.5 + IDLE_BOB[i]!, phase: ph }));
    if (clip === 'move') return [0.4, 2.0, 3.5, 5.1].map((ph, i) => pose({ x: 19.5, y: 26.0 + (i % 2 === 0 ? -0.8 : 0.4), phase: ph }));
    if (clip === 'cast') return [
      pose({ x: 16.5, y: 26.0, phase: 0.2, bolt: 0.35 }),
      pose({ x: 18.0, y: 24.5, phase: 1.8, bolt: 0.75 }),
      pose({ x: 19.5, y: 24.5, phase: 3.4, bolt: 1.1 }),
      pose({ x: 18.8, y: 26.0, phase: 4.9, bolt: 0.45 }),
    ];
    if (clip === 'hurt') return [
      pose({ x: 15.5, y: 27.0, phase: 1.1 }),
      pose({ x: 17.0, y: 26.5, phase: 2.2 }),
    ];
    return [
      pose({ x: 18.5, y: 30.5, phase: 0.5 }),
      pose({ x: 19.5, y: 43, phase: 0, prone: true }),
    ];
  },
};

// ── 12. FEY ('butterfly'): iridescent moth/butterfly fey spellcaster ────────
const FEY_SPEC: EnemySpec = {
  type: 'fey',
  icon: 'butterfly',
  attackClip: 'cast',
  groundWidth: 18,
  palette: {
    ...INK,
    ...rampPal('abcd', ['#3d195e', '#7834b8', '#ba6eff', '#edd1ff']), // violet iridescent wings
    ...rampPal('efgh', ['#694712', '#b88221', '#ffc94d', '#fff4b8']), // golden wing veins & starlight
    ...rampPal('ijkl', ['#4d3852', '#8a6c91', '#c7a8cc', '#f5e6f7']), // pale fey body
  },
  buildClip(clip) {
    const WING = R('abcd');
    const GOLD = R('efgh');
    const BODY = R('ijkl');
    const pose = (o: { x: number; y: number; flap: number; burst?: number; prone?: boolean }): Prim[] => {
      if (o.prone) {
        return [
          { kind: 'wing', ramp: WING, root: [19, 44, 1], tip: [9, 39, 1.5], bot: [16, 46, 1] },
          { kind: 'wing', ramp: WING, root: [21, 44, 1], tip: [31, 40, 1.5], bot: [25, 46, 1] },
          { kind: 'ellipsoid', ramp: BODY, c: [20, 44.2, 2.4], r: [3.2, 2.0, 2.0] },
        ];
      }
      const f = o.flap;
      const prims: Prim[] = [
        // Upper & lower butterfly wings (vivid silhouette, strictly inside 40x48 & 12px standing cap)
        { kind: 'wing', ramp: WING, root: [o.x - 1.0, o.y - 1.5, -1.5], tip: [Math.max(3.5, o.x - 13.0 + f), Math.max(10.5, o.y - 12.0 + f * 0.7), -2.0], bot: [Math.max(6.0, o.x - 9.5 + f * 0.5), o.y + 3.0, -1.5] },
        { kind: 'wing', ramp: GOLD, root: [o.x - 1.0, o.y - 1.5, -1.0], tip: [Math.max(5.5, o.x - 10.2 + f), Math.max(12.5, o.y - 9.2 + f * 0.7), -1.4], bot: [Math.max(7.5, o.x - 7.8 + f * 0.5), o.y + 1.2, -1.0] },
        { kind: 'wing', ramp: WING, root: [o.x - 1.0, o.y + 1.5, -1.4], tip: [Math.max(5.5, o.x - 10.5 + f * 0.6), o.y + 10.5, -1.6], bot: [o.x - 3.5, o.y + 11.5, -1.2] },
        // Slender hovering fey figure
        { kind: 'capsule', ramp: WING, a: [o.x, o.y + 3.0, 0.5], b: [o.x - 1.2, o.y + 13.5, 0.2], ra: 2.5, rb: 1.4 },
        { kind: 'ellipsoid', ramp: BODY, c: [o.x + 0.5, o.y - 1.0, 1.2], r: [2.8, 4.4, 2.6] },
        { kind: 'ellipsoid', ramp: BODY, c: [o.x + 1.2, o.y - 7.5, 1.8], r: [3.0, 3.0, 3.0] },
        // Curved glowing antennae
        { kind: 'capsule', ramp: GOLD, a: [o.x + 1.0, o.y - 10.0, 2.0], b: [o.x + 3.8, o.y - 13.5, 2.2], ra: 0.7, rb: 0.5, emissive: true },
        { kind: 'dot', key: 'g', p: [o.x + 2.8, o.y - 7.5, 5.0], r: 0.8 },
        // Outstretched wand/hand
        { kind: 'capsule', ramp: BODY, a: [o.x + 2.0, o.y - 2.0, 2.2], b: [o.x + 8.0, o.y - 1.0, 2.8], ra: 1.1, rb: 0.9 },
        { kind: 'dot', key: 'h', p: [o.x + 9.0, o.y - 1.2, 4.5], r: 1.4 },
      ];
      if (o.burst && o.burst > 0) {
        prims.push(
          { kind: 'ring', ramp: GOLD, c: [o.x + 11.0, o.y - 1.5, 7.0], rx: 4.0 * o.burst, ry: 4.5 * o.burst, tube: 1.3, emissive: true, outline: false },
          { kind: 'dot', key: 'h', p: [o.x + 11.0, o.y - 1.5, 7.8], r: 2.0 * o.burst },
        );
      }
      return prims;
    };
    if (clip === 'idle') return [0, 3.2, 5.0, 2.2].map((fl, i) => pose({ x: 20.5, y: 26.0 + IDLE_BOB[i]! * 1.4, flap: fl }));
    if (clip === 'move') return [0, 4.5, 1.5, 5.0].map((fl, i) => pose({ x: 21.5, y: 25.0 + (i % 2 === 0 ? -1.4 : 0.6), flap: fl }));
    if (clip === 'cast') return [
      pose({ x: 18.5, y: 26.2, flap: 4.5, burst: 0.4 }),
      pose({ x: 20.0, y: 24.5, flap: 1.0, burst: 0.85 }),
      pose({ x: 21.5, y: 24.2, flap: 0.0, burst: 1.35 }),
      pose({ x: 20.8, y: 25.5, flap: 3.0, burst: 0.55 }),
    ];
    if (clip === 'hurt') return [
      pose({ x: 17.5, y: 26.8, flap: 5.5 }),
      pose({ x: 19.0, y: 26.2, flap: 3.0 }),
    ];
    return [
      pose({ x: 20.0, y: 32.5, flap: 4.0 }),
      pose({ x: 20, y: 43, flap: 0, prone: true }),
    ];
  },
};

// ── 13. AQUATIC ('fish'): deep-sea fin-crested tide-stalker with coral trident ──
const AQUATIC_SPEC: EnemySpec = {
  type: 'aquatic',
  icon: 'fish',
  attackClip: 'thrust',
  groundWidth: 23,
  palette: {
    ...INK,
    ...rampPal('abcd', ['#0c2b3b', '#17546e', '#288ca8', '#6ce0f5']), // abyssal teal scales
    ...rampPal('efgh', ['#11423e', '#1f7a6d', '#3dc7ad', '#9effe8']), // luminous fins & gills
    ...rampPal('mnop', ['#6e2230', '#bd3c4f', '#ff737d', '#ffd4d9']), // coral trident
  },
  buildClip(clip) {
    const SCALE = R('abcd');
    const FIN = R('efgh');
    const CORAL = R('mnop');
    const pose = (o: {
      hx: number; hy: number; lean: number; lf: number; rf: number;
      rHand: Vec3; tip: Vec3; thrust?: boolean; collapse?: number; prone?: boolean;
    }): Prim[] => {
      if (o.prone) {
        return [
          { kind: 'capsule', ramp: SCALE, a: [6, 44.5, 0.8], b: [25, 42.5, 1.5], ra: 2.5, rb: 3.0 },
          { kind: 'wing', ramp: FIN, root: [16, 41.5, 1.5], tip: [12, 37.0, 1.5], bot: [23, 41.0, 1.5] },
          { kind: 'ellipsoid', ramp: SCALE, c: [28.5, 43.0, 2.2], r: [3.4, 2.5, 2.6] },
          { kind: 'capsule', ramp: CORAL, a: [18, 45.4, 3.2], b: [36.5, 45.8, 3.4], ra: 0.9, rb: 0.9 },
        ];
      }
      const lift = -1.0;
      const d = o.collapse ?? 0;
      const hip: Vec3 = [o.hx, o.hy + d + lift, 0];
      const sh: Vec3 = [o.hx + o.lean, o.hy - 9.8 + d * 0.85 + lift, 0.4];
      const head: Vec3 = [sh[0] + 1.8, sh[1] - 4.6, 1.0];
      const rHand: Vec3 = [o.rHand[0], o.rHand[1] + lift, o.rHand[2]];
      const tip: Vec3 = [o.tip[0], o.tip[1] + lift, o.tip[2]];
      const dir = vNorm(vSub(tip, rHand));
      const px = -dir[1];
      const py = dir[0];
      const forkBase: Vec3 = [tip[0] - dir[0] * 4.5, tip[1] - dir[1] * 4.5, tip[2]];
      const prims: Prim[] = [
        // Finned tail behind
        { kind: 'capsule', ramp: SCALE, a: [hip[0] - 2.0, hip[1] + 1.0, -1.2], b: [hip[0] - 9.0, hip[1] + 5.0, -1.5], ra: 2.0, rb: 1.0 },
        { kind: 'wing', ramp: FIN, root: [hip[0] - 8.5, hip[1] + 4.5, -1.4], tip: [Math.max(3.0, hip[0] - 13.0), hip[1] + 1.5, -1.4], bot: [Math.max(3.5, hip[0] - 12.5), hip[1] + 8.5, -1.4] },
        // Legs & webbed feet (lifted 1.0px so sole outline fits on row 47)
        { kind: 'capsule', ramp: SCALE, a: [hip[0] - 1.5, hip[1], -1.5], b: [o.lf, 45.0, -1.5], ra: 2.2, rb: 1.6 },
        { kind: 'capsule', ramp: SCALE, a: [hip[0] + 1.5, hip[1], 1.5], b: [o.rf, 45.0, 1.5], ra: 2.3, rb: 1.7 },
        // Scaled torso & dorsal fin crest
        { kind: 'ellipsoid', ramp: SCALE, c: [sh[0], sh[1] + 4.5, 0.5], r: [4.6, 6.2, 3.8] },
        { kind: 'wing', ramp: FIN, root: [head[0] - 1.5, head[1] - 2.5, 0.2], tip: [head[0] - 7.5, head[1] - 5.2, 0.0], bot: [sh[0] - 4.2, sh[1] + 2.5, 0.0] },
        // Fish-warrior head & luminous eye
        { kind: 'ellipsoid', ramp: SCALE, c: head, r: [3.8, 3.3, 3.4] },
        { kind: 'ellipsoid', ramp: SCALE, c: [head[0] + 2.8, head[1] + 0.6, head[2] + 0.6], r: [2.2, 1.7, 1.8] },
        { kind: 'dot', key: 'h', p: [head[0] + 2.0, head[1] - 0.6, head[2] + 3.8], r: 0.9 },
        // Arm & 3-pronged coral trident
        { kind: 'capsule', ramp: SCALE, a: [sh[0] - 2.0, sh[1] + 0.8, 2.4], b: rHand, ra: 1.7, rb: 1.4 },
        { kind: 'capsule', ramp: CORAL, a: [rHand[0] - dir[0] * 6, rHand[1] - dir[1] * 6, rHand[2]], b: tip, ra: 0.9, rb: 0.9 },
        { kind: 'capsule', ramp: CORAL, a: [forkBase[0] - px * 2.6, forkBase[1] - py * 2.6, forkBase[2] + 0.4], b: [tip[0] - px * 2.6, tip[1] - py * 2.6, tip[2] + 0.4], ra: 0.8, rb: 0.6 },
        { kind: 'capsule', ramp: CORAL, a: [forkBase[0] + px * 2.6, forkBase[1] + py * 2.6, forkBase[2] + 0.4], b: [tip[0] + px * 2.6, tip[1] + py * 2.6, tip[2] + 0.4], ra: 0.8, rb: 0.6 },
      ];
      if (o.thrust) {
        prims.push({ kind: 'blade', ramp: FIN, a: [forkBase[0], forkBase[1], 7.0], b: [38.8, tip[1], 7.5], w0: 3.2, w1: 0.8, outline: false });
      }
      return prims;
    };
    if (clip === 'idle') return IDLE_BOB.map(b => pose({ hx: 17.5, hy: 34.0 + b, lean: 1.0, lf: 13.0, rf: 22.5, rHand: [20.5, 31.0 + b, 4.2], tip: [34.5, 25.0 + b, 4.6] }));
    if (clip === 'move') return [
      pose({ hx: 18, hy: 34.4, lean: 2.2, lf: 11.5, rf: 25.0, rHand: [18.0, 31.5, 4.2], tip: [32.0, 26.5, 4.6] }),
      pose({ hx: 18, hy: 33.2, lean: 1.4, lf: 16.5, rf: 20.5, rHand: [20.5, 30.8, 4.2], tip: [34.5, 25.2, 4.6] }),
      pose({ hx: 18, hy: 34.4, lean: 2.2, lf: 24.5, rf: 12.0, rHand: [23.0, 30.0, 4.2], tip: [36.5, 25.5, 4.6] }),
      pose({ hx: 18, hy: 33.2, lean: 1.4, lf: 20.0, rf: 16.5, rHand: [20.5, 30.8, 4.2], tip: [34.5, 25.2, 4.6] }),
    ];
    if (clip === 'thrust') return [
      pose({ hx: 14.5, hy: 34.4, lean: -1.0, lf: 11.0, rf: 20.5, rHand: [13.5, 29.5, 4.5], tip: [26.5, 28.5, 4.8] }),
      pose({ hx: 18.0, hy: 34.0, lean: 2.0, lf: 12.5, rf: 24.5, rHand: [20.5, 28.8, 4.8], tip: [34.5, 28.2, 5.2] }),
      pose({ hx: 20.0, hy: 34.6, lean: 3.4, lf: 12.5, rf: 27.0, rHand: [25.0, 28.5, 5.0], tip: [37.5, 28.5, 5.5], thrust: true }),
      pose({ hx: 19.0, hy: 34.4, lean: 2.2, lf: 13.0, rf: 25.0, rHand: [22.5, 29.5, 4.6], tip: [35.5, 27.5, 5.0] }),
      pose({ hx: 17.8, hy: 34.0, lean: 1.2, lf: 13.0, rf: 23.0, rHand: [20.5, 30.8, 4.2], tip: [34.5, 25.5, 4.6] }),
    ];
    if (clip === 'hurt') return [
      pose({ hx: 15.0, hy: 34.8, lean: -1.8, lf: 11.5, rf: 20.0, rHand: [17.5, 29.0, 4.2], tip: [30.0, 21.5, 4.5] }),
      pose({ hx: 16.5, hy: 34.4, lean: -0.5, lf: 12.5, rf: 21.5, rHand: [19.2, 30.2, 4.2], tip: [32.5, 23.5, 4.5] }),
    ];
    return [
      pose({ hx: 17.5, hy: 34.5, lean: 2.0, lf: 12.5, rf: 23.0, rHand: [21.5, 39.5, 4.2], tip: [35.5, 43.5, 4.5], collapse: 5.5 }),
      pose({ hx: 18, hy: 42, lean: 0, lf: 10, rf: 14, rHand: [24, 45, 3], tip: [36, 46, 3], prone: true }),
    ];
  },
};

// ── 14. ABERRATION ('tentacle'): floating void-eye horror with writhing tentacles ──
const ABERRATION_SPEC: EnemySpec = {
  type: 'aberration',
  icon: 'tentacle',
  attackClip: 'cast',
  groundWidth: 26,
  palette: {
    ...INK,
    ...rampPal('abcd', ['#281238', '#522270', '#873bb0', '#c978eb']), // eldritch violet flesh
    ...rampPal('efgh', ['#471128', '#8c2249', '#d64572', '#ff94b2']), // fleshy underside & suckers
    ...rampPal('mnop', ['#9e2424', '#ff4d5e', '#ffba52', '#fff7d6']), // central staring eye & beam
  },
  buildClip(clip) {
    const VOID = R('abcd');
    const FLESH = R('efgh');
    const EYE = R('mnop');
    const pose = (o: { x: number; y: number; wave: number; beam?: number; prone?: boolean }): Prim[] => {
      if (o.prone) {
        return [
          { kind: 'ellipsoid', ramp: VOID, c: [19, 43.0, 1.5], r: [8.8, 3.6, 3.6] },
          { kind: 'capsule', ramp: FLESH, a: [11, 44.5, 2.2], b: [4.5, 45.8, 2.2], ra: 1.5, rb: 0.9 },
          { kind: 'capsule', ramp: FLESH, a: [26, 44.5, 2.2], b: [34.5, 45.8, 2.2], ra: 1.5, rb: 0.9 },
          { kind: 'ellipsoid', ramp: EYE, c: [21, 42.5, 4.6], r: [2.8, 1.5, 1.5] },
        ];
      }
      const w = o.wave;
      const prims: Prim[] = [
        // 5 writhing tentacles reaching down toward the floor
        { kind: 'capsule', ramp: VOID, a: [o.x - 5.5, o.y + 4.0, -1.5], b: [o.x - 10.5 + w, 45.5, -1.5], ra: 2.0, rb: 1.0 },
        { kind: 'capsule', ramp: FLESH, a: [o.x - 2.5, o.y + 5.5, 1.5], b: [o.x - 5.0 - w, 46.0, 1.5], ra: 2.1, rb: 1.0 },
        { kind: 'capsule', ramp: VOID, a: [o.x + 1.0, o.y + 5.5, 2.2], b: [o.x + 1.5 + w, 46.2, 2.2], ra: 2.1, rb: 1.0 },
        { kind: 'capsule', ramp: FLESH, a: [o.x + 4.5, o.y + 4.5, 1.6], b: [o.x + 8.5 - w, 45.5, 1.6], ra: 2.0, rb: 1.0 },
        { kind: 'capsule', ramp: VOID, a: [o.x + 5.5, o.y + 1.5, -1.2], b: [o.x + 11.5, o.y + 5.5 + w, -1.0], ra: 1.8, rb: 0.9 },
        // Bulbous floating void-brain orb
        { kind: 'ellipsoid', ramp: VOID, c: [o.x, o.y, 0.8], r: [8.4, 7.6, 6.8] },
        // Top eye-stalks
        { kind: 'capsule', ramp: FLESH, a: [o.x - 3.5, o.y - 6.0, 0.5], b: [o.x - 6.5, o.y - 11.0 + w * 0.5, 0.5], ra: 1.3, rb: 0.9 },
        { kind: 'dot', key: 'o', p: [o.x - 6.5, o.y - 11.2 + w * 0.5, 2.2], r: 1.1 },
        { kind: 'capsule', ramp: FLESH, a: [o.x + 2.0, o.y - 6.5, 1.2], b: [o.x + 4.5, o.y - 11.2 - w * 0.5, 1.2], ra: 1.3, rb: 0.9 },
        { kind: 'dot', key: 'o', p: [o.x + 4.5, o.y - 11.4 - w * 0.5, 2.8], r: 1.1 },
        // Giant central staring eldritch eye
        { kind: 'ellipsoid', ramp: EYE, c: [o.x + 3.2, o.y - 0.5, 6.2], r: [3.8, 3.8, 2.2], emissive: true },
        { kind: 'ellipsoid', ramp: R('kkkk'), c: [o.x + 4.2, o.y - 0.5, 8.2], r: [1.1, 2.6, 1.2], outline: false },
      ];
      if (o.beam && o.beam > 0) {
        prims.push(
          { kind: 'ring', ramp: EYE, c: [o.x + 7.5, o.y - 0.5, 8.6], rx: 2.2 * o.beam, ry: 4.5 * o.beam, tube: 1.2, emissive: true, outline: false },
          { kind: 'blade', ramp: EYE, a: [o.x + 6.5, o.y - 0.5, 8.8], b: [Math.min(38.8, o.x + 17.5 * o.beam), o.y - 0.5, 9.0], w0: 1.6, w1: 3.0 * o.beam, outline: false },
        );
      }
      return prims;
    };
    if (clip === 'idle') return [0, 1.4, 0, -1.4].map((w, i) => pose({ x: 18.0, y: 24.5 + IDLE_BOB[i]!, wave: w }));
    if (clip === 'move') return [2.0, 0.4, -2.0, -0.4].map((w, i) => pose({ x: 18.8, y: 24.0 + (i % 2 === 0 ? -0.8 : 0.5), wave: w }));
    if (clip === 'cast') return [
      pose({ x: 16.0, y: 24.5, wave: -1.5, beam: 0.35 }),
      pose({ x: 17.5, y: 23.8, wave: 0.5, beam: 0.75 }),
      pose({ x: 19.0, y: 23.8, wave: 2.0, beam: 1.15 }),
      pose({ x: 18.2, y: 24.5, wave: 0.8, beam: 0.45 }),
    ];
    if (clip === 'hurt') return [
      pose({ x: 15.0, y: 25.2, wave: -2.2 }),
      pose({ x: 16.5, y: 24.8, wave: -0.8 }),
    ];
    return [
      pose({ x: 18.0, y: 31.5, wave: 1.0 }),
      pose({ x: 19, y: 43, wave: 0, prone: true }),
    ];
  },
};

// ── 15. OOZE ('slime'): glossy emerald-acid slime mound with suspended core ──
const OOZE_SPEC: EnemySpec = {
  type: 'ooze',
  icon: 'slime',
  attackClip: 'slash',
  groundWidth: 28,
  palette: {
    ...INK,
    ...rampPal('abcd', ['#0e3824', '#1d6e42', '#39bd68', '#8cff9e']), // emerald acid gel
    ...rampPal('efgh', ['#3d4a26', '#7fa82d', '#c7f24d', '#f5ffbd']), // bright toxic bubbles & sheen
    ...rampPal('ijkl', ['#2b2623', '#5c524a', '#9c8f82', '#ded5c8']), // suspended bone core inside
  },
  buildClip(clip) {
    const GEL = R('abcd');
    const GLOW = R('efgh');
    const BONE = R('ijkl');
    const pose = (o: { x: number; rx: number; ry: number; surge?: boolean; trail?: boolean; prone?: boolean }): Prim[] => {
      if (o.prone) {
        return [
          { kind: 'ellipsoid', ramp: GEL, c: [19.5, 44.5, 1.0], r: [13.0, 2.2, 2.5] },
          { kind: 'ellipsoid', ramp: GLOW, c: [17.0, 43.8, 2.5], r: [3.5, 1.0, 1.2], emissive: true, outline: false },
          { kind: 'ellipsoid', ramp: BONE, c: [22.0, 43.6, 2.2], r: [2.4, 1.4, 1.4] },
        ];
      }
      const cy = 45.5 - o.ry;
      const prims: Prim[] = [
        // Wide oozing base skirt (lifted 1.0px so sole outline fits on row 47)
        { kind: 'ellipsoid', ramp: GEL, c: [o.x, 43.0, 0.5], r: [o.rx + 2.2, 3.0, 4.0] },
        // Main bulbous gelatinous body
        { kind: 'ellipsoid', ramp: GEL, c: [o.x, cy + 1.5, 1.0], r: [o.rx, o.ry, 6.2] },
        // Suspended skull/core visible inside gel
        { kind: 'ellipsoid', ramp: BONE, c: [o.x - 1.0, cy + 2.5, 4.8], r: [3.2, 3.0, 2.4] },
        // Glossy specular highlights & rising acid bubbles
        { kind: 'ellipsoid', ramp: GLOW, c: [o.x + 2.5, cy - o.ry * 0.35, 6.4], r: [2.8, 1.8, 1.5], emissive: true, outline: false },
        { kind: 'dot', key: 'h', p: [o.x + 4.5, cy - 0.5, 7.2], r: 1.0 },
        { kind: 'ellipsoid', ramp: GEL, c: [o.x - o.rx * 0.55, cy - o.ry * 0.55, 2.5], r: [2.2, 2.2, 2.0] },
      ];
      if (o.surge) {
        prims.push(
          { kind: 'capsule', ramp: GEL, a: [o.x + 4, cy + 1, 3.5], b: [36.5, cy - 2, 4.5], ra: 3.6, rb: 2.2 },
          { kind: 'arc', ramp: GLOW, cx: 24, cy: cy + 1, cz: 7.5, rOuter: 14.5, rInner: 9.5, a0: -0.95, a1: 0.75 },
        );
      } else if (o.trail) {
        prims.push({ kind: 'capsule', ramp: GEL, a: [o.x + 4, cy + 2, 3.5], b: [33.5, cy + 3, 4.0], ra: 2.8, rb: 1.5 });
      }
      return prims;
    };
    if (clip === 'idle') return [
      pose({ x: 19.0, rx: 10.0, ry: 9.2 }),
      pose({ x: 19.0, rx: 10.6, ry: 8.4 }),
      pose({ x: 19.0, rx: 10.8, ry: 8.0 }),
      pose({ x: 19.0, rx: 10.3, ry: 8.7 }),
    ];
    if (clip === 'move') return [
      pose({ x: 18.0, rx: 11.4, ry: 7.5 }),
      pose({ x: 19.5, rx: 8.8, ry: 11.2 }),
      pose({ x: 21.0, rx: 11.4, ry: 7.6 }),
      pose({ x: 19.5, rx: 9.4, ry: 10.0 }),
    ];
    if (clip === 'slash') return [
      pose({ x: 15.5, rx: 11.5, ry: 7.2 }),
      pose({ x: 17.5, rx: 8.6, ry: 12.2 }),
      pose({ x: 20.5, rx: 10.5, ry: 9.2, surge: true }),
      pose({ x: 20.0, rx: 11.0, ry: 8.4, trail: true }),
      pose({ x: 19.0, rx: 10.2, ry: 9.0 }),
    ];
    if (clip === 'hurt') return [
      pose({ x: 16.0, rx: 8.2, ry: 11.5 }),
      pose({ x: 17.5, rx: 11.0, ry: 8.0 }),
    ];
    return [
      pose({ x: 19.0, rx: 12.2, ry: 5.2 }),
      pose({ x: 19.5, rx: 13, ry: 2.2, prone: true }),
    ];
  },
};

// ── 16. CELESTIAL ('halo'): radiant winged seraph sentinel with hovering halo & sun-spear ──
const CELESTIAL_SPEC: EnemySpec = {
  type: 'celestial',
  icon: 'halo',
  attackClip: 'thrust',
  groundWidth: 22,
  palette: {
    ...INK,
    ...rampPal('abcd', ['#4d4a59', '#8c889e', '#d2cfde', '#ffffff']), // white-ivory armor & feathered wings
    ...rampPal('efgh', ['#6e4810', '#ba821c', '#ffc94d', '#fff6bd']), // radiant gold halo & sun-spear
    ...rampPal('ijkl', ['#1c2d4d', '#33538c', '#5787d9', '#a6ccff']), // sapphire seraph sash
  },
  buildClip(clip) {
    const IVORY = R('abcd');
    const GOLD = R('efgh');
    const SASH = R('ijkl');
    const pose = (o: {
      hx: number; hy: number; wingLift: number; rHand: Vec3; tip: Vec3; thrust?: boolean; prone?: boolean;
    }): Prim[] => {
      if (o.prone) {
        return [
          { kind: 'wing', ramp: IVORY, root: [18, 43, 1.0], tip: [6, 37.5, 1.2], bot: [20, 45.5, 1.0] },
          { kind: 'capsule', ramp: IVORY, a: [9, 44.5, 1.5], b: [25, 42.5, 2.0], ra: 2.5, rb: 2.8 },
          { kind: 'ellipsoid', ramp: IVORY, c: [28.5, 42.8, 2.4], r: [3.0, 2.6, 2.6] },
          { kind: 'ring', ramp: GOLD, c: [32.5, 41.2, 3.0], rx: 2.8, ry: 1.4, tube: 0.8, emissive: true },
        ];
      }
      const sh: Vec3 = [o.hx, o.hy - 9.5, 0.5];
      const head: Vec3 = [sh[0] + 0.8, sh[1] - 4.8, 1.0];
      const prims: Prim[] = [
        // Feathered wings rising cleanly inside [2..38] and [10..46]
        { kind: 'wing', ramp: IVORY, root: [sh[0] - 1.5, sh[1] + 0.5, -2.0], tip: [Math.max(3.0, sh[0] - 13.5), Math.max(11.0, sh[1] - 9.0 - o.wingLift), -2.4], bot: [Math.max(5.5, sh[0] - 9.0), sh[1] + 9.0, -1.8] },
        { kind: 'wing', ramp: GOLD, root: [sh[0] - 1.5, sh[1] + 0.5, -1.5], tip: [Math.max(5.0, sh[0] - 10.5), Math.max(12.5, sh[1] - 6.5 - o.wingLift), -1.8], bot: [Math.max(7.0, sh[0] - 7.5), sh[1] + 6.5, -1.4] },
        // Flowing seraph robe & sapphire sash
        { kind: 'coat', ramp: IVORY, trimRamp: GOLD, top: [sh[0], sh[1] - 0.5, 0.8], bot: [o.hx - 1.2, Math.min(45.5, o.hy + 11.2), 0.6], wTop: 4.2, wBot: 5.8, depth: 2.6, trimBottom: true, trimCenter: true },
        { kind: 'capsule', ramp: SASH, a: [sh[0] - 2.6, sh[1] + 1.0, 3.0], b: [o.hx + 2.8, o.hy + 1.0, 3.2], ra: 1.2, rb: 1.2 },
        // Armored seraph head + hovering golden halo (sits cleanly at y ~ 9.8 -> outline at y=9, inside 12px cap!)
        { kind: 'ellipsoid', ramp: IVORY, c: head, r: [3.4, 3.6, 3.4] },
        { kind: 'dot', key: 'h', p: [head[0] + 1.8, head[1] - 0.2, head[2] + 3.6], r: 0.9 },
        { kind: 'ring', ramp: GOLD, c: [head[0] - 0.2, head[1] - 5.2, head[2] + 0.5], rx: 4.0, ry: 1.5, tube: 0.95, emissive: true },
        // Arm & radiant sun-spear
        { kind: 'capsule', ramp: IVORY, a: [sh[0] - 2.0, sh[1] + 0.8, 2.4], b: o.rHand, ra: 1.6, rb: 1.3 },
        { kind: 'capsule', ramp: GOLD, a: [o.rHand[0] - 6, o.rHand[1] + 1.5, o.rHand[2]], b: o.tip, ra: 0.85, rb: 0.85 },
        { kind: 'blade', ramp: GOLD, a: [o.tip[0] - 5.5, o.tip[1] + 0.5, o.tip[2] + 0.5], b: o.tip, w0: 1.8, w1: 0.5 },
      ];
      if (o.thrust) {
        prims.push({ kind: 'blade', ramp: GOLD, a: [o.tip[0] - 6, o.tip[1], 7.0], b: [38.8, o.tip[1], 7.5], w0: 3.0, w1: 0.7, outline: false });
      }
      return prims;
    };
    if (clip === 'idle') return IDLE_BOB.map((b, i) => pose({ hx: 18.5, hy: 34.0 + b, wingLift: i === 2 ? 1.8 : 0, rHand: [20.5, 30.5 + b, 4.0], tip: [35.0, 26.5 + b, 4.5] }));
    if (clip === 'move') return [0, 2.5, 1.0, 2.8].map((wl, i) => pose({ hx: 19.5, hy: 33.2 + (i % 2 === 0 ? -0.8 : 0.4), wingLift: wl, rHand: [21.5, 30.0, 4.0], tip: [36.0, 26.0, 4.5] }));
    if (clip === 'thrust') return [
      pose({ hx: 15.5, hy: 33.8, wingLift: 3.0, rHand: [14.0, 29.0, 4.2], tip: [27.5, 28.0, 4.6] }),
      pose({ hx: 18.5, hy: 33.2, wingLift: 1.5, rHand: [21.0, 28.2, 4.5], tip: [35.0, 27.8, 5.0] }),
      pose({ hx: 20.5, hy: 33.6, wingLift: 3.5, rHand: [25.5, 28.0, 4.8], tip: [37.5, 28.0, 5.4], thrust: true }),
      pose({ hx: 19.5, hy: 33.8, wingLift: 1.5, rHand: [23.0, 29.2, 4.4], tip: [35.8, 27.2, 4.8] }),
      pose({ hx: 18.5, hy: 34.0, wingLift: 0.5, rHand: [21.0, 30.2, 4.0], tip: [35.0, 26.5, 4.5] }),
    ];
    if (clip === 'hurt') return [
      pose({ hx: 15.5, hy: 34.5, wingLift: -1.5, rHand: [18.0, 29.0, 4.0], tip: [31.0, 23.0, 4.4] }),
      pose({ hx: 17.0, hy: 34.2, wingLift: -0.5, rHand: [19.5, 30.0, 4.0], tip: [33.5, 25.0, 4.4] }),
    ];
    return [
      pose({ hx: 18.5, hy: 38.5, wingLift: -2.0, rHand: [21.5, 39.5, 4.0], tip: [35.0, 43.0, 4.4] }),
      pose({ hx: 18.5, hy: 42, wingLift: 0, rHand: [24, 45, 3], tip: [36, 46, 3], prone: true }),
    ];
  },
};

/** All 16 cut 1 enemy type specifications, in canonical MonsterType order. */
export const ENEMY_SPECS: readonly EnemySpec[] = [
  BEAST_SPEC,
  UNDEAD_SPEC,
  INSECT_SPEC,
  CONSTRUCT_SPEC,
  DEMON_SPEC,
  SPIRIT_SPEC,
  HUMANOID_SPEC,
  DRAGON_SPEC,
  GIANT_SPEC,
  PLANT_SPEC,
  ELEMENTAL_SPEC,
  FEY_SPEC,
  AQUATIC_SPEC,
  ABERRATION_SPEC,
  OOZE_SPEC,
  CELESTIAL_SPEC,
];

/** Builds all 16 fine (40x48 @ 1x) enemy sprite documents and records any body cap cuts or omitted outlines. */
export function generateAllEnemyDocs(
  cuts: CutEvent[],
  outlineNotDrawn: OutlineNotDrawnEvent[],
): readonly SpriteEnemyDoc[] {
  const out: SpriteEnemyDoc[] = [];
  for (const spec of ENEMY_SPECS) {
    const id = `enemy-${spec.type}`;
    const pool: SpriteFrame[] = [];
    const clips: Partial<Record<SpriteClipName, SpriteClip>> = {};
    const clipList: readonly EnemyClipKey[] = ['idle', 'move', spec.attackClip, 'hurt', 'down'];
    for (const clipName of clipList) {
      const standing = clipName === 'idle' || clipName === 'move' || clipName === 'hurt' || clipName === 'down';
      const framePrims = spec.buildClip(clipName);
      const idxs: number[] = [];
      for (let f = 0; f < framePrims.length; f += 1) {
        const rows2d = rasterizeSingle({
          id,
          clip: clipName,
          frame: f,
          prims: framePrims[f]!,
          outlineKey: 'k',
          standing,
          cuts,
          outlineNotDrawn,
        });
        idxs.push(internFrame(pool, trimGrid(rows2d)));
      }
      clips[clipName] = clipName === spec.attackClip ? { frames: idxs, contact: 2 } : { frames: idxs };
    }
    out.push({
      kind: 'enemy',
      id,
      icon: spec.icon,
      density: 'fine',
      grid: { w: 40, h: 48, scale: 1 },
      feet: { x: 20, y: 48 },
      groundWidth: spec.groundWidth,
      palette: spec.palette,
      frames: pool,
      clips,
    });
  }
  return out;
}
