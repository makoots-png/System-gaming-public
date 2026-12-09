// figure-sheet.ts: pure cell geometry, strip layout, clip timelines, token placement, and ability-to-clip mapping
// for PNG-backed map figures (Fable proposal section 1, Neon experience spec). Pure core module: no DOM, no fs,
// no edge/view imports, no module-level let.
import type { Ability } from '../../combat/ability-types.ts';
import type { Rules } from '../../rules.ts';
import {
  PNG_ENEMY_IDS,
  PNG_HUNTER_WARDROBE,
  PNG_SPRITE_BY_ID,
  type PngEnemyDocId,
  type PngHunterWardrobeId,
} from './png-manifest.ts';
import {
  SPRITE_ATTACK_CLIPS,
  SPRITE_FEET_WORLD_Y,
  SPRITE_TILE,
  type SpriteAnchor,
  type SpriteBounds,
  type SpriteClipName,
  type SpriteFootprint,
  type SpritePngClip,
  type SpritePngDoc,
} from './types.ts';

/** Union of all 15 PNG-backed figure document ids (8 hunters + 7 enemies). */
export type SpritePngId = PngHunterWardrobeId | PngEnemyDocId;

const HUNTER_FIGURE_SET: ReadonlySet<string> = new Set(PNG_HUNTER_WARDROBE);
const ENEMY_FIGURE_SET: ReadonlySet<string> = new Set(PNG_ENEMY_IDS);

/** Returns true when `v` is one of the 8 playable PNG hunter figure ids. */
export const isHunterFigureId = (v: unknown): v is PngHunterWardrobeId =>
  typeof v === 'string' && HUNTER_FIGURE_SET.has(v);

/** Returns true when `v` is one of the 7 PNG enemy figure ids. */
export const isEnemyFigureId = (v: unknown): v is PngEnemyDocId =>
  typeof v === 'string' && ENEMY_FIGURE_SET.has(v);

/** Returns true when `v` is any of the 15 PNG-backed figure document ids. */
export const isSpritePngId = (v: unknown): v is SpritePngId =>
  isHunterFigureId(v) || isEnemyFigureId(v);

/** World size of one map tile in CSS/art pixels at zoom 1 (`40 px`). */
export const FIGURE_TILE = SPRITE_TILE;

/** Global feet row inside a tile's bottom row (`y = 28` inside a `40 px` tile, one constant shared by every view). */
export const FIGURE_FEET_Y = SPRITE_FEET_WORLD_Y;

/** Visual hitstop hold added to an attack clip's contact cell on impact (`50 ms`, never blocks input or state). */
export const FIGURE_HITSTOP_MS = 50;

/** Maximum delay before map cosmetics fire when synced to an attacker's contact frame (`350 ms`). */
export const FIGURE_CONTACT_CAP_MS = 350;

/** Turn chevron height (8 px border-top) plus 6 px clear air above a standing figure's head (shared by map topMargin and figure.ts). */
export const FIGURE_CHEVRON_ABOVE_HEAD = 14;

/** Extra clear air inside the map frame top above row-0 figures and their turn chevron (`2 px`). */
export const FIGURE_TOP_PAD = 2;

/** Square picker thumbnail box size in CSS/art pixels (`44x44`, 1:1 crop, never resampled under Rule 17). */
export const FIGURE_THUMB_SIZE = 44;

/** Plain labels for the 8 playable hunter wardrobe figures in the picker and screen readers. */
export const HUNTER_FIGURE_LABELS: Readonly<Record<PngHunterWardrobeId, string>> = {
  'hunter-assassin': 'Assassin',
  'hunter-assassin-female': 'Assassin 2',
  'hunter-huntsman': 'Huntsman',
  'hunter-adept': 'Adept',
  'hunter-adept-female': 'Adept 2',
  'hunter-necromancer': 'Necromancer',
  'hunter-necromancer-female': 'Necromancer 2',
  'hunter-shocktrooper': 'Shocktrooper',
};

