// claim.ts: installing a hunter recovered from a released room seat (`POST /api/rooms/:code/claim`). Pure.
// Only a blank phone (one untouched hunter, no open fight, no GM keys) may adopt another device's id and sheet.
// No step renames a stored hunter's id or writes over an existing campaign.
import { deviceOf } from '../ids.ts';
import type { RoomCode } from '../ids.ts';
import type { ClaimAnswer } from '../protocol.ts';
import type { Rules } from '../rules.ts';
import type { Save } from '../save.ts';
import { atSync, refuse } from '../save-step.ts';
import type { Refused } from '../save-step.ts';
import { seenWithout } from './seen.ts';
import { heardStep } from '../item-refs.ts';
import { untouched } from '../untouched.ts';

/** Why this phone may not claim a released seat onto its save right now. */
export type ClaimBlock = 'inFight' | 'gmKeys' | 'notBlank';

/**
 * Checks whether `save` is blank enough to adopt a released seat's `deviceId` and hunter without clobbering local
 * play, local fight/log references, or a GM campaign: no open fight, no held GM keys, and exactly one untouched hunter
 * (`untouched(h, R)`). Returns null when ready to claim, or the reason it is blocked.
 */
export function claimBlock(save: Save, R: Rules): ClaimBlock | null {
  if (save.fight !== null) return 'inFight';
  const sy = save.settings.sync;
  if (sy.gmKey != null || Object.keys(sy.gmKeys ?? {}).length > 0) return 'gmKeys';
  if (save.hunters.length !== 1 || !untouched(save.hunters[0]!, R)) return 'notBlank';
  return null;
}

/**
 * Installs a hunter recovered from a released room seat onto a blank phone in one step: adopts the seat's `deviceId`
 * so its `SheetKey` stays intact across the GM's fight, unique class holders, and roster; replaces the lone untouched
 * placeholder hunter; merges custom bag item defs into `heardItems`; marks onboarding done; and clears stale `seen`
 * cursor state for `room`. Refuses without changing `save` whenever `claimBlock(save, R)` is non-null.
 */
export function seatClaimed(
  save: Save,
  room: RoomCode,
  claimed: ClaimAnswer,
  R: Rules,
): Save | Refused<ClaimBlock> {
  const blocked = claimBlock(save, R);
  if (blocked) return refuse(blocked);
  const dev = deviceOf(claimed.key), h = claimed.sheet.hunter;
  const next: Save = atSync(sy => ({ ...sy, seen: seenWithout(sy.seen, room) }))({
    ...save,
    hunters: [h],
    settings: {
      ...save.settings,
      deviceId: dev,
      activeHunterId: h.id,
      onboarded: true,
    },
  });
  return heardStep(next, claimed.sheet.defs);
}
