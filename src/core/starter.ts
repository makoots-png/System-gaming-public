// starter.ts: what first-run setup does to the save. The seed hunter a new install starts with (`seed: true`, made by
// `starterHunter` in save.ts) either becomes the player's own (`ownSeed`) or makes way for the starter campaign
// (`starterCampaign`): optional sample hunters with their job, stats, skills, gear and `Cap: 9` display and one
// deterministic two-wave gate (`Tidewall Cannery Gate`), in one atomic step so `store.apply` writes all of it or none.
// Pure: every id comes from the save's `seq`.
import { SHOP_ITEMS, STARTER_GEAR } from './registry/items.ts';
import type { ItemSeed } from './registry/items.ts';
import type { ItemGrant } from './registry/item-book.ts';
import { STARTER_SKILLS, skillOf } from './registry/skills.ts';
import type { SkillDef } from './registry/skills.ts';
import { confirm, raiseMany, setCapDisplay } from './hunter/progress.ts';
import type { StatPoints } from './hunter/progress.ts';
import { setJob } from './hunter/classes.ts';
import { learnSkill } from './hunter/skills-held.ts';
import { equip, putItem } from './hunter/inventory.ts';
import { refill } from './hunter/vitals.ts';
import { hunterSheet } from './hunter/sheet.ts';
import { neutralSeed } from './hunter/identity.ts';
import { can, newGate, parseGate } from './gates/gate.ts';
import type { Gate, GateMonster, GateNpc, GateType, GateWave } from './gates/gate.ts';
import type { Side } from './combat/space.ts';
import type { GateDifficulty } from './gates/difficulty.ts';
import { spawnGate } from './gates/world.ts';
import { chooseMode } from './role.ts';
import { told } from './session-log.ts';
import type { Stamp } from './session-log.ts';
import { isRefused, refuse } from './save-step.ts';
import type { Refused } from './save-step.ts';
import { LIMITS, makeHunter } from './save.ts';
import type { Hunter, Rank, Save } from './save.ts';
import { newNpc } from './registry/npcs.ts';
import type { Npc } from './registry/npcs.ts';
import type { IconKey } from './registry/icons.ts';
import { TIDEWALL_CANNERY_MAP, starterBattleMap } from './registry/maps.ts';
import type { BattleMap } from './registry/maps.ts';
import type { Rules } from './rules.ts';
import { LEDGER_WORDS } from './ledger-copy.ts';
import { builtInItemId, saveId, seedId } from './ids.ts';
import type { GateId, IdOf, MapId, MonsterId, NpcId } from './ids.ts';

/** The hunter a new install starts with, while first-run setup has not replaced it or made it the player's. */
export const seedOf = (save: Save): Hunter | null => save.hunters.find(h => h.seed === true) ?? null;

/** The seed hunter becomes the player's own: neutral, named, with the job given. A save with no seed is answered as it is. */
export function ownSeed(save: Save, name: string, job = ''): Save {
  const seed = seedOf(save);
  return seed ? { ...save, hunters: save.hunters.map(h => (h === seed ? neutralSeed(h, name || 'Hunter', job) : h)) } : save;
}

const HEALTH_POTION_E: ItemSeed = (() => {
  const found = SHOP_ITEMS.find(i => i.defId === builtInItemId('health-potion-e'));
  if (!found) throw new Error('missing built-in Health Potion (E)');
  return found;
})();

/** One sample hunter definition for the starter campaign. An empty `stats` plan leaves creation points unspent. */
export type StarterPregen = {
  readonly name: string;
  readonly job: string;
  readonly stats: StatPoints;
  readonly skills: readonly SkillDef[];
  readonly items: readonly ItemSeed[];
};

// Four zero-collision sample hunters: Dolan (Tanker), Nadia (Ranger), Bram (Healer), and Tessa (Mage with 12 unspent
// points for creation practice during solo testing). Each begins with `capDisplay: 'E'` (`Cap: 9`) and healing.
export const PREGENS: readonly StarterPregen[] = [
  {
    name: 'Dolan Kestrel',
    job: 'Tanker',
    stats: { vit: 8, str: 4 },
    skills: [STARTER_SKILLS.shieldWall, STARTER_SKILLS.ironSkin],
    items: [STARTER_GEAR.towerShield, HEALTH_POTION_E],
  },
  {
    name: 'Nadia Cho',
    job: 'Ranger',
    stats: { agi: 8, ctl: 4 },
    skills: [STARTER_SKILLS.markedShot, STARTER_SKILLS.trailsense],
    items: [STARTER_GEAR.huntingBow, HEALTH_POTION_E],
  },
  {
    name: 'Bram Halstead',
    job: 'Healer',
    stats: { pre: 8, dis: 4 },
    skills: [STARTER_SKILLS.mendingAura],
    items: [HEALTH_POTION_E, STARTER_GEAR.manaPotion],
  },
  {
    name: 'Tessa Corbin',
    job: 'Mage',
    stats: {},
    skills: [STARTER_SKILLS.arcBolt, STARTER_SKILLS.manaSense],
    items: [STARTER_GEAR.manaPotion, HEALTH_POTION_E],
  },
];

