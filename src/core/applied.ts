// applied.ts: the event ids a phone has applied, kept in its save at `settings.sync.applied`. Pure.
// An event that changes a hunter (award, quest, hp, status) is recorded here in the same write as its change
// (`appliedOnce`), so it is applied whole at most once per phone, across a reload and a leave and rejoin. See
// docs/agent-handoff/p3/notes-protocol.md for why.
import { parseEventId } from './ids.ts';
import type { EventId } from './ids.ts';
import { parseEvent, standsFor, vitalsStream } from './protocol.ts';
import type { RoomEvent } from './protocol.ts';
import type { Save } from './save.ts';
import { atSync, isRefused, refuse } from './save-step.ts';
import type { Step } from './save-step.ts';

/** Ids a phone remembers: one poll page. A replay comes from the last page or a resend seconds later. */
export const APPLIED_MAX = 200;

/** The ring with `eid` recorded, newest last and at most 200, or null when `eid` is in it: that event was applied. */
export function recordApplied(ring: readonly EventId[] | undefined, eid: EventId): EventId[] | null {
  if (ring?.includes(eid)) return null;
  return [...(ring ?? []), eid].slice(-APPLIED_MAX);
}

/**
 * A step that writes `write` and records `eid` together, the first time only: one write or none. Refused (`applied`)
 * when the save's ring holds `eid`. A `write` that refuses leaves the save as it was and records the id alone, so a
 * message that does not apply on this phone is not tried again; one that throws throws here, before anything is written.
 */
export const appliedOnce = (eid: EventId, write: Step<Save>): Step<Save> => save => {
  const ring = recordApplied(save.settings.sync.applied, eid);
  if (!ring) return refuse('applied');
  const next = write(save), base = isRefused(next) ? save : next;
  return atSync(sy => ({ ...sy, applied: ring }))(base);
};

/** Whether this phone applied event `eid` already: its id is in the save's ring. */
export const wasApplied = (save: Save, eid: EventId): boolean => save.settings.sync.applied?.includes(eid) ?? false;

/** The ring a save holds: its event ids in order, the newest 200. An entry that is not an event id is dropped. */
export function parseApplied(v: unknown): EventId[] {
  if (!Array.isArray(v)) return [];
  return v.map(parseEventId).filter((id): id is EventId => id !== null).slice(-APPLIED_MAX);
}

// ── an event this phone could not apply ──
/**
 * Room events whose applier threw on this phone (a bug, or a save it cannot apply them to yet), kept at
 * `settings.sync.held` so the poll cursor may move past them without losing them. Each is tried again after every good
 * poll, before that poll's own events, until it applies (or refuses) and leaves. At most `HELD_MAX`, oldest let go.
 */
export const HELD_MAX = 20;
/**
 * `held` without what `ev` takes the place of: the held messages that stand for what it stands for (protocol.ts
 * `standsFor`, a fight's totals for one hunter in the same life state). For `vitals`, stops before the latest held
 * total of the same hunter in another life state so a held `dead -> up` pair stays intact.
 */
export function replaced(held: readonly RoomEvent[], ev: RoomEvent): RoomEvent[] {
  const key = standsFor(ev);
  if (key === null) return [...held];
  const stream = vitalsStream(ev);
  let barrier = -1;
  if (stream !== null) {
    for (let i = held.length - 1; i >= 0; i--) {
      const e = held[i]!;
      if (standsFor(e) !== key && vitalsStream(e) === stream) {
        barrier = i;
        break;
      }
    }
  }
  return held.filter((e, i) => !(i > barrier && standsFor(e) === key));
}
/**
 * The events of `held` still worth retrying before `events` of a new page run: drops any held event replaced by a
 * same-key event in `events`, stopping for a hunter's `vitalsStream` once an intervening event of another life state
 * appears in `events` (so held `[dead1]` before page `[up2, dead3]` stays queued to retry before `up2`).
 */
export function retainedHeld(held: readonly RoomEvent[], events: readonly RoomEvent[]): RoomEvent[] {
  let tried = [...held];
  const blocked = new Set<string>();
  for (const ev of events) {
    const stream = vitalsStream(ev);
    if (stream !== null && blocked.has(stream)) continue;
    const beforeLen = tried.length;
    tried = replaced(tried, ev);
    if (stream !== null && tried.length === beforeLen && tried.some(e => vitalsStream(e) === stream)) blocked.add(stream);
  }
  return tried;
}
/**
 * `held` after a retried held event `ev` has landed: removes `ev` and every earlier entry of the same `vitalsStream`
 * (so an earlier still-failing `dead` total before a newly landed `up` total can never land later and kill a revived
 * hunter, while any later held entry after `ev` stays in order for its own retry).
 */
export function landedHeld(held: readonly RoomEvent[], ev: RoomEvent): RoomEvent[] {
  const idx = held.findIndex(e => e.payload.eid === ev.payload.eid);
  const stream = vitalsStream(ev);
  return held.filter((e, i) => {
    if (e.payload.eid === ev.payload.eid) return false;
    if (stream !== null && idx >= 0 && i < idx && vitalsStream(e) === stream) return false;
    return true;
  });
}
/**
 * `held` without any older event superseded once a new page event `ev` has actually landed. For `vitals`, clears every
 * older held total of the same hunter across life states so an earlier failing death total can never land after a newer
 * revive total.
 */
export function superseded(held: readonly RoomEvent[], ev: RoomEvent): RoomEvent[] {
  const base = replaced(held, ev);
  const stream = vitalsStream(ev);
  return stream === null ? base : base.filter(e => vitalsStream(e) !== stream);
}
/** `held` with `ev` kept, once, as the newest, in the place of any it replaces. */
export const hold = (held: readonly RoomEvent[] | undefined, ev: RoomEvent): RoomEvent[] =>
  [...replaced(held ?? [], ev).filter(e => e.payload.eid !== ev.payload.eid), ev].slice(-HELD_MAX);
/** The held events a save holds, each read again by the room's own parser. */
export function parseHeld(v: unknown): RoomEvent[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap(x => {
    const ev = x !== null && typeof x === 'object' ? parseEvent((x as { type?: unknown }).type, (x as { payload?: unknown }).payload) : null;
    return ev ? [ev] : [];
  }).slice(-HELD_MAX);
}
