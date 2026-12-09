import { describe, expect, test } from 'bun:test';
import {
  STARTER_TEMPLATES,
  STAT_PLAIN_EFFECTS,
  applyScratchHunter,
  applyStarterTemplate,
  buildScratchHunter,
  buildStarterHunter,
  previewStarterHunter,
  rollHunterName,
  starterStatPlan,
  starterTemplateById,
  starterTemplateByJob,
} from '../src/core/hunter/templates.ts';
import { available, spentTotal } from '../src/core/hunter/progress.ts';
import { activeClass } from '../src/core/hunter/class-locker.ts';
import { lockerView } from '../src/core/hunter/class-view.ts';
import { classPowers } from '../src/core/registry/class-powers.ts';
import { hunterSheet } from '../src/core/hunter/sheet.ts';
import { bagOf } from '../src/core/hunter/inventory.ts';
import { hpOf } from '../src/core/hunter/vitals.ts';
import { iconDef, isIconKey } from '../src/core/registry/icons.ts';
import { BUILT_IN_ITEMS } from '../src/core/registry/items.ts';
import { JOB_NAMES } from '../src/core/registry/jobs.ts';
import { NPC_NAME_SEEDS } from '../src/core/registry/npcs.ts';
import { skillOf } from '../src/core/registry/skills.ts';
import { isHunterFigureId } from '../src/core/registry/sprites/figure-sheet.ts';
import { HUNTER_COLORS, RULES } from '../src/core/rules.ts';
import { freshSave, makeHunter, repairSave } from '../src/core/save.ts';
import { STAT_KEYS } from '../src/core/stats.ts';
import { isDamage } from '../src/core/combat/damage-type.ts';
import { builtInItemId, parseDeviceId } from '../src/core/ids.ts';

const ENV = {
  now: new Date('2026-12-07T12:00:00Z'),
  newDeviceId: () => parseDeviceId('d-tpl-test')!,
  newDeviceToken: () => 'test-device-token-0123456789abcd',
};

describe('starter templates registry', () => {
  test('defines one valid template for each of the 6 Common classes', () => {
    expect(STARTER_TEMPLATES).toHaveLength(6);
    expect(STARTER_TEMPLATES.map(t => t.job)).toEqual([...JOB_NAMES]);
    expect(new Set(STARTER_TEMPLATES.map(t => t.id)).size).toBe(6);

    for (const t of STARTER_TEMPLATES) {
      expect(starterTemplateById(t.id)).toBe(t);
      expect(starterTemplateByJob(t.job)).toBe(t);
      expect(t.role.trim().length).toBeGreaterThan(0);
      expect(t.summary.trim().length).toBeGreaterThan(0);
      expect(t.role).not.toMatch(/[—!;]/);
      expect(t.summary).not.toMatch(/[—!;]/);

      expect(isHunterFigureId(t.look.figure)).toBe(true);
      expect(HUNTER_COLORS).toContain(t.look.color);
      expect(isIconKey(t.look.emblem)).toBe(true);
      expect(iconDef(t.look.emblem).group).toBe('emblem');

      const expectedItems = t.id === 'tanker' ? 2 : 3;
      expect(t.items).toHaveLength(expectedItems);
      for (const item of t.items) {
        expect(BUILT_IN_ITEMS.has(item.defId)).toBe(true);
      }
      // Every starter template wears armor or a shield (non-Tankers get Hunter's Leather; Tanker wears Tower Shield).
      const hasArmorOrShield = t.items.some(i => i.type === 'armor');
      expect(hasArmorOrShield, `${t.job} wears armor or shield`).toBe(true);
      if (t.id !== 'tanker') {
        expect(t.items.some(i => i.defId === builtInItemId('hunters-leather')), `${t.job} wears Hunter's Leather`).toBe(true);
      }

      expect(t.skills.length).toBeGreaterThanOrEqual(1);
      for (const def of t.skills) {
        const sk = skillOf(def, RULES);
        expect(sk.type).toBe('active');
        if (sk.type === 'active') expect(sk.ability).not.toBeNull();
      }
      // Every starter template has an offensive action (equipped weapon, damaging skill, or Tanker melee strike).
      const hasOffense = t.items.some(i => i.type === 'weapon')
        || t.skills.some(d => {
          const sk = skillOf(d, RULES);
          return sk.type === 'active' && isDamage(sk.ability?.effect?.type);
        })
        || t.id === 'tanker';
      expect(hasOffense, `${t.job} has an offensive action`).toBe(true);

      const totalPts = STAT_KEYS.reduce((n, k) => n + (t.stats[k] ?? 0), 0);
      expect(totalPts).toBe(RULES.fight.creationPoints);
    }
    expect(starterTemplateById('unknown')).toBeNull();
    expect(starterTemplateByJob('Shadow Monarch')).toBeNull();
  });

  test('STAT_PLAIN_EFFECTS covers every stat in plain words without banned punctuation', () => {
    for (const k of STAT_KEYS) {
      const text = STAT_PLAIN_EFFECTS[k];
      expect(text.trim().length).toBeGreaterThan(0);
      expect(text).not.toMatch(/[—!;]/);
    }
  });

  test('starterStatPlan adapts when custom rules change creationPoints', () => {
    expect(starterStatPlan('Fighter', RULES)).toEqual({ str: 8, vit: 4 });
    const custom15 = { ...RULES, fight: { ...RULES.fight, creationPoints: 15 } };
    const plan15 = starterStatPlan('Assassin', custom15);
    expect(STAT_KEYS.reduce((n, k) => n + (plan15[k] ?? 0), 0)).toBe(15);
    expect((plan15.agi ?? 0) > (plan15.ins ?? 0)).toBe(true);

    const custom0 = { ...RULES, fight: { ...RULES.fight, creationPoints: 0 } };
    expect(starterStatPlan('Mage', custom0)).toEqual({});
  });

  test('rollHunterName picks deterministically from NPC_NAME_SEEDS and avoids repeating current', () => {
    const first = rollHunterName(0);
    expect(NPC_NAME_SEEDS).toContain(first);
    const second = rollHunterName(0, first);
    expect(NPC_NAME_SEEDS).toContain(second);
    expect(second).not.toBe(first);
    expect(NPC_NAME_SEEDS).toContain(rollHunterName(0.999));
    expect(NPC_NAME_SEEDS).toContain(rollHunterName(Number.NaN));
  });
});