/** Plain labels for the PNG enemy figures in the GM bestiary and fight sprite pickers. */
export const ENEMY_FIGURE_LABELS: Readonly<Record<PngEnemyDocId, string>> = {
  'enemy-nightgaunt': 'Nightgaunt',
  'enemy-igris': 'Death Knight',
  'enemy-demon-knight': 'Demon Knight',
  'enemy-giant': 'Sump Troll',
  'enemy-kamish': 'Bone Dragon',
  'enemy-flayed-ghost': 'Flayed Ghost',
  'enemy-beru': 'Shadow Ant',
  'enemy-tunnel-rat': 'Tunnel Rat',
  'enemy-goblin': 'Goblin',
  'enemy-gob-shaman': 'Goblin Shaman',
  'enemy-brine-gob': 'Brine Scrapper',
  'enemy-gob-harpoon': 'Harpoon Goblin',
  'enemy-pack-brute': 'Packing Brute',
  'enemy-bone-shaman': 'Bone Shaman',
  'enemy-gob-chief': 'Goblin Chief',
  'enemy-centipede': 'Giant Centipede',
  'enemy-mire-stalk': 'Mire Stalker',
  'enemy-chitin-rav': 'Chitin Ravager',
  'enemy-broodmother': 'Broodmother',
  'enemy-thrall': 'Hollow Thrall',
  'enemy-rustbone': 'Rustbone Sentinel',
  'enemy-crypt-ward': 'Crypt Warden',
  'enemy-ash-wisp': 'Ash Wisp',
  'enemy-lycan': 'Steel-fanged Lycan',
  'enemy-hobgoblin': 'Hobgoblin',
  'enemy-lizardman': 'Lizardman',
  'enemy-kasaka': 'Kasaka',
  'enemy-golem': 'Stone Golem',
  'enemy-ice-elf': 'Ice Elf',
  'enemy-high-orc': 'High Orc',
  'enemy-cerberus': 'Cerberus',
  'enemy-ice-bear': 'Red Gate Ice Bear',
  'enemy-vulcan': 'Vulcan',
  'enemy-ant-soldier': 'Ant Soldier',
  'enemy-ant-guard': 'Ant Royal Guard',
  'enemy-ashen-drake': 'Ashen Drake',
  'enemy-baran': 'Baran',
  'enemy-last-angel': 'Last Trumpet',
  'enemy-zaratan': 'Zaratan',
  'enemy-gate-troll': 'Gate Troll',
  'enemy-vault-giant': 'Giant',
  'enemy-empty-chief': 'Empty Seat Chief',
  'enemy-head-usher': 'Head Usher',
  'enemy-fourth-rider': 'Fourth Rider',
};

/** Plain labels for all PNG-backed map figures (hunters and enemies). */
export const FIGURE_LABELS: Readonly<Record<SpritePngId, string>> = {
  ...HUNTER_FIGURE_LABELS,
  ...ENEMY_FIGURE_LABELS,
};

const UNIT_FOOTPRINT: SpriteFootprint = { w: 1, h: 1 };

/** Returns true when PNG figure `id` matches tile footprint `foot` (absent means 1x1). */
export function figureFitsFootprint(id: SpritePngId, foot?: SpriteFootprint | null): boolean {
  const f = foot ?? UNIT_FOOTPRINT;
  const doc = PNG_SPRITE_BY_ID[id];
  return Boolean(doc && doc.footprint.w === f.w && doc.footprint.h === f.h);
}

/** Returns true when PNG figure `id` supports draw-time accent recoloring (`team` or `enemy-ramp`). */
export function figureCanRecolor(id: SpritePngId): boolean {
  const doc = PNG_SPRITE_BY_ID[id];
  return Boolean(doc && doc.accent.kind !== 'none');
}

/** Returns all PNG figures (enemies first, then hunters) whose footprint matches `foot` (absent means 1x1). */
export function figuresForFootprint(foot?: SpriteFootprint | null): readonly SpritePngId[] {
  const all: readonly SpritePngId[] = [...PNG_ENEMY_IDS, ...PNG_HUNTER_WARDROBE];
  return all.filter(id => figureFitsFootprint(id, foot));
}

