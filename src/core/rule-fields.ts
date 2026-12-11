// rule-fields.ts: curated House rules switches and plain-form fields, their group order, formatting, bounds,
// muting state, and Rules-page Edit target mapping. Pure: no DOM, no storage, no network.
import { RULES, domainOf, inDomain } from './rules.ts';
import type { Domain, Rank, Rules } from './rules.ts';
import { parseOverrides, refusalWords, sameVal } from './overrides.ts';
import { ruleLabel } from './rule-sheet.ts';
import type { RuleSectionId } from './rule-sheet.ts';
import type { Save } from './save.ts';
import { isRefused } from './save-step.ts';
import type { Refused } from './save-step.ts';
import { told } from './session-log.ts';
import type { Said } from './session-log.ts';
import { FEATS_SWITCH_WORDS } from './hunter/chronicle-view.ts';
import { DAMAGING_STATUS_KEYS, DEFAULT_ATTACK_ROWS } from './registry/damage-catalog.ts';
import { BUILT_IN_STATUSES } from './registry/statuses.ts';

/** Input kind for a House rules control. */
export type RuleFieldKind = 'number' | 'switch' | 'rank' | 'range';
/** Display formatting for a numeric field: `share` edits 0..1 as 0..100%, `pct` is already 0..1000%, `priceBase` shows x base price + Rank E gold hint. */
export type RuleFieldDisplay = 'share' | 'pct' | 'priceBase';
/** Plain-form field group id on the House rules screen. */
export type RuleGroupId = 'leveling' | 'rest' | 'gates' | 'shop' | 'shadows';
/** Condition under which a field is visually muted and disabled because its parent switch is off. */
export type RuleMuteWhen = 'keystoneOff' | 'soloPersonalOff';
/** Jump target inside the House rules screen opened by a Rules page GM Edit button. */
export type HouseRulesTarget = RuleGroupId | 'switches' | 'damage' | 'abilities' | 'grievous';
/** Extra non-field section id on the House rules screen matched by `filterHouseRules`. */
export type HouseRulesExtraSectionId = 'damage' | 'grievous' | 'advanced';
/** Fold id inside the Damage types section of House rules opened by `filterHouseRules`. */
export type DamageFoldId = 'statuses' | 'attacks' | 'abilities';

/** One table switch at the top of the House rules screen (`kind: 'switch'`). */
export interface RuleSwitch {
  readonly path: string;
  readonly kind: 'switch';
  readonly section: RuleSectionId | null;
  readonly label: string;
  readonly line: string;
  /** Value written when toggled On (default `true`; for `borrowCapPrices`, shipped `1.5`). */
  readonly onValue: boolean | number;
  /** Value written when toggled Off (default `false`; for `borrowCapPrices`, `0`). */
  readonly offValue: boolean | number;
}

/** One curated plain-form rule field on the House rules screen (`kind: 'number' | 'rank' | 'range'`). */
export interface RuleField {
  readonly path: string;
  readonly kind: 'number' | 'rank' | 'range';
  readonly section: RuleSectionId;
  readonly group: RuleGroupId;
  readonly display?: RuleFieldDisplay;
  readonly mutedWhen?: RuleMuteWhen;
  /** Unit label for `priceBase` hint (`gold` by default; `crystal` for mana crystal pool). */
  readonly priceUnit?: 'gold' | 'crystal';
}

/** One display group of plain-form rule fields. */
export interface RuleFieldGroup {
  readonly id: RuleGroupId;
  readonly title: string;
}

/** The five field groups in Neon's order (`neon/votes.md` section 3). */
export const RULE_FIELD_GROUPS: readonly RuleFieldGroup[] = [
  { id: 'leveling', title: 'Leveling and builds' },
  { id: 'rest', title: 'Rest, fatigue, and death' },
  { id: 'gates', title: 'Gates and solo runs' },
  { id: 'shop', title: 'Shop, loot, and crystals' },
  { id: 'shadows', title: 'Shadows' },
];