/** Name of the sample hunter who starts with unspent creation points for solo testing. */
export const STARTER_UNSPENT_HUNTER = 'Tessa Corbin';

/** One authored NPC placement on `STARTER_GATE`, resolved to a library NPC id by case-insensitive name at load time. */
export type StarterGateNpc = {
  readonly name: string;
  readonly count: number;
  readonly side: Side;
  readonly wave: GateWave;
};

/** Fixed authored E-rank gate for The Ledger (Mission 1): Day 6 of 7 (`breakDay: today + 1`), two cannery waves with wave-tagged ally NPCs, no fight-triggered class offer (offers open at the pier). */
export const STARTER_GATE: {
  readonly name: string;
  readonly rank: Rank;
  readonly type: GateType;
  readonly classOffer: boolean;
  readonly difficulty: GateDifficulty;
  readonly bossId: MonsterId;
  readonly monsters: readonly GateMonster[];
  readonly npcs: readonly StarterGateNpc[];
  readonly notes: string;
} = {
  name: 'Tidewall Cannery Gate',
  rank: 'E',
  type: 'normal',
  classOffer: false,
  difficulty: { gate: { at: 'set', level: 3 }, boss: { at: 'own', level: 1 } },
  bossId: seedId<'m'>('ledger-goblin-chief'),
  monsters: [
    { monsterId: seedId<'m'>('brine-goblin-scrapper'), count: 3, wave: 1 },
    { monsterId: seedId<'m'>('harpoon-skirmisher'), count: 1, wave: 1 },
    { monsterId: seedId<'m'>('brine-goblin-scrapper'), count: 2, wave: 2 },
    { monsterId: seedId<'m'>('packing-brute'), count: 1, wave: 2 },
    { monsterId: seedId<'m'>('bone-shaman'), count: 1, wave: 2 },
  ],
  npcs: [
    { name: 'Tomas Greer', count: 1, side: 'party', wave: 1 },
    { name: 'Mara Vance', count: 1, side: 'party', wave: 1 },
    { name: 'Jin-ho Park', count: 1, side: 'party', wave: 2 },
    { name: 'Sera Lin', count: 1, side: 'party', wave: 2 },
  ],
  notes: 'Day 6 of 7 at the Tidewall loading bay. Wave 1: Brine Dock Skirmish (with Tomas Greer and Mara Vance). Wave 2: Packing Floor (with Jin-ho Park and Sera Lin, Goblin Chief boss). Class offers open at the pier after the hall.',
};

/** One next-step instruction pointing the GM at The Ledger after loading or reloading the starter campaign. */
export const STARTER_NEXT = `Open GM -> ${LEDGER_WORDS.gmSectionTitle}, check that ${LEDGER_WORDS.gmReadySeatsLabel} names each player's hunter, and tap ${LEDGER_WORDS.gmStartButton}.`;

/** One seeded Ledger ally NPC definition for the starter campaign. */
export type StarterNpc = {
  readonly name: string;
  readonly archetype: Npc['archetype'];
  readonly icon: IconKey;
  readonly skills: readonly SkillDef[];
  readonly notes: string;
};

/** The four canon Ledger veterans seeded into `save.library.npcs` as E-rank Support allies. */
export const STARTER_NPCS: readonly StarterNpc[] = [
  { name: 'Tomas Greer', archetype: 'brute', icon: 'sword', skills: [], notes: 'Ledger Fight 1 veteran (Fighter).' },
  { name: 'Jin-ho Park', archetype: 'skirmisher', icon: 'dagger', skills: [], notes: 'Ledger Fight 2 veteran (Assassin).' },
  { name: 'Mara Vance', archetype: 'brute', icon: 'shield', skills: [STARTER_SKILLS.shieldWall], notes: 'Ledger Fight 1 veteran (Tanker).' },
  { name: 'Sera Lin', archetype: 'caster', icon: 'heal', skills: [STARTER_SKILLS.mendingAura], notes: 'Ledger Fight 2 veteran (Healer).' },
];

