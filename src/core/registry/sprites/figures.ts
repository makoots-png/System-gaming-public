// figures.ts: hand-curated sprite figure tables and joined upstream + original lookups (Fable review-5 ruling (a)).
// Pure core module (no DOM, no fs, no module-level let). Edited by people, never overwritten by sprite generators.
import type { ClassName } from '../jobs.ts';
import type { MonsterType } from '../monster-types.ts';
import {
  PNG_HUNTER_DOCS,
  PNG_HUNTER_WARDROBE,
  PNG_UPSTREAM_ENEMY_DOCS,
  PNG_UPSTREAM_ENEMY_IDS,
  type PngHunterWardrobeId,
  type PngUpstreamEnemyDocId,
} from './png-manifest.ts';
import {
  PNG_ORIGINAL_DOCS,
  PNG_ORIGINAL_IDS,
  type PngOriginalDocId,
} from './png-original.ts';
import type { SpritePngDoc } from './types.ts';

export {
  PNG_HUNTER_DOCS,
  PNG_HUNTER_WARDROBE,
  PNG_UPSTREAM_ENEMY_DOCS,
  PNG_UPSTREAM_ENEMY_IDS,
  PNG_ORIGINAL_DOCS,
  PNG_ORIGINAL_IDS,
};
export type { PngHunterWardrobeId, PngUpstreamEnemyDocId, PngOriginalDocId };

/** All 44 PNG-backed enemy body documents (7 upstream + 37 original). */
export const PNG_ENEMY_DOCS: readonly SpritePngDoc[] = [...PNG_UPSTREAM_ENEMY_DOCS, ...PNG_ORIGINAL_DOCS];

/** All 52 PNG-backed sprite documents (8 hunters + 44 enemies). */
export const PNG_SPRITE_DOCS: readonly SpritePngDoc[] = [...PNG_HUNTER_DOCS, ...PNG_ENEMY_DOCS];

/** Lookup map from PNG sprite document id to document manifest entry. */
export const PNG_SPRITE_BY_ID: Readonly<Record<string, SpritePngDoc>> = Object.fromEntries(
  PNG_SPRITE_DOCS.map(doc => [doc.id, doc]),
);

/** All 44 PNG-backed enemy document ids (7 upstream + 37 original). */
export const PNG_ENEMY_IDS = [...PNG_UPSTREAM_ENEMY_IDS, ...PNG_ORIGINAL_IDS] as const;

/** One enemy document id from the PNG-backed set (upstream or original). */
export type PngEnemyDocId = (typeof PNG_ENEMY_IDS)[number];

/** Default 1x1 hunter body document for every built-in class (all 36 classes in jobs.ts). */
export const PNG_CLASS_DEFAULTS: Readonly<Record<ClassName, PngHunterWardrobeId>> = {
  // Common (6)
  Fighter: 'hunter-shocktrooper',
  Assassin: 'hunter-assassin',
  Mage: 'hunter-adept',
  Tanker: 'hunter-shocktrooper',
  Healer: 'hunter-adept-female',
  Ranger: 'hunter-huntsman',
  // Rare (12)
  Berserker: 'hunter-shocktrooper',
  Runeknight: 'hunter-shocktrooper',
  Nightblade: 'hunter-assassin',
  Duelist: 'hunter-assassin-female',
  Pyromancer: 'hunter-adept',
  Artificer: 'hunter-adept-female',
  Brambleguard: 'hunter-shocktrooper',
  Bastion: 'hunter-shocktrooper',
  Cleric: 'hunter-adept-female',
  Oracle: 'hunter-necromancer-female',
  Sniper: 'hunter-huntsman',
  Strider: 'hunter-huntsman',
  // Epic (8)
  Chronokeeper: 'hunter-necromancer',
  Grimreaper: 'hunter-necromancer',
  Stormcaller: 'hunter-adept',
  Seraph: 'hunter-adept-female',
  Voidstalker: 'hunter-assassin-female',
  Ironclad: 'hunter-shocktrooper',
  Packlord: 'hunter-huntsman',
  Soulforger: 'hunter-necromancer-female',
  // Mythic (10)
  Hemomancer: 'hunter-necromancer-female',
  Necromancer: 'hunter-necromancer',
  Starforger: 'hunter-adept',
  Bladefiend: 'hunter-assassin',
  Dreadnought: 'hunter-shocktrooper',
  Usurper: 'hunter-assassin-female',
  Dawnbringer: 'hunter-shocktrooper',
  Rifthunter: 'hunter-huntsman',
  Nullweaver: 'hunter-necromancer',
  Godfist: 'hunter-shocktrooper',
};

