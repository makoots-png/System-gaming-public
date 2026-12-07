// onboarding.ts: the first-run window, one table (docs/state-machines.md, "First-run setup"): the steps of setup, what
// a step's tap has under way, and the ? guide that shares the window. Pure: the view draws the state, sends the events,
// carries out the writes and the effects.
//
// The app opens setup (`start`) on `welcome` (the Front Door with clickable Player and GM cards), or on `invite` when
// opened via a room invite link and a room server is there. Each window of onboard.js is a state; each
// button is an event. A player ends on `hunterCreated` (next steps); a GM creates a room or starts offline directly
// from `gm`, landing on `#/room` or `#/gm` with no extra confirmation modal. The save is marked onboarded
// (settings.ts `onboarded`) on the one transition that leaves the setup steps, in the same write as what that choice
// changes (the seed hunter made the player's own, the starter or blank campaign): a reload before it starts over, a
// reload after it does not.
import type { TapKind } from './sync/taps.ts';

export const ONBOARD_STEPS = ['shut', 'quickstart', 'welcome', 'invite', 'player', 'gm', 'hunterCreated'] as const;
/**
 * `shut`: no window (before setup, after it, between reads of the ? guide). `quickstart`: the ? guide. `welcome`: the
 * Front Door explaining the app with clickable Player and GM role cards (or Skip for now). `invite`: unified Template
 * or Scratch hunter builder opened from an invite link with the room code pinned. `player`: unified Template or Scratch
 * hunter builder opened from the Front Door with optional room code. `gm`: choose starter or blank campaign,
 * optionally add 4 sample hunters, and either create a room or start offline. `hunterCreated`: the player's System
 * Awakening card and next steps.
 */
export type OnboardStep = (typeof ONBOARD_STEPS)[number];

/** Why the invite's or the player's room check found no room to join: no answer, or no such room. */
export type OnboardingMiss = Extract<TapKind, 'net' | 'notfound'>;
/**
 * The invite's Join. `fresh`: not tapped. `checking`: its first check of the room is out. `failed`: the last check
 * found no room (`why`); the button reads Try again and other options reads Continue without a room. `retrying`: a check
 * after a failure is out (`why`: the failure before it, which a refused write goes back to).
 */
export type OnboardingJoin =
  | { readonly is: 'fresh' }
  | { readonly is: 'checking' }
  | { readonly is: 'failed'; readonly why: OnboardingMiss }
  | { readonly is: 'retrying'; readonly why: OnboardingMiss };
/** Build your hunter's Awaken tap: `ready`, or `checking` the typed room code before it begins. */
export type OnboardingBegin = 'ready' | 'checking';
/** GM setup's Create room and start. `idle`: not tapped (or offline). `creating`: the create is out. `failed`: it failed (`why`). */
export type OnboardingCreate =
  | { readonly is: 'idle' }
  | { readonly is: 'creating' }
  | { readonly is: 'failed'; readonly why: TapKind };

/** The window. `B`: what had the focus as the ? guide opened, given back as it closes; the core only carries it. */
export type OnboardingAt<B> =
  | { readonly at: 'shut' | 'welcome' | 'hunterCreated' }
  | { readonly at: 'quickstart'; readonly back: B }
  | { readonly at: 'invite'; readonly join: OnboardingJoin }
  | { readonly at: 'player'; readonly begin: OnboardingBegin }
  | { readonly at: 'gm'; readonly create: OnboardingCreate };

/**
 * `start`: the app is ready and the save is not onboarded. `help`: the ? button. `gotIt`: the ? guide's Close or
 * Escape. `player`, `gm`: the role cards on the Front Door. `back`: Back. `skip`: Skip for now, Skip, or Escape on a
 * setup step. `more`: the invite's other options (or Continue without a room, or Escape). `try`: a Join or a Begin with
 * a room code checks the room. `missed`: that check found no room. `joined`: the invite's room is there. `begun`: the
 * player's Begin (with no code, or the code's room there). `refused`: the save refused the write of the tap just made.
 * `starter`, `blank`: GM Start offline (with starter or blank campaign). `sheet`: Open my sheet (or Escape). `join`:
 * Hunter created's Join a room. `create`: GM Create room and start. `created`, `createFailed`: its answer.
 */
