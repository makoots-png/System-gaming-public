// templates.ts: pure 6-class player starter templates, plain stat-effect hints, deterministic name roll, and atomic
// first-hunter builders (`applyStarterTemplate`, `applyScratchHunter`) for onboarding. Kept separate from GM `PREGENS`
// in `starter.ts` so player templates never drag in campaign/gate logic or create parent-child import tangles. Pure.
import { builtInItemId, saveId } from '../ids.ts';
import type { IdOf } from '../ids.ts';
import { iconDef, isIconKey } from '../registry/icons.ts';
import type { IconKey } from '../registry/icons.ts';
import type { ItemGrant } from '../registry/item-book.ts';
import { SHOP_ITEMS, STARTER_GEAR } from '../registry/items.ts';
import type { ItemSeed } from '../registry/items.ts';
import { COMMON_JOBS, isJobName } from '../registry/jobs.ts';
import type { CommonClassName } from '../registry/jobs.ts';
import { NPC_NAME_SEEDS } from '../registry/npcs.ts';
import { SKILL_SEEDS, STARTER_SKILLS, skillOf } from '../registry/skills.ts';
import type { SkillDef } from '../registry/skills.ts';
import { isHunterFigureId } from '../registry/sprites/figure-sheet.ts';
import type { PngHunterWardrobeId } from '../registry/sprites/png-manifest.ts';
import { HUNTER_COLORS } from '../rules.ts';
import type { Rules } from '../rules.ts';
import { newHunter } from '../save.ts';
import type { Hunter, Save } from '../save.ts';
import { isRefused } from '../save-step.ts';
import { STAT_KEYS } from '../stats.ts';
import type { StatKey } from '../stats.ts';
import { setJob } from './classes.ts';
import { neutralSeed, withBadge, withFigure } from './identity.ts';
import { equip, putItem } from './inventory.ts';
import { available, confirm, raiseMany } from './progress.ts';
import type { StatPoints } from './progress.ts';
import { autoSpend, hunterSheet } from './sheet.ts';
import { learnSkill } from './skills-held.ts';
import { refill } from './vitals.ts';

/** Identifier for one of the six built-in player starter templates. */
export type StarterTemplateId = 'fighter' | 'assassin' | 'mage' | 'tanker' | 'healer' | 'ranger';

/** Cosmetic look fields applied to a hunter during character creation or via `identity.pickLook`. */
export type HunterLook = {
  readonly figure: PngHunterWardrobeId | '';
  readonly color: string;
  readonly emblem: IconKey | '';
};

/** One playable level-1 starter template for a Common class. */
export type StarterTemplate = {
  readonly id: StarterTemplateId;
  readonly job: CommonClassName;
  readonly role: string;
  readonly summary: string;
  readonly stats: StatPoints;
  readonly items: readonly ItemSeed[];
  readonly skills: readonly SkillDef[];
  readonly look: {
    readonly figure: PngHunterWardrobeId;
    readonly color: string;
    readonly emblem: IconKey;
  };
};

/** Input for building a hunter from one of the six starter templates (with optional look or stat tweaks). */
export type TemplateBuildDraft = {
  readonly name: string;
  readonly templateId: StarterTemplateId;
  readonly look?: Partial<HunterLook>;
  readonly stats?: StatPoints;
};

/** Input for building a hunter from scratch (with optional class, custom point allocation, and look). */
export type ScratchBuildDraft = {
  readonly name: string;
  readonly job?: CommonClassName | '';
  readonly stats?: StatPoints;
  readonly look?: Partial<HunterLook>;
};

const shopSeed = (slug: string): ItemSeed => {
  const defId = builtInItemId(slug);
  const found = SHOP_ITEMS.find(i => i.defId === defId);
  if (!found) throw new Error(`missing built-in shop item: ${slug}`);
  return found;
};

const skillSeed = (name: string): SkillDef => {
  const found = SKILL_SEEDS.find(s => s.name === name);
  if (!found) throw new Error(`missing built-in skill seed: ${name}`);
  return found;
};

const HEALTH_POTION_E = shopSeed('health-potion-e');
const MANA_POTION_E = shopSeed('mana-potion-e');
const HUNTERS_LEATHER = shopSeed('hunters-leather');
const STEEL_LONGSWORD = shopSeed('steel-longsword');
const IRON_DAGGER = shopSeed('iron-dagger');

