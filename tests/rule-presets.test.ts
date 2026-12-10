// rule-presets.test.ts: pins Fable's architecture rulings and Neon's experience rulings for Table styles (FABLE-4 / unit c3):
// four presets in order with Neon's lines and numbers, every preset passes parseOverrides + isTableOverrides + roomRulesFits,
// derived active style (no save field), diff preview through ruleChangesOf, and table-only apply/undo through ruleSet.
import { describe, expect, test } from 'bun:test';
import { RULES, rulesOf } from '../src/core/rules.ts';
import { isTableOverrides, parseOverrides, sameVal, tableOverrides } from '../src/core/overrides.ts';
import { ruleChangesOf } from '../src/core/rule-sheet.ts';
import { roomRulesFits } from '../src/core/hunter/build.ts';
import { isRefused } from '../src/core/save-step.ts';
import { newSave } from '../src/core/save.ts';
import { dev } from './fixtures/ids.ts';
import {
  RULE_PRESETS,
  RULE_PRESET_WORDS,
  activeRulePreset,
  applyTableOverrides,
  rulePresetById,
  rulePresetPreview,
  rulePresetSaid,
  rulePresetUndoSaid,
} from '../src/core/rule-presets.ts';

describe('rule-presets: Table styles contract (FABLE-4 / c3)', () => {
  test('ships the four presets in order and every preset passes parseOverrides, isTableOverrides, and roomRulesFits', () => {
    expect(RULE_PRESETS.map(p => p.id)).toEqual(['standard', 'oneshot', 'gritty', 'solo']);
    expect(RULE_PRESETS.map(p => p.name)).toEqual(['Standard', 'Fast One-Shot', 'Gritty', 'Solo-Friendly']);

    for (const preset of RULE_PRESETS) {
      expect(preset.line.length, `${preset.id} has a plain summary line`).toBeGreaterThan(15);
      const parsed = parseOverrides(preset.ov);
      expect(parsed.refused, `${preset.id} parses with no refusals`).toEqual([]);
      expect(isTableOverrides(parsed.overrides), `${preset.id} is strictly table-owned`).toBe(true);
      expect(sameVal(parsed.overrides, tableOverrides(parsed.overrides)), `${preset.id} has no redundant default values`).toBe(true);
      expect(roomRulesFits(parsed.overrides), `${preset.id} fits inside DOC_MAX`).toBe(true);

      const diff = ruleChangesOf(rulesOf(parsed.overrides));
      if (preset.id === 'standard') {
        expect(diff.count).toBe(0);
      } else {
        expect(diff.count, `${preset.id} changes at least one table rule`).toBeGreaterThan(0);
      }
    }

    expect(rulePresetById('gritty')?.name).toBe('Gritty');
    expect(rulePresetById('missing')).toBeNull();
  });

  test('matches Neon\'s exact numbers for Fast One-Shot, Gritty, and Solo-Friendly', () => {
    const oneshotR = rulesOf(rulePresetById('oneshot')!.ov);
    expect(oneshotR.xpPerLevel).toBe(50);
    expect(oneshotR.pointsPerLevel).toBe(4);
    expect(oneshotR.fight.creationPoints).toBe(18);
    expect(oneshotR.rest.hp).toBe(0.5);
    expect(oneshotR.rest.mana).toBe(0.5);
    expect(oneshotR.rest.perGate).toBe(3);
    expect(oneshotR.respecPrices).toBe(0);
    expect(oneshotR.classSwapPrices).toBe(0);
    expect(oneshotR.fight.difficulty.default).toBe(4);
    expect(ruleChangesOf(oneshotR).count).toBe(9);

    const grittyR = rulesOf(rulePresetById('gritty')!.ov);
    expect(grittyR.levelUpRestore).toBe(false);
    expect(grittyR.rest.hp).toBe(0.15);
    expect(grittyR.rest.mana).toBe(0.15);
    expect(grittyR.rest.perGate).toBe(1);
    expect(grittyR.fight.fightRest).toBe(35);
    expect(grittyR.fatigue.penaltyAt).toBe(40);
    expect(grittyR.fatigue.penalty).toBe(3);
    expect(grittyR.penaltyCheck).toBe(3);
    expect(grittyR.reviveLevelShare).toBe(0.05);
    expect(grittyR.borrowCapPrices).toBe(0);
    expect(grittyR.fight.difficulty.default).toBe(7);
    expect(ruleChangesOf(grittyR).count).toBe(11);

    const soloR = rulesOf(rulePresetById('solo')!.ov);
    expect(soloR.gateParty).toBe(2);
    expect(soloR.solo.personal).toBe(true);
    expect(soloR.solo.hours).toBe(6);
    expect(soloR.solo.held).toBe(4);
    expect(soloR.solo.lootShare).toBe(0.5);
    expect(soloR.solo.autoHarder).toBe(1);
    expect(soloR.rest.perGate).toBe(3);
    expect(soloR.crystal.personalShare).toBe(0.2);
    expect(ruleChangesOf(soloR).count).toBe(8);
  });

  test('activeRulePreset derives active style from tableOverrides without storing a style field', () => {
    expect(activeRulePreset({})).toBe('standard');
    expect(activeRulePreset({ gateNames: ['Ash Gate'], gmTables: { loot: ['Relic'] }, backupCap: 12 })).toBe('standard');
    for (const preset of RULE_PRESETS) {
      expect(activeRulePreset(preset.ov)).toBe(preset.id);
      expect(activeRulePreset({ ...preset.ov, gateNames: ['Custom'], backupCap: 15 })).toBe(preset.id);
    }
    expect(activeRulePreset({ xpPerLevel: 75 })).toBeNull();
    expect(activeRulePreset({ ...rulePresetById('gritty')!.ov, xpPerLevel: 75 })).toBeNull();
  });

  test('rulePresetPreview diffs current table rules against target preset via ruleChangesOf', () => {
    const standard = rulePresetById('standard')!;
    const oneshot = rulePresetById('oneshot')!;
    const gritty = rulePresetById('gritty')!;
    const solo = rulePresetById('solo')!;

    // Standard -> Standard: no changes
    expect(rulePresetPreview({}, standard)).toEqual([]);

    // Standard -> Gritty: all 11 Gritty changes
    const toGritty = rulePresetPreview({}, gritty);
    expect(toGritty).toHaveLength(11);
    expect(toGritty.find(r => r.path === 'levelUpRestore')).toEqual({
      path: 'levelUpRestore',
      label: 'Restore HP and mana on level up',
      from: 'On',
      to: 'Off',
      resetsToDefault: false,
    });
    expect(toGritty.find(r => r.path === 'fight.difficulty.default')).toEqual({
      path: 'fight.difficulty.default',
      label: 'Default gate difficulty',
      from: '5',
      to: '7',
      resetsToDefault: false,
    });

    // Fast One-Shot -> Standard: all 9 Fast One-Shot overrides reset back to default
    const toStd = rulePresetPreview(oneshot.ov, standard);
    expect(toStd).toHaveLength(9);
    expect(toStd.every(r => r.resetsToDefault)).toBe(true);
    expect(toStd.find(r => r.path === 'xpPerLevel')).toEqual({
      path: 'xpPerLevel',
      label: 'XP per level',
      from: '50',
      to: '100',
      resetsToDefault: true,
    });

    // Fast One-Shot -> Solo-Friendly: omits shared rest.perGate (both 3), shows the 8 reset + 7 new = 15 changes
    const oneToSolo = rulePresetPreview(oneshot.ov, solo);
    expect(oneToSolo.some(r => r.path === 'rest.perGate')).toBe(false);
    expect(oneToSolo).toHaveLength(15);

    // GM-only and phone-only rules do not appear in the table-style diff
    const withNonTable = { gateNames: ['Ash'], gmTables: { loot: ['Ring'] }, backupCap: 14 };
    expect(rulePresetPreview(withNonTable, standard)).toEqual([]);
    expect(rulePresetPreview(withNonTable, gritty)).toHaveLength(11);
  });

  test('applyTableOverrides replaces table rules only through ruleSet and keeps titles, gate names, roll tables, phone caps, and rarity colors', () => {
    const base = newSave(dev('preset-preserve'));
    const customTitle = { key: 'wolf-slayer', name: 'Wolf Slayer', desc: 'Felled the pack.', bonus: { str: 1 }, band: 'E' as const };
    const seeded = {
      ...base,
      rulesOverrides: {
        xpPerLevel: 75,
        fight: { damageTypes: { slash: 'magical' } },
        rarities: { rare: { rank: 'B', color: '#123456' } },
        titles: [customTitle],
        gateNames: ['Cinder Spire'],
        gmTables: { loot: ['Obsidian Shard'] },
        logCap: 250,
        rollCap: 150,
        backupCap: 12,
      },
    };
    const prevTable = tableOverrides(parseOverrides(seeded.rulesOverrides).overrides);
    const gritty = rulePresetById('gritty')!;

    const applied = applyTableOverrides(seeded, gritty.ov);
    expect(isRefused(applied)).toBe(false);
    if (isRefused(applied)) return;

    // Active style is now Gritty and old table overrides (xpPerLevel, damageTypes, rarities.rare.rank) were replaced
    expect(activeRulePreset(applied.rulesOverrides)).toBe('gritty');
    expect(tableOverrides(applied.rulesOverrides)).toEqual(tableOverrides(gritty.ov));
    expect(rulesOf(applied.rulesOverrides).xpPerLevel).toBe(RULES.xpPerLevel);
    expect(rulesOf(applied.rulesOverrides).fight.damageTypes).toEqual({});

    // GM rules, roll tables, phone caps, and rarity color all stayed untouched
    expect(applied.rulesOverrides.titles).toEqual([customTitle]);
    expect(applied.rulesOverrides.gateNames).toEqual(['Cinder Spire']);
    expect(applied.rulesOverrides.gmTables).toEqual({ loot: ['Obsidian Shard'] });
    expect(applied.rulesOverrides.logCap).toBe(250);
    expect(applied.rulesOverrides.rollCap).toBe(150);
    expect(applied.rulesOverrides.backupCap).toBe(12);
    expect(applied.rulesOverrides.rarities).toEqual({ rare: { color: '#123456' } });

    // No-op when applying the already-active preset returns the exact same save reference
    expect(applyTableOverrides(applied, gritty.ov)).toBe(applied);

    // Undo restores the exact previous table overrides while keeping non-table overrides untouched
    const undone = applyTableOverrides(applied, prevTable);
    expect(isRefused(undone)).toBe(false);
    if (isRefused(undone)) return;
    expect(tableOverrides(undone.rulesOverrides)).toEqual(prevTable);
    expect(undone.rulesOverrides.titles).toEqual([customTitle]);
    expect(undone.rulesOverrides.gateNames).toEqual(['Cinder Spire']);
    expect(undone.rulesOverrides.gmTables).toEqual({ loot: ['Obsidian Shard'] });
    expect(undone.rulesOverrides.backupCap).toBe(12);
    expect(undone.rulesOverrides.rarities).toEqual({ rare: { rank: 'B', color: '#123456' } });
  });

  test('applyTableOverrides handles paired reviveDebtShare + reviveDebtBurn splits cleanly on Apply and Undo', () => {
    const base = newSave(dev('preset-split'));
    const gritty = rulePresetById('gritty')!;
    for (const pair of [
      { reviveDebtShare: 0.1, reviveDebtBurn: 0.8 },
      { reviveDebtShare: 0.85, reviveDebtBurn: 0.1 },
    ]) {
      const start = { ...base, rulesOverrides: pair };
      const applied = applyTableOverrides(start, gritty.ov);
      expect(isRefused(applied)).toBe(false);
      if (isRefused(applied)) continue;
      const undone = applyTableOverrides(applied, pair);
      expect(isRefused(undone), `undo split ${JSON.stringify(pair)} succeeds`).toBe(false);
      if (isRefused(undone)) continue;
      expect(tableOverrides(undone.rulesOverrides)).toEqual(pair);
    }
  });

  test('applyTableOverrides refuses invalid, non-table, or oversized targets and logs clean session lines', () => {
    const base = newSave(dev('preset-refuse'));
    const gritty = rulePresetById('gritty')!;

    expect(applyTableOverrides(base, { backupCap: 12 })).toEqual({ ok: false, why: 'invalid' });
    expect(applyTableOverrides(base, { gateNames: ['Ash'] })).toEqual({ ok: false, why: 'invalid' });
    expect(applyTableOverrides(base, { xpPerLevel: 0 })).toEqual({ ok: false, why: 'invalid' });
    expect(applyTableOverrides(base, gritty.ov, 20)).toEqual({ ok: false, why: 'too-big' });

    expect(rulePresetSaid(gritty)).toEqual({
      kind: 'system',
      hunterId: null,
      title: 'House rules',
      text: 'Table style set to Gritty.',
    });
    expect(rulePresetUndoSaid(gritty.name)).toEqual({
      kind: 'system',
      hunterId: null,
      title: 'House rules',
      text: 'Undid Gritty table style.',
    });
    expect(RULE_PRESET_WORDS.heading).toBe('Table styles');
  });

  test('every one of the 16 preset pairs (A -> B -> Undo) lands on B then restores A while preserving non-table rules', () => {
    const base = newSave(dev('preset-16-pairs'));
    const seeded = {
      ...base,
      rulesOverrides: {
        gateNames: ['Frost Vault'],
        gmTables: { loot: ['Azure Shard'] },
        backupCap: 10,
      },
    };
    for (const a of RULE_PRESETS) {
      for (const b of RULE_PRESETS) {
        const afterA = applyTableOverrides(seeded, a.ov);
        expect(isRefused(afterA), `apply ${a.id}`).toBe(false);
        if (isRefused(afterA)) continue;
        expect(activeRulePreset(afterA.rulesOverrides), `active after A=${a.id}`).toBe(a.id);
        const prevA = tableOverrides(afterA.rulesOverrides);

        const afterB = applyTableOverrides(afterA, b.ov);
        expect(isRefused(afterB), `apply ${a.id} -> ${b.id}`).toBe(false);
        if (isRefused(afterB)) continue;
        expect(activeRulePreset(afterB.rulesOverrides), `active after ${a.id} -> ${b.id}`).toBe(b.id);
        expect(tableOverrides(afterB.rulesOverrides)).toEqual(tableOverrides(b.ov));

        const undone = applyTableOverrides(afterB, prevA);
        expect(isRefused(undone), `undo ${a.id} -> ${b.id}`).toBe(false);
        if (isRefused(undone)) continue;
        expect(activeRulePreset(undone.rulesOverrides), `active after undo ${a.id} -> ${b.id}`).toBe(a.id);
        expect(tableOverrides(undone.rulesOverrides)).toEqual(tableOverrides(a.ov));
        expect(undone.rulesOverrides.gateNames).toEqual(['Frost Vault']);
        expect(undone.rulesOverrides.gmTables).toEqual({ loot: ['Azure Shard'] });
        expect(undone.rulesOverrides.backupCap).toBe(10);
      }
    }
  });
});
