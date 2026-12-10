// templates.ts: 10 shipped ready-to-run E to A gate templates plus GM-saved ready gate blueprints (`library.gates`),
// their boundary parsers (`parseGateBlueprint`, `parsePackGate`), state-stripping capture (`blueprintFromGate`), shared
// display rows (`templateRows`), and the one atomic save step (`cloneGateTemplate`) that clones either a shipped
// template or a saved blueprint into `save.gates`.
// Pure: no DOM, no storage, no network. Mints gate ids from `save.seq` (`idsFrom`) and writes through `parseGate`,
// `withDifficulty`, and `spawnGate`.
import type { GateBlueprintId, MapId, MonsterId, NpcId } from '../ids.ts';
import { idsFrom, parseNpcId, seedId } from '../ids.ts';
import { oneOf } from '../one-of.ts';
import { RANKS } from '../rules.ts';
import type { Rank, Rules } from '../rules.ts';
import type { Stamp } from '../session-log.ts';
import { refuse } from '../save-step.ts';
import type { Refused } from '../save-step.ts';
import type { Side } from '../combat/space.ts';
import { mapId as toMapId, mapOf, seedMapBySlug, seedMapId } from '../registry/maps.ts';
import { SEEDS } from '../registry/monsters.ts';
import { NPC_BOUNDS, NPC_SIDES } from '../registry/npcs.ts';
import type { DifficultyLevel, GateDifficulty } from './difficulty.ts';
import { DEFAULT_DIFFICULTY, parseGateDifficulty, withDifficulty } from './difficulty.ts';
import type { Gate, GateMonster, GateNpc, GateWave } from './gate.ts';
import { SPAWN_TYPES, hasGateWaves, monsterId, parseGate } from './gate.ts';
import type { BlueprintPreset } from './preset.ts';
import { NO_PRESET, parseBlueprintPreset, stripPresetState } from './preset.ts';
import type { WorldParts } from './world.ts';
import { spawnGate } from './world.ts';

/** Spawnable gate type allowed on a ready gate template (`normal`, `red`, or `double`). */
export type TemplateGateType = (typeof SPAWN_TYPES)[number];

/** Bounds for a saved ready gate blueprint (matches `parseGate`). */
export const GATE_BLUEPRINT_BOUNDS = { name: 60, notes: 500, lines: 50, count: 999, idMax: 40 } as const;

/** A reusable gate design without live world state (no status, breakDay, xpPaid, fought, bossFell, or hunter preset assignments). */
export type GateBlueprintData = {
  readonly name: string;
  readonly rank: Rank;
  readonly type: TemplateGateType;
  readonly mapId: MapId | null;
  readonly monsters: readonly GateMonster[];
  readonly bossId: MonsterId | null;
  readonly npcs: readonly GateNpc[];
  readonly difficulty: GateDifficulty;
  readonly solo: boolean;
  readonly notes: string;
  readonly preset: BlueprintPreset;
};

/** One GM-saved ready gate stored in `save.library.gates`. */
export type GateBlueprint = GateBlueprintData & { readonly id: GateBlueprintId };

/** A monster or map reference inside an `HS1.` pack: a shipped seed slug or an index into the pack's own list. */
export type PackSeedOrIdxRef =
  | { readonly kind: 'seed'; readonly slug: string }
  | { readonly kind: 'pack'; readonly index: number };

/** An NPC reference inside an `HS1.` pack: an index into the pack's own `npcs` list. */
export type PackIdxRef = { readonly kind: 'pack'; readonly index: number };

/** One monster roster line in a packed gate design. */
export type PackGateMonster = { readonly monster: PackSeedOrIdxRef; readonly count: number; readonly wave?: GateWave };

/** One NPC roster line in a packed gate design. */
export type PackGateNpc = { readonly npc: PackIdxRef; readonly count: number; readonly side: Side; readonly wave?: GateWave };

/** A gate design as carried in an `HS1.` pack: no save ids, only seed slugs and pack list indices. */
export type PackGate = {
  readonly name: string;
  readonly rank: Rank;
  readonly type: TemplateGateType;
  readonly map: PackSeedOrIdxRef | null;
  readonly monsters: readonly PackGateMonster[];
  readonly boss: PackSeedOrIdxRef | null;
  readonly npcs: readonly PackGateNpc[];
  readonly difficulty: GateDifficulty;
  readonly solo: boolean;
  readonly notes: string;
  readonly preset: BlueprintPreset;
};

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