/** Plain 2-3 word combat effect shown beside each stat in the From Scratch builder. */
export const STAT_PLAIN_EFFECTS: Readonly<Record<StatKey, string>> = {
  str: 'Melee power',
  agi: 'Speed & dodge',
  vit: 'HP & armor',
  ins: 'Crits & init',
  dis: 'Magic resist',
  pre: 'Heals & threat',
  pow: 'Spells & mana',
  ctl: 'Aim & cost',
};

/** Six ready-to-play E-rank starter templates, one per Common class, with 2:1 stats, E-rank gear, potion, active skill(s), and Wesnoth look. */
export const STARTER_TEMPLATES: readonly StarterTemplate[] = [
  {
    id: 'fighter',
    job: 'Fighter',
    role: 'Frontline blade',
    summary: 'Heavy sword strikes and steady armor in close combat.',
    stats: { str: 8, vit: 4 },
    items: [STEEL_LONGSWORD, HUNTERS_LEATHER, HEALTH_POTION_E],
    skills: [skillSeed('Mutilation')],
    look: { figure: 'hunter-shocktrooper', color: '#ff6b3d', emblem: 'blade' },
  },
  {
    id: 'assassin',
    job: 'Assassin',
    role: 'Fast striker',
    summary: 'First to act with quick daggers and sharp critical hits.',
    stats: { agi: 8, ins: 4 },
    items: [IRON_DAGGER, HUNTERS_LEATHER, HEALTH_POTION_E],
    skills: [skillSeed('Dagger Rush')],
    look: { figure: 'hunter-assassin', color: '#c79bff', emblem: 'moon' },
  },
  {
    id: 'mage',
    job: 'Mage',
    role: 'Spell caster',
    summary: 'Ranged arcane bolts backed by high mana and aim.',
    stats: { pow: 8, ctl: 4 },
    items: [HUNTERS_LEATHER, MANA_POTION_E, HEALTH_POTION_E],
    skills: [STARTER_SKILLS.arcBolt],
    look: { figure: 'hunter-adept', color: '#4d8cff', emblem: 'bolt' },
  },
  {
    id: 'tanker',
    job: 'Tanker',
    role: 'Shield wall',
    summary: 'High HP, heavy shield defense, and ally protection.',
    stats: { vit: 8, dis: 4 },
    items: [STARTER_GEAR.towerShield, HEALTH_POTION_E],
    skills: [STARTER_SKILLS.shieldWall],
    look: { figure: 'hunter-shocktrooper', color: '#4dd8ff', emblem: 'shield' },
  },
  {
    id: 'healer',
    job: 'Healer',
    role: 'Party support',
    summary: 'Keeps allies standing with steady healing and bolts of light.',
    stats: { pre: 8, dis: 4 },
    items: [HUNTERS_LEATHER, MANA_POTION_E, HEALTH_POTION_E],
    skills: [STARTER_SKILLS.mendingAura, STARTER_SKILLS.radiantBolt],
    look: { figure: 'hunter-adept-female', color: '#ffc94d', emblem: 'star' },
  },
  {
    id: 'ranger',
    job: 'Ranger',
    role: 'Ranged archer',
    summary: 'Fast bow shots that mark targets for extra damage.',
    stats: { agi: 8, ctl: 4 },
    items: [STARTER_GEAR.huntingBow, HUNTERS_LEATHER, HEALTH_POTION_E],
    skills: [STARTER_SKILLS.markedShot],
    look: { figure: 'hunter-huntsman', color: '#59e6a8', emblem: 'wing' },
  },
];

/** Neutral starter kit given to a From Scratch hunter with no class selected so no player starts unarmed. */
const NEUTRAL_SCRATCH_ITEMS: readonly ItemSeed[] = [IRON_DAGGER, HEALTH_POTION_E];

/** Looks up a starter template by its lowercase id, or null if not found. */
export const starterTemplateById = (id: string): StarterTemplate | null =>
  STARTER_TEMPLATES.find(t => t.id === id) ?? null;

