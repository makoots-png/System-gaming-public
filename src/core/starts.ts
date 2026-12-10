// starts.ts: one-tap starting templates for every maker on New (`startsOf(kind, R)`). Combines Neon's quick archetype
// drafts with shipped examples (`kit-examples.ts`, `RECIPE_ITEMS`, `BUILT_IN_BUNDLES`, `exampleMaps`, `exampleStories`,
// `GATE_TEMPLATES`, `npcTierPreset`). Every start builds its payload through the kind's own boundary parser so a form
// fills through the same path Edit uses (no second form filler). Lives at `src/core/starts.ts` alongside `pack.ts` and
// `library.ts` because it aggregates across all ten Workshop kinds without creating peer-directory import cycles.
// Pure: no DOM, no storage, no network.
import { abilityId } from './combat/ability-types.ts';
import type { Ability } from './combat/ability-types.ts';
import { statusKey } from './combat/effect-ops.ts';
import type { StatusDef } from './combat/effect-ops.ts';
import { parseStatusDef } from './combat/fight-parse.ts';
import { tiles } from './combat/space.ts';
import { tick } from './combat/timeline.ts';
import { exampleStories } from './empty-seat.ts';
import { parseFormula } from './formula.ts';
import type { Formula } from './formula.ts';
import { GATE_TEMPLATES, parseGateBlueprint, shippedBlueprint } from './gates/templates.ts';
import type { GateBlueprintData } from './gates/templates.ts';
import { parseFeat } from './hunter/feats.ts';
import type { FeatDef } from './hunter/feats.ts';
import { newRewards, parseRewards, parseWords } from './rewards.ts';
import type { Rewards, SystemWords } from './rewards.ts';
import { RULES } from './rules.ts';
import type { Rules } from './rules.ts';
import { parseStory } from './story/story.ts';
import type { StoryTemplate } from './story/story.ts';
import { monsterAbility } from './registry/abilities.ts';
import { abilityOf } from './registry/ability-kinds.ts';
import { BUILT_IN_BUNDLES, MOMENT_WORDS } from './registry/bundles.ts';
import { RECIPE_ITEMS, itemOf, parseItem, piece } from './registry/items.ts';
import type { ItemTemplate } from './registry/items.ts';
import { exampleSkills, exampleStatuses } from './registry/kit-examples.ts';
import { exampleMaps, parseBattleMap } from './registry/maps.ts';
import type { BattleMap } from './registry/maps.ts';
import { parseMonster } from './registry/monsters.ts';
import type { MonsterTemplate } from './registry/monsters.ts';
import { newNpc, npcTierPreset, parseNpc } from './registry/npcs.ts';
import type { NpcTemplate } from './registry/npcs.ts';
import { parseSkill } from './registry/skills.ts';
import type { SkillTemplate } from './registry/skills.ts';
import { BUILT_IN_STATUSES } from './registry/statuses.ts';

/** Every Workshop kind that `startsOf` supplies starting templates for. */
export const START_KINDS = ['status', 'item', 'skill', 'monster', 'npc', 'bundle', 'map', 'feat', 'story', 'gate'] as const;
export type StartKind = (typeof START_KINDS)[number];

/** The parsed payload a reward bundle start fills into the bundle maker. */
export type BundleStart = {
  readonly name: string;
  readonly rewards: Rewards;
  readonly window: SystemWords | null;
};

/** The parsed payload each kind's `start.make()` returns, ready for that maker's `initial` path. */
export type StartPayload = {
  readonly status: StatusDef;
  readonly item: ItemTemplate;
  readonly skill: SkillTemplate;
  readonly monster: MonsterTemplate;
  readonly npc: NpcTemplate;
  readonly bundle: BundleStart;
  readonly map: BattleMap;
  readonly feat: FeatDef;
  readonly story: StoryTemplate;
  readonly gate: GateBlueprintData;
};

/**
 * One starting point in a maker's New strip. `group: 'quick'` shows as a one-tap chip on top;
 * `group: 'example'` shows in the companion shipped-example picker when a kind has many shipped entries.
 */
