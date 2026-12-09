// The world of the link and push model: both machines, what the edge holds for them, and the finite alphabet of events
// (taps, timers, each kind of reply to each request that is out). Shared by the model check (tests/sync-model.test.ts)
// and the state charts (scripts/charts/link.ts), so both walk the same thing.
// The edge is modelled as the brief describes it: a request is out until its reply or an `abort` of its gen, a timer is
// set until it fires or is cleared, and the link's `push` effects go to the push.
import { POLL_MS, boot, reduce as linkReduce } from '../../src/core/sync/link.ts';
import type { BootInput, Gen, GmKey, Link, LinkEffect, LinkEvent } from '../../src/core/sync/link.ts';
import { PUSH_OFF, reduce as pushReduce } from '../../src/core/sync/push.ts';
import type { Push, PushEffect, PushEvent } from '../../src/core/sync/push.ts';
import { PUBLISH_IDLE, mayPut, publishStep } from '../../src/core/sync/publish.ts';
import type { Publish, PublishEvent, PutAnswer, RoomDocCopy } from '../../src/core/sync/publish.ts';
import type { DeviceId, RoomCode } from '../../src/core/protocol.ts';

export const A = 'ABC234' as RoomCode, B = 'XYZ789' as RoomCode;
export const KEY = 'key-a' as GmKey;

// ── the world: both machines and what the edge holds for them ──
export type Req = { gen: number; req: string };
export type World = { link: Link; push: Push; timers: { poll?: number; push?: number }; out: Req[] };
export type Ev = { to: 'link'; e: LinkEvent } | { to: 'push'; e: PushEvent };

function carryPush(w: World, fx: PushEffect[]): void {
  for (const x of fx) {
    if (x.type === 'request') w.out.push({ gen: x.gen, req: x.call.req });
    else if (x.type === 'setTimer') w.timers[x.name] = x.ms;
    else if (x.type === 'clearTimer') delete w.timers[x.name];
  }
}
function carryLink(w: World, fx: LinkEffect[]): void {
  for (const x of fx) {
    if (x.type === 'request') w.out.push({ gen: x.gen, req: x.call.req });
    else if (x.type === 'abort') w.out = w.out.filter(r => r.gen !== x.gen);
    else if (x.type === 'setTimer') w.timers[x.name] = x.ms;
    else if (x.type === 'clearTimer') delete w.timers[x.name];
    else if (x.type === 'push') { const r = pushReduce(freeze(w.push), freeze(x.event)); w.push = r.state; carryPush(w, r.effects); }
  }
}
export const copy = (w: World): World => ({ link: w.link, push: w.push, timers: { ...w.timers }, out: [...w.out] });
export function deliver(w0: World, ev: Ev): World {
  const w = copy(w0);
  if (ev.to === 'link') { const r = linkReduce(freeze(w.link), freeze(ev.e)); w.link = r.state; carryLink(w, r.effects); }
  else { const r = pushReduce(freeze(w.push), freeze(ev.e)); w.push = r.state; carryPush(w, r.effects); }
  return w;
}
export function start(input: BootInput): World {
  const w: World = { link: boot(input).state, push: PUSH_OFF, timers: {}, out: [] };
  carryLink(w, boot(input).effects);
  return w;
}
export function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); for (const v of Object.values(value)) freeze(v); }
  return value;
}