/** Looks up a starter template by Common class name, or null if not found. */
export const starterTemplateByJob = (job: string): StarterTemplate | null =>
  STARTER_TEMPLATES.find(t => t.job === job) ?? null;

/**
 * Computes the 2:1 creation-point stat allocation plan for a Common class under `R`.
 * Uses the template's exact split when `R.fight.creationPoints` matches it, and falls back to `autoSpend`
 * when custom rules change `creationPoints`.
 */
export function starterStatPlan(job: CommonClassName, R: Rules): StatPoints {
  const tpl = starterTemplateByJob(job);
  const target = Math.max(0, Math.trunc(R.fight.creationPoints));
  if (tpl) {
    const sum = STAT_KEYS.reduce((n, k) => n + (tpl.stats[k] ?? 0), 0);
    if (sum === target) return { ...tpl.stats };
  }
  const blank = newHunter(R);
  return autoSpend(blank, COMMON_JOBS[job].alloc, R);
}

/** Picks a hunter name from `NPC_NAME_SEEDS` given a unit value in [0, 1), avoiding `current` when possible. */
export function rollHunterName(unit: number, current = ''): string {
  const len = NPC_NAME_SEEDS.length;
  if (len === 0) return 'Hunter';
  const clamped = Number.isFinite(unit) ? Math.min(len - 1, Math.max(0, Math.floor(unit * len))) : 0;
  const pick = NPC_NAME_SEEDS[clamped]!;
  if (pick.toLowerCase() === current.trim().toLowerCase() && len > 1) {
    return NPC_NAME_SEEDS[(clamped + 1) % len]!;
  }
  return pick;
}

const cleanLook = (look?: Partial<HunterLook>): HunterLook => {
  const figure: PngHunterWardrobeId | '' = look?.figure && isHunterFigureId(look.figure) ? look.figure : '';
  const color = typeof look?.color === 'string' && HUNTER_COLORS.includes(look.color) ? look.color : '';
  const emblem: IconKey | '' = look?.emblem && isIconKey(look.emblem) && iconDef(look.emblem).group === 'emblem'
    ? look.emblem
    : '';
  return { figure, color, emblem };
};

const clampStatPlan = (plan: StatPoints, budget: number): StatPoints => {
  const out: Partial<Record<StatKey, number>> = {};
  let left = Math.max(0, Math.trunc(budget));
  for (const k of STAT_KEYS) {
    const raw = plan[k];
    if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
    const n = Math.min(left, Math.max(0, Math.trunc(raw)));
    if (n > 0) {
      out[k] = n;
      left -= n;
    }
  }
  return out;
};

function equipStarterKit(
  base: Hunter,
  seqStart: number,
  items: readonly ItemSeed[],
  skills: readonly SkillDef[],
  R: Rules,
): { readonly hunter: Hunter; readonly seq: number } {
  let seq = seqStart;
  const next = <P extends string>(prefix: P): IdOf<P> => saveId(prefix, ++seq);
  let h = base;
  for (const def of skills) {
    h = learnSkill(h, { ...skillOf(def, R), label: 'Lv.1' }, next('s'));
  }
  for (const seedItem of items) {
    const grant: ItemGrant = { kind: 'ref', defId: seedItem.defId, qty: 1 };
    const itemId = next('i');
    h = putItem(h, grant, itemId, R);
    if ('slot' in seedItem) {
      const worn = equip(h, itemId, itemId, false, R);
      if (!isRefused(worn)) h = worn;
    }
  }
  h = { ...h, ...refill(h, hunterSheet(h, R).sheet) };
  return { hunter: h, seq };
}

/**
 * Pure hunter-level builder for a starter template: neutralizes `base`, sets class, look, confirmed stats,
 * equipped starter gear + potion, starting active skills, and refilled HP/mana/fatigue.
 */
