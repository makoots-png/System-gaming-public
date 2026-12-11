// rule-sheet.ts: pure diff of active rules against shipped `RULES`, changed-from-default counts, plain labels, and
// Rules page section mapping (Fable R2, unit g13). Pure: no DOM, no storage, no network.
import { RULE_OWNER, RULES } from './rules.ts';
import type { Rules } from './rules.ts';
import { DAMAGE_SHORT, DAMAGE_WORD, isDamage } from './combat/damage-type.ts';
import { grievousCutOf, hasTieredGrievousCut } from './combat/grievous.ts';
import {
  BUILT_IN_ABILITY_DAMAGE_ROWS,
  DEFAULT_ATTACK_ROWS,
  KEYSTONE_DAMAGE_ROWS,
  statusDamageTypeOf,
} from './registry/damage-catalog.ts';
import { BUILT_IN_STATUSES } from './registry/statuses.ts';
import type { BuiltInStatus } from './registry/statuses.ts';
import type { StatusDef } from './combat/effect-ops.ts';
import { eachChange, sameVal } from './overrides.ts';

/** Every gameplay section id rendered by the Rules reference page (`src/views/rulesref.js`), in page order. */
export const RULE_SECTION_IDS = [
  'checks', 'stats', 'curves', 'armor', 'leveling', 'ranks', 'ranktable', 'monsters', 'daily', 'rest', 'conditions',
  'combat', 'mythic', 'skills', 'shadows', 'gates', 'loot', 'crystal', 'guilds',
] as const;
/** One gameplay section id of the Rules reference page (`RULE_SECTION_IDS`). */
export type RuleSectionId = (typeof RULE_SECTION_IDS)[number];

/** One rule whose active value differs from shipped `RULES`. */
export interface RuleChange {
  /** Dotted path in `RULES` (or `conditions.<builtInKey>` for a modified built-in status). */
  readonly path: string;
  /** Plain player- and GM-facing label for this rule. */
  readonly label: string;
  /** Active value formatted for display. */
  readonly current: string;
  /** Shipped default value formatted for display. */
  readonly shipped: string;
  /** Rules page sections that explain or use this rule (may be empty for table switches without a dedicated section). */
  readonly sections: readonly RuleSectionId[];
}

/** Diff summary returned by `ruleChangesOf` for the Rules page and GM Rules editor. */
export interface RuleChangesSummary {
  readonly count: number;
  readonly changes: readonly RuleChange[];
  readonly bySection: Readonly<Partial<Record<RuleSectionId, readonly RuleChange[]>>>;
}

/** Options controlling which ownership scopes `ruleChangesOf` includes beside table rules and built-in statuses. */
export interface RuleChangesOptions {
  /** Include GM-only rule overrides (`titles`, `itemBudget`, `titleBudget`, `gateNames`). Default false. */
  readonly includeGm?: boolean;
  /** Include phone-only look and cap overrides (`logCap`, `rollCap`, `backupCap`, rarity colors). Default false. */
  readonly includePhone?: boolean;
}

/** Shared copy for changed-from-default counts and Rules page marks so views and tests share one word table. */
export const RULE_CHANGE_WORDS = {
  badge: 'Changed',
  onlyChanged: 'Changed only',
  noChangedMatch: 'No changed rules match that search.',
  noChangedSections: 'No sections have changed rules.',
  editorDefault: 'No rules changed from default.',
  sectionLead: (n: number): string => (n === 1 ? 'House rule:' : 'House rules:'),
  summaryChip: (n: number): string => (n > 0 ? `${n} changed` : ''),
  editorCount: (n: number): string =>
    n === 0 ? 'No rules changed from default.' : `${n} ${n === 1 ? 'rule' : 'rules'} changed from default.`,
  rulesPageCount: (n: number): string =>
    n === 0 ? '' : `${n} ${n === 1 ? 'house rule' : 'house rules'} active.`,
  viewChanges: (n: number): string => (n === 1 ? 'View 1 change' : `View ${n} changes`),
  sectionAria: (title: string, n: number): string =>
    n > 0 ? `${title} (${n} ${n === 1 ? 'rule' : 'rules'} changed from default)` : title,
  defaultTag: (shipped: string): string => `default ${shipped}`,
} as const;