describe('applyStarterTemplate (atomic first-hunter build)', () => {
  for (const tpl of STARTER_TEMPLATES) {
    test(`builds ${tpl.job} cleanly in one atomic step with stats, gear, skill, sprite, and full vitals`, () => {
      const base = freshSave(ENV, { onboarded: false });
      const next = applyStarterTemplate(base, { name: `Test ${tpl.job}`, templateId: tpl.id }, RULES);

      expect(next.hunters).toHaveLength(1);
      const h = next.hunters[0]!;
      expect(h.seed).toBeUndefined();
      expect(h.name).toBe(`Test ${tpl.job}`);
      expect(h.job).toBe(tpl.job);
      expect(h.jobDone).toBe(tpl.job);
      expect(activeClass(h)).toMatchObject({ kind: 'earned', name: tpl.job });
      expect(lockerView(h, { role: 'player', held: false, R: RULES, activeRegistryId: null }).tree?.buyableCap).toBe(12);
      expect(classPowers(h, RULES).actives).toHaveLength(1);
      expect(h.titles).toEqual([]);
      expect(h.titleId).toBeNull();
      expect(h.quests.every(q => q.kind === 'daily')).toBe(true);

      // Look applied
      expect(h.figure).toBe(tpl.look.figure);
      expect(h.color).toBe(tpl.look.color);
      expect(h.emblem).toBe(tpl.look.emblem);

      // Creation points confirmed
      expect(available(h, RULES)).toBe(0);
      expect(spentTotal(h)).toBe(RULES.fight.creationPoints);
      expect(h.pending).toEqual({});

      // Starter items + wearable auto-equipped
      expect(h.items).toHaveLength(tpl.items.length);
      const bag = bagOf(h, RULES);
      expect(bag.map(i => i.name)).toEqual(tpl.items.map(i => i.name));
      const wearableCount = tpl.items.filter(i => 'slot' in i).length;
      const equippedCount = Object.values(h.equipped).filter(Boolean).length;
      expect(equippedCount).toBe(wearableCount);
      if (tpl.id !== 'tanker') expect(h.equipped.chest).toBeTruthy();

      // Active starter skill(s)
      expect(h.skills).toHaveLength(tpl.skills.length);
      expect(h.skills.map(s => s.name)).toEqual(tpl.skills.map(s => s.name));
      for (const s of h.skills) {
        expect(s.type).toBe('active');
        if (s.type === 'active') expect(s.ability).not.toBeNull();
      }

      // Vitals refilled to derived maxes
      const sh = hunterSheet(h, RULES).sheet;
      expect(hpOf(h.life, sh.hpMax)).toBe(sh.hpMax);
      expect(h.mana).toBe(sh.manaMax);
      expect(h.fatigue).toBe(0);

      // Unique ids and round-trip survival through save repair
      const ids = [...h.items.map(i => i.id), ...h.skills.map(s => s.id)];
      expect(new Set(ids).size).toBe(ids.length);
      expect(next.seq).toBeGreaterThan(base.seq);

      const repaired = repairSave(JSON.parse(JSON.stringify(next)), ENV);
      expect(repaired.hunters[0]!.name).toBe(h.name);
      expect(repaired.hunters[0]!.items).toHaveLength(tpl.items.length);
      expect(repaired.hunters[0]!.skills).toHaveLength(tpl.skills.length);
      expect(repaired.hunters[0]!.figure).toBe(tpl.look.figure);
    });
  }

  test('supports custom look and stat overrides while sanitizing invalid look values', () => {
    const base = freshSave(ENV, { onboarded: false });
    const next = applyStarterTemplate(base, {
      name: 'Kira Custom',
      templateId: 'assassin',
      look: { figure: 'hunter-huntsman', color: '#59e6a8', emblem: 'crown' },
      stats: { agi: 6, str: 6 },
    }, RULES);
    const h = next.hunters[0]!;
    expect(h.figure).toBe('hunter-huntsman');
    expect(h.color).toBe('#59e6a8');
    expect(h.emblem).toBe('crown');
    expect(h.stats.agi).toBe(16);
    expect(h.stats.str).toBe(16);
    expect(available(h, RULES)).toBe(0);
  });

  test('returns save unchanged when no seed hunter exists', () => {
    const base = freshSave(ENV, { onboarded: true });
    const built = applyStarterTemplate(base, { name: 'First', templateId: 'fighter' }, RULES);
    const again = applyStarterTemplate(built, { name: 'Overwrite Attempt', templateId: 'mage' }, RULES);
    expect(again).toBe(built);
    expect(again.hunters[0]!.name).toBe('First');
    expect(again.hunters[0]!.job).toBe('Fighter');
  });
});

