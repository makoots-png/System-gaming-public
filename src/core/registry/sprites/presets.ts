// presets.ts: 1-tap curated hunter look presets and pure randomizer helpers for the sprite picker.
// Pure core module: no DOM, no Math.random, no edge/view imports.
import type { IconKey } from '../icons.ts';
import { HUNTER_COLORS } from '../../rules.ts';
import { figureCanRecolor, figuresForFootprint, type SpritePngId } from './figure-sheet.ts';
import { MONSTER_FIGURE_COLORS } from './palettes.ts';
import { PNG_HUNTER_WARDROBE, type PngHunterWardrobeId } from './png-manifest.ts';
import type { SpriteFootprint } from './types.ts';

/** One 1-tap curated hunter appearance preset setting figure, color, and emblem together. */
export type HunterLookPreset = {
  readonly id: string;
  readonly label: string;
  readonly figure: PngHunterWardrobeId;
  readonly color: string;
  readonly emblem: IconKey;
};

/** Six 1-tap hunter look presets using the shipped Wesnoth hunter figures, hunter colors, and emblem icons. */
export const HUNTER_LOOK_PRESETS: readonly HunterLookPreset[] = [
  { id: 'shadow', label: 'Shadow', figure: 'hunter-assassin', color: '#c79bff', emblem: 'moon' },
  { id: 'vanguard', label: 'Vanguard', figure: 'hunter-shocktrooper', color: '#4dd8ff', emblem: 'shield' },
  { id: 'arcane', label: 'Arcane', figure: 'hunter-adept', color: '#4d8cff', emblem: 'bolt' },
  { id: 'reaper', label: 'Reaper', figure: 'hunter-necromancer', color: '#ff4d5e', emblem: 'skull' },
  { id: 'ranger', label: 'Ranger', figure: 'hunter-huntsman', color: '#59e6a8', emblem: 'wing' },
  { id: 'sovereign', label: 'Sovereign', figure: 'hunter-assassin-female', color: '#ffc94d', emblem: 'crown' },
];

const unitIndex = (r: number, len: number): number =>
  Math.min(len - 1, Math.max(0, Math.floor((Number.isFinite(r) ? r : 0) * len)));

/** Picks a valid hunter figure and color pair differing from `current`, given two unit values in [0, 1). */
export function randomHunterLook(
  current: { readonly figure: string; readonly color: string },
  rFig: number,
  rCol: number,
): { readonly figure: PngHunterWardrobeId; readonly color: string } {
  const fi = unitIndex(rFig, PNG_HUNTER_WARDROBE.length);
  const ci = unitIndex(rCol, HUNTER_COLORS.length);
  const fig = PNG_HUNTER_WARDROBE[fi]!;
  const col = HUNTER_COLORS[ci]!;
  if (fig === current.figure && col === current.color) {
    return {
      figure: PNG_HUNTER_WARDROBE[(fi + 1) % PNG_HUNTER_WARDROBE.length]!,
      color: col,
    };
  }
  return { figure: fig, color: col };
}

/**
 * Picks a footprint-matching monster figure and optional color (when recolorable) differing from `current`
 * whenever alternatives exist, given two unit values in [0, 1). Returns null when no PNG figure fits `foot`.
 */
export function randomMonsterLook(
  current: { readonly figure: string; readonly color: string },
  foot: SpriteFootprint | null | undefined,
  rFig: number,
  rCol: number,
): { readonly figure: SpritePngId; readonly color: string } | null {
  const figs = figuresForFootprint(foot);
  if (figs.length === 0) return null;
  const fi = unitIndex(rFig, figs.length);
  const ci = unitIndex(rCol, MONSTER_FIGURE_COLORS.length);
  const pickedFig = figs[fi]!;
  const pickedCol = figureCanRecolor(pickedFig) ? MONSTER_FIGURE_COLORS[ci]! : '';
  if (pickedFig === current.figure && pickedCol === current.color) {
    if (figs.length > 1) {
      const altFig = figs[(fi + 1) % figs.length]!;
      return { figure: altFig, color: figureCanRecolor(altFig) ? MONSTER_FIGURE_COLORS[ci]! : '' };
    }
    if (figureCanRecolor(pickedFig)) {
      return { figure: pickedFig, color: MONSTER_FIGURE_COLORS[(ci + 1) % MONSTER_FIGURE_COLORS.length]! };
    }
  }
  return { figure: pickedFig, color: pickedCol };
}
