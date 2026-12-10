// rule-presets.ts: Table style presets (`RULE_PRESETS`), derived active-style check (no stored style in save),
// diff preview built through `ruleChangesOf`, and table-only apply/undo through `ruleSet` (FABLE-4 / unit c3).
// Pure: no DOM, no storage, no network.
import { RULES, rulesOf } from './rules.ts';
import { eachChange, isTableOverrides, parseOverrides, sameVal, tableOverrides } from './overrides.ts';
import { ruleChangesOf } from './rule-sheet.ts';
import type { RuleChange } from './rule-sheet.ts';
import { HOUSE_RULES_WORDS, ruleValueAt } from './rule-fields.ts';
import { ruleSet } from './hunter/build.ts';
import { DOC_MAX } from './protocol.ts';
import type { Save } from './save.ts';
import { isRefused, refuse } from './save-step.ts';
import type { Refused } from './save-step.ts';
import type { Said } from './session-log.ts';

/** Identifier for one of the four shipped Table styles. */
export type RulePresetId = 'standard' | 'oneshot' | 'gritty' | 'solo';

/** One Table style preset: plain label, one-line summary, and sparse table-owned overrides (`ov`). */
export interface RulePreset {
  readonly id: RulePresetId;
  readonly name: string;
  readonly line: string;
  readonly ov: Readonly<Record<string, unknown>>;
}

/** One rule line shown in a Table style's diff preview before applying. */
export interface RulePresetDiffRow {
  readonly path: string;
  readonly label: string;
  readonly from: string;
  readonly to: string;
  readonly resetsToDefault: boolean;
}

/**
 * The four shipped Table styles (`neon/votes.md` section 3, FABLE-4).
 * Every override is table-owned (`RULE_OWNER === 'table'`), passes `parseOverrides` and `isTableOverrides`,
 * and replaces only table rules on apply (keeping titles, gate names, roll tables, and phone caps).
 */
export const RULE_PRESETS: readonly RulePreset[] = [
  {
    id: 'standard',
    name: 'Standard',
    line: 'Shipped rules for a weekly group campaign.',
    ov: {},
  },
  {
    id: 'oneshot',
    name: 'Fast One-Shot',
    line: 'Quicker leveling, stronger starts, and free respecs for 1 to 2 session games.',
    ov: {
      xpPerLevel: 50,
      pointsPerLevel: 4,
      respecPrices: 0,
      classSwapPrices: 0,
      rest: { hp: 0.5, mana: 0.5, perGate: 3 },
      fight: { creationPoints: 18, difficulty: { default: 4 } },
    },
  },
  {
    id: 'gritty',
    name: 'Gritty',
    line: 'Harder gates, scarce rests, heavier fatigue, and real cost to dying.',
    ov: {
      levelUpRestore: false,
      penaltyCheck: 3,
      reviveLevelShare: 0.05,
      borrowCapPrices: 0,
      rest: { hp: 0.15, mana: 0.15, perGate: 1 },
      fatigue: { penaltyAt: 40, penalty: 3 },
      fight: { fightRest: 35, difficulty: { default: 7 } },
    },
  },
  {
    id: 'solo',
    name: 'Solo-Friendly',
    line: 'Timed personal gates on, fairer solo runs, and payouts sized for 1 to 2 hunters.',
    ov: {
      gateParty: 2,
      rest: { perGate: 3 },
      solo: { personal: true, hours: 6, held: 4, lootShare: 0.5, autoHarder: 1 },
      crystal: { personalShare: 0.2 },
    },
  },
];

/** Plain copy shared by the Table styles UI and tests. */
export const RULE_PRESET_WORDS = {
  heading: 'Table styles',
  activeBadge: 'Active',
  scopeNote: 'Replaces table rules only. Titles, gate names, roll tables, and phone caps stay.',
  liveFightNote: 'A fight is running. New rule numbers apply right away for rests, checks, and fight end. Current combatants keep their stats.',
  discardJsonTitle: 'Replace unsaved JSON?',
  discardJsonBody: (name: string): string => `You have unsaved edits in ${HOUSE_RULES_WORDS.advancedSummary}. Applying ${name} will discard those edits.`,
  discardJsonUndoBody: `You have unsaved edits in ${HOUSE_RULES_WORDS.advancedSummary}. Undoing this style will discard those edits.`,
  undoConfirmLabel: 'Undo style',
  cancel: 'Cancel',
  close: 'Close',
  undo: 'Undo',
  applyLabel: (name: string): string => `Apply ${name}`,
  alreadyActive: (name: string): string => `${name} is already active.`,
  changeCount: (name: string, n: number): string => `${name}: ${n} ${n === 1 ? 'rule' : 'rules'} will change`,
  applied: (name: string): string => `Applied ${name}.`,
  restored: 'Restored previous table rules.',
  defaultTag: 'default',
} as const;

const PRESET_BY_ID: ReadonlyMap<string, RulePreset> = new Map(RULE_PRESETS.map(p => [p.id, p]));

/** Looks up one Table style preset by id, or null when unknown. */
export const rulePresetById = (id: string): RulePreset | null => PRESET_BY_ID.get(id) ?? null;

type Rec = Record<string, unknown>;
const isObj = (v: unknown): v is Rec => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Extracts sparse canonical table-owned overrides from any raw `rulesOverrides` value. */
function canonicalTable(raw: unknown): Rec {
  return tableOverrides(parseOverrides(isObj(raw) ? raw : {}).overrides);
}