/** The nine table switches at the top of House rules, in Neon's order (`neon/votes.md` section 3). */
export const RULE_SWITCHES: readonly RuleSwitch[] = [
  {
    path: 'feats.on',
    kind: 'switch',
    section: null,
    label: 'Feats',
    line: 'Track and award System feats during play. Earned feats stay.',
    onValue: true,
    offValue: false,
  },
  {
    path: 'solo.personal',
    kind: 'switch',
    section: 'gates',
    label: 'Timed personal gates',
    line: 'Spawn timed solo gates for hunters between sessions.',
    onValue: true,
    offValue: false,
  },
  {
    path: 'trade.on',
    kind: 'switch',
    section: null,
    label: 'Player trading',
    line: 'Let hunters send item and gold trade offers in the room.',
    onValue: true,
    offValue: false,
  },
  {
    path: 'borrowCapPrices',
    kind: 'switch',
    section: 'loot',
    label: 'Shop borrowing',
    line: 'Let hunters buy shop gear on System debt up to the borrow limit.',
    onValue: RULES.borrowCapPrices,
    offValue: 0,
  },
  {
    path: 'fight.keystone.on',
    kind: 'switch',
    section: 'curves',
    label: 'Keystones',
    line: 'Unlock stat-focus keystone powers starting at Rank D.',
    onValue: true,
    offValue: false,
  },
  {
    path: 'fight.mythic.scripts',
    kind: 'switch',
    section: 'mythic',
    label: 'Mythic phases',
    line: 'Run scripted phases and omen warnings on mythic bosses.',
    onValue: true,
    offValue: false,
  },
  {
    path: 'levelUpRestore',
    kind: 'switch',
    section: 'leveling',
    label: 'Restore HP and mana on level up',
    line: 'Refill HP and mana when a hunter reaches a new level for the first time.',
    onValue: true,
    offValue: false,
  },
  {
    path: 'tutorial.on',
    kind: 'switch',
    section: null,
    label: 'Practice Gate',
    line: 'Offer the optional warmup fight to players joining the room.',
    onValue: true,
    offValue: false,
  },
  {
    path: 'primer.on',
    kind: 'switch',
    section: null,
    label: 'World primer',
    line: 'Unlock the read-aloud world primer drawer for players in the room.',
    onValue: true,
    offValue: false,
  },
];

/** The 38 curated table-owned rule fields in Neon's five groups (`neon/votes.md` section 3). */
export const RULE_FIELDS: readonly RuleField[] = [
  // Leveling and builds (9)
  { path: 'fight.creationPoints', kind: 'number', section: 'stats', group: 'leveling' },
  { path: 'xpPerLevel', kind: 'number', section: 'leveling', group: 'leveling' },
  { path: 'pointsPerLevel', kind: 'number', section: 'leveling', group: 'leveling' },
  { path: 'streakBonusEvery', kind: 'number', section: 'leveling', group: 'leveling' },
  { path: 'respecPrices', kind: 'number', section: 'leveling', group: 'leveling', display: 'priceBase' },
  { path: 'classSwapPrices', kind: 'number', section: 'leveling', group: 'leveling', display: 'priceBase' },
  { path: 'fight.keystone.markRank', kind: 'rank', section: 'curves', group: 'leveling', mutedWhen: 'keystoneOff' },
  { path: 'fight.keystone.pairRank', kind: 'rank', section: 'curves', group: 'leveling', mutedWhen: 'keystoneOff' },
  { path: 'fight.keystone.apexRank', kind: 'rank', section: 'curves', group: 'leveling', mutedWhen: 'keystoneOff' },

  // Rest, fatigue, and death (12)
  { path: 'rest.perGate', kind: 'number', section: 'rest', group: 'rest' },
  { path: 'rest.hp', kind: 'number', section: 'rest', group: 'rest', display: 'share' },
  { path: 'rest.mana', kind: 'number', section: 'rest', group: 'rest', display: 'share' },
  { path: 'rest.fatigue', kind: 'number', section: 'rest', group: 'rest', display: 'share' },
  { path: 'fight.fightRest', kind: 'number', section: 'rest', group: 'rest' },
  { path: 'fatigue.penaltyAt', kind: 'number', section: 'rest', group: 'rest', display: 'pct' },
  { path: 'fatigue.penalty', kind: 'number', section: 'checks', group: 'rest' },
  { path: 'fatigue.disAt', kind: 'number', section: 'rest', group: 'rest', display: 'pct' },
  { path: 'penaltyCheck', kind: 'number', section: 'daily', group: 'rest' },
  { path: 'revivePrices', kind: 'number', section: 'rest', group: 'rest', display: 'priceBase' },
  { path: 'reviveLevelShare', kind: 'number', section: 'rest', group: 'rest', display: 'share' },
  { path: 'reviveDebtXpRate', kind: 'number', section: 'rest', group: 'rest', display: 'share' },

  // Gates and solo runs (9)
  { path: 'fight.difficulty.default', kind: 'number', section: 'monsters', group: 'gates' },
  { path: 'gateParty', kind: 'number', section: 'gates', group: 'gates' },
  { path: 'gateSpawn.redDcBonus', kind: 'number', section: 'gates', group: 'gates' },
  { path: 'solo.hours', kind: 'number', section: 'gates', group: 'gates', mutedWhen: 'soloPersonalOff' },
  { path: 'solo.held', kind: 'number', section: 'gates', group: 'gates' },
  { path: 'solo.stays', kind: 'number', section: 'gates', group: 'gates' },
  { path: 'solo.pack', kind: 'range', section: 'gates', group: 'gates' },
  { path: 'solo.lootShare', kind: 'number', section: 'gates', group: 'gates', display: 'share' },
  { path: 'solo.autoHarder', kind: 'number', section: 'gates', group: 'gates' },

  // Shop, loot, and crystals (6)
  { path: 'saleShare', kind: 'number', section: 'loot', group: 'shop', display: 'share' },
  { path: 'borrowCapPrices', kind: 'number', section: 'loot', group: 'shop', display: 'priceBase' },
  { path: 'usedUpShare', kind: 'number', section: 'loot', group: 'shop', display: 'share' },
  { path: 'loadoutCap', kind: 'number', section: 'loot', group: 'shop' },
  { path: 'crystal.poolBase', kind: 'number', section: 'crystal', group: 'shop', display: 'priceBase', priceUnit: 'crystal' },
  { path: 'crystal.personalShare', kind: 'number', section: 'crystal', group: 'shop', display: 'share' },

  // Shadows (2)
  { path: 'shadow.maxAttempts', kind: 'number', section: 'shadows', group: 'shadows' },
  { path: 'shadow.dcBase', kind: 'number', section: 'shadows', group: 'shadows' },
];

