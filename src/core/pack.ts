// pack.ts: a pack, the GM's custom content as it leaves one phone and arrives on another. `packOf` makes one from a
// save (everything, one kind or one entry, with the statuses its entries name), `parsePack` reads one from outside
// data through each kind's parser, and `mergePack` merges one into a save with Add (keep both) or Replace (same key or
// name). Where an entry names a status is each kind's walk in `STATUS_REFS` (status-refs.ts): `packOf` lists the
// statuses with it and `mergePack` renames them with it. Pure: the code a pack travels as (compression, base64url) is
// src/edge/pack-code.ts.
// A new kind of custom content gets its list in `Pack`, `PACK_KINDS`, `PACK_WORDS` and `PACK_CAP`, its walk in
// `STATUS_REFS`, its line in `packOf`, `parsePack` and `mergePack`, and a case in tests/pack.test.ts.
import { FEAT_BOUNDS, parseFeat } from './hunter/feats.ts';
import type { FeatDef } from './hunter/feats.ts';
import { newFeatKey, saveFeat } from './library.ts';
import { isRefused } from './save-step.ts';
import { parseFeatKey } from './ids.ts';
import { freeStatusKey, isStatusKey } from './combat/effect-ops.ts';
import type { StatusDef, StatusKey } from './combat/effect-ops.ts';
import { battleMap, bundle, feat, item, monster, namedIn, npc, packGate, rekeyed, rewards as statusRewards, skill, statusDef, story } from './status-refs.ts';
import type { Walk } from './status-refs.ts';
import { parseStatusDef } from './combat/fight-parse.ts';
import { isStateChip } from './hunter/chips.ts';
import { parseItemDef } from './registry/item-book.ts';
import type { ItemDefData } from './registry/item-book.ts';
import { DEFAULT_SHOP_IDS, ITEM_BOUNDS } from './registry/items.ts';
import { catalogOfItemDefId, customItemDefId, isBuiltInItemId, isCustomItemDefId, parseItemDefId, saveId, seedId, seedSlugOf } from './ids.ts';
import type { ItemDefId, MapId, MonsterId, NpcId } from './ids.ts';
import * as ITEM_REFS from './item-refs.ts';
import { SHOP_MAX, withShop } from './hunter/inventory.ts';
import { roomRulesFits } from './hunter/build.ts';
import { dailiesFollow } from './hunter/quests.ts';
import { canonicalOverrides, eachChange, parseOverrides, sameVal } from './overrides.ts';
import { ruleChangesOf } from './rule-sheet.ts';
import type { RuleChange } from './rule-sheet.ts';
import { parsePackGate } from './gates/templates.ts';
import type { GateBlueprint, GateBlueprintData, PackGate, PackGateMonster, PackGateNpc, PackPlaces, PackSeedOrIdxRef } from './gates/templates.ts';
import { stripPresetState } from './gates/preset.ts';
import { GATE_BOUNDS } from './gates/gate.ts';
import type { GateMonster, GateNpc } from './gates/gate.ts';
import { parseMonster } from './registry/monsters.ts';
import type { MonsterTemplate } from './registry/monsters.ts';
import { NPC_BOUNDS, parseNpc } from './registry/npcs.ts';
import type { Npc, NpcTemplate } from './registry/npcs.ts';
import { parseSkill } from './registry/skills.ts';
import type { SkillTemplate } from './registry/skills.ts';
import { BUILT_IN_STATUSES } from './registry/statuses.ts';
import { mapId, parseBattleMap } from './registry/maps.ts';
import type { BattleMap } from './registry/maps.ts';
import { parseBundle } from './rewards.ts';
import type { RewardBundle, Rewards } from './rewards.ts';
import { RULE_OWNER, RULES, rulesOf } from './rules.ts';
import type { Rules } from './rules.ts';
import { LIMITS, SCHEMA } from './save.ts';
import type { Library, Monster, Save, Skill } from './save.ts';
import { STORY_BOUNDS, parseStory } from './story/story.ts';
import type { Story, StoryTemplate } from './story/story.ts';

/** In the Workshop's order. */
export const PACK_KINDS = ['statuses', 'items', 'skills', 'monsters', 'npcs', 'rewards', 'maps', 'feats', 'stories', 'gates'] as const;
export type PackKind = (typeof PACK_KINDS)[number];
/** Each kind's words where a pack is shared or read (io.js): one, more than one, and its heading. The typecheck asks for a new kind's. */
export const PACK_WORDS: { readonly [K in PackKind]: readonly [one: string, many: string, heading: string] } = {
  statuses: ['status', 'statuses', 'Statuses'], items: ['item', 'items', 'Items'], skills: ['skill', 'skills', 'Skills'],
  monsters: ['monster', 'monsters', 'Monsters'], npcs: ['NPC', 'NPCs', 'NPCs'], rewards: ['bundle', 'bundles', 'Bundles'], maps: ['map', 'maps', 'Maps'],
  feats: ['feat', 'feats', 'Feats'], stories: ['story', 'stories', 'Stories'], gates: ['ready gate', 'ready gates', 'Ready gates'],
};
export type BundleTemplate = Omit<RewardBundle, 'id'>;
export type MapTemplate = Omit<BattleMap, 'id'>;
/** Roll tables carried in a table pack: custom `gmTables` lists and optional custom `gateNames`. */
export type PackRollTables = {
  readonly gmTables?: Readonly<Record<string, unknown>>;
  readonly gateNames?: readonly string[];
};
/** Optional table-level settings bundled in a pack (`PackDoc.table?`): house rules, shop stock, and roll tables. */
export type PackTable = {
  /** Validated house-rule overrides (table and GM rules, excluding `gateNames` and phone rules). */
  readonly rules?: Readonly<Record<string, unknown>>;
  /** Stocked shop item def ids (at most `SHOP_MAX`). Custom ids travel in `library.items` and rekey on merge. */
  readonly shop?: readonly ItemDefId[];
  /** Custom roll tables (`gmTables` and/or `gateNames`). */
  readonly tables?: PackRollTables;
};
/** Which table settings `packOf` bundles into `PackDoc.table`. */
export type PackTableOptions = {
  readonly rules?: boolean;
  readonly shop?: boolean;
  readonly tables?: boolean;
};
/** Which optional table parts from `pack.table` to apply on merge (all default false — opt-in only). */
export type PackTableApply = {
  readonly rules?: boolean;
  readonly shop?: boolean;
  readonly tables?: boolean;
};
/** What `mergePack` applied from `pack.table`. */
export type TableMergeReport = {
  readonly rules: boolean;
  readonly shop: boolean;
  readonly tables: boolean;
};
/** Shared player- and GM-facing copy for table-pack export and import controls (`src/views/io.js` and tests). */
export const PACK_TABLE_WORDS = {
  exportHeading: 'Also include',
  exportOnlyHeading: 'Include in pack',
  exportRules: 'Include house rules',
  exportShop: 'Include shop stock',
  exportTables: 'Include roll tables',
  exportOnlyBtn: 'Table settings only',
  importHeading: 'Table settings',
  importRules: (n: number): string => `Replace house rules (${n} ${n === 1 ? 'change' : 'changes'})`,
  importShop: (n: number): string => `Replace shop stock (${n} ${n === 1 ? 'item' : 'items'})`,
  importTables: 'Replace roll tables',
  viewChanges: 'View changes',
  resetToDefaultNote: 'Resets all house rules to shipped defaults.',
  roomWarning: 'Applying house rules or shop stock updates everyone in your room right away. A backup is saved first.',
  selectAtLeastOne: 'Check at least one option above to import.',
  importSelected: 'Import selected',
  rulesUnreadable: 'Refused: house rules could not be read',
  rulesTooLarge: 'Skipped: house rules are too large for a room',
} as const;
/** Plain display labels for roll-table keys shown in table-pack previews. */
const ROLL_TABLE_LABELS: Readonly<Record<string, string>> = {
  encounter: 'Random fight',
  urgent: 'Urgent quests',
  gateNames: 'Gate names',
  npc: 'NPC names',
  whisper: 'System whispers',
};