/** Canonical names of the four Ledger story NPCs seeded as E-rank Support allies (never player seats). */
export const LEDGER_NPC_NAMES: readonly string[] = STARTER_NPCS.map(n => n.name);

/** Options for loading the starter campaign. `includePregens` defaults to true (4 sample hunters). */
export type StarterOptions = { readonly includePregens?: boolean };

/** Status of any older still-to-be-cleared Tidewall Cannery Gate when the current Ledger gate is missing. */
export type LegacyStarterGateState = 'none' | 'upgrade' | 'keep';

/** Which parts of the starter campaign `save` is missing for the requested options. */
export type StarterMissing = {
  readonly gate: boolean;
  readonly map?: boolean;
  readonly legacyGate: LegacyStarterGateState;
  readonly pregens: readonly StarterPregen[];
  readonly npcs: readonly StarterNpc[];
  readonly replaceSeed: boolean;
};

/** Why the starter campaign cannot be written: everything requested is already loaded or validation failed. */
export type StarterRefusal = Refused<'already' | 'pregen' | 'gate'>;

const isStarterGateName = (g: Pick<Gate, 'name'>): boolean =>
  g.name.toLowerCase() === STARTER_GATE.name.toLowerCase();

/** Whether `gate` matches the current Ledger `STARTER_GATE` fight card (boss, classOffer, monster waves, and when `npcs` is given, the resolved wave NPC roster). */
export function gateMatchesStarterCard(
  gate: Pick<Gate, 'bossId' | 'monsters' | 'classOffer' | 'npcs'>,
  npcs?: readonly Pick<Npc, 'id' | 'name'>[],
): boolean {
  if (gate.bossId !== STARTER_GATE.bossId) return false;
  if (gate.classOffer !== STARTER_GATE.classOffer) return false;
  if (gate.monsters.length !== STARTER_GATE.monsters.length) return false;
  const monstersMatch = STARTER_GATE.monsters.every((m, i) => {
    const g = gate.monsters[i]!;
    return g.monsterId === m.monsterId && g.count === m.count && g.wave === m.wave;
  });
  if (!monstersMatch) return false;
  if (npcs !== undefined) {
    const expected = resolveStarterGateNpcs(npcs);
    if (expected.length !== STARTER_GATE.npcs.length || gate.npcs.length !== expected.length) return false;
    return expected.every(want =>
      gate.npcs.some(
        entry => entry.npcId === want.npcId && entry.count === want.count && entry.side === want.side && entry.wave === want.wave,
      ),
    );
  }
  return true;
}

/**
 * Whether `g` is unfought in `save`: not marked `raiding`, boss fall not recorded, no settled fight participants or
 * paid XP, and no active or unsettled fight currently linked to it.
 */
export function isGateUnfought(save: Pick<Save, 'fight' | 'fightRefs'>, g: Gate): boolean {
  return g.status !== 'raiding'
    && !g.bossFell
    && g.fought.length === 0
    && g.xpPaid === 0
    && !(save.fight !== null && save.fightRefs?.gate === g.id);
}

/** The still-to-be-cleared starter gate (`detected`, `raiding`, or `broken`) in `save` carrying the current Ledger card (`STARTER_GATE.bossId`), or `null`. */
export function starterGate(save: Save): Gate | null {
  return save.gates.find(g => can(g, 'clear') && isStarterGateName(g) && g.bossId === STARTER_GATE.bossId) ?? null;
}

/** A cleared starter gate (`status === 'cleared'`) in `save` carrying the current Ledger card (`STARTER_GATE.bossId`), or `null`. */
export function clearedStarterGate(save: Pick<Save, 'gates'>): Gate | null {
  return save.gates.find(g => g.status === 'cleared' && isStarterGateName(g) && g.bossId === STARTER_GATE.bossId) ?? null;
}

/**
 * Finds an older still-to-be-cleared Tidewall Cannery Gate (`can(g, 'clear')`, canonical name, different `bossId`)
 * that is still unfought (`isGateUnfought`) so `starterCampaign` can upgrade it in place; or `null`.
 */
export function upgradeableStarterGate(save: Save): Gate | null {
  if (starterGate(save) !== null) return null;
  return save.gates.find(
    g => can(g, 'clear') && isStarterGateName(g) && g.bossId !== STARTER_GATE.bossId && isGateUnfought(save, g),
  ) ?? null;
}