/** Horizontal placement of one source PNG frame inside the document's uniform strip cell. */
export type FigurePlacement = {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
};

/** Precomputed strip-cell timeline for one animation clip of a figure document. */
export type FigureClipTimeline = {
  readonly cells: readonly number[];
  readonly holds: readonly number[];
  readonly totalMs: number;
  readonly contactIndex: number | null;
  readonly contactMs: number | null;
};

/** Uniform strip geometry, token placement offset, overhang, and per-clip timelines for one PNG sprite document. */
export type FigureSheet = {
  readonly id: string;
  readonly cellW: number;
  readonly cellH: number;
  readonly stripW: number;
  readonly stripH: number;
  readonly placements: readonly FigurePlacement[];
  readonly anchor: SpriteAnchor;
  readonly feetY: number;
  readonly standingReach: SpriteBounds;
  readonly offset: { readonly left: number; readonly top: number };
  /** Token-local Y of the standing figure's top pixel (negative when rising above the footprint's top edge). */
  readonly headTop: number;
  /** World pixels the standing figure rises above row 0's top edge (`Math.max(0, -headTop)`). */
  readonly topOverhang: number;
  /** World pixels any animation frame (including attacks) rises above row 0's top edge. */
  readonly fullTopOverhang: number;
  readonly clips: Readonly<Partial<Record<SpriteClipName, FigureClipTimeline>>>;
};

function clipTimelineOf(clip: SpritePngClip): FigureClipTimeline {
  const holds = [...clip.durations];
  let totalMs = 0;
  for (const d of holds) totalMs += d;
  const contactIndex = clip.contact !== undefined ? clip.contact : null;
  let contactMs: number | null = null;
  if (contactIndex !== null) {
    let sum = 0;
    for (let i = 0; i < contactIndex && i < holds.length; i += 1) sum += holds[i]!;
    contactMs = sum;
  }
  return {
    cells: [...clip.frames],
    holds,
    totalMs,
    contactIndex,
    contactMs,
  };
}

/**
 * Computes the uniform cell geometry, strip dimensions, token placement offset (anchor on footprint center line,
 * feet on bottom row at `FIGURE_FEET_Y` = 28 under Reading B), and per-clip timelines for `doc`.
 */
export function figureSheetOf(doc: SpritePngDoc): FigureSheet {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const m of doc.fileMeta) {
    if (m.offsetX < minX) minX = m.offsetX;
    if (m.offsetY < minY) minY = m.offsetY;
    if (m.offsetX + m.w > maxX) maxX = m.offsetX + m.w;
    if (m.offsetY + m.h > maxY) maxY = m.offsetY + m.h;
  }
  const cellW = maxX - minX;
  const cellH = maxY - minY;
  const placements: FigurePlacement[] = doc.fileMeta.map(m => ({
    x: m.offsetX - minX,
    y: m.offsetY - minY,
    w: m.w,
    h: m.h,
  }));
  const anchor: SpriteAnchor = {
    x: doc.anchor.x - minX,
    y: doc.anchor.y - minY,
  };
  const feetY = doc.feetY - minY;
  const standingReach: SpriteBounds = {
    minX: doc.standingReach.minX - minX,
    maxX: doc.standingReach.maxX - minX,
    minY: doc.standingReach.minY - minY,
    maxY: doc.standingReach.maxY - minY,
  };
  const footW = doc.footprint.w * FIGURE_TILE;
  const left = Math.floor(footW / 2) - anchor.x;
  const top = (doc.footprint.h - 1) * FIGURE_TILE + FIGURE_FEET_Y - feetY;
  const headTop = top + standingReach.minY;
  const topOverhang = Math.max(0, -headTop);
  const fullTopOverhang = Math.max(topOverhang, -(top + (doc.fullReach.minY - minY)));

  const clips: Partial<Record<SpriteClipName, FigureClipTimeline>> = {};
  for (const [name, clip] of Object.entries(doc.clips) as [SpriteClipName, SpritePngClip | undefined][]) {
    if (clip) clips[name] = clipTimelineOf(clip);
  }

  return {
    id: doc.id,
    cellW,
    cellH,
    stripW: doc.files.length * cellW,
    stripH: cellH,
    placements,
    anchor,
    feetY,
    standingReach,
    offset: { left, top },
    headTop,
    topOverhang,
    fullTopOverhang,
    clips,
  };
}