export type MakerStart<S = unknown> = {
  readonly key: string;
  readonly name: string;
  readonly line: string;
  readonly group: 'quick' | 'example';
  readonly category?: string;
  make(): S;
};

const dice = (count: number, sides: number): Formula => ({ kind: 'dice', count, sides });
const formula = (text: string, R: Rules): Formula => {
  const p = parseFormula(text, R);
  if ('error' in p) throw new Error(`A maker start formula failed to parse (${text}): ${p.error}`);
  return p.formula;
};
const rounds = (n: number, R: Rules) => tick(n * R.fight.round);
const must = <T>(value: T | null, label: string): T => {
  if (value === null) throw new Error(`A maker start was refused by its parser: ${label}`);
  return value;
};

const activeSkill = (name: string, desc: string, ability: Ability): SkillTemplate =>
  must(parseSkill({ name, level: 1, label: null, desc, type: 'active', ability }), `skill:${name}`);

const statusStarts = (R: Rules): MakerStart<StatusDef>[] => {
  const quick: MakerStart<StatusDef>[] = [
    {
      key: 'dot',
      name: 'Damage Over Time',
      line: 'Deals arcane damage to the bearer each round.',
      group: 'quick',
      make: () => must(parseStatusDef({
        label: 'Scorch',
        desc: 'Takes arcane damage every round.',
        color: '#ff4d5e',
        ops: [{ op: 'damage', type: 'arcane', when: 'turn', amount: [dice(1, 6), dice(2, 6), dice(3, 8), dice(4, 10), dice(5, 12), dice(7, 12)] }],
      }, R), 'status:dot'),
    },
    {
      key: 'slow',
      name: 'Slow',
      line: 'Cuts turn speed by 25% while active.',
      group: 'quick',
      make: () => must(parseStatusDef({
        label: 'Frostbind',
        desc: 'Moves and acts more slowly.',
        color: '#4dd8ff',
        ops: [{ op: 'speed', pct: -25 }],
      }, R), 'status:slow'),
    },
    {
      key: 'shield',
      name: 'Shield',
      line: 'Grants a damage-absorbing shield based on max HP.',
      group: 'quick',
      make: () => must(parseStatusDef({
        label: 'Aegis Ward',
        desc: 'Absorbs incoming damage with a barrier.',
        color: '#ffc94d',
        ops: [{ op: 'shield', amount: formula('10 + 0.1 * hpmax', R) }],
      }, R), 'status:shield'),
    },
    {
      key: 'enrage',
      name: 'Enrage',
      line: 'Raises damage dealt by 20% while taking 10% more damage.',
      group: 'quick',
      make: () => must(parseStatusDef({
        label: 'Frenzy',
        desc: 'Deals more damage while taking extra damage in return.',
        color: '#ff4d5e',
        ops: [
          { op: 'share', on: 'dealt', pct: 20 },
          { op: 'share', on: 'taken', pct: 10 },
        ],
      }, R), 'status:enrage'),
    },
  ];
  let shipped: Record<string, StatusDef> = {};
  try { shipped = exampleStatuses(R); } catch { /* kit examples require standard dice bounds: skipped under tighter house rules */ }
  const examples: MakerStart<StatusDef>[] = Object.entries(shipped).map(([key, def]) => ({
    key,
    name: def.label,
    line: def.desc || 'Shipped kit example status.',
    group: 'example',
    make: () => must(parseStatusDef(def, R, key), `status:${key}`),
  }));
  return [...quick, ...examples];
};

