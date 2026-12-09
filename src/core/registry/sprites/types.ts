// types.ts: typed data shapes and pure helpers for indexed pixel-art sprite documents.
// Pure core module: no DOM, no storage, no network, no module-level let.
// Architecture follows round 2, round 4, round 6 and round 8: standing 40x48 strict (<= 12 px above tile top),
// one-shot 64x48 on the same feet (12 px past tile each side, <= 20 px above tile top, last frame back inside 40),
// feet at y = 28 on a 40x40 tile, art faces right (view mirrors left), '.' empty, at most 36 palette entries, up to 6 ramp stops.
import type { IconKey } from '../icons.ts';

/** Supported art-pixel density: fine (40x48 at 1x). */
export type SpriteDensity = 'fine';

/** Art-pixel grid dimensions and integer scale factor into world pixels. */
export type SpriteGrid = { readonly w: number; readonly h: number; readonly scale: 1 };

/** An anchor point in art pixels inside the document grid. */
export type SpriteAnchor = { readonly x: number; readonly y: number };

/** Closed list of body animation clips (round 2). */
export const SPRITE_CLIP_NAMES = [
  'idle',
  'move',
  'slash',
  'thrust',
  'cleave',
  'shot',
  'cast',
  'down',
  'hurt',
] as const;

/** One clip name from the closed body clip list. */
export type SpriteClipName = (typeof SPRITE_CLIP_NAMES)[number];

/** Attack and cast clips checked first when a requested clip is missing. */
export const SPRITE_ATTACK_CLIPS: readonly SpriteClipName[] = ['slash', 'thrust', 'cleave', 'shot', 'cast'];

/** Standing clips capped at 12 world pixels above the tile top. */
export const SPRITE_STANDING_CLIPS: readonly SpriteClipName[] = ['idle', 'move', 'hurt', 'down'];

/** Layer order for customizable hunter parts, from back to front. */
export const SPRITE_HUNTER_LAYERS = ['body', 'outfit', 'hair', 'weapon'] as const;

/** One layer slot of a customizable hunter sprite. */
export type SpriteHunterLayer = (typeof SPRITE_HUNTER_LAYERS)[number];

/** Maximum standing world-pixel frame box dimensions and tile size. */
export const SPRITE_WORLD_BOX = { w: 40, h: 48 } as const;
/** Extra sideways reach (in world pixels per side) allowed on one-shot attack/cast frames (64x48 total). */
export const SPRITE_ONESHOT_SIDE_REACH = 12;
/** Maximum one-shot world-pixel frame box dimensions (same feet as standing 40x48). */
export const SPRITE_ONESHOT_BOX = { w: 64, h: 48 } as const;
/** Standard battle map tile size in world pixels. */
export const SPRITE_TILE = 40;
/** Tile-local Y coordinate where sprite feet land (bottom edge of the 40x48 box). */
export const SPRITE_FEET_WORLD_Y = 28;
/** Maximum upward overhang above tile top (tileY = 0) in world pixels. */
export const SPRITE_OVERHANG_CAP = { standing: 12, oneShot: 20 } as const;
/** Maximum palette entries per sprite document. */
export const SPRITE_MAX_PALETTE = 36;
/** Maximum frames allowed in one clip. */
export const SPRITE_MAX_CLIP_FRAMES = 6;

/** Swappable color ramp names on customizable sprites. */
export type SpriteRampKey = 'skin' | 'hair' | 'accent';
/** Six shade steps of a swappable ramp: 0 crevice/darkest, 1 dark shadow, 2 mid-dark, 3 base, 4 bright highlight, 5 specular/rim. */
export type SpriteShade = 0 | 1 | 2 | 3 | 4 | 5;
/** Six hex colors forming one hue-shifted shade ramp from darkest to brightest. */
export type SpriteRamp = readonly [string, string, string, string, string, string];

/** One palette entry: either a fixed hex color or a shade step of a swappable ramp. */
export type SpritePaletteEntry =
  | { readonly kind: 'fixed'; readonly hex: string }
  | { readonly kind: 'ramp'; readonly ramp: SpriteRampKey; readonly shade: SpriteShade };

/** Indexed palette mapping single characters (excluding '.') to color entries. */
export type SpritePalette = Readonly<Record<string, SpritePaletteEntry>>;

/** A single trimmed art frame stored at offset (x, y) inside the document grid. */
export type SpriteFrame = {
  readonly x: number;
  readonly y: number;
  readonly rows: readonly string[];
};

