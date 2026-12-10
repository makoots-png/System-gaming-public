// sheet-drag.ts: pure touch-tolerance, coyote-time, rubber-band, and bottom-sheet swipe-to-dismiss state machine.
// No DOM, no clock, no storage: src/views/motion.ts feeds pointer coordinates and scrollTop and executes the effects.

/** Pixels a touch moves before a press cancels (touch tolerance) or a sheet drag engages. */
export const TOUCH_SLOP = 10;
/** Edge-slip coyote margin (px) outside a button box on a touch lift that stayed within TOUCH_SLOP. */
export const COYOTE_PX = 8;
/** Window (ms) after a fabricated coyote click during which a late native click on the same button is dropped. */
export const COYOTE_DEDUP_MS = 400;
/** Initial upward drag resistance slope (0.25x rubber-band effect) past resting y = 0. */
export const RUBBER_FACTOR = 0.25;
/** Soft asymptotic ceiling (px) for upward rubber-band displacement. */
export const RUBBER_MAX = 48;
/** Minimum vertical-to-horizontal travel ratio required to lock a vertical sheet drag. */
export const AXIS_RATIO = 1.25;
/** Fraction of sheet height that dismisses on slow drag release, clamped to [DISMISS_MIN_PX, DISMISS_MAX_PX]. */
export const DISMISS_RATIO = 0.3;
export const DISMISS_MIN_PX = 72;
export const DISMISS_MAX_PX = 140;
/** Downward flick velocity (px/ms) that dismisses a sheet once dragged at least DISMISS_FLICK_MIN_PX. */
export const DISMISS_VELOCITY = 0.55;
export const DISMISS_FLICK_MIN_PX = 24;
/** Pause duration (ms) after which prior drag velocity decays to zero before lift. */
export const VELOCITY_STALE_MS = 80;

/** Axis-aligned rectangle in viewport pixels, for coyote-time lift checks. */
export type TouchBox = {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
};

/** True once pointer travel `(dx, dy)` exceeds `slop` px. */
export const exceedsTouchSlop = (dx: number, dy: number, slop: number = TOUCH_SLOP): boolean =>
  dx * dx + dy * dy > slop * slop;

/** True when `(x, y)` lies inside `box` or within `pad` px of its edges (edge-slip coyote time). */
export const withinCoyote = (x: number, y: number, box: TouchBox, pad: number = COYOTE_PX): boolean =>
  x >= box.left - pad && x <= box.right + pad && y >= box.top - pad && y <= box.bottom + pad;

/** Inputs to `shouldCoyoteClick` after a non-slopped touch lift. */
export type CoyoteLift = {
  readonly x: number;
  readonly y: number;
  readonly box: TouchBox;
  readonly clicked: boolean;
  readonly danger: boolean;
  readonly pad?: number;
};

/**
 * True when a non-slopped touch lift outside `box` should fabricate a click:
 * no native click already fired, the button is not `.danger` (D2), the box has non-zero size,
 * and `(x, y)` landed outside `box` within `COYOTE_PX` of its edges.
 */
export function shouldCoyoteClick(lift: CoyoteLift): boolean {
  if (lift.clicked || lift.danger) return false;
  const { left, top, right, bottom } = lift.box;
  if (right <= left || bottom <= top) return false;
  const inside = lift.x >= left && lift.x <= right && lift.y >= top && lift.y <= bottom;
  if (inside) return false;
  return withinCoyote(lift.x, lift.y, lift.box, lift.pad ?? COYOTE_PX);
}

/** True when a click at `nowMs` lands within `windowMs` after a fabricated coyote click at `coyoteAtMs`. */
export const isDuplicateAfterCoyote = (
  coyoteAtMs: number | null,
  nowMs: number,
  windowMs: number = COYOTE_DEDUP_MS,
): boolean => coyoteAtMs !== null && nowMs >= coyoteAtMs && nowMs - coyoteAtMs <= windowMs;

/** Maps raw drag offset to rendered translateY: 1:1 downward, 0.25x asymptotic rubber-band upward. */
export function rubberBand(rawY: number): number {
  if (rawY >= 0) return rawY;
  const pull = -rawY;
  return -RUBBER_MAX * (1 - 1 / (1 + (pull * RUBBER_FACTOR) / RUBBER_MAX));
}

/** Distance threshold (px) that dismisses a sheet of `height` px on slow release. */
export const dismissThreshold = (height: number): number =>
  Math.max(DISMISS_MIN_PX, Math.min(DISMISS_MAX_PX, Math.max(1, height) * DISMISS_RATIO));

/** True when a released sheet drag should dismiss rather than snap back. */
export const shouldDismissSheet = (offsetY: number, velocity: number, height: number): boolean =>
  offsetY >= dismissThreshold(height) || (offsetY >= DISMISS_FLICK_MIN_PX && velocity >= DISMISS_VELOCITY);

export type SheetDragState =
  | { readonly kind: 'idle' }
  | {
      readonly kind: 'armed';
      readonly id: number;
      readonly startX: number;
      readonly startY: number;
      readonly lastY: number;
      readonly lastT: number;
      readonly onHandle: boolean;
      readonly height: number;
    }
  | {
      readonly kind: 'dragging';
      readonly id: number;
      readonly anchorY: number;
      readonly lastY: number;
      readonly lastT: number;
      readonly velocity: number;
      readonly offsetY: number;
      readonly height: number;
    };

