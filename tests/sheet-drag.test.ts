// Pure unit tests for src/core/sheet-drag.ts: touch tolerance, coyote time, upward rubber-band,
// vertical gesture disambiguation against inner scroll, velocity/distance dismiss, and pointercancel rollback.
import { describe, expect, test } from 'bun:test';
import {
  COYOTE_DEDUP_MS,
  COYOTE_PX,
  DISMISS_MAX_PX,
  DISMISS_MIN_PX,
  RUBBER_FACTOR,
  RUBBER_MAX,
  SHEET_DRAG_IDLE,
  TOUCH_SLOP,
  dismissThreshold,
  exceedsTouchSlop,
  isDuplicateAfterCoyote,
  rubberBand,
  sheetDragStep,
  shouldCoyoteClick,
  shouldDismissSheet,
  withinCoyote,
} from '../src/core/sheet-drag.ts';

describe('touch tolerance and coyote time', () => {
  test('exceedsTouchSlop stays false up to 10 px and flips past it', () => {
    expect(TOUCH_SLOP).toBe(10);
    expect(exceedsTouchSlop(0, 0)).toBe(false);
    expect(exceedsTouchSlop(6, 8)).toBe(false); // hypot = 10 exact
    expect(exceedsTouchSlop(10, 0)).toBe(false);
    expect(exceedsTouchSlop(10.1, 0)).toBe(true);
    expect(exceedsTouchSlop(8, 7)).toBe(true); // hypot = 10.63
  });

  test('withinCoyote allows small edge slips up to COYOTE_PX and rejects further drift', () => {
    const box = { left: 20, top: 100, right: 120, bottom: 144 };
    expect(withinCoyote(50, 120, box)).toBe(true);
    expect(withinCoyote(20 - COYOTE_PX, 144 + COYOTE_PX, box)).toBe(true);
    expect(withinCoyote(20 - COYOTE_PX - 1, 120, box)).toBe(false);
    expect(withinCoyote(50, 144 + COYOTE_PX + 1, box)).toBe(false);
  });

  test('shouldCoyoteClick fires only on non-danger edge slips with no native click', () => {
    const box = { left: 20, top: 100, right: 120, bottom: 144 };
    // Non-danger edge slip 3 px below bottom edge -> fires
    expect(shouldCoyoteClick({ x: 60, y: 147, box, clicked: false, danger: false })).toBe(true);
    // D2: .danger button is exempt from coyote tap
    expect(shouldCoyoteClick({ x: 60, y: 147, box, clicked: false, danger: true })).toBe(false);
    // Native click already fired -> never fabricates a second click
    expect(shouldCoyoteClick({ x: 60, y: 147, box, clicked: true, danger: false })).toBe(false);
    // Lift inside box -> not an edge slip
    expect(shouldCoyoteClick({ x: 60, y: 120, box, clicked: false, danger: false })).toBe(false);
    // Lift beyond COYOTE_PX -> outside coyote band
    expect(shouldCoyoteClick({ x: 60, y: 144 + COYOTE_PX + 1, box, clicked: false, danger: false })).toBe(false);
    // Collapsed box -> never fires
    expect(shouldCoyoteClick({ x: 20, y: 103, box: { left: 20, top: 100, right: 20, bottom: 100 }, clicked: false, danger: false })).toBe(false);
  });

  test('isDuplicateAfterCoyote matches late clicks within COYOTE_DEDUP_MS (400 ms) and expires after', () => {
    expect(COYOTE_DEDUP_MS).toBe(400);
    expect(isDuplicateAfterCoyote(null, 100)).toBe(false);
    expect(isDuplicateAfterCoyote(1000, 1000)).toBe(true);
    expect(isDuplicateAfterCoyote(1000, 1400)).toBe(true);
    expect(isDuplicateAfterCoyote(1000, 1401)).toBe(false);
    expect(isDuplicateAfterCoyote(1000, 999)).toBe(false);
  });
});

describe('rubber-band and dismiss thresholds', () => {
  test('rubberBand is 1:1 downward and ~0.25x damped upward, bounded by -RUBBER_MAX', () => {
    expect(rubberBand(0)).toBe(0);
    expect(rubberBand(60)).toBe(60);
    const small = rubberBand(-4);
    expect(small).toBeLessThan(0);
    expect(Math.abs(small / -4 - RUBBER_FACTOR)).toBeLessThan(0.01);
    const huge = rubberBand(-10_000);
    expect(huge).toBeGreaterThan(-RUBBER_MAX);
    expect(huge).toBeLessThan(-RUBBER_MAX + 1);
  });

  test('dismissThreshold clamps between DISMISS_MIN_PX and DISMISS_MAX_PX', () => {
    expect(dismissThreshold(100)).toBe(DISMISS_MIN_PX);
    expect(dismissThreshold(300)).toBe(90);
    expect(dismissThreshold(800)).toBe(DISMISS_MAX_PX);
    expect(shouldDismissSheet(89, 0, 300)).toBe(false);
    expect(shouldDismissSheet(90, 0, 300)).toBe(true);
    expect(shouldDismissSheet(30, 0.7, 300)).toBe(true);
    expect(shouldDismissSheet(12, 1.2, 300)).toBe(false); // too short for a flick
  });
});

