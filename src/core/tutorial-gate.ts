// tutorial-gate.ts: pure 3-beat Practice Gate engine, ephemeral combat reducer wrapper, personal-gate ambush guard,
// and strictly once-per-hunter reward step (`completeTutorialGate`). Pure: never writes `save.fight`, never touches
// storage, DOM, or room fights.
import { builtInItemId, fightId } from './ids.ts';
import { dayKey } from './day.ts';
import type { Rules } from './rules.ts';
import type { Hunter, Save } from './save.ts';
import { isRefused, refuse } from './save-step.ts';
import type { Refused } from './save-step.ts';
import { told } from './session-log.ts';
import type { Stamp } from './session-log.ts';
import { STAT_KEYS } from './stats.ts';
import type { StatKey } from './stats.ts';
import { grant } from './hunter/grant.ts';
import { hunterSheet } from './hunter/sheet.ts';
import { refill, vitalStep } from './hunter/vitals.ts';
import { newRewards } from './rewards.ts';
import type { Rewards } from './rewards.ts';
import { seedMonsters } from './registry/monsters.ts';
import type { Monster } from './registry/monsters.ts';
import { ATTACK_ID } from './registry/abilities.ts';
import { combatantId } from './combat/ability-types.ts';
import type { Ability, AbilityId, CombatantId } from './combat/ability-types.ts';
import { reduce } from './combat/fight.ts';
import type { Fight, Running } from './combat/fight-types.ts';
import { needs } from './combat/resolve.ts';
import type { Aim, Rolls } from './combat/resolve.ts';
import { isUp, rowHp } from './combat/row-hp.ts';
import { hunterRow, monsterRows } from './combat/rows.ts';
import { openGrid, place } from './combat/space.ts';

/** Balance-safe one-time reward for clearing the Practice Gate (0 XP, 0 AP, 0 combat stats). */
export const PRACTICE_GATE_REWARD = {
  gold: 35,
  itemDefId: builtInItemId('health-potion-e'),
  itemName: 'Health Potion (E)',
  title: {
    name: 'Gate-Tested',
    desc: 'Cleared the Practice Gate.',
    bonus: {},
  },
} as const;

/** Target DC for Beat 1 (stat check on the Status sheet). */
export const PRACTICE_CHECK_DC = 10;
/** Starting HP of the Practice Gate's Stray Goblin. */
export const PRACTICE_GOBLIN_HP = 12;
/** Safe fixed damage of the Stray Goblin's counterhit before shield absorption and 50% HP floor. */
export const PRACTICE_GOBLIN_HIT = 6;
/** Free healing restored by the Practice Potion on Beat 3 (never spends a real bag item). */
export const PRACTICE_POTION_HEAL = 10;
/** Ephemeral mini-arena dimensions (within `GRID_SIDE = [4, 40]`). */
export const PRACTICE_GRID = { w: 5, h: 4 } as const;

export const PRACTICE_HUNTER_ID: CombatantId = combatantId('pg-hunter');
export const PRACTICE_GOBLIN_ID: CombatantId = combatantId('pg-goblin');
const PRACTICE_FIGHT_ID = fightId('practice-gate');

/** Role-aware coaching lane for the 3-beat Practice Gate. */
export type PracticeRole = 'tanker' | 'healer' | 'dps';

/** Player-facing copy for the Practice Gate (checked against voice.md). */
export const TUTORIAL_WORDS = {
  title: 'Practice Gate',
  skip: 'Skip tutorial',
  offerCta: 'Enter Practice Gate (45 s)',
  offerReward: '+35 gold, 1 Health Potion (E), Gate-Tested title',
  step1Prompt: (stat: StatKey, dc: number) => `Roll your first ${stat.toUpperCase()} check (DC ${dc}) below or on your sheet.`,
  step1Opened: (total: number, dc: number) => (total >= dc ? `Rolled ${total} vs DC ${dc}. The Practice Gate opens.` : `Rolled ${total}. You force the Practice Gate open.`),
  step2TankShield: 'Cast Shield Wall so your shield absorbs the goblin counterhit.',
  step2Attack: (name: string) => `Use ${name} to strike the Stray Goblin.`,
  step3HealPotion: 'The goblin scratched you. Tap Practice Potion (free) to heal.',
  step3HealAura: 'The goblin scratched you. Cast Mending Aura or tap Practice Potion (free) to recover.',
  step3Finish: (name: string) => `Finish with ${name} to defeat the Stray Goblin.`,
  clearedTitle: 'Gate cleared',
  clearedLine: 'You completed the Practice Gate.',
  claimCta: 'Claim reward',
  rewardSummary: '+35 gold, 1 Health Potion (E), and the Gate-Tested title.',
  logTitle: 'Practice Gate cleared',
  logText: 'Cleared the Practice Gate for +35 gold, 1 Health Potion (E), and the Gate-Tested title.',
} as const;

