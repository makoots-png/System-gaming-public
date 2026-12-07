// palettes.ts: swappable hunter color ramps and summon/shadow tint resolution.
// Pure core module: turns a sprite palette + customization look into concrete hex colors.
import { HUNTER_COLORS } from '../../rules.ts';
import {
  WESNOTH_TEAM_COLORS,
  type SpriteEnemyRampId,
  type SpritePalette,
  type SpritePngAccent,
  type SpritePngDrawOptions,
  type SpriteRamp,
  type SpriteRgb,
  type SpriteShade,
  type SpriteTeamOverride,
  type WesnothTeamColor,
} from './types.ts';

export { WESNOTH_TEAM_COLORS, type WesnothTeamColor };

/** Built-in skin tone preset keys. */
export const SPRITE_SKIN_KEYS = ['fair', 'warm', 'tan', 'deep'] as const;
/** One skin tone preset key. */
export type SpriteSkinKey = (typeof SPRITE_SKIN_KEYS)[number];

/** Built-in hair color preset keys. */
export const SPRITE_HAIR_KEYS = ['obsidian', 'silver', 'auburn', 'gold', 'cobalt'] as const;
/** One hair color preset key. */
export type SpriteHairKey = (typeof SPRITE_HAIR_KEYS)[number];

/** Palette swap mode for summons and shadows. */
export type SpriteTintMode = 'none' | 'summon' | 'shadow';

/** Six-stop hue-shifted skin tone ramps from darkest shadow (0) to specular highlight (5). */
export const SPRITE_SKIN_RAMPS: Readonly<Record<SpriteSkinKey, SpriteRamp>> = {
  fair: ['#45262e', '#754442', '#a86b5b', '#d99b82', '#f2c4a8', '#ffe3cc'],
  warm: ['#3b1f22', '#69382e', '#995944', '#c98463', '#e8af87', '#ffd6b0'],
  tan: ['#2e1819', '#542c24', '#804836', '#ad6c4e', '#cf936f', '#f0bf99'],
  deep: ['#1c0f14', '#361d1c', '#543028', '#784838', '#9e6852', '#c79075'],
};

/** Six-stop hue-shifted hair color ramps from darkest shadow (0) to crisp rim highlight (5). */
export const SPRITE_HAIR_RAMPS: Readonly<Record<SpriteHairKey, SpriteRamp>> = {
  obsidian: ['#0a0f1c', '#162038', '#253659', '#3d5682', '#6a8bb8', '#a8c6e8'],
  silver: ['#20293d', '#3e4d69', '#677a99', '#9ab0cc', '#cce0f5', '#f0f8ff'],
  auburn: ['#290d16', '#541a1e', '#852e27', '#bd4c35', '#e87e54', '#ffc08c'],
  gold: ['#38210d', '#6b4214', '#a36e1c', '#d9a12e', '#f7d25e', '#fff2a6'],
  cobalt: ['#0c1638', '#162c66', '#214ca3', '#3678db', '#6eb0ff', '#bde0ff'],
};

/** Customization values used to resolve a hunter sprite's palette ramps. */
export type SpritePaletteLook = {
  readonly skin: SpriteSkinKey;
  readonly hair: SpriteHairKey;
  readonly accentHex: string;
};

/** Default hunter look matching the System cyan accent. */
export const DEFAULT_SPRITE_LOOK: SpritePaletteLook = {
  skin: 'warm',
  hair: 'obsidian',
  accentHex: '#4dd8ff',
};

type Rgb = { readonly r: number; readonly g: number; readonly b: number };

const clampByte = (n: number): number => Math.max(0, Math.min(255, Math.round(n)));

/** Parses a 6-digit hex color string into RGB channels. */
export function parseHex(hex: string): Rgb {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  const num = Number.parseInt(clean, 16);
  return {
    r: (num >> 16) & 0xff,
    g: (num >> 8) & 0xff,
    b: num & 0xff,
  };
}