/** One clip referencing frame indexes in the document's deduplicated frame pool. */
export type SpriteClip = {
  readonly frames: readonly number[];
  readonly contact?: number;
};

/** Clips keyed by the closed body clip names. */
export type SpriteClips = Readonly<Partial<Record<SpriteClipName, SpriteClip>>>;

/** One modular part document for a customizable hunter. */
export type SpriteHunterPartDoc = {
  readonly kind: 'hunter-part';
  readonly id: string;
  readonly layer: SpriteHunterLayer;
  readonly density: SpriteDensity;
  readonly grid: SpriteGrid;
  readonly feet: SpriteAnchor;
  readonly groundWidth: number;
  readonly palette: SpritePalette;
  readonly frames: readonly SpriteFrame[];
  readonly clips: SpriteClips;
};

/** One enemy sprite document mapped to an enemy icon key. */
export type SpriteEnemyDoc = {
  readonly kind: 'enemy';
  readonly id: string;
  readonly icon: IconKey;
  readonly density: SpriteDensity;
  readonly grid: SpriteGrid;
  readonly feet: SpriteAnchor;
  readonly groundWidth: number;
  readonly palette: SpritePalette;
  readonly frames: readonly SpriteFrame[];
  readonly clips: SpriteClips;
};

/** Cut 2 slot: spell or area-of-effect overlay sprite document. */
export type SpriteOverlayDoc = {
  readonly kind: 'overlay';
  readonly id: string;
  readonly density: SpriteDensity;
  readonly grid: SpriteGrid;
  readonly origin: SpriteAnchor;
  readonly palette: SpritePalette;
  readonly frames: readonly SpriteFrame[];
  readonly clips: Readonly<Record<string, SpriteClip>>;
};

/** Cut 2 slot: animated terrain tile sprite document. */
export type SpriteTerrainDoc = {
  readonly kind: 'terrain';
  readonly id: string;
  readonly density: SpriteDensity;
  readonly grid: SpriteGrid;
  readonly palette: SpritePalette;
  readonly frames: readonly SpriteFrame[];
  readonly clips: Readonly<Record<string, SpriteClip>>;
};

/** Any sprite document carried by the sprite registry. */
export type SpriteDoc = SpriteHunterPartDoc | SpriteEnemyDoc | SpriteOverlayDoc | SpriteTerrainDoc;

/** Body document (either a hunter part or an enemy). */
export type SpriteBodyDoc = SpriteHunterPartDoc | SpriteEnemyDoc;

/** Resolves a requested clip: exact clip, else another attack clip only when an attack clip was requested, else frame 0 of idle. */
export function resolveClip(clips: SpriteClips, name: SpriteClipName): SpriteClip | null {
  const exact = clips[name];
  if (exact && exact.frames.length > 0) return exact;
  if (SPRITE_ATTACK_CLIPS.includes(name)) {
    for (const atk of SPRITE_ATTACK_CLIPS) {
      const found = clips[atk];
      if (found && found.frames.length > 0) return found;
    }
  }
  const idle = clips.idle;
  if (idle && idle.frames.length > 0) {
    const first = idle.frames[0];
    if (first !== undefined) return { frames: [first] };
  }
  return null;
}

/** Pixel bounding box of non-empty pixels in a frame, in art-pixel coordinates. */
export type SpriteBounds = {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
};

/** Computes the tight non-empty pixel bounding box of a trimmed frame in art pixels, or null if empty. */
export function frameBounds(frame: SpriteFrame): SpriteBounds | null {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let ry = 0; ry < frame.rows.length; ry += 1) {
    const row = frame.rows[ry];
    if (row === undefined) continue;
    for (let rx = 0; rx < row.length; rx += 1) {
      if (row[rx] !== '.') {
        const ax = frame.x + rx;
        const ay = frame.y + ry;
        if (ax < minX) minX = ax;
        if (ax > maxX) maxX = ax;
        if (ay < minY) minY = ay;
        if (ay > maxY) maxY = ay;
      }
    }
  }
  if (minX === Number.POSITIVE_INFINITY) return null;
  return { minX, maxX, minY, maxY };
}

/** Counts trimmed characters stored in a single frame. */
export function frameChars(frame: SpriteFrame): number {
  let total = 0;
  for (const row of frame.rows) total += row.length;
  return total;
}

