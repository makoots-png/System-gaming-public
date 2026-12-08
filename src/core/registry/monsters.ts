// monsters.ts: the built-in bestiary, one typed table, and the sheet a monster has from its rank, archetype, kind and
// tweak. To add a monster: add a row to SEEDS and run `bun run test` (tests/monsters.test.ts checks every row). The GM's
// own monsters live in the save (`monsters`). A seed's XP and abilities are made from the (possibly GM-overridden) rules
// each time it is listed. The `Monster` type lives here; save.ts re-exports it.
// `parseMonster` is the one reader of a monster from outside data: the save, a pack and the bestiary editor. A fight's
// rows of one are `monsterRows` (src/core/combat/rows.ts); `lootOf` is what a fight's defeated monsters dropped.
import { RANKS, RULES } from '../rules.ts';
import type { Rank, Rules } from '../rules.ts';
import { STAT_KEYS } from '../stats.ts';
import type { StatKey } from '../stats.ts';
import { ARCHETYPES, monsterSheet, NO_TWEAK } from '../hunter/derive.ts';
import type { Archetype, DeriveRules, MonsterKind, MonsterTrait, Sheet, Tweak } from '../hunter/derive.ts';
import type { Ability } from '../combat/ability-types.ts';
import type { Foot } from '../combat/space.ts';
import { seedId } from '../ids.ts';
import type { MonsterId } from '../ids.ts';
import { isStatusKey } from '../combat/effect-ops.ts';
import { parseAbility } from '../combat/fight-parse.ts';
import { MAX_ABILITIES } from '../combat/fight-types.ts';
import { isStateChip } from '../hunter/chips.ts';
import { ITEM_BOUNDS } from './items.ts';
import { parseItemGrant } from './item-book.ts';
import type { ItemGrant } from './item-book.ts';
import { monsterAbility } from './abilities.ts';
import type { MonsterSpec } from './abilities.ts';
import type { BuiltInStatus } from './statuses.ts';
import { oneOf } from '../one-of.ts';
import { isIconKey } from './icons.ts';
import type { IconKey } from './icons.ts';
import { figureCanRecolor, figureFitsFootprint, isSpritePngId } from './sprites/figure-sheet.ts';
import type { SpritePngId } from './sprites/figure-sheet.ts';
import { isMonsterFigureColor } from './sprites/palettes.ts';
import { extractableOf } from './monster-types.ts';
import { isMythicScriptId, PLAIN } from './mythics.ts';
import type { MythicScriptId } from './mythics.ts';

/**
 * A status a monster starts a fight with. `rounds: null` lasts until removed. Its def is the rules' for its key. `stacks`
 * (2 to `RULES.fight.kit.stackCap`; absent, 1) is the count a stacking one starts at, cut to its def's cap ("Starts with 3 Pain").
 */
export type StartStatus = { key: string; rounds: number | null; stacks?: number };
/** What a monster drops. Kept and read only: the end of a fight does not offer it yet. */
export type Loot = { gold: number; items: ItemGrant[] };
/**
 * How a monster differs from its rank, archetype and kind: `hp` multiplies its max HP, `stats` adds points to named stats,
 * and each of `traits` changes its body by its rule (`RULES.fight.traits`; absent, none). A seed row names a trait where
 * its words ask for one ("slow", "armoured"), so its body comes from rules and not from a hand-set factor.
 */
export type MonsterTweak = { hp?: number; dealt?: number; stats?: Partial<Record<StatKey, number>>; traits?: MonsterTrait[] };
/**
 * A monster the GM keeps. Its body is a hunter of its rank's first level built 2:1 by its `archetype`, times its `kind`'s
 * factors, with its `tweak` (src/core/hunter/derive.ts `monsterSheet`). In a fight it attacks with its archetype's attack
 * and its own `abilities`; `notes` are what its text says that no ability does, drawn as text.
 */
export type Monster = {
  id: MonsterId; name: string; rank: Rank; type: string; archetype: Archetype; kind: MonsterKind; tweak: MonsterTweak;
  abilities: Ability[]; notes: string[];
  /** Its XP as the GM typed it; absent, the rule's for its rank and kind (`monsterXp`), so a change of the XP table reaches it. */
  xp?: number;
  /** The picture a GM picked, any key of the registry; absent, the default (icon-defaults.ts `monsterIcon`: its type's, else its archetype's). */
  icon?: IconKey;
  /** The PNG map figure picked by the GM, or `'icon'` to force the SVG disc; absent means Auto (seed/icon/type order). */
  figure?: SpritePngId | 'icon';
  /** The accent color hex from `MONSTER_FIGURE_COLORS` when the figure supports recoloring; absent means its default ramp. */
  figureColor?: string;
  /** Tile footprint on the map (whole numbers 1 to 4; absent means 1x1). */
  foot?: Foot;
  extractable: boolean; desc: string; statuses: StartStatus[]; loot: Loot;
  /**
   * The fight a mythic plays (registry/mythics.ts), on a mythic only; a mythic read or made without one plays `plain`
   * (`parseMonster`, `statBlock`). Read it with `monsterScript`.
   */
  script?: MythicScriptId;
  /** Added by the bestiary on the monster's first defeat. */
  auto?: boolean;
  /** Made by a gate's spawn for a rank the bestiary had no monster of (gates.js); not one of the GM's own (spawn.ts). */
  placeholder?: true;
  /** Kept out of random gate spawns (`spawn.ts` `spawnPool`, `solo.ts`); placed only by authored gates and stories. */
  scripted?: true;
};
/** A monster as the GM keeps it, before it has an id. */
export type MonsterTemplate = Omit<Monster, 'id'>;
/** A monster made from its rank (no id until it is saved). */
export type StatBlock = MonsterTemplate & { id: string | null };