/** Converts one shipped `GateTemplate` into the shared `GateBlueprintData` design shape. */
export function shippedBlueprint(tpl: GateTemplate): GateBlueprintData {
  const difficulty: GateDifficulty = tpl.bossDifficulty !== undefined && tpl.bossId !== null
    ? { gate: DEFAULT_DIFFICULTY.gate, boss: { at: 'own', level: tpl.bossDifficulty } }
    : DEFAULT_DIFFICULTY;
  return {
    name: tpl.name,
    rank: tpl.rank,
    type: tpl.type,
    mapId: seedMapId(tpl.mapSlug),
    monsters: tpl.monsters.map(m => (m.wave ? { monsterId: m.monsterId, count: m.count, wave: m.wave } : { monsterId: m.monsterId, count: m.count })),
    bossId: tpl.bossId,
    npcs: [],
    difficulty,
    solo: false,
    notes: tpl.notes,
    preset: NO_PRESET,
  };
}

// ── blueprint and pack-gate parsers ──
type Rec = Record<string, unknown>;
const isObj = (v: unknown): v is Rec => v !== null && typeof v === 'object' && !Array.isArray(v);
const intLo = (v: unknown, lo: number, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.trunc(v)) : d);
const cutText = (v: unknown, n: number): string => (typeof v === 'string' ? v.slice(0, n) : '');
const SLUG_RE = /^[a-z0-9-]{1,40}$/;
const SEED_MONSTER_IDS: ReadonlySet<MonsterId> = new Set(SEEDS.map(s => seedId<'m'>(s[0])));

/**
 * Reads a stored ready gate blueprint from outside data or a save. Refuses non-objects or blank names.
 * Strips all live gate state (`status`, `fought`, `xpPaid`, `bossFell`, `breakDay`, `createdDay`, `clearedDay`, `classOffer`, `paidAt`, `to`).
 */
export function parseGateBlueprint(value: unknown): GateBlueprintData | null {
  if (!isObj(value)) return null;
  const name = cutText(value.name, GATE_BLUEPRINT_BOUNDS.name).trim();
  if (!name) return null;
  const monsters: GateMonster[] = [];
  for (const raw of Array.isArray(value.monsters) ? value.monsters : []) {
    if (monsters.length >= GATE_BLUEPRINT_BOUNDS.lines) break;
    const mid = isObj(raw) ? monsterId(raw.monsterId) : null;
    if (!mid) continue;
    const wave: GateWave | undefined = raw.wave === 1 || raw.wave === 2 ? raw.wave : undefined;
    const count = Math.min(GATE_BLUEPRINT_BOUNDS.count, intLo(raw.count, 1, 1));
    monsters.push(wave ? { monsterId: mid, count, wave } : { monsterId: mid, count });
  }
  const npcs: GateNpc[] = [];
  for (const raw of Array.isArray(value.npcs) ? value.npcs : []) {
    if (npcs.length >= GATE_BLUEPRINT_BOUNDS.lines) break;
    const nid = isObj(raw) ? parseNpcId(raw.npcId) : null;
    if (!nid) continue;
    const side = oneOf(raw.side, NPC_SIDES, 'party');
    const count = Math.min(NPC_BOUNDS.copies, intLo(raw.count, 1, 1));
    const wave: GateWave | undefined = raw.wave === 1 || raw.wave === 2 ? raw.wave : undefined;
    npcs.push(wave ? { npcId: nid, count, side, wave } : { npcId: nid, count, side });
  }
  const rawMap = value.mapId;
  const mapId = typeof rawMap === 'string' && rawMap.length > 0 && rawMap.length <= GATE_BLUEPRINT_BOUNDS.idMax ? toMapId(rawMap) : null;
  return {
    name,
    rank: oneOf(value.rank, RANKS, 'E'),
    type: oneOf(value.type, SPAWN_TYPES, 'normal'),
    mapId,
    monsters,
    bossId: monsterId(value.bossId),
    npcs,
    difficulty: parseGateDifficulty(value.difficulty),
    solo: value.solo === true,
    notes: cutText(value.notes, GATE_BLUEPRINT_BOUNDS.notes),
    preset: parseBlueprintPreset(value.preset),
  };
}

/** Captures a live `Gate`'s reusable design as a `GateBlueprintData`, stripping live status, progress, and paid/assigned preset state. */
export function blueprintFromGate(gate: Gate, name?: string): GateBlueprintData | null {
  return parseGateBlueprint({
    name: name ?? gate.name,
    rank: gate.rank,
    type: gate.type,
    mapId: gate.mapId,
    monsters: gate.monsters,
    bossId: gate.bossId,
    npcs: gate.npcs,
    difficulty: gate.difficulty,
    solo: gate.solo,
    notes: gate.notes,
    preset: stripPresetState(gate.preset),
  });
}