const itemStarts = (R: Rules): MakerStart<ItemTemplate>[] => {
  const chest = piece('medium', 'chest', R);
  const quick: MakerStart<ItemTemplate>[] = [
    {
      key: 'sword',
      name: 'Sword',
      line: 'One-handed melee weapon dealing 1d8 physical damage.',
      group: 'quick',
      make: () => must(parseItem({
        name: 'Forged Blade',
        rar: 'common',
        type: 'weapon',
        slot: 'weapon',
        dice: '1d8',
        attack: 'strike',
        desc: 'A balanced steel blade.',
      }), 'item:sword'),
    },
    {
      key: 'armor',
      name: 'Armor',
      line: 'Medium chest armor with standard defense and weight.',
      group: 'quick',
      make: () => must(parseItem({
        name: 'Reinforced Coat',
        rar: 'common',
        type: 'armor',
        slot: 'chest',
        kit: 'medium',
        weight: chest.weight,
        armor: chest.armor,
        resist: chest.resist,
        desc: 'Sturdy medium armor for the chest.',
      }), 'item:armor'),
    },
    {
      key: 'potion',
      name: 'Potion',
      line: 'Consumable tonic that heals the user for 2d6 HP.',
      group: 'quick',
      make: () => must(parseItem({
        name: 'Healing Draught',
        rar: 'common',
        type: 'consumable',
        effects: [{ op: 'heal', amount: dice(2, 6) }],
        desc: 'Restores HP when drunk.',
      }), 'item:potion'),
    },
    {
      key: 'relic',
      name: 'Relic',
      line: 'Rare ring accessory granting +2 Vitality while equipped.',
      group: 'quick',
      make: () => must(parseItem({
        name: 'Runed Band',
        rar: 'rare',
        type: 'accessory',
        slot: 'ring1',
        bonus: { vit: 2 },
        desc: 'An etched ring that bolsters its wearer.',
      }), 'item:relic'),
    },
  ];
  const examples: MakerStart<ItemTemplate>[] = RECIPE_ITEMS.map(seed => {
    const built = itemOf(R, seed);
    return {
      key: seed.defId,
      name: built.name,
      line: built.desc || `Shipped ${built.rar} ${built.type} recipe.`,
      group: 'example',
      make: () => must(parseItem(built), `item:${seed.defId}`),
    };
  });
  return [...quick, ...examples];
};