/** The content of a pack, each entry as its kind's parser gave it back, without ids. Statuses keep their keys. */
export type Pack = {
  /** Item defs by id: a built-in's edit (`b:*`), or a custom item (`c:*`) under the catalog it was made in, rekeyed at merge. */
  statuses: Record<string, StatusDef>; items: Record<ItemDefId, ItemDefData>; skills: SkillTemplate[]; rewards: BundleTemplate[]; monsters: MonsterTemplate[];
  npcs: NpcTemplate[];
  maps: MapTemplate[];
  /** The GM's feats by key (hunter/feats.ts); a key travels, so a hunter keeps its progress on a feat two tables share. */
  feats: Record<string, FeatDef>;
  stories: StoryTemplate[];
  /** Gate designs referencing built-ins by seed slug and custom monsters, NPCs and maps by index in this pack. */
  gates: PackGate[];
  /** Optional table settings (house rules, shop stock, roll tables). Absent on packs exported without table options or from older builds. */
  table?: PackTable;
};
/** A pack as it is written to a file or a code. A part with nothing in it is left out. */
export type PackDoc = {
  schema: typeof SCHEMA; kind: 'library'; savedAt: string;
  library: {
    statuses?: Record<string, StatusDef>; items?: Record<ItemDefId, ItemDefData>; skills?: SkillTemplate[]; rewards?: BundleTemplate[]; maps?: MapTemplate[]; feats?: Record<string, FeatDef>;
    stories?: StoryTemplate[]; npcs?: NpcTemplate[]; gates?: PackGate[];
  };
  monsters?: MonsterTemplate[];
  table?: PackTable;
};
/**
 * The most of each kind a pack holds and a save keeps after a merge: the library's limits. A save does not bound its
 * monsters; a merge stops adding at 200, as many as each library list holds.
 */
export const PACK_CAP: Readonly<Record<PackKind, number>> = {
  statuses: LIMITS.libraryStatuses, items: LIMITS.libraryItems, skills: LIMITS.librarySkills, rewards: LIMITS.libraryRewards, monsters: 200,
  npcs: LIMITS.libraryNpcs, maps: LIMITS.libraryMaps, feats: LIMITS.libraryFeats,
  stories: LIMITS.libraryStories, gates: LIMITS.libraryGates,
};

type Rec = Record<string, unknown>;
const isObj = (v: unknown): v is Rec => v !== null && typeof v === 'object' && !Array.isArray(v);
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const newPack = (): Pack => ({ statuses: {}, items: {}, skills: [], rewards: [], monsters: [], npcs: [], maps: [], feats: {}, stories: [], gates: [] });
const each = <T>(f: (k: PackKind) => T): Record<PackKind, T> => Object.fromEntries(PACK_KINDS.map(k => [k, f(k)])) as Record<PackKind, T>;

/** How many of a pack's (or a save library's) entries are in it. */
export const packCounts = (p: { readonly [K in PackKind]: K extends 'statuses' | 'feats' | 'items' ? Readonly<Record<string, unknown>> : readonly unknown[] }): Record<PackKind, number> =>
  each(k => (k === 'statuses' || k === 'feats' || k === 'items' ? Object.keys(p[k]).length : p[k].length));

// ── statuses named by an entry ──
/** One entry of a kind, as a pack carries it. */
type PackEntry<K extends PackKind> = Pack[K] extends readonly (infer E)[] ? E : Pack[K] extends Record<string, infer V> ? V : never;
/** Where each kind's entry names statuses: its walk (status-refs.ts), read to list them and to rename them. */
const STATUS_REFS: { readonly [K in PackKind]: Walk<PackEntry<K>> } = {
  statuses: statusDef, items: item, skills: skill, rewards: bundle, monsters: monster, npcs: npc, maps: battleMap, feats: feat, stories: story, gates: packGate,
};

// ── making a pack ──
const noId = <T extends { id: string }>({ id: _id, ...rest }: T): Omit<T, 'id'> => copy(rest);

function toPackGate(
  g: GateBlueprint,
  monsterIdx: ReadonlyMap<MonsterId, number>,
  npcIdx: ReadonlyMap<NpcId, number>,
  mapIdx: ReadonlyMap<MapId, number>,
): PackGate {
  const refMonster = (mid: MonsterId): PackSeedOrIdxRef | null => {
    const slug = seedSlugOf(mid);
    if (slug) return { kind: 'seed', slug };
    const idx = monsterIdx.get(mid);
    return idx !== undefined ? { kind: 'pack', index: idx } : null;
  };
  const refMap = (mpid: MapId | null): PackSeedOrIdxRef | null => {
    if (!mpid) return null;
    const slug = seedSlugOf(mpid);
    if (slug) return { kind: 'seed', slug };
    const idx = mapIdx.get(mpid);
    return idx !== undefined ? { kind: 'pack', index: idx } : null;
  };
  const monsters: PackGateMonster[] = [];
  for (const m of g.monsters) {
    const ref = refMonster(m.monsterId);
    if (ref) monsters.push(m.wave ? { monster: ref, count: m.count, wave: m.wave } : { monster: ref, count: m.count });
  }
  const npcs: PackGateNpc[] = [];
  for (const n of g.npcs) {
    const idx = npcIdx.get(n.npcId);
    if (idx !== undefined) npcs.push(n.wave ? { npc: { kind: 'pack', index: idx }, count: n.count, side: n.side, wave: n.wave } : { npc: { kind: 'pack', index: idx }, count: n.count, side: n.side });
  }
  return {
    name: g.name,
    rank: g.rank,
    type: g.type,
    map: refMap(g.mapId),
    monsters,
    boss: g.bossId ? refMonster(g.bossId) : null,
    npcs,
    difficulty: copy(g.difficulty),
    solo: g.solo,
    notes: g.notes,
    preset: copy(stripPresetState(g.preset)),
  };
}

// ── table settings (house rules, shop stock, roll tables) ──

