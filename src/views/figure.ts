// figure.ts: typed DOM mount and clip player for PNG-backed map figures (Fable proposal section 1, Neon experience
// spec). Mounts the baked strip inside `.mp-fig > .mp-strip` (a child of `.mp-disc` after `.mp-stag`, pointer-events
// none), sets class `fig` on `.mp-tok` only after the bake resolves, runs looping idles with deterministic per-id
// phase via `motion.frames`, handles `down` clips/fallback dimming, and restarts idle after one-shot clips.

import type { FigureFacing } from '../core/combat/map-view.ts';
import {
  FIGURE_CHEVRON_ABOVE_HEAD,
  FIGURE_CONTACT_CAP_MS,
  FIGURE_HITSTOP_MS,
  isSpritePngId,
  resolveFigureClip,
  type SpritePngId,
} from '../core/registry/sprites/figure-sheet.ts';
import { SPRITE_ATTACK_CLIPS, type SpriteClipName } from '../core/registry/sprites/types.ts';
import { isSpriteFailed, loadSpriteStrip, peekSpriteStrip, stripKey, type BakedStrip } from '../edge/sprites.ts';
import * as motion from './motion.ts';

/** `.mp-disc` is `calc(100% - 6px)` centered inside `.mp-tok`, so its origin sits 3 px inside the tile top-left. */
const DISC_INSET = 3;
/** Fallback lunge geometry and timing for figures without an attack clip (e.g. Kamish): 12 px out and back over 160 ms, contact at 70 ms. */
const LUNGE_PX = 12;
const LUNGE_MS = 160;
const LUNGE_CONTACT_MS = 70;

type MountedFigure = {
  gen: number;
  shotSeq: number;
  tokenId: string;
  wantKey: string | null;
  loadingKey: string | null;
  bakedKey: string | null;
  strip: BakedStrip | null;
  facing: FigureFacing;
  facingTf: string | null;
  down: boolean;
  clip: 'none' | 'idle' | 'down' | 'oneshot' | 'move';
  figEl: HTMLElement | null;
  stripEl: HTMLElement | null;
};

/** Per-token mounted figure state on screen (named in tests/lint.test.ts). */
const mounted = new WeakMap<HTMLElement, MountedFigure>();

/** Deterministic phase offset in `0..totalMs - 1` from a token id so identical figures idle out of phase. */
export function idlePhaseMs(tokenId: string, totalMs: number): number {
  if (totalMs <= 0) return 0;
  const h = Array.from(tokenId).reduce((acc, ch) => Math.imul(acc ^ ch.charCodeAt(0), 16777619), 2166136261);
  return (h >>> 0) % totalMs;
}

/** True when `node` already holds the baked strip for `(figure, color)` or it is synchronously cached in memory. */
export function isFigureMounted(
  node: HTMLElement,
  figure: SpritePngId | null | undefined,
  color: string | null | undefined,
): boolean {
  if (!figure || !isSpritePngId(figure)) return false;
  const { key } = stripKey(figure, color);
  const state = mounted.get(node);
  if (state && state.bakedKey === key) return true;
  return peekSpriteStrip(figure, color) !== null;
}

function partsOf(node: HTMLElement, state?: MountedFigure): { readonly fig: HTMLElement; readonly strip: HTMLElement } | null {
  if (state?.figEl && state.stripEl && state.figEl.parentElement && state.stripEl.parentElement === state.figEl) {
    return { fig: state.figEl, strip: state.stripEl };
  }
  const fig = node.querySelector<HTMLElement>('.mp-fig');
  const strip = fig ? fig.querySelector<HTMLElement>('.mp-strip') : null;
  if (fig && strip && state) {
    state.figEl = fig;
    state.stripEl = strip;
  }
  return fig && strip ? { fig, strip } : null;
}

