// Pure unit tests for src/core/tooltip-intent.ts: velocity-gated cold hover,
// exit grace, warm-group scan hysteresis, keyboard focus, and hard reset.
import { describe, expect, test } from 'bun:test';
import {
  EXIT_GRACE_MS,
  MAX_HOVER_SPEED,
  SAMPLE_MAX_DT_MS,
  SAMPLE_MIN_DT_MS,
  SETTLE_DELAY_MS,
  TOOLTIP_INTENT_IDLE,
  WARM_GRACE_MS,
  hoverSpeed,
  tooltipIntentStep,
} from '../src/core/tooltip-intent.ts';

describe('tooltip-intent constants and hoverSpeed', () => {
  test('uses design timing constants and computes speed within [SAMPLE_MIN_DT_MS, SAMPLE_MAX_DT_MS]', () => {
    expect(SETTLE_DELAY_MS).toBe(110);
    expect(MAX_HOVER_SPEED).toBe(0.6);
    expect(WARM_GRACE_MS).toBe(140);
    expect(EXIT_GRACE_MS).toBe(70);

    expect(hoverSpeed(0, 0, 0, 10, 0, SAMPLE_MIN_DT_MS - 1)).toBeNull();
    expect(hoverSpeed(0, 0, 0, 10, 0, SAMPLE_MAX_DT_MS + 1)).toBeNull();
    expect(hoverSpeed(0, 0, 0, 12, 0, 20)).toBeCloseTo(0.6, 6);
    expect(hoverSpeed(0, 0, 0, 6, 8, 10)).toBeCloseTo(1.0, 6);
  });
});

describe('tooltipIntentStep cold hover and velocity gate', () => {
  test('cold hover arms SETTLE_DELAY_MS and opens animated once settled', () => {
    const r1 = tooltipIntentStep(TOOLTIP_INTENT_IDLE, { kind: 'over', sameTarget: false, x: 100, y: 100, t: 0 });
    expect(r1.state).toEqual({ kind: 'pending', x: 100, y: 100, t: 0 });
    expect(r1.fx).toEqual([{ kind: 'arm', ms: SETTLE_DELAY_MS }]);

    // Slow creep (0.25 px/ms <= 0.6) does not re-arm the settle timer
    const r2 = tooltipIntentStep(r1.state, { kind: 'move', x: 104, y: 100, t: 16 });
    expect(r2.state).toEqual({ kind: 'pending', x: 104, y: 100, t: 16 });
    expect(r2.fx).toEqual([]);

    // Moving onto a child inside the same pending target does not restart the timer
    const r3 = tooltipIntentStep(r2.state, { kind: 'over', sameTarget: true, x: 105, y: 100, t: 24 });
    expect(r3.state).toEqual(r2.state);
    expect(r3.fx).toEqual([]);

    // Settle timer fires -> opens with arrival animation
    const r4 = tooltipIntentStep(r3.state, { kind: 'timer', t: 110 });
    expect(r4.state).toEqual({ kind: 'open', via: 'hover' });
    expect(r4.fx).toEqual([{ kind: 'show', animate: true, describe: false }]);
  });

  test('fast cursor sweep (> 0.6 px/ms) re-arms settle timer and leaving cancels with zero pops', () => {
    let r = tooltipIntentStep(TOOLTIP_INTENT_IDLE, { kind: 'over', sameTarget: false, x: 0, y: 50, t: 0 });
    expect(r.fx).toEqual([{ kind: 'arm', ms: SETTLE_DELAY_MS }]);

    // 16 px in 16 ms = 1.0 px/ms > 0.6 -> velocity gate trips and re-arms
    r = tooltipIntentStep(r.state, { kind: 'move', x: 16, y: 50, t: 16 });
    expect(r.state).toEqual({ kind: 'pending', x: 16, y: 50, t: 16 });
    expect(r.fx).toEqual([{ kind: 'arm', ms: SETTLE_DELAY_MS }]);

    // High-Hz sub-4 ms moves keep the anchor until >= 4 ms accumulates
    const sub = tooltipIntentStep(r.state, { kind: 'move', x: 18, y: 50, t: 18 });
    expect(sub.state).toEqual(r.state);
    expect(sub.fx).toEqual([]);
    const accum = tooltipIntentStep(sub.state, { kind: 'move', x: 20, y: 50, t: 20 }); // 4 px / 4 ms = 1.0 px/ms
    expect(accum.fx).toEqual([{ kind: 'arm', ms: SETTLE_DELAY_MS }]);

    // Leaving before settling cancels cleanly without showing
    const out = tooltipIntentStep(accum.state, { kind: 'out', t: 36 });
    expect(out.state).toEqual(TOOLTIP_INTENT_IDLE);
    expect(out.fx).toEqual([{ kind: 'cancelTimer' }]);
  });

  test('stale move gap (> SAMPLE_MAX_DT_MS) re-anchors without resetting settle timer', () => {
    const r1 = tooltipIntentStep(TOOLTIP_INTENT_IDLE, { kind: 'over', sameTarget: false, x: 10, y: 10, t: 0 });
    const r2 = tooltipIntentStep(r1.state, { kind: 'move', x: 90, y: 10, t: 95 });
    expect(r2.state).toEqual({ kind: 'pending', x: 90, y: 10, t: 95 });
    expect(r2.fx).toEqual([]);
  });
});