/** Refusal reasons for Practice Gate save steps. */
export type TutorialRefusal = 'off' | 'no-hunter' | 'already' | 'dead' | 'collapsed' | 'held';

/**
 * Whether the immediate "A GATE HAS APPEARED" personal-gate popup is deferred for `h`:
 * true only when this phone can answer the Practice Gate (`canAnswer`, i.e. not GM and not read-only),
 * `R.tutorial.on` is enabled, and `h.tutorial === 'new'`. Once the hunter completes or skips the Practice Gate
 * (`tutorial !== 'new'`), or if the GM turns `RULES.tutorial.on` off, personal-gate popups appear normally.
 */
export const defersPersonalGatePopup = (
  h: Pick<Hunter, 'tutorial'>,
  R: Pick<Rules, 'tutorial'>,
  canAnswer: boolean,
): boolean => canAnswer && R.tutorial.on && h.tutorial === 'new';

/** Whether `h` may enter and claim the Practice Gate under `R` (alive, not collapsed, and not held by a fight). */
export const canRunPracticeGate = (
  h: Pick<Hunter, 'tutorial' | 'life' | 'collapsed'>,
  R: Pick<Rules, 'tutorial'>,
  held: boolean,
): boolean =>
  R.tutorial.on && h.tutorial !== 'done' && h.life.at === 'up' && !h.collapsed && !held;

/** Highest confirmed stat on `h` (tie-broken deterministically in `STAT_KEYS` order) for Beat 1's check. */
export function bestStatOf(h: Pick<Hunter, 'stats'>): StatKey {
  let best: StatKey = STAT_KEYS[0];
  let top = h.stats[best] ?? 0;
  for (const k of STAT_KEYS) {
    const v = h.stats[k] ?? 0;
    if (v > top) {
      top = v;
      best = k;
    }
  }
  return best;
}

/** Role-aware Practice Gate coaching lane derived from job or known starter skill. */
export function practiceRoleOf(h: Pick<Hunter, 'job' | 'skills'>): PracticeRole {
  if (h.job === 'Tanker' || h.skills.some(s => s.name === 'Shield Wall')) return 'tanker';
  if (h.job === 'Healer' || h.skills.some(s => s.name === 'Mending Aura')) return 'healer';
  return 'dps';
}

const findRow = (f: Fight, id: CombatantId) => f.rows.find(r => r.id === id) ?? null;

/** Primary attack ability on the practice hunter's row (prefers offensive active skill if available, else weapon/unarmed attack). */
export function practiceAttackAbility(f: Fight): Ability {
  const row = findRow(f, PRACTICE_HUNTER_ID);
  if (!row) throw new Error('practice hunter row missing');
  const skill = row.abilities.find(a => a.id !== ATTACK_ID && (a.kind === 'strike' || a.kind === 'shot' || a.kind === 'blast'));
  return skill ?? row.abilities.find(a => a.id === ATTACK_ID) ?? row.abilities[0]!;
}

/** Support ability (`Shield Wall` for Tanker, `Mending Aura` for Healer) on the practice hunter's row, or null. */
export function practiceSupportAbility(f: Fight, role: PracticeRole): Ability | null {
  const row = findRow(f, PRACTICE_HUNTER_ID);
  if (!row) return null;
  const named = (name: string): Ability | null =>
    row.abilities.find(a => a.name === name) ?? row.abilities.find(a => a.kind === 'support') ?? null;
  if (role === 'tanker') return named('Shield Wall');
  if (role === 'healer') return named('Mending Aura');
  return null;
}