/** Prunes a validated overrides object down to table-owned and GM-owned house rules (no phone rules, rarity colors, `gmTables`, or `gateNames`) differing from shipped `RULES`. */
function prunePackRules(ov: Readonly<Rec>): Rec {
  const out: Rec = {};
  for (const k of Object.keys(ov).sort()) {
    if (!Object.hasOwn(RULE_OWNER, k)) continue;
    const owner = RULE_OWNER[k as keyof Rules];
    if (owner === 'phone' || k === 'gateNames') continue;
    if (k === 'rarities') {
      const raw = ov.rarities;
      if (!isObj(raw)) continue;
      const rars: Rec = {};
      for (const r of Object.keys(raw).sort()) {
        if (!Object.hasOwn(RULES.rarities, r)) continue;
        const entry = raw[r];
        if (!isObj(entry) || typeof entry.rank !== 'string') continue;
        const shipped = RULES.rarities[r as keyof typeof RULES.rarities];
        if (entry.rank !== shipped.rank) rars[r] = { rank: entry.rank };
      }
      if (Object.keys(rars).length > 0) out.rarities = rars;
      continue;
    }
    const base = RULES[k as keyof Rules];
    if (isObj(ov[k]) && isObj(base)) {
      let branch: Rec | null = null;
      eachChange(ov[k], base, (keys, value) => {
        if (!keys.length) return;
        if (!branch) branch = {};
        let at = branch;
        for (const seg of keys.slice(0, -1)) {
          const next = Object.hasOwn(at, seg) ? at[seg] : undefined;
          at = isObj(next) ? next : (at[seg] = {}) as Rec;
        }
        at[keys.at(-1)!] = value;
      });
      if (branch) out[k] = branch;
    } else if (!sameVal(ov[k], base)) {
      out[k] = ov[k];
    }
  }
  return canonicalOverrides(out);
}

/** Validated house-rule overrides extracted from raw `rulesOverrides` for a table pack (table + GM rules, never phone rules or roll tables). */
export function packRulesOf(rawOverrides: unknown): Rec {
  const { overrides } = parseOverrides(isObj(rawOverrides) ? rawOverrides : {});
  return prunePackRules(overrides);
}

/** Cleans a `gmTables` object through `parseOverrides`, dropping empty `encounter` maps. */
function cleanGmTables(raw: unknown): Rec | null {
  if (!isObj(raw)) return null;
  const parsed = parseOverrides({ gmTables: raw }).overrides.gmTables;
  if (!isObj(parsed)) return null;
  const out: Rec = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (k === 'encounter') {
      if (isObj(v) && Object.keys(v).length > 0) out.encounter = v;
    } else if (Array.isArray(v)) {
      out[k] = v;
    }
  }
  return Object.keys(out).length > 0 ? canonicalOverrides(out) : null;
}

/** Custom roll tables (`gmTables` and/or `gateNames`) extracted from raw `rulesOverrides`, or null when all roll tables are default. */
export function packRollTablesOf(rawOverrides: unknown): PackRollTables | null {
  if (!isObj(rawOverrides)) return null;
  const { overrides } = parseOverrides(rawOverrides);
  const gmTables = cleanGmTables(overrides.gmTables);
  const gateNames = Array.isArray(overrides.gateNames) && !sameVal(overrides.gateNames, RULES.gateNames)
    ? [...(overrides.gateNames as string[])]
    : null;
  if (!gmTables && !gateNames) return null;
  return { ...(gmTables ? { gmTables } : {}), ...(gateNames ? { gateNames } : {}) };
}

/** How many custom roll tables are present in `tables`. */
export function packRollTablesCount(tables: PackRollTables | null | undefined): number {
  if (!tables) return 0;
  let n = 0;
  if (tables.gmTables) {
    for (const [k, v] of Object.entries(tables.gmTables)) {
      if (k === 'encounter') {
        if (isObj(v) && Object.keys(v).length > 0) n++;
      } else if (Array.isArray(v)) {
        n++;
      }
    }
  }
  if (tables.gateNames) n++;
  return n;
}

/** Plain names of the roll tables included in `tables`, in stable order. */
export function packRollTableNames(tables: PackRollTables | null | undefined): string[] {
  if (!tables) return [];
  const names: string[] = [];
  if (tables.gmTables) {
    for (const k of Object.keys(tables.gmTables).sort()) {
      const v = tables.gmTables[k];
      if (k === 'encounter' ? isObj(v) && Object.keys(v).length > 0 : Array.isArray(v)) {
        names.push(ROLL_TABLE_LABELS[k] ?? k);
      }
    }
  }
  if (tables.gateNames) names.push(ROLL_TABLE_LABELS.gateNames!);
  return names;
}

/** Plain-language diff rows of a pack's house rules against shipped `RULES` (table and GM rules, excluding phone caps). */
export function packRuleChanges(rules: Readonly<Rec>): readonly RuleChange[] {
  return ruleChangesOf(rulesOf(rules), { includeGm: true }).changes;
}

/** Whether `pack` carries at least one optional table part (`rules`, `shop`, or `tables`). */
export const hasPackTable = (pack: Pick<Pack, 'table'>): boolean =>
  !!(pack.table && (pack.table.rules !== undefined || pack.table.shop !== undefined || pack.table.tables !== undefined));

/** Summary of a save's current house rules, shop stock, and custom roll tables for the Share window. */
export function packTableStatus(save: Pick<Save, 'rulesOverrides' | 'shop'>): {
  readonly rulesCount: number;
  readonly shopCount: number;
  readonly shopCustom: boolean;
  readonly tablesCount: number;
} {
  const rulesCount = packRuleChanges(packRulesOf(save.rulesOverrides)).length;
  const shopCustom = save.shop !== null;
  const shopCount = (save.shop ?? DEFAULT_SHOP_IDS).length;
  const tablesCount = packRollTablesCount(packRollTablesOf(save.rulesOverrides));
  return { rulesCount, shopCount, shopCustom, tablesCount };
}

/** Walks status keys inside `rulesOverrides.dailyTemplate.rewards`, returning updated overrides. */
function walkDailyStatuses(ov: Rec, fn: (k: StatusKey) => StatusKey): Rec {
  const d = ov.dailyTemplate;
  if (!isObj(d) || !isObj(d.rewards)) return ov;
  const nextR = statusRewards(d.rewards as unknown as Rewards, fn);
  return { ...ov, dailyTemplate: { ...d, rewards: nextR } };
}