/**
 * Status of any older still-to-be-cleared Tidewall Cannery Gate when the current Ledger gate is missing:
 * `'upgrade'` if an unfought older gate can be upgraded in place, `'keep'` if an older gate has a fight started or
 * boss fall recorded and must stay untouched while a new Ledger gate is added, or `'none'`.
 */
export function legacyStarterGateState(save: Save): LegacyStarterGateState {
  if (starterGate(save) !== null) return 'none';
  if (upgradeableStarterGate(save) !== null) return 'upgrade';
  const blocked = save.gates.some(g => can(g, 'clear') && isStarterGateName(g) && g.bossId !== STARTER_GATE.bossId);
  return blocked ? 'keep' : 'none';
}

/** What parts of the starter campaign `save` does not have yet for `options` (by canonical name, case-insensitive). Only a still-to-be-cleared gate (`detected`, `raiding`, or `broken`) carrying `STARTER_GATE.bossId` counts as present, and missing Ledger NPCs and the Tidewall Cannery map are capped to free slots under `LIMITS.libraryNpcs` and `LIMITS.libraryMaps`. */
export function starterMissing(save: Save, options: StarterOptions = {}): StarterMissing {
  const includePregens = options.includePregens !== false;
  const hasGate = starterGate(save) !== null;
  const legacyGate = legacyStarterGateState(save);
  const seed = seedOf(save);
  const replaceSeed = !save.settings.onboarded && !hasGate && legacyGate === 'none' && seed !== null;
  const keptHunters = replaceSeed ? save.hunters.filter(h => h !== seed) : save.hunters;
  const existingNames = new Set(keptHunters.map(h => h.name.toLowerCase()));
  const pregens = includePregens ? PREGENS.filter(p => !existingNames.has(p.name.toLowerCase())) : [];
  const existingNpcNames = new Set(save.library.npcs.map(n => n.name.toLowerCase()));
  const freeNpcSlots = Math.max(0, LIMITS.libraryNpcs - save.library.npcs.length);
  const npcs = STARTER_NPCS
    .filter(spec => !existingNpcNames.has(spec.name.toLowerCase()))
    .slice(0, freeNpcSlots);
  const map = !hasStarterMap(save.library.maps) && save.library.maps.length < LIMITS.libraryMaps;
  return { gate: !hasGate, map, legacyGate, pregens, npcs, replaceSeed };
}

const joinWords = (parts: readonly string[]): string =>
  parts.length <= 1 ? (parts[0] ?? '') : parts.length === 2 ? `${parts[0]} and ${parts[1]}` : `${parts.slice(0, -1).join(', ')}, and ${parts[parts.length - 1]}`;

const extraAddedParts = (missing: StarterMissing): string[] => {
  const parts: string[] = [];
  if (missing.pregens.length > 0) {
    parts.push(`${missing.pregens.length} sample ${missing.pregens.length === 1 ? 'hunter' : 'hunters'}`);
  }
  if (missing.npcs.length > 0) {
    parts.push(`${missing.npcs.length} Ledger ${missing.npcs.length === 1 ? 'NPC' : 'NPCs'}`);
  }
  if (!missing.gate && missing.map) {
    parts.push(`${TIDEWALL_CANNERY_MAP.name} map`);
  }
  return parts;
};

/** Plain list of what `missing` adds or upgrades, for the session log and post-load message. */
export function starterAddedList(missing: StarterMissing): string {
  const parts: string[] = [];
  if (missing.gate) {
    parts.push(`${STARTER_GATE.name} (${STARTER_GATE.rank})`);
  }
  parts.push(...extraAddedParts(missing));
  return joinWords(parts);
}

/** Plain copy for the starter campaign reload controls and dialog. */
export const STARTER_WORDS = {
  tag: '! Starter campaign',
  title: 'Load starter campaign',
  button: 'Load starter campaign',
  cancel: 'Cancel',
  pregensLabel: 'Include 4 sample hunters',
  pregensHelp: 'Uncheck when each player makes a hunter on their own phone.',
  lobbyTitle: 'Starter campaign',
  lobbyHint: `Load ${STARTER_GATE.name} and optional sample hunters for ${LEDGER_WORDS.gmSectionTitle}.`,
} as const;