type Rec = Record<string, unknown>;
const isObj = (v: unknown): v is Rec => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Lookup table from damage-type override key to its plain label and shipped damage type. */
const DAMAGE_ROW_MAP: ReadonlyMap<string, { readonly label: string; readonly shipped: string }> = new Map([
  ...DEFAULT_ATTACK_ROWS.map(r => [r.key, { label: r.label, shipped: DAMAGE_SHORT[r.shipped] }] as const),
  ...KEYSTONE_DAMAGE_ROWS.map(r => [r.key, { label: r.label, shipped: DAMAGE_SHORT[r.shipped] }] as const),
  ...BUILT_IN_ABILITY_DAMAGE_ROWS.map(r => [r.id, { label: r.label, shipped: DAMAGE_SHORT[r.shipped] }] as const),
]);

/** Plain labels for commonly edited rule paths, each a real dotted path in `RULES`. Unlisted paths fall back to clean path-based labels. */
export const PATH_LABELS: Readonly<Record<string, string>> = {
  xpPerLevel: 'XP per level',
  pointsPerLevel: 'Ability points per level',
  streakBonusEvery: 'Days per daily streak bonus',
  levelUpRestore: 'Restore HP and mana on level up',
  penaltyCheck: 'Penalty check modifier',
  'fatigue.penaltyAt': 'Fatigue penalty threshold (%)',
  'fatigue.penalty': 'High-fatigue check modifier',
  'fatigue.disAt': 'Fatigue disadvantage threshold (%)',
  'fatigue.collapseAt': 'Fatigue collapse threshold (%)',
  'rest.hp': 'Rest HP recovery',
  'rest.mana': 'Rest mana recovery',
  'rest.fatigue': 'Rest fatigue recovery',
  'rest.perGate': 'Rests per gate',
  'dailyTemplate.title': 'Default daily title',
  'dailyTemplate.desc': 'Default daily description',
  'dailyTemplate.objectives': 'Default daily objectives',
  'dailyTemplate.rewards.xp': 'Daily quest XP reward',
  'dailyTemplate.rewards.points': 'Daily quest ability points',
  'dailyTemplate.rewards.gold': 'Daily quest gold reward',
  'dailyTemplate.rewards.crystal': 'Daily quest crystal reward',
  jobs: 'Built-in jobs',
  extractJobs: 'Shadow extraction jobs',
  gradeStep: 'Item grade price multiplier',
  saleShare: 'Shop sellback share',
  usedUpShare: 'Consumable price share',
  elixirPrices: 'Elixir price multiple',
  revivePrices: 'Resurrection Crystal price multiple',
  respecPrices: 'Respec cost multiple',
  classSwapPrices: 'Class swap cost multiple',
  reviveDebtShare: 'Debt share of gate clear gold',
  reviveDebtBurn: 'Debt fee share of gate clear gold',
  reviveDebtXpRate: 'XP rate while in debt',
  borrowCapPrices: 'Shop borrow limit multiple',
  reviveLevelShare: 'Revive level loss share',
  gateParty: 'Standard gate party size',
  'crystal.poolBase': 'World gate crystal pool multiple',
  'crystal.specialMult': 'Red and Double gate crystal multiplier',
  'crystal.unsignedShare': 'Unsigned party crystal share',
  'crystal.personalShare': 'Personal gate crystal share',
  'crystal.rates.helix': 'Helix crystal buy rate',
  'crystal.rates.bureau': 'Bureau crystal buy rate',
  'crystal.rates.stair': 'Stair crystal buy rate',
  'guilds.baseGoldCut': 'Base guild clear gold cut',
  'shadow.maxAttempts': 'Shadow extraction attempts',
  'shadow.classAttempts': 'Extra Necromancer extraction attempts',
  'shadow.dcBase': 'Shadow extraction base DC',
  'shadow.dcPerRank': 'Shadow extraction DC per rank gap',
  'shadow.dcMin': 'Shadow extraction minimum DC',
  'shadow.eliteDc': 'Elite shadow extraction DC bonus',
  'shadow.bossDc': 'Boss shadow extraction DC bonus',
  'gateSpawn.redDcBonus': 'Red gate DC bonus',
  loadoutCap: 'Loadout limit',
  'solo.personal': 'Timed personal gates',
  'solo.hours': 'Personal gate interval (hours)',
  'solo.held': 'Personal gate hold limit',
  'solo.stays': 'Personal gate duration (hours)',
  'solo.lootShare': 'Personal gate loot share',
  'solo.autoHarder': 'Solo run monster power multiplier',
  'solo.pack': 'Personal gate monster count',
  'feats.on': 'Feats',
  'trade.on': 'Player trading',
  'primer.on': 'World primer',
  'tutorial.on': 'Practice Gate',
  'fight.statBase': 'Starting stat score',
  'fight.creationPoints': 'Starting ability points',
  'fight.effExp': 'Stat curve scaling',
  'fight.powerK': 'Attack power per stat point',
  'fight.half': 'Stat curve midpoint',
  'fight.round': 'Action ticks per round',
  'fight.fightRest': 'Fatigue recovered after a fight',
  'fight.armorK': 'Defense reduction curve',
  'fight.armorFlat': 'Flat damage cut from defense',
  'fight.penCap': 'Control defense penetration cap (%)',
  'fight.penMax': 'Maximum defense penetration (%)',
  'fight.loadSlow': 'Carry weight speed penalty',
  'fight.dashFatigue': 'Dash fatigue cost',
  'fight.resistDc': 'Will resist DC',
  'fight.speedBase': 'Base speed',
  'fight.speedCap': 'Agility speed cap',
  'fight.speedMin': 'Minimum speed',
  'fight.speedMax': 'Maximum speed',
  'fight.shadowPerEff': 'Shadow capacity per Presence',
  'fight.keystone.on': 'Keystones',
  'fight.keystone.markShare': 'Mark stat share',
  'fight.keystone.pairShare': 'Confluence stat share',
  'fight.keystone.apexShare': 'Apex stat share',
  'fight.keystone.markRank': 'Mark minimum rank',
  'fight.keystone.pairRank': 'Confluence minimum rank',
  'fight.keystone.apexRank': 'Apex minimum rank',
  'fight.mythic.scripts': 'Mythic phases',
  'fight.mythic.staggerTaken': 'Mythic stagger share',
  'fight.mythic.turnPace': 'Mythic omen turn pace',
  'fight.mythic.answerTime.cancel': 'Mythic cancel time bonus (rounds)',
  'fight.mythic.answerTime.weaken': 'Mythic weaken time bonus (rounds)',
  'fight.stealth.sightBase': 'Base sight level',
  'fight.difficulty.default': 'Default gate difficulty',
  logCap: 'Session log cap',
  rollCap: 'Dice log cap',
  backupCap: 'Backup limit',
  gateNames: 'Gate names list',
  titles: 'Rule titles',
};