describe('applyScratchHunter (parity kit + custom allocation)', () => {
  test('builds a classed scratch hunter with custom points, look, and class starter kit', () => {
    const base = freshSave(ENV, { onboarded: false });
    const next = applyScratchHunter(base, {
      name: 'Sora Scratch',
      job: 'Ranger',
      stats: { agi: 7, vit: 5 },
      look: { figure: 'hunter-assassin-female', color: '#ffc94d', emblem: 'flame' },
    }, RULES);
    const h = next.hunters[0]!;
    expect(h.seed).toBeUndefined();
    expect(h.name).toBe('Sora Scratch');
    expect(h.job).toBe('Ranger');
    expect(h.jobDone).toBe('Ranger');
    expect(activeClass(h)).toMatchObject({ kind: 'earned', name: 'Ranger' });
    expect(lockerView(h, { role: 'player', held: false, R: RULES, activeRegistryId: null }).tree?.className).toBe('Ranger');
    expect(classPowers(h, RULES).actives).toHaveLength(1);
    expect(h.stats.agi).toBe(17);
    expect(h.stats.vit).toBe(15);
    expect(available(h, RULES)).toBe(0);
    expect(h.figure).toBe('hunter-assassin-female');
    expect(h.color).toBe('#ffc94d');
    expect(h.emblem).toBe('flame');
    expect(bagOf(h, RULES).map(i => i.name)).toEqual(['Hunting Bow', "Hunter's Leather", 'Health Potion (E)']);
    expect(h.equipped.weapon).toBeTruthy();
    expect(h.equipped.chest).toBeTruthy();
    expect(h.skills.map(s => s.name)).toEqual(['Marked Shot']);
  });

  test('gives unclassed scratch hunter a neutral parity kit (Iron Dagger equipped + Health Potion) and keeps unspent points', () => {
    const base = freshSave(ENV, { onboarded: false });
    const next = applyScratchHunter(base, { name: 'No Class Yet' }, RULES);
    const h = next.hunters[0]!;
    expect(h.job).toBeNull();
    expect(h.jobDone).toBeNull();
    expect(activeClass(h)).toEqual({ kind: 'none' });
    expect(available(h, RULES)).toBe(RULES.fight.creationPoints);
    expect(bagOf(h, RULES).map(i => i.name)).toEqual(['Iron Dagger', 'Health Potion (E)']);
    expect(h.equipped.weapon).toBeTruthy();
    expect(h.skills).toEqual([]);
  });

  test('clamps over-budget or invalid scratch stat allocations safely', () => {
    const base = freshSave(ENV, { onboarded: false });
    const next = applyScratchHunter(base, {
      name: 'Clamped',
      stats: { str: 20, agi: -5, vit: Number.NaN },
    }, RULES);
    const h = next.hunters[0]!;
    expect(spentTotal(h)).toBe(RULES.fight.creationPoints);
    expect(h.stats.str).toBe(10 + RULES.fight.creationPoints);
    expect(h.stats.agi).toBe(10);
    expect(available(h, RULES)).toBe(0);
  });

  test('returns save unchanged when no seed hunter exists', () => {
    const base = freshSave(ENV, { onboarded: true });
    const first = applyScratchHunter(base, { name: 'Original', job: 'Mage' }, RULES);
    const second = applyScratchHunter(first, { name: 'Second', job: 'Tanker' }, RULES);
    expect(second).toBe(first);
  });
});