export type OnboardingEvent<B> =
  | { readonly type: 'start'; readonly invited: boolean }
  | { readonly type: 'help'; readonly back: B }
  | { readonly type: 'missed'; readonly why: OnboardingMiss }
  | { readonly type: 'createFailed'; readonly why: TapKind }
  | { readonly type: 'gotIt' | 'player' | 'gm' | 'back' | 'skip' | 'more' | 'try' | 'joined' | 'begun' | 'refused' | 'starter' | 'blank' | 'sheet' | 'join' | 'create' | 'created' };
type Type = OnboardingEvent<unknown>['type'];
export const ONBOARD_EVENTS = ['start', 'help', 'gotIt', 'player', 'gm', 'back', 'skip', 'more', 'try', 'missed', 'joined', 'begun', 'refused', 'starter', 'blank', 'sheet', 'join', 'create', 'created', 'createFailed'] as const satisfies readonly Type[];

/** `dropInvite`: forget the invite link's room. `cancelCreate`: stop the create under way. `focus`: give the focus back to `back`. */
export type OnboardingFx<B> = { readonly type: 'dropInvite' } | { readonly type: 'cancelCreate' } | { readonly type: 'focus'; readonly back: B };
/** A transition: the next state, whether its write marks the save onboarded, and what the view carries out. */
export type Onboarded<B> = { readonly to: OnboardingAt<B>; readonly marks: boolean; readonly fx: readonly OnboardingFx<B>[] };

type Move = { readonly to: OnboardingAt<unknown>; readonly fx: readonly OnboardingFx<unknown>[] };
type Cell<S extends OnboardStep, E extends Type> =
  ((s: Extract<OnboardingAt<unknown>, { at: S }>, e: Extract<OnboardingEvent<unknown>, { type: E }>) => Move | null) | null;
type Table = { readonly [S in OnboardStep]: { readonly [E in Type]: Cell<S, E> } };

const NONE = { start: null, help: null, gotIt: null, player: null, gm: null, back: null, skip: null, more: null, try: null, missed: null, joined: null, begun: null, refused: null, starter: null, blank: null, sheet: null, join: null, create: null, created: null, createFailed: null } as const;
const to = (s: OnboardingAt<unknown>, ...fx: OnboardingFx<unknown>[]): Move => ({ to: s, fx });
const SHUT = to({ at: 'shut' }), WELCOME = to({ at: 'welcome' }), HUNTER_CREATED = to({ at: 'hunterCreated' });
const invite = (join: OnboardingJoin): Move => to({ at: 'invite', join });
const player = (begin: OnboardingBegin): Move => to({ at: 'player', begin });
const gmAt = (create: OnboardingCreate): Move => to({ at: 'gm', create });
const tried = (j: OnboardingJoin): j is Extract<OnboardingJoin, { why: OnboardingMiss }> => j.is === 'failed' || j.is === 'retrying';
const out = (j: OnboardingJoin): boolean => j.is === 'checking' || j.is === 'retrying';
const leaveGm = (s: Extract<OnboardingAt<unknown>, { at: 'gm' }>, dest: OnboardingAt<unknown>): Move =>
  (s.create.is === 'creating' ? to(dest, { type: 'cancelCreate' }) : to(dest));

