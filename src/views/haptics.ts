// haptics.ts: device-only tactile feedback for combat hits, damage, turns, and dice.
// Mirrors motion.ts: reads `<html data-haptics>` (set from `store.prefs().haptics` by custom.js, default on) and
// `!motion.reduced()`. Silently no-ops on browsers without `navigator.vibrate` (graceful degradation).
// GM taps are capped at `tick` so the GM phone never buzzes heavily during room management.
import { reduced } from './motion.ts';

/** Five tactile patterns: subtle tick, combat hit, crit/kill punch, player hurt, and turn/dodge double-tap. */
export type HapticKind = 'tick' | 'hit' | 'crit' | 'hurt' | 'turn';

/** Duration (ms) or pulse sequence for haptic pattern `kind`. */
export function hapticPattern(kind: HapticKind): number | readonly number[] {
  switch (kind) {
    case 'tick': return 10;
    case 'hit': return 18;
    case 'crit': return [24, 36, 48];
    case 'hurt': return [35, 30, 55];
    case 'turn': return [20, 40, 20];
  }
}

/** True when this browser exposes `navigator.vibrate`. */
export const canVibrate = (): boolean =>
  typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';

/** True when haptics are supported, turned on in device prefs (`<html data-haptics>` != 'off'), and motion is not reduced. */
export const hapticsEnabled = (): boolean =>
  canVibrate()
  && typeof document !== 'undefined'
  && document.documentElement.dataset['haptics'] !== 'off'
  && !reduced();

/**
 * Triggers haptic pattern `kind` when enabled. Returns true if the browser accepted the vibration, false on no-op.
 * When `opts.gm` is true, only `tick` may fire so GM controls never trigger heavy combat buzzes.
 */
export function buzz(kind: HapticKind, opts?: { readonly gm?: boolean }): boolean {
  if (!hapticsEnabled()) return false;
  if (opts?.gm && kind !== 'tick') return false;
  // W3C Vibration API returns false when blocked/unsupported and never throws.
  return Boolean(navigator.vibrate(hapticPattern(kind) as VibratePattern));
}