// ── the alphabet ──
export const L = (e: LinkEvent): Ev => ({ to: 'link', e });
export const P = (e: PushEvent): Ev => ({ to: 'push', e });
export const g = (n: number): Gen => n as Gen;
export const TAPS: Ev[] = [
  L({ type: 'create' }), L({ type: 'join', code: A, key: null, from: null }), L({ type: 'join', code: A, key: KEY, from: null }), L({ type: 'join', code: B, key: null, from: null }),
  L({ type: 'leave' }), L({ type: 'forget' }), L({ type: 'retry' }), L({ type: 'online' }), L({ type: 'offline' }), L({ type: 'visible' }), L({ type: 'wake' }),
  L({ type: 'upgrade', stuck: false }), L({ type: 'upgrade', stuck: true }), P({ type: 'changed' }), P({ type: 'rebound' }),
  // a player's own fight move reached the room, sent from the fight doc 'f1'
  L({ type: 'sent', from: 'f1' }),
  // the GM's phone put a fight doc: a player's turn came, or the fight ended
  L({ type: 'paced', pace: 'turn' }), L({ type: 'paced', pace: 'table' }),
  // the save replaced by an import, a restore or a reset: a file in room B as player, in room A as GM, or in no room
  L({ type: 'replaced', room: { code: B, key: null, cursor: 0 }, last: null }), L({ type: 'replaced', room: { code: A, key: KEY, cursor: 0 }, last: null }),
  L({ type: 'replaced', room: null, last: { code: A, why: 'left' } }),
];
/**
 * Every kind of answer the edge can give to each request. A poll page whose `_kicked` doc names our sheet is first a
 * poll answer and then `removed` (found by the model check: `removed` alone left a GM's link waiting on a poll it had
 * dropped). A send answered 403 removed is `removed` for the link only.
 */
export const REPLIES: Record<string, (gen: Gen) => Ev[]> = {
  health: gen => [L({ type: 'healthOk', gen }), L({ type: 'failed', gen, kind: 'net' }), L({ type: 'failed', gen, kind: 'server' })],
  poll: gen => [
    L({ type: 'polled', gen, cursor: 9, more: false, pace: 'table', fightAt: null }), L({ type: 'polled', gen, cursor: 9, more: true, pace: 'table', fightAt: null }),
    // a fight's pace acts as a player's turn's but for its wait, so the model uses two of the three paces
    L({ type: 'polled', gen, cursor: 9, more: false, pace: 'turn', fightAt: 'f1' }), L({ type: 'polled', gen, cursor: 9, more: false, pace: 'table', fightAt: 'f2' }),
    L({ type: 'failed', gen, kind: 'net' }), L({ type: 'failed', gen, kind: 'timeout' }),
    L({ type: 'gone', gen }),
  ],
  create: gen => [L({ type: 'created', gen, code: B, key: KEY }), L({ type: 'failed', gen, kind: 'net' }), L({ type: 'failed', gen, kind: 'server' })],
  peek: gen => [L({ type: 'peeked', gen, exists: true }), L({ type: 'peeked', gen, exists: false }), L({ type: 'failed', gen, kind: 'net' })],
  head: gen => [
    L({ type: 'headed', gen, cursor: 5, gm: true, kicked: false }), L({ type: 'headed', gen, cursor: 5, gm: false, kicked: false }),
    L({ type: 'headed', gen, cursor: 5, gm: false, kicked: true }), L({ type: 'failed', gen, kind: 'timeout' }), L({ type: 'gone', gen }),
  ],
  sheet: gen => [
    P({ type: 'sent', gen }), P({ type: 'failed', gen, kind: 'net' }), P({ type: 'failed', gen, kind: 'server' }), P({ type: 'failed', gen, kind: 'timeout' }),
    P({ type: 'refused', gen, why: 'too-large' }), P({ type: 'notYours', gen }), L({ type: 'removed', gen }),
  ],
  /** Only ever raised after a poll answer (see `answers`); listed here so the stale probe sends it too. */
  keyLost: gen => [L({ type: 'keyLost', gen })],
};
/** Every reply of every kind, for probing with a stale gen. */
export const ALL_REPLIES = (gen: Gen): Ev[] => Object.values(REPLIES).flatMap(f => f(gen));
/** What may answer a request: each single reply, and for a poll also a page that says we were removed or the GM key is not taken. */
const answers = (req: string, gen: Gen): Ev[][] => [
  ...REPLIES[req]!(gen).map(e => [e]),
  ...(req === 'poll' ? [
    [L({ type: 'polled', gen, cursor: 9, more: false, pace: 'table', fightAt: null }), L({ type: 'removed', gen })],
    [L({ type: 'polled', gen, cursor: 9, more: false, pace: 'table', fightAt: null }), L({ type: 'keyLost', gen })],
  ] : []),
];

