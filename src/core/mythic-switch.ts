// mythic-switch.ts: the GM's switch for mythic scripts (`fight.mythic.scripts`) as one step for `store.apply`,
// delegating to `ruleSet` in `hunter/build.ts`. The room's rules doc carries it to the players (`roomRulesOf`).
import { ruleSet } from './hunter/build.ts';
import type { Save } from './save.ts';
import type { Refused } from './save-step.ts';

/** The save with the mythic switch (`fight.mythic.scripts`) set to `on`. */
export const mythicSwitched = <S extends Pick<Save, 'rulesOverrides' | 'hunters'>>(
  save: S,
  on: boolean,
): S | Refused<'invalid' | 'too-big'> => ruleSet(save, 'fight.mythic.scripts', on);
