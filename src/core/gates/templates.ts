// templates.ts: 10 ready-to-run E to A gate templates paired with shipped battle maps (`registry/maps.ts`) and bestiary
// seeds (`registry/monsters.ts`), plus the one atomic save step (`cloneGateTemplate`) that copies a template into
// `save.gates` and ensures its paired map is in `save.library.maps` (reusing an existing map of the same name).
// Pure: no DOM, no storage, no network. Writes strictly through `saveEntry`, `parseGate`, `withDifficulty`, and `spawnGate`.
import type { GateId, MapId, MonsterId } from '../ids.ts';
import { seedId } from '../ids.ts';
import type { Rank, Rules } from '../rules.ts';
import type { Stamp } from '../session-log.ts';
import { isRefused, refuse } from '../save-step.ts';
import type { Refused } from '../save-step.ts';
import { namedLike, saveEntry } from '../library.ts';
import { exampleMapBySlug } from '../registry/maps.ts';
import type { DifficultyLevel } from './difficulty.ts';
import { withDifficulty } from './difficulty.ts';
import type { Gate, GateMonster, GateWave, SPAWN_TYPES } from './gate.ts';
import { parseGate } from './gate.ts';
import type { WorldParts } from './world.ts';
import { spawnGate } from './world.ts';

/** Spawnable gate type allowed on a ready gate template (`normal`, `red`, or `double`). */
export type TemplateGateType = (typeof SPAWN_TYPES)[number];

/** One shipped ready-to-run gate template that clones into a standard editable `Gate` and ensures its paired map exists. */
export type GateTemplate = {
  readonly slug: string;
  readonly name: string;
  readonly rank: Rank;
  readonly type: TemplateGateType;
  readonly mapSlug: string;
  readonly monsters: readonly GateMonster[];
  readonly bossId: MonsterId | null;
  readonly bossDifficulty?: DifficultyLevel;
  readonly notes: string;
};

/** Ranks shown in the Ready gates filter bar (in order after `All`). */
export const TEMPLATE_RANKS: readonly Rank[] = ['E', 'D', 'C', 'B', 'A'];

const mon = (slug: string, count: number, wave?: GateWave): GateMonster =>
  (wave ? { monsterId: seedId<'m'>(slug), count, wave } : { monsterId: seedId<'m'>(slug), count });