/** Parses optional `PackDoc.table` through `parseOverrides` and `parseItemDefId`; returns `{ table, notes }` where `notes` explains any dropped house rules. */
function parsePackTable(raw: unknown): { readonly table?: PackTable; readonly notes: readonly string[] } {
  if (!isObj(raw)) return { notes: [] };
  const notes: string[] = [];
  let rules: Rec | undefined;
  if (raw.rules !== undefined) {
    if (!isObj(raw.rules)) {
      notes.push(PACK_TABLE_WORDS.rulesUnreadable);
    } else {
      const { overrides, refused } = parseOverrides(raw.rules);
      const cleaned = prunePackRules(overrides);
      const allBad = Object.keys(raw.rules).length > 0 && Object.keys(cleaned).length === 0 && refused.length > 0;
      if (allBad) notes.push(PACK_TABLE_WORDS.rulesUnreadable);
      else if (!roomRulesFits(cleaned)) notes.push(PACK_TABLE_WORDS.rulesTooLarge);
      else rules = cleaned;
    }
  }
  let shop: ItemDefId[] | undefined;
  if (Array.isArray(raw.shop)) {
    const valid = [...new Set(raw.shop.flatMap(v => parseItemDefId(v) ?? []))].slice(0, SHOP_MAX);
    const allBad = raw.shop.length > 0 && valid.length === 0;
    if (!allBad) shop = valid;
  }
  let tables: PackRollTables | undefined;
  if (isObj(raw.tables)) {
    const gmTables = cleanGmTables(raw.tables.gmTables);
    const parsedGates = raw.tables.gateNames !== undefined ? parseOverrides({ gateNames: raw.tables.gateNames }).overrides.gateNames : undefined;
    const gateNames = Array.isArray(parsedGates) && parsedGates.length > 0 ? [...(parsedGates as string[])] : null;
    if (gmTables || gateNames) {
      tables = { ...(gmTables ? { gmTables } : {}), ...(gateNames ? { gateNames } : {}) };
    }
  }
  if (rules === undefined && shop === undefined && tables === undefined) return { notes };
  return {
    table: {
      ...(rules !== undefined ? { rules } : {}),
      ...(shop !== undefined ? { shop } : {}),
      ...(tables !== undefined ? { tables } : {}),
    },
    notes,
  };
}

/**
 * Replaces table-owned and GM-owned house rules (excluding `gateNames`) on `currentOv` with `nextRules`, preserving
 * phone-owned caps (`logCap`, `rollCap`, `backupCap`), phone-owned rarity colors, non-shipped custom rarities whole,
 * and existing roll tables (`gmTables`, `gateNames`).
 */
function replaceHouseRules(currentOv: unknown, nextRules: Readonly<Rec>): Rec {
  const cur = isObj(currentOv) ? parseOverrides(currentOv).overrides : {};
  const out: Rec = {};
  for (const [k, v] of Object.entries(cur)) {
    if (k === 'gmTables' || k === 'gateNames') { out[k] = copy(v); continue; }
    if (Object.hasOwn(RULE_OWNER, k) && RULE_OWNER[k as keyof Rules] === 'phone') { out[k] = copy(v); continue; }
  }
  // Preserve non-shipped custom rarities whole and shipped rarities' phone-owned colors while taking shipped rank overrides from nextRules.
  const curRars = isObj(cur.rarities) ? cur.rarities : null;
  const nextRars = isObj(nextRules.rarities) ? nextRules.rarities : null;
  const mergedRars: Rec = {};
  if (curRars) {
    for (const [rk, entry] of Object.entries(curRars)) {
      if (!isObj(entry)) continue;
      if (!Object.hasOwn(RULES.rarities, rk)) mergedRars[rk] = copy(entry);
      else if (typeof entry.color === 'string') mergedRars[rk] = { color: entry.color };
    }
  }
  if (nextRars) {
    for (const [rk, entry] of Object.entries(nextRars)) {
      if (!Object.hasOwn(RULES.rarities, rk) || !isObj(entry) || typeof entry.rank !== 'string') continue;
      const prev = isObj(mergedRars[rk]) ? mergedRars[rk] : null;
      mergedRars[rk] = prev && typeof prev.color === 'string'
        ? { color: prev.color, rank: entry.rank }
        : { rank: entry.rank };
    }
  }
  for (const [k, v] of Object.entries(nextRules)) {
    if (k === 'rarities' || k === 'gmTables' || k === 'gateNames') continue;
    if (!Object.hasOwn(RULE_OWNER, k) || RULE_OWNER[k as keyof Rules] === 'phone') continue;
    out[k] = copy(v);
  }
  if (Object.keys(mergedRars).length > 0) out.rarities = mergedRars;
  return parseOverrides(out).overrides;
}

/** Replaces custom roll tables (`gmTables` and `gateNames`) on `currentOv` whole while preserving all other overrides. */
function replaceRollTables(currentOv: unknown, nextTables: PackRollTables): Rec {
  const cur = isObj(currentOv) ? parseOverrides(currentOv).overrides : {};
  const out: Rec = {};
  for (const [k, v] of Object.entries(cur)) {
    if (k === 'gmTables' || k === 'gateNames') continue;
    out[k] = copy(v);
  }
  if (nextTables.gmTables) out.gmTables = copy(nextTables.gmTables);
  if (nextTables.gateNames) out.gateNames = [...nextTables.gateNames];
  return parseOverrides(out).overrides;
}

/** Save slice accepted by `packOf`: library and monsters, plus optional `rulesOverrides` and `shop` for table packs. */
export type PackSource = Pick<Save, 'library' | 'monsters'> & Partial<Pick<Save, 'rulesOverrides' | 'shop'>>;

/**
 * A pack of `save`'s custom content: everything, one kind, `none` (table settings only), or (with `id`) one entry of
 * that kind (a status by its key). It also holds every library status, custom item, custom monster, custom NPC and
 * custom map its entries (or included shop stock / daily quest rewards) name, so it stands alone on another phone.
 * Optional `tableOpts` bundles house rules, shop stock, and/or roll tables into `PackDoc.table`.
 * It holds no hunter, no room, no room key, and no phone-only rule caps.
 */
