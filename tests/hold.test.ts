import { describe, expect, test } from 'bun:test';
import { TURN_FREE, TURN_HOLD_EVENTS, TURN_HOLD_STATES, canBufferTurn, turnHoldStep } from '../src/core/combat/hold.ts';
import type { TurnHold, TurnHoldEvent, TurnHoldEventKind, TurnHoldMoved, TurnHoldState, TurnPending, TurnQueued } from '../src/core/combat/hold.ts';
import { abilityId, combatantId } from '../src/core/combat/ability-types.ts';
import { place } from '../src/core/combat/space.ts';
import { saveId } from '../src/core/ids.ts';
import { HOLD_IDLE, holdProgress, holdStep } from '../src/core/hold.ts';
import { LEDGER_HOLD_MS } from '../src/core/ledger-types.ts';

const PICKING: TurnHold = { at: 'picking' };
const SENT: TurnHold = { at: 'sent', from: 'doc-1', id: 'e-pass' };
const STATES: Record<TurnHoldState, TurnHold> = { free: TURN_FREE, picking: PICKING, sent: SENT };
const FREE_STEP: TurnPending = { kind: 'step', by: combatantId('h1'), to: place(2, 5), dash: false };
const DASH_STEP: TurnPending = { kind: 'step', by: combatantId('h1'), to: place(2, 8), dash: true };
const CAST_HINT: TurnPending = { kind: 'cast', by: combatantId('h1'), ability: abilityId('attack'), name: 'Strike', aim: combatantId('m1') };
const QUEUED_STRIKE: TurnQueued = { hid: saveId('h', 1), ability: abilityId('attack'), name: 'Strike', aim: combatantId('m1'), via: 'turn' };
const QUEUED_SECOND: TurnQueued = { hid: saveId('h', 1), ability: abilityId('blast'), name: 'Blast', aim: place(3, 5), via: 'turn' };

/** One event of each kind, as the views raise them: the entry and the doc are the sent command's own. */
const EVENTS: Record<TurnHoldEventKind, TurnHoldEvent> = {
  tap: { kind: 'tap', via: 'turn' },
  posted: { kind: 'posted', from: 'doc-2', id: 'e-cast' },
  unposted: { kind: 'unposted' },
  queue: { kind: 'queue', queued: QUEUED_STRIKE },
  unqueue: { kind: 'unqueue' },
  doc: { kind: 'doc', at: 'doc-9' },
  refused: { kind: 'refused', id: 'e-pass' },
  dropped: { kind: 'dropped', id: 'e-pass' },
  left: { kind: 'left' },
};

const none = (hold: TurnHold): TurnHoldMoved => ({ hold, send: 'none' });
/**
 * The whole table, worked out from the rule: a tap is taken only while free, and held; a command being picked becomes
 * sent once posted and lets go when nothing was posted or the room changed; a sent command lets go on a doc of another
 * `at`, on its own entry refused or dropped, or when the room changed; nothing else moves the hold.
 */
const TABLE: Record<TurnHoldState, Record<TurnHoldEventKind, TurnHoldMoved>> = {
  free: {
    tap: { hold: PICKING, send: 'held' },
    posted: none(TURN_FREE), unposted: none(TURN_FREE), queue: none(TURN_FREE), unqueue: none(TURN_FREE), doc: none(TURN_FREE), refused: none(TURN_FREE), dropped: none(TURN_FREE), left: none(TURN_FREE),
  },
  picking: {
    tap: none(PICKING),
    posted: none({ at: 'sent', from: 'doc-2', id: 'e-cast' }),
    unposted: none(TURN_FREE),
    queue: none(PICKING), unqueue: none(PICKING),
    doc: none(PICKING), refused: none(PICKING), dropped: none(PICKING),
    left: none(TURN_FREE),
  },
  sent: {
    tap: none(SENT), posted: none(SENT), unposted: none(SENT),
    queue: none(SENT), unqueue: none(SENT),
    doc: none(TURN_FREE), refused: none(TURN_FREE), dropped: none(TURN_FREE), left: none(TURN_FREE),
  },
};