describe('previewStarterHunter and pure hunter-level builders', () => {
  test('previewStarterHunter computes derived sheet metrics differentiating builds without mutating saves', () => {
    const tanker = previewStarterHunter({ name: 'Tank', templateId: 'tanker' }, RULES);
    const assassin = previewStarterHunter({ name: 'Sin', templateId: 'assassin' }, RULES);
    const mage = previewStarterHunter({ name: 'Mage', templateId: 'mage' }, RULES);
    const scratch = previewStarterHunter({ name: 'Fresh', job: 'Fighter', stats: { str: 12 } }, RULES);

    expect(tanker.sheet.sheet.hpMax).toBeGreaterThan(assassin.sheet.sheet.hpMax);
    expect(assassin.sheet.sheet.speed).toBeGreaterThan(tanker.sheet.sheet.speed);
    expect(mage.sheet.sheet.manaMax).toBeGreaterThan(assassin.sheet.sheet.manaMax);
    expect(scratch.hunter.stats.str).toBe(22);
  });

  test('buildStarterHunter and buildScratchHunter work on freshly constructed hunters', () => {
    const base = freshSave(ENV, { onboarded: true });
    const created = makeHunter({ seq: base.seq, settings: base.settings }, 'Temp', RULES, ENV.now);
    const builtTpl = buildStarterHunter(created.hunter, created.seq, { name: 'Aria', templateId: 'healer' }, RULES);
    expect(builtTpl.hunter.job).toBe('Healer');
    expect(builtTpl.hunter.skills.map(s => s.name)).toEqual(['Mending Aura', 'Radiant Bolt']);
    expect(builtTpl.hunter.equipped.chest).toBeTruthy();
    expect(builtTpl.seq).toBeGreaterThan(created.seq);

    const builtScr = buildScratchHunter(created.hunter, created.seq, { name: 'Bram', job: 'Fighter', stats: { str: 4 } }, RULES);
    expect(builtScr.hunter.stats.str).toBe(14);
    expect(available(builtScr.hunter, RULES)).toBe(RULES.fight.creationPoints - 4);
  });

  test('starter templates awaken their Common class on day 1 with earned locker entry, 12-node tree, and signature active', () => {
    const base = freshSave(ENV, { onboarded: true });
    const created = makeHunter({ seq: base.seq, settings: base.settings }, 'Temp', RULES, ENV.now);
    const built = buildStarterHunter(created.hunter, created.seq, { name: 'Kael', templateId: 'fighter' }, RULES).hunter;
    expect(activeClass(built)).toMatchObject({ kind: 'earned', name: 'Fighter' });
    const vm = lockerView(built, { role: 'player', held: false, R: RULES, activeRegistryId: null });
    expect(vm.tree).not.toBeNull();
    expect(vm.tree?.buyableCap).toBe(12);
    expect(classPowers(built, RULES).actives).toHaveLength(1);
  });
});