/** The 10 shipped E to A ready-to-run gate templates, each paired with a shipped map and existing bestiary seeds. */
export const GATE_TEMPLATES: readonly GateTemplate[] = [
  {
    slug: 'drainage-culvert-crawl',
    name: 'Drainage Culvert Crawl',
    rank: 'E',
    type: 'normal',
    mapSlug: 'drainage-culvert',
    monsters: [
      mon('tunnel-rat', 3, 1),
      mon('tunnel-rat', 2, 2),
    ],
    bossId: seedId<'m'>('sump-troll'),
    notes: 'Flooded storm tunnel with a toxic center drain. Wave 1 clears the rat pack. Wave 2 brings the 2x2 Sump Troll down the crossing.',
  },
  {
    slug: 'sunken-crypt-of-ledger-row',
    name: 'Sunken Crypt of Ledger Row',
    rank: 'E',
    type: 'normal',
    mapSlug: 'sunken-crypt',
    monsters: [
      mon('hollow-thrall', 2, 1),
      mon('ash-wisp', 1, 1),
      mon('rustbone-sentinel', 1, 2),
      mon('ash-wisp', 1, 2),
    ],
    bossId: seedId<'m'>('crypt-warden'),
    bossDifficulty: 1,
    notes: 'Low-visibility vault under Ledger Row with chilling mist in the center. Wave 2 wakes the Crypt Warden behind the sarcophagus walls.',
  },
  {
    slug: 'chitin-warren',
    name: 'Chitin Warren',
    rank: 'E',
    type: 'normal',
    mapSlug: 'chitin-burrows',
    monsters: [
      mon('chitin-ravager', 1, 1),
      mon('mire-stalker', 2, 1),
      mon('mire-stalker', 2, 2),
    ],
    bossId: seedId<'m'>('broodmother-centipede'),
    notes: 'Dark insect tunnels with two acid pools. Wave 1 puts an armored Chitin Ravager on point. Wave 2 opens the Broodmother nest.',
  },
  {
    slug: 'bart-line-nine-outage',
    name: 'BART Line Nine Outage',
    rank: 'E',
    type: 'red',
    mapSlug: 'flooded-subway',
    monsters: [
      mon('goblin', 1),
      mon('goblin-shaman', 1),
      mon('chitin-ravager', 1),
    ],
    bossId: null,
    notes: 'Red gate ambush across two raised subway platforms and a live rail. Single fight with ranged curses and an armored elite.',
  },
  {
    slug: 'moonlit-shrine-ambush',
    name: 'Moonlit Shrine Ambush',
    rank: 'D',
    type: 'normal',
    mapSlug: 'overgrown-courtyard',
    monsters: [
      mon('steel-fanged-lycan', 2, 1),
      mon('goblin-shaman', 1, 1),
      mon('hobgoblin', 1, 2),
    ],
    bossId: seedId<'m'>('kasaka'),
    bossDifficulty: 1,
    notes: 'Stone courtyard with planter cover around a dry fountain. Wave 1 rushes with lycans. Wave 2 unleashes Kasaka with a hobgoblin guard.',
  },
  {
    slug: 'cistern-of-the-blue-fang',
    name: 'Cistern of the Blue Fang',
    rank: 'D',
    type: 'normal',
    mapSlug: 'sunken-cistern',
    monsters: [
      mon('lizardman', 3, 1),
      mon('lizardman', 1, 2),
    ],
    bossId: seedId<'m'>('kasaka'),
    bossDifficulty: 1,
    notes: 'Flooded cistern with a narrow column causeway. Wave 1 holds the bridge with lizardmen. Wave 2 brings Kasaka out of the deep water.',
  },
  {
    slug: 'frostbite-pass',
    name: 'Frostbite Pass',
    rank: 'C',
    type: 'red',
    mapSlug: 'frostbite-gorge',
    monsters: [
      mon('ice-elf', 2, 1),
      mon('stone-golem', 1, 1),
      mon('high-orc', 2, 2),
      mon('ice-elf', 2, 2),
    ],
    bossId: null,
    notes: 'Frozen red gate across three pinched ice lanes. Wave 1 screens archers behind a golem. Wave 2 hits with High Orc warlords and sniper support.',
  },
  {
    slug: 'double-dungeon-obsidian-hall',
    name: 'Double Dungeon: Obsidian Hall',
    rank: 'C',
    type: 'double',
    mapSlug: 'obsidian-antechamber',
    monsters: [
      mon('stone-golem', 2, 1),
      mon('high-orc', 1, 1),
    ],
    bossId: seedId<'m'>('cerberus'),
    bossDifficulty: 1,
    notes: 'Colonnade hall with burning braziers and a hidden second chamber. Wave 1 tests the party with golems. Wave 2 reveals Cerberus on the dais.',
  },
  {
    slug: 'foundry-of-vulcan',
    name: 'Foundry of Vulcan',
    rank: 'B',
    type: 'normal',
    mapSlug: 'cinder-forge',
    monsters: [
      mon('gate-troll', 1, 1),
      mon('demon-knight', 2, 1),
    ],
    bossId: seedId<'m'>('vulcan'),
    bossDifficulty: 1,
    notes: 'Obsidian catwalks over magma channels and molten vents. Wave 1 blocks the bridge with a 2x2 Gate Troll and Demon Knights. Wave 2 faces Vulcan.',
  },
  {
    slug: 'throne-of-the-bloodred-knight',
    name: 'Throne of the Bloodred Knight',
    rank: 'A',
    type: 'normal',
    mapSlug: 'bloodred-throne',
    monsters: [
      mon('giant', 1, 1),
      mon('ant-royal-guard', 1, 1),
    ],
    bossId: seedId<'m'>('igris'),
    bossDifficulty: 1,
    notes: 'Ruined cathedral nave with flanked side aisles and a raised dais. Wave 1 guards the hall with a 2x2 Giant and Ant Royal Guard. Wave 2 faces Igris the Bloodred.',
  },
];

/** Looks up one ready gate template by `slug`, or null when absent. */
export function gateTemplateBySlug(slug: string): GateTemplate | null {
  return GATE_TEMPLATES.find(t => t.slug === slug) ?? null;
}

