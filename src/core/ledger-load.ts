// ledger-load.ts: pure, idempotent one-action campaign loader and staged-fight derivation for The Ledger (Mission 1).
// Ensures Tidewall Cannery Gate with the current Ledger fight card, seeds the four canon story NPCs (Tomas Greer,
// Jin-ho Park, Mara Vance, Sera Lin) into `save.library.npcs` via `src/core/starter.ts`, and resolves their wave-tagged
// party placements (`gate.npcs`) directly onto Tidewall Cannery Gate (repairing PR 193 gates with no veterans on the
// party roster and upgrading unfought older Head Usher gates in place). Derives the GM strip's ordered Cannery fight
// list purely from the gate's own wave roster (`waveRoster`), settled state, and active fight with zero second store. Pure.
import { activeGateWave, hasGateWaves, hasWaveFoes, waveRoster } from './gates/gate.ts';
import type { Gate, GateMonster, GateNpc, GateWave } from './gates/gate.ts';
import { spawnGate } from './gates/world.ts';
import { saveId, seedId } from './ids.ts';
import type { GateId, IdOf, MonsterId, NpcId } from './ids.ts';
import type { LedgerSeat } from './ledger-types.ts';
import { STARTER_MAP_ID } from './registry/maps.ts';
import { SEEDS } from './registry/monsters.ts';
import type { Rules } from './rules.ts';
import type { Save } from './save.ts';
import type { Stamp } from './session-log.ts';
import {
  LEDGER_NPC_NAMES,
  STARTER_GATE,
  buildMissingStarterNpcs,
  buildStarterGate,
  hasStarterGateVeteran,
  repairStarterGateNpcs,
  repairStarterNpcFigures,
  starterGate,
  upgradeStarterGateInPlace,
  upgradeableStarterGate,
} from './starter.ts';

/** Live status of one staged Ledger fight derived from the gate and active fight. */
export type LedgerFightStatus = 'ready' | 'active' | 'done';

/** Derived view of one staged Ledger fight, read directly from `starterGate(save)` and `waveRoster`. */
export type LedgerStagedFight = {
  readonly wave: GateWave;
  readonly title: string;
  readonly gateId: GateId;
  readonly foesSummary: string;
  readonly allyNames: readonly string[];
  readonly status: LedgerFightStatus;
  readonly recommended: boolean;
};

/** Options for `ledgerLoad(save, R, stamp, opts)`. */
export type LedgerLoadOptions = {
  /** When false (active Ledger run), repairs or upgrades an existing gate in place but never spawns a new gate. Defaults to true. */
  readonly allowSpawn?: boolean;
};

/** Result of running `ledgerLoad(save, R, stamp, opts)`. */
export type LedgerLoadResult = {
  readonly save: Save;
  readonly gate: Gate | null;
  readonly addedGate: boolean;
  readonly upgradedGate: boolean;
  readonly repairedRoster: boolean;
  readonly repairedNpcFigures: boolean;
  readonly addedNpcs: readonly string[];
  readonly staged: readonly LedgerStagedFight[];
};

/** The outcome fields of a `ledgerLoad` run, used for toasts and `startLedger` results. */
export type LedgerLoadOutcome = Pick<
  LedgerLoadResult,
  'addedGate' | 'upgradedGate' | 'repairedRoster' | 'addedNpcs'
> & { readonly repairedNpcFigures?: boolean };