export const ARCHETYPE_LIST = Object.keys(ARCHETYPES) as Archetype[];
export const MONSTER_KINDS = Object.keys(RULES.fight.kinds) as MonsterKind[];
/** Every trait, in the order a monster keeps them and the maker shows them. */
export const MONSTER_TRAITS = Object.keys(RULES.fight.traits) as MonsterTrait[];
/** Each trait's name on a screen. */
export const TRAIT_LABEL: { readonly [T in MonsterTrait]: string } = {
  frail: 'Frail (low HP)', tough: 'Tough (high HP)', slow: 'Slow (low speed)', fast: 'Fast (high speed)', armored: 'Armored (high armor)', warded: 'Warded (high resist)',
};

/**
 * How a seed differs from its rank, archetype and kind: its tweak, a factor on its XP, whether a Necromancer may extract
 * it (its type's unless it says; never a mythic), the statuses it starts a fight with, and whether random gate spawns
 * skip it (`scripted`). A mythic names its script.
 */
export type SeedTweak = MonsterTweak & { xp?: number; extractable?: boolean; statuses?: readonly StartStatus[]; foot?: Foot; scripted?: true; script?: never };
/** A row of the bestiary of kind `K`, whose tweak is `T`. */
type SeedRow<K extends MonsterKind, T extends object> = readonly [
  slug: string, name: string, rank: Rank, type: string, archetype: Archetype, kind: K, tweak: T,
  abilities: readonly MonsterSpec[], notes: readonly string[], desc: string,
];
/** One row of the bestiary. The slug makes its id (`seed:<slug>`). A mythic's row names its script, so one that names none does not compile. */
export type MonsterSeed = SeedRow<Exclude<MonsterKind, 'mythic'>, SeedTweak> | SeedRow<'mythic', Omit<SeedTweak, 'script'> & { readonly script: MythicScriptId }>;

// The old seeds restated by docs/agent-handoff/rw/m2-plan.md section 3.2. The archetype is the largest of the old
// Strength (brute), Dexterity (skirmisher) and Intelligence (caster), a tie a brute; the kind is the old boss or elite
// mark. An old initiative of N is Instinct 4N (the opening bonus is a quarter of Instinct's points); the old AC, attack and
// damage are the archetype's and kind's now. A line of text that is an ability is a `MonsterSpec` (abilities.ts says how
// each reads), every other line a note. Two or three attacks a turn are one heavy strike; a summons stays a note.
const status = (s: BuiltInStatus, rounds?: number) => (rounds === undefined ? { status: s } : { status: s, rounds });
const regenerating: readonly StartStatus[] = [{ key: 'regenerating' satisfies BuiltInStatus, rounds: null }];