describe('a player\'s turn held on this phone', () => {
  test('every state answers every event as the table says', () => {
    for (const s of TURN_HOLD_STATES) for (const k of TURN_HOLD_EVENTS) {
      expect([s, k, turnHoldStep(STATES[s], EVENTS[k])]).toEqual([s, k, TABLE[s][k]]);
    }
  });

  test('a move that changes nothing answers the same hold, so the view redraws only a change', () => {
    for (const s of TURN_HOLD_STATES) for (const k of TURN_HOLD_EVENTS) {
      const out = turnHoldStep(STATES[s], EVENTS[k]);
      if (out.hold.at === s && s !== 'sent') expect(out.hold).toBe(STATES[s]);
    }
    expect(turnHoldStep(SENT, { kind: 'doc', at: 'doc-1' }).hold).toBe(SENT);
  });

  test('a sent command waits through every poll of the doc it was sent from, and lets go at the first doc after it', () => {
    const again = turnHoldStep(SENT, { kind: 'doc', at: 'doc-1' });
    expect(again).toEqual(none(SENT));
    expect(turnHoldStep(again.hold, { kind: 'doc', at: 'doc-2' })).toEqual(none(TURN_FREE));
  });

  test('an End turn a full outbox let go gives the turn back, and another message let go keeps it held', () => {
    expect(turnHoldStep(SENT, { kind: 'dropped', id: 'e-pass' })).toEqual(none(TURN_FREE));
    expect(turnHoldStep(SENT, { kind: 'dropped', id: 'e-roll' })).toEqual(none(SENT));
  });

  test('a refusal of another message keeps the turn held; the room\'s refusal of the command lets it go', () => {
    expect(turnHoldStep(SENT, { kind: 'refused', id: 'e-roll' })).toEqual(none(SENT));
    expect(turnHoldStep(SENT, { kind: 'refused', id: 'e-pass' })).toEqual(none(TURN_FREE));
  });

  test('a target window open over a doc that changes keeps the turn held, and the command is held from the doc it is posted at', () => {
    const tapped = turnHoldStep(TURN_FREE, { kind: 'tap', via: 'turn' });
    expect(tapped).toEqual({ hold: PICKING, send: 'held' });
    const over = turnHoldStep(tapped.hold, { kind: 'doc', at: 'doc-5' });
    expect(over).toEqual(none(PICKING));
    const sent = turnHoldStep(over.hold, { kind: 'posted', from: 'doc-5', id: 'e-cast' });
    expect(sent).toEqual(none({ at: 'sent', from: 'doc-5', id: 'e-cast' }));
    expect(turnHoldStep(sent.hold, { kind: 'doc', at: 'doc-5' })).toEqual(none(sent.hold));
  });

  test('a second tap while a command is picked or sent sends nothing', () => {
    for (const hold of [PICKING, SENT]) {
      expect(turnHoldStep(hold, { kind: 'tap', via: 'turn' })).toEqual(none(hold));
      expect(turnHoldStep(hold, { kind: 'tap', via: 'bag' })).toEqual(none(hold));
    }
  });

  test('a consumable tapped in the Bag holds the turn as a use does until the GM\'s phone answers: it costs something (SMX-views-5.1)', () => {
    const tapped = turnHoldStep(TURN_FREE, { kind: 'tap', via: 'bag' });
    expect(tapped).toEqual({ hold: PICKING, send: 'held' });
    const sent = turnHoldStep(tapped.hold, { kind: 'posted', from: 'doc-1', id: 'e-potion' });
    expect(sent).toEqual(none({ at: 'sent', from: 'doc-1', id: 'e-potion' }));
    expect(turnHoldStep(sent.hold, { kind: 'doc', at: 'doc-2' })).toEqual(none(TURN_FREE));
  });

  test('an optimistic pending hint rides from tap through posted and clears cleanly on doc, refused, dropped, or left', () => {
    const tapped = turnHoldStep(TURN_FREE, { kind: 'tap', via: 'turn', pending: CAST_HINT });
    expect(tapped).toEqual({ hold: { at: 'picking', pending: CAST_HINT }, send: 'held' });
    const sent = turnHoldStep(tapped.hold, { kind: 'posted', from: 'doc-1', id: 'e-cast' });
    expect(sent).toEqual({ hold: { at: 'sent', from: 'doc-1', id: 'e-cast', pending: CAST_HINT }, send: 'none' });
    expect(canBufferTurn(sent.hold)).toBe(false);
    // Cast is never bufferable
    expect(turnHoldStep(sent.hold, { kind: 'queue', queued: QUEUED_STRIKE }).hold).toBe(sent.hold);
    for (const ev of [
      { kind: 'doc', at: 'doc-2' } as const,
      { kind: 'refused', id: 'e-cast' } as const,
      { kind: 'dropped', id: 'e-cast' } as const,
      { kind: 'left' } as const,
    ]) {
      expect(turnHoldStep(sent.hold, ev)).toEqual(none(TURN_FREE));
    }
  });

  test('1-slot buffer: only an in-flight free step buffers one cast, keeps at most one command in flight (SMX-views-5), flushes on confirming doc, and discards on refusal/drop/left', () => {
    const tapStep = turnHoldStep(TURN_FREE, { kind: 'tap', via: 'turn', pending: FREE_STEP });
    expect(tapStep.send).toBe('held');
    const sentStep = turnHoldStep(tapStep.hold, { kind: 'posted', from: 'doc-1', id: 'e-step' }).hold;
    expect(canBufferTurn(sentStep)).toBe(true);

    // SMX-views-5: a direct tap while sent still sends nothing
    expect(turnHoldStep(sentStep, { kind: 'tap', via: 'turn' })).toEqual(none(sentStep));

    // Queueing one follow-up cast fills the 1-slot buffer without sending a second command in flight
    const buffered = turnHoldStep(sentStep, { kind: 'queue', queued: QUEUED_STRIKE });
    expect(buffered.send).toBe('none');
    expect(buffered.flush).toBeUndefined();
    expect(buffered.hold).toEqual({ at: 'sent', from: 'doc-1', id: 'e-step', pending: FREE_STEP, queued: QUEUED_STRIKE });
    expect(canBufferTurn(buffered.hold)).toBe(false);

    // A second queue while the 1-slot buffer is occupied is ignored (no overwrite, no second send)
    expect(turnHoldStep(buffered.hold, { kind: 'queue', queued: QUEUED_SECOND }).hold).toBe(buffered.hold);
    expect(turnHoldStep(buffered.hold, { kind: 'tap', via: 'turn' })).toEqual(none(buffered.hold));

    // Unqueue clears the buffered cast and re-opens the 1-slot buffer
    const cleared = turnHoldStep(buffered.hold, { kind: 'unqueue' });
    expect(cleared.hold).toEqual(sentStep);
    expect(canBufferTurn(cleared.hold)).toBe(true);

    // Re-queue, ignore same-doc poll, then confirming doc frees hold and emits flush
    const rebuffered = turnHoldStep(cleared.hold, { kind: 'queue', queued: QUEUED_STRIKE }).hold;
    expect(turnHoldStep(rebuffered, { kind: 'doc', at: 'doc-1' })).toEqual(none(rebuffered));
    const flushed = turnHoldStep(rebuffered, { kind: 'doc', at: 'doc-2' });
    expect(flushed).toEqual({
      hold: TURN_FREE,
      send: 'none',
      flush: { queued: QUEUED_STRIKE, by: FREE_STEP.by, to: FREE_STEP.to },
    });

    // Refused, dropped, and left discard both pending and queued with no flush
    for (const ev of [
      { kind: 'refused', id: 'e-step' } as const,
      { kind: 'dropped', id: 'e-step' } as const,
      { kind: 'left' } as const,
    ]) {
      const rolled = turnHoldStep(rebuffered, ev);
      expect(rolled).toEqual(none(TURN_FREE));
      expect(rolled.flush).toBeUndefined();
    }

    // A Dash step ends the turn, so it cannot buffer a follow-up cast
    const tapDash = turnHoldStep(TURN_FREE, { kind: 'tap', via: 'turn', pending: DASH_STEP });
    const sentDash = turnHoldStep(tapDash.hold, { kind: 'posted', from: 'doc-1', id: 'e-dash' }).hold;
    expect(canBufferTurn(sentDash)).toBe(false);
    expect(turnHoldStep(sentDash, { kind: 'queue', queued: QUEUED_STRIKE }).hold).toBe(sentDash);
  });
});