function startIdle(node: HTMLElement, stripEl: HTMLElement, strip: BakedStrip, state: MountedFigure): void {
  state.clip = 'idle';
  if (node.dataset['figClip'] !== 'idle') node.dataset['figClip'] = 'idle';
  stripEl.style.transform = 'translateX(0px)';
  const idle = strip.sheet.clips.idle;
  if (!idle || idle.cells.length < 2 || motion.reduced()) {
    motion.stop(stripEl);
    return;
  }
  const delay = -idlePhaseMs(state.tokenId, idle.totalMs);
  void motion.frames(stripEl, idle.cells, idle.holds, { cellW: strip.cellW, loop: true, delay });
}

function applyStrip(node: HTMLElement, strip: BakedStrip, wantKey: string, state: MountedFigure, down: boolean): void {
  const parts = partsOf(node, state);
  if (!parts) return;
  const { fig, strip: stripEl } = parts;
  const { sheet } = strip;
  const downClip = sheet.clips.down;

  if (state.bakedKey !== wantKey || state.strip !== strip) {
    fig.style.width = `${sheet.cellW}px`;
    fig.style.height = `${sheet.cellH}px`;
    fig.style.left = `${sheet.offset.left - DISC_INSET}px`;
    fig.style.top = `${sheet.offset.top - DISC_INSET}px`;
    fig.style.transformOrigin = `${sheet.anchor.x}px ${sheet.anchor.y}px`;
    stripEl.style.width = `${strip.stripW}px`;
    stripEl.style.height = `${strip.stripH}px`;
    stripEl.style.backgroundImage = `url("${strip.url}")`;
    stripEl.style.backgroundSize = `${strip.stripW}px ${strip.stripH}px`;
    node.style.setProperty('--fig-top', `${sheet.headTop - FIGURE_CHEVRON_ABOVE_HEAD}px`);
    node.dataset['figId'] = strip.id;
    fig.classList.toggle('has-down', Boolean(downClip));
    state.bakedKey = wantKey;
    state.strip = strip;
    state.clip = 'none';
    state.facingTf = null;
  }

  const tf = state.facing === -1 ? 'scaleX(-1)' : '';
  if (state.facingTf !== tf) {
    fig.style.transform = tf;
    state.facingTf = tf;
  }
  if (!node.classList.contains('fig')) node.classList.add('fig');

  const wasDown = state.down;
  state.down = down;

  if (down) {
    if (state.clip !== 'down') state.shotSeq += 1;
    if (node.dataset['figClip'] !== 'down') node.dataset['figClip'] = 'down';
    if (downClip && downClip.cells.length > 0) {
      const lastCell = downClip.cells[downClip.cells.length - 1]!;
      stripEl.style.transform = `translateX(${-lastCell * strip.cellW}px)`;
      if (state.clip !== 'down') {
        state.clip = 'down';
        if (!wasDown && !motion.reduced() && downClip.cells.length >= 2) {
          void motion.frames(stripEl, downClip.cells, downClip.holds, { cellW: strip.cellW, loop: false, hold: true });
        } else {
          motion.stop(stripEl);
        }
      }
    } else {
      motion.stop(stripEl);
      stripEl.style.transform = '';
      state.clip = 'down';
    }
    return;
  }

  if (state.clip === 'oneshot' || state.clip === 'move') return;
  if (motion.reduced()) {
    motion.stop(stripEl);
    stripEl.style.transform = 'translateX(0px)';
    state.clip = 'idle';
    if (node.dataset['figClip'] !== 'idle') node.dataset['figClip'] = 'idle';
    return;
  }
  const idle = sheet.clips.idle;
  const needsIdle =
    state.clip !== 'idle' ||
    (Boolean(idle && idle.cells.length >= 2) && !motion.isAnimating(stripEl));
  if (needsIdle) startIdle(node, stripEl, strip, state);
}