/** Plain GM-facing copy constants for one-action Ledger load and staged fights. */
export const LEDGER_LOAD_WORDS = {
  startLoadsNote: 'Tap Start The Ledger to load Tidewall Cannery Gate, 4 ally NPCs, and both Cannery fights.',
  stagedHeading: 'Cannery fights',
  openLedgerButton: 'Open The Ledger',
  roomReadyNote: 'Load Tidewall Cannery Gate, 4 ally NPCs, and both Cannery fights without leaving this room.',
  storiesReadyNote: 'Load Tidewall Cannery Gate, 4 ally NPCs, and both Cannery fights.',
  reloadFightsButton: 'Load Ledger fights',
  editPartyButton: 'Edit party',
  statusReady: 'Ready',
  statusActive: 'Active',
  statusDone: 'Done',
  otherFightHelp: 'Another fight is running. Tap Open active fight to return to Combat.',
  fightTitle: (wave: GateWave): string => (wave === 1 ? 'Fight 1: Brine Dock Skirmish' : 'Fight 2: Packing Floor'),
  runningLine: (summary: string): string => `Running: ${summary}.`,
  startFightButton: (wave: GateWave): string => `Start Fight ${wave}`,
  rerunFightButton: (wave: GateWave): string => `Run Fight ${wave} again`,
  npcsReadyChip: (count: number, total: number = LEDGER_NPC_NAMES.length): string => `${count} of ${total} ally NPCs ready`,
  outcomeLine: (
    result: LedgerLoadOutcome,
    started = false,
  ): string => {
    const n = result.addedNpcs.length;
    const npcPart = n > 0 ? `${n} ally ${n === 1 ? 'NPC' : 'NPCs'}` : '';
    let detail = '';
    if (result.upgradedGate) {
      detail = npcPart
        ? `Upgraded ${STARTER_GATE.name} (monsters, notes, and difficulty replaced) and added ${npcPart}.`
        : `Upgraded ${STARTER_GATE.name} (monsters, notes, and difficulty replaced).`;
    } else if (result.addedGate) {
      detail = npcPart
        ? `Loaded ${STARTER_GATE.name} and ${npcPart}.`
        : `Loaded ${STARTER_GATE.name}.`;
    } else if (result.repairedRoster) {
      detail = npcPart
        ? `Added ${npcPart} and restored the ally roster on ${STARTER_GATE.name}.`
        : `Restored the ally roster on ${STARTER_GATE.name}.`;
    } else if (npcPart) {
      detail = `Added ${npcPart}.`;
    } else if (result.repairedNpcFigures) {
      detail = 'Updated ally map sprites.';
    } else if (!started) {
      return 'Nothing added.';
    }
    return started ? (detail ? `The Ledger started. ${detail}` : 'The Ledger started.') : detail;
  },
} as const;

/** Looks up a built-in seed monster's display name by id, or returns `null` when `id` is not a seed monster. */
export function seedMonsterName(id: string): string | null {
  const seed = SEEDS.find(row => seedId<'m'>(row[0]) === id);
  return seed ? seed[1] : null;
}

/** Formats a counted monster or NPC name such as `3 Brine Goblin Scrappers` or `1 Goblin Chief`. */
export function formatCountedName(count: number, name: string): string {
  return `${count} ${name}${count === 1 ? '' : 's'}`;
}

function monsterNameOf(save: Pick<Save, 'monsters'>, id: MonsterId): string {
  return seedMonsterName(id) ?? save.monsters.find(m => m.id === id)?.name ?? id;
}

function foesSummaryForSlice(
  save: Pick<Save, 'monsters' | 'library'>,
  slice: { readonly monsters: readonly GateMonster[]; readonly bossId: MonsterId | null; readonly npcs: readonly GateNpc[] },
): string {
  const npcById = new Map(save.library.npcs.map(n => [n.id, n.name]));
  const parts = slice.monsters.map(m => formatCountedName(m.count, monsterNameOf(save, m.monsterId)));
  for (const n of slice.npcs) {
    if (n.side !== 'foe') continue;
    const name = npcById.get(n.npcId);
    if (name) parts.push(formatCountedName(n.count, name));
  }
  if (slice.bossId) parts.push(formatCountedName(1, monsterNameOf(save, slice.bossId)));
  return parts.join(', ');
}

/** Counts how many of the four canon Ledger NPCs (`LEDGER_NPC_NAMES`) are currently in `save.library.npcs`. */
export function ledgerNpcCount(save: Pick<Save, 'library'>): number {
  const present = new Set(save.library.npcs.map(n => n.name.toLowerCase()));
  return LEDGER_NPC_NAMES.filter(name => present.has(name.toLowerCase())).length;
}