export const SEEDS: readonly MonsterSeed[] = [
  ['goblin', 'Goblin', 'E', 'Humanoid', 'skirmisher', 'normal', {}, [],
    ['Nimble Escape: slips out of melee easily', 'Pack Tactics: advantage when an ally is adjacent'],
    'Green-skinned scavengers with rusted knives. They come in large groups in low-rank gates.'],
  ['goblin-shaman', 'Goblin Shaman', 'E', 'Humanoid', 'caster', 'normal', { hp: 0.7 }, [{ kind: 'curse', name: 'Hex Bolt', feet: 30 }],
    ['Rally: allies within 6 tiles gain +1 Accuracy'],
    'A goblin that casts curses.'],
  ['giant-centipede', 'Giant Centipede', 'E', 'Insect', 'skirmisher', 'normal', { hp: 1.2, stats: { ins: 4 } },
    [{ kind: 'curse', name: 'Venom Bite', feet: 5, applies: status('poisoned') }],
    ['Swarm: appears in groups of 6+', 'Lives in the Penalty Zone'],
    'A large centipede. Many of them live in the Penalty Zone.'],
  ['tunnel-rat', 'Tunnel Rat', 'E', 'Beast', 'brute', 'normal', { hp: 0.75, traits: ['fast'] },
    [{ kind: 'strike', name: 'Gnaw', feet: 5, applies: status('bleeding', 1) }],
    ['Scurries through tight culverts and tries to swarm isolated hunters.'],
    'A dog-sized sewer rat with yellowed teeth. It strikes fast and leaves ragged bites.'],
  ['mire-stalker', 'Mire Stalker', 'E', 'Insect', 'brute', 'normal', { hp: 0.95, stats: { ins: 4 } },
    [{ kind: 'strike', name: 'Acid Mandible', feet: 5, applies: status('poisoned', 1) }],
    ['Waits along wet stone walls and ambushes the first hunter within reach.'],
    'A pale cave mantis with hooked mandibles that drip green venom.'],
  ['hollow-thrall', 'Hollow Thrall', 'E', 'Undead', 'brute', 'normal', { hp: 1.05, traits: ['slow'] },
    [{ kind: 'strike', name: 'Grave Clutch', feet: 5, applies: status('slowed', 1) }],
    ['Advances without flinching and drags targets down with a cold grip.'],
    'A shambling corpse bound by faint dungeon mana. Its stiff fingers slow anyone it catches.'],
  ['ash-wisp', 'Ash Wisp', 'E', 'Spirit', 'caster', 'normal', { hp: 0.65 },
    [{ kind: 'curse', name: 'Ember Spark', feet: 30, type: 'arcane', applies: status('burning', 1) }],
    ['Hovers behind melee foes and lobs sparks that set cloth and leather ablaze.'],
    'A drifting knot of pale embers and cold smoke found in damp vaults and tunnels.'],
  ['rustbone-sentinel', 'Rustbone Sentinel', 'E', 'Undead', 'brute', 'normal', { hp: 0.9, traits: ['armored'] },
    [{ kind: 'shield', name: 'Bone Guard' }],
    ['Holds narrow doorways and raises a battered shield to absorb front-line hits.'],
    'A skeletal guard in pitted iron mail. It shields itself before trading heavy swings.'],
  ['chitin-ravager', 'Chitin Ravager', 'E', 'Insect', 'brute', 'elite', { hp: 0.85, traits: ['armored'] },
    [{ kind: 'strike', name: 'Crushing Pincer', heavy: true, applies: status('prone', 1) }],
    ['Armored shell blunts light weapons. Its heavy pincer slam knocks hunters off their feet.'],
    'A thick-shelled burrow beetle the size of a cart. It leads smaller insects through low-rank gates.'],
  ['broodmother-centipede', 'Broodmother Centipede', 'E', 'Insect', 'brute', 'boss', { hp: 0.52, stats: { str: -10, ins: 4 } },
    [{ kind: 'strike', name: 'Venom Fang', feet: 10, applies: status('poisoned', 1) },
      { kind: 'blast', name: 'Acid Spray', feet: 20, type: 'arcane', applies: status('poisoned', 1) }],
    ['Coils around its clutch and sprays acid across clustered hunters.'],
    'A massive segmented centipede that rules damp E-rank burrows. Its fangs reach two tiles and its spit poisons a crowd.'],
  ['crypt-warden', 'Crypt Warden', 'E', 'Undead', 'brute', 'boss', { hp: 0.56, stats: { str: -8 }, traits: ['slow'] },
    [{ kind: 'strike', name: 'Tomb Cleave', heavy: true },
      { kind: 'curse', name: 'Dread Toll', feet: 30, applies: status('frightened', 1) },
      { kind: 'shield', name: 'Iron Bulwark' }],
    ['Marches steadily across the crypt, guarding its tomb with a heavy greatsword and a chilling bell toll.'],
    'An armored undead captain that watches over sunken E-rank crypts. It rattles nerves from afar before cleaving close.'],
  ['sump-troll', 'Sump Troll', 'E', 'Giant', 'brute', 'boss', { hp: 0.62, stats: { str: -8 }, traits: ['slow'], foot: { w: 2, h: 2 } },
    [{ kind: 'strike', name: 'Mire Smash', heavy: true, applies: status('prone', 1) },
      { kind: 'shot', name: 'Rubble Hurl', feet: 40, type: 'physical' }],
    ['Takes up a 2x2 space on the map. Throws concrete chunks at distant hunters and slams anyone who closes in.'],
    'A hunched, moss-caked troll that nests in flooded drainage gates. Slow to turn, but heavy enough to knock a fighter flat.'],
  // The Ledger (Mission 1) scripted E-rank cannery monsters (docs/gm/ledger.md): Brine Dock Skirmish and Packing Floor.
  ['brine-goblin-scrapper', 'Brine Goblin Scrapper', 'E', 'Humanoid', 'brute', 'normal', { hp: 0.55, stats: { str: -6 }, scripted: true }, [],
    ['Fights in close groups on the cannery docks and packing floor.'],
    'A small goblin brawler from the Tidewall cannery docks.'],
  ['harpoon-skirmisher', 'Harpoon Skirmisher', 'E', 'Humanoid', 'skirmisher', 'normal', { hp: 0.5, scripted: true },
    [{ kind: 'shot', name: 'Barbed Harpoon', feet: 40, applies: status('slowed', 1) }],
    ['Keeps back at range and slows targets with its harpoon.'],
    'A ranged goblin fighter armed with a barbed harpoon.'],
  ['packing-brute', 'Packing Brute', 'E', 'Humanoid', 'brute', 'normal', { hp: 0.9, stats: { str: -8 }, traits: ['slow'], scripted: true },
    [{ kind: 'strike', name: 'Packing Slam', heavy: true }],
    ['Slow on its feet, but hits hard in close quarters.'],
    'A heavy melee fighter found on the cannery packing floor.'],
  ['bone-shaman', 'Bone Shaman', 'E', 'Humanoid', 'caster', 'normal', { hp: 0.45, stats: { pow: -6 }, scripted: true },
    [{ kind: 'curse', name: 'Bone Hex', feet: 30, applies: status('frightened', 1) }],
    ['Casts curses from the back line while melee goblins hold the front.'],
    'A shaman that casts curses from behind the pack.'],
  ['ledger-goblin-chief', 'Goblin Chief', 'E', 'Humanoid', 'brute', 'boss', { hp: 0.28, stats: { str: -18, ins: 4 }, scripted: true },
    [{ kind: 'strike', name: 'Heavy Cleave', heavy: true }],
    ['Leads the packing floor pack. Uses a heavy melee cleave.'],
    'The goblin boss leading the pack on the cannery packing floor.'],
  ['goblin-chief', 'Goblin Chief (Empty Seat)', 'E', 'Humanoid', 'brute', 'normal', { scripted: true },
    [{ kind: 'strike', name: 'Cleaver Swing', heavy: true }],
    ['Pack Leader: rallies nearby goblins and backs away from one empty tile beside the party',
      'Counting Fingers: as it dies, it points at each hunter and then at an empty space beside them'],
    'A broad-shouldered goblin carrying a notched iron cleaver. It keeps glancing past the party toward an empty space.'],
  ['usher', 'Usher', 'E', 'Humanoid', 'brute', 'normal', { scripted: true },
    [{ kind: 'strike', name: 'Seat Grip', feet: 5, applies: status('restrained', 1) }],
    ['Wall-Colored Coat: blends into dry stone until the lamps go out',
      'Clipped Speech: speaks short fragments of an unknown language while moving to empty a chair'],
    'A tall figure in a gray coat the color of dry stone. It grabs hunters by the shoulders to force them back into a seat.'],
  ['head-usher', 'Head Usher', 'E', 'Humanoid', 'brute', 'boss', { hp: 0.38, stats: { str: -16, ins: 4 }, scripted: true },
    [{ kind: 'strike', name: 'Iron Grasp', feet: 5, applies: status('restrained', 2) }, { kind: 'strike', name: 'Gavel Blow', heavy: true }],
    ['Measured Step: moves with rehearsed timing and never raises its voice',
      'Empty Chair: when it falls, the extra chair is pushed back and the hall doors open'],
    'The tallest figure in the stone hall, wearing a coat the color of the walls. It holds a hunter still before bringing down a heavy blow.'],
  // Strength and Dexterity tie at 16: a brute.
  ['steel-fanged-lycan', 'Steel-fanged Lycan', 'D', 'Beast', 'brute', 'normal', { stats: { ins: 8 } },
    [{ kind: 'strike', name: 'Pounce', feet: 10, applies: status('prone', 1) }],
    ['Steel Fangs: bites ignore 2 Armor', 'Howl: allies gain advantage on their next attack'],
    'A werewolf with steel fangs.'],
  ['hobgoblin', 'Hobgoblin', 'D', 'Humanoid', 'brute', 'normal', { hp: 1.2 }, [{ kind: 'shield', name: 'Shield Wall' }],
    ['Formation Strike: deals +2d6 extra damage once per round when an ally is adjacent to the target'],
    'Goblin soldiers in iron armor.'],
  ['lizardman', 'Lizardman', 'D', 'Humanoid', 'brute', 'normal', { stats: { ins: 4 } }, [{ kind: 'strike', name: 'Spear Reach', feet: 10 }],
    ['Hold Breath: amphibious'],
    'Spear-wielding reptilian warriors of flooded gates.'],
  ['kasaka', 'Kasaka', 'D', 'Beast', 'brute', 'boss', { hp: 0.9 },
    [{ kind: 'curse', name: 'Blue Venom Fangs', feet: 5, applies: status('poisoned') }, { kind: 'curse', name: 'Serpentine Coil', feet: 5, applies: status('restrained') }],
    ['Venom Fang: drops the Kasaka fang'],
    'A blue-scaled snake. Its venom fangs sell for a lot of gold.'],
  ['stone-golem', 'Stone Golem', 'C', 'Construct', 'brute', 'normal', { hp: 1.5, stats: { ins: -12 } }, [],
    ['Immutable Form: immune to poison and psychic', 'Slam: pushes target 10 ft', 'Slow: speed 20 ft'],
    'Hulking animated rock.'],
  ['ice-elf', 'Ice Elf', 'C', 'Humanoid', 'skirmisher', 'normal', { hp: 0.8, stats: { ins: 8 } },
    [{ kind: 'shot', name: 'Frost Arrow', feet: 120, applies: status('slowed', 1) }, { kind: 'strike', name: 'Flurry', heavy: true }],
    ['Ice Veil: resistance to cold'],
    'Pale archers of the frozen gate.'],
  ['high-orc', 'High Orc', 'C', 'Humanoid', 'brute', 'normal', { hp: 1.2, stats: { ins: -4 } }, [{ kind: 'curse', name: 'War Cry', applies: status('frightened') }],
    ['Rage: +4 damage, resistance to physical when under half HP'],
    'Orc warlords with greataxes.'],
  ['cerberus', 'Cerberus', 'C', 'Beast', 'brute', 'boss', { hp: 1.1, stats: { ins: 8 } },
    [{ kind: 'strike', name: 'Three Heads', heavy: true }, { kind: 'blast', name: 'Hellfire Breath', feet: 30 }],
    ['Hounds of the Gate: calls 1d4 hellhounds at half HP'],
    'Triple-headed guardian of the double dungeon.'],
  ['red-gate-ice-bear', 'Red Gate Ice Bear', 'B', 'Beast', 'brute', 'normal', { hp: 1.3, stats: { ins: -4 } },
    [{ kind: 'strike', name: 'Frost Maul', applies: status('slowed', 1) }, { kind: 'blast', name: 'Blizzard Roar', feet: 20 }],
    ['Thick Hide: resistance to cold'],
    'Huge bears that live in the snow of red gates.'],
  ['demon-knight', 'Demon Knight', 'B', 'Demon', 'brute', 'normal', { stats: { ins: 4 } },
    [{ kind: 'curse', name: 'Dread Presence', applies: status('frightened') }, { kind: 'shield', name: 'Parry' }],
    ['Hellforged Blade: ignores resistance to fire'],
    'A knight in black plate who serves the demon lords.'],
  ['gate-troll', 'Gate Troll', 'B', 'Giant', 'brute', 'normal', { hp: 1.2, stats: { ins: -8 }, statuses: regenerating, foot: { w: 2, h: 2 } },
    [{ kind: 'strike', name: 'Rend', heavy: true }, { kind: 'shot', name: 'Boulder Throw', feet: 60, type: 'physical' }],
    ['Regeneration: 10 HP per round unless hit by fire'],
    'Regenerating brutes found deep in B-rank dungeons.'],
  ['vulcan', 'Vulcan', 'B', 'Demon', 'brute', 'boss', { hp: 0.9 },
    [{ kind: 'strike', name: 'Flame Whip', feet: 15, applies: status('burning') }, { kind: 'blast', name: 'Inferno', feet: 30, leaves: { name: 'Burning ground', rounds: 2, status: 'burning' } }],
    ['Cinder Aura: deals 1d10 fire damage to adjacent foes (1 tile) each round'],
    'A demon lord of the volcanic gate who fights with fire.'],
  ['igris', 'Igris the Bloodred', 'A', 'Undead', 'brute', 'boss', { hp: 0.9, stats: { ins: 12 }, xp: 1.2, extractable: true },
    [{ kind: 'strike', name: 'Crimson Slash', heavy: true }],
    ['Knight Order: allies gain +2 to hit while Igris stands', 'Unyielding Loyalty: reaction, survive lethal damage at 1 HP once', 'Extractable: makes a strong shadow'],
    'An undead knight in red armor who guards the Demon Castle.'],
  ['giant', 'Giant', 'A', 'Giant', 'brute', 'normal', { hp: 1.3, stats: { ins: -16 }, foot: { w: 2, h: 2 } },
    [{ kind: 'blast', name: 'Earthshaker', feet: 20, type: 'physical', applies: status('prone', 1) }, { kind: 'shot', name: 'Hurl Boulder', feet: 120 }],
    ['Towering: strikes against smaller targets have advantage'],
    'Colossal humanoids that guard A-rank vaults.'],
  ['ant-soldier', 'Ant Soldier', 'A', 'Insect', 'brute', 'normal', { hp: 0.8, stats: { ins: 12 } }, [],
    ['Mandible Shear: expanded crit range', 'Carapace: resistance to piercing', 'Hive Mind: coordinates turns with nearby ants'],
    'Chitinous soldiers of the ant nest.'],
  ['ant-royal-guard', 'Ant Royal Guard', 'A', 'Insect', 'brute', 'elite', { hp: 1, stats: { ins: 12 } }, [{ kind: 'strike', name: 'Scythe Arms', heavy: true }],
    ['Sacrifice: redirects an attack aimed at the king to itself'],
    'Elite bodyguards of the ant king.'],
  ['ashen-drake', 'Ashen Drake', 'S', 'Dragon', 'brute', 'normal', { stats: { ins: 4 } }, [],
    ['Scale Hide: resistance to non-arcane damage', 'Flight: flies up to 12 tiles per round'],
    'Lesser dragons that stalk the outer halls of S-rank gates. Their heat scorches stone black.'],
  ['beru', 'Beru the Ant King', 'S', 'Insect', 'brute', 'boss', { hp: 0.8, stats: { ins: 8 }, xp: 1.25, statuses: regenerating },
    [{ kind: 'curse', name: 'Venom Mandibles', feet: 5, applies: status('paralyzed') }],
    ['Regeneration: 25 HP per round', 'Flight: flies up to 12 tiles per round', 'Ant King\'s Command: summons 1d6 Ant Soldiers', 'Extractable: legendary shadow'],
    'The king of the ant nest.'],
  ['kamish', 'Kamish', 'S', 'Dragon', 'brute', 'boss', { hp: 1.5, stats: { ins: 8 }, xp: 1.5, foot: { w: 3, h: 3 } },
    [{ kind: 'blast', name: 'Dragon Breath', feet: 90 }, { kind: 'curse', name: 'Frightful Presence', applies: status('frightened') },
      { kind: 'blast', name: 'Wing Gust', feet: 40, type: 'physical', applies: status('prone', 1) }],
    ['Flight: flies up to 24 tiles per round', 'Scale Armor: resistance to non-arcane damage'],
    'A dragon that burned half a continent.'],
  ['baran', 'Baran', 'S', 'Demon', 'brute', 'boss', { hp: 0.9, xp: 1.2 }, [{ kind: 'curse', name: 'Demon Monarch\'s Presence', applies: status('frightened') }],
    ['Ice Domain: 30 ft cold aura, 3d10 per round', 'Dark Command: calls 1d4 Demon Knights', 'Teleport: moves up to 6 tiles in an instant'],
    'Demon king of the frozen castle.'],
  // The mythics of design B.6, each playing its script (registry/mythics.ts). An ability of the draft's row that is one
  // of its script's moves is the script's and is not listed here.
  ['angel-of-the-last-trumpet', 'The Angel of the Last Trumpet', 'S', 'Celestial', 'caster', 'mythic', { script: 'angel-of-the-last-trumpet' },
    [{ kind: 'curse', name: 'Roll Up the Sky', feet: 120, applies: status('blinded') }, { kind: 'shield', name: 'Appointed Hour' }],
    ['It has held the trumpet to its lips since the beginning and waits for the word.'],
    'A figure whose feet stand on the earth and whose head is above the sky, with a great horn raised. When it blows, everything is over.'],
  ['zaratan-the-island-that-wakes', 'Zaratan, the Island That Wakes', 'S', 'Aquatic', 'brute', 'mythic', { script: 'zaratan-the-island-that-wakes' },
    // 20 ft, not 30, after Move + Action: with a free 3-tile walk before its bite, 30 ft let Zaratan root ranged hunters
    // from 9 tiles away on turn 1. At 20 ft (4 tiles + 3 stride = 7), ranged hunters keep their positioning (mythics.ts).
    [{ kind: 'strike', name: 'Jaws Like a Harbor', feet: 20, heavy: true, applies: status('restrained') }, { kind: 'shield', name: 'Shell of a Thousand Years' }],
    ['The fight takes place on its back, and it can dive.'],
    'A sea turtle so large that forests and ruins stand on its shell. Sailors land on it and light fires, and then it dives back into the sea.'],
  ['the-fourth-rider', 'The Fourth Rider', 'S', 'Spirit', 'skirmisher', 'mythic', { script: 'the-fourth-rider' },
    // 10 ft, not 20, after Move + Action: he walks and strikes on one beat, so a 20 ft reach let him strike a ranged hunter
    // from nearly anywhere. At 10 ft Rifthunter's solo row rose from 42% to 64% alone (registry/mythics.ts, the-fourth-rider).
    [{ kind: 'strike', name: 'Reaping Stroke', feet: 10, heavy: true }, { kind: 'shield', name: 'Not Yet' }],
    ['He comes for everyone in the end and has never been late.'],
    'A thin rider on a horse the color of a corpse. He does not hurry.'],
];