/** Bestiary seed slug to PNG enemy document id, or `icon` when no figure is locked yet (all 43 SEEDS). */
export const PNG_SEED_TABLE: Readonly<Record<string, PngEnemyDocId | 'icon'>> = {
  goblin: 'enemy-goblin',
  'goblin-shaman': 'enemy-gob-shaman',
  'giant-centipede': 'enemy-centipede',
  'tunnel-rat': 'enemy-tunnel-rat',
  'mire-stalker': 'enemy-mire-stalk',
  'hollow-thrall': 'enemy-thrall',
  'ash-wisp': 'enemy-ash-wisp',
  'rustbone-sentinel': 'enemy-rustbone',
  'chitin-ravager': 'enemy-chitin-rav',
  'broodmother-centipede': 'enemy-broodmother',
  'crypt-warden': 'enemy-crypt-ward',
  'sump-troll': 'enemy-giant',
  'brine-goblin-scrapper': 'enemy-brine-gob',
  'harpoon-skirmisher': 'enemy-gob-harpoon',
  'packing-brute': 'enemy-pack-brute',
  'bone-shaman': 'enemy-bone-shaman',
  'ledger-goblin-chief': 'enemy-gob-chief',
  'goblin-chief': 'enemy-empty-chief',
  usher: 'enemy-flayed-ghost',
  'head-usher': 'enemy-head-usher',
  'steel-fanged-lycan': 'enemy-lycan',
  hobgoblin: 'enemy-hobgoblin',
  lizardman: 'enemy-lizardman',
  kasaka: 'enemy-kasaka',
  'stone-golem': 'enemy-golem',
  'ice-elf': 'enemy-ice-elf',
  'high-orc': 'enemy-high-orc',
  cerberus: 'enemy-cerberus',
  'red-gate-ice-bear': 'enemy-ice-bear',
  'demon-knight': 'enemy-demon-knight',
  'gate-troll': 'enemy-gate-troll',
  vulcan: 'enemy-vulcan',
  igris: 'enemy-igris',
  giant: 'enemy-vault-giant',
  'ant-soldier': 'enemy-ant-soldier',
  'ant-royal-guard': 'enemy-ant-guard',
  'ashen-drake': 'enemy-ashen-drake',
  beru: 'enemy-beru',
  kamish: 'enemy-kamish',
  baran: 'enemy-baran',
  'angel-of-the-last-trumpet': 'enemy-last-angel',
  'zaratan-the-island-that-wakes': 'enemy-zaratan',
  'the-fourth-rider': 'enemy-fourth-rider',
};

/** Generic MonsterType fallback table (1x1 PNG enemy docs or `icon` per Fable r18 #7 / Rule 19). */
export const PNG_TYPE_TABLE: Readonly<Record<MonsterType, PngEnemyDocId | 'icon'>> = {
  beast: 'icon',
  undead: 'enemy-igris',
  insect: 'enemy-beru',
  construct: 'icon',
  demon: 'enemy-demon-knight',
  spirit: 'enemy-nightgaunt',
  humanoid: 'icon',
  dragon: 'icon',
  giant: 'icon',
  plant: 'icon',
  elemental: 'icon',
  fey: 'icon',
  aquatic: 'icon',
  aberration: 'enemy-flayed-ghost',
  ooze: 'icon',
  celestial: 'icon',
};