/** Plain copy used by House rules controls and Rules page Edit links. */
export const HOUSE_RULES_WORDS = {
  sectionTitle: 'House rules',
  switchesHeading: 'Table switches',
  fieldsHeading: 'Rule numbers',
  damageHeading: 'Damage types',
  grievousHeading: 'Grievous Wounds',
  advancedSummary: 'Advanced (raw JSON)',
  resetAll: 'Reset all rules',
  resetField: 'Reset',
  changedBadge: 'Changed',
  editLink: 'Edit',
  filterLabel: 'Filter rules',
  filterPlaceholder: 'e.g. rest, fatigue, shop, shadow',
  filterClear: 'Clear',
  filterEmpty: 'No house rules match that search.',
  filterCount: (n: number): string => (n === 1 ? '1 match' : `${n} matches`),
  damageStatusesSummary: 'Statuses',
  damageStatusesKeystoneSummary: 'Statuses and keystones',
  basePriceUnit: 'x base price',
  rangeOrderError: 'Minimum cannot be higher than maximum.',
  muteNote: {
    keystoneOff: 'Keystones are off. Turn on Keystones above to use these ranks.',
    soloPersonalOff: 'Timed personal gates are off. Turn on Timed personal gates above to set the spawn interval. Gate Keys still use the other personal gate rules below.',
  } as Readonly<Record<RuleMuteWhen, string>>,
} as const;

/** Maps a Rules page section id to the House rules target its GM-only Edit button opens, or null when no plain control covers it. */
const SECTION_TO_TARGET: Readonly<Partial<Record<RuleSectionId, HouseRulesTarget>>> = {
  checks: 'rest',
  stats: 'leveling',
  curves: 'leveling',
  armor: 'damage',
  leveling: 'leveling',
  monsters: 'gates',
  daily: 'rest',
  rest: 'rest',
  conditions: 'grievous',
  combat: 'switches',
  mythic: 'switches',
  skills: 'abilities',
  shadows: 'shadows',
  gates: 'gates',
  loot: 'shop',
  crystal: 'shop',
};