/**
 * A monster's XP: its rank's XP times its kind's factor (normal 1, elite 1.5, boss 3), each of its traits' (`xp` of
 * `RULES.fight.traits`) and its own, rounded.
 */
export const xpOf = (R: Pick<Rules, 'rankTable' | 'fight'>, rank: Rank, kind: MonsterKind, traits: readonly MonsterTrait[] = [], factor = 1): number =>
  Math.round(R.rankTable[rank].xp * R.fight.kinds[kind].xp * traits.reduce((p, t) => p * R.fight.traits[t].xp, 1) * factor);
/**
 * A monster's XP: the one typed, else the rule's (`xpOf`). Implicit audit 3, B1: the rule's XP was stored as a number when
 * the maker saved, so a change of the XP table reached no saved monster, and "follows the rule" was guessed by equality.
 */
export const monsterXp = (m: { readonly xp?: number; readonly rank: Rank; readonly kind: MonsterKind; readonly tweak: { readonly traits?: readonly MonsterTrait[] } }, R: Pick<Rules, 'rankTable' | 'fight'>): number =>
  m.xp ?? xpOf(R, m.rank, m.kind, m.tweak.traits);

/** A monster's tweak as its body reads it: an absent factor 1, absent stats none, absent traits none. */
export const tweakOfMonster = (t: { readonly hp?: number; readonly dealt?: number; readonly stats?: Partial<Readonly<Record<StatKey, number>>>; readonly traits?: readonly MonsterTrait[] }): Tweak =>
  ({ hp: t.hp ?? NO_TWEAK.hp, dealt: t.dealt ?? NO_TWEAK.dealt, stats: t.stats ?? NO_TWEAK.stats, traits: t.traits ?? NO_TWEAK.traits });