export function packOf(
  save: PackSource,
  savedAt: string,
  kind: PackKind | 'all' | 'none' = 'all',
  id: string | null = null,
  tableOpts?: PackTableOptions,
): PackDoc {
  const L = save.library, wants = (k: PackKind): boolean => kind === 'all' || kind === k;
  const pick = <T extends { id: string }>(k: PackKind, list: readonly T[]): T[] => (!wants(k) ? [] : id === null ? [...list] : list.filter(x => x.id === id));
  const itemIds = new Set<ItemDefId>(!wants('items') ? [] : id === null ? Object.keys(L.items) as ItemDefId[] : Object.hasOwn(L.items, id) ? [id as ItemDefId] : []);
  const skills = pick('skills', L.skills), rewards = pick('rewards', L.rewards), monsters = pick('monsters', save.monsters);
  const npcs = pick('npcs', L.npcs), maps = pick('maps', L.maps), stories = pick('stories', L.stories), selectedGates = pick('gates', L.gates);
  const statusKeys = new Set<string>(!wants('statuses') ? [] : id === null ? Object.keys(L.statuses) : Object.hasOwn(L.statuses, id) ? [id] : []);
  const featKeys = !wants('feats') ? [] : id === null ? Object.keys(L.feats) : Object.hasOwn(L.feats, id) ? [id] : [];
  // custom monsters, NPCs and maps referenced by packed gates travel with them so the pack stands alone
  if (selectedGates.length) {
    const haveM = new Set(monsters.map(m => m.id)), byM = new Map(save.monsters.map(m => [m.id, m]));
    const haveN = new Set(npcs.map(n => n.id)), byN = new Map(L.npcs.map(n => [n.id, n]));
    const haveMp = new Set(maps.map(m => m.id)), byMp = new Map(L.maps.map(m => [m.id, m]));
    const addM = (mid: MonsterId | null) => { if (mid && !seedSlugOf(mid) && !haveM.has(mid) && byM.has(mid)) { haveM.add(mid); monsters.push(byM.get(mid)!); } };
    for (const g of selectedGates) {
      for (const line of g.monsters) addM(line.monsterId);
      addM(g.bossId);
      for (const line of g.npcs) if (!haveN.has(line.npcId) && byN.has(line.npcId)) { haveN.add(line.npcId); npcs.push(byN.get(line.npcId)!); }
      if (g.mapId && !seedSlugOf(g.mapId) && !haveMp.has(g.mapId) && byMp.has(g.mapId)) { haveMp.add(g.mapId); maps.push(byMp.get(g.mapId)!); }
    }
  }
  const monsterIdx = new Map(monsters.map((m, i) => [m.id, i]));
  const npcIdx = new Map(npcs.map((n, i) => [n.id, i]));
  const mapIdx = new Map(maps.map((m, i) => [m.id, i]));
  const packedGates = selectedGates.map(g => toPackGate(g, monsterIdx, npcIdx, mapIdx));
  // optional table settings (house rules, shop stock, roll tables)
  let tableDoc: PackTable | undefined;
  const tableRules = tableOpts?.rules ? packRulesOf(save.rulesOverrides) : undefined;
  const tableShop = tableOpts?.shop
    ? [...new Set(save.shop === undefined || save.shop === null ? DEFAULT_SHOP_IDS : save.shop)].slice(0, SHOP_MAX)
    : undefined;
  const tableRollTables = tableOpts?.tables ? packRollTablesOf(save.rulesOverrides) ?? undefined : undefined;
  if (tableRules !== undefined || tableShop !== undefined || tableRollTables !== undefined) {
    tableDoc = {
      ...(tableRules !== undefined ? { rules: copy(tableRules) } : {}),
      ...(tableShop !== undefined ? { shop: [...tableShop] } : {}),
      ...(tableRollTables !== undefined ? { tables: copy(tableRollTables) } : {}),
    };
  }
  const named = new Set<StatusKey>(), R = STATUS_REFS;
  for (const k of featKeys) namedIn(R.feats, L.feats[k]!, named);
  // a custom item an entry, shop stock, or daily reward gives travels with it, so the pack stands alone
  const givenIds = new Set<ItemDefId>(), I = ITEM_REFS;
  for (const k of featKeys) I.namedIn(I.feat, L.feats[k]!, givenIds);
  rewards.forEach(b => I.namedIn(I.bundle, b, givenIds)); monsters.forEach(m => I.namedIn(I.monster, m, givenIds)); stories.forEach(st => I.namedIn(I.story, st, givenIds));
  selectedGates.forEach(g => I.namedIn(I.gateBlueprint, g, givenIds));
  if (tableRules) {
    I.namedIn(I.rulesOverridesItems, tableRules, givenIds);
    walkDailyStatuses(tableRules, k => { named.add(k); return k; });
  }
  if (tableShop) {
    for (const sid of tableShop) if (Object.hasOwn(L.items, sid)) itemIds.add(sid);
  }
  for (const g of givenIds) if (isCustomItemDefId(g) && Object.hasOwn(L.items, g)) itemIds.add(g);
  const items = [...itemIds].map(k => L.items[k]!);
  items.forEach(i => namedIn(R.items, i, named)); skills.forEach(k => namedIn(R.skills, k, named));
  rewards.forEach(b => namedIn(R.rewards, b, named)); monsters.forEach(m => namedIn(R.monsters, m, named)); npcs.forEach(n => namedIn(R.npcs, n, named)); maps.forEach(m => namedIn(R.maps, m, named));
  stories.forEach(s => namedIn(R.stories, s, named)); packedGates.forEach(g => namedIn(R.gates, g, named));
  for (const k of statusKeys) namedIn(R.statuses, L.statuses[k]!, named);
  // a status named by a status that joins: follow until nothing new joins
  const queue = [...named];
  while (queue.length) {
    const k = queue.pop()!;
    if (statusKeys.has(k) || !Object.hasOwn(L.statuses, k)) continue;
    statusKeys.add(k);
    const more = new Set<StatusKey>(); namedIn(R.statuses, L.statuses[k]!, more); queue.push(...more);
  }
  const library: PackDoc['library'] = {};
  if (statusKeys.size) library.statuses = Object.fromEntries(Object.keys(L.statuses).filter(k => statusKeys.has(k)).map(k => [k, copy(L.statuses[k]!)]));
  if (itemIds.size) library.items = Object.fromEntries([...itemIds].map(k => [k, copy(L.items[k]!)]));
  // A skill is a template and an id (skills.ts), so without its id it is its template; `Omit` of a union loses that.
  if (skills.length) library.skills = skills.map(k => noId(k) as SkillTemplate);
  if (rewards.length) library.rewards = rewards.map(noId);
  if (maps.length) library.maps = maps.map(noId);
  if (featKeys.length) library.feats = Object.fromEntries(featKeys.map(k => [k, copy(L.feats[k]!)]));
  if (stories.length) library.stories = stories.map(noId);
  if (npcs.length) library.npcs = npcs.map(noId);
  if (packedGates.length) library.gates = packedGates.map(copy);
  const doc: PackDoc = { schema: SCHEMA, kind: 'library', savedAt, library };
  if (monsters.length) doc.monsters = monsters.map(noId);
  if (tableDoc) doc.table = tableDoc;
  return doc;
}

// ── reading a pack ──
/** Of a kind's entries in the data: kept, refused by the parser (`unreadable`), and past the pack's cap (`over`). */
export type KindCount = { kept: number; unreadable: number; over: number };
export type PackRead =
  | { ok: true; pack: Pack; counts: Record<PackKind, KindCount>; tableNotes?: readonly string[] }
  | { ok: false; why: 'not-a-pack' | 'newer' | 'older' };

/**
 * A kind's kept entries (`list`), and where each entry of the data landed (`places`): at its index in the data, its
 * position in `list`, or null when it was unreadable or past `cap`. A gate's pack index is an index in the data, so
 * `parsePackGate` moves it through `places`.
 */
function readList<T>(v: unknown, cap: number, read: (x: unknown) => T | null, count: KindCount): { list: T[]; places: (number | null)[] } {
  const list: T[] = [], places: (number | null)[] = [];
  for (const raw of Array.isArray(v) ? v : []) {
    if (list.length >= cap) { count.over++; places.push(null); continue; }
    const x = read(raw);
    if (x === null) { count.unreadable++; places.push(null); } else { places.push(list.length); list.push(x); count.kept++; }
  }
  return { list, places };
}

/**
 * A pack read from outside data. Not a pack: anything but an object whose `kind` is 'library' and whose `schema` is a
 * positive integer. Newer: its schema is above this app's. Older: its schema is below this app's. Each entry is read by
 * its kind's parser (`parseStatusDef` with the shipped rules' dice limits, under a key `STATUS_KEY_RE` accepts that is
 * not a hunter's state chip, `parseItemDef` under a key `parseItemDefId` reads, `parseSkill`, `parseBundle`, `parseMonster`, `parseBattleMap`, `parseFeat`,
 * `parseStory`, `parsePackGate`); one it refuses is counted unreadable, and entries past `PACK_CAP` are counted over. A
 * gate's pack index names the monster, NPC or map at that index in the data, so an unreadable entry ahead of it does
 * not move it. A missing or wrongly typed part holds nothing.
 */