/**
 * Determines which wave(s) of `gate` are active in `save.fight`, when `save.fight` is linked to `gate`.
 * Inspects wave-unique monster IDs in `save.fightRefs.monsters`, falling back to wave-unique party NPC names from
 * `waveRoster` and then `activeGateWave(gate)`. Reads only existing save fields.
 */
export function activeWaveOfFight(
  save: Pick<Save, 'fight' | 'fightRefs' | 'library'>,
  gate: Gate | null,
): GateWave | 'all' | null {
  if (!save.fight || !gate || save.fightRefs?.gate !== gate.id) return null;
  const w1 = waveRoster(gate, 1);
  const w2 = waveRoster(gate, 2);
  const w1Ids = new Set(w1.monsters.map(m => m.monsterId));
  const w2Ids = new Set([...w2.monsters.map(m => m.monsterId), ...(gate.bossId ? [gate.bossId] : [])]);
  const w1Only = [...w1Ids].filter(id => !w2Ids.has(id));
  const w2Only = [...w2Ids].filter(id => !w1Ids.has(id));
  const activeMids = new Set(Object.values(save.fightRefs?.monsters ?? {}));

  const hasW1 = w1Only.some(id => activeMids.has(id));
  const hasW2 = w2Only.some(id => activeMids.has(id));
  if (hasW1 && hasW2) return 'all';
  if (hasW2) return 2;
  if (hasW1) return 1;

  const npcById = new Map(save.library.npcs.map(n => [n.id, n.name.toLowerCase()]));
  const w1AllyNames = new Set(w1.npcs.filter(n => n.side === 'party').flatMap(n => {
    const nm = npcById.get(n.npcId);
    return nm ? [nm] : [];
  }));
  const w2AllyNames = new Set(w2.npcs.filter(n => n.side === 'party').flatMap(n => {
    const nm = npcById.get(n.npcId);
    return nm ? [nm] : [];
  }));
  const w1OnlyAllies = [...w1AllyNames].filter(nm => !w2AllyNames.has(nm));
  const w2OnlyAllies = [...w2AllyNames].filter(nm => !w1AllyNames.has(nm));
  const activeNpcNames = new Set(
    save.fight.rows
      .filter(r => r.kind === 'hunter' && r.npc !== undefined)
      .map(r => r.name.toLowerCase()),
  );
  const hasF1Ally = w1OnlyAllies.some(nm => activeNpcNames.has(nm));
  const hasF2Ally = w2OnlyAllies.some(nm => activeNpcNames.has(nm));
  if (hasF1Ally && hasF2Ally) return 'all';
  if (hasF2Ally) return 2;
  if (hasF1Ally) return 1;

  const fallback = activeGateWave(gate);
  return fallback === 2 ? 2 : 1;
}

/**
 * Derives the ordered list of staged Cannery fights directly from `starterGate(save)` and its wave roster
 * (`waveRoster`). Returns an empty list when no active current-card Tidewall Cannery Gate exists.
 */
export function ledgerStagedFights(
  save: Pick<Save, 'gates' | 'library' | 'monsters' | 'fight' | 'fightRefs'>,
): readonly LedgerStagedFight[] {
  const gate = starterGate(save as Save);
  if (!gate) return [];
  const waves: GateWave[] = hasGateWaves(gate)
    ? [1, 2]
    : ([1, 2] as const).filter(w => hasWaveFoes(waveRoster(gate, w)));
  if (waves.length === 0) return [];

  const activeWave = activeWaveOfFight(save, gate);
  const anyFightRunning = save.fight !== null;
  const fight1Done = gate.bossFell || gate.fought.length > 0 || gate.xpPaid > 0;
  const fight2Done = gate.bossFell;
  const npcById = new Map(save.library.npcs.map(n => [n.id, n]));

  return waves.map(wave => {
    const slice = waveRoster(gate, wave);
    const isActive = activeWave === 'all' || activeWave === wave;
    const isDone = wave === 1 ? fight1Done : fight2Done;
    const status: LedgerFightStatus = isActive ? 'active' : isDone ? 'done' : 'ready';
    const seenAllyIds = new Set<NpcId>();
    const allyNames: string[] = [];
    for (const entry of slice.npcs) {
      if (entry.side !== 'party') continue;
      if (seenAllyIds.has(entry.npcId)) continue;
      const npc = npcById.get(entry.npcId);
      if (!npc) continue;
      seenAllyIds.add(npc.id);
      allyNames.push(npc.name);
    }
    const recommended = !anyFightRunning && (
      (wave === 1 && status === 'ready')
      || (wave === 2 && fight1Done && status === 'ready')
    );
    return {
      wave,
      title: LEDGER_LOAD_WORDS.fightTitle(wave),
      gateId: gate.id,
      foesSummary: foesSummaryForSlice(save, slice),
      allyNames,
      status,
      recommended,
    };
  });
}