/** Summary of trimmed character footprint for one body document. */
export type SpriteTrimReport = {
  readonly id: string;
  readonly density: SpriteDensity;
  readonly fullBoxChars: number;
  readonly uniqueFrames: number;
  readonly clipFrames: number;
  readonly totalUniqueChars: number;
  readonly totalClipChars: number;
  readonly avgCharsPerUniqueFrame: number;
  readonly avgCharsPerClipFrame: number;
};

/** Measures trimmed character counts for a body sprite document. */
export function measureTrimmed(doc: SpriteBodyDoc): SpriteTrimReport {
  const fullBoxChars = doc.grid.w * doc.grid.h;
  const uniqueFrames = doc.frames.length;
  let totalUniqueChars = 0;
  for (const f of doc.frames) totalUniqueChars += frameChars(f);
  let clipFrames = 0;
  let totalClipChars = 0;
  for (const name of SPRITE_CLIP_NAMES) {
    const clip = doc.clips[name];
    if (!clip) continue;
    for (const idx of clip.frames) {
      clipFrames += 1;
      const f = doc.frames[idx];
      if (f) totalClipChars += frameChars(f);
    }
  }
  return {
    id: doc.id,
    density: doc.density,
    fullBoxChars,
    uniqueFrames,
    clipFrames,
    totalUniqueChars,
    totalClipChars,
    avgCharsPerUniqueFrame: uniqueFrames > 0 ? totalUniqueChars / uniqueFrames : 0,
    avgCharsPerClipFrame: clipFrames > 0 ? totalClipChars / clipFrames : 0,
  };
}

/** Converts an art-pixel horizontal coordinate to tile-local world X, where tile left is 0 and tile right is 40. */
export function artXToTileWorldX(artX: number, grid: SpriteGrid, feet: SpriteAnchor): number {
  return SPRITE_TILE / 2 + (artX - feet.x) * grid.scale;
}

/** Converts an art-pixel vertical coordinate to tile-local world Y, where tile top is 0 and feet land at 28. */
export function artYToTileWorldY(artY: number, grid: SpriteGrid, feet: SpriteAnchor): number {
  return SPRITE_FEET_WORLD_Y - (feet.y - artY) * grid.scale;
}

// ---------------------------------------------------------------------------
// PNG-backed upstream sprite documents (Fable round 18 / Neon round 23).
// Existing cut-1 indexed text-row types above stay untouched for paint1/cut-1.
// ---------------------------------------------------------------------------

/** Maximum frame entries allowed in one PNG-backed clip (ceiling against bad matches; longest measured is 21). */
export const SPRITE_PNG_MAX_CLIP_ENTRIES = 32;
/** Maximum footprint span in tiles along either axis. */
export const SPRITE_FOOTPRINT_MAX = 4;
/** Footprint box margins in art pixels around a PNG-backed document's footprint (Fable r18 #2). */
export const SPRITE_PNG_BOX_MARGIN = { side: 28, above: 52, below: 8 } as const;

/** Tile footprint (width x height in 40 px map tiles) of a PNG-backed sprite document. */
export type SpriteFootprint = { readonly w: number; readonly h: number };

/** Upstream Wesnoth cfg provenance for a PNG-backed clip (L6). */
export type SpritePngClipCfg = {
  /** Path relative to `docs/sprites/upstream/wesnoth-7284df50/`. */
  readonly file: string;
  /** Exact WML block selector inside `file` (for example `attack_anim[name=dagger]#1` or `female/idle_anim#0`). */
  readonly block: string;
};

/** Explicit feel override when contact does not take the cfg time-0 entry (L7). */
export type SpritePngContactPick = {
  readonly index: number;
  readonly note: string;
};

/** One PNG-backed animation clip: frame indexes into `files` paired with per-entry durations in milliseconds. */
export type SpritePngClip = {
  readonly frames: readonly number[];
  readonly durations: readonly number[];
  readonly contact?: number;
  readonly startTime?: number;
  readonly cfg?: SpritePngClipCfg;
  readonly contactPick?: SpritePngContactPick;
};

/** Clips of a PNG-backed document keyed by the closed body clip names. */
export type SpritePngClips = Readonly<Partial<Record<SpriteClipName, SpritePngClip>>>;

/** Integer draw scale factor for a PNG-backed document (1 by default; 2 is opt-in pixel doubling, no resampling). */
export type SpritePngScale = 1 | 2;

/** Draw-time alpha handling: soft upstream alpha by default, or opt-in hard cut at alpha >= 128. */
export type SpriteAlphaMode = 'soft' | 'cut128';