/** Builds a clean 12-HP Stray Goblin monster definition based on the shipped Goblin seed. */
function practiceGoblinMonster(R: Rules): Monster {
  const base = seedMonsters(R).find(m => m.id === 'seed:goblin') ?? seedMonsters(R)[0]!;
  const plain: Monster = { ...base, name: 'Stray Goblin', tweak: {} };
  const probe = monsterRows(plain, [PRACTICE_GOBLIN_ID], R)[0]!;
  const baseHp = Math.max(1, rowHp(probe));
  return { ...plain, tweak: { hp: PRACTICE_GOBLIN_HP / baseHp } };
}

/**
 * Builds the ephemeral 5×4 Practice Gate fight using pure `reduce` (`src/core/combat/fight.ts`).
 * Never touches `save.fight`, never mutates `h`, and always gives the hunter the first turn against a 12-HP Stray Goblin.
 */
export function createPracticeFight(h: Hunter, R: Rules): Running {
  const fullHunter: Hunter = { ...h, ...refill(h, hunterSheet(h, R).sheet) };
  const hRow = hunterRow(fullHunter, PRACTICE_HUNTER_ID, R);
  const gRaw = monsterRows(practiceGoblinMonster(R), [PRACTICE_GOBLIN_ID], R)[0]!;
  const gRow = { ...gRaw, name: 'Stray Goblin' };

  const added = reduce(null, {
    type: 'add',
    fightId: PRACTICE_FIGHT_ID,
    grid: openGrid(PRACTICE_GRID.w, PRACTICE_GRID.h),
    starts: { party: [place(1, 1)], foe: [place(2, 1)] },
    rows: [hRow, gRow],
    openings: [],
  }, { rules: R });
  if (!added.fight || added.fight.phase !== 'setup') throw new Error('failed to set up Practice Gate fight');

  const started = reduce(added.fight, {
    type: 'start',
    openings: [
      { id: PRACTICE_HUNTER_ID, d20: 20, tie: 0 },
      { id: PRACTICE_GOBLIN_ID, d20: 1, tie: 0 },
    ],
  }, { rules: R });
  if (!started.fight || started.fight.phase !== 'running') throw new Error('failed to start Practice Gate fight');

  let running = started.fight;
  const gCur = findRow(running, PRACTICE_GOBLIN_ID);
  if (gCur && isUp(gCur)) {
    const curHp = rowHp(gCur);
    if (curHp !== PRACTICE_GOBLIN_HP) {
      const adj = reduce(running, { type: 'adjust', id: PRACTICE_GOBLIN_ID, hp: PRACTICE_GOBLIN_HP - curHp }, { rules: R });
      if (adj.fight && adj.fight.phase === 'running') running = adj.fight;
    }
  }
  return running;
}

/** Builds deterministic, legal `Rolls` for a practice ability (`mode: 'mid'` on Beat 2, `'finish'` on Beat 3). */
function buildPracticeRolls(f: Running, by: CombatantId, ability: Ability, aim: Aim, R: Rules, mode: 'mid' | 'finish'): Rolls {
  const user = findRow(f, by)!;
  const need = needs(ability, user, f.rows, aim, f.grid, f.now, R);
  const dice: Record<CombatantId, number[]> = {};
  for (const [tid, list] of Object.entries(need.dice)) {
    dice[tid as CombatantId] = list.map(d => (mode === 'finish' ? d.sides : Math.max(1, Math.floor(d.sides / 2))));
  }
  const react: Record<CombatantId, number> = {};
  for (const tid of need.react) react[tid] = mode === 'finish' ? 5 : 14;
  const second = need.second ? Object.fromEntries(need.second.map(tid => [tid, react[tid]!])) : undefined;
  const boost = need.boost ? Object.fromEntries(need.boost.map(b => [b.id, Math.max(1, Math.floor(b.sides / 2))])) : undefined;
  return {
    dice,
    react,
    ...(need.refund ? { refund: 10 } : {}),
    ...(second ? { second } : {}),
    ...(boost ? { boost } : {}),
  };
}