/**
 * Resolves which hunter keys (remote sheet keys when room players are seated, else local hunter ids)
 * prefill a staged Ledger fight. Keeps local GM placeholders and sample hunters out when room players are seated.
 */
export function ledgerFightPartyKeys(
  seats: { readonly from: 'room' | 'phone' | 'none'; readonly seats: readonly { readonly key: string }[] },
  runSeats: readonly Pick<LedgerSeat, 'key'>[] = [],
): readonly string[] {
  if (seats.from === 'room') {
    const keys: string[] = [];
    for (const s of seats.seats) {
      if (!keys.includes(s.key)) keys.push(s.key);
    }
    return keys;
  }
  const source = runSeats.length > 0 ? runSeats : seats.seats;
  const keys: string[] = [];
  for (const s of source) {
    if (!keys.includes(s.key)) keys.push(s.key);
  }
  return keys;
}

/**
 * Pure, idempotent one-action loader for The Ledger:
 * - Seeds any missing canon Ledger NPCs (`Tomas Greer`, `Jin-ho Park`, `Mara Vance`, `Sera Lin`) into
 *   `save.library.npcs` by case-insensitive name (capped to free `LIMITS.libraryNpcs` slots) only when the loader
 *   will place them on the gate (a new gate, an in-place upgrade, or a PR 193 gate with no live veterans).
 * - Repairs `Npc.figure` (`repairStarterNpcFigures`): a library NPC named like one of the four canon allies whose
 *   `figure` is absent gets its canon map sprite, so an old save's allies stop drawing as discs. An explicit `'icon'` or
 *   another sprite stays. It runs whenever the loader goes past its first check (with `allowSpawn: false` it returns
 *   untouched when there is no Tidewall gate to repair or upgrade). `allowSpawn: false` is also the step a staged fight
 *   launch runs first (`ledgerBeforeStagedFight`).
 * - Ensures Tidewall Cannery Gate carries the current Ledger card and its wave-tagged ally NPC roster (`gate.npcs`):
 *   - Repairs an existing current-card gate in the PR 193 shape (none of the four veterans on the gate's party roster)
 *     in place without touching any other gate field; once any veteran is on the party roster, the GM's edits stay
 *     and pruning dangling ids never sets `repairedRoster`.
 *   - Upgrades an unfought older Head Usher Tidewall gate in place (`upgradeableStarterGate`), preserving id/status/
 *     days/map while applying the Ledger card and wave NPC roster.
 *   - When `opts.allowSpawn` is true (default), spawns a fresh Tidewall Cannery Gate when none exists (or beside an
 *     older Head Usher gate that already has a fight started or a fallen boss, leaving that older gate untouched).
 *     When `opts.allowSpawn` is false (active Ledger run), repairs or upgrades in place and never spawns a gate.
 * - Never adds sample hunters, never modifies `save.hunters`, never touches `save.settings` or room seats.
 * - Running it twice changes nothing and returns the exact same `save` reference on the second call.
 */