/**
 * Derives which Table style is currently active from `currentOv` (no active style is stored in the save).
 * Matches when `tableOverrides(current)` equals a preset's `ov`, ignoring GM rules, roll tables, and phone caps.
 */
export function activeRulePreset(currentOv: unknown): RulePresetId | null {
  const cur = canonicalTable(currentOv);
  for (const preset of RULE_PRESETS) {
    if (sameVal(cur, tableOverrides(preset.ov))) return preset.id;
  }
  return null;
}

/**
 * Builds the diff preview for switching from `currentOv` to `preset` using `ruleChangesOf`.
 * Includes rules added or modified by `preset` as well as current table overrides that reset back to shipped defaults,
 * while omitting rules that already have the same value in both states.
 */
export function rulePresetPreview(currentOv: unknown, style: RulePreset): readonly RulePresetDiffRow[] {
  const curTable = canonicalTable(currentOv);
  const curR = rulesOf(curTable);
  const nextR = rulesOf(tableOverrides(style.ov));
  const curDiff = ruleChangesOf(curR);
  const nextDiff = ruleChangesOf(nextR);

  const curByPath = new Map<string, RuleChange>(curDiff.changes.map(c => [c.path, c]));
  const nextByPath = new Map<string, RuleChange>(nextDiff.changes.map(c => [c.path, c]));
  const paths = [...new Set([...curByPath.keys(), ...nextByPath.keys()])].sort();

  const rows: RulePresetDiffRow[] = [];
  for (const path of paths) {
    if (sameVal(ruleValueAt(curR, path), ruleValueAt(nextR, path))) continue;
    const c = curByPath.get(path);
    const n = nextByPath.get(path);
    if (!c && !n) continue;
    rows.push({
      path,
      label: (n ?? c)!.label,
      from: c ? c.current : n!.shipped,
      to: n ? n.current : c!.shipped,
      resetsToDefault: !n,
    });
  }
  return rows;
}

/** Collects dotted leaf paths and values of a table-override map relative to shipped `RULES`. */
function tableLeafEntries(ov: Readonly<Rec>): { readonly path: string; readonly value: unknown }[] {
  const entries: { readonly path: string; readonly value: unknown }[] = [];
  eachChange(ov, RULES, (keys, value) => {
    if (keys.length > 0) entries.push({ path: keys.join('.'), value });
  });
  return entries;
}

/**
 * Orders leaf writes so paired `reviveDebtShare` + `reviveDebtBurn` splits apply whichever drops below shipped
 * default first, ensuring intermediate `ruleSet` steps never exceed `reviveDebtShare + reviveDebtBurn <= 1`.
 */
function orderLeafWrites(
  entries: readonly { readonly path: string; readonly value: unknown }[],
): { readonly path: string; readonly value: unknown }[] {
  const shareIdx = entries.findIndex(e => e.path === 'reviveDebtShare');
  const burnIdx = entries.findIndex(e => e.path === 'reviveDebtBurn');
  if (shareIdx < 0 || burnIdx < 0) return [...entries];
  const out = [...entries];
  const shareVal = out[shareIdx]!.value;
  const shareFirst = typeof shareVal === 'number' && shareVal < RULES.reviveDebtShare;
  if ((shareFirst && shareIdx > burnIdx) || (!shareFirst && burnIdx > shareIdx)) {
    const tmp = out[shareIdx]!;
    out[shareIdx] = out[burnIdx]!;
    out[burnIdx] = tmp;
  }
  return out;
}

/**
 * Replaces the table-owned rules on `save` with `targetOv` through `ruleSet` while preserving GM rules
 * (`titles`, `gateNames`, `itemBudget`, `titleBudget`), roll tables (`gmTables`), phone caps (`logCap`, `rollCap`,
 * `backupCap`), and rarity colors. Used both to apply a Table style preset and to Undo back to previous table rules.
 */
export function applyTableOverrides<S extends Pick<Save, 'rulesOverrides' | 'hunters'>>(
  save: S,
  targetOv: Readonly<Record<string, unknown>>,
  max: number = DOC_MAX,
): S | Refused<'invalid' | 'too-big'> {
  const parsed = parseOverrides(targetOv);
  if (parsed.refused.length > 0 || !isTableOverrides(parsed.overrides)) return refuse('invalid');
  const want = tableOverrides(parsed.overrides);
  const curTable = canonicalTable(save.rulesOverrides);
  if (sameVal(curTable, want)) return save;

  let next: S = save;
  for (const { path } of tableLeafEntries(curTable)) {
    const cleared = ruleSet(next, path, null, max);
    if (isRefused(cleared)) return cleared;
    next = cleared;
  }
  for (const { path, value } of orderLeafWrites(tableLeafEntries(want))) {
    const written = ruleSet(next, path, value, max);
    if (isRefused(written)) return written;
    next = written;
  }
  return next;
}

/** Session log entry for applying a Table style preset. */
export function rulePresetSaid(style: RulePreset): Said {
  return {
    kind: 'system',
    hunterId: null,
    title: HOUSE_RULES_WORDS.sectionTitle,
    text: `Table style set to ${style.name}.`,
  };
}

/** Session log entry for undoing a Table style apply. */
export function rulePresetUndoSaid(styleName: string): Said {
  return {
    kind: 'system',
    hunterId: null,
    title: HOUSE_RULES_WORDS.sectionTitle,
    text: `Undid ${styleName} table style.`,
  };
}