export function buildStarterHunter(
  base: Hunter,
  seqStart: number,
  draft: TemplateBuildDraft,
  R: Rules,
  at = '',
): { readonly hunter: Hunter; readonly seq: number } {
  const tpl = starterTemplateById(draft.templateId) ?? STARTER_TEMPLATES[0]!;
  const name = draft.name.trim() || 'Hunter';
  let h = neutralSeed(base, name, tpl.job, at);
  const jobbed = setJob(h, tpl.job, { held: false, dead: false, at });
  if (!isRefused(jobbed)) h = jobbed;

  const look = cleanLook({ ...tpl.look, ...draft.look });
  h = withFigure(withBadge(h, look.emblem, look.color), look.figure);

  const rawPlan = draft.stats ? clampStatPlan(draft.stats, available(h, R)) : starterStatPlan(tpl.job, R);
  if (Object.keys(rawPlan).length > 0) {
    const raised = raiseMany(h, rawPlan, R);
    if (!isRefused(raised)) h = confirm(raised);
  }

  return equipStarterKit(h, seqStart, tpl.items, tpl.skills, R);
}

/**
 * Pure hunter-level builder for From Scratch: neutralizes `base`, sets optional class, custom look, optional confirmed
 * stats, and parity starter gear (class kit when a Common class is picked, or Iron Dagger + Health Potion (E) when
 * unclassed) plus refilled HP/mana/fatigue.
 */
export function buildScratchHunter(
  base: Hunter,
  seqStart: number,
  draft: ScratchBuildDraft,
  R: Rules,
  at = '',
): { readonly hunter: Hunter; readonly seq: number } {
  const name = draft.name.trim() || 'Hunter';
  const job: CommonClassName | '' = draft.job && isJobName(draft.job) ? draft.job : '';
  let h = neutralSeed(base, name, job, at);
  if (job) {
    const jobbed = setJob(h, job, { held: false, dead: false, at });
    if (!isRefused(jobbed)) h = jobbed;
  }

  const tpl = job ? starterTemplateByJob(job) : null;
  const look = cleanLook(draft.look);
  h = withFigure(withBadge(h, look.emblem, look.color), look.figure);

  if (draft.stats) {
    const plan = clampStatPlan(draft.stats, available(h, R));
    if (Object.keys(plan).length > 0) {
      const raised = raiseMany(h, plan, R);
      if (!isRefused(raised)) h = confirm(raised);
    }
  }

  const items = tpl ? tpl.items : NEUTRAL_SCRATCH_ITEMS;
  const skills = tpl ? tpl.skills : [];
  return equipStarterKit(h, seqStart, items, skills, R);
}

/**
 * Builds a non-saved preview hunter and derived combat sheet for live builder readouts
 * (HP, mana, speed, weapon dice, checks) without mutating any save.
 */
export function previewStarterHunter(
  draft: TemplateBuildDraft | ScratchBuildDraft,
  R: Rules,
): { readonly hunter: Hunter; readonly sheet: ReturnType<typeof hunterSheet> } {
  const base = newHunter(R);
  const built = 'templateId' in draft
    ? buildStarterHunter(base, 0, draft, R)
    : buildScratchHunter(base, 0, draft, R);
  return { hunter: built.hunter, sheet: hunterSheet(built.hunter, R) };
}

/**
 * Atomic save step: turns the onboarding seed hunter into a ready-to-play hunter from a starter template
 * (name, class, look, confirmed creation points, equipped E-rank gear + potion, starting active skills, full vitals).
 * Returns `save` unchanged when no seed hunter is present.
 */
export function applyStarterTemplate(save: Save, draft: TemplateBuildDraft, R: Rules, at = ''): Save {
  const seed = save.hunters.find(h => h.seed === true) ?? null;
  if (!seed) return save;
  const built = buildStarterHunter(seed, save.seq, draft, R, at);
  return {
    ...save,
    seq: built.seq,
    hunters: save.hunters.map(h => (h === seed ? built.hunter : h)),
  };
}

/**
 * Atomic save step: turns the onboarding seed hunter into a From Scratch hunter with parity starter gear
 * and any chosen class, custom point allocation, and look. Returns `save` unchanged when no seed hunter is present.
 */
export function applyScratchHunter(save: Save, draft: ScratchBuildDraft, R: Rules, at = ''): Save {
  const seed = save.hunters.find(h => h.seed === true) ?? null;
  if (!seed) return save;
  const built = buildScratchHunter(seed, save.seq, draft, R, at);
  return {
    ...save,
    seq: built.seq,
    hunters: save.hunters.map(h => (h === seed ? built.hunter : h)),
  };
}