/** Dialog body describing what a starter load will add or upgrade without overwriting unrelated data. */
export function starterConfirmBody(missing: StarterMissing): string {
  const npcText = missing.npcs.length > 0
    ? `${missing.npcs.length} Ledger ${missing.npcs.length === 1 ? 'NPC' : 'NPCs'}`
    : '';
  if (missing.gate) {
    if (missing.legacyGate === 'upgrade') {
      const upgradeBase = `Upgrade the older ${STARTER_GATE.name} in Gates to the Ledger fight card (new monsters, notes and difficulty, and no class offer before the pier)`;
      return npcText
        ? `${upgradeBase} and add ${npcText}. Your existing hunters, other gates, NPCs, and stories stay.`
        : `${upgradeBase}. Your existing hunters, other gates, and stories stay.`;
    }
    if (missing.legacyGate === 'keep') {
      const keepBase = `Your older ${STARTER_GATE.name} in Gates is marked as raiding or already has a fight or a fallen boss, so it stays as it is.`;
      return npcText
        ? `${keepBase} Add a new ${STARTER_GATE.name} (${STARTER_GATE.rank}-rank) with the Ledger fight card and ${npcText}. Your existing hunters, gates, NPCs, and stories stay.`
        : `${keepBase} Add a new ${STARTER_GATE.name} (${STARTER_GATE.rank}-rank) with the Ledger fight card. Your existing hunters, gates, and stories stay.`;
    }
    return npcText
      ? `Add ${STARTER_GATE.name} (${STARTER_GATE.rank}-rank) and ${npcText} to this campaign. Your existing hunters, gates, NPCs, and stories stay.`
      : `Add ${STARTER_GATE.name} (${STARTER_GATE.rank}-rank) to this campaign. Your existing hunters, gates, and stories stay.`;
  }
  if (npcText && missing.pregens.length > 0) {
    return `${STARTER_GATE.name} is already in this campaign. You can add ${npcText} and the missing sample hunters. Your existing hunters, gates, NPCs, and stories stay.`;
  }
  if (npcText) {
    return `${STARTER_GATE.name} is already in this campaign. Add ${npcText} to your NPC library. Your existing hunters, gates, NPCs, and stories stay.`;
  }
  if (missing.map && missing.pregens.length > 0) {
    return `${STARTER_GATE.name} is already in this campaign. You can add the ${TIDEWALL_CANNERY_MAP.name} map and the missing sample hunters. Your existing hunters, gates, maps, and stories stay.`;
  }
  if (missing.map) {
    return `${STARTER_GATE.name} is already in this campaign. Add the ${TIDEWALL_CANNERY_MAP.name} battle map to your library. Your existing hunters, gates, maps, and stories stay.`;
  }
  return `${STARTER_GATE.name} is already in this campaign. You can still add the missing sample hunters.`;
}

/** Toast message after a successful starter load, naming what was added or upgraded and pointing to The Ledger. */
export function starterLoadedMessage(missing: StarterMissing): string {
  if (missing.gate && missing.legacyGate === 'upgrade') {
    const extras = joinWords(extraAddedParts(missing));
    const base = `Upgraded the older ${STARTER_GATE.name} in Gates to the Ledger fight card (new monsters, notes and difficulty, and no class offer before the pier)`;
    return extras ? `${base}, and added ${extras}. ${STARTER_NEXT}` : `${base}. ${STARTER_NEXT}`;
  }
  if (missing.gate && missing.legacyGate === 'keep') {
    const extras = joinWords(extraAddedParts(missing));
    const base = `Left the older ${STARTER_GATE.name} as it is and added a new ${STARTER_GATE.name} (${STARTER_GATE.rank}) with the Ledger fight card`;
    return extras ? `${base}, plus ${extras}. ${STARTER_NEXT}` : `${base}. ${STARTER_NEXT}`;
  }
  return `Added ${starterAddedList(missing)}. ${STARTER_NEXT}`;
}

/** Refusal messages for `ui.wrote` when `starterCampaign` refuses a write. */
export const STARTER_REFUSAL_WORDS: Readonly<Record<StarterRefusal['why'], string>> = {
  already: `The starter campaign is already loaded. ${STARTER_NEXT}`,
  gate: 'Could not load the starter campaign. Check your rules in the GM tab, then try again.',
  pregen: 'Could not load the starter campaign. Check your rules in the GM tab, then try again.',
};

/**
 * Resolves `STARTER_GATE.npcs` (authored by stable NPC name and wave) into `GateNpc` entries pointing at the matching
 * library NPC ids (matched case-insensitively by name). Entries whose NPC is absent from `npcs` are omitted so the
 * gate never stores a dangling NPC id.
 */
