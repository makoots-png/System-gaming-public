// row-figure.ts: which PNG map figure (and team color) a fight row draws with (beside row-icon.ts).
// The GM's phone answers it from the row with `rowFigure`, and the fight doc carries that answer on every row
// (`FightDocRow.figure`, `FightDocRow.figureColor`), so a player's phone draws what the GM's draws with nothing to
// work out. Pure.
import { activeClass } from '../hunter/class-locker.ts';
import type { ClassLocker } from '../hunter/class-locker.ts';
import type { IconKey } from '../registry/icons.ts';
import { isClassName } from '../registry/jobs.ts';
import type { MonsterType } from '../registry/monster-types.ts';
import { SEEDS } from '../registry/monsters.ts';
import {
  PNG_CLASS_DEFAULTS,
  PNG_SEED_TABLE,
  PNG_SPRITE_BY_ID,
  PNG_TYPE_TABLE,
  type PngEnemyDocId,
  type PngHunterWardrobeId,
} from '../registry/sprites/png-manifest.ts';
import { isEnemyFigureId, isHunterFigureId, type SpritePngId } from '../registry/sprites/figure-sheet.ts';
import type { SpriteFootprint } from '../registry/sprites/types.ts';
import { HUNTER_COLORS } from '../rules.ts';
import type { Body } from './effect-ops.ts';

/** Fallback hunter body for unclassed hunters and custom job labels outside the 36 built-in classes. */
export const DEFAULT_HUNTER_FIGURE: PngHunterWardrobeId = 'hunter-assassin';

const DEFAULT_FOOTPRINT: SpriteFootprint = { w: 1, h: 1 };

const SEED_SLUG_BY_NAME: ReadonlyMap<string, string> = new Map(
  SEEDS.map(([slug, name]) => [name.trim().toLowerCase(), slug]),
);

/** The hunter sheet fields read when resolving a hunter row's map figure and team color. */
export type FigureHolder = {
  readonly figure?: string;
  readonly color?: string;
  readonly job?: string | null;
  readonly jobDone?: string | null;
  readonly classes?: ClassLocker;
};

/** Resolved map figure id and optional hunter team-color hex for a fight row. */
export type RowFigure = {
  readonly figure: SpritePngId;
  readonly color: string | null;
};

/**
 * Resolves a hunter's PNG figure id: explicit `Hunter.figure` when valid, else `PNG_CLASS_DEFAULTS` for the active
 * built-in class (`earned` or matching `label`), else `DEFAULT_HUNTER_FIGURE` (`hunter-assassin`).
 */
export function hunterFigure(h: FigureHolder): PngHunterWardrobeId {
  if (isHunterFigureId(h.figure)) return h.figure;
  const ac = activeClass({ job: h.job ?? null, jobDone: h.jobDone ?? null, classes: h.classes ?? {} });
  if (ac.kind !== 'none' && isClassName(ac.name)) return PNG_CLASS_DEFAULTS[ac.name];
  return DEFAULT_HUNTER_FIGURE;
}

/**
 * Resolves a monster's PNG figure id at row creation (`rows.ts:monsterRows`):
 * - Seeded monster (by `seed:<slug>` id, or matching built-in seed name when no GM icon is picked): `PNG_SEED_TABLE`
 *   entry (`'icon'` -> null).
 * - Non-seed custom monster with a GM-picked icon: null (keeps the disc).
 * - Non-seed custom monster without a GM-picked icon: `PNG_TYPE_TABLE` by lowercased monster type (`'icon'` -> null).
 */
export function monsterFigure(m: {
  readonly id?: string | null;
  readonly name: string;
  readonly type?: string;
  readonly icon?: IconKey;
}): PngEnemyDocId | null {
  const idSlug = typeof m.id === 'string' && m.id.startsWith('seed:') ? m.id.slice('seed:'.length) : null;
  const slug = idSlug ?? (!m.icon ? SEED_SLUG_BY_NAME.get(m.name.trim().toLowerCase()) ?? null : null);
  if (slug && Object.hasOwn(PNG_SEED_TABLE, slug)) {
    const hit = PNG_SEED_TABLE[slug]!;
    return hit === 'icon' ? null : hit;
  }
  if (m.icon) return null;
  const typeKey = (m.type ?? '').trim().toLowerCase();
  if (typeKey && Object.hasOwn(PNG_TYPE_TABLE, typeKey)) {
    const hit = PNG_TYPE_TABLE[typeKey as MonsterType];
    return hit === 'icon' ? null : hit;
  }
  return null;
}

function fitsFootprint(id: SpritePngId, foot: SpriteFootprint): boolean {
  const doc = PNG_SPRITE_BY_ID[id];
  return Boolean(doc && doc.footprint.w === foot.w && doc.footprint.h === foot.h);
}

/**
 * A fight row's map figure and optional team color:
 * - Shadows, summons, and NPCs (`kind: 'hunter'` with monster origin): null in Cut 1.
 * - Monsters: `origin.figure` when set and its document footprint matches the row's footprint (keeps 2x2/3x3 on discs
 *   until footprints land).
 * - Hunters: `hunterFigure(hunter)` and valid `HUNTER_COLORS` color (or null for default rank/System color); null when
 *   the hunter's sheet is not on this phone or footprint does not match.
 */
export function rowFigure(
  b: Pick<Body, 'kind' | 'origin'>,
  hunter: FigureHolder | null,
  foot: SpriteFootprint = DEFAULT_FOOTPRINT,
): RowFigure | null {
  if (b.kind === 'shadow' || b.kind === 'summon') return null;
  if (b.origin.kind === 'monster') {
    if (b.kind !== 'monster') return null;
    const id = b.origin.figure;
    if (!isEnemyFigureId(id) || !fitsFootprint(id, foot)) return null;
    return { figure: id, color: null };
  }
  if (b.kind !== 'hunter' || !hunter) return null;
  const id = hunterFigure(hunter);
  if (!fitsFootprint(id, foot)) return null;
  const color = typeof hunter.color === 'string' && HUNTER_COLORS.includes(hunter.color) ? hunter.color : null;
  return { figure: id, color };
}