/** Draw-time handling of the two Wesnoth Rule 11 baked ground-shadow colours (alpha < 250). */
export type SpriteWesnothShadowMode = 'drop' | 'keep';

/** Draw-time rendering options for a PNG-backed document (PNG bytes on disk are never mutated). */
export type SpritePngDrawOptions = {
  readonly scale: SpritePngScale;
  readonly alpha: SpriteAlphaMode;
  readonly wesnothShadow: SpriteWesnothShadowMode;
};

/** One RGB color triple (0..255 per channel). */
export type SpriteRgb = readonly [number, number, number];

/** Exact 19 team-color hexes from Wesnoth `data/core/team-colors.cfg` (`magenta=`) at commit `7284df50`. */
export const WESNOTH_TEAM_COLORS = [
  '#f49ac1',
  '#3f0016',
  '#55002a',
  '#690039',
  '#7b0045',
  '#8c0051',
  '#9e005d',
  '#b10069',
  '#c30074',
  '#d6007f',
  '#ec008c',
  '#ee3d96',
  '#ef5ba1',
  '#f172ac',
  '#f287b6',
  '#f6adcd',
  '#f8c1d9',
  '#fad5e5',
  '#fde9f1',
] as const;

/** One of the 19 Wesnoth upstream `magenta=` team-color keys (L8). */
export type WesnothTeamColor = (typeof WESNOTH_TEAM_COLORS)[number];

/** Per-document shade overrides keyed by the closed 19-color Wesnoth team table (L8). */
export type SpriteTeamOverride = Readonly<Partial<Record<WesnothTeamColor, SpriteShade>>>;

/** Shared 6-stop enemy recolour ramp names for Wesnoth enemies remapped out of upstream pink. */
export type SpriteEnemyRampId = 'blood-crimson' | 'charred-ash';

/** Accent recolour policy for a PNG-backed document at draw time. */
export type SpritePngAccent =
  | { readonly kind: 'none' }
  | { readonly kind: 'team'; readonly overrides?: SpriteTeamOverride }
  | { readonly kind: 'enemy-ramp'; readonly ramp: SpriteEnemyRampId; readonly overrides?: SpriteTeamOverride };

/** Source pin identifier naming the folder under `public/sprites/<source>/` (`original` for project-made art). */
export type SpritePngSourceId = 'wesnoth-7284df50' | 'dcss-6c740408' | 'original';

/** Permitted licenses for PNG sprite files shipped under `public/sprites/` (Fable r18 #6; never relicensed). */
export const PNG_ALLOWED_LICENSES = ['GNU GPL v2+', 'CC BY-SA 4.0', 'GPL-2.0-or-later'] as const;

/** One permitted license identifier for a PNG-backed sprite file. */
export type SpritePngLicense = (typeof PNG_ALLOWED_LICENSES)[number];

/** Official license reference URL for each permitted PNG sprite license (hand-written so `credits.ts` never reads a stale generated table). */
export const PNG_LICENSE_URLS: Readonly<Record<SpritePngLicense, string>> = {
  'GNU GPL v2+': 'https://www.gnu.org/licenses/old-licenses/gpl-2.0.html',
  'CC BY-SA 4.0': 'https://creativecommons.org/licenses/by-sa/4.0/',
  'GPL-2.0-or-later': 'https://www.gnu.org/licenses/old-licenses/gpl-2.0.html',
};

/** Provenance record for one project-made PNG sprite under `public/sprites/original/` (prompts stay in `docs/sprites/original-art.json`). */
export type SpritePngOriginalRow = {
  readonly source: 'original';
  readonly publicPath: string;
  readonly sha256: string;
  readonly generator: string;
  readonly createdDate: string;
  readonly derivedFrom: string | null;
  readonly artist: string;
  readonly references: readonly string[];
  readonly edits: readonly string[];
  readonly licenses: readonly SpritePngLicense[];
  readonly drawEffects: string;
  readonly docs: readonly string[];
};

/** Whether a PNG-backed document is a playable hunter body or an enemy body. */
export type SpritePngRole = 'hunter' | 'enemy';

/** Recorded PNG header dimensions and still-column alignment offset for one frame file (Rule 13). */
export type SpritePngFrameMeta = {
  readonly w: number;
  readonly h: number;
  readonly offsetX: number;
  readonly offsetY: number;
};