/** State of an in-progress ephemeral 3-beat Practice Gate run (never persisted to `save.fight`). */
export type TutorialGateState =
  | {
    readonly beat: 'check';
    readonly stat: StatKey;
    readonly dc: number;
    readonly role: PracticeRole;
    readonly fight: Running;
    readonly rolled: number | null;
    readonly lastLine: string;
  }
  | {
    readonly beat: 'strike';
    readonly stat: StatKey;
    readonly dc: number;
    readonly role: PracticeRole;
    readonly fight: Running;
    readonly shielded: boolean;
    readonly lastLine: string;
    readonly lastDamage: number;
  }
  | {
    readonly beat: 'heal';
    readonly stat: StatKey;
    readonly dc: number;
    readonly role: PracticeRole;
    readonly fight: Running;
    readonly healed: boolean;
    readonly lastLine: string;
    readonly lastDamage: number;
    readonly goblinHit: number;
  }
  | {
    readonly beat: 'claim';
    readonly stat: StatKey;
    readonly dc: number;
    readonly role: PracticeRole;
    readonly fight: Fight;
    readonly lastLine: string;
    readonly lastDamage: number;
  }
  | { readonly beat: 'skipped' }
  | { readonly beat: 'done' };

/** Every beat kind of the Practice Gate state machine. */
export type TutorialGateBeat = TutorialGateState['beat'];
export const TUTORIAL_BEATS = ['check', 'strike', 'heal', 'claim', 'skipped', 'done'] as const satisfies readonly TutorialGateBeat[];

/** Events accepted by the 3-beat Practice Gate state machine. */
export type TutorialGateEvent =
  | { readonly type: 'checked'; readonly total: number }
  | { readonly type: 'act'; readonly abilityId?: AbilityId }
  | { readonly type: 'heal'; readonly useSkill?: boolean }
  | { readonly type: 'skip' }
  | { readonly type: 'claimed' };
export const TUTORIAL_EVENTS = ['checked', 'act', 'heal', 'skip', 'claimed'] as const satisfies readonly TutorialGateEvent['type'][];

/** Starts a fresh ephemeral 3-beat Practice Gate state for `h` under `R`. */
export function startPracticeGate(h: Hunter, R: Rules): TutorialGateState {
  const stat = bestStatOf(h);
  const role = practiceRoleOf(h);
  const fight = createPracticeFight(h, R);
  return {
    beat: 'check',
    stat,
    dc: PRACTICE_CHECK_DC,
    role,
    fight,
    rolled: null,
    lastLine: TUTORIAL_WORDS.step1Prompt(stat, PRACTICE_CHECK_DC),
  };
}

/** Runs the Stray Goblin's safe fixed counterhit (shield absorbs first; hunter always stays at or above 50% max HP). */
function applyGoblinCounterhit(f: Running, R: Rules): { readonly fight: Running; readonly dealt: number; readonly absorbed: number } {
  const hRow = findRow(f, PRACTICE_HUNTER_ID);
  if (!hRow || !isUp(hRow)) return { fight: f, dealt: 0, absorbed: 0 };
  const shieldLeft = hRow.shield ? Math.max(0, hRow.shield.amount) : 0;
  const absorbed = Math.min(shieldLeft, PRACTICE_GOBLIN_HIT);
  const afterShield = Math.max(0, PRACTICE_GOBLIN_HIT - absorbed);
  const curHp = rowHp(hRow);
  const floorHp = Math.ceil(hRow.sheet.hpMax * 0.5);
  const dealt = Math.min(afterShield, Math.max(0, curHp - floorHp));
  if (dealt <= 0) return { fight: f, dealt: 0, absorbed };
  const adj = reduce(f, { type: 'adjust', id: PRACTICE_HUNTER_ID, hp: -dealt }, { rules: R });
  return {
    fight: adj.fight && adj.fight.phase === 'running' ? adj.fight : f,
    dealt,
    absorbed,
  };
}

type In<B extends TutorialGateBeat> = Extract<TutorialGateState, { readonly beat: B }>;
type Cell<B extends TutorialGateBeat, E extends TutorialGateEvent['type']> =
  ((state: In<B>, ev: Extract<TutorialGateEvent, { readonly type: E }>, R: Rules) => TutorialGateState) | null;