export function parsePack(v: unknown): PackRead {
  if (!isObj(v) || v.kind !== 'library') return { ok: false, why: 'not-a-pack' };
  if (typeof v.schema !== 'number' || !Number.isInteger(v.schema) || v.schema < 1) return { ok: false, why: 'not-a-pack' };
  if (v.schema > SCHEMA) return { ok: false, why: 'newer' };
  if (v.schema < SCHEMA) return { ok: false, why: 'older' };
  const lib = isObj(v.library) ? v.library : {};
  const counts = each((): KindCount => ({ kept: 0, unreadable: 0, over: 0 }));
  const pack = newPack();
  for (const [key, raw] of Object.entries(isObj(lib.statuses) ? lib.statuses : {})) {
    const c = counts.statuses;
    if (c.kept >= PACK_CAP.statuses) { c.over++; continue; }
    const def = isStatusKey(key) && !isStateChip(key) ? parseStatusDef(raw, RULES, key) : null;
    if (def) { pack.statuses[key] = def; c.kept++; } else c.unreadable++;
  }
  for (const [key, raw] of Object.entries(isObj(lib.items) ? lib.items : {})) {
    const c = counts.items;
    if (c.kept >= PACK_CAP.items) { c.over++; continue; }
    const k = parseItemDefId(key), def = k ? parseItemDef(raw) : null;
    if (k && def) { pack.items[k] = def; c.kept++; } else c.unreadable++;
  }
  pack.skills = readList(lib.skills, PACK_CAP.skills, parseSkill, counts.skills).list;
  pack.rewards = readList(lib.rewards, PACK_CAP.rewards, parseBundle, counts.rewards).list;
  const monsters = readList(v.monsters, PACK_CAP.monsters, parseMonster, counts.monsters);
  const npcs = readList(lib.npcs, PACK_CAP.npcs, parseNpc, counts.npcs);
  const maps = readList(lib.maps, PACK_CAP.maps, x => { const m = parseBattleMap(x, RULES); return m && noId(m); }, counts.maps);
  pack.monsters = monsters.list; pack.npcs = npcs.list; pack.maps = maps.list;
  for (const [key, raw] of Object.entries(isObj(lib.feats) ? lib.feats : {})) {
    const c = counts.feats;
    if (c.kept >= PACK_CAP.feats) { c.over++; continue; }
    const def = parseFeatKey(key) ? parseFeat(raw) : null;
    if (def) { pack.feats[key] = def; c.kept++; } else c.unreadable++;
  }
  pack.stories = readList(lib.stories, PACK_CAP.stories, parseStory, counts.stories).list;
  const places: PackPlaces = { monsters: monsters.places, npcs: npcs.places, maps: maps.places };
  pack.gates = readList(lib.gates, PACK_CAP.gates, x => parsePackGate(x, places), counts.gates).list;
  const parsedTable = parsePackTable(v.table);
  if (parsedTable.table) pack.table = parsedTable.table;
  return parsedTable.notes.length ? { ok: true, pack, counts, tableNotes: parsedTable.notes } : { ok: true, pack, counts };
}

// ── merging a pack ──
export type MergeMode = 'add' | 'replace';
/** What a merge did with each kind: entries added (`renamed` of them under a number suffix), replaced, and left out because the list was full. */
export type KindMerge = { added: number; renamed: number; replaced: number; full: number };
export type MergeTarget = Pick<Save, 'library' | 'monsters' | 'seq'> & Partial<Pick<Save, 'rulesOverrides' | 'shop' | 'hunters'>>;
/** What a merge mints: the stamp of a custom item's new id (16 random characters at the edge, ids.ts `ITEM_STAMP_LEN`). */
export type MintStamp = () => string;
export type Merged<S extends MergeTarget = Save> = {
  save: S;
  report: Record<PackKind, KindMerge>;
  trimmedGates: readonly string[];
  table: TableMergeReport;
};

/** `name` with the first number suffix from 2 that `taken` does not hold, cut to `max` characters: "Frostbite 2". */
function suffixed(name: string, max: number, taken: (n: string) => boolean): string {
  for (let n = 2; ; n++) {
    const suf = ` ${n}`, out = name.slice(0, max - suf.length).trimEnd() + suf;
    if (!taken(out)) return out;
  }
}

/**
 * The library statuses after a merge, and the new key of each pack status Add renamed. Add: a status whose key is in
 * the library or is a built-in's, or whose label a library or built-in status has, arrives as "Label 2" under a key
 * slugged from that label. Replace: a status overwrites the library's under the same key (a built-in key holds a
 * change to that built-in).
 */
function mergeStatuses(have: Record<string, StatusDef>, incoming: Record<string, StatusDef>, mode: MergeMode, count: KindMerge) {
  const out: Record<string, StatusDef> = { ...have }, map = new Map<string, StatusKey>();
  const builtIn: Record<string, StatusDef> = BUILT_IN_STATUSES;
  const labels = new Set([...Object.values(builtIn), ...Object.values(have)].map(d => d.label.toLowerCase()));
  const taken = new Set([...Object.keys(have), ...Object.keys(incoming)]);
  const placed: string[] = [];
  for (const [key, def] of Object.entries(incoming)) {
    const exists = Object.hasOwn(out, key);
    if (mode === 'replace' && exists) { out[key] = def; count.replaced++; placed.push(key); continue; }
    if (Object.keys(out).length >= PACK_CAP.statuses) { count.full++; continue; }
    if (mode === 'replace' || !(exists || Object.hasOwn(builtIn, key) || labels.has(def.label.toLowerCase()))) {
      out[key] = def; labels.add(def.label.toLowerCase()); count.added++; placed.push(key); continue;
    }
    const label = suffixed(def.label, 40, l => labels.has(l.toLowerCase()));
    const nkey = freeStatusKey(label, k => taken.has(k) || Object.hasOwn(builtIn, k));
    taken.add(nkey); labels.add(label.toLowerCase()); map.set(key, nkey);
    out[nkey] = { ...def, label }; count.added++; count.renamed++; placed.push(nkey);
  }
  for (const k of placed) out[k] = rekeyed(STATUS_REFS.statuses, out[k]!, map);
  return { statuses: out, map };
}

/**
 * A named list after a merge, and the id each incoming pack index landed under (`map`). Add: an entry whose name the
 * list has arrives as "Name 2" under a new id. Replace: an entry overwrites the list's first of the same name and
 * keeps its id. A new entry past `cap` is counted full and omitted from `map`.
 */