describe('tooltipIntentStep scan hysteresis and warm-group grace', () => {
  const openHover = { kind: 'open', via: 'hover' } as const;

  test('leaving an open tooltip enters EXIT_GRACE_MS; brushing back cancels hide with zero redraw', () => {
    const out = tooltipIntentStep(openHover, { kind: 'out', t: 200 });
    expect(out.state).toEqual({ kind: 'grace', warmUntil: 200 + WARM_GRACE_MS });
    expect(out.fx).toEqual([{ kind: 'arm', ms: EXIT_GRACE_MS }]);

    const back = tooltipIntentStep(out.state, { kind: 'over', sameTarget: true, x: 50, y: 50, t: 230 });
    expect(back.state).toEqual(openHover);
    expect(back.fx).toEqual([{ kind: 'cancelTimer' }]);
  });

  test('entering an adjacent target during exit grace switches immediately (0 ms, no re-fade)', () => {
    const out = tooltipIntentStep(openHover, { kind: 'out', t: 200 });
    const next = tooltipIntentStep(out.state, { kind: 'over', sameTarget: false, x: 90, y: 50, t: 235 });
    expect(next.state).toEqual(openHover);
    expect(next.fx).toEqual([{ kind: 'cancelTimer' }, { kind: 'show', animate: false, describe: false }]);
  });

  test('after exit grace fires fadeHide, entering within WARM_GRACE_MS still opens at 0 ms; after expiry returns to cold', () => {
    const out = tooltipIntentStep(openHover, { kind: 'out', t: 200 });
    const warm = tooltipIntentStep(out.state, { kind: 'timer', t: 270 });
    expect(warm.state).toEqual({ kind: 'warm', warmUntil: 340 });
    expect(warm.fx).toEqual([{ kind: 'fadeHide' }]);

    // Inside 140 ms warm window (t = 310 <= 340): instant handoff, no fade-in
    const hitWarm = tooltipIntentStep(warm.state, { kind: 'over', sameTarget: false, x: 140, y: 50, t: 310 });
    expect(hitWarm.state).toEqual(openHover);
    expect(hitWarm.fx).toEqual([{ kind: 'cancelTimer' }, { kind: 'show', animate: false, describe: false }]);

    // After warm expiry (t = 341 > 340): cold hover again
    const hitCold = tooltipIntentStep(warm.state, { kind: 'over', sameTarget: false, x: 140, y: 50, t: 341 });
    expect(hitCold.state).toEqual({ kind: 'pending', x: 140, y: 50, t: 341 });
    expect(hitCold.fx).toEqual([{ kind: 'arm', ms: SETTLE_DELAY_MS }]);
  });

  test('direct over on a new target while open switches immediately with no re-fade', () => {
    const same = tooltipIntentStep(openHover, { kind: 'over', sameTarget: true, x: 10, y: 10, t: 100 });
    expect(same.fx).toEqual([]);

    const diff = tooltipIntentStep(openHover, { kind: 'over', sameTarget: false, x: 60, y: 10, t: 100 });
    expect(diff.state).toEqual(openHover);
    expect(diff.fx).toEqual([{ kind: 'cancelTimer' }, { kind: 'show', animate: false, describe: false }]);
  });
});

describe('tooltipIntentStep keyboard focus and reset', () => {
  test('focus opens immediately with aria-describedby and ignores pointerout', () => {
    const f = tooltipIntentStep(TOOLTIP_INTENT_IDLE, { kind: 'focus' });
    expect(f.state).toEqual({ kind: 'open', via: 'focus' });
    expect(f.fx).toEqual([{ kind: 'cancelTimer' }, { kind: 'show', animate: true, describe: true }]);

    const out = tooltipIntentStep(f.state, { kind: 'out', t: 100 });
    expect(out.state).toEqual(f.state);
    expect(out.fx).toEqual([]);
  });

  test('reset hard-hides and clears warm-group state so the next hover starts cold', () => {
    const out = tooltipIntentStep({ kind: 'open', via: 'hover' }, { kind: 'out', t: 100 });
    const reset = tooltipIntentStep(out.state, { kind: 'reset' });
    expect(reset.state).toEqual(TOOLTIP_INTENT_IDLE);
    expect(reset.fx).toEqual([{ kind: 'cancelTimer' }, { kind: 'hardHide' }]);

    const after = tooltipIntentStep(reset.state, { kind: 'over', sameTarget: false, x: 20, y: 20, t: 120 });
    expect(after.state.kind).toBe('pending');
    expect(after.fx).toEqual([{ kind: 'arm', ms: SETTLE_DELAY_MS }]);
  });
});