/** Returns the House rules target for a Rules page section, or null if that section has no GM Edit button. */
export const houseRulesTargetForSection = (id: string): HouseRulesTarget | null =>
  Object.hasOwn(SECTION_TO_TARGET, id) ? (SECTION_TO_TARGET[id as RuleSectionId] ?? null) : null;

/** Lookup map of curated fields by path. */
const FIELD_BY_PATH: ReadonlyMap<string, RuleField> = new Map(RULE_FIELDS.map(f => [f.path, f]));
export const ruleFieldByPath = (path: string): RuleField | null => FIELD_BY_PATH.get(path) ?? null;

/** Lookup map of switches by path. */
const SWITCH_BY_PATH: ReadonlyMap<string, RuleSwitch> = new Map(RULE_SWITCHES.map(s => [s.path, s]));
export const ruleSwitchByPath = (path: string): RuleSwitch | null => SWITCH_BY_PATH.get(path) ?? null;

/** Reads the value at dotted `path` from a `Rules` object. */
export function ruleValueAt(R: Rules, path: string): unknown {
  let at: unknown = R;
  for (const k of path.split('.')) {
    if (at === null || typeof at !== 'object' || !Object.hasOwn(at, k)) return undefined;
    at = (at as Record<string, unknown>)[k];
  }
  return at;
}

/** Whether switch `sw` is currently on under `R`. */
export function isSwitchOn(sw: RuleSwitch, R: Rules): boolean {
  const val = ruleValueAt(R, sw.path);
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val > 0;
  return false;
}

/** Whether switch `sw` currently differs from its shipped default in `RULES`. */
export function isSwitchChanged(sw: RuleSwitch, R: Rules): boolean {
  return isSwitchOn(sw, R) !== isSwitchOn(sw, RULES);
}

/** Whether field `f` currently differs from its shipped default in `RULES`. */
export function isFieldChanged(f: RuleField, R: Rules): boolean {
  return !sameVal(ruleValueAt(R, f.path), ruleValueAt(RULES, f.path));
}

/** Controlling switch path for each `RuleMuteWhen` condition. */
export const MUTE_SWITCH_PATH: Readonly<Record<RuleMuteWhen, string>> = {
  keystoneOff: 'fight.keystone.on',
  soloPersonalOff: 'solo.personal',
};

/** Whether field `f` is currently muted because its controlling switch is off. */
export function isFieldMuted(f: RuleField, R: Rules): boolean {
  if (!f.mutedWhen) return false;
  const sw = ruleSwitchByPath(MUTE_SWITCH_PATH[f.mutedWhen]);
  return sw ? !isSwitchOn(sw, R) : false;
}

/** Converts a 0..1 share to a display percent with up to 1 decimal place (0.25 -> 25, 1/30 -> 3.3). */
export const shareToPct = (share: number): number => Math.round(share * 1000) / 10;

/** Converts a 0..100 display percent back to a 0..1 decimal share without floating-point noise. */
export const pctToShare = (pct: number): number => Math.round(pct * 100) / 10000;

const fmtNum = (n: number): string => (Number.isInteger(n) ? n.toLocaleString('en-US') : String(Math.round(n * 1000) / 1000));

/** Formats the active or default value of `f` for its input control (`number` or `rank`). */
export function fieldInputValue(f: RuleField, R: Rules): string {
  const val = ruleValueAt(R, f.path);
  if (f.kind === 'rank') return typeof val === 'string' ? val : 'E';
  if (f.kind === 'number' && typeof val === 'number') {
    if (f.display === 'share') return String(shareToPct(val));
    return String(Math.round(val * 10000) / 10000);
  }
  return '';
}

/** Formats the `[min, max]` input values for a `range` field. */
export function rangeInputValues(f: RuleField, R: Rules): readonly [string, string] {
  const val = ruleValueAt(R, f.path);
  if (Array.isArray(val) && val.length === 2) return [String(val[0]), String(val[1])];
  return ['1', '1'];
}

/** Formats the shipped default of `f` as a short display string (e.g. `25%`, `3.3%`, `1 to 2`, `D`, `1.5`). */
export function fieldDefaultText(f: RuleField): string {
  const def = ruleValueAt(RULES, f.path);
  if (f.kind === 'rank') return `Rank ${String(def)}`;
  if (f.kind === 'range' && Array.isArray(def) && def.length === 2) return `${def[0]} to ${def[1]}`;
  if (typeof def === 'number') {
    if (f.display === 'share') return `${shareToPct(def)}%`;
    if (f.display === 'pct') return `${fmtNum(def)}%`;
    return fmtNum(def);
  }
  return String(def ?? '');
}