function parseSeedOrIdxRef(v: unknown, maxPack: number): PackSeedOrIdxRef | null {
  if (!isObj(v)) return null;
  if (v.kind === 'seed' && typeof v.slug === 'string' && SLUG_RE.test(v.slug)) return { kind: 'seed', slug: v.slug };
  if (v.kind === 'pack' && typeof v.index === 'number' && Number.isInteger(v.index) && v.index >= 0 && v.index < maxPack) {
    return { kind: 'pack', index: v.index };
  }
  return null;
}

function parsePackIdxRef(v: unknown, maxPack: number): PackIdxRef | null {
  if (!isObj(v)) return null;
  if (v.kind === 'pack' && typeof v.index === 'number' && Number.isInteger(v.index) && v.index >= 0 && v.index < maxPack) {
    return { kind: 'pack', index: v.index };
  }
  return null;
}

/**
 * Reads a packed gate design at the pack boundary, checking pack index references against the pack's own list sizes.
 * Refuses non-objects or blank names. Out-of-bounds references are dropped safely.
 */
export function parsePackGate(
  value: unknown,
  bounds: { readonly monsters: number; readonly npcs: number; readonly maps: number },
): PackGate | null {
  if (!isObj(value)) return null;
  const name = cutText(value.name, GATE_BLUEPRINT_BOUNDS.name).trim();
  if (!name) return null;
  const monsters: PackGateMonster[] = [];
  for (const raw of Array.isArray(value.monsters) ? value.monsters : []) {
    if (monsters.length >= GATE_BLUEPRINT_BOUNDS.lines) break;
    const ref = isObj(raw) ? parseSeedOrIdxRef(raw.monster, bounds.monsters) : null;
    if (!ref) continue;
    const wave: GateWave | undefined = raw.wave === 1 || raw.wave === 2 ? raw.wave : undefined;
    const count = Math.min(GATE_BLUEPRINT_BOUNDS.count, intLo(raw.count, 1, 1));
    monsters.push(wave ? { monster: ref, count, wave } : { monster: ref, count });
  }
  const npcs: PackGateNpc[] = [];
  for (const raw of Array.isArray(value.npcs) ? value.npcs : []) {
    if (npcs.length >= GATE_BLUEPRINT_BOUNDS.lines) break;
    const ref = isObj(raw) ? parsePackIdxRef(raw.npc, bounds.npcs) : null;
    if (!ref) continue;
    const side = oneOf(raw.side, NPC_SIDES, 'party');
    const count = Math.min(NPC_BOUNDS.copies, intLo(raw.count, 1, 1));
    const wave: GateWave | undefined = raw.wave === 1 || raw.wave === 2 ? raw.wave : undefined;
    npcs.push(wave ? { npc: ref, count, side, wave } : { npc: ref, count, side });
  }
  return {
    name,
    rank: oneOf(value.rank, RANKS, 'E'),
    type: oneOf(value.type, SPAWN_TYPES, 'normal'),
    map: parseSeedOrIdxRef(value.map, bounds.maps),
    monsters,
    boss: parseSeedOrIdxRef(value.boss, bounds.monsters),
    npcs,
    difficulty: parseGateDifficulty(value.difficulty),
    solo: value.solo === true,
    notes: cutText(value.notes, GATE_BLUEPRINT_BOUNDS.notes),
    preset: parseBlueprintPreset(value.preset),
  };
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
  saveAsReadyButton: 'Save as ready gate',
  savePromptTitle: 'Save as ready gate',
  savePromptBody: 'Save the map, monsters, NPCs, difficulty, notes, and clear rewards to reuse or share later. Status and raid progress are left out.',
  savePromptLabel: 'Ready gate name',
  savePromptConfirm: 'Save ready gate',
  savedToast: (name: string): string => `Saved "${name}" to Ready gates.`,
  savedTag: 'Saved',
  shareButton: 'Share',
  deleteButton: 'Delete',
  deleteTitle: (name: string): string => `Delete ready gate "${name}"?`,
  deleteBody: 'Deleting removes this saved ready gate from your library. Active gates already on your Gates list stay unchanged.',
  deleteConfirm: 'Delete ready gate',
  deletedToast: (name: string): string => `Deleted ready gate "${name}".`,
  activeGatesLabel: 'Active gates',
  noActiveGates: 'No active gates yet.',
  readyGatesLabel: 'Ready gates',
  randomSpawnLabel: 'Random gate and world day',
  openArena: 'Open arena',
  missingMapLine: 'Map: Open arena (saved map removed)',
  singleFight: 'Single fight',
  twoWaves: '2 waves',
  redGate: 'Red gate',
  doubleGate: 'Double gate',
  waveLabel: (wave: 1 | 2): string => `Wave ${wave}`,
  mapLine: (name: string, w: number, h: number, fog: boolean): string =>
    (fog ? `Map: ${name} (${w} by ${h}, fog)` : `Map: ${name} (${w} by ${h})`),
  addedToast: (gateName: string, mapName: string): string =>
    `Added ${gateName} using map ${mapName}.`,
} as const;