/** Formats RGB channels as a lowercase #rrggbb hex string. */
export function formatHex(c: Rgb): string {
  const h = (n: number) => clampByte(n).toString(16).padStart(2, '0');
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`;
}

/** Linearly mixes two RGB colors by weight t in [0, 1]. */
function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  return {
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
  };
}

const DARK_INK: Rgb = { r: 8, g: 16, b: 34 };
const ICE_WHITE: Rgb = { r: 224, g: 244, b: 255 };
const PURE_GLINT: Rgb = { r: 242, g: 251, b: 255 };
const SHADOW_LOW: Rgb = { r: 11, g: 7, b: 28 };
const SHADOW_MID: Rgb = { r: 78, g: 46, b: 162 };
const SHADOW_HIGH: Rgb = { r: 224, g: 192, b: 255 };
const SUMMON_LOW: Rgb = { r: 10, g: 22, b: 48 };
const SUMMON_MID: Rgb = { r: 58, g: 116, b: 224 };
const SUMMON_HIGH: Rgb = { r: 196, g: 238, b: 255 };

/** Builds a six-shade System accent ramp from any hunter color hex (stop 3 holds the exact base hex). */
export function accentRampOf(accentHex: string): SpriteRamp {
  const base = parseHex(accentHex);
  const crevice = mixRgb(base, DARK_INK, 0.78);
  const dark = mixRgb(base, DARK_INK, 0.52);
  const mid = mixRgb(base, DARK_INK, 0.24);
  const light = mixRgb(base, ICE_WHITE, 0.45);
  const glint = mixRgb(base, PURE_GLINT, 0.78);
  return [
    formatHex(crevice),
    formatHex(dark),
    formatHex(mid),
    formatHex(base),
    formatHex(light),
    formatHex(glint),
  ];
}

/** Applies a summon or shadow palette tint to a resolved hex color. */
export function tintHex(hex: string, mode: SpriteTintMode): string {
  if (mode === 'none') return hex;
  const rgb = parseHex(hex);
  const luma = (0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b) / 255;
  const low = mode === 'shadow' ? SHADOW_LOW : SUMMON_LOW;
  const mid = mode === 'shadow' ? SHADOW_MID : SUMMON_MID;
  const high = mode === 'shadow' ? SHADOW_HIGH : SUMMON_HIGH;
  const mapped = luma < 0.5 ? mixRgb(low, mid, luma * 2) : mixRgb(mid, high, (luma - 0.5) * 2);
  return formatHex(mapped);
}

/** Resolves a document palette into concrete #rrggbb colors for a hunter look and optional summon/shadow tint. */
export function resolvePalette(
  palette: SpritePalette,
  look: SpritePaletteLook = DEFAULT_SPRITE_LOOK,
  tint: SpriteTintMode = 'none',
): Readonly<Record<string, string>> {
  const ramps = {
    skin: SPRITE_SKIN_RAMPS[look.skin],
    hair: SPRITE_HAIR_RAMPS[look.hair],
    accent: accentRampOf(look.accentHex),
  } as const;
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(palette)) {
    const raw = entry.kind === 'fixed' ? entry.hex : ramps[entry.ramp][entry.shade];
    out[key] = tintHex(raw, tint);
  }
  return out;
}

// ---------------------------------------------------------------------------
// PNG-backed draw-time recolour and Wesnoth Rule 11 shadow drop (Fable r18).
// Never mutates PNG bytes on disk; operates purely on decoded RGBA buffers.
// ---------------------------------------------------------------------------

/** Closed pair of Wesnoth Rule 11 ground-shadow RGB triples (dropped only when alpha < 250). */
export const WESNOTH_SHADOW_RGBS: readonly [SpriteRgb, SpriteRgb] = [
  [23, 0, 53],
  [22, 0, 52],
];

/** Exclusive upper alpha bound for Wesnoth Rule 11 ground-shadow pixels. */
export const WESNOTH_SHADOW_ALPHA_BELOW = 250;

/** Returns true when an RGBA pixel matches the closed Wesnoth Rule 11 ground-shadow pair. */
export function isWesnothShadowPixel(r: number, g: number, b: number, a: number): boolean {
  if (a === 0 || a >= WESNOTH_SHADOW_ALPHA_BELOW) return false;
  return (r === 23 && g === 0 && b === 53) || (r === 22 && g === 0 && b === 52);
}

const WESNOTH_TEAM_COLOR_SET: ReadonlySet<string> = new Set(WESNOTH_TEAM_COLORS);

/** Validates that every key in a `SpriteTeamOverride` is one of the 19 Wesnoth team colors and every shade is 0..5 (L8). */
export function assertValidTeamOverrides(overrides: SpriteTeamOverride | undefined, label: string): void {
  if (!overrides) return;
  for (const [key, shade] of Object.entries(overrides)) {
    if (!WESNOTH_TEAM_COLOR_SET.has(key)) {
      throw new Error(`${label}: invalid team-color override key '${key}' (not in the 19 WESNOTH_TEAM_COLORS)`);
    }
    if (shade !== undefined && (!Number.isInteger(shade) || shade < 0 || shade > 5)) {
      throw new Error(`${label}: invalid team-color shade '${String(shade)}' for '${key}'`);
    }
  }
}

/** Default mapping from each of Wesnoth's 19 upstream `magenta=` colors to a 6-stop shade step (0..5). */
export const WESNOTH_TEAM_SHADE_MAP: Readonly<Record<WesnothTeamColor, SpriteShade>> = {
  '#3f0016': 0,
  '#55002a': 1,
  '#690039': 1,
  '#7b0045': 2,
  '#8c0051': 2,
  '#9e005d': 3,
  '#b10069': 3,
  '#c30074': 3,
  '#d6007f': 4,
  '#ec008c': 4,
  '#ee3d96': 4,
  '#ef5ba1': 5,
  '#f172ac': 5,
  '#f287b6': 5,
  '#f49ac1': 5,
  '#f6adcd': 5,
  '#f8c1d9': 5,
  '#fad5e5': 5,
  '#fde9f1': 5,
};

/** Shared 6-stop dark horror enemy ramps (Neon r20/r21) for remapping Wesnoth pink without hue shift. */
export const SPRITE_ENEMY_RAMPS: Readonly<Record<SpriteEnemyRampId, SpriteRamp>> = {
  'blood-crimson': ['#2e0a0e', '#4e1016', '#761820', '#9e222a', '#c4383a', '#e26c62'],
  'charred-ash': ['#222022', '#363234', '#4e494a', '#6a6463', '#8a8480', '#aca6a0'],
};

/** Closed 12-color monster figure accent palette: Blood Crimson, Charred Ash, and the 10 hunter colors. */
export const MONSTER_FIGURE_COLORS: readonly string[] = ['#9e222a', '#6a6463', ...HUNTER_COLORS];

const MONSTER_FIGURE_COLOR_SET: ReadonlySet<string> = new Set(MONSTER_FIGURE_COLORS);

/** Returns true when `v` is one of the 12 closed monster figure accent hexes. */
export const isMonsterFigureColor = (v: unknown): v is string =>
  typeof v === 'string' && MONSTER_FIGURE_COLOR_SET.has(v);

/** Returns true when `v` is any closed map figure accent color (hunter or monster palette). */
export const isFigureColor = (v: unknown): v is string => isMonsterFigureColor(v);

function rampForHex(hex: string): SpriteRamp {
  if (hex === '#9e222a') return SPRITE_ENEMY_RAMPS['blood-crimson'];
  if (hex === '#6a6463') return SPRITE_ENEMY_RAMPS['charred-ash'];
  return accentRampOf(hex);
}

function packRgb(r: number, g: number, b: number): number {
  return ((r & 0xff) << 16) | ((g & 0xff) << 8) | (b & 0xff);
}

/** Builds a lookup from packed 24-bit RGB integer to target RGB triple for a ramp and optional overrides. */
export function buildTeamColorLookup(
  ramp: SpriteRamp,
  overrides?: SpriteTeamOverride,
): ReadonlyMap<number, SpriteRgb> {
  assertValidTeamOverrides(overrides, 'buildTeamColorLookup');
  const rampRgb: readonly SpriteRgb[] = ramp.map(hex => {
    const c = parseHex(hex);
    return [c.r, c.g, c.b] as const;
  });
  const map = new Map<number, SpriteRgb>();
  for (const hex of WESNOTH_TEAM_COLORS) {
    const shade: SpriteShade = overrides?.[hex] ?? WESNOTH_TEAM_SHADE_MAP[hex];
    const src = parseHex(hex);
    map.set(packRgb(src.r, src.g, src.b), rampRgb[shade]!);
  }
  return map;
}

/**
 * Applies draw-time Wesnoth Rule 11 shadow drop, optional alpha cut, and team-colour accent recolour to a decoded
 * RGBA buffer, returning a fresh `Uint8Array` without modifying the input buffer or any PNG bytes on disk.
 */
export function recolorPngRgba(
  rgba: Uint8Array,
  draw: SpritePngDrawOptions,
  accent: SpritePngAccent,
  accentHex?: string,
): Uint8Array {
  const out = new Uint8Array(rgba.length);
  const lookup =
    accent.kind === 'team'
      ? buildTeamColorLookup(rampForHex(accentHex || DEFAULT_SPRITE_LOOK.accentHex), accent.overrides)
      : accent.kind === 'enemy-ramp'
        ? buildTeamColorLookup(
            accentHex ? rampForHex(accentHex) : SPRITE_ENEMY_RAMPS[accent.ramp],
            accent.overrides,
          )
        : null;

  for (let i = 0; i < rgba.length; i += 4) {
    let r = rgba[i]!;
    let g = rgba[i + 1]!;
    let b = rgba[i + 2]!;
    let a = rgba[i + 3]!;

    if (draw.wesnothShadow === 'drop' && isWesnothShadowPixel(r, g, b, a)) {
      out[i] = 0;
      out[i + 1] = 0;
      out[i + 2] = 0;
      out[i + 3] = 0;
      continue;
    }

    if (draw.alpha === 'cut128') {
      if (a < 128) {
        out[i] = 0;
        out[i + 1] = 0;
        out[i + 2] = 0;
        out[i + 3] = 0;
        continue;
      }
      a = 255;
    }

    if (a > 0 && lookup) {
      const mapped = lookup.get(packRgb(r, g, b));
      if (mapped) {
        r = mapped[0];
        g = mapped[1];
        b = mapped[2];
      }
    }

    out[i] = r;
    out[i + 1] = g;
    out[i + 2] = b;
    out[i + 3] = a;
  }
  return out;
}