/** Every `table`-owned top-level rule key must map to its default Rules page sections (typecheck enforces completeness). */
type TableRuleKey = { [K in keyof Rules]: (typeof RULE_OWNER)[K] extends 'table' ? K : never }[keyof Rules];

const TOP_SECTIONS: { readonly [K in TableRuleKey]: readonly RuleSectionId[] } = {
  xpPerLevel: ['leveling'],
  pointsPerLevel: ['stats', 'leveling'],
  streakBonusEvery: ['leveling', 'daily'],
  levelUpRestore: ['leveling'],
  rankLevels: ['ranks'],
  rankBonus: ['checks', 'ranks'],
  rankTable: ['ranktable'],
  fatigue: ['rest'],
  rest: ['rest'],
  penaltyCheck: ['checks', 'daily'],
  dailyTemplate: ['daily'],
  jobs: [],
  extractJobs: ['shadows'],
  rarities: ['loot'],
  priceBase: ['loot', 'crystal'],
  loot: ['loot'],
  gradeStep: ['loot'],
  saleShare: ['loot'],
  usedUpShare: ['loot'],
  elixirPrices: ['loot'],
  revivePrices: ['rest'],
  respecPrices: ['leveling'],
  classSwapPrices: ['leveling'],
  classTreeRarityMult: ['leveling'],
  classTreeDepthMult: ['leveling'],
  reviveDebtPrices: ['rest'],
  reviveDebtShare: ['rest', 'loot'],
  reviveDebtBurn: ['rest', 'loot'],
  reviveDebtXpRate: ['rest', 'loot'],
  borrowCapPrices: ['loot'],
  reviveLevelShare: ['rest'],
  gateParty: ['gates', 'loot', 'crystal'],
  crystal: ['crystal'],
  guilds: ['guilds'],
  shadow: ['shadows'],
  gateSpawn: ['gates'],
  dice: ['checks'],
  loadoutCap: ['loot'],
  solo: ['gates'],
  feats: [],
  trade: [],
  primer: [],
  tutorial: [],
  fight: ['combat'],
};

