// tooltip-intent.ts: pure desktop tooltip hover-intent velocity gate and warm-group scan hysteresis.
// No DOM, no clock, no storage: src/views/tooltip.ts feeds pointer/focus events and executes the emitted effects.

/** Settled hover delay (ms) before a cold desktop tooltip opens once cursor speed is at or below MAX_HOVER_SPEED. */
export const SETTLE_DELAY_MS = 110;
/** Cursor speed ceiling (px/ms) for hover intent; faster sweeps reset the settle timer so accidental pops never fire. */
export const MAX_HOVER_SPEED = 0.6;
/** Warm-group grace window (ms) after leaving an open tooltip; entering another target inside this window opens at once (0 ms). */
export const WARM_GRACE_MS = 140;
/** Brief exit hysteresis (ms) before fading out on pointerout, preventing flicker across small gaps or token edges. */
export const EXIT_GRACE_MS = 70;
/** Minimum elapsed ms between pointer samples before evaluating velocity (accumulates displacement on high-Hz mice). */
export const SAMPLE_MIN_DT_MS = 4;
/** Maximum elapsed ms before a prior pointer sample is considered stale and re-anchored without resetting the timer. */
export const SAMPLE_MAX_DT_MS = 80;

export type TooltipIntent =
  | { readonly kind: 'idle' }
  | {
      readonly kind: 'pending';
      readonly x: number;
      readonly y: number;
      readonly t: number;
    }
  | { readonly kind: 'open'; readonly via: 'hover' | 'focus' }
  | { readonly kind: 'grace'; readonly warmUntil: number }
  | { readonly kind: 'warm'; readonly warmUntil: number };

export const TOOLTIP_INTENT_IDLE: TooltipIntent = { kind: 'idle' };

export type TooltipIntentEvent =
  | { readonly kind: 'over'; readonly sameTarget: boolean; readonly x: number; readonly y: number; readonly t: number }
  | { readonly kind: 'move'; readonly x: number; readonly y: number; readonly t: number }
  | { readonly kind: 'out'; readonly t: number }
  | { readonly kind: 'timer'; readonly t: number }
  | { readonly kind: 'focus' }
  | { readonly kind: 'reset' };

export type TooltipIntentFx =
  | { readonly kind: 'arm'; readonly ms: number }
  | { readonly kind: 'cancelTimer' }
  | { readonly kind: 'show'; readonly animate: boolean; readonly describe: boolean }
  | { readonly kind: 'fadeHide' }
  | { readonly kind: 'hardHide' };

export type TooltipIntentResult = {
  readonly state: TooltipIntent;
  readonly fx: readonly TooltipIntentFx[];
};

const stay = (state: TooltipIntent): TooltipIntentResult => ({ state, fx: [] });

/** Pointer speed in px/ms between two samples, or null when dt is too short (< SAMPLE_MIN_DT_MS) or stale (> SAMPLE_MAX_DT_MS). */
export function hoverSpeed(x0: number, y0: number, t0: number, x1: number, y1: number, t1: number): number | null {
  const dt = t1 - t0;
  if (dt < SAMPLE_MIN_DT_MS || dt > SAMPLE_MAX_DT_MS) return null;
  return Math.hypot(x1 - x0, y1 - y0) / dt;
}

/**
 * Pure transition for desktop hover-intent tooltips.
 * - Cold hover waits SETTLE_DELAY_MS while cursor speed stays <= MAX_HOVER_SPEED (fast sweeps re-arm and never pop).
 * - Leaving an open hover tooltip holds briefly for EXIT_GRACE_MS (zero flicker across narrow gaps/edges), then fades out
 *   while keeping a WARM_GRACE_MS warm-group window so scanning adjacent tokens or status chips opens at 0 ms with no re-fade.
 * - Keyboard focus opens immediately with aria-describedby; reset (Escape, pointerdown, scroll, route, focusout) hard-hides.
 */
export function tooltipIntentStep(state: TooltipIntent, event: TooltipIntentEvent): TooltipIntentResult {
  if (event.kind === 'reset') {
    return {
      state: TOOLTIP_INTENT_IDLE,
      fx: [{ kind: 'cancelTimer' }, { kind: 'hardHide' }],
    };
  }

  if (event.kind === 'focus') {
    return {
      state: { kind: 'open', via: 'focus' },
      fx: [{ kind: 'cancelTimer' }, { kind: 'show', animate: true, describe: true }],
    };
  }

  if (event.kind === 'over') {
    if (state.kind === 'open') {
      if (event.sameTarget) return stay(state);
      return {
        state: { kind: 'open', via: 'hover' },
        fx: [{ kind: 'cancelTimer' }, { kind: 'show', animate: false, describe: false }],
      };
    }

    if (state.kind === 'grace') {
      if (event.sameTarget) {
        return { state: { kind: 'open', via: 'hover' }, fx: [{ kind: 'cancelTimer' }] };
      }
      return {
        state: { kind: 'open', via: 'hover' },
        fx: [{ kind: 'cancelTimer' }, { kind: 'show', animate: false, describe: false }],
      };
    }

    if (state.kind === 'warm' && event.t <= state.warmUntil) {
      return {
        state: { kind: 'open', via: 'hover' },
        fx: [{ kind: 'cancelTimer' }, { kind: 'show', animate: false, describe: false }],
      };
    }

    if (state.kind === 'pending' && event.sameTarget) {
      return stay(state);
    }

    return {
      state: { kind: 'pending', x: event.x, y: event.y, t: event.t },
      fx: [{ kind: 'arm', ms: SETTLE_DELAY_MS }],
    };
  }

  if (event.kind === 'move') {
    if (state.kind !== 'pending') return stay(state);
    const dt = event.t - state.t;
    if (dt < SAMPLE_MIN_DT_MS) return stay(state);
    if (dt > SAMPLE_MAX_DT_MS) {
      return stay({ kind: 'pending', x: event.x, y: event.y, t: event.t });
    }
    const speed = Math.hypot(event.x - state.x, event.y - state.y) / dt;
    const next: TooltipIntent = { kind: 'pending', x: event.x, y: event.y, t: event.t };
    if (speed > MAX_HOVER_SPEED) {
      return { state: next, fx: [{ kind: 'arm', ms: SETTLE_DELAY_MS }] };
    }
    return stay(next);
  }

  if (event.kind === 'out') {
    if (state.kind === 'pending') {
      return { state: TOOLTIP_INTENT_IDLE, fx: [{ kind: 'cancelTimer' }] };
    }
    if (state.kind === 'open' && state.via === 'hover') {
      return {
        state: { kind: 'grace', warmUntil: event.t + WARM_GRACE_MS },
        fx: [{ kind: 'arm', ms: EXIT_GRACE_MS }],
      };
    }
    return stay(state);
  }

  // event.kind === 'timer'
  if (state.kind === 'pending') {
    return {
      state: { kind: 'open', via: 'hover' },
      fx: [{ kind: 'show', animate: true, describe: false }],
    };
  }
  if (state.kind === 'grace') {
    return {
      state: { kind: 'warm', warmUntil: state.warmUntil },
      fx: [{ kind: 'fadeHide' }],
    };
  }
  return stay(state);
}