function mergeNamed<T extends { id: string; name: string }>(have: readonly T[], incoming: readonly Omit<T, 'id'>[], mode: MergeMode,
  cap: number, nameMax: number, newId: () => T['id'], count: KindMerge): { readonly list: T[]; readonly map: ReadonlyMap<number, T['id']> } {
  const out = [...have];
  const map = new Map<number, T['id']>();
  for (let i = 0; i < incoming.length; i++) {
    const t = incoming[i]!;
    const at = mode === 'replace' ? out.findIndex(x => x.name === t.name) : -1;
    if (at >= 0) { const keep = out[at]!.id; out[at] = { ...t, id: keep } as T; map.set(i, keep); count.replaced++; continue; }
    if (out.length >= cap) { count.full++; continue; }
    const names = new Set(out.map(x => x.name));
    const name = names.has(t.name) ? suffixed(t.name, nameMax, n => names.has(n)) : t.name;
    if (name !== t.name) count.renamed++;
    const nid = newId();
    out.push({ ...t, name, id: nid } as T); map.set(i, nid); count.added++;
  }
  return { list: out, map };
}

/**
 * The library's feats after a merge, each written by the library's own step (`saveFeat`): a built-in as it shipped leaves
 * no entry, and a feat past the cap is counted full. Replace: a feat overwrites the library's under the same key (a
 * built-in's key holds an edit of that built-in). Add: a feat whose key the library holds arrives as "Name 2" under a key
 * no feat holds (`newFeatKey`). A feat keeps `off`, so a table's set-up arrives with the same feats turned off. Its
 * reward names a status a merge renamed by its new key.
 */
function mergeFeats(have: Library, incoming: Record<string, FeatDef>, map: ReadonlyMap<string, StatusKey>, mode: MergeMode, count: KindMerge): Record<string, FeatDef> {
  let lib = have;
  for (const [key, raw] of Object.entries(incoming)) {
    const exists = Object.hasOwn(lib.feats, key), renamed = exists && mode === 'add';
    const name = renamed ? suffixed(raw.name, FEAT_BOUNDS.name, n => Object.values(lib.feats).some(d => d.name === n)) : raw.name;
    const at = renamed ? newFeatKey(lib, name) : key;
    const next = saveFeat(lib, at, { ...rekeyed(STATUS_REFS.feats, raw, map), name });
    if (isRefused(next)) { count.full++; continue; }
    if (exists && !renamed) count.replaced++;
    else if (Object.hasOwn(next.feats, at)) { count.added++; if (renamed) count.renamed++; }
    lib = next;
  }
  return lib.feats;
}

/**
 * The library's item defs after a merge, and the new id of each pack item that moved. A built-in's edit is laid over the
 * library's (Add and Replace alike: there is one built-in). A custom item becomes one of `catalog`'s: Replace overwrites
 * the library's custom item of the same name and takes its id; Add, or no such item, gives it a new id under `catalog`
 * (`mint`), its name suffixed when the library holds it ("Rift Fang 2"). A pack item of this catalog that the library
 * does not hold keeps its id. With no catalog (`null`), custom items cannot be minted and are counted full.
 */
function mergeItems(have: Record<ItemDefId, ItemDefData>, incoming: Record<ItemDefId, ItemDefData>, catalog: Library['catalogId'], mode: MergeMode, mint: MintStamp, count: KindMerge) {
  const out: Record<ItemDefId, ItemDefData> = { ...have }, map = new Map<ItemDefId, ItemDefId>();
  const customNames = (): Map<string, ItemDefId> => new Map(Object.entries(out).filter(([k]) => isCustomItemDefId(k as ItemDefId)).map(([k, d]) => [d.name.toLowerCase(), k as ItemDefId]));
  for (const [key, def] of Object.entries(incoming) as [ItemDefId, ItemDefData][]) {
    if (isBuiltInItemId(key)) {
      const exists = Object.hasOwn(out, key);
      if (!exists && Object.keys(out).length >= PACK_CAP.items) { count.full++; continue; }
      out[key] = def; if (exists) count.replaced++; else count.added++;
      continue;
    }
    if (catalog === null) { count.full++; continue; }
    const names = customNames(), same = names.get(def.name.toLowerCase());
    if (mode === 'replace' && same) { out[same] = def; map.set(key, same); count.replaced++; continue; }
    if (Object.keys(out).length >= PACK_CAP.items) { count.full++; continue; }
    const keep = catalogOfItemDefId(key) === catalog && !Object.hasOwn(out, key);
    const nid = keep ? key : customItemDefId(catalog, mint());
    const name = names.has(def.name.toLowerCase()) ? suffixed(def.name, ITEM_BOUNDS.name, n => names.has(n.toLowerCase())) : def.name;
    if (name !== def.name) count.renamed++;
    out[nid] = { ...def, name }; map.set(key, nid); count.added++;
  }
  return { items: out, map };
}

/**
 * `target`'s library and monsters with `pack` merged in, and what was done with each kind. Statuses go first, so an
 * item, skill, bundle or monster that names a pack status Add renamed names it under its new key; one that names a status
 * the pack does not hold is kept as it is (its op may carry its own def). Items go next (`mergeItems`), so a bundle, a
 * monster's loot, a feat or a story that gives a pack item gives it under its new id. New ids continue `target.seq`. The caps of
 * `PACK_CAP` hold: what does not fit is counted in `full`. Replace run twice with the same pack changes nothing the
 * second time. `target` is not changed.
 */