/** Missing references dropped while cloning a saved ready gate into `save.gates`. */
export type CloneDropped = {
  readonly monsters: number;
  readonly boss: boolean;
  readonly npcs: number;
  readonly map: boolean;
};

/** Plain notice describing any missing references dropped while cloning a saved ready gate, or null when nothing was dropped. */
export function droppedNotice(d: CloneDropped): string | null {
  const parts: string[] = [];
  if (d.monsters > 0) parts.push(d.monsters === 1 ? '1 missing monster line was dropped.' : `${d.monsters} missing monster lines were dropped.`);
  if (d.boss) parts.push('The missing boss was dropped.');
  if (d.npcs > 0) parts.push(d.npcs === 1 ? '1 missing NPC line was dropped.' : `${d.npcs} missing NPC lines were dropped.`);
  if (d.map) parts.push('The missing map was replaced with Open arena.');
  return parts.length ? parts.join(' ') : null;
}

/** Derived display row for one ready gate (shipped template or GM-saved blueprint), shared by Gates (`Ready gates`) and GM Live (`Gate sheet`). */
export type TemplateRow = {
  readonly template: GateTemplate | null;
  readonly design: GateBlueprintData;
  readonly slug: string;
  readonly custom: boolean;
  readonly name: string;
  readonly rank: Rank;
  readonly type: TemplateGateType;
  readonly waved: boolean;
  readonly wavesText: string;
  readonly mapName: string;
  readonly mapLine: string;
  readonly mapMissing: boolean;
  /** Compact metadata line for the GM Gate sheet: `[Saved · ]<Map> · <Waves>[ · Red gate | Double gate]`. */
  readonly meta: string;
};

type TemplateRowSave = {
  readonly library: {
    readonly gates: readonly GateBlueprint[];
    readonly maps: readonly import('../registry/maps.ts').BattleMap[];
  };
};

function rowOf(
  design: GateBlueprintData,
  slug: string,
  custom: boolean,
  template: GateTemplate | null,
  R: Rules,
  save?: TemplateRowSave,
): TemplateRow {
  const map = design.mapId ? (save ? mapOf(save, design.mapId, R) : template ? seedMapBySlug(template.mapSlug, R) : null) : null;
  const mapMissing = design.mapId !== null && map === null;
  const waved = hasGateWaves({ monsters: [...design.monsters], bossId: design.bossId, npcs: [...design.npcs] });
  const wavesText = waved ? GATE_TEMPLATE_WORDS.twoWaves : GATE_TEMPLATE_WORDS.singleFight;
  const mapName = map ? map.name : GATE_TEMPLATE_WORDS.openArena;
  const mapLine = map ? GATE_TEMPLATE_WORDS.mapLine(map.name, map.w, map.h, map.fog) : (mapMissing ? GATE_TEMPLATE_WORDS.missingMapLine : '');
  const meta = [
    ...(custom ? [GATE_TEMPLATE_WORDS.savedTag] : []),
    mapName,
    wavesText,
    ...(design.type === 'red' ? [GATE_TEMPLATE_WORDS.redGate] : design.type === 'double' ? [GATE_TEMPLATE_WORDS.doubleGate] : []),
  ].join(' · ');
  return { template, design, slug, custom, name: design.name, rank: design.rank, type: design.type, waved, wavesText, mapName, mapLine, mapMissing, meta };
}