/** Plain copy for the Ready gates fold on `Gates` and the Gate sheet on `GM -> Live` (`docs/guide/voice.md`). */
export const GATE_TEMPLATE_WORDS = {
  foldTitle: (count: number): string => `Ready gates (${count})`,
  filterLabel: 'Filter ready gates by rank',
  filterAll: 'All',
  startButton: 'Start',
  startFightButton: 'Start fight',
  quickStartButton: 'Quick start',
  editPartyButton: 'Edit party',
  addButton: 'Add to gates',
  activeGatesLabel: 'Active gates',
  noActiveGates: 'No active gates yet.',
  readyGatesLabel: 'Ready gates',
  randomSpawnLabel: 'Random gate and world day',
  openArena: 'Open arena',
  singleFight: 'Single fight',
  twoWaves: '2 waves',
  waveLabel: (wave: 1 | 2): string => `Wave ${wave}`,
  mapLine: (name: string, w: number, h: number, fog: boolean): string =>
    (fog ? `Map: ${name} (${w} by ${h}, fog)` : `Map: ${name} (${w} by ${h})`),
  addedToast: (
    gateName: string,
    mapName: string,
    opts: { readonly mapAdded: boolean; readonly mapSkippedFull: boolean; readonly mapCap: number },
  ): string => {
    if (opts.mapSkippedFull) {
      return `Added ${gateName}. Your map library is full (${opts.mapCap} maps), so it uses the open arena. Delete a map in the Workshop to add ${mapName}.`;
    }
    return opts.mapAdded
      ? `Added ${gateName} and copied map ${mapName}.`
      : `Added ${gateName} using map ${mapName}.`;
  },
} as const;

/** ID generators supplied by the caller (`store.id('g')` and `mapId(store.id('mp'))`). */
export type GateTemplateIds = {
  readonly gateId: () => GateId;
  readonly mapId: () => MapId;
};

/** Result of cloning a ready gate template in one atomic save step. */
export type CloneGateTemplateResult<S> = {
  readonly save: S;
  readonly gate: Gate;
  readonly mapName: string;
  readonly mapAdded: boolean;
  readonly mapReused: boolean;
  readonly mapSkippedFull: boolean;
};

/** Why cloning a ready gate template was refused. */
export type CloneGateTemplateWhy = 'missing';

/**
 * Clones ready gate template `slug` into `save.gates` and ensures its paired battle map exists in `save.library.maps`
 * (reusing an existing library map matched case-insensitively by name, or adding it through `saveEntry` when under
 * `LIMITS.libraryMaps`). If the map library is already full, the gate still spawns on the open arena (`mapId: null`,
 * `mapSkippedFull: true`) so `LIMITS.libraryMaps` is never exceeded.
 */
export function cloneGateTemplate<S extends WorldParts>(
  save: S,
  slug: string,
  ids: GateTemplateIds,
  stamp: Stamp,
  R: Rules,
): CloneGateTemplateResult<S> | Refused<CloneGateTemplateWhy> {
  const tpl = gateTemplateBySlug(slug);
  if (!tpl) return refuse('missing');
  const ex = exampleMapBySlug(tpl.mapSlug, R);
  if (!ex) return refuse('missing');

  let nextLib = save.library;
  let resolvedMapId: MapId | null = null;
  let mapAdded = false;
  let mapReused = false;
  let mapSkippedFull = false;

  const existing = namedLike(save.library.maps, ex.map.name, null);
  if (existing) {
    resolvedMapId = existing.id;
    mapReused = true;
  } else {
    const freshMap = { ...ex.map, id: ids.mapId() };
    const saved = saveEntry(save.library, 'maps', freshMap);
    if (isRefused(saved)) {
      mapSkippedFull = true;
    } else {
      nextLib = saved;
      resolvedMapId = freshMap.id;
      mapAdded = true;
    }
  }

  const today = save.world.day;
  const breakDays = (R.rankTable[tpl.rank] ?? R.rankTable.E).breakDays;
  const base = parseGate({
    id: ids.gateId(),
    name: tpl.name,
    rank: tpl.rank,
    type: tpl.type,
    createdDay: today,
    breakDay: today + breakDays,
    monsters: tpl.monsters.map(m => (m.wave ? { monsterId: m.monsterId, count: m.count, wave: m.wave } : { monsterId: m.monsterId, count: m.count })),
    bossId: tpl.bossId,
    mapId: resolvedMapId,
    notes: tpl.notes,
  });
  if (!base) return refuse('missing');

  const gate = tpl.bossDifficulty !== undefined && base.bossId !== null
    ? withDifficulty(base, [{ type: 'setBoss', level: tpl.bossDifficulty }])
    : base;
  const withLib: S = nextLib === save.library ? save : { ...save, library: nextLib };
  const nextSave = spawnGate(withLib, gate, [], stamp);
  return { save: nextSave, gate, mapName: ex.map.name, mapAdded, mapReused, mapSkippedFull };
}