/** Formats the bounds of `f` from `domainOf(f.path)` (e.g. `0% to 100%`, `1 to 1,000,000`, `Rank E to S`). */
export function fieldBoundsText(f: RuleField): string {
  if (f.kind === 'rank') return 'Rank E to S';
  const d = domainOf(f.path);
  if (!d) return '';
  if (f.display === 'share') return `${shareToPct(d.least)}% to ${shareToPct(d.most)}%`;
  if (f.display === 'pct') return `${fmtNum(d.least)}% to ${fmtNum(d.most)}%`;
  return `${fmtNum(d.least)} to ${fmtNum(d.most)}`;
}

/** Formats the Rank E gold (or crystal) hint for a `priceBase` multiple field, or `''` for non-price fields. */
export function fieldPriceHint(f: RuleField, value: number, R: Pick<Rules, 'priceBase'>): string {
  if (f.display !== 'priceBase' || !Number.isFinite(value)) return '';
  const amount = Math.round(value * R.priceBase.E);
  if (f.path === 'borrowCapPrices' && value <= 0) return 'Off (0 gold at Rank E)';
  if ((f.path === 'respecPrices' || f.path === 'classSwapPrices') && value <= 0) return 'Free (0 gold at Rank E)';
  const unit = f.priceUnit === 'crystal' ? 'crystal' : 'gold';
  return `${amount.toLocaleString('en-US')} ${unit} at Rank E`;
}

/** Plain label for `f`, always from `ruleLabel(f.path)`. */
export const fieldLabel = (f: RuleField): string => ruleLabel(f.path);

/** Plain help line for `f`: bounds and default, plus the domain's concise description when helpful. */
export function fieldHelpText(f: RuleField): string {
  const bounds = fieldBoundsText(f);
  const def = fieldDefaultText(f);
  return bounds ? `Range: ${bounds}. Default: ${def}.` : `Default: ${def}.`;
}

/** Input HTML attributes (`min`, `max`, `step`) for a numeric or range field. */
export function fieldInputBounds(f: RuleField): { readonly min: number; readonly max: number; readonly step: string } {
  const d: Domain | null = domainOf(f.path);
  if (!d) return { min: 0, max: 100, step: 'any' };
  if (f.display === 'share') return { min: shareToPct(d.least), max: shareToPct(d.most), step: '0.1' };
  return { min: d.least, max: d.most, step: d.whole ? '1' : '0.05' };
}

/** Parses and validates raw text typed into a single `number` field, returning the stored value or a plain error message. */
export function parseFieldNumber(f: RuleField, raw: string): { readonly ok: true; readonly value: number } | { readonly ok: false; readonly error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: 'Enter a number.' };
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return { ok: false, error: 'Enter a valid number.' };
  const d = domainOf(f.path);
  const stored = f.display === 'share' ? pctToShare(parsed) : parsed;
  if (d && !inDomain(stored, d)) {
    if (f.display === 'share') {
      return { ok: false, error: `Enter a percentage from ${shareToPct(d.least)}% to ${shareToPct(d.most)}%.` };
    }
    return { ok: false, error: refusalWords({ path: f.path, reason: 'range', domain: d }) };
  }
  const check = parseOverrides(buildNested(f.path, stored));
  if (check.refused.length > 0) return { ok: false, error: refusalWords(check.refused[0]!) };
  return { ok: true, value: stored };
}

/** Parses and validates raw `[minRaw, maxRaw]` typed into a `range` field, returning `[min, max]` or a plain error message. */
export function parseFieldRange(
  f: RuleField,
  minRaw: string,
  maxRaw: string,
): { readonly ok: true; readonly value: readonly [number, number] } | { readonly ok: false; readonly error: string } {
  const lo = Number(minRaw.trim()), hi = Number(maxRaw.trim());
  if (!minRaw.trim() || !maxRaw.trim() || !Number.isFinite(lo) || !Number.isFinite(hi)) {
    return { ok: false, error: 'Enter both minimum and maximum numbers.' };
  }
  const d = domainOf(f.path);
  if (d && (!inDomain(lo, d) || !inDomain(hi, d))) {
    return { ok: false, error: `Enter whole numbers from ${d.least} to ${d.most}.` };
  }
  if (lo > hi) return { ok: false, error: HOUSE_RULES_WORDS.rangeOrderError };
  const check = parseOverrides(buildNested(f.path, [lo, hi]));
  if (check.refused.length > 0) return { ok: false, error: refusalWords(check.refused[0]!) };
  return { ok: true, value: [lo, hi] };
}