describe('press-and-hold machine (src/core/hold.ts)', () => {
  test('up at 999 ms does nothing and reports short press', () => {
    const down = holdStep(HOLD_IDLE, { type: 'down', id: 'sign', pointerId: 1, t: 1_000 }, LEDGER_HOLD_MS);
    expect(down.state).toEqual({ at: 'holding', id: 'sign', pointerId: 1, t0: 1_000 });
    expect(down.outcome).toEqual({ kind: 'none' });

    const up = holdStep(down.state, { type: 'up', pointerId: 1, t: 1_999 }, LEDGER_HOLD_MS);
    expect(up.state).toEqual(HOLD_IDLE);
    expect(up.outcome).toEqual({ kind: 'short', id: 'sign' });

    // A due event arriving after an early release does nothing.
    const lateDue = holdStep(up.state, { type: 'due', t: 2_000 }, LEDGER_HOLD_MS);
    expect(lateDue.state).toEqual(HOLD_IDLE);
    expect(lateDue.outcome).toEqual({ kind: 'none' });
  });

  test('due at 1000 ms commits once and rejects early due', () => {
    const down = holdStep(HOLD_IDLE, { type: 'down', id: 'refuse', pointerId: 2, t: 5_000 }, LEDGER_HOLD_MS);

    const earlyDue = holdStep(down.state, { type: 'due', t: 5_999 }, LEDGER_HOLD_MS);
    expect(earlyDue.state).toEqual(down.state);
    expect(earlyDue.outcome).toEqual({ kind: 'none' });

    const onTime = holdStep(earlyDue.state, { type: 'due', t: 6_000 }, LEDGER_HOLD_MS);
    expect(onTime.state).toEqual(HOLD_IDLE);
    expect(onTime.outcome).toEqual({ kind: 'commit', id: 'refuse' });

    // A second due or trailing pointerup after commit fires nothing.
    const secondDue = holdStep(onTime.state, { type: 'due', t: 6_500 }, LEDGER_HOLD_MS);
    expect(secondDue.outcome).toEqual({ kind: 'none' });
    const afterUp = holdStep(onTime.state, { type: 'up', pointerId: 2, t: 6_600 }, LEDGER_HOLD_MS);
    expect(afterUp.outcome).toEqual({ kind: 'none' });
  });

  test('up at or past LEDGER_HOLD_MS commits once and a trailing due does nothing', () => {
    const downExact = holdStep(HOLD_IDLE, { type: 'down', id: 'sign', pointerId: 3, t: 3_000 }, LEDGER_HOLD_MS);
    const upExact = holdStep(downExact.state, { type: 'up', pointerId: 3, t: 3_000 + LEDGER_HOLD_MS }, LEDGER_HOLD_MS);
    expect(upExact.state).toEqual(HOLD_IDLE);
    expect(upExact.outcome).toEqual({ kind: 'commit', id: 'sign' });

    const trailingDueExact = holdStep(upExact.state, { type: 'due', t: 3_000 + LEDGER_HOLD_MS + 50 }, LEDGER_HOLD_MS);
    expect(trailingDueExact.state).toEqual(HOLD_IDLE);
    expect(trailingDueExact.outcome).toEqual({ kind: 'none' });

    const downLate = holdStep(HOLD_IDLE, { type: 'down', id: 'refuse', pointerId: 4, t: 7_000 }, LEDGER_HOLD_MS);
    const upLate = holdStep(downLate.state, { type: 'up', pointerId: 4, t: 7_000 + LEDGER_HOLD_MS + 250 }, LEDGER_HOLD_MS);
    expect(upLate.state).toEqual(HOLD_IDLE);
    expect(upLate.outcome).toEqual({ kind: 'commit', id: 'refuse' });

    const trailingDueLate = holdStep(upLate.state, { type: 'due', t: 7_000 + LEDGER_HOLD_MS + 300 }, LEDGER_HOLD_MS);
    expect(trailingDueLate.state).toEqual(HOLD_IDLE);
    expect(trailingDueLate.outcome).toEqual({ kind: 'none' });
  });

  test('cancel aborts an active hold with no short-press or commit outcome', () => {
    const down = holdStep(HOLD_IDLE, { type: 'down', id: 'sign', pointerId: 'key:Space', t: 10_000 }, LEDGER_HOLD_MS);
    const canceled = holdStep(down.state, { type: 'cancel' }, LEDGER_HOLD_MS);
    expect(canceled.state).toEqual(HOLD_IDLE);
    expect(canceled.outcome).toEqual({ kind: 'none' });
  });

  test('a second pointer down or up does not interrupt or commit the active hold', () => {
    const first = holdStep(HOLD_IDLE, { type: 'down', id: 'sign', pointerId: 10, t: 2_000 }, LEDGER_HOLD_MS);

    // Second pointer presses another button while first is held: ignored.
    const secondDown = holdStep(first.state, { type: 'down', id: 'refuse', pointerId: 11, t: 2_200 }, LEDGER_HOLD_MS);
    expect(secondDown.state).toEqual(first.state);
    expect(secondDown.outcome).toEqual({ kind: 'none' });

    // Second pointer releases: ignored, first hold continues.
    const secondUp = holdStep(secondDown.state, { type: 'up', pointerId: 11, t: 2_400 }, LEDGER_HOLD_MS);
    expect(secondUp.state).toEqual(first.state);
    expect(secondUp.outcome).toEqual({ kind: 'none' });

    // First hold still commits at 1000 ms for the original button.
    const done = holdStep(secondUp.state, { type: 'due', t: 3_000 }, LEDGER_HOLD_MS);
    expect(done.state).toEqual(HOLD_IDLE);
    expect(done.outcome).toEqual({ kind: 'commit', id: 'sign' });
  });

  test('holdProgress clamps smoothly between 0 and 1', () => {
    expect(holdProgress(HOLD_IDLE, 1_500, LEDGER_HOLD_MS)).toBe(0);
    const down = holdStep(HOLD_IDLE, { type: 'down', id: 'sign', pointerId: 1, t: 1_000 }, LEDGER_HOLD_MS);
    expect(holdProgress(down.state, 900, LEDGER_HOLD_MS)).toBe(0);
    expect(holdProgress(down.state, 1_250, LEDGER_HOLD_MS)).toBe(0.25);
    expect(holdProgress(down.state, 2_000, LEDGER_HOLD_MS)).toBe(1);
    expect(holdProgress(down.state, 2_500, LEDGER_HOLD_MS)).toBe(1);
  });
});