const CURVE_FIGHT_KEYS = new Set([
  'powerK', 'half', 'hpBase', 'growthDiv', 'hpVitCap', 'manaBase', 'manaCap', 'fatigueBase', 'fatigueCap',
  'tenacityCap', 'critCap', 'critBase', 'critMult', 'aimCap', 'reactCap', 'willCap', 'openingCap',
  'potencyCap', 'threatCap', 'holdCap', 'costCutCap', 'carryBase', 'carryCap',
]);
const ARMOR_FIGHT_KEYS = new Set([
  'armorK', 'armorFlat', 'armorStatCap', 'resistStatCap', 'penCap', 'penMax', 'kits', 'loadSlow', 'bulkFull', 'bulkExp',
]);
const MONSTER_FIGHT_KEYS = new Set(['kinds', 'traits', 'archetypes', 'difficulty', 'partyScale', 'npc']);

/** Returns the Rules page sections that display or depend on the rule at dotted `path`. */
export function sectionsForRulePath(path: string, R: Pick<Rules, 'fight'> = RULES): readonly RuleSectionId[] {
  if (path.startsWith('conditions.')) return ['conditions'];
  const parts = path.split('.');
  const top = parts[0] ?? '';
  if (top === 'rankTable') {
    const leaf = parts[2];
    if (leaf === 'dc') return ['checks', 'ranktable'];
    if (leaf === 'breakDays') return ['ranktable', 'gates'];
    return ['ranktable'];
  }
  if (top === 'fatigue') {
    return parts[1] === 'collapseAt' ? ['rest'] : ['checks', 'rest'];
  }
  if (top === 'dailyTemplate') {
    return path === 'dailyTemplate.rewards.points' ? ['daily', 'leveling'] : ['daily'];
  }
  if (top === 'crystal') {
    return path === 'crystal.unsignedShare' || path === 'crystal.rates.helix' ? ['crystal', 'guilds'] : ['crystal'];
  }
  if (top === 'fight') {
    const sub = parts[1] ?? '';
    if (sub === 'statBase') return ['checks', 'stats', 'curves'];
    if (sub === 'creationPoints') return ['stats'];
    if (sub === 'effExp') return ['checks', 'curves'];
    if (sub === 'keystone' || CURVE_FIGHT_KEYS.has(sub)) return ['curves'];
    if (ARMOR_FIGHT_KEYS.has(sub)) return ['armor'];
    if (MONSTER_FIGHT_KEYS.has(sub)) return ['monsters'];
    if (sub === 'fightRest') return ['rest'];
    if (sub === 'stealth') return ['conditions'];
    if (sub === 'mythic') return R.fight.mythic.scripts ? ['mythic'] : ['combat'];
    if (sub === 'abilityKinds') return ['skills'];
    if (sub === 'damageTypes') return ['armor', 'skills'];
    if (sub === 'shadowPerEff') return ['shadows'];
    return ['combat'];
  }
  return Object.hasOwn(TOP_SECTIONS, top) ? TOP_SECTIONS[top as TableRuleKey] : [];
}