/** Validates a rank selection for a `rank` field. */
export function parseFieldRank(f: RuleField, raw: string): { readonly ok: true; readonly value: Rank } | { readonly ok: false; readonly error: string } {
  const check = parseOverrides(buildNested(f.path, raw));
  if (check.refused.length > 0) return { ok: false, error: refusalWords(check.refused[0]!) };
  return { ok: true, value: raw as Rank };
}

/** Session log entry for flipping table switch `path` to `on`. */
export function ruleSwitchSaid(path: string, on: boolean): Said {
  if (path === 'feats.on') {
    return { kind: 'system', hunterId: null, title: FEATS_SWITCH_WORDS.logTitle, text: FEATS_SWITCH_WORDS.logLine(on) };
  }
  const sw = ruleSwitchByPath(path);
  return { kind: 'system', hunterId: null, title: HOUSE_RULES_WORDS.sectionTitle, text: `${sw ? sw.label : path} turned ${on ? 'on' : 'off'}.` };
}

/** Plain status and session-log sentence for setting curated rule field `f` to `value` (or `null` when reset to default). */
export function ruleFieldChangeLine(f: RuleField, value: unknown): string {
  const lbl = fieldLabel(f);
  if (value === null || value === undefined) return `${lbl} reset to default.`;
  let shown: string;
  if (f.kind === 'rank') shown = `Rank ${String(value)}`;
  else if (f.kind === 'range' && Array.isArray(value) && value.length === 2) shown = `${value[0]} to ${value[1]}`;
  else if (typeof value === 'number') {
    if (f.display === 'share') shown = `${shareToPct(value)}%`;
    else if (f.display === 'pct') shown = `${fmtNum(value)}%`;
    else shown = fmtNum(value);
  } else {
    shown = String(value);
  }
  return `${lbl} set to ${shown}.`;
}

/** Session log entry for setting curated rule field `f` to `value` (or `null` when reset to default). */
export function ruleFieldSaid(f: RuleField, value: unknown): Said {
  return { kind: 'system', hunterId: null, title: HOUSE_RULES_WORDS.sectionTitle, text: ruleFieldChangeLine(f, value) };
}

/** Appends `said` to the session log when a rule step changed the save (`next !== prev` and not refused). */
export function withRuleLog<S extends Pick<Save, 'log' | 'seq'>, W extends string>(
  prev: S,
  next: S | Refused<W>,
  said: Said,
  at: string,
  cap: number,
): S | Refused<W> {
  if (isRefused(next) || next === prev) return next;
  return told(next, { at, cap }, said);
}

/** Result of filtering House rules switches, curated fields, and extra sections by a search query. */
export interface HouseRulesFilterResult {
  readonly active: boolean;
  readonly switchPaths: ReadonlySet<string>;
  readonly fieldPaths: ReadonlySet<string>;
  readonly groupIds: ReadonlySet<RuleGroupId>;
  readonly sectionIds: ReadonlySet<HouseRulesExtraSectionId>;
  readonly damageFolds: ReadonlySet<DamageFoldId>;
  readonly total: number;
}

const DAMAGE_FOLD_TEXT: Readonly<Record<DamageFoldId, string>> = {
  statuses: ['statuses', ...DAMAGING_STATUS_KEYS.map(k => BUILT_IN_STATUSES[k].label)].join(' '),
  attacks: ['default attacks', ...DEFAULT_ATTACK_ROWS.map(r => r.label)].join(' '),
  abilities: 'abilities ability',
};

const ALL_DAMAGE_FOLDS: readonly DamageFoldId[] = ['statuses', 'attacks', 'abilities'];

