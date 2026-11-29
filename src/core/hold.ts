// hold.ts: pure press-and-hold gesture state machine (`idle` <-> `holding`).
// Used by Ledger stance, proxy, absent, and walkaway controls so a short tap does nothing and only a full hold commits.
// Pure: no DOM, no timers, no storage, no imports from edge or views.

/** Pointer identifier (DOM PointerEvent.pointerId or a keyboard key token such as 'key:Space'). */
export type HoldPointer = number | string;

/** State of one press-and-hold gesture. */
export type HoldState =
  | { readonly at: 'idle' }
  | { readonly at: 'holding'; readonly id: string; readonly pointerId: HoldPointer; readonly t0: number };

/** Initial idle hold state. */
export const HOLD_IDLE: HoldState = { at: 'idle' };

/** Events that drive the press-and-hold machine. */
export type HoldEvent =
  | { readonly type: 'down'; readonly id: string; readonly pointerId: HoldPointer; readonly t: number }
  | { readonly type: 'up'; readonly pointerId: HoldPointer; readonly t: number }
  | { readonly type: 'cancel' }
  | { readonly type: 'due'; readonly t: number };

/** Side-effect signal returned by `holdStep`. */
export type HoldOutcome =
  | { readonly kind: 'none' }
  | { readonly kind: 'short'; readonly id: string }
  | { readonly kind: 'commit'; readonly id: string };

/** Result of one transition in `holdStep`. */
export type HoldStep = {
  readonly state: HoldState;
  readonly outcome: HoldOutcome;
};

const NONE: HoldOutcome = { kind: 'none' };

/**
 * Pure transition for a press-and-hold button requiring `ms` milliseconds of continuous hold:
 * - `down` starts holding when idle; while already holding, a second pointer or repeat down is ignored.
 * - `up` for the active pointer returns to idle: `{ kind: 'short', id }` when released before `ms`, or `{ kind: 'commit', id }` once `event.t - state.t0 >= ms` (so a full hold commits even if release wins the race with the due timer).
 * - `cancel` returns to idle with `{ kind: 'none' }` (pointer cancel, lost capture, page hidden, timer 0:00, DOM rebuild).
 * - `due` commits once and returns to idle only when `event.t - state.t0 >= ms`; an early `due` stays holding.
 */
export function holdStep(state: HoldState, event: HoldEvent, ms: number): HoldStep {
  if (state.at === 'idle') {
    if (event.type === 'down') {
      return {
        state: { at: 'holding', id: event.id, pointerId: event.pointerId, t0: event.t },
        outcome: NONE,
      };
    }
    return { state: HOLD_IDLE, outcome: NONE };
  }

  switch (event.type) {
    case 'down':
      // Ignore a second pointer or key repeat while a hold is already active.
      return { state, outcome: NONE };

    case 'up':
      if (event.pointerId !== state.pointerId) {
        return { state, outcome: NONE };
      }
      if (event.t - state.t0 < ms) {
        return { state: HOLD_IDLE, outcome: { kind: 'short', id: state.id } };
      }
      return { state: HOLD_IDLE, outcome: { kind: 'commit', id: state.id } };

    case 'cancel':
      return { state: HOLD_IDLE, outcome: NONE };

    case 'due':
      if (event.t - state.t0 >= ms) {
        return { state: HOLD_IDLE, outcome: { kind: 'commit', id: state.id } };
      }
      return { state, outcome: NONE };
  }
}

/** Progress fraction in `[0, 1]` for painting the visible hold fill while holding. */
export function holdProgress(state: HoldState, now: number, ms: number): number {
  if (state.at !== 'holding' || ms <= 0) return 0;
  return Math.max(0, Math.min(1, (now - state.t0) / ms));
}