type TutorialTable = { readonly [B in TutorialGateBeat]: { readonly [E in TutorialGateEvent['type']]: Cell<B, E> } };

const toSkipped = (): TutorialGateState => ({ beat: 'skipped' });
const toDone = (): TutorialGateState => ({ beat: 'done' });

function onChecked(state: In<'check'>, ev: Extract<TutorialGateEvent, { readonly type: 'checked' }>): TutorialGateState {
  const total = Number.isFinite(ev.total) ? Math.trunc(ev.total) : state.dc;
  return {
    beat: 'strike',
    stat: state.stat,
    dc: state.dc,
    role: state.role,
    fight: state.fight,
    shielded: false,
    lastLine: TUTORIAL_WORDS.step1Opened(total, state.dc),
    lastDamage: 0,
  };
}

function onStrikeAct(state: In<'strike'>, ev: Extract<TutorialGateEvent, { readonly type: 'act' }>, R: Rules): TutorialGateState {
  const hRow = findRow(state.fight, PRACTICE_HUNTER_ID);
  const gRow = findRow(state.fight, PRACTICE_GOBLIN_ID);
  if (!hRow || !gRow) return state;

  const support = practiceSupportAbility(state.fight, state.role);
  const wanted = ev.abilityId ? hRow.abilities.find(a => a.id === ev.abilityId) : null;
  const chosen = wanted ?? (state.role === 'tanker' && !state.shielded && support ? support : practiceAttackAbility(state.fight));

  // Self/ally support beat (e.g. Tanker casts Shield Wall before striking).
  if (chosen.kind === 'support') {
    const rolls = buildPracticeRolls(state.fight, PRACTICE_HUNTER_ID, chosen, PRACTICE_HUNTER_ID, R, 'mid');
    const res = reduce(state.fight, { type: 'act', by: PRACTICE_HUNTER_ID, ability: chosen.id, aim: PRACTICE_HUNTER_ID, rolls, force: true }, { rules: R });
    const nextFight = res.fight && res.fight.phase === 'running' ? res.fight : state.fight;
    return {
      ...state,
      fight: nextFight,
      shielded: true,
      lastLine: `${chosen.name} is up. Now strike the Stray Goblin.`,
    };
  }

  // Opening attack against Stray Goblin via real `reduce`.
  const beforeHp = rowHp(gRow);
  const rolls = buildPracticeRolls(state.fight, PRACTICE_HUNTER_ID, chosen, PRACTICE_GOBLIN_ID, R, 'mid');
  const res = reduce(state.fight, { type: 'act', by: PRACTICE_HUNTER_ID, ability: chosen.id, aim: PRACTICE_GOBLIN_ID, rolls, force: true }, { rules: R });
  const afterFight = res.fight ?? state.fight;
  const gAfter = findRow(afterFight, PRACTICE_GOBLIN_ID);
  const afterHp = gAfter && isUp(gAfter) ? rowHp(gAfter) : 0;
  const dealt = Math.max(0, beforeHp - afterHp);

  // If a high attack already defeated the goblin on Beat 2, move cleanly to claim.
  if (afterFight.phase !== 'running' || afterHp <= 0) {
    return {
      beat: 'claim',
      stat: state.stat,
      dc: state.dc,
      role: state.role,
      fight: afterFight,
      lastLine: `${chosen.name} dealt ${dealt} damage and defeated the Stray Goblin.`,
      lastDamage: dealt,
    };
  }

  // Safe goblin counterhit opens Beat 3 (heal + finish).
  const counter = applyGoblinCounterhit(afterFight, R);
  const hitNote = counter.absorbed > 0 && counter.dealt === 0
    ? `Your shield absorbed all ${counter.absorbed} damage.`
    : counter.absorbed > 0
      ? `Your shield absorbed ${counter.absorbed} damage. You took ${counter.dealt} HP.`
      : `The Stray Goblin hit back for ${counter.dealt} HP.`;
  return {
    beat: 'heal',
    stat: state.stat,
    dc: state.dc,
    role: state.role,
    fight: counter.fight,
    healed: false,
    lastLine: `${chosen.name} hit for ${dealt} damage. ${hitNote}`,
    lastDamage: dealt,
    goblinHit: counter.dealt,
  };
}