/** Manifest entry for one upstream PNG-backed sprite document (files stay unchanged on disk). */
export type SpritePngDoc = {
  readonly kind: 'png';
  readonly id: string;
  readonly role: SpritePngRole;
  readonly source: SpritePngSourceId;
  readonly footprint: SpriteFootprint;
  readonly canvas: { readonly w: number; readonly h: number };
  readonly anchor: SpriteAnchor;
  readonly feetY: number;
  readonly standingReach: SpriteBounds;
  readonly fullReach: SpriteBounds;
  readonly files: readonly string[];
  readonly fileMeta: readonly SpritePngFrameMeta[];
  readonly clips: SpritePngClips;
  readonly accent: SpritePngAccent;
  readonly draw: SpritePngDrawOptions;
  readonly notes?: string;
};

/**
 * Computes a frame file's hex point in its own canvas coordinates per Rule 13:
 * canvas center `(W // 2, H // 2)` moved by the cfg's `directional_x` (`dx`) and `y`.
 */
export function frameHexPoint(
  w: number,
  h: number,
  cfg?: { readonly dx?: number; readonly y?: number },
): SpriteAnchor {
  return {
    x: Math.floor(w / 2) - (cfg?.dx ?? 0),
    y: Math.floor(h / 2) - (cfg?.y ?? 0),
  };
}

/** Computes the translation `(offsetX, offsetY)` placing a frame's hex point onto the standing still's anchor. */
export function frameStillOffset(
  stillAnchor: SpriteAnchor,
  frameHex: SpriteAnchor,
): { readonly offsetX: number; readonly offsetY: number } {
  return {
    offsetX: stillAnchor.x - frameHex.x,
    offsetY: stillAnchor.y - frameHex.y,
  };
}

/**
 * Computes the allowed pixel bounding box for a PNG-backed document in the standing still's coordinates (Rule 13,
 * Reading B): footprint rectangle (`40w` by `40h`) bottomed on `feetY`, grown by 28 px sides, 52 px above, 8 px below.
 */
export function pngDocBox(footprint: SpriteFootprint, anchor: SpriteAnchor, feetY: number): SpriteBounds {
  const halfW = Math.floor((footprint.w * SPRITE_TILE) / 2);
  return {
    minX: anchor.x - halfW - SPRITE_PNG_BOX_MARGIN.side,
    maxX: anchor.x + halfW + SPRITE_PNG_BOX_MARGIN.side - 1,
    minY: feetY - footprint.h * SPRITE_TILE + 1 - SPRITE_PNG_BOX_MARGIN.above,
    maxY: feetY + SPRITE_PNG_BOX_MARGIN.below,
  };
}

/** Returns true when every coordinate of `bounds` lies within `box` (inclusive). */
export function boundsInsideBox(bounds: SpriteBounds, box: SpriteBounds): boolean {
  return (
    bounds.minX >= box.minX &&
    bounds.maxX <= box.maxX &&
    bounds.minY >= box.minY &&
    bounds.maxY <= box.maxY
  );
}

/** Returns the Rule 27 lowest-3-row horizontal contact limits (left and right from `anchor.x`) for a footprint. */
export function rule27Limit(footprint: SpriteFootprint): { readonly left: number; readonly right: number } {
  const left = Math.floor((footprint.w * SPRITE_TILE) / 2);
  return { left, right: left - 1 };
}

/** Derives the entry index holding time 0 (`start <= 0 < end`) from a clip's cfg `startTime` and `durations` (L7). */
export function deriveClipContact(startTime: number, durations: readonly number[]): number | null {
  let t = startTime;
  for (let i = 0; i < durations.length; i += 1) {
    const d = durations[i]!;
    if (t <= 0 && 0 < t + d) return i;
    t += d;
  }
  return null;
}

/** Resolves a requested PNG clip: exact clip, else another attack clip only when an attack clip was requested, else frame 0 of idle. */
export function resolvePngClip(clips: SpritePngClips, name: SpriteClipName): SpritePngClip | null {
  const exact = clips[name];
  if (exact && exact.frames.length > 0) return exact;
  if (SPRITE_ATTACK_CLIPS.includes(name)) {
    for (const atk of SPRITE_ATTACK_CLIPS) {
      const found = clips[atk];
      if (found && found.frames.length > 0) return found;
    }
  }
  const idle = clips.idle;
  if (idle && idle.frames.length > 0) {
    const first = idle.frames[0];
    const dur = idle.durations[0] ?? 1000;
    if (first !== undefined) return { frames: [first], durations: [dur] };
  }
  return null;
}