/** Builds derived display rows for GM-saved ready gates (first, when `save` is passed) and the 10 shipped templates, optionally filtered by `rank`. */
export function templateRows(R: Rules, rank?: Rank | 'all', save?: TemplateRowSave): readonly TemplateRow[] {
  const keep = (r: Rank): boolean => !rank || rank === 'all' || r === rank;
  const saved = save ? save.library.gates.filter(g => keep(g.rank)).map(g => rowOf(g, g.id, true, null, R, save)) : [];
  const shipped = GATE_TEMPLATES.filter(t => keep(t.rank)).map(t => rowOf(shippedBlueprint(t), t.slug, false, t, R, save));
  return [...saved, ...shipped];
}

/** Result of cloning a ready gate (shipped template or saved blueprint) in one atomic save step. */
export type CloneGateTemplateResult<S> = {
  readonly save: S;
  readonly gate: Gate;
  readonly mapName: string;
  readonly dropped: CloneDropped;
};

/** Why cloning a ready gate was refused. */
export type CloneGateTemplateWhy = 'missing';

/**
 * Clones a ready gate (`slugOrId`: either a GM-saved blueprint id `gt<n>` in `save.library.gates` or a shipped template
 * slug in `GATE_TEMPLATES`) into `save.gates`. Shipped maps resolve by reference (`seed:<slug>`) without copying into
 * `save.library.maps`. Missing custom monsters, boss, NPCs, or maps on a saved blueprint are dropped and reported in
 * `dropped`. Mints the new gate id from `save.seq` (`idsFrom`) and writes `seq` back.
 */
export function cloneGateTemplate<S extends WorldParts>(
  save: S,
  slugOrId: string,
  stamp: Stamp,
  R: Rules,
): CloneGateTemplateResult<S> | Refused<CloneGateTemplateWhy> {
  const custom = save.library.gates.find(g => g.id === slugOrId) ?? null;
  const tpl = custom ? null : gateTemplateBySlug(slugOrId);
  if (!custom && !tpl) return refuse('missing');
  const design = custom ?? shippedBlueprint(tpl!);

  const map = design.mapId ? mapOf(save, design.mapId, R) : null;
  if (tpl && !map) return refuse('missing');
  const droppedMap = design.mapId !== null && map === null;

  const customMonsterIds = new Set(save.monsters.map(m => m.id));
  const hasMonster = (id: MonsterId): boolean => SEED_MONSTER_IDS.has(id) || customMonsterIds.has(id);
  const npcIds = new Set(save.library.npcs.map(n => n.id));

  let droppedMonsters = 0;
  const monsters: GateMonster[] = [];
  for (const m of design.monsters) {
    if (hasMonster(m.monsterId)) monsters.push(m.wave ? { monsterId: m.monsterId, count: m.count, wave: m.wave } : { monsterId: m.monsterId, count: m.count });
    else droppedMonsters++;
  }
  const droppedBoss = design.bossId !== null && !hasMonster(design.bossId);
  const bossId = droppedBoss ? null : design.bossId;

  let droppedNpcs = 0;
  const npcs: GateNpc[] = [];
  for (const n of design.npcs) {
    if (npcIds.has(n.npcId)) npcs.push(n.wave ? { npcId: n.npcId, count: n.count, side: n.side, wave: n.wave } : { npcId: n.npcId, count: n.count, side: n.side });
    else droppedNpcs++;
  }

  const ids = idsFrom(save.seq);
  const today = save.world.day;
  const breakDays = (R.rankTable[design.rank] ?? R.rankTable.E).breakDays;
  const difficulty: GateDifficulty = bossId === null && design.difficulty.boss.at === 'own'
    ? { gate: design.difficulty.gate, boss: { at: 'follows' } }
    : design.difficulty;
  const base = parseGate({
    id: ids.next('g'),
    name: design.name,
    rank: design.rank,
    type: design.type,
    createdDay: today,
    breakDay: today + breakDays,
    monsters,
    bossId,
    npcs,
    mapId: map ? map.id : null,
    notes: design.notes,
    solo: design.solo,
    preset: stripPresetState(design.preset),
    difficulty,
  });
  if (!base) return refuse('missing');

  const gate = tpl && tpl.bossDifficulty !== undefined && base.bossId !== null
    ? withDifficulty(base, [{ type: 'setBoss', level: tpl.bossDifficulty }])
    : base;
  const nextSave = spawnGate({ ...save, seq: ids.seq() }, gate, [], stamp);
  return {
    save: nextSave,
    gate,
    mapName: map ? map.name : GATE_TEMPLATE_WORDS.openArena,
    dropped: { monsters: droppedMonsters, boss: droppedBoss, npcs: droppedNpcs, map: droppedMap },
  };
}