function onHeal(state: In<'heal'>, ev: Extract<TutorialGateEvent, { readonly type: 'heal' }>, R: Rules): TutorialGateState {
  if (state.healed) return state;
  let nextFight = state.fight;
  let line = `Practice Potion restored ${PRACTICE_POTION_HEAL} HP.`;
  if (ev.useSkill && state.role === 'healer') {
    const aura = practiceSupportAbility(nextFight, 'healer');
    if (aura) {
      const rolls = buildPracticeRolls(nextFight, PRACTICE_HUNTER_ID, aura, PRACTICE_HUNTER_ID, R, 'mid');
      const res = reduce(nextFight, { type: 'act', by: PRACTICE_HUNTER_ID, ability: aura.id, aim: PRACTICE_HUNTER_ID, rolls, force: true }, { rules: R });
      if (res.fight && res.fight.phase === 'running') nextFight = res.fight;
      line = `${aura.name} restored your HP.`;
    }
  }
  const adj = reduce(nextFight, { type: 'adjust', id: PRACTICE_HUNTER_ID, hp: PRACTICE_POTION_HEAL }, { rules: R });
  if (adj.fight && adj.fight.phase === 'running') nextFight = adj.fight;
  return {
    ...state,
    fight: nextFight,
    healed: true,
    lastLine: line,
  };
}

function onHealAct(state: In<'heal'>, ev: Extract<TutorialGateEvent, { readonly type: 'act' }>, R: Rules): TutorialGateState {
  if (!state.healed) return state;
  const hRow = findRow(state.fight, PRACTICE_HUNTER_ID);
  const gRow = findRow(state.fight, PRACTICE_GOBLIN_ID);
  if (!hRow || !gRow) return state;
  const wanted = ev.abilityId ? hRow.abilities.find(a => a.id === ev.abilityId && a.aim !== 'self') : null;
  const chosen = wanted ?? practiceAttackAbility(state.fight);
  const beforeHp = rowHp(gRow);
  const rolls = buildPracticeRolls(state.fight, PRACTICE_HUNTER_ID, chosen, PRACTICE_GOBLIN_ID, R, 'finish');
  const res = reduce(state.fight, { type: 'act', by: PRACTICE_HUNTER_ID, ability: chosen.id, aim: PRACTICE_GOBLIN_ID, rolls, force: true }, { rules: R });
  let afterFight = res.fight ?? state.fight;
  const gAfter = findRow(afterFight, PRACTICE_GOBLIN_ID);
  let afterHp = gAfter && isUp(gAfter) ? rowHp(gAfter) : 0;
  let dealt = Math.max(0, beforeHp - afterHp);

  // Guarantee the finishing strike clears the remaining goblin HP so Beat 3 finishes cleanly in 1 tap.
  if (afterFight.phase === 'running' && afterHp > 0) {
    const fin = reduce(afterFight, { type: 'adjust', id: PRACTICE_GOBLIN_ID, hp: -afterHp }, { rules: R });
    if (fin.fight) afterFight = fin.fight;
    dealt = beforeHp;
    afterHp = 0;
  }

  return {
    beat: 'claim',
    stat: state.stat,
    dc: state.dc,
    role: state.role,
    fight: afterFight,
    lastLine: `${chosen.name} dealt ${dealt} damage. Stray Goblin defeated.`,
    lastDamage: dealt,
  };
}

/** Explicit transition table for the 3-beat Practice Gate state machine (`stepPracticeGate`). */
export const TABLE: TutorialTable = {
  check: { checked: onChecked, act: null, heal: null, skip: toSkipped, claimed: null },
  strike: { checked: null, act: onStrikeAct, heal: null, skip: toSkipped, claimed: null },
  heal: { checked: null, act: onHealAct, heal: onHeal, skip: toSkipped, claimed: null },
  claim: { checked: null, act: null, heal: null, skip: toSkipped, claimed: toDone },
  skipped: { checked: null, act: null, heal: null, skip: null, claimed: null },
  done: { checked: null, act: null, heal: null, skip: null, claimed: null },
};

