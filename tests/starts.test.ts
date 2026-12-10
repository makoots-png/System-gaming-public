// Tests for src/core/starts.ts: every maker start across all 10 kinds builds cleanly through its kind's
// boundary parser, round-trips unchanged, fits size limits, and covers all shipped examples and Neon's archetype chips.
import { describe, expect, test } from 'bun:test';
import { RULES, rulesOf } from '../src/core/rules.ts';
import { parseOverrides } from '../src/core/overrides.ts';
import { parseStatusDef } from '../src/core/combat/fight-parse.ts';
import { GATE_TEMPLATES, parseGateBlueprint } from '../src/core/gates/templates.ts';
import { parseFeat } from '../src/core/hunter/feats.ts';
import { exampleStories } from '../src/core/empty-seat.ts';
import { parseRewards, parseWords } from '../src/core/rewards.ts';
import { BUILT_IN_BUNDLES } from '../src/core/registry/bundles.ts';
import { RECIPE_ITEMS, parseItem } from '../src/core/registry/items.ts';
import { titleLine } from '../src/core/registry/item-budget.ts';
import { exampleSkills, exampleStatuses } from '../src/core/registry/kit-examples.ts';
import { exampleMaps, parseBattleMap } from '../src/core/registry/maps.ts';
import { parseMonster } from '../src/core/registry/monsters.ts';
import { npcPresetOf, parseNpc } from '../src/core/registry/npcs.ts';
import { parseSkill } from '../src/core/registry/skills.ts';
import { START_KINDS, startsOf } from '../src/core/starts.ts';
import { withinSize } from '../src/core/size.ts';
import { parseStory } from '../src/core/story/story.ts';

const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (
  x && typeof x === 'object' && !Array.isArray(x)
    ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
    : x
));