/** One step the world can take: the events it delivers, in order, and the world after them. */
export type Move = { label: string; events: Ev[]; next: () => World };
export function moves(w: World): Move[] {
  const out: Move[] = TAPS.map(ev => ({ label: JSON.stringify(ev.e), events: [ev], next: () => deliver(w, ev) }));
  for (const name of ['poll', 'push'] as const) {
    if (w.timers[name] === undefined) continue;
    const e: Ev = name === 'poll' ? L({ type: 'timerFired', name }) : P({ type: 'timerFired', name });
    out.push({ label: `the ${name} timer fires`, events: [e], next: () => { const c = copy(w); delete c.timers[name]; return deliver(c, e); } });
  }
  w.out.forEach((r, i) => {
    for (const evs of answers(r.req, g(r.gen))) {
      out.push({
        label: `${r.req} answers ${evs.map(ev => JSON.stringify(ev.e)).join(' then ')}`,
        events: evs,
        next: () => { const c = copy(w); c.out.splice(i, 1); return evs.reduce(deliver, c); },
      });
    }
  });
  return out;
}

/** States that act the same share a key: gens relative to the link's, and counts past the point where the wait stops growing. */
export function key(w: World): string {
  const cur = w.link.gen;
  return JSON.stringify(w, (k, v: unknown) => {
    if (k === 'gen' && typeof v === 'number') return v - cur;
    if ((k === 'failed' || k === 'unreachable') && typeof v === 'number') return Math.min(v, 4);
    if (k === 'fails' && typeof v === 'number') return Math.min(v, 6);
    return v;
  });
}
/** The ways a page can boot: no room server; a server and no room; in room A as a player; in room A as its GM. */
export const BOOTS: BootInput[] = [
  { server: false, room: null, last: null },
  { server: true, room: null, last: null },
  { server: true, room: { code: A, key: null, cursor: 0 }, last: null },
  { server: true, room: { code: A, key: KEY, cursor: 0 }, last: { code: B, why: 'left' } },
];

// ── two GM phones publishing room docs (mirrors src/edge/sync.ts publishDo / publishNow / docSeen / docClaim / stretchLeft) ──
export type GmId = 0 | 1;
export type GmDocSlot = {
  /** Local canonical doc text (`SAME[name](want)`), or `''` when the publisher returns null. */
  want: string;
  /** Last canonical doc text seen in this stretch (`docSeen`), or null before the stretch's first poll. */
  seen: string | null;
  /** Explicit claim flag (`docClaim`), cleared in `stretchLeft` and once stored or equal. */
  claimed: boolean;
  pub: Publish;
  timerDue: boolean;
  inflight: { readonly gen: Gen; readonly text: string } | null;
};
export type GmPhone = {
  readonly device: DeviceId;
  gen: Gen;
  shownGen: Gen | null;
  shownDocs: Record<string, RoomDocCopy>;
  slots: Record<string, GmDocSlot>;
  wakePending: boolean;
};
export type TwoGmWorld = {
  now: number;
  docs: Record<string, RoomDocCopy>;
  phones: [GmPhone, GmPhone];
  puts: { readonly from: DeviceId; readonly name: string; readonly text: string; readonly at: number }[];
};

const DEFAULT_DOC = 'stash';
const asDocMap = (w: string | Record<string, string>): Record<string, string> => (typeof w === 'string' ? { [DEFAULT_DOC]: w } : w);
const gmDocSlot = (want: string): GmDocSlot => ({ want, seen: null, claimed: false, pub: PUBLISH_IDLE, timerDue: false, inflight: null });
const gmPhone = (device: DeviceId, wants: Record<string, string>): GmPhone => ({
  device,
  gen: 1 as Gen,
  shownGen: null,
  shownDocs: {},
  slots: Object.fromEntries(Object.entries(wants).map(([k, v]) => [k, gmDocSlot(v)])),
  wakePending: false,
});

/** True when `name` is `holders` and this phone's canonical holders doc has an empty `held` map while the room's is non-empty (rule 3). */
function emptyHoldersOverFilled(name: string, wantText: string, roomCopy: RoomDocCopy | null): boolean {
  if (name !== 'holders' || !wantText || !roomCopy) return false;
  try {
    const localHeld = (JSON.parse(wantText) as { held?: Record<string, unknown> }).held ?? {};
    const roomHeld = (JSON.parse(roomCopy.text) as { held?: Record<string, unknown> }).held ?? {};
    return Object.keys(localHeld).length === 0 && Object.keys(roomHeld).length > 0;
  } catch { return false; }
}

