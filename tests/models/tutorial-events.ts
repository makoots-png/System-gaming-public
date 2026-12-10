// Events and starting hunters for walking the Practice Gate machine (src/core/tutorial-gate.ts `TABLE`).
import { RULES } from '../../src/core/rules.ts';
import { freshSave } from '../../src/core/save.ts';
import type { ParseEnv } from '../../src/core/save.ts';
import { applyStarterTemplate } from '../../src/core/hunter/templates.ts';
import { PRACTICE_CHECK_DC, startPracticeGate } from '../../src/core/tutorial-gate.ts';
import type { TutorialGateEvent, TutorialGateState } from '../../src/core/tutorial-gate.ts';
import { dev } from '../fixtures/ids.ts';

const ENV: ParseEnv = {
  now: new Date('2026-12-09T12:00:00.000Z'),
  newDeviceId: () => dev('d-tut-chart'),
  newDeviceToken: () => 'tut-chart-device-token-0123456789',
};

const starter = (templateId: 'fighter' | 'tanker' | 'healer'): TutorialGateState => {
  const save = applyStarterTemplate(freshSave(ENV, { onboarded: true }), { name: templateId, templateId }, RULES);
  return startPracticeGate(save.hunters[0]!, RULES);
};

/** One starting Practice Gate state per coaching lane (DPS, Tanker, Healer). */
export const STARTS: readonly TutorialGateState[] = [
  starter('fighter'),
  starter('tanker'),
  starter('healer'),
];

/** Every event kind accepted by `stepPracticeGate` (`TABLE`). */
export const WALK_EVENTS: readonly TutorialGateEvent[] = [
  { type: 'checked', total: PRACTICE_CHECK_DC },
  { type: 'act' },
  { type: 'heal' },
  { type: 'heal', useSkill: true },
  { type: 'skip' },
  { type: 'claimed' },
];