/** The script a monster plays: a mythic's own, `plain` when it names none; null for any other kind. */
export const monsterScript = (m: Pick<Monster, 'kind' | 'script'>): MythicScriptId | null => (m.kind === 'mythic' ? m.script ?? PLAIN : null);

/** A monster's sheet: its rank, archetype and kind through `derive`, with its tweak. */
export const monsterSheetOf = (m: Pick<Monster, 'rank' | 'archetype' | 'kind' | 'tweak'>, R: DeriveRules): Sheet =>
  monsterSheet(m.rank, m.archetype, m.kind, R, [], tweakOfMonster(m.tweak));

/** A new monster of `rank`, a brute and normal unless `o` says otherwise: no abilities of its own, its XP by the rule. */
export function statBlock(R: Rules, rank: Rank, o: { id?: string; name?: string; type?: string; archetype?: Archetype; kind?: MonsterKind } = {}): StatBlock {
  rank = (RANKS as readonly unknown[]).includes(rank) ? rank : 'E';
  const kind = o.kind ?? 'normal';
  return {
    id: o.id || null, name: o.name || (kind === 'boss' ? `${rank}-rank Boss` : kind === 'elite' ? `Elite ${rank}-rank Monster` : `${rank}-rank Monster`),
    rank, type: o.type || '', archetype: o.archetype ?? 'brute', kind, tweak: {}, abilities: [], notes: [], extractable: extractableOf(kind, o.type || '', null),
    desc: '', statuses: [], loot: { gold: 0, items: [] }, ...(kind === 'mythic' ? { script: PLAIN } : {}),
  };
}