export function mergePack<S extends MergeTarget>(
  target: S,
  pack: Pack,
  mode: MergeMode,
  mint: MintStamp,
  tableApply: PackTableApply = {},
): Merged<S> {
  const report = each((): KindMerge => ({ added: 0, renamed: 0, replaced: 0, full: 0 }));
  let seq = target.seq;
  const id = (prefix: string) => () => `${prefix}${++seq}`;
  const p = copy(pack), L = copy(target.library);
  const { statuses, map } = mergeStatuses(L.statuses, p.statuses, mode, report.statuses);
  const R = STATUS_REFS;
  const merged = mergeItems(L.items, Object.fromEntries(Object.entries(p.items).map(([k, d]) => [k, rekeyed(R.items, d, map)])), L.catalogId, mode, mint, report.items);
  const moved = (x: ItemDefId): ItemDefId => merged.map.get(x) ?? x, I = ITEM_REFS;
  p.rewards = p.rewards.map(b => I.bundle(b, moved)); p.monsters = p.monsters.map(m => I.monster(m, moved)); p.stories = p.stories.map(st => I.story(st, moved));
  p.gates = p.gates.map(g => I.gateBlueprint(g, moved));
  p.feats = Object.fromEntries(Object.entries(p.feats).map(([k, d]) => [k, I.feat(d, moved)]));
  const mergedSkills = mergeNamed<Skill>(L.skills, p.skills.map(k => rekeyed(R.skills, k, map)), mode, PACK_CAP.skills, 60, () => saveId('s', ++seq), report.skills);
  const mergedRewards = mergeNamed<RewardBundle>(L.rewards, p.rewards.map(b => rekeyed(R.rewards, b, map)), mode, PACK_CAP.rewards, 60, () => saveId('rb', ++seq), report.rewards);
  const mergedMaps = mergeNamed<BattleMap>(L.maps, p.maps.map(m => rekeyed(R.maps, m, map)), mode, PACK_CAP.maps, 40, () => mapId(id('mp')()), report.maps);
  const mergedFeats = mergeFeats(L, p.feats, map, mode, report.feats);
  const mergedStories = mergeNamed<Story>(L.stories, p.stories.map(s => rekeyed(R.stories, s, map)), mode, PACK_CAP.stories, STORY_BOUNDS.name, () => saveId('st', ++seq), report.stories);
  const mergedNpcs = mergeNamed<Npc>(L.npcs, p.npcs.map(n => rekeyed(R.npcs, n, map)), mode, PACK_CAP.npcs, NPC_BOUNDS.name, () => saveId('npc_', ++seq), report.npcs);
  const mergedMonsters = mergeNamed<Monster>(copy(target.monsters), p.monsters.map(m => rekeyed(R.monsters, m, map)), mode, PACK_CAP.monsters, 60, () => saveId('m', ++seq), report.monsters);
  const resolveMonster = (ref: PackSeedOrIdxRef): MonsterId | null => (ref.kind === 'seed' ? seedId<'m'>(ref.slug) : mergedMonsters.map.get(ref.index) ?? null);
  const resolveMap = (ref: PackSeedOrIdxRef | null): MapId | null => (!ref ? null : ref.kind === 'seed' ? seedId<'mp'>(ref.slug) : mergedMaps.map.get(ref.index) ?? null);
  const trimmedIdx: boolean[] = [];
  const resolvedGates: GateBlueprintData[] = p.gates.map(raw => {
    const g = rekeyed(R.gates, raw, map);
    let dropped = false;
    const gMonsters: GateMonster[] = [];
    for (const line of g.monsters) {
      const mid = resolveMonster(line.monster);
      if (mid) gMonsters.push(line.wave ? { monsterId: mid, count: line.count, wave: line.wave } : { monsterId: mid, count: line.count });
      else dropped = true;
    }
    const bossId = g.boss ? resolveMonster(g.boss) : null;
    if (g.boss && !bossId) dropped = true;
    const gNpcs: GateNpc[] = [];
    for (const line of g.npcs) {
      const nid = mergedNpcs.map.get(line.npc.index) ?? null;
      if (nid) gNpcs.push(line.wave ? { npcId: nid, count: line.count, side: line.side, wave: line.wave } : { npcId: nid, count: line.count, side: line.side });
      else dropped = true;
    }
    const mapIdResolved = resolveMap(g.map);
    if (g.map && !mapIdResolved) dropped = true;
    trimmedIdx.push(dropped);
    const difficulty = bossId === null && g.difficulty.boss.at === 'own'
      ? { gate: g.difficulty.gate, boss: { at: 'follows' as const } }
      : g.difficulty;
    return {
      name: g.name,
      rank: g.rank,
      type: g.type,
      mapId: mapIdResolved,
      monsters: gMonsters,
      bossId,
      npcs: gNpcs,
      difficulty,
      solo: g.solo,
      notes: g.notes,
      preset: g.preset,
    };
  });
  const mergedGates = mergeNamed<GateBlueprint>(L.gates, resolvedGates, mode, PACK_CAP.gates, GATE_BOUNDS.name, () => saveId('gt', ++seq), report.gates);
  const trimmedGates: string[] = [];
  for (let i = 0; i < trimmedIdx.length; i++) {
    if (!trimmedIdx[i]) continue;
    const gid = mergedGates.map.get(i);
    if (!gid) continue;
    const kept = mergedGates.list.find(x => x.id === gid);
    if (kept) trimmedGates.push(kept.name);
  }
  const library: Library = {
    statuses,
    items: merged.items,
    catalogId: L.catalogId,
    skills: mergedSkills.list,
    rewards: mergedRewards.list,
    maps: mergedMaps.list,
    feats: mergedFeats,
    stories: mergedStories.list,
    npcs: mergedNpcs.list,
    gates: mergedGates.list,
  };
  const monsters = mergedMonsters.list;
  let out: MergeTarget = { ...target, library, monsters, seq };
  let appliedRules = false, appliedShop = false, appliedTables = false;
  if (p.table) {
    if (tableApply.rules && p.table.rules !== undefined && 'rulesOverrides' in out) {
      let rulesIn = I.rulesOverridesItems(copy(p.table.rules), moved);
      rulesIn = walkDailyStatuses(rulesIn, k => map.get(k) ?? k);
      const nextOv = replaceHouseRules(out.rulesOverrides, rulesIn);
      if (roomRulesFits(nextOv)) {
        out = { ...out, rulesOverrides: nextOv };
        if (Array.isArray(out.hunters)) {
          out = dailiesFollow(out as S & Pick<Save, 'rulesOverrides' | 'hunters'>, rulesOf(nextOv));
        }
        appliedRules = true;
      }
    }
    if (tableApply.tables && p.table.tables !== undefined && 'rulesOverrides' in out) {
      const nextOv = replaceRollTables(out.rulesOverrides, p.table.tables);
      out = { ...out, rulesOverrides: nextOv };
      appliedTables = true;
    }
    if (tableApply.shop && p.table.shop !== undefined && 'shop' in out) {
      const nextShop = [...new Set(
        p.table.shop
          .map(moved)
          .filter(id => isBuiltInItemId(id) || Object.hasOwn(merged.items, id)),
      )].slice(0, SHOP_MAX);
      const isDefault = nextShop.length === DEFAULT_SHOP_IDS.length
        && nextShop.every((id, i) => id === DEFAULT_SHOP_IDS[i]);
      out = withShop(out as MergeTarget & { shop: ItemDefId[] | null }, isDefault ? null : nextShop);
      appliedShop = true;
    }
  }
  const isFullSave = (s: MergeTarget): s is Save => 'heardItems' in s && 'hunters' in s && 'settings' in s;
  return {
    save: (isFullSave(out) ? I.heardStep(out) : out) as S,
    report,
    trimmedGates,
    table: { rules: appliedRules, shop: appliedShop, tables: appliedTables },
  };
}

/** Warning body and bullet lines for the Library full window after a pack merge, or null when everything fit cleanly. */
export function libraryFullWarning(
  report: Readonly<Record<PackKind, Pick<KindMerge, 'full'>>>,
  trimmedGates: readonly string[],
): { readonly body: string | readonly string[]; readonly lines: readonly string[] } | null {
  const skippedLines = PACK_KINDS
    .filter(k => report[k].full)
    .map(k => `${PACK_WORDS[k][2]}: ${report[k].full} skipped (library limit is ${PACK_CAP[k]})`);
  const trimmedLines = trimmedGates
    .map(name => `Ready gate "${name}": imported without linked monsters, NPCs, or map because their lists were full`);
  if (!skippedLines.length && !trimmedLines.length) return null;
  const body: string | readonly string[] = skippedLines.length && trimmedLines.length
    ? [
      'Your library was full, so the skipped entries below were not imported.',
      'The ready gates listed below were imported without links to full lists. Delete some entries in the Workshop and import again.',
    ]
    : trimmedLines.length
      ? 'The ready gates listed below were imported without links to full lists. Delete some entries in the Workshop and import again.'
      : 'Your library was full, so these entries were not imported. Delete some entries in the Workshop and import again.';
  return { body, lines: [...skippedLines, ...trimmedLines] };
}
