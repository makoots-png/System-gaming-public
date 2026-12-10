// rule-sheet.test.ts: unit coverage for changed-from-default rule diffs, counts, labels, and Rules page section marks.
import { describe, expect, test } from 'bun:test';
import { RULES, rulesOf } from '../src/core/rules.ts';
import { roomRulesOf, withRoomRules } from '../src/core/hunter/build.ts';
import { withGrievousCut } from '../src/core/combat/grievous.ts';
import { statusWithDamageType } from '../src/core/registry/damage-catalog.ts';
import { BUILT_IN_STATUSES } from '../src/core/registry/statuses.ts';
import { newSave, savedItemBook } from '../src/core/save.ts';
import { dev } from './fixtures/ids.ts';
import { tableOverrides } from '../src/core/overrides.ts';
import type { Rules } from '../src/core/rules.ts';
import {
  PATH_LABELS,
  RULE_CHANGE_WORDS,
  RULE_SECTION_IDS,
  changedOverrideCount,
  changedOverridePaths,
  formatRuleValue,
  ruleChangesOf,
  ruleLabel,
  sectionsForRulePath,
} from '../src/core/rule-sheet.ts';

describe('rule-sheet: changed-from-default diff and Rules page marks', () => {
  test('shipped RULES and default catalog items report zero changes', () => {
    const plain = ruleChangesOf(RULES);
    expect(plain).toEqual({ count: 0, changes: [], bySection: {} });

    const withCatalog = ruleChangesOf(rulesOf({}, {}, savedItemBook(newSave(dev('1')))), { includeGm: true, includePhone: true });
    expect(withCatalog.count).toBe(0);
    expect(withCatalog.changes).toEqual([]);
  });

  test('changedOverridePaths and changedOverrideCount prune defaults and skip gmTables', () => {
    const ov = {
      pointsPerLevel: RULES.pointsPerLevel,
      xpPerLevel: 150,
      solo: { autoHarder: 1.4, personal: RULES.solo.personal },
      fight: { damageTypes: { 'arc-bolt': 'true' } },
      gmTables: { whisper: ['Custom whisper'] },
    };
    expect(changedOverridePaths(ov)).toEqual(['fight.damageTypes.arc-bolt', 'solo.autoHarder', 'xpPerLevel']);
    expect(changedOverrideCount(ov)).toBe(3);
  });

  test('table overrides map to the right Rules page sections with plain labels and values', () => {
    const R = rulesOf({
      pointsPerLevel: 5,
      xpPerLevel: 150,
      feats: { on: false },
      solo: { autoHarder: 1.5 },
      fight: { damageTypes: { 'arc-bolt': 'true' }, round: 1200 },
    });
    const sum = ruleChangesOf(R);
    expect(sum.count).toBe(6);
    expect(sum.changes.map(c => c.path)).toEqual([
      'feats.on',
      'fight.damageTypes.arc-bolt',
      'fight.round',
      'pointsPerLevel',
      'solo.autoHarder',
      'xpPerLevel',
    ]);

    const ppl = sum.changes.find(c => c.path === 'pointsPerLevel')!;
    expect(ppl).toEqual({
      path: 'pointsPerLevel',
      label: 'Ability points per level',
      current: '5',
      shipped: '3',
      sections: ['stats', 'leveling'],
    });
    const feats = sum.changes.find(c => c.path === 'feats.on')!;
    expect(feats).toEqual({
      path: 'feats.on',
      label: 'Feats',
      current: 'Off',
      shipped: 'On',
      sections: [],
    });
    const arc = sum.changes.find(c => c.path === 'fight.damageTypes.arc-bolt')!;
    expect(arc.label).toBe('Arc Bolt damage type');
    expect(arc.current).toBe('True');
    expect(arc.shipped).toBe('Arcane');
    expect(arc.sections).toEqual(['armor', 'skills']);

    expect(sum.bySection.stats?.map(c => c.path)).toEqual(['pointsPerLevel']);
    expect(sum.bySection.leveling?.map(c => c.path)).toEqual(['pointsPerLevel', 'xpPerLevel']);
    expect(sum.bySection.gates?.map(c => c.path)).toEqual(['solo.autoHarder']);
    expect(sum.bySection.combat?.map(c => c.path)).toEqual(['fight.round']);
    expect(sum.bySection.armor?.map(c => c.path)).toEqual(['fight.damageTypes.arc-bolt']);
    expect(sum.bySection.skills?.map(c => c.path)).toEqual(['fight.damageTypes.arc-bolt']);
    expect(sum.bySection.checks).toBeUndefined();
  });

  test('mythic.scripts turned off maps to combat because the mythic section hides', () => {
    const off = rulesOf({ fight: { mythic: { scripts: false } } });
    expect(sectionsForRulePath('fight.mythic.scripts', off)).toEqual(['combat']);
    const on = rulesOf({ fight: { mythic: { answerTime: { cancel: 5 } } } });
    expect(sectionsForRulePath('fight.mythic.answerTime.cancel', on)).toEqual(['mythic']);
  });

  test('modified built-in statuses are marked under conditions while new Workshop statuses are ignored', () => {
    const R = rulesOf({}, {
      grievous: withGrievousCut(BUILT_IN_STATUSES.grievous, 65),
      poisoned: statusWithDamageType(BUILT_IN_STATUSES.poisoned, 'arcane'),
      'ember-mark': {
        ...BUILT_IN_STATUSES.poisoned,
        label: 'Ember Mark',
        desc: 'Custom status',
      },
    });
    const sum = ruleChangesOf(R);
    expect(sum.count).toBe(2);
    expect(sum.bySection.conditions?.map(c => ({ path: c.path, label: c.label, current: c.current, shipped: c.shipped }))).toEqual([
      { path: 'conditions.grievous', label: 'Grievous Wounds', current: 'Healing -65%', shipped: 'Healing -40%' },
      { path: 'conditions.poisoned', label: 'Poisoned', current: 'Arcane damage', shipped: 'True damage' },
    ]);
  });

  test('Rules page scope excludes gm/phone overrides and rarity color while GM editor scope includes them', () => {
    const R = rulesOf({
      pointsPerLevel: 5,
      logCap: 100,
      gateNames: ['Custom Gate'],
      rarities: { common: { color: '#ffffff', rank: 'D' } },
    });
    const pageView = ruleChangesOf(R);
    expect(pageView.changes.map(c => c.path)).toEqual(['pointsPerLevel', 'rarities.common.rank']);

    const gmView = ruleChangesOf(R, { includeGm: true, includePhone: true });
    expect(gmView.changes.map(c => c.path)).toEqual([
      'gateNames',
      'logCap',
      'pointsPerLevel',
      'rarities.common.color',
      'rarities.common.rank',
    ]);
  });

  test('player phone reading GM room rules sees the exact table changes', () => {
    const gmOv = { pointsPerLevel: 5, solo: { autoHarder: 1.5 }, logCap: 50 };
    const playerOwn = rulesOf({ xpPerLevel: 200, logCap: 120 });
    const inRoom = withRoomRules(playerOwn, roomRulesOf(gmOv));
    const sum = ruleChangesOf(inRoom);
    expect(sum.count).toBe(2);
    expect(sum.changes.map(c => c.path)).toEqual(['pointsPerLevel', 'solo.autoHarder']);
  });

  test('words and helpers format singular, plural, and deep rule labels cleanly', () => {
    expect(RULE_CHANGE_WORDS.summaryChip(0)).toBe('');
    expect(RULE_CHANGE_WORDS.summaryChip(2)).toBe('2 changed');
    expect(RULE_CHANGE_WORDS.editorCount(0)).toBe('No rules changed from default.');
    expect(RULE_CHANGE_WORDS.editorCount(1)).toBe('1 rule changed from default.');
    expect(RULE_CHANGE_WORDS.editorCount(3)).toBe('3 rules changed from default.');
    expect(RULE_CHANGE_WORDS.rulesPageCount(0)).toBe('');
    expect(RULE_CHANGE_WORDS.rulesPageCount(1)).toBe('1 house rule active.');
    expect(RULE_CHANGE_WORDS.rulesPageCount(4)).toBe('4 house rules active.');
    expect(RULE_CHANGE_WORDS.viewChanges(1)).toBe('View 1 change');
    expect(RULE_CHANGE_WORDS.viewChanges(3)).toBe('View 3 changes');
    expect(ruleLabel('rankLevels.D')).toBe('Rank D minimum level');
    expect(ruleLabel('rankTable.E.breakDays')).toBe('Rank E break days');
    expect(formatRuleValue('solo.personal', false)).toBe('Off');
    expect(formatRuleValue('xpPerLevel', 1500)).toBe('1,500');
    expect(RULE_CHANGE_WORDS.noChangedSections).toBe('No sections have changed rules.');
    expect(ruleLabel('fight.effExp')).toBe('Stat curve scaling');
    expect(ruleLabel('fight.armorK')).toBe('Defense reduction curve');
  });

  test('formatRuleValue reads a missing value (undefined) as None, like null', () => {
    expect(formatRuleValue('fight.kits.new-kit', undefined)).toBe('None');
    expect(formatRuleValue('dailyTemplate.rewards.title', null)).toBe('None');
    expect(formatRuleValue('fight.kits.new-kit', { weight: 1 })).toBe('Custom');
  });

  test('changedOverridePaths names exactly the leaves tableOverrides keeps (one walk)', () => {
    const ov = {
      xpPerLevel: 150,
      solo: { autoHarder: 1.4, personal: RULES.solo.personal },
      fight: { damageTypes: { 'arc-bolt': 'true' }, round: RULES.fight.round },
      rankTable: structuredClone(RULES.rankTable),
    };
    const kept = tableOverrides(ov);
    expect(JSON.stringify(kept)).toBe(JSON.stringify({ fight: { damageTypes: { 'arc-bolt': 'true' } }, solo: { autoHarder: 1.4 }, xpPerLevel: 150 }));
    expect(changedOverridePaths(ov)).toEqual(['fight.damageTypes.arc-bolt', 'solo.autoHarder', 'xpPerLevel']);
    expect(changedOverridePaths(kept)).toEqual(changedOverridePaths(ov));
  });

  test('an override equal to shipped in value but not by reference counts as no change', () => {
    const sameRef = { fight: RULES.fight, solo: RULES.solo, rankTable: RULES.rankTable };
    const copied = structuredClone(sameRef);
    expect(copied.fight).not.toBe(RULES.fight);
    expect(changedOverridePaths(sameRef)).toEqual([]);
    expect(changedOverridePaths(copied)).toEqual([]);
    expect(changedOverrideCount(copied)).toBe(0);
    expect(tableOverrides(sameRef)).toEqual({});
    expect(tableOverrides(copied)).toEqual({});

    const cloneRules = structuredClone(RULES) as Rules;
    expect(cloneRules.fight).not.toBe(RULES.fight);
    expect(ruleChangesOf(cloneRules, { includeGm: true, includePhone: true })).toEqual({ count: 0, changes: [], bySection: {} });
    expect(ruleChangesOf(rulesOf(copied), { includeGm: true, includePhone: true }).count).toBe(0);
  });

  test('every PATH_LABELS key is a real dotted path in RULES', () => {
    const missing = Object.keys(PATH_LABELS).filter(path => {
      let at: unknown = RULES;
      for (const k of path.split('.')) {
        if (at === null || typeof at !== 'object' || !Object.hasOwn(at, k)) return true;
        at = (at as Record<string, unknown>)[k];
      }
      return false;
    });
    expect(missing, 'a label for a path RULES does not have never shows; rename the key to the rule it names').toEqual([]);
  });

  test('every RuleSectionId is a section id of the Rules page (src/views/rulesref.js)', async () => {
    const src = await Bun.file(`${import.meta.dir}/../src/views/rulesref.js`).text();
    const ids = new Set([...src.matchAll(/\{ id: '([\w-]+)', title: /g)].map(m => m[1]));
    expect(ids.size).toBeGreaterThan(0);
    expect(RULE_SECTION_IDS.filter(id => !ids.has(id)), 'a change marked under a section the page does not render is never shown').toEqual([]);
  });
});