export function ledgerLoad(
  save: Save,
  R: Rules,
  stamp: Stamp,
  opts: LedgerLoadOptions = {},
): LedgerLoadResult {
  const allowSpawn = opts.allowSpawn !== false;
  const existingGate = starterGate(save);
  const upgradeTarget = existingGate ? null : upgradeableStarterGate(save);

  if (!allowSpawn && !existingGate && !upgradeTarget) {
    return {
      save,
      gate: null,
      addedGate: false,
      upgradedGate: false,
      repairedRoster: false,
      repairedNpcFigures: false,
      addedNpcs: [],
      staged: [],
    };
  }

  let seq = save.seq;
  const next = <P extends string>(prefix: P): IdOf<P> => saveId(prefix, ++seq);

  const repairedExistingNpcs = repairStarterNpcFigures(save.library.npcs);
  const repairedNpcFigures = repairedExistingNpcs !== save.library.npcs;
  const needsRosterRepair = existingGate !== null && !hasStarterGateVeteran(existingGate, repairedExistingNpcs);
  const shouldSeedNpcs = existingGate === null || needsRosterRepair;
  const addedNpcObjs = shouldSeedNpcs ? buildMissingStarterNpcs(save, () => next('npc_'), R) : [];
  const allNpcs = addedNpcObjs.length > 0 ? [...repairedExistingNpcs, ...addedNpcObjs] : [...repairedExistingNpcs];

  let newGateObj: Gate | null = null;
  let upgradedGateObj: Gate | null = null;
  let updatedGateObj: Gate | null = null;
  let repairedRoster = false;

  if (existingGate) {
    const repaired = repairStarterGateNpcs(existingGate, allNpcs);
    if (repaired !== existingGate) {
      updatedGateObj = repaired;
      repairedRoster = needsRosterRepair && hasStarterGateVeteran(repaired, allNpcs);
    }
  } else if (upgradeTarget) {
    upgradedGateObj = upgradeStarterGateInPlace(upgradeTarget, allNpcs, STARTER_MAP_ID);
  } else if (allowSpawn) {
    newGateObj = buildStarterGate(next('g'), save.world.day, allNpcs, STARTER_MAP_ID);
  }

  if (addedNpcObjs.length === 0 && !repairedNpcFigures && !newGateObj && !upgradedGateObj && !updatedGateObj) {
    return {
      save,
      gate: existingGate,
      addedGate: false,
      upgradedGate: false,
      repairedRoster: false,
      repairedNpcFigures: false,
      addedNpcs: [],
      staged: ledgerStagedFights(save),
    };
  }

  const replacedGate = upgradedGateObj ?? updatedGateObj;
  const gates = replacedGate
    ? save.gates.map(g => (g.id === replacedGate.id ? replacedGate : g))
    : save.gates;
  const library = (addedNpcObjs.length > 0 || repairedNpcFigures)
    ? { ...save.library, npcs: allNpcs }
    : save.library;

  let nextSave: Save = {
    ...save,
    seq,
    gates,
    library,
  };
  if (newGateObj) nextSave = spawnGate(nextSave, newGateObj, [], stamp);

  const gate = newGateObj ?? replacedGate ?? existingGate;
  return {
    save: nextSave,
    gate,
    addedGate: newGateObj !== null,
    upgradedGate: upgradedGateObj !== null,
    repairedRoster,
    repairedNpcFigures,
    addedNpcs: addedNpcObjs.map(n => n.name),
    staged: ledgerStagedFights(nextSave),
  };
}

/**
 * The step a staged Cannery fight launch (Start Fight 1 or 2, Edit party on the GM strip) runs first: while a Ledger
 * run is active, the same `ledgerLoad(..., { allowSpawn: false })` pass Open The Ledger runs, so an old save's canon
 * ally NPCs get their `Npc.figure` (`repairStarterNpcFigures`) before their fight rows are built. Never spawns a gate.
 * Returns the exact `save` reference when there is no run or nothing to repair.
 */
export function ledgerBeforeStagedFight(save: Save, R: Rules, stamp: Stamp): Save {
  if (!save.ledger) return save;
  return ledgerLoad(save, R, stamp, { allowSpawn: false }).save;
}