describe('sheetDragStep state machine', () => {
  test('ignores content drags when scrollTop > 1, but still drags from handle', () => {
    const ignored = sheetDragStep(SHEET_DRAG_IDLE, { kind: 'down', id: 1, x: 100, y: 200, t: 0, onHandle: false, scrollTop: 24, height: 320 });
    expect(ignored.state).toEqual(SHEET_DRAG_IDLE);
    expect(ignored.fx).toEqual([]);

    const handle = sheetDragStep(SHEET_DRAG_IDLE, { kind: 'down', id: 1, x: 100, y: 12, t: 0, onHandle: true, scrollTop: 24, height: 320 });
    expect(handle.state.kind).toBe('armed');
    const moved = sheetDragStep(handle.state, { kind: 'move', id: 1, x: 100, y: 50, t: 30, scrollTop: 24 });
    expect(moved.state.kind).toBe('dragging');
    expect(moved.fx[0]).toEqual({ kind: 'capture', id: 1 });
    expect(moved.fx[1]?.kind).toBe('drag');
  });

  test('disambiguates horizontal drags and upward content scrolls back to idle without dragging', () => {
    const armed = sheetDragStep(SHEET_DRAG_IDLE, { kind: 'down', id: 2, x: 100, y: 200, t: 0, onHandle: false, scrollTop: 0, height: 320 }).state;
    const horiz = sheetDragStep(armed, { kind: 'move', id: 2, x: 125, y: 204, t: 20, scrollTop: 0 });
    expect(horiz.state).toEqual(SHEET_DRAG_IDLE);
    expect(horiz.fx).toEqual([]);

    const scrollUp = sheetDragStep(armed, { kind: 'move', id: 2, x: 100, y: 170, t: 20, scrollTop: 0 });
    expect(scrollUp.state).toEqual(SHEET_DRAG_IDLE);
    expect(scrollUp.fx).toEqual([]);
  });

  test('upward pull from handle engages rubber-band and snaps back on lift', () => {
    let r = sheetDragStep(SHEET_DRAG_IDLE, { kind: 'down', id: 3, x: 150, y: 120, t: 0, onHandle: true, scrollTop: 0, height: 320 });
    r = sheetDragStep(r.state, { kind: 'move', id: 3, x: 150, y: 70, t: 40, scrollTop: 0 });
    expect(r.state.kind).toBe('dragging');
    expect(r.fx[1]?.kind === 'drag' && r.fx[1].offsetY).toBeLessThan(0);
    const up = sheetDragStep(r.state, { kind: 'up', id: 3, t: 80 });
    expect(up.state).toEqual(SHEET_DRAG_IDLE);
    expect(up.fx[0]?.kind).toBe('snapBack');
  });

  test('slow downward drag dismisses past threshold and snaps back below threshold', () => {
    let r = sheetDragStep(SHEET_DRAG_IDLE, { kind: 'down', id: 4, x: 150, y: 100, t: 0, onHandle: false, scrollTop: 0, height: 300 });
    r = sheetDragStep(r.state, { kind: 'move', id: 4, x: 150, y: 150, t: 200, scrollTop: 0 }); // offsetY = 40 < 90
    const shortUp = sheetDragStep(r.state, { kind: 'up', id: 4, t: 320 });
    expect(shortUp.fx).toEqual([{ kind: 'snapBack', offsetY: 40 }]);

    r = sheetDragStep(r.state, { kind: 'move', id: 4, x: 150, y: 210, t: 400, scrollTop: 0 }); // offsetY = 100 >= 90
    const longUp = sheetDragStep(r.state, { kind: 'up', id: 4, t: 550 }); // paused -> velocity 0, still dismisses by distance
    expect(longUp.fx).toEqual([{ kind: 'dismiss', offsetY: 100 }]);
  });

  test('fast downward flick dismisses below distance threshold unless pointer paused before lift', () => {
    let r = sheetDragStep(SHEET_DRAG_IDLE, { kind: 'down', id: 5, x: 150, y: 100, t: 0, onHandle: true, scrollTop: 0, height: 400 });
    r = sheetDragStep(r.state, { kind: 'move', id: 5, x: 150, y: 155, t: 40, scrollTop: 0 }); // offsetY = 45, v = 1.375
    expect(sheetDragStep(r.state, { kind: 'up', id: 5, t: 50 }).fx).toEqual([{ kind: 'dismiss', offsetY: 45 }]);
    expect(sheetDragStep(r.state, { kind: 'up', id: 5, t: 200 }).fx).toEqual([{ kind: 'snapBack', offsetY: 45 }]);
  });

  test('pointercancel mid-drag rolls back with snapBack and resets to idle', () => {
    let r = sheetDragStep(SHEET_DRAG_IDLE, { kind: 'down', id: 6, x: 120, y: 100, t: 0, onHandle: true, scrollTop: 0, height: 300 });
    r = sheetDragStep(r.state, { kind: 'move', id: 6, x: 120, y: 220, t: 40, scrollTop: 0 });
    const cancelled = sheetDragStep(r.state, { kind: 'cancel', id: 6 });
    expect(cancelled.state).toEqual(SHEET_DRAG_IDLE);
    expect(cancelled.fx).toEqual([{ kind: 'snapBack', offsetY: 110 }]);
  });

  test('tap within slop never enters dragging and emits no effects', () => {
    let r = sheetDragStep(SHEET_DRAG_IDLE, { kind: 'down', id: 7, x: 100, y: 100, t: 0, onHandle: true, scrollTop: 0, height: 300 });
    r = sheetDragStep(r.state, { kind: 'move', id: 7, x: 103, y: 105, t: 20, scrollTop: 0 });
    expect(r.state.kind).toBe('armed');
    expect(r.fx).toEqual([]);
    const up = sheetDragStep(r.state, { kind: 'up', id: 7, t: 40 });
    expect(up.state).toEqual(SHEET_DRAG_IDLE);
    expect(up.fx).toEqual([]);
  });
});