/** Starts a two-GM world with two different local saves (one doc string or a map of docs) and an empty room at virtual time `t0`. */
export function twoGmStart(want0: string | Record<string, string>, want1: string | Record<string, string>, t0 = Date.parse('2026-12-09T12:00:00.000Z')): TwoGmWorld {
  const m0 = asDocMap(want0), m1 = asDocMap(want1);
  const names = [...new Set([...Object.keys(m0), ...Object.keys(m1)])];
  const fill = (m: Record<string, string>): Record<string, string> => Object.fromEntries(names.map(n => [n, m[n] ?? '']));
  return {
    now: t0,
    docs: {},
    phones: [gmPhone('d-gm1' as DeviceId, fill(m0)), gmPhone('d-gm2' as DeviceId, fill(m1))],
    puts: [],
  };
}

function twoGmPublishDo(w: TwoGmWorld, who: GmId, name: string, ev: PublishEvent): void {
  const slot = w.phones[who].slots[name]!;
  const r = publishStep(slot.pub, ev);
  slot.pub = r.state;
  for (const fx of r.effects) {
    if (fx.type === 'setTimer') slot.timerDue = true;
    else if (fx.type === 'put') twoGmBeginPut(w, who, name, fx.gen);
  }
}

function twoGmBeginPut(w: TwoGmWorld, who: GmId, name: string, gen: Gen): void {
  const p = w.phones[who], slot = p.slots[name]!;
  if (p.gen !== gen || p.shownGen !== gen) { twoGmPublishDo(w, who, name, { type: 'answered', gen, put: 'unsent' }); return; }
  if (!slot.want) { slot.claimed = false; slot.seen = ''; twoGmPublishDo(w, who, name, { type: 'answered', gen, put: 'unsent' }); return; }
  const room = p.shownDocs[name] ?? null;
  const claimed = slot.claimed && !emptyHoldersOverFilled(name, slot.want, room);
  if (slot.claimed && !claimed) slot.claimed = false;
  const allow = mayPut({
    want: slot.want,
    seen: slot.seen,
    room,
    self: p.device,
    claimed,
  });
  if (!allow) {
    slot.claimed = false;
    slot.seen = slot.want;
    twoGmPublishDo(w, who, name, { type: 'answered', gen, put: 'unsent' });
    return;
  }
  slot.inflight = { gen, text: slot.want };
}

/** Doc names on phone `who` whose room copy is another GM device's and differs (mirrors `sync.ts` `foreignDocs`). */
export function twoGmForeignDocs(w: TwoGmWorld, who: GmId): string[] {
  const p = w.phones[who];
  if (p.shownGen !== p.gen) return [];
  const out: string[] = [];
  for (const [name, slot] of Object.entries(p.slots)) {
    const room = p.shownDocs[name] ?? null;
    if (!room || room.from === p.device || !slot.want) continue;
    if (emptyHoldersOverFilled(name, slot.want, room)) continue;
    if (slot.want !== room.text) out.push(name);
  }
  return out;
}

/** Explicit GM claim on phone `who`: marks claimable foreign docs and republishes (mirrors `sync.ts` `claimRoom`). */
export function twoGmClaim(w: TwoGmWorld, who: GmId): void {
  const p = w.phones[who];
  if (p.shownGen !== p.gen) return;
  for (const name of twoGmForeignDocs(w, who)) p.slots[name]!.claimed = true;
  for (const name of Object.keys(p.slots)) twoGmPublishDo(w, who, name, { type: 'changed', gen: p.gen });
}

/** One GM phone polls the room: reads the room docs, seeds `seen` once per stretch, and republishes. */
export function twoGmPoll(w: TwoGmWorld, who: GmId): void {
  const p = w.phones[who];
  p.wakePending = false;
  p.shownGen = p.gen;
  p.shownDocs = Object.fromEntries(Object.entries(w.docs).map(([k, v]) => [k, { ...v }]));
  for (const [name, slot] of Object.entries(p.slots)) {
    if (slot.seen === null) slot.seen = slot.want;
    twoGmPublishDo(w, who, name, { type: 'changed', gen: p.gen });
  }
}