const EXTRA_SECTION_TEXT: Readonly<Record<HouseRulesExtraSectionId, string>> = {
  damage: [
    HOUSE_RULES_WORDS.damageHeading,
    'physical arcane true',
    DAMAGE_FOLD_TEXT.statuses,
    DAMAGE_FOLD_TEXT.attacks,
    DAMAGE_FOLD_TEXT.abilities,
  ].join(' '),
  grievous: `${HOUSE_RULES_WORDS.grievousHeading} healing cut`,
  advanced: `${HOUSE_RULES_WORDS.advancedSummary} overrides`,
};

const ALL_EXTRA_SECTIONS: readonly HouseRulesExtraSectionId[] = ['damage', 'grievous', 'advanced'];

const filterTerms = (query: string): readonly string[] =>
  query.trim().toLowerCase().split(/\s+/).filter(Boolean);

const matchesTerms = (haystack: string, terms: readonly string[]): boolean => {
  const lower = haystack.toLowerCase();
  return terms.every(t => lower.includes(t));
};

/** Whether switch `sw` matches search `query` against its label and description line. */
export function switchMatchesFilter(sw: RuleSwitch, query: string): boolean {
  const terms = filterTerms(query);
  if (!terms.length) return true;
  return matchesTerms(`${sw.label} ${sw.line}`, terms);
}

/** Whether field `f` matches search `query` against its label (and controlling switch label when mutedWhen is set). */
export function fieldMatchesFilter(f: RuleField, query: string): boolean {
  const terms = filterTerms(query);
  if (!terms.length) return true;
  const ctrlSw = f.mutedWhen ? ruleSwitchByPath(MUTE_SWITCH_PATH[f.mutedWhen]) : null;
  const text = ctrlSw ? `${fieldLabel(f)} ${ctrlSw.label}` : fieldLabel(f);
  return matchesTerms(text, terms);
}

/** Filters `RULE_SWITCHES`, `RULE_FIELDS` (including group titles), and extra sections (Damage types, Grievous Wounds, Advanced) by `query`. */
export function filterHouseRules(query: string): HouseRulesFilterResult {
  const terms = filterTerms(query);
  if (!terms.length) {
    return {
      active: false,
      switchPaths: new Set(RULE_SWITCHES.map(s => s.path)),
      fieldPaths: new Set(RULE_FIELDS.map(f => f.path)),
      groupIds: new Set(RULE_FIELD_GROUPS.map(g => g.id)),
      sectionIds: new Set(ALL_EXTRA_SECTIONS),
      damageFolds: new Set<DamageFoldId>(),
      total: RULE_SWITCHES.length + RULE_FIELDS.length + ALL_EXTRA_SECTIONS.length,
    };
  }
  const switchPaths = new Set<string>();
  for (const sw of RULE_SWITCHES) {
    if (switchMatchesFilter(sw, query)) switchPaths.add(sw.path);
  }
  const matchedGroupTitles = new Set<RuleGroupId>();
  for (const g of RULE_FIELD_GROUPS) {
    if (matchesTerms(g.title, terms)) matchedGroupTitles.add(g.id);
  }
  const fieldPaths = new Set<string>();
  const groupIds = new Set<RuleGroupId>(matchedGroupTitles);
  for (const f of RULE_FIELDS) {
    if (matchedGroupTitles.has(f.group) || fieldMatchesFilter(f, query)) {
      fieldPaths.add(f.path);
      groupIds.add(f.group);
    }
  }
  const sectionIds = new Set<HouseRulesExtraSectionId>();
  for (const id of ALL_EXTRA_SECTIONS) {
    if (matchesTerms(EXTRA_SECTION_TEXT[id], terms)) sectionIds.add(id);
  }
  const damageFolds = new Set<DamageFoldId>();
  if (sectionIds.has('damage')) {
    for (const fid of ALL_DAMAGE_FOLDS) {
      if (matchesTerms(DAMAGE_FOLD_TEXT[fid], terms)) damageFolds.add(fid);
    }
  }
  return {
    active: true,
    switchPaths,
    fieldPaths,
    groupIds,
    sectionIds,
    damageFolds,
    total: switchPaths.size + fieldPaths.size + sectionIds.size,
  };
}

function buildNested(path: string, value: unknown): Record<string, unknown> {
  const keys = path.split('.');
  let out: unknown = value;
  for (let i = keys.length - 1; i >= 0; i--) out = { [keys[i]!]: out };
  return out as Record<string, unknown>;
}