/** Resets `.mp-fig` on `node`, stops any strip animation, and returns the token to its disc look. */
export function clearFigure(node: HTMLElement): void {
  const state = mounted.get(node);
  if (!state && !node.classList.contains('fig') && !node.dataset['figId']) return;
  if (state) {
    state.gen += 1;
    state.wantKey = null;
    state.loadingKey = null;
    state.bakedKey = null;
    state.strip = null;
    state.facingTf = null;
    state.clip = 'none';
  }
  if (node.classList.contains('fig')) node.classList.remove('fig');
  if (node.dataset['figId'] !== undefined) delete node.dataset['figId'];
  if (node.dataset['figClip'] !== undefined) delete node.dataset['figClip'];
  node.style.removeProperty('--fig-top');
  const parts = partsOf(node, state);
  if (!parts) return;
  motion.stop(parts.fig);
  motion.stop(parts.strip);
  parts.fig.classList.remove('has-down');
  parts.fig.style.cssText = '';
  parts.strip.style.cssText = '';
}

/**
 * Synchronizes a map token's `.mp-fig` with its resolved figure, team color, facing, and down state.
 * Keeps the disc visible until the strip bake resolves; on failure keeps the disc.
 */
export function syncFigure(
  node: HTMLElement,
  opts: {
    readonly tokenId: string;
    readonly figure: SpritePngId | null;
    readonly color: string | null;
    readonly facing: FigureFacing;
    readonly down: boolean;
  },
): void {
  if (!opts.figure || !isSpritePngId(opts.figure)) {
    clearFigure(node);
    return;
  }
  const { key: wantKey } = stripKey(opts.figure, opts.color);
  const state: MountedFigure = mounted.get(node) ?? {
    gen: 0,
    shotSeq: 0,
    tokenId: opts.tokenId,
    wantKey: null,
    loadingKey: null,
    bakedKey: null,
    strip: null,
    facing: opts.facing,
    facingTf: null,
    down: opts.down,
    clip: 'none',
    figEl: null,
    stripEl: null,
  };
  mounted.set(node, state);
  state.tokenId = opts.tokenId;
  state.facing = opts.facing;

  if (state.wantKey !== wantKey) {
    state.gen += 1;
    state.wantKey = wantKey;
    state.loadingKey = null;
    state.bakedKey = null;
    state.strip = null;
    state.clip = 'none';
    state.down = opts.down;
  }

  const cached = peekSpriteStrip(opts.figure, opts.color);
  if (cached) {
    applyStrip(node, cached, wantKey, state, opts.down);
    return;
  }

  // Not baked yet: keep the disc shown while the async bake runs, and skip refetching keys inside their retry wait.
  node.classList.remove('fig');
  state.down = opts.down;
  if (isSpriteFailed(opts.figure, opts.color)) return;
  if (state.loadingKey === wantKey) return;
  state.loadingKey = wantKey;
  const gen = state.gen;
  const current = state;
  void loadSpriteStrip(opts.figure, opts.color).then(strip => {
    if (mounted.get(node) !== current || current.gen !== gen || !node.isConnected) return;
    current.loadingKey = null;
    if (!strip) {
      clearFigure(node);
      return;
    }
    applyStrip(node, strip, wantKey, current, current.down);
  });
}

/**
 * Plays a one-shot clip on a mounted figure (for attacks, casts, or hurt) and restarts the idle loop when done.
 * Under reduced motion or when the clip has fewer than two frames, returns at once without disturbing the still.
 */
export function playFigureClip(
  node: HTMLElement,
  clipName: SpriteClipName,
  opts?: { readonly holdLast?: boolean; readonly extraHoldAt?: { readonly index: number; readonly ms: number } },
): motion.Move {
  const state = mounted.get(node);
  const strip = state?.strip;
  if (!state || !strip || state.down || motion.reduced()) return Promise.resolve();
  const clip = strip.sheet.clips[clipName];
  if (!clip || clip.cells.length < 2) return Promise.resolve();
  const parts = partsOf(node);
  if (!parts) return Promise.resolve();

  const holds = [...clip.holds];
  if (opts?.extraHoldAt && opts.extraHoldAt.index >= 0 && opts.extraHoldAt.index < holds.length) {
    holds[opts.extraHoldAt.index] = (holds[opts.extraHoldAt.index] ?? 0) + Math.max(0, opts.extraHoldAt.ms);
  }
  state.clip = 'oneshot';
  node.dataset['figClip'] = clipName;
  const gen = state.gen;
  const shotSeq = ++state.shotSeq;
  return motion
    .frames(parts.strip, clip.cells, holds, {
      cellW: strip.cellW,
      loop: false,
      hold: Boolean(opts?.holdLast),
    })
    .then(() => {
      if (
        mounted.get(node) !== state ||
        state.gen !== gen ||
        state.shotSeq !== shotSeq ||
        !node.isConnected ||
        state.down ||
        opts?.holdLast
      ) {
        return;
      }
      startIdle(node, parts.strip, strip, state);
    });
}

