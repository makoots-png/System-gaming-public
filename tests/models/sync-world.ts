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

// ── two GM phones publishing one room doc (mirrors src/edge/sync.ts publishDo / publishNow / docSeen / stretchLeft) ──
export type GmId = 0 | 1;
export type GmPhone = {
  readonly device: DeviceId;
  gen: Gen;
  /** Local canonical doc text (`SAME[name](want)`), or `''` when the publisher returns null. */
  want: string;
  /** Last canonical doc text seen in this stretch (`docSeen`), or null before the stretch's first poll. */
  seen: string | null;
  pub: Publish;
  shownGen: Gen | null;
  shownDoc: RoomDocCopy | null;
  shownPresence: Record<string, string>;
  shownPresenceAt: number | null;
  timerDue: boolean;
  inflight: { readonly gen: Gen; readonly text: string } | null;
  wakePending: boolean;
};
export type TwoGmWorld = {
  now: number;
  doc: RoomDocCopy | null;
  presence: Record<string, string>;
  phones: [GmPhone, GmPhone];
  puts: { readonly from: DeviceId; readonly text: string; readonly at: number }[];
};

const gmPhone = (device: DeviceId, want: string): GmPhone => ({
  device, gen: 1 as Gen, want, seen: null, pub: PUBLISH_IDLE,
  shownGen: null, shownDoc: null, shownPresence: {}, shownPresenceAt: null, timerDue: false, inflight: null, wakePending: false,
});

/** Starts a two-GM world with two different local saves and an empty room at virtual time `t0`. */
export function twoGmStart(want0: string, want1: string, t0 = Date.parse('2026-12-09T12:00:00.000Z')): TwoGmWorld {
  return {
    now: t0,
    doc: null,
    presence: {},
    phones: [gmPhone('d-gm1' as DeviceId, want0), gmPhone('d-gm2' as DeviceId, want1)],
    puts: [],
  };
}

function twoGmPublishDo(w: TwoGmWorld, who: GmId, ev: PublishEvent): void {
  const p = w.phones[who];
  const r = publishStep(p.pub, ev);
  p.pub = r.state;
  for (const fx of r.effects) {
    if (fx.type === 'setTimer') p.timerDue = true;
    else if (fx.type === 'put') twoGmBeginPut(w, who, fx.gen);
  }
}

function twoGmBeginPut(w: TwoGmWorld, who: GmId, gen: Gen): void {
  const p = w.phones[who];
  if (p.gen !== gen || p.shownGen !== gen) { twoGmPublishDo(w, who, { type: 'answered', gen, put: 'unsent' }); return; }
  if (!p.want) { p.seen = ''; twoGmPublishDo(w, who, { type: 'answered', gen, put: 'unsent' }); return; }
  const allow = mayPut({
    want: p.want,
    seen: p.seen,
    room: p.shownDoc,
    self: p.device,
    presence: p.shownPresenceAt !== null ? p.shownPresence : null,
    now: p.shownPresenceAt ?? 0,
  });
  if (!allow) {
    p.seen = p.want;
    twoGmPublishDo(w, who, { type: 'answered', gen, put: 'unsent' });
    return;
  }
  p.inflight = { gen, text: p.want };
}

/** One GM phone polls the room: records server presence, reads the room doc, seeds `seen` once per stretch, and republishes. */
export function twoGmPoll(w: TwoGmWorld, who: GmId): void {
  const p = w.phones[who];
  p.wakePending = false;
  w.presence[p.device] = new Date(w.now).toISOString();
  p.shownGen = p.gen;
  p.shownDoc = w.doc ? { ...w.doc } : null;
  p.shownPresence = { ...w.presence };
  p.shownPresenceAt = w.now;
  if (p.seen === null) p.seen = p.want;
  twoGmPublishDo(w, who, { type: 'changed', gen: p.gen });
}

/** Raises `changed` on GM phone `who` without changing this doc (e.g. an unrelated save change or status change). */
export function twoGmRepublish(w: TwoGmWorld, who: GmId): void {
  const p = w.phones[who];
  twoGmPublishDo(w, who, { type: 'changed', gen: p.gen });
}

/** One GM phone edits its local save, raising `changed` on its publisher. */
export function twoGmEdit(w: TwoGmWorld, who: GmId, nextWant: string): void {
  const p = w.phones[who];
  p.want = nextWant;
  twoGmPublishDo(w, who, { type: 'changed', gen: p.gen });
}

/** Fires the pending publish debounce timer on GM phone `who`. */
export function twoGmTimer(w: TwoGmWorld, who: GmId): void {
  const p = w.phones[who];
  if (!p.timerDue) return;
  p.timerDue = false;
  twoGmPublishDo(w, who, { type: 'due', gen: p.gen });
}

/** Delivers the server's answer to GM phone `who`'s in-flight PUT (waking the other GM on `'stored'`). */
export function twoGmDeliverPut(w: TwoGmWorld, who: GmId, answer: Exclude<PutAnswer, 'unsent'> = 'stored'): void {
  const p = w.phones[who], req = p.inflight;
  if (!req) return;
  p.inflight = null;
  if (answer === 'stored') {
    const stored: RoomDocCopy = { text: req.text, from: p.device };
    w.doc = stored;
    w.puts.push({ from: p.device, text: req.text, at: w.now });
    if (p.shownGen === req.gen && p.gen === req.gen) p.shownDoc = { ...stored };
    if (p.gen === req.gen) p.seen = req.text;
    w.phones[who === 0 ? 1 : 0].wakePending = true;
  }
  twoGmPublishDo(w, who, { type: 'answered', gen: req.gen, put: answer });
}

/** GM phone `who` leaves its stretch and starts a fresh one (mirrors `stretchLeft`: clears `seen`, drops timers/requests). */
export function twoGmRestartStretch(w: TwoGmWorld, who: GmId): void {
  const p = w.phones[who];
  p.seen = null;
  p.timerDue = false;
  p.inflight = null;
  p.wakePending = false;
  twoGmPublishDo(w, who, { type: 'left' });
  p.gen = (p.gen + 1) as Gen;
}

/** Drives wakes, debounce timers, and in-flight puts until quiescent, failing if puts do not settle within `maxSteps`. */
export function twoGmSettle(w: TwoGmWorld, maxSteps = 40): number {
  let steps = 0;
  while (steps < maxSteps) {
    let moved = false;
    for (const who of [0, 1] as const) {
      const p = w.phones[who];
      if (p.inflight) { twoGmDeliverPut(w, who, 'stored'); moved = true; steps++; }
      else if (p.timerDue) { twoGmTimer(w, who); moved = true; steps++; }
      else if (p.wakePending) { w.now += 40; twoGmPoll(w, who); moved = true; steps++; }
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