const skillStarts = (R: Rules): MakerStart<SkillTemplate>[] => {
  const quick: MakerStart<SkillTemplate>[] = [
    {
      key: 'strike',
      name: 'Strike',
      line: 'Melee weapon strike against one adjacent foe.',
      group: 'quick',
      make: () => activeSkill(
        'Power Strike',
        'Deliver a focused melee blow to a nearby foe.',
        abilityOf('strike', { id: abilityId('start-strike'), name: 'Power Strike', desc: 'Deliver a focused melee blow to a nearby foe.' }, R),
      ),
    },
    {
      key: 'area-blast',
      name: 'Area Blast',
      line: 'Ranged area spell hitting every foe in a 2-tile radius.',
      group: 'quick',
      make: () => activeSkill(
        'Arcane Burst',
        'Unleash a burst of arcane force across an area.',
        abilityOf('blast', { id: abilityId('start-blast'), name: 'Arcane Burst', desc: 'Unleash a burst of arcane force across an area.' }, R),
      ),
    },
    {
      key: 'heal',
      name: 'Heal',
      line: 'Support spell that restores HP to a wounded ally.',
      group: 'quick',
      make: () => activeSkill(
        'Mending Light',
        'Restore HP to a wounded ally.',
        abilityOf('support', {
          id: abilityId('start-heal'),
          name: 'Mending Light',
          desc: 'Restore HP to a wounded ally.',
          aim: 'ally',
          effect: { type: 'heal', by: 'rule', ticks: { scale: 'pre', gap: null, scalers: [] } },
        }, R),
      ),
    },
    {
      key: 'buff',
      name: 'Buff',
      line: 'Support skill that makes an ally Hasted for 2 rounds.',
      group: 'quick',
      make: () => activeSkill(
        'Battle Tempo',
        'Speed up an ally for 2 rounds.',
        abilityOf('support', {
          id: abilityId('start-buff'),
          name: 'Battle Tempo',
          desc: 'Speed up an ally for 2 rounds.',
          aim: 'ally',
          effect: null,
          ops: [{ op: 'applyStatus', key: statusKey('hasted'), def: BUILT_IN_STATUSES.hasted, duration: rounds(2, R) }],
        }, R),
      ),
    },
    {
      key: 'ward',
      name: 'Ward',
      line: 'Self-cast barrier that shields you from incoming damage.',
      group: 'quick',
      make: () => activeSkill(
        'Iron Ward',
        'Raise a protective shield around yourself.',
        abilityOf('support', {
          id: abilityId('start-ward'),
          name: 'Iron Ward',
          desc: 'Raise a protective shield around yourself.',
          aim: 'self',
          shape: { kind: 'self' },
          range: tiles(0),
        }, R),
      ),
    },
  ];
  let shipped: SkillTemplate[] = [];
  try { shipped = exampleSkills(R); } catch { /* kit examples require standard dice bounds: skipped under tighter house rules */ }
  const examples: MakerStart<SkillTemplate>[] = shipped.map((sk, idx) => ({
    key: `ex-${idx}-${sk.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    name: sk.name,
    line: sk.desc || `Shipped ${sk.type} example skill.`,
    group: 'example',
    make: () => must(parseSkill(sk), `skill:${sk.name}`),
  }));
  return [...quick, ...examples];
};

const monsterStarts = (R: Rules): MakerStart<MonsterTemplate>[] => [
  {
    key: 'swarm',
    name: 'Swarm',
    line: 'Fast, low-HP pack skirmisher meant to fight in groups.',
    group: 'quick',
    make: () => must(parseMonster({
      name: 'Pack Crawler',
      rank: 'E',
      type: 'Beast',
      archetype: 'skirmisher',
      kind: 'normal',
      tweak: { hp: 0.7, traits: ['fast', 'frail'] },
      abilities: [],
      notes: ['Fights in groups and rushes isolated targets.'],
      extractable: true,
      desc: 'A quick pack hunter that relies on numbers.',
      statuses: [],
      loot: { gold: 0, items: [] },
    }), 'monster:swarm'),
  },
  {
    key: 'brute',
    name: 'Brute',
    line: 'Heavy frontliner with high armor and durability.',
    group: 'quick',
    make: () => must(parseMonster({
      name: 'Ironclad Brute',
      rank: 'E',
      type: 'Humanoid',
      archetype: 'brute',
      kind: 'normal',
      tweak: { traits: ['armored', 'tough'] },
      abilities: [],
      notes: ['Holds narrow choke points and trades heavy blows.'],
      extractable: true,
      desc: 'A broad-shouldered bruiser built to absorb front-line hits.',
      statuses: [],
      loot: { gold: 0, items: [] },
    }), 'monster:brute'),
  },
  {
    key: 'skirmisher',
    name: 'Skirmisher',
    line: 'Agile flanker that strikes fast from the sides.',
    group: 'quick',
    make: () => must(parseMonster({
      name: 'Dusk Stalker',
      rank: 'E',
      type: 'Beast',
      archetype: 'skirmisher',
      kind: 'normal',
      tweak: { traits: ['fast'] },
      abilities: [],
      notes: ['Flanks back-line hunters and retreats when cornered.'],
      extractable: true,
      desc: 'A swift ambush predator that strikes from the flanks.',
      statuses: [],
      loot: { gold: 0, items: [] },
    }), 'monster:skirmisher'),
  },
  {
    key: 'caster',
    name: 'Caster',
    line: 'Warded back-line spellcaster with a ranged hex.',
    group: 'quick',
    make: () => must(parseMonster({
      name: 'Rift Weaver',
      rank: 'E',
      type: 'Spirit',
      archetype: 'caster',
      kind: 'normal',
      tweak: { traits: ['warded'] },
      abilities: [monsterAbility({ kind: 'curse', name: 'Rift Bolt', feet: 30, type: 'arcane' }, R)],
      notes: ['Stays at range behind tougher allies.'],
      extractable: true,
      desc: 'A dungeon spellcaster that fires arcane bolts from safety.',
      statuses: [],
      loot: { gold: 0, items: [] },
    }), 'monster:caster'),
  },
  {
    key: 'boss',
    name: 'Boss',
    line: '2x2 boss guardian with high durability and an area slam.',
    group: 'quick',
    make: () => must(parseMonster({
      name: 'Gate Warden',
      rank: 'D',
      type: 'Construct',
      archetype: 'brute',
      kind: 'boss',
      foot: { w: 2, h: 2 },
      tweak: { traits: ['tough', 'armored'] },
      abilities: [monsterAbility({ kind: 'blast', name: 'Seismic Slam', feet: 10 }, R)],
      notes: ['Anchors the boss chamber and punishes clustered hunters.'],
      extractable: false,
      desc: 'A towering dungeon guardian that commands the final room.',
      statuses: [],
      loot: { gold: 0, items: [] },
    }), 'monster:boss'),
  },
];

const npcStarts = (R: Rules): MakerStart<NpcTemplate>[] => [
  {
    key: 'support',
    name: 'Support ally',
    line: 'Balanced ally hunter scaled to help without overshadowing the party.',
    group: 'quick',
    make: () => must(parseNpc(newNpc({
      name: 'Guild Scout',
      defaultSide: 'party',
      rank: 'E',
      archetype: 'skirmisher',
      ...npcTierPreset('support', R),
    }, R)), 'npc:support'),
  },
  {
    key: 'standard',
    name: 'Standard',
    line: 'Full-strength hunter NPC at standard tier.',
    group: 'quick',
    make: () => must(parseNpc(newNpc({
      name: 'Rival Vanguard',
      defaultSide: 'foe',
      rank: 'E',
      archetype: 'brute',
      ...npcTierPreset('standard', R),
    }, R)), 'npc:standard'),
  },
  {
    key: 'elite',
    name: 'Elite',
    line: 'Tough elite hunter NPC for a lieutenant or rival.',
    group: 'quick',
    make: () => must(parseNpc(newNpc({
      name: 'Strike Captain',
      defaultSide: 'foe',
      rank: 'D',
      archetype: 'skirmisher',
      ...npcTierPreset('elite', R),
    }, R)), 'npc:elite'),
  },
  {
    key: 'boss',
    name: 'Boss',
    line: 'Boss-tier hunter NPC built to anchor a major fight.',
    group: 'quick',
    make: () => must(parseNpc(newNpc({
      name: 'Guildmaster Rival',
      defaultSide: 'foe',
      rank: 'C',
      archetype: 'caster',
      ...npcTierPreset('boss', R),
    }, R)), 'npc:boss'),
  },
];

const bundleStarts = (R: Rules): MakerStart<BundleStart>[] => {
  const quick: MakerStart<BundleStart>[] = [
    {
      key: 'class-kit',
      name: 'Custom Class Kit',
      line: 'Placeholder job, one active starter skill, one passive skill, and a rank D title.',
      group: 'quick',
      make: () => {
        const starterActive = activeSkill(
          'Signature Strike',
          'Starter active attack for your custom class.',
          abilityOf('strike', { id: abilityId('class-kit-strike'), name: 'Signature Strike', desc: 'Starter active attack for your custom class.' }, R),
        );
        const starterPassive = must(parseSkill({
          name: 'Class Passive',
          level: 1,
          label: null,
          desc: 'Passive bonus for your custom class. Edit the stat bonus to fit.',
          type: 'passive',
          bonus: { str: 1 },
        }), 'bundle:class-kit-passive');
        const rewards = must(parseRewards({
          job: 'Custom Class',
          skills: [starterActive, starterPassive],
          title: {
            name: 'Class Initiate',
            desc: 'Earned upon unlocking this custom class.',
            bonus: { vit: 1, dis: 1 },
            band: 'D',
          },
        }), 'bundle:class-kit');
        const window = parseWords({
          title: 'CLASS AWAKENED',
          line: 'You unlocked a custom class with starter skills and a rank D title.',
        });
        return { name: 'Custom Class Kit', rewards, window };
      },
    },
  ];
  const examples: MakerStart<BundleStart>[] = BUILT_IN_BUNDLES.map(b => ({
    key: b.key,
    name: b.name,
    line: b.when,
    group: 'example',
    category: MOMENT_WORDS[b.moment],
    make: () => ({
      name: b.name,
      rewards: must(parseRewards(b.rewards), `bundle:${b.key}`),
      window: parseWords(b.window),
    }),
  }));
  return [...quick, ...examples];
};

const QUICK_MAP_COUNT = 4;
const mapStarts = (R: Rules): MakerStart<BattleMap>[] =>
  exampleMaps(R).map((e, i) => ({
    key: e.slug,
    name: e.map.name,
    line: `${e.rank} · ${e.map.w} by ${e.map.h} · ${e.summary}`,
    group: i < QUICK_MAP_COUNT ? 'quick' : 'example',
    make: () => must(parseBattleMap(e.map, R), `map:${e.slug}`),
  }));

const featStarts = (): MakerStart<FeatDef>[] => [
  {
    key: 'kill-goal',
    name: 'Kill Goal',
    line: 'Tracks defeating 10 beasts in combat.',
    group: 'quick',
    make: () => must(parseFeat({
      name: 'Beast Hunter',
      window: 'HUNTER OF BEASTS',
      desc: 'Defeat 10 beasts in battle.',
      show: { at: 'start' },
      rule: {
        on: 'kill',
        where: [{ field: 'type', op: '=', value: 'Beast' }],
        measure: { of: 'facts' },
        within: 'ever',
        reach: 10,
        also: [],
      },
      rewards: { ...newRewards(), xp: 100, points: 1 },
    }), 'feat:kill-goal'),
  },
  {
    key: 'gate-clear',
    name: 'Gate Clear',
    line: 'Tracks clearing 3 gates with your party or solo.',
    group: 'quick',
    make: () => must(parseFeat({
      name: 'Gate Runner',
      window: 'GATE RUNNER',
      desc: 'Clear 3 gates.',
      show: { at: 'start' },
      rule: {
        on: 'gate',
        where: [],
        measure: { of: 'facts' },
        within: 'ever',
        reach: 3,
        also: [],
      },
      rewards: { ...newRewards(), xp: 150, points: 1 },
    }), 'feat:gate-clear'),
  },
  {
    key: 'roleplay',
    name: 'Roleplay',
    line: 'Tracks 3 GM roleplay awards given at the table.',
    group: 'quick',
    make: () => must(parseFeat({
      name: 'Table Favorite',
      window: 'THE SYSTEM TOOK NOTE',
      desc: 'Receive 3 roleplay awards from the GM.',
      show: { at: 'count', n: 1 },
      rule: {
        on: 'given',
        where: [],
        measure: { of: 'facts' },
        within: 'ever',
        reach: 3,
        also: [],
      },
      rewards: {
        ...newRewards(),
        points: 1,
        title: {
          name: 'Noted by the System',
          desc: 'Recognized for strong roleplay at the table.',
          bonus: { pre: 1 },
        },
      },
    }), 'feat:roleplay'),
  },
];

const storyStarts = (R: Rules): MakerStart<StoryTemplate>[] =>
  exampleStories(R).map(e => ({
    key: e.key,
    name: e.story.name,
    line: e.story.when || 'Shipped multi-chapter story.',
    group: 'quick',
    make: () => must(parseStory(e.story), `story:${e.key}`),
  }));

const QUICK_GATE_COUNT = 4;
const gateStarts = (): MakerStart<GateBlueprintData>[] =>
  GATE_TEMPLATES.map((tpl, i) => ({
    key: tpl.slug,
    name: tpl.name,
    line: `${tpl.rank}-rank ${tpl.type} gate. ${tpl.notes}`,
    group: i < QUICK_GATE_COUNT ? 'quick' : 'example',
    make: () => must(parseGateBlueprint(shippedBlueprint(tpl)), `gate:${tpl.slug}`),
  }));

const BUILDERS: { readonly [K in StartKind]: (R: Rules) => readonly MakerStart<StartPayload[K]>[] } = {
  status: statusStarts,
  item: itemStarts,
  skill: skillStarts,
  monster: monsterStarts,
  npc: npcStarts,
  bundle: bundleStarts,
  map: mapStarts,
  feat: featStarts,
  story: storyStarts,
  gate: gateStarts,
};

/**
 * Returns every one-tap starting template for maker `kind` under `R`.
 * Every entry's `make()` runs through its kind's boundary parser and never returns null.
 */
export function startsOf<K extends StartKind>(kind: K, R: Rules = RULES): readonly MakerStart<StartPayload[K]>[] {
  return BUILDERS[kind](R);
}
