// rule-fields.test.ts: pins Fable's architecture rulings and Neon's experience rulings for the House rules screen:
// nine switches in Neon's order, 38 table-owned curated fields in five groups, every field moving a Rules page
// sentence (`sectionsForRulePath` non-empty), phone caps excluded, share/price formatting, muting, and silent
// `rankColors` retirement on old saves.
import { describe, expect, test } from 'bun:test';
import { RULE_OWNER, RULES, domainOf, rulesOf } from '../src/core/rules.ts';
import type { Rules } from '../src/core/rules.ts';
import { parseOverrides } from '../src/core/overrides.ts';
import { RULE_SECTION_IDS, ruleChangeChip, sectionsForRulePath } from '../src/core/rule-sheet.ts';
import { ruleSet } from '../src/core/hunter/build.ts';
import { isRefused } from '../src/core/save-step.ts';
import { SCHEMA, loadSave, newSave } from '../src/core/save.ts';
import { dev } from './fixtures/ids.ts';
import {
  HOUSE_RULES_WORDS,
  RULE_FIELDS,
  RULE_FIELD_GROUPS,
  RULE_SWITCHES,
  fieldBoundsText,
  fieldDefaultText,
  fieldHelpText,
  fieldInputValue,
  fieldLabel,
  fieldMatchesFilter,
  fieldPriceHint,
  filterHouseRules,
  houseRulesTargetForSection,
  isFieldChanged,
  isFieldMuted,
  isSwitchChanged,
  isSwitchOn,
  parseFieldNumber,
  parseFieldRange,
  parseFieldRank,
  pctToShare,
  rangeInputValues,
  ruleFieldChangeLine,
  ruleFieldSaid,
  ruleSwitchSaid,
  ruleValueAt,
  shareToPct,
  switchMatchesFilter,
  withRuleLog,
} from '../src/core/rule-fields.ts';