/** Raises `changed` on GM phone `who` without changing any doc (e.g. an unrelated save change or status change). */
export function twoGmRepublish(w: TwoGmWorld, who: GmId): void {
  const p = w.phones[who];
  for (const name of Object.keys(p.slots)) twoGmPublishDo(w, who, name, { type: 'changed', gen: p.gen });
}

/** One GM phone edits its local save for `name` (default `'stash'`), raising `changed` on its publisher. */
export function twoGmEdit(w: TwoGmWorld, who: GmId, nextWant: string, name = DEFAULT_DOC): void {
  const p = w.phones[who];
  p.slots[name]!.want = nextWant;
  twoGmPublishDo(w, who, name, { type: 'changed', gen: p.gen });
}

/** Fires the pending publish debounce timer on GM phone `who` for `name` (default `'stash'`). */
export function twoGmTimer(w: TwoGmWorld, who: GmId, name = DEFAULT_DOC): void {
  const p = w.phones[who], slot = p.slots[name]!;
  if (!slot.timerDue) return;
  slot.timerDue = false;
  twoGmPublishDo(w, who, name, { type: 'due', gen: p.gen });
}

/** Delivers the server's answer to GM phone `who`'s in-flight PUT for `name` (default `'stash'`). */
export function twoGmDeliverPut(w: TwoGmWorld, who: GmId, answer: Exclude<PutAnswer, 'unsent'> = 'stored', name = DEFAULT_DOC): void {
  const p = w.phones[who], slot = p.slots[name]!, req = slot.inflight;
  if (!req) return;
  slot.inflight = null;
  if (answer === 'stored') {
    const stored: RoomDocCopy = { text: req.text, from: p.device };
    w.docs[name] = stored;
    w.puts.push({ from: p.device, name, text: req.text, at: w.now });
    if (p.shownGen === req.gen && p.gen === req.gen) p.shownDocs[name] = { ...stored };
    if (p.gen === req.gen) { slot.seen = req.text; slot.claimed = false; }
    w.phones[who === 0 ? 1 : 0].wakePending = true;
  }
  twoGmPublishDo(w, who, name, { type: 'answered', gen: req.gen, put: answer });
}

/** GM phone `who` leaves its stretch and starts a fresh one (mirrors `stretchLeft`: clears `seen` and `claimed`, drops timers/requests). */
export function twoGmRestartStretch(w: TwoGmWorld, who: GmId): void {
  const p = w.phones[who];
  p.wakePending = false;
  for (const [name, slot] of Object.entries(p.slots)) {
    slot.seen = null;
    slot.claimed = false;
    slot.timerDue = false;
    slot.inflight = null;
    twoGmPublishDo(w, who, name, { type: 'left' });
  }
  p.gen = (p.gen + 1) as Gen;
}

/** Drives wakes, debounce timers, and in-flight puts until quiescent, failing if puts do not settle within `maxSteps`. */
export function twoGmSettle(w: TwoGmWorld, maxSteps = 80): number {
  let steps = 0;
  while (steps < maxSteps) {
    let moved = false;
    for (const who of [0, 1] as const) {
      const p = w.phones[who];
      for (const [name, slot] of Object.entries(p.slots)) {
        if (slot.inflight) { twoGmDeliverPut(w, who, 'stored', name); moved = true; steps++; break; }
        if (slot.timerDue) { twoGmTimer(w, who, name); moved = true; steps++; break; }
      }
      if (moved) break;
      if (p.wakePending) { w.now += 40; twoGmPoll(w, who); moved = true; steps++; break; }
    }
    if (!moved) return steps;
  }
  throw new Error(`two-GM publish world did not settle within ${maxSteps} steps (puts=${w.puts.length})`);
}

/** Runs `rounds` normal periodic poll ticks (each `POLL_MS` apart) on active GMs and settles after each. */
export function twoGmPollRounds(w: TwoGmWorld, active: readonly GmId[], rounds: number): void {
  for (let i = 0; i < rounds; i++) {
    w.now += POLL_MS;
    for (const who of active) twoGmPoll(w, who);
    twoGmSettle(w);
  }
}