/** Plain label for any dotted rule path or built-in status key (`conditions.<key>`). */
export function ruleLabel(path: string): string {
  if (Object.hasOwn(PATH_LABELS, path)) return PATH_LABELS[path]!;
  if (path.startsWith('conditions.')) {
    const key = path.slice('conditions.'.length);
    const shipped = Object.hasOwn(BUILT_IN_STATUSES, key) ? BUILT_IN_STATUSES[key as BuiltInStatus] : undefined;
    return shipped?.label || key;
  }
  if (path.startsWith('fight.damageTypes.')) {
    const key = path.slice('fight.damageTypes.'.length);
    const row = DAMAGE_ROW_MAP.get(key);
    return `${row ? row.label : key} damage type`;
  }
  const parts = path.split('.');
  if (parts[0] === 'rankLevels' && parts[1]) return `Rank ${parts[1]} minimum level`;
  if (parts[0] === 'rankBonus' && parts[1]) return `Rank ${parts[1]} check bonus`;
  if (parts[0] === 'rankTable' && parts[1] && parts[2]) {
    const field = parts[2] === 'dc' ? 'DCs' : parts[2] === 'xp' ? 'monster XP' : parts[2] === 'breakDays' ? 'break days' : parts[2];
    return `Rank ${parts[1]} ${field}`;
  }
  if (parts[0] === 'priceBase' && parts[1]) return `Rank ${parts[1]} base price`;
  if (parts[0] === 'reviveDebtPrices' && parts[1]) return `Rank ${parts[1]} revive debt multiple`;
  if (parts[0] === 'rarities' && parts[1] && parts[2]) {
    const rar = parts[1].charAt(0).toUpperCase() + parts[1].slice(1);
    return `${rar} rarity ${parts[2]}`;
  }
  if (parts[0] === 'loot' && parts[1] && parts[2] === 'gold') return `Rank ${parts[1]} clear gold range`;
  return path;
}

/** Formats one rule value cleanly for display in the changed-rules summary. */
export function formatRuleValue(path: string, val: unknown): string {
  if (typeof val === 'boolean') return val ? 'On' : 'Off';
  if (typeof val === 'number') return Number.isInteger(val) ? val.toLocaleString('en-US') : String(Math.round(val * 10000) / 10000);
  if (typeof val === 'string') {
    if (path.startsWith('fight.damageTypes.') && isDamage(val)) return DAMAGE_SHORT[val];
    return val;
  }
  if (val === null || val === undefined) return 'None';
  if (Array.isArray(val)) {
    if (val.length === 0) return 'None';
    if (val.every(x => typeof x === 'number' || typeof x === 'string')) {
      const text = val.map(x => (typeof x === 'number' ? x.toLocaleString('en-US') : x)).join(', ');
      return text.length <= 40 ? text : `${val.length} entries`;
    }
    return `${val.length} ${val.length === 1 ? 'entry' : 'entries'}`;
  }
  return 'Custom';
}

/**
 * Walks a validated override object `ov` against `base` (default `RULES`) with `eachChange`, the walk `tableOverrides`
 * prunes with, returning sorted dotted paths that differ (`gmTables` and `items` skipped).
 */
export function changedOverridePaths(ov: Readonly<Rec>, base: unknown = RULES): string[] {
  const out: string[] = [];
  if (!isObj(base)) return out;
  for (const k of Object.keys(ov).sort()) {
    if (k === 'gmTables' || k === 'items') continue;
    eachChange(ov[k], Object.hasOwn(base, k) ? base[k] : undefined, keys => { out.push([k, ...keys].join('.')); });
  }
  return out;
}

/** Count of validated override settings in `ov` that differ from shipped `RULES` (ignoring `gmTables` and `items`). */
export const changedOverrideCount = (ov: Readonly<Rec>): number => changedOverridePaths(ov, RULES).length;

/** Summarizes how a live built-in status def differs from its shipped def in `BUILT_IN_STATUSES`. */
function describeStatusChange(key: BuiltInStatus, cur: StatusDef, shipped: StatusDef): { readonly current: string; readonly shipped: string } {
  if (key === 'grievous' && !hasTieredGrievousCut(cur) && !hasTieredGrievousCut(shipped)) {
    const cCut = grievousCutOf(cur), sCut = grievousCutOf(shipped);
    if (cCut !== null && sCut !== null && cCut !== sCut) {
      return { current: `Healing -${cCut}%`, shipped: `Healing -${sCut}%` };
    }
  }
  const cDmg = statusDamageTypeOf(cur), sDmg = statusDamageTypeOf(shipped);
  if (cDmg && sDmg && cDmg !== sDmg) {
    return { current: DAMAGE_WORD[cDmg], shipped: DAMAGE_WORD[sDmg] };
  }
  if (cur.label !== shipped.label) {
    return { current: cur.label, shipped: shipped.label };
  }
  return { current: 'Modified', shipped: 'Default' };
}

/**
 * Diffs the live rules in force `R` against shipped `RULES` and groups every change by Rules page section.
 * By default inspects table-owned rules (skipping phone-only rarity colors) plus modified built-in statuses,
 * so players in a room and GMs see active house rules without false positives from local preferences or Workshop items.
 */
