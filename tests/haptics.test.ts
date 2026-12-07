import { afterEach, expect, test } from 'bun:test';
import { buzz, canVibrate, hapticPattern, hapticsEnabled, type HapticKind } from '../src/views/haptics.ts';

const g = globalThis as Record<string, unknown>;
const saved = {
  document: g['document'],
  matchMedia: g['matchMedia'],
  navigator: g['navigator'],
};

function setEnv(opts: {
  motion?: 'os' | 'reduce' | 'full';
  haptics?: 'on' | 'off';
  osReduce?: boolean;
  vibrate?: ((p: VibratePattern) => boolean) | null;
}) {
  const dataset: Record<string, string> = {};
  if (opts.motion && opts.motion !== 'os') dataset['motion'] = opts.motion;
  if (opts.haptics) dataset['haptics'] = opts.haptics;
  g['document'] = { documentElement: { dataset } };
  g['matchMedia'] = (q: string) => ({ matches: Boolean(opts.osReduce && q.includes('reduce')) });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: opts.vibrate === null ? {} : { vibrate: opts.vibrate ?? (() => true) },
  });
}

afterEach(() => {
  g['document'] = saved.document;
  g['matchMedia'] = saved.matchMedia;
  if (saved.navigator !== undefined) Object.defineProperty(globalThis, 'navigator', { configurable: true, value: saved.navigator });
});

test('exposes all 5 tactile patterns and defaults to enabled when data-haptics is unset', () => {
  setEnv({ motion: 'full' });
  expect(hapticsEnabled()).toBe(true);
  const kinds: HapticKind[] = ['tick', 'hit', 'crit', 'hurt', 'turn'];
  for (const k of kinds) {
    const p = hapticPattern(k);
    expect(typeof p === 'number' ? p > 0 : Array.isArray(p) && p.length >= 3).toBe(true);
  }
});

test('buzz fires all 5 patterns on a player phone, caps GM taps at tick, and obeys prefs and reduced motion', () => {
  const seen: VibratePattern[] = [];
  setEnv({ motion: 'full', haptics: 'on', vibrate: p => { seen.push(p); return true; } });
  expect(canVibrate()).toBe(true);
  expect(hapticsEnabled()).toBe(true);

  const kinds: HapticKind[] = ['tick', 'hit', 'crit', 'hurt', 'turn'];
  for (const k of kinds) expect(buzz(k)).toBe(true);
  expect(seen).toEqual(kinds.map(hapticPattern));

  // GM cap: only tick fires; heavy combat patterns no-op
  seen.length = 0;
  expect(buzz('tick', { gm: true })).toBe(true);
  expect(buzz('hit', { gm: true })).toBe(false);
  expect(buzz('crit', { gm: true })).toBe(false);
  expect(buzz('hurt', { gm: true })).toBe(false);
  expect(buzz('turn', { gm: true })).toBe(false);
  expect(seen).toEqual([hapticPattern('tick')]);

  // Reduced motion (device choice and OS preference) suppresses every pattern
  seen.length = 0;
  setEnv({ motion: 'reduce', haptics: 'on', vibrate: p => { seen.push(p); return true; } });
  expect(hapticsEnabled()).toBe(false);
  for (const k of kinds) expect(buzz(k)).toBe(false);
  expect(seen).toEqual([]);

  setEnv({ motion: 'os', osReduce: true, haptics: 'on', vibrate: p => { seen.push(p); return true; } });
  expect(hapticsEnabled()).toBe(false);
  expect(buzz('hurt')).toBe(false);
  expect(seen).toEqual([]);

  // Device pref off suppresses every pattern even under full motion
  setEnv({ motion: 'full', haptics: 'off', vibrate: p => { seen.push(p); return true; } });
  expect(hapticsEnabled()).toBe(false);
  for (const k of kinds) expect(buzz(k)).toBe(false);
  expect(seen).toEqual([]);
});

test('graceful degradation: missing navigator.vibrate silently no-ops without throwing', () => {
  setEnv({ motion: 'full', haptics: 'on', vibrate: null });
  expect(canVibrate()).toBe(false);
  expect(hapticsEnabled()).toBe(false);
  expect(buzz('hurt')).toBe(false);
  expect(buzz('turn')).toBe(false);
});