/** The bestiary's seeds as monsters, their XP and abilities made under `R`. */
export function seedMonsters(R: Rules): Monster[] {
  return SEEDS.map(([slug, name, rank, type, archetype, kind, t, specs, notes, desc]) => ({
    id: seedId<'m'>(slug), name, rank, type, archetype, kind,
    tweak: { ...(t.hp === undefined ? {} : { hp: t.hp }), ...(t.stats === undefined ? {} : { stats: { ...t.stats } }), ...(t.traits === undefined ? {} : { traits: [...t.traits] }) },
    abilities: specs.map(s => monsterAbility(s, R)), notes: notes.slice(), xp: xpOf(R, rank, kind, t.traits, t.xp), extractable: extractableOf(kind, type, t.extractable ?? null), desc,
    statuses: (t.statuses ?? []).map(s => ({ ...s })), loot: { gold: 0, items: [] },
    ...(t.foot && (t.foot.w > 1 || t.foot.h > 1) ? { foot: { w: t.foot.w, h: t.foot.h } } : {}),
    ...(t.scripted ? { scripted: true as const } : {}),
    ...(kind === 'mythic' ? { script: t.script ?? PLAIN } : {}),
  }));
}

// ── the one parser ──
/**
 * The bounds of every monster the GM keeps. A fight row holds 12 abilities, one of them the archetype's attack; a note is
 * as long as an old ability's text. A tweak's HP factor is the fight's (above 0, at most 10).
 */