/**
 * Resolves and plays an attack or cast clip on `node` with a 50 ms visual hitstop on the contact frame.
 * When a mounted figure has no attack clip (e.g. Kamish), plays a 12 px, 160 ms `motion.along` lunge on `.mp-fig`
 * toward `toward` (falling back to `facing`) with a 70 ms contact delay.
 * Returns the capped contact delay in ms (at most `FIGURE_CONTACT_CAP_MS`), or 0 under reduced motion or when nothing runs.
 */
export function playFigureAction(
  node: HTMLElement,
  kind: SpriteClipName,
  toward?: { readonly dx: number; readonly dy: number } | null,
): number {
  const state = mounted.get(node);
  const strip = state?.strip;
  if (!state || !strip || state.down || motion.reduced()) return 0;
  const resolved = resolveFigureClip(strip.sheet, kind);
  if (!resolved || resolved.clip.cells.length < 2) {
    if (!SPRITE_ATTACK_CLIPS.includes(kind)) return 0;
    const parts = partsOf(node);
    if (!parts) return 0;
    const dx = toward ? toward.dx : state.facing;
    const dy = toward ? toward.dy : 0;
    const len = Math.hypot(dx, dy);
    const lx = Math.round((len > 0 ? dx / len : state.facing) * LUNGE_PX);
    const ly = Math.round((len > 0 ? dy / len : 0) * LUNGE_PX);
    const flip = state.facing === -1 ? 'scaleX(-1)' : '';
    const base = flip || 'none';
    const peak = `translate(${lx}px,${ly}px)${flip ? ` ${flip}` : ''}`;
    void motion.along(parts.fig, [base, peak, base], { ms: LUNGE_MS });
    return LUNGE_CONTACT_MS;
  }
  const extraHoldAt =
    resolved.clip.contactIndex !== null ? { index: resolved.clip.contactIndex, ms: FIGURE_HITSTOP_MS } : undefined;
  void playFigureClip(node, resolved.name, extraHoldAt ? { extraHoldAt } : undefined);
  return resolved.clip.contactMs !== null ? Math.min(FIGURE_CONTACT_CAP_MS, Math.max(0, resolved.clip.contactMs)) : 0;
}

/** Plays the figure's `hurt` clip once (when the sheet has one) and restarts idle when done. */
export function playFigureHurt(node: HTMLElement): void {
  void playFigureClip(node, 'hurt');
}

/**
 * Loops the figure's `move` clip (e.g. nightgaunt) for the duration of `movePromise`, then restarts idle.
 * Figures without a multi-frame `move` clip stay on their current still or idle while carried.
 */
export function playFigureMove(node: HTMLElement, movePromise: motion.Move): void {
  const state = mounted.get(node);
  const strip = state?.strip;
  if (!state || !strip || state.down || motion.reduced()) return;
  const moveClip = strip.sheet.clips.move;
  if (!moveClip || moveClip.cells.length < 2) return;
  const parts = partsOf(node);
  if (!parts) return;

  state.clip = 'move';
  node.dataset['figClip'] = 'move';
  const gen = state.gen;
  const shotSeq = ++state.shotSeq;
  void motion.frames(parts.strip, moveClip.cells, moveClip.holds, { cellW: strip.cellW, loop: true });
  void movePromise.then(() => {
    if (
      mounted.get(node) !== state ||
      state.gen !== gen ||
      state.shotSeq !== shotSeq ||
      !node.isConnected ||
      state.down
    ) {
      return;
    }
    startIdle(node, parts.strip, strip, state);
  });
}