export function resolveStarterGateNpcs(npcs: readonly Pick<Npc, 'id' | 'name'>[]): GateNpc[] {
  const byLower = new Map<string, NpcId>();
  for (const n of npcs) {
    const key = n.name.toLowerCase();
    if (!byLower.has(key)) byLower.set(key, n.id);
  }
  const out: GateNpc[] = [];
  for (const entry of STARTER_GATE.npcs) {
    const npcId = byLower.get(entry.name.toLowerCase());
    if (!npcId) continue;
    out.push({ npcId, count: entry.count, side: entry.side, wave: entry.wave });
  }
  return out;
}

/**
 * Whether `gate` has at least one live canon Ledger veteran (`STARTER_GATE.npcs`) on its party roster in `npcs`.
 * When false, the gate is in the PR 193 shape (no veterans on the party roster) and eligible for roster repair.
 */
export function hasStarterGateVeteran(
  gate: Pick<Gate, 'npcs'>,
  npcs: readonly Pick<Npc, 'id' | 'name'>[],
): boolean {
  const desiredIds = new Set(resolveStarterGateNpcs(npcs).map(d => d.npcId));
  return gate.npcs.some(entry => entry.side === 'party' && desiredIds.has(entry.npcId));
}

/**
 * Repairs only the PR 193 shape (none of the four canon Ledger veterans on the gate's party roster) by appending
 * the resolved `STARTER_GATE.npcs` entries without touching any other gate field or any live custom NPC. Once any
 * veteran is on the party roster (wave-tagged or untagged All-waves), the roster is the GM's and edits stay untouched.
 * Drops dangling `npcId` entries not present in `npcs`, and treats an untagged (All-waves) entry as covering both waves.
 * Returns the exact input `gate` reference when nothing changed.
 */
export function repairStarterGateNpcs(gate: Gate, npcs: readonly Pick<Npc, 'id' | 'name'>[]): Gate {
  const liveIds = new Set(npcs.map(n => n.id));
  const kept = gate.npcs.filter(entry => liveIds.has(entry.npcId));
  if (hasStarterGateVeteran(gate, npcs)) {
    return kept.length === gate.npcs.length ? gate : { ...gate, npcs: kept };
  }
  const desired = resolveStarterGateNpcs(npcs);
  if (kept.length === gate.npcs.length && desired.length === 0) return gate;
  return { ...gate, npcs: [...kept, ...desired] };
}

/**
 * Builds the missing canon Ledger NPCs (`STARTER_NPCS`) for `save.library.npcs`, matched case-insensitively by name
 * and capped to free slots under `LIMITS.libraryNpcs` so a full library never blocks loading. Shared by
 * `starterCampaign` and `ledgerLoad`.
 */
export function buildMissingStarterNpcs(save: Pick<Save, 'library'>, nextId: () => NpcId, R: Rules): Npc[] {
  const existingNpcNames = new Set(save.library.npcs.map(n => n.name.toLowerCase()));
  const freeNpcSlots = Math.max(0, LIMITS.libraryNpcs - save.library.npcs.length);
  if (freeNpcSlots === 0) return [];
  return STARTER_NPCS
    .filter(spec => !existingNpcNames.has(spec.name.toLowerCase()))
    .slice(0, freeNpcSlots)
    .map(spec => {
      const abilities = spec.skills.flatMap(k => {
        const s = skillOf(k, R);
        return s.type === 'active' && s.ability ? [s.ability] : [];
      });
      return {
        ...newNpc({
          name: spec.name,
          rank: 'E',
          archetype: spec.archetype,
          defaultSide: 'party',
          skill: 3,
          icon: spec.icon,
          abilities,
          notes: spec.notes,
        }, R),
        id: nextId(),
      };
    });
}

/** Whether `maps` already holds a battle map named `Tidewall Cannery` (case-insensitive). */
export function hasStarterMap(maps: readonly Pick<BattleMap, 'name'>[]): boolean {
  const want = TIDEWALL_CANNERY_MAP.name.toLowerCase();
  return maps.some(m => m.name.toLowerCase() === want);
}

/** Resolves the library map id of `Tidewall Cannery` (case-insensitive), or `null` when absent. */
export function resolveStarterGateMapId(maps: readonly Pick<BattleMap, 'id' | 'name'>[]): MapId | null {
  const want = TIDEWALL_CANNERY_MAP.name.toLowerCase();
  return maps.find(m => m.name.toLowerCase() === want)?.id ?? null;
}