export function ruleChangesOf(R: Rules, opts: RuleChangesOptions = {}): RuleChangesSummary {
  const includeGm = Boolean(opts.includeGm);
  const includePhone = Boolean(opts.includePhone);
  const changes: RuleChange[] = [];

  const push = (path: string, cur: unknown, def: unknown, curText?: string, defText?: string): void => {
    const sections = sectionsForRulePath(path, R);
    changes.push({
      path,
      label: ruleLabel(path),
      current: curText ?? formatRuleValue(path, cur),
      shipped: defText ?? formatRuleValue(path, def),
      sections,
    });
  };

  const walk = (cur: unknown, def: unknown, path: string): void => {
    // `rulesOf` keeps an untouched subtree by reference, so the walk costs only what changed
    if (cur === def) return;
    if (path === 'fight.damageTypes') {
      const curMap = isObj(cur) ? cur : {};
      const defMap = isObj(def) ? def : {};
      const keys = [...new Set([...Object.keys(curMap), ...Object.keys(defMap)])].sort();
      for (const k of keys) {
        const cv = Object.hasOwn(curMap, k) ? curMap[k] : undefined;
        const dv = Object.hasOwn(defMap, k) ? defMap[k] : undefined;
        if (sameVal(cv, dv)) continue;
        const row = DAMAGE_ROW_MAP.get(k);
        const curText = isDamage(cv) ? DAMAGE_SHORT[cv] : formatRuleValue(`${path}.${k}`, cv);
        const defText = row ? row.shipped : isDamage(dv) ? DAMAGE_SHORT[dv] : 'Default';
        push(`${path}.${k}`, cv, dv, curText, defText);
      }
      return;
    }
    if (isObj(cur) && isObj(def)) {
      const keys = [...new Set([...Object.keys(cur), ...Object.keys(def)])].sort();
      for (const k of keys) {
        walk(
          Object.hasOwn(cur, k) ? cur[k] : undefined,
          Object.hasOwn(def, k) ? def[k] : undefined,
          `${path}.${k}`,
        );
      }
      return;
    }
    if (!sameVal(cur, def)) push(path, cur, def);
  };

  for (const key of (Object.keys(RULE_OWNER) as (keyof Rules)[]).sort()) {
    const owner = RULE_OWNER[key];
    if (key === 'items') continue;
    if (key === 'conditions') {
      for (const sk of (Object.keys(BUILT_IN_STATUSES) as BuiltInStatus[]).sort()) {
        const shipped = BUILT_IN_STATUSES[sk];
        const live = R.conditions[sk];
        if (!live || sameVal(live, shipped)) continue;
        const desc = describeStatusChange(sk, live, shipped);
        push(`conditions.${sk}`, live, shipped, desc.current, desc.shipped);
      }
      continue;
    }
    if (owner === 'gm' && !includeGm) continue;
    if (owner === 'phone' && !includePhone) continue;
    if (key === 'rarities') {
      for (const rk of Object.keys(RULES.rarities).sort()) {
        const shipped = RULES.rarities[rk as keyof typeof RULES.rarities];
        const live = (R.rarities as Record<string, { readonly rank: string; readonly color: string }>)[rk];
        if (!live) continue;
        if (includePhone && live.color !== shipped.color) push(`rarities.${rk}.color`, live.color, shipped.color);
        if (live.rank !== shipped.rank) push(`rarities.${rk}.rank`, live.rank, shipped.rank);
      }
      continue;
    }
    walk(R[key], RULES[key], key);
  }

  const bySection: Partial<Record<RuleSectionId, RuleChange[]>> = {};
  for (const ch of changes) {
    for (const sec of ch.sections) {
      const list = bySection[sec];
      if (list) list.push(ch);
      else bySection[sec] = [ch];
    }
  }

  return { count: changes.length, changes, bySection };
}

/** Standard options for the GM House rules screen and Prep pointer: includes table, GM, and phone overrides. */
export const GM_RULE_CHANGES_OPTIONS: RuleChangesOptions = { includeGm: true, includePhone: true };

/** Summary chip for the GM's House rules screen and Prep pointer (`"3 changed"` or `""`). */
export function ruleChangeChip(R: Rules): string {
  return RULE_CHANGE_WORDS.summaryChip(ruleChangesOf(R, GM_RULE_CHANGES_OPTIONS).count);
}