export const MONSTER_BOUNDS = {
  name: 60, type: 40, desc: 500, abilities: MAX_ABILITIES - 1, notes: 20, note: 500, stat: 999, hp: 10, xp: 1e9, statuses: 8, rounds: 999, gold: 1e9, lootItems: 20,
  /** Copies of one monster that join a fight in one add, or stand on one line of a gate's roster: a letter each, A to Z (rows.ts). */
  copies: 26,
} as const;
/** A count of copies a GM typed, as a whole number from 1 to `MONSTER_BOUNDS.copies` (1 for anything that is not a number). */
export const copiesOf = (v: unknown): number => whole(typeof v === 'string' && v.trim() !== '' ? Number(v) : v, 1, MONSTER_BOUNDS.copies, 1);
type Rec = Record<string, unknown>;
const isObj = (v: unknown): v is Rec => v !== null && typeof v === 'object' && !Array.isArray(v);
const whole = (v: unknown, lo: number, hi: number, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.trunc(v))) : d);
const text = (v: unknown, n: number): string => (typeof v === 'string' ? v.trim().slice(0, n) : '');

function tweakOf(v: unknown): MonsterTweak {
  const t = isObj(v) ? v : {};
  const hp = typeof t.hp === 'number' && Number.isFinite(t.hp) && t.hp > 0 ? Math.min(MONSTER_BOUNDS.hp, t.hp) : null;
  const dealt = typeof t.dealt === 'number' && Number.isFinite(t.dealt) && t.dealt > 0 && t.dealt !== 1 ? Math.min(MONSTER_BOUNDS.hp, t.dealt) : null;
  const raw = isObj(t.stats) ? t.stats : {}, stats: Partial<Record<StatKey, number>> = {};
  for (const k of STAT_KEYS) { const n = whole(Object.hasOwn(raw, k) ? raw[k] : 0, -MONSTER_BOUNDS.stat, MONSTER_BOUNDS.stat, 0); if (n) stats[k] = n; }
  const named = Array.isArray(t.traits) ? t.traits : [], traits = MONSTER_TRAITS.filter(k => named.includes(k));
  return { ...(hp === null ? {} : { hp }), ...(dealt === null ? {} : { dealt }), ...(Object.keys(stats).length ? { stats } : {}), ...(traits.length ? { traits } : {}) };
}