/**
 * Builds the starter `Tidewall Cannery` battle map for `save.library.maps` when absent (matched case-insensitively by
 * name) and below `LIMITS.libraryMaps`, so a GM's edited map is never overwritten and a full map library never blocks
 * loading. Shared by `starterCampaign` and `ledgerLoad`.
 */
export function buildMissingStarterMap(
  save: Pick<Save, 'library'>,
  nextId: () => MapId,
  R: Rules,
): BattleMap | null {
  if (hasStarterMap(save.library.maps) || save.library.maps.length >= LIMITS.libraryMaps) return null;
  return starterBattleMap(R, nextId());
}

/** Builds a fresh detected Tidewall Cannery Gate from `STARTER_GATE` with wave-tagged ally NPCs resolved from `npcs` and optional `starterMapId`. */
export function buildStarterGate(
  id: GateId,
  today: number,
  npcs: readonly Pick<Npc, 'id' | 'name'>[] = [],
  starterMapId: MapId | null = null,
): Gate | null {
  return parseGate({
    ...newGate(),
    id,
    name: STARTER_GATE.name,
    rank: STARTER_GATE.rank,
    type: STARTER_GATE.type,
    status: 'detected',
    createdDay: today,
    breakDay: today + 1,
    monsters: STARTER_GATE.monsters.map(m => ({ ...m })),
    bossId: STARTER_GATE.bossId,
    npcs: resolveStarterGateNpcs(npcs),
    mapId: starterMapId,
    difficulty: STARTER_GATE.difficulty,
    notes: STARTER_GATE.notes,
    classOffer: STARTER_GATE.classOffer,
    bossFell: false,
  });
}

/** Upgrades an unfought older Tidewall Cannery Gate in place to the current Ledger fight card and wave NPC roster, keeping any existing `mapId` untouched. */
export function upgradeStarterGateInPlace(
  target: Gate,
  npcs: readonly Pick<Npc, 'id' | 'name'>[] = [],
  starterMapId: MapId | null = null,
): Gate | null {
  return parseGate({
    ...target,
    monsters: STARTER_GATE.monsters.map(m => ({ ...m })),
    bossId: STARTER_GATE.bossId,
    npcs: repairStarterGateNpcs(target, npcs).npcs,
    mapId: target.mapId ?? starterMapId,
    difficulty: STARTER_GATE.difficulty,
    notes: STARTER_GATE.notes,
    classOffer: STARTER_GATE.classOffer,
  });
}

/**
 * Loads missing pieces of the starter campaign onto `save` in one atomic step (additive and idempotent by canonical
 * name). On a first-time load (before onboarding, no still-to-be-cleared starter gate present, and the unowned seed
 * still present), replaces the seed with the 4 sample hunters (with `capDisplay: 'E'` and full HP/mana; Tessa Corbin
 * keeps her 12 creation points unspent) or neutralizes the seed when `includePregens` is false. On a reload after
 * setup, keeps all existing hunters (including a seed from Reset campaign), stories, and gates untouched and adds only
 * missing pieces. Refuses with `'already'` (writing nothing and changing no seq or log) when everything requested is
 * already present, where a starter gate counts as present only while still to be cleared (`detected`, `raiding`, or
 * `broken`, not `cleared` or `closed`).
 */