describe('rule-fields: switches and curated fields contract', () => {
  test('lists the nine switches in Neon\'s exact order and every switch writes cleanly via ruleSet', () => {
    expect(RULE_SWITCHES.map(s => s.path)).toEqual([
      'feats.on',
      'solo.personal',
      'trade.on',
      'borrowCapPrices',
      'fight.keystone.on',
      'fight.mythic.scripts',
      'levelUpRestore',
      'tutorial.on',
      'primer.on',
    ]);
    const featsSw = RULE_SWITCHES.find(s => s.path === 'feats.on')!;
    expect(featsSw.line).toContain('Earned feats stay.');
    const base = newSave(dev('hr-sw'));
    for (const sw of RULE_SWITCHES) {
      expect(sw.line.length, sw.path).toBeGreaterThan(10);
      const top = sw.path.split('.')[0] as keyof Rules;
      expect(RULE_OWNER[top], `${sw.path} is table-owned`).toBe('table');
      const startOn = isSwitchOn(sw, RULES);
      const flippedVal = startOn ? sw.offValue : sw.onValue;
      const flipped = ruleSet(base, sw.path, flippedVal);
      expect(isRefused(flipped), `${sw.path} flip accepted`).toBe(false);
      if (isRefused(flipped)) continue;
      const afterR = rulesOf(flipped.rulesOverrides);
      expect(isSwitchOn(sw, afterR), `${sw.path} flipped`).toBe(!startOn);
      expect(isSwitchChanged(sw, afterR), `${sw.path} marked changed`).toBe(true);
      // Flipping back returns to sparse default
      const back = ruleSet(flipped, sw.path, startOn ? sw.onValue : sw.offValue);
      expect(isRefused(back)).toBe(false);
      if (!isRefused(back)) {
        expect(back.rulesOverrides, `${sw.path} sparse when back to default`).toEqual({});
      }
    }
  });

  test('lists Neon\'s 38 curated fields in five groups and every field moves at least one Rules page sentence', () => {
    expect(RULE_FIELD_GROUPS.map(g => g.id)).toEqual(['leveling', 'rest', 'gates', 'shop', 'shadows']);
    expect(RULE_FIELDS).toHaveLength(38);
    expect(RULE_FIELD_GROUPS.map(g => RULE_FIELDS.filter(f => f.group === g.id).length)).toEqual([9, 12, 9, 6, 2]);

    const seen = new Set<string>();
    const validSections = new Set<string>(RULE_SECTION_IDS);
    for (const f of RULE_FIELDS) {
      expect(seen.has(f.path), `no duplicate path: ${f.path}`).toBe(false);
      seen.add(f.path);
      // Real path in RULES and table-owned
      expect(ruleValueAt(RULES, f.path), `${f.path} exists in RULES`).not.toBeUndefined();
      const top = f.path.split('.')[0] as keyof Rules;
      expect(RULE_OWNER[top], `${f.path} is table-owned`).toBe('table');
      // Fable's ruling: every field moves a Rules page sentence (sectionsForRulePath non-empty)
      const secs = sectionsForRulePath(f.path);
      expect(secs.length, `${f.path} has a Rules page section`).toBeGreaterThan(0);
      expect(secs, `${f.path} section matches sectionsForRulePath`).toContain(f.section);
      expect(validSections.has(f.section), `${f.path} section is a valid RuleSectionId`).toBe(true);
      // Label, bounds, default, and help text are plain and non-empty
      expect(fieldLabel(f), `${f.path} has a plain label`).not.toBe(f.path);
      expect(fieldBoundsText(f).length, `${f.path} bounds`).toBeGreaterThan(0);
      expect(fieldDefaultText(f).length, `${f.path} default`).toBeGreaterThan(0);
      expect(fieldHelpText(f)).toContain('Default:');
      if (f.kind === 'number' || f.kind === 'range') {
        expect(domainOf(f.path), `${f.path} has a domain`).not.toBeNull();
      }
    }
  });

  test('phone caps (backupCap, logCap, rollCap) and retired rankColors stay out of the form', () => {
    const allPaths = new Set([...RULE_SWITCHES.map(s => s.path), ...RULE_FIELDS.map(f => f.path)]);
    for (const excluded of ['backupCap', 'logCap', 'rollCap', 'rankColors']) {
      expect(allPaths.has(excluded), `${excluded} stays out of House rules form`).toBe(false);
    }
    expect('rankColors' in RULES).toBe(false);
    expect('rankColors' in RULE_OWNER).toBe(false);
  });

  test('shares format as percent and priceBase multiples include a live Rank E gold or crystal hint', () => {
    expect(shareToPct(0.25)).toBe(25);
    expect(shareToPct(1 / 30)).toBe(3.3);
    expect(pctToShare(25)).toBe(0.25);
    expect(pctToShare(3.3)).toBe(0.033);

    const restHp = RULE_FIELDS.find(f => f.path === 'rest.hp')!;
    expect(fieldInputValue(restHp, RULES)).toBe('25');
    expect(fieldDefaultText(restHp)).toBe('25%');
    expect(fieldBoundsText(restHp)).toBe('0% to 100%');
    expect(parseFieldNumber(restHp, '50')).toEqual({ ok: true, value: 0.5 });
    expect(parseFieldNumber(restHp, '120').ok).toBe(false);

    const borrow = RULE_FIELDS.find(f => f.path === 'borrowCapPrices')!;
    expect(fieldPriceHint(borrow, 1.5, RULES)).toBe('150 gold at Rank E');
    expect(fieldPriceHint(borrow, 0, RULES)).toBe('Off (0 gold at Rank E)');
    expect(fieldPriceHint(borrow, 1.5, { priceBase: { ...RULES.priceBase, E: 200 } })).toBe('300 gold at Rank E');

    const respec = RULE_FIELDS.find(f => f.path === 'respecPrices')!;
    expect(fieldPriceHint(respec, 0, RULES)).toBe('Free (0 gold at Rank E)');
    expect(fieldPriceHint(respec, 0.5, RULES)).toBe('50 gold at Rank E');

    const pool = RULE_FIELDS.find(f => f.path === 'crystal.poolBase')!;
    expect(fieldPriceHint(pool, 4, RULES)).toBe('400 crystal at Rank E');
  });

  test('keystone rank selects mute when keystones are off and only solo.hours mutes when solo.personal is off (Gate Key solo fields stay active)', () => {
    const ksFields = ['fight.keystone.markRank', 'fight.keystone.pairRank', 'fight.keystone.apexRank'];
    const soloMutedFields = ['solo.hours'];
    const soloActiveWhenOff = ['solo.held', 'solo.stays', 'solo.pack', 'solo.lootShare', 'solo.autoHarder'];
    const ksOnR = rulesOf({ fight: { keystone: { on: true } } });
    const soloOnR = rulesOf({ solo: { personal: true } });

    for (const p of ksFields) {
      const f = RULE_FIELDS.find(x => x.path === p)!;
      expect(isFieldMuted(f, RULES), `${p} muted when keystones off`).toBe(true);
      expect(isFieldMuted(f, ksOnR), `${p} active when keystones on`).toBe(false);
    }
    for (const p of soloMutedFields) {
      const f = RULE_FIELDS.find(x => x.path === p)!;
      expect(isFieldMuted(f, RULES), `${p} muted when solo.personal off`).toBe(true);
      expect(isFieldMuted(f, soloOnR), `${p} active when solo.personal on`).toBe(false);
    }
    for (const p of soloActiveWhenOff) {
      const f = RULE_FIELDS.find(x => x.path === p)!;
      expect(isFieldMuted(f, RULES), `${p} stays active when solo.personal is off (Gate Keys still read it)`).toBe(false);
    }
  });

  test('withRuleLog records one session log line on a real rule change and none on a no-op', () => {
    const base = newSave(dev('hr-log'));
    const at = '2026-12-10T12:00:00.000Z';
    const next = withRuleLog(base, ruleSet(base, 'pointsPerLevel', 5), ruleFieldSaid(RULE_FIELDS.find(f => f.path === 'pointsPerLevel')!, 5), at, RULES.logCap);
    expect(isRefused(next)).toBe(false);
    if (isRefused(next)) return;
    expect(next.log).toHaveLength(1);
    expect(next.log[0]!.text).toBe('Ability points per level set to 5.');
    // Repeating the same value is a no-op and adds no log line
    const same = withRuleLog(next, ruleSet(next, 'pointsPerLevel', 5), ruleFieldSaid(RULE_FIELDS.find(f => f.path === 'pointsPerLevel')!, 5), at, RULES.logCap);
    expect(same).toBe(next);
    expect(ruleSwitchSaid('feats.on', false)).toEqual({ kind: 'system', hunterId: null, title: 'Feats', text: 'Feats turned off for the table.' });
    expect(ruleSwitchSaid('trade.on', false)).toEqual({ kind: 'system', hunterId: null, title: 'House rules', text: 'Player trading turned off.' });
    const restHp = RULE_FIELDS.find(f => f.path === 'rest.hp')!;
    const mark = RULE_FIELDS.find(f => f.path === 'fight.keystone.markRank')!;
    const pack = RULE_FIELDS.find(f => f.path === 'solo.pack')!;
    expect(ruleFieldChangeLine(restHp, 0.5)).toBe('Rest HP recovery set to 50%.');
    expect(ruleFieldSaid(restHp, 0.5).text).toBe(ruleFieldChangeLine(restHp, 0.5));
    expect(ruleFieldSaid(mark, 'C').text).toBe(ruleFieldChangeLine(mark, 'C'));
    expect(ruleFieldSaid(pack, [2, 4]).text).toBe(ruleFieldChangeLine(pack, [2, 4]));
    expect(ruleFieldSaid(restHp, null).text).toBe(ruleFieldChangeLine(restHp, null));
  });

  test('range and rank parsers validate bounds and order cleanly', () => {
    const pack = RULE_FIELDS.find(f => f.path === 'solo.pack')!;
    expect(rangeInputValues(pack, RULES)).toEqual(['1', '2']);
    expect(parseFieldRange(pack, '2', '4')).toEqual({ ok: true, value: [2, 4] });
    expect(parseFieldRange(pack, '4', '2')).toEqual({ ok: false, error: HOUSE_RULES_WORDS.rangeOrderError });
    expect(parseFieldRange(pack, '0', '2').ok).toBe(false);
    expect(parseFieldRange(pack, '1', '13').ok).toBe(false);

    const mark = RULE_FIELDS.find(f => f.path === 'fight.keystone.markRank')!;
    expect(parseFieldRank(mark, 'C')).toEqual({ ok: true, value: 'C' });
    expect(parseFieldRank(mark, 'Z').ok).toBe(false);
    expect(isFieldChanged(mark, rulesOf({ fight: { keystone: { markRank: 'C' } } }))).toBe(true);
    expect(isFieldChanged(mark, RULES)).toBe(false);
  });

  test('Rules page GM Edit target map covers every section referenced by RULE_FIELDS', () => {
    for (const f of RULE_FIELDS) {
      expect(houseRulesTargetForSection(f.section), `${f.section} has an Edit target`).not.toBeNull();
    }
    expect(houseRulesTargetForSection('cheat')).toBeNull();
    expect(houseRulesTargetForSection('gm')).toBeNull();
    expect(houseRulesTargetForSection('ranks')).toBeNull();
    expect(houseRulesTargetForSection('armor')).toBe('damage');
    expect(houseRulesTargetForSection('skills')).toBe('abilities');
  });

  test('ruleChangeChip formats the shared GM override count chip for table, GM, and phone overrides', () => {
    expect(ruleChangeChip(RULES)).toBe('');
    expect(ruleChangeChip(rulesOf({ pointsPerLevel: 5 }))).toBe('1 changed');
    expect(ruleChangeChip(rulesOf({ pointsPerLevel: 5, backupCap: 12 }))).toBe('2 changed');
  });

  test('an old save with rankColors in rulesOverrides loads cleanly with no error notice and drops rankColors silently', () => {
    const raw = JSON.stringify({
      ...newSave(dev('old-save')),
      schema: SCHEMA,
      rulesOverrides: {
        rankColors: { E: '#112233', D: '#445566', S: '#ffaa00' },
        pointsPerLevel: 5,
      },
    });
    expect(parseOverrides({ rankColors: { E: '#112233' }, pointsPerLevel: 5 })).toEqual({
      overrides: { pointsPerLevel: 5 },
      refused: [],
    });
    const loaded = loadSave(raw, {
      now: new Date('2026-12-10T12:00:00.000Z'),
      newDeviceId: () => dev('old-save'),
      newDeviceToken: () => 'token-00000000000000000000000001',
    });
    expect(loaded.notice).toBeNull();
    expect(loaded.save.rulesOverrides).toEqual({ pointsPerLevel: 5 });
  });

  test('filterHouseRules filters switches, curated fields, group titles, and extra sections cleanly', () => {
    const empty = filterHouseRules('   ');
    expect(empty.active).toBe(false);
    expect(empty.switchPaths.size).toBe(RULE_SWITCHES.length);
    expect(empty.fieldPaths.size).toBe(RULE_FIELDS.length);
    expect(empty.groupIds.size).toBe(RULE_FIELD_GROUPS.length);
    expect(empty.sectionIds.size).toBe(3);

    // Group title "Rest, fatigue, and death" matches "rest" (all 12 fields in rest group + levelUpRestore switch)
    const rest = filterHouseRules('rest');
    expect(rest.active).toBe(true);
    expect([...rest.switchPaths]).toEqual(['levelUpRestore']);
    expect([...rest.groupIds]).toEqual(['rest']);
    expect(rest.fieldPaths.size).toBe(12);
    expect(rest.sectionIds.size).toBe(0);
    expect(rest.total).toBe(13);

    // Multi-word query narrows inside a group without matching the group title
    const restHpOnly = filterHouseRules('rest hp');
    expect([...restHpOnly.switchPaths]).toEqual(['levelUpRestore']);
    expect([...restHpOnly.fieldPaths]).toEqual(['rest.hp']);
    expect([...restHpOnly.groupIds]).toEqual(['rest']);
    expect(restHpOnly.total).toBe(2);

    // Group titles match "loot" and "death"
    const loot = filterHouseRules('loot');
    expect(loot.groupIds.has('shop')).toBe(true);
    expect(loot.fieldPaths.has('saleShare')).toBe(true);
    expect(loot.fieldPaths.has('solo.lootShare')).toBe(true);

    const death = filterHouseRules('death');
    expect([...death.groupIds]).toEqual(['rest']);
    expect(death.fieldPaths.has('revivePrices')).toBe(true);

    // Damage types, Grievous Wounds, and Advanced sections match with targeted damage folds
    const poison = filterHouseRules('poison');
    expect([...poison.sectionIds]).toEqual(['damage']);
    expect([...poison.damageFolds]).toEqual(['statuses']);
    expect(poison.total).toBe(1);

    const abilities = filterHouseRules('abilities');
    expect([...abilities.sectionIds]).toEqual(['damage']);
    expect([...abilities.damageFolds]).toEqual(['abilities']);

    const attacks = filterHouseRules('attacks');
    expect([...attacks.sectionIds]).toEqual(['damage']);
    expect([...attacks.damageFolds]).toEqual(['attacks']);

    const grievous = filterHouseRules('grievous');
    expect([...grievous.sectionIds]).toEqual(['grievous']);
    expect(grievous.total).toBe(1);

    const json = filterHouseRules('json');
    expect([...json.sectionIds]).toEqual(['advanced']);
    expect(json.total).toBe(1);

    const ks = filterHouseRules('KEYSTONE');
    expect([...ks.switchPaths]).toEqual(['fight.keystone.on']);
    expect([...ks.fieldPaths]).toEqual(['fight.keystone.markRank', 'fight.keystone.pairRank', 'fight.keystone.apexRank']);
    expect([...ks.groupIds]).toEqual(['leveling']);

    const multi = filterHouseRules('personal gate');
    expect(multi.switchPaths.has('solo.personal')).toBe(true);
    expect(multi.fieldPaths.has('solo.hours')).toBe(true);
    expect(multi.fieldPaths.has('crystal.personalShare')).toBe(true);

    const none = filterHouseRules('zzzznotarule');
    expect(none.active).toBe(true);
    expect(none.total).toBe(0);
    expect(none.switchPaths.size).toBe(0);
    expect(none.fieldPaths.size).toBe(0);
    expect(none.groupIds.size).toBe(0);
    expect(none.sectionIds.size).toBe(0);

    const restHp = RULE_FIELDS.find(f => f.path === 'rest.hp')!;
    const ksSw = RULE_SWITCHES.find(s => s.path === 'fight.keystone.on')!;
    expect(fieldMatchesFilter(restHp, 'rest hp')).toBe(true);
    expect(fieldMatchesFilter(restHp, 'shadow')).toBe(false);
    expect(switchMatchesFilter(ksSw, 'rank d')).toBe(true);
    expect(switchMatchesFilter(ksSw, 'shadow')).toBe(false);
  });
});