/** What each event does in each state; null where it does not apply (a stale tap, a second tap while one is out, a late answer). The typecheck asks for every cell. */
const TABLE: Table = {
  shut: { ...NONE, start: (_, e) => (e.invited ? invite({ is: 'fresh' }) : WELCOME), help: (_, e) => to({ at: 'quickstart', back: e.back }) },
  quickstart: { ...NONE, gotIt: s => to({ at: 'shut' }, { type: 'focus', back: s.back }) },
  welcome: { ...NONE, player: () => player('ready'), gm: () => gmAt({ is: 'idle' }), skip: () => SHUT },
  invite: {
    ...NONE,
    // after a failure the button reads Continue without a room: the invite is dropped, so nothing offers it again
    more: s => (tried(s.join) ? to({ at: 'welcome' }, { type: 'dropInvite' }) : WELCOME),
    try: s => (s.join.is === 'fresh' ? invite({ is: 'checking' }) : s.join.is === 'failed' ? invite({ is: 'retrying', why: s.join.why }) : null),
    missed: (s, e) => (out(s.join) ? invite({ is: 'failed', why: e.why }) : null),
    joined: s => (out(s.join) ? HUNTER_CREATED : null),
    refused: s => (s.join.is === 'checking' ? invite({ is: 'fresh' }) : s.join.is === 'retrying' ? invite({ is: 'failed', why: s.join.why }) : null),
  },
  player: {
    ...NONE, back: () => WELCOME, skip: () => SHUT, begun: () => HUNTER_CREATED,
    try: s => (s.begin === 'ready' ? player('checking') : null),
    missed: s => (s.begin === 'checking' ? player('ready') : null),
    refused: s => (s.begin === 'checking' ? player('ready') : null),
  },
  gm: {
    ...NONE,
    back: s => leaveGm(s, { at: 'welcome' }),
    skip: s => leaveGm(s, { at: 'shut' }),
    starter: s => leaveGm(s, { at: 'shut' }),
    blank: s => leaveGm(s, { at: 'shut' }),
    create: s => (s.create.is === 'creating' ? null : gmAt({ is: 'creating' })),
    created: s => (s.create.is === 'creating' ? SHUT : null),
    createFailed: (s, e) => (s.create.is === 'creating' ? gmAt({ is: 'failed', why: e.why }) : null),
    refused: s => (s.create.is === 'creating' ? to({ at: 'gm', create: { is: 'idle' } }, { type: 'cancelCreate' }) : null),
  },
  hunterCreated: { ...NONE, sheet: () => SHUT, join: () => SHUT },
};

/** The steps of setup: leaving them marks the save onboarded. */
const SETUP: ReadonlySet<OnboardStep> = new Set(['welcome', 'invite', 'player', 'gm']);

/** The transition `e` makes from `s`, or null when it does not apply there. */
export function onboardStep<B>(s: OnboardingAt<B>, e: OnboardingEvent<B>): Onboarded<B> | null {
  // The table's type pairs each state with its own cells and each cell with its own event, so the cell for `s.at` and
  // `e.type` takes them. The cells only carry `B`, so the table for `unknown` is the table for every `B`.
  const cell = (TABLE[s.at] as { readonly [E in Type]: ((s: OnboardingAt<B>, e: OnboardingEvent<B>) => Move | null) | null })[e.type];
  const m = cell === null ? null : cell(s, e);
  if (m === null) return null;
  return { to: m.to as OnboardingAt<B>, marks: SETUP.has(s.at) && !SETUP.has(m.to.at), fx: m.fx as readonly OnboardingFx<B>[] };
}

/** What the invite's Join shows: busy while a check is out; Try again and Continue without a room once one failed; the last failure's kind while it shows. */
export const joinShows = (j: OnboardingJoin): { busy: boolean; tried: boolean; why: OnboardingMiss | null } =>
  ({ busy: out(j), tried: tried(j), why: j.is === 'failed' ? j.why : null });
/** What Create room and start shows: busy while the create is out; why it failed while that shows. */
export const createShows = (c: OnboardingCreate): { busy: boolean; why: TapKind | null } =>
  ({ busy: c.is === 'creating', why: c.is === 'failed' ? c.why : null });