export function starterCampaign(
  save: Save,
  stamp: Stamp,
  R: Rules,
  options: StarterOptions = {},
): Save | StarterRefusal {
  const includePregens = options.includePregens !== false;
  const missing = starterMissing(save, { includePregens });
  if (!missing.gate && !missing.map && missing.pregens.length === 0 && missing.npcs.length === 0) return refuse('already');

  let seq = save.seq;
  const next = <P extends string>(prefix: P): IdOf<P> => saveId(prefix, ++seq);
  const now = new Date(stamp.at);

  // Seed missing Ledger NPCs and Tidewall Cannery map first so Tidewall Cannery Gate resolves to their library ids.
  const addedNpcs = buildMissingStarterNpcs(save, () => next('npc_'), R);
  const allNpcs = addedNpcs.length > 0 ? [...save.library.npcs, ...addedNpcs] : save.library.npcs;
  const addedMap = buildMissingStarterMap(save, () => next('mp'), R);
  const allMaps = addedMap ? [...save.library.maps, addedMap] : save.library.maps;
  const starterMapId = resolveStarterGateMapId(allMaps);
  const library = (addedNpcs.length > 0 || addedMap !== null)
    ? { ...save.library, npcs: allNpcs, maps: allMaps }
    : save.library;

  let gate: Gate | null = null;
  let upgradedGate: Gate | null = null;
  let repairedGate: Gate | null = null;
  if (missing.gate) {
    const upgradeTarget = missing.legacyGate === 'upgrade' ? upgradeableStarterGate(save) : null;
    if (upgradeTarget) {
      upgradedGate = upgradeStarterGateInPlace(upgradeTarget, allNpcs, starterMapId);
      if (!upgradedGate) return refuse('gate');
    } else {
      gate = buildStarterGate(next('g'), save.world.day, allNpcs, starterMapId);
      if (!gate) return refuse('gate');
    }
  } else {
    const existing = starterGate(save);
    if (existing) {
      const nextGate = repairStarterGateNpcs(existing, allNpcs);
      const withMap = nextGate.mapId === null && addedMap !== null ? { ...nextGate, mapId: addedMap.id } : nextGate;
      if (withMap !== existing) repairedGate = withMap;
    }
  }

  const pregens: Hunter[] = [];
  for (const p of missing.pregens) {
    const created = makeHunter({ seq, settings: save.settings }, p.name, R, now);
    seq = created.seq;
    const jobbed = setJob(created.hunter, p.job, { held: false, dead: false, at: stamp.at });
    if (isRefused(jobbed)) return refuse('pregen');
    let h: Hunter = jobbed;
    if (Object.keys(p.stats).length > 0) {
      const raised = raiseMany(h, p.stats, R);
      if (isRefused(raised)) return refuse('pregen');
      h = confirm(raised);
    }
    h = setCapDisplay(h, 'E');
    for (const k of p.skills) h = learnSkill(h, { ...skillOf(k, R), label: 'Lv.1' }, next('s'));
    for (const seedItem of p.items) {
      const item: ItemGrant = { kind: 'ref', defId: seedItem.defId, qty: 1 };
      const itemId = next('i');
      h = putItem(h, item, itemId, R);
      if ('slot' in seedItem) {
        const worn = equip(h, itemId, itemId, false, R);
        if (isRefused(worn)) return refuse('pregen');
        h = worn;
      }
    }
    h = { ...h, ...refill(h, hunterSheet(h, R).sheet) };
    pregens.push(h);
  }

  const seed = seedOf(save);
  const replaceSeed = missing.replaceSeed;
  let hunters: Hunter[];
  if (replaceSeed && seed) {
    const existing = save.hunters.filter(h => h !== seed);
    if (includePregens) {
      hunters = [...existing, ...pregens];
    } else if (existing.length > 0) {
      hunters = existing;
    } else {
      hunters = [neutralSeed(seed, 'Hunter')];
    }
  } else if (pregens.length > 0) {
    hunters = [...save.hunters, ...pregens];
  } else if (save.hunters.length > 0) {
    hunters = save.hunters;
  } else {
    const created = makeHunter({ seq, settings: save.settings }, 'Hunter', R, now);
    seq = created.seq;
    hunters = [created.hunter];
  }

  const activeHunterId = replaceSeed && includePregens && pregens.length > 0
    ? pregens[0]!.id
    : hunters.some(h => h.id === save.settings.activeHunterId)
      ? save.settings.activeHunterId
      : hunters[0]!.id;

  const replacedGate = upgradedGate ?? repairedGate;
  const gates = replacedGate
    ? save.gates.map(g => (g.id === replacedGate.id ? replacedGate : g))
    : save.gates;

  let s: Save = {
    ...save,
    seq,
    gates,
    hunters,
    library,
    settings: chooseMode({ ...save.settings, activeHunterId }, 'gm'),
  };
  if (gate) s = spawnGate(s, gate, [], stamp);

  const extras = joinWords(extraAddedParts(missing));
  const logText = upgradedGate
    ? `Starter campaign upgraded the older ${STARTER_GATE.name} to the Ledger fight card${extras ? ` and added ${extras}` : ''}.`
    : missing.gate && missing.legacyGate === 'keep'
      ? `Starter campaign left the older ${STARTER_GATE.name} as it is and added ${starterAddedList(missing)}.`
      : `Starter campaign loaded with ${starterAddedList(missing)}.`;

  return told(s, stamp, {
    kind: 'system',
    hunterId: null,
    title: 'Campaign begun',
    text: logText,
  });
}
