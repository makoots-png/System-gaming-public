// taps.ts: why a Create or Join tap failed, and the one set of words for it. Pure.
//
// src/edge/sync.ts rejects a tap's promise with a `TapError` of one of these kinds; the Room view, the GM view and
// onboarding say it with `tapWords`. Before, the kind was a bare string and each view had its own words, two of them
// read by HTTP status, so one failure read three ways and the GM view said "Could not reach the server" for every kind,
// another tab's takeover included (implicit audit 2, N9).

/**
 * Why a tap failed. `busy`: the link was not ready for a create or a join (it was leaving or held another). `replaced`:
 * an import, a restore or a reset replaced the campaign while it waited (no words: the new campaign is the answer).
 * `left`: the person ended it themself, with Leave room or Later while it waited (no words: they are where they asked).
 */
export const TAP_KINDS = ['badcode', 'notfound', 'keyRefused', 'removed', 'busy', 'replaced', 'left', 'net'] as const;
export type TapKind = (typeof TAP_KINDS)[number];

const WORDS: { readonly [K in TapKind]: ((code: string, typed: boolean) => string) | null } = {
  badcode: () => 'Enter the 6-character room code.',
  notfound: code => (code ? `There is no room ${code}.` : 'There is no room with that code.'),
  // a key the GM typed that the room refuses does not match it; a kept one is no longer valid
  keyRefused: (code, typed) => (typed ? 'That GM key does not match this room.' : `The GM key for ${code || 'that room'} is no longer valid.`),
  removed: () => 'The GM removed you from that room. Ask the GM to allow you back.',
  busy: () => 'Another create or join is under way. Try again in a moment.',
  replaced: null,
  left: null,
  net: () => 'Could not reach the server. Try again in a moment.',
};
/**
 * The words for a tap that failed as `kind` for room `code` (empty when none was typed); null when there is nothing to
 * say. `typed`: the GM typed the key the tap sent (the Room view's Rejoin as GM), rather than one this phone kept.
 */
export const tapWords = (kind: TapKind, code: string, typed = false): string | null => WORDS[kind]?.(code, typed) ?? null;

/** Why recovering a hunter with a released-seat claim code failed (`sync.claimSeat`). */
export const CLAIM_KINDS = [
  'badRoom', 'badClaim', 'readOnly', 'offline', 'inRoom', 'notBlank', 'gmKeys', 'inFight', 'noRoom', 'invalid', 'server', 'saveFailed',
] as const;
export type ClaimKind = (typeof CLAIM_KINDS)[number];

const CLAIM_WORDS: { readonly [K in ClaimKind]: (code: string) => string } = {
  badRoom: () => 'Enter the 6-character room code.',
  badClaim: () => 'Enter the 8-character claim code from your GM.',
  readOnly: () => 'Saving is paused in this tab. Reload and try again.',
  offline: () => 'Could not reach the room. Check your connection and try again.',
  inRoom: () => 'Leave your current room before recovering a hunter.',
  notBlank: () => 'This device already has a hunter with progress. Delete the hunter on this device first, or claim on a blank device.',
  gmKeys: () => 'You have saved GM keys on this device. Recover a player hunter on a blank device instead. Forgetting GM keys in Room removes your GM access to those rooms on this device.',
  inFight: () => 'A fight is open on this device. End the fight before recovering a hunter.',
  noRoom: code => (code ? `Room ${code} does not exist. Check the room code.` : 'That room does not exist. Check the room code.'),
  invalid: () => 'That claim code is expired, already used, or not valid for this room. Ask your GM to tap Release to a new device again.',
  server: () => 'The room returned an error. Try again.',
  saveFailed: () => 'Could not save the recovered hunter on this device.',
};
/** Plain words for why a released-seat claim failed for `code`. */
export const claimWords = (kind: ClaimKind, code = ''): string => CLAIM_WORDS[kind](code);