export const SHEET_DRAG_IDLE: SheetDragState = { kind: 'idle' };

export type SheetDragEvent =
  | {
      readonly kind: 'down';
      readonly id: number;
      readonly x: number;
      readonly y: number;
      readonly t: number;
      readonly onHandle: boolean;
      readonly scrollTop: number;
      readonly height: number;
    }
  | { readonly kind: 'move'; readonly id: number; readonly x: number; readonly y: number; readonly t: number; readonly scrollTop: number }
  | { readonly kind: 'up'; readonly id: number; readonly t: number }
  | { readonly kind: 'cancel'; readonly id: number };

export type SheetDragFx =
  | { readonly kind: 'capture'; readonly id: number }
  | { readonly kind: 'drag'; readonly offsetY: number; readonly progress: number }
  | { readonly kind: 'dismiss'; readonly offsetY: number }
  | { readonly kind: 'snapBack'; readonly offsetY: number };

export type SheetDragResult = {
  readonly state: SheetDragState;
  readonly fx: readonly SheetDragFx[];
};

const stay = (state: SheetDragState): SheetDragResult => ({ state, fx: [] });
const clamp01 = (n: number): number => (n <= 0 ? 0 : n >= 1 ? 1 : n);

/**
 * Pure transition for bottom-sheet swipe-to-dismiss.
 * Disambiguates vertical drag vs inner scroll: a drag from the handle tracks both down and rubber-banded up;
 * a touch on scrollable content only drags downward when `scrollTop <= 1`, never fighting upward or mid-list scroll.
 */
export function sheetDragStep(state: SheetDragState, event: SheetDragEvent): SheetDragResult {
  if (event.kind === 'down') {
    if (state.kind === 'dragging') return stay(state);
    if (state.kind === 'armed') return { state: SHEET_DRAG_IDLE, fx: [] };
    if (!event.onHandle && event.scrollTop > 1) return stay(SHEET_DRAG_IDLE);
    return {
      state: {
        kind: 'armed',
        id: event.id,
        startX: event.x,
        startY: event.y,
        lastY: event.y,
        lastT: event.t,
        onHandle: event.onHandle,
        height: Math.max(1, event.height),
      },
      fx: [],
    };
  }

  if (state.kind === 'idle' || event.id !== state.id) return stay(state);

  if (event.kind === 'cancel') {
    return state.kind === 'dragging'
      ? { state: SHEET_DRAG_IDLE, fx: [{ kind: 'snapBack', offsetY: state.offsetY }] }
      : { state: SHEET_DRAG_IDLE, fx: [] };
  }

  if (event.kind === 'up') {
    if (state.kind === 'armed') return { state: SHEET_DRAG_IDLE, fx: [] };
    const vel = event.t - state.lastT > VELOCITY_STALE_MS ? 0 : state.velocity;
    const fx: SheetDragFx = shouldDismissSheet(state.offsetY, vel, state.height)
      ? { kind: 'dismiss', offsetY: state.offsetY }
      : { kind: 'snapBack', offsetY: state.offsetY };
    return { state: SHEET_DRAG_IDLE, fx: [fx] };
  }

  // event.kind === 'move'
  if (state.kind === 'armed') {
    const dx = event.x - state.startX;
    const dy = event.y - state.startY;
    if (!exceedsTouchSlop(dx, dy)) {
      return { state: { ...state, lastY: event.y, lastT: event.t }, fx: [] };
    }
    if (Math.abs(dy) < Math.abs(dx) * AXIS_RATIO) return { state: SHEET_DRAG_IDLE, fx: [] };
    if (dy < 0 && !state.onHandle) return { state: SHEET_DRAG_IDLE, fx: [] };
    if (dy > 0 && !state.onHandle && event.scrollTop > 1) return { state: SHEET_DRAG_IDLE, fx: [] };
    const anchorY = state.startY + Math.sign(dy) * TOUCH_SLOP;
    const offsetY = rubberBand(event.y - anchorY);
    const dt = event.t - state.lastT;
    const velocity = dt > 0 && dt <= VELOCITY_STALE_MS ? (event.y - state.lastY) / dt : 0;
    const progress = clamp01(offsetY / state.height);
    return {
      state: {
        kind: 'dragging',
        id: state.id,
        anchorY,
        lastY: event.y,
        lastT: event.t,
        velocity,
        offsetY,
        height: state.height,
      },
      fx: [
        { kind: 'capture', id: state.id },
        { kind: 'drag', offsetY, progress },
      ],
    };
  }

  // state.kind === 'dragging'
  const offsetY = rubberBand(event.y - state.anchorY);
  const dt = event.t - state.lastT;
  const instV = dt > 0 ? (event.y - state.lastY) / dt : state.velocity;
  const velocity = dt > VELOCITY_STALE_MS ? 0 : dt > 0 ? state.velocity * 0.4 + instV * 0.6 : state.velocity;
  const progress = clamp01(offsetY / state.height);
  return {
    state: { ...state, lastY: event.y, lastT: event.t, velocity, offsetY },
    fx: [{ kind: 'drag', offsetY, progress }],
  };
}