/**
 * A monster read from outside data, without its id, or null when it is not an object. Each field of the wrong type or
 * value takes the default a new monster has (a blank name is "Monster", a brute, normal); a number is cut to a whole one
 * inside `MONSTER_BOUNDS`. Extractable is never for a mythic, else the monster's own yes or no, else its type's (monster-types.ts `extractableOf`). A mythic keeps
 * the script it names when the registry holds it, else plays `plain`; any other kind has none. The tweak keeps an HP factor above 0 (at most 10), stat points from -999 to 999 that are
 * not 0, and the traits it names that `RULES.fight.traits` holds, each once, in `MONSTER_TRAITS`' order. Each ability
 * is read by the fight's ability reader with the shipped rules' limits, one it refuses dropped (at most 11). Notes are the non-blank lines of text, at most 20 of 500. A starting status is a status key (not a hunter's
 * state chip, each key once) with whole rounds 1 to 999 or null and a count of 1 to `kit.stackCap` (kept when above 1),
 * at most 8. Loot is gold and items read by `parseItemGrant`
 * (at most 20). `icon` is kept only when it is a key of the icon registry (an unknown one is dropped, the default shows). `foot` is kept when both `w` and `h` are whole numbers 1 to 4 and larger than 1x1 (dropped when 1x1 or malformed). `auto` (added on its first defeat), `placeholder` (made by a gate's spawn) and `scripted` (excluded from random gate spawns) are kept only when true.
 * Every other key is dropped.
 */
export function parseMonster(v: unknown): MonsterTemplate | null {
  if (!isObj(v)) return null;
  const B = MONSTER_BOUNDS;
  const loot = isObj(v.loot) ? v.loot : {}, kind = oneOf(v.kind, MONSTER_KINDS, 'normal');
  const out: MonsterTemplate = {
    name: text(v.name, B.name) || 'Monster', rank: oneOf(v.rank, RANKS, 'E'), type: text(v.type, B.type),
    archetype: oneOf(v.archetype, ARCHETYPE_LIST, 'brute'), kind, tweak: tweakOf(v.tweak),
    abilities: (Array.isArray(v.abilities) ? v.abilities : []).flatMap(a => parseAbility(a, RULES) ?? []).slice(0, B.abilities),
    notes: (Array.isArray(v.notes) ? v.notes : []).map(a => text(a, B.note)).filter(Boolean).slice(0, B.notes),
    // an XP that is not a number is the rule's (absent, `monsterXp`), a typed one kept inside its bound
    ...(typeof v.xp === 'number' && Number.isFinite(v.xp) ? { xp: whole(v.xp, 0, B.xp, 0) } : {}),
    extractable: extractableOf(kind, text(v.type, B.type), typeof v.extractable === 'boolean' ? v.extractable : null), desc: typeof v.desc === 'string' ? v.desc.slice(0, B.desc) : '',
    statuses: startStatuses(v.statuses),
    loot: { gold: whole(loot.gold, 0, B.gold, 0), items: (Array.isArray(loot.items) ? loot.items : []).flatMap(i => parseItemGrant(i) ?? []).slice(0, B.lootItems) },
  };
  if (isIconKey(v.icon)) out.icon = v.icon;
  const foot = footOf(v.foot);
  if (foot) out.foot = foot;
  if (v.figure === 'icon') {
    out.figure = 'icon';
  } else if (isSpritePngId(v.figure) && figureFitsFootprint(v.figure, foot)) {
    out.figure = v.figure;
  }
  if (
    isMonsterFigureColor(v.figureColor) &&
    out.figure !== 'icon' &&
    (!out.figure || figureCanRecolor(out.figure))
  ) {
    out.figureColor = v.figureColor;
  }
  if (kind === 'mythic') out.script = isMythicScriptId(v.script) ? v.script : PLAIN;
  if (v.auto === true) out.auto = true;
  if (v.placeholder === true) out.placeholder = true;
  if (v.scripted === true) out.scripted = true;
  return out;
}
function footOf(v: unknown): Foot | undefined {
  if (!isObj(v)) return undefined;
  const w = v.w, h = v.h;
  if (typeof w !== 'number' || typeof h !== 'number' || !Number.isInteger(w) || !Number.isInteger(h)) return undefined;
  if (w < 1 || w > 4 || h < 1 || h > 4 || (w === 1 && h === 1)) return undefined;
  return { w, h };
}
function startStatuses(v: unknown): StartStatus[] {
  const out: StartStatus[] = [];
  for (const raw of Array.isArray(v) ? v : []) {
    if (out.length >= MONSTER_BOUNDS.statuses) break;
    if (!isObj(raw) || !isStatusKey(raw.key) || isStateChip(raw.key) || out.some(s => s.key === raw.key)) continue;
    const stacks = whole(raw.stacks, 1, RULES.fight.kit.stackCap, 1);
    out.push({ key: raw.key, rounds: raw.rounds === null ? null : whole(raw.rounds, 1, MONSTER_BOUNDS.rounds, 1), ...(stacks > 1 ? { stacks } : {}) });
  }
  return out;
}

/**
 * What the defeated monsters of a fight dropped, together: their gold summed, and their items, references to one def
 * stacked by `defId` (at most `ITEM_BOUNDS.qty` a stack); an ad hoc item stays its own line. Nothing is given here: the
 * GM picks who gets it.
 */
export function lootOf(drops: readonly Loot[]): Loot {
  const items: Loot['items'] = [];
  for (const it of drops.flatMap(d => d.items)) {
    const at = it.kind === 'ref' ? items.findIndex(x => x.kind === 'ref' && x.defId === it.defId) : -1;
    const have = at >= 0 ? items[at]! : null;
    if (have) items[at] = { ...have, qty: Math.min(ITEM_BOUNDS.qty, have.qty + it.qty) }; else items.push(it);
  }
  return { gold: drops.reduce((n, d) => Math.min(MONSTER_BOUNDS.gold, n + d.gold), 0), items };
}