describe('startsOf', () => {
  test('every kind has non-empty starts with unique keys, names, and lines', () => {
    for (const kind of START_KINDS) {
      const list = startsOf(kind, RULES);
      expect(list.length, kind).toBeGreaterThan(0);
      const keys = new Set<string>();
      for (const s of list) {
        expect(s.key.trim().length, `${kind}:${s.key}`).toBeGreaterThan(0);
        expect(s.name.trim().length, `${kind}:${s.key}`).toBeGreaterThan(0);
        expect(s.line.trim().length, `${kind}:${s.key}`).toBeGreaterThan(0);
        expect(keys.has(s.key), `duplicate key ${kind}:${s.key}`).toBe(false);
        keys.add(s.key);
      }
      expect(list.some(s => s.group === 'quick'), `${kind} has at least one quick chip`).toBe(true);
    }
  });

  test('every status start parses cleanly through parseStatusDef and fits THING_MAX', () => {
    const list = startsOf('status', RULES);
    const quickNames = list.filter(s => s.group === 'quick').map(s => s.name);
    expect(quickNames).toEqual(['Damage Over Time', 'Slow', 'Shield', 'Enrage']);
    expect(list.length).toBe(4 + Object.keys(exampleStatuses(RULES)).length);
    for (const s of list) {
      const made = s.make();
      const reparsed = parseStatusDef(made, RULES, s.key);
      expect(reparsed, `status:${s.key}`).not.toBeNull();
      expect(canon(reparsed), `status:${s.key} idempotent`).toBe(canon(made));
      expect(withinSize('status', made), `status:${s.key} size`).toBe(true);
    }
  });

  test('every item start parses cleanly through parseItem and includes presets and recipes', () => {
    const list = startsOf('item', RULES);
    expect(list.filter(s => s.group === 'quick').map(s => s.name)).toEqual(['Sword', 'Armor', 'Potion', 'Relic']);
    expect(list.length).toBe(4 + RECIPE_ITEMS.length);
    for (const s of list) {
      const made = s.make();
      const reparsed = parseItem(made);
      expect(reparsed, `item:${s.key}`).not.toBeNull();
      expect(canon(reparsed), `item:${s.key} idempotent`).toBe(canon(made));
      expect(withinSize('item', made), `item:${s.key} size`).toBe(true);
    }
  });

  test('every skill start parses cleanly through parseSkill and includes Neon chips and kit examples', () => {
    const list = startsOf('skill', RULES);
    expect(list.filter(s => s.group === 'quick').map(s => s.name)).toEqual(['Strike', 'Area Blast', 'Heal', 'Buff', 'Ward']);
    expect(list.length).toBe(5 + exampleSkills(RULES).length);
    for (const s of list) {
      const made = s.make();
      const reparsed = parseSkill(made);
      expect(reparsed, `skill:${s.key}`).not.toBeNull();
      expect(canon(reparsed), `skill:${s.key} idempotent`).toBe(canon(made));
      if (made.type === 'active' && made.ability) expect(withinSize('ability', made.ability), `skill:${s.key} size`).toBe(true);
      if (made.type === 'passive' && made.worn) expect(withinSize('status', made.worn), `skill:${s.key} worn size`).toBe(true);
    }
  });

  test('every monster start parses cleanly through parseMonster and includes all 5 archetype chips', () => {
    const list = startsOf('monster', RULES);
    expect(list.map(s => s.name)).toEqual(['Swarm', 'Brute', 'Skirmisher', 'Caster', 'Boss']);
    for (const s of list) {
      const made = s.make();
      const reparsed = parseMonster(made);
      expect(canon(reparsed), `monster:${s.key} idempotent`).toBe(canon(made));
    }
    const boss = list.find(s => s.key === 'boss')!.make();
    expect(boss.kind).toBe('boss');
    expect(boss.foot).toEqual({ w: 2, h: 2 });
  });

  test('every NPC start parses cleanly through parseNpc and matches its tier preset', () => {
    const list = startsOf('npc', RULES);
    expect(list.map(s => s.name)).toEqual(['Support ally', 'Standard', 'Elite', 'Boss']);
    for (const s of list) {
      const made = s.make();
      const reparsed = parseNpc(made);
      expect(reparsed, `npc:${s.key}`).not.toBeNull();
      expect(canon(reparsed), `npc:${s.key} idempotent`).toBe(canon(made));
      expect(String(npcPresetOf(made, RULES)), `npc:${s.key} preset`).toBe(s.key);
    }
  });

  test('bundle starts include Custom Class Kit (job, active skill, passive skill, rank D title) and all roleplay bundles', () => {
    const list = startsOf('bundle', RULES);
    expect(list.filter(s => s.group === 'quick').map(s => s.name)).toEqual(['Custom Class Kit']);
    expect(list.length).toBe(1 + BUILT_IN_BUNDLES.length);
    const kit = list[0]!.make();
    expect(kit.name).toBe('Custom Class Kit');
    expect(kit.rewards.job).toBe('Custom Class');
    expect(kit.rewards.skills.length).toBe(2);
    expect(kit.rewards.skills.filter(k => k.type === 'active').length).toBe(1);
    expect(kit.rewards.skills.filter(k => k.type === 'passive').length).toBe(1);
    expect(kit.rewards.title?.band).toBe('D');
    expect(titleLine(kit.rewards.title!, RULES).over).toBe(false);
    for (const s of list) {
      const made = s.make();
      expect(made.name.trim().length, `bundle:${s.key}`).toBeGreaterThan(0);
      const reparsed = parseRewards(made.rewards);
      expect(reparsed, `bundle:${s.key} rewards`).not.toBeNull();
      expect(canon(reparsed), `bundle:${s.key} idempotent`).toBe(canon(made.rewards));
      if (made.window) expect(parseWords(made.window), `bundle:${s.key} window`).toEqual(made.window);
    }
  });

  test('every map start parses cleanly through parseBattleMap, has four quick chips, and covers all shipped exampleMaps', () => {
    const list = startsOf('map', RULES);
    const total = exampleMaps(RULES).length;
    expect(list.length).toBe(total);
    expect(list.filter(s => s.group === 'quick').length).toBe(4);
    expect(list.filter(s => s.group === 'example').length).toBe(total - 4);
    for (const s of list) {
      const made = s.make();
      const reparsed = parseBattleMap(made, RULES);
      expect(reparsed, `map:${s.key}`).not.toBeNull();
      expect(canon(reparsed), `map:${s.key} idempotent`).toBe(canon(made));
    }
  });

  test('every feat start parses cleanly through parseFeat and includes Kill Goal, Gate Clear, Roleplay', () => {
    const list = startsOf('feat', RULES);
    expect(list.map(s => s.name)).toEqual(['Kill Goal', 'Gate Clear', 'Roleplay']);
    for (const s of list) {
      const made = s.make();
      const reparsed = parseFeat(made);
      expect(reparsed, `feat:${s.key}`).not.toBeNull();
      expect(canon(reparsed), `feat:${s.key} idempotent`).toBe(canon(made));
    }
  });

  test('every story start parses cleanly through parseStory and covers all exampleStories', () => {
    const list = startsOf('story', RULES);
    expect(list.length).toBe(exampleStories(RULES).length);
    for (const s of list) {
      const made = s.make();
      const reparsed = parseStory(made);
      expect(reparsed, `story:${s.key}`).not.toBeNull();
      expect(canon(reparsed), `story:${s.key} idempotent`).toBe(canon(made));
    }
  });

  test('every gate start parses cleanly through parseGateBlueprint and covers all GATE_TEMPLATES', () => {
    const list = startsOf('gate', RULES);
    expect(list.length).toBe(GATE_TEMPLATES.length);
    for (const s of list) {
      const made = s.make();
      const reparsed = parseGateBlueprint(made);
      expect(reparsed, `gate:${s.key}`).not.toBeNull();
      expect(canon(reparsed), `gate:${s.key} idempotent`).toBe(canon(made));
    }
  });

  test('overridden house rules: valid overrides build every start cleanly, and a parser refusal throws a clear error', () => {
    const { overrides, refused } = parseOverrides({
      xpPerLevel: 50,
      pointsPerLevel: 4,
      rest: { hp: 0.5, mana: 0.5, perGate: 3 },
      fight: { difficulty: { default: 7 }, creationPoints: 18 },
    });
    expect(refused).toEqual([]);
    const customR = rulesOf(overrides);
    for (const kind of START_KINDS) {
      for (const s of startsOf(kind, customR)) {
        expect(() => s.make(), `${kind}:${s.key} under overridden rules`).not.toThrow();
      }
    }
    // Real valid house-rule override (dice.maxSides: 4) where kit examples and d6..d12 drafts exceed the cap:
    // startsOf still returns cleanly without crashing New, valid starts (Slow/Shield/Enrage) still work,
    // and refused drafts throw cleanly so maker.js shows shell.error
    const tightDiceOv = parseOverrides({ dice: { maxSides: 4 } });
    expect(tightDiceOv.refused).toEqual([]);
    const tightDiceR = rulesOf(tightDiceOv.overrides);
    for (const kind of START_KINDS) {
      expect(() => startsOf(kind, tightDiceR), `startsOf(${kind}) under dice.maxSides=4`).not.toThrow();
    }
    const statusList = startsOf('status', tightDiceR);
    expect(statusList.find(s => s.key === 'slow')!.make().label).toBe('Frostbind');
    expect(() => statusList.find(s => s.key === 'dot')!.make()).toThrow(/refused by its parser/);
  });
});