/** Pure transition for the 3-beat Practice Gate engine via `TABLE`. Never mutates input state or `save.fight`. */
export function stepPracticeGate(state: TutorialGateState, ev: TutorialGateEvent, R: Rules): TutorialGateState {
  const cell = TABLE[state.beat][ev.type] as ((s: TutorialGateState, e: TutorialGateEvent, r: Rules) => TutorialGateState) | null;
  return cell ? cell(state, ev, R) : state;
}

/**
 * Marks `hid` as having skipped the Practice Gate (`tutorial: 'skipped'`), paying zero reward.
 * Never downgrades a `'done'` hunter back to `'skipped'`.
 */
export function skipTutorialGate<S extends Pick<Save, 'hunters'>>(save: S, hid: string): S | Refused<'no-hunter' | 'already'> {
  const h = save.hunters.find(x => x.id === hid);
  if (!h) return refuse('no-hunter');
  if (h.tutorial === 'done') return refuse('already');
  if (h.tutorial === 'skipped') return save;
  return {
    ...save,
    hunters: save.hunters.map(x => (x.id === hid ? { ...x, tutorial: 'skipped' as const } : x)),
  };
}

/** Context for completing the Practice Gate and paying its one-time reward. */
export type CompleteTutorialCtx = {
  readonly R: Rules;
  readonly stamp: Stamp;
  /** True while a real fight holds this hunter (`fightHold` / `gmHolds`), which refuses Practice Gate completion. */
  readonly held: boolean;
};

/**
 * Atomically marks `hid` as `tutorial: 'done'` and pays the small balance-safe Practice Gate reward ONCE through
 * `grant` (`src/core/hunter/grant.ts`, skipping GM approval so first-time onboarding stays immediate):
 * +35 gold, +1 Health Potion (E), 0-stat `Gate-Tested` title, 0 XP, 0 ability points, fitted bag/sheet, and vitals refill.
 * Refuses with `'off'` when `R.tutorial.on` is false, `'no-hunter'` when `hid` is missing, `'already'` once `tutorial === 'done'`,
 * `'held'` while a fight holds this hunter, `'dead'` when at 0 HP, and `'collapsed'` when collapsed from fatigue.
 * Never writes `save.fight`.
 */
export function completeTutorialGate(
  save: Save,
  hid: string,
  ctx: CompleteTutorialCtx,
): { readonly save: Save; readonly reward: typeof PRACTICE_GATE_REWARD } | Refused<TutorialRefusal> {
  if (!ctx.R.tutorial.on) return refuse('off');
  const existing = save.hunters.find(x => x.id === hid);
  if (!existing) return refuse('no-hunter');
  if (existing.tutorial === 'done') return refuse('already');
  if (ctx.held) return refuse('held');
  if (existing.life.at !== 'up') return refuse('dead');
  if (existing.collapsed) return refuse('collapsed');

  const rewards: Rewards = {
    ...newRewards(),
    gold: PRACTICE_GATE_REWARD.gold,
    items: [{ kind: 'ref', defId: PRACTICE_GATE_REWARD.itemDefId, qty: 1 }],
    title: PRACTICE_GATE_REWARD.title,
  };
  const paid = grant(save, hid, rewards, {
    at: ctx.stamp.at,
    today: dayKey(new Date(ctx.stamp.at), save.settings.dailyResetHour),
    R: ctx.R,
    vitals: 'sheet',
    from: null,
  });
  if (isRefused(paid)) return paid;

  let h = paid.save.hunters.find(x => x.id === hid)!;
  const cleared = vitalStep(h, { type: 'cleared' }, hunterSheet(h, ctx.R).sheet, ctx.R);
  if (!isRefused(cleared)) h = { ...h, ...cleared };
  h = { ...h, tutorial: 'done' };

  const updated: Save = {
    ...paid.save,
    hunters: paid.save.hunters.map(x => (x.id === hid ? h : x)),
  };
  const loggedSave = told(updated, ctx.stamp, {
    kind: 'system',
    hunterId: existing.id,
    title: TUTORIAL_WORDS.logTitle,
    text: TUTORIAL_WORDS.logText,
  });
  return { save: loggedSave, reward: PRACTICE_GATE_REWARD };
}
