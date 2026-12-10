// The chart of the 3-beat Practice Gate (src/core/tutorial-gate.ts `TABLE`), walked breadth first over tests/models/tutorial-events.ts.
import { RULES } from '../../src/core/rules.ts';
import { TUTORIAL_BEATS, stepPracticeGate } from '../../src/core/tutorial-gate.ts';
import type { TutorialGateEvent, TutorialGateState } from '../../src/core/tutorial-gate.ts';
import { STARTS, WALK_EVENTS } from '../../tests/models/tutorial-events.ts';
import { bfs, machine } from '../statecharts.ts';

function label(s: TutorialGateState): string | readonly string[] {
  switch (s.beat) {
    case 'check': return 'Beat 1: Stat check';
    case 'strike': return ['Beat 2: Mini-arena strike', s.shielded ? 'Shield up: strike' : 'Ready to act'];
    case 'heal': return ['Beat 3: Recover and finish', s.healed ? 'Healed: finish the goblin' : 'Counterhit: heal first'];
    case 'claim': return 'Gate cleared: claim reward';
    case 'skipped': return 'Skipped (replayable)';
    case 'done': return 'Reward claimed (done)';
  }
}

function step(ev: TutorialGateEvent, from: TutorialGateState, to: TutorialGateState): string {
  switch (ev.type) {
    case 'checked': return 'roll stat check';
    case 'act':
      if (from.beat === 'strike' && to.beat === 'strike') return 'Tanker casts Shield Wall';
      if (from.beat === 'strike' && to.beat === 'heal') return 'strike Stray Goblin (counterhit)';
      if (from.beat === 'strike' && to.beat === 'claim') return 'strike defeats Stray Goblin';
      return 'finishing strike defeats Stray Goblin';
    case 'heal': return ev.useSkill && from.beat === 'heal' && from.role === 'healer' ? 'cast Mending Aura' : 'tap Practice Potion (free)';
    case 'skip': return 'tap Skip tutorial';
    case 'claimed': return 'tap Claim reward';
  }
}

const key = (s: TutorialGateState): string =>
  s.beat === 'strike' ? `strike:${s.role}:${s.shielded}`
    : s.beat === 'heal' ? `heal:${s.role}:${s.healed}`
      : s.beat === 'check' ? `check:${s.role}`
        : s.beat;

export const tutorialGate = machine<TutorialGateState, TutorialGateEvent>({
  name: 'Practice Gate',
  walked: `Every beat reachable from ${STARTS.length} starter coaching lanes (DPS, Tanker, Healer) under the ${WALK_EVENTS.length} events of tests/models/tutorial-events.ts, breadth first.`,
  walk: () => bfs(STARTS, s => WALK_EVENTS.map(event => ({ event, to: stepPracticeGate(s, event, RULES) })), key),
  kinds: TUTORIAL_BEATS,
  kindsOf: s => [s.beat],
  views: [{
    title: 'The 3-beat Practice Gate, from stat check to one-time reward',
    note: 'The arena runs an ephemeral 5x4 fight in memory and never writes save.fight. Skip leaves the hunter replayable from Fight or Quick Start. Claim routes the one-time reward (+35 gold, 1 Health Potion (E), Gate-Tested title, 0 XP/AP) through grant in src/core/hunter/grant.ts and skips GM approval so first-time onboarding finishes immediately. Dead, collapsed, held-in-fight, or already-done hunters are refused before payment.',
    hides: '',
    state: label,
    step,
  }],
  where: [
    ['The union', '`TutorialGateState`, `TutorialGateBeat`, `TUTORIAL_BEATS`, `TutorialGateEvent`, `TUTORIAL_EVENTS`, and `TABLE` in `src/core/tutorial-gate.ts`'],
    ['What changes it', '`stepPracticeGate(state, ev, R)`, `skipTutorialGate`, and `completeTutorialGate` (paying via `grant`)'],
    ['Who calls it', '`src/views/tutorial-gate.js`'],
    ['The test to copy', '`tests/tutorial-gate.test.ts`; the walk\'s events are in `tests/models/tutorial-events.ts`'],
    ['The recipe', 'docs/guide/hunters.md, "A state or event of the ... machine"'],
  ],
});