/** Precomputed `FigureSheet` lookup for every PNG-backed document id in `PNG_SPRITE_BY_ID`. */
export const FIGURE_SHEETS: Readonly<Record<SpritePngId, FigureSheet>> = Object.fromEntries(
  Object.entries(PNG_SPRITE_BY_ID).map(([id, doc]) => [id, figureSheetOf(doc)]),
) as Readonly<Record<SpritePngId, FigureSheet>>;

/** Returns the precomputed `FigureSheet` for `id`, or null when unknown. */
export const figureSheetById = (id: string | null | undefined): FigureSheet | null =>
  isSpritePngId(id) ? FIGURE_SHEETS[id] : null;

/**
 * Computes the 1:1 art-pixel crop offset `(left, top)` placing `sheet.standingReach` inside a square thumbnail of
 * `size` px without scaling (Rule 17): centered horizontally on standing reach, centered vertically when the figure
 * fits inside `size`, or aligned to `standingReach.minY` when taller so the head stays unclipped.
 */
export function figureThumbOffset(
  sheet: Pick<FigureSheet, 'standingReach'>,
  size: number = FIGURE_THUMB_SIZE,
): { readonly left: number; readonly top: number } {
  const { minX, maxX, minY, maxY } = sheet.standingReach;
  const reachW = maxX - minX + 1;
  const reachH = maxY - minY + 1;
  const left = Math.round((size - reachW) / 2) - minX;
  const top = reachH <= size ? Math.round((size - reachH) / 2) - minY : -minY;
  return { left, top };
}

/**
 * Chooses the attack or cast clip name for an ability from its typed fields only (never reading names):
 * - `shot` -> `shot`
 * - `blast`, `curse`, `support` -> `cast`
 * - `strike`: non-touch shape or slow/heavy pace (`cost.time > R.fight.cost.standard`) -> `cleave`; reach (`> 1` tile) -> `thrust`; else `slash`.
 */
export function clipForAbility(
  ability: Pick<Ability, 'kind' | 'shape' | 'range' | 'cost'>,
  R: { readonly fight: Pick<Rules['fight'], 'cost'> },
): 'slash' | 'thrust' | 'cleave' | 'shot' | 'cast' {
  if (ability.kind === 'shot') return 'shot';
  if (ability.kind === 'blast' || ability.kind === 'curse' || ability.kind === 'support') return 'cast';
  if (ability.shape.kind !== 'touch' || ability.cost.time > R.fight.cost.standard) return 'cleave';
  if (ability.shape.reach > 1 || ability.range > 1) return 'thrust';
  return 'slash';
}

/**
 * Resolves a requested clip timeline on `sheet`: exact clip when it has at least one frame, else the first available
 * attack clip in `SPRITE_ATTACK_CLIPS` order only when an attack clip was requested, else null.
 */
export function resolveFigureClip(
  sheet: FigureSheet,
  name: SpriteClipName,
): { readonly name: SpriteClipName; readonly clip: FigureClipTimeline } | null {
  const exact = sheet.clips[name];
  if (exact && exact.cells.length > 0) return { name, clip: exact };
  if (SPRITE_ATTACK_CLIPS.includes(name)) {
    for (const alt of SPRITE_ATTACK_CLIPS) {
      const found = sheet.clips[alt];
      if (found && found.cells.length > 0) return { name: alt, clip: found };
    }
  }
  return null;
}
