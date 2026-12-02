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
import type { Gate, GateMonster, GateType } from './gates/gate.ts';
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
import type { Rules } from './rules.ts';
import { LEDGER_WORDS } from './ledger-copy.ts';
import { builtInItemId, saveId, seedId } from './ids.ts';
import type { IdOf, MonsterId } from './ids.ts';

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

/** Fixed authored E-rank gate for The Ledger (Mission 1): Day 6 of 7 (`breakDay: today + 1`), two cannery waves, no fight-triggered class offer (offers open at the pier). */
export const STARTER_GATE: {
  readonly name: string;
  readonly rank: Rank;
  readonly type: GateType;
  readonly classOffer: boolean;
  readonly difficulty: GateDifficulty;
  readonly bossId: MonsterId;
  readonly monsters: readonly GateMonster[];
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
  notes: 'Day 6 of 7 at the Tidewall loading bay. Wave 1: Brine Dock Skirmish (with Tomas Greer and Mara Vance). Wave 2: Packing Floor (with Jin-ho Park and Sera Lin, Goblin Chief boss). Class offers open at the pier after the hall.',
};

/** One next-step instruction pointing the GM at The Ledger after loading or reloading the starter campaign. */
export const STARTER_NEXT = `Open GM -> ${LEDGER_WORDS.gmSectionTitle}, check that ${LEDGER_WORDS.gmReadySeatsLabel} names each player's hunter, and tap ${LEDGER_WORDS.gmStartButton}.`;

/** One seeded Ledger ally NPC definition for the starter campaign. */
export type StarterNpc = {
  readonly name: string;
  readonly archetype: Npc['archetype'];
  readonly skills: readonly SkillDef[];
  readonly notes: string;
};

/** The four canon Ledger veterans seeded into `save.library.npcs` as E-rank Support allies. */
export const STARTER_NPCS: readonly StarterNpc[] = [
  { name: 'Tomas Greer', archetype: 'brute', skills: [], notes: 'Ledger Fight 1 veteran (Fighter).' },
  { name: 'Jin-ho Park', archetype: 'skirmisher', skills: [], notes: 'Ledger Fight 2 veteran (Assassin).' },
  { name: 'Mara Vance', archetype: 'brute', skills: [STARTER_SKILLS.shieldWall], notes: 'Ledger Fight 1 veteran (Tanker).' },
  { name: 'Sera Lin', archetype: 'caster', skills: [STARTER_SKILLS.mendingAura], notes: 'Ledger Fight 2 veteran (Healer).' },
];

/** Options for loading the starter campaign. `includePregens` defaults to true (4 sample hunters). */
export type StarterOptions = { readonly includePregens?: boolean };

/** Which parts of the starter campaign `save` is missing for the requested options. */
export type StarterMissing = {
  readonly gate: boolean;
  readonly pregens: readonly StarterPregen[];
  readonly npcs: readonly StarterNpc[];
  readonly replaceSeed: boolean;
};

/** Why the starter campaign cannot be written: everything requested is already loaded or validation failed. */
export type StarterRefusal = Refused<'already' | 'pregen' | 'gate'>;

/** The still-to-be-cleared starter gate (`detected`, `raiding`, or `broken`) in `save`, by canonical name, or `null`. */
export function starterGate(save: Save): Gate | null {
  return save.gates.find(g => can(g, 'clear') && g.name.toLowerCase() === STARTER_GATE.name.toLowerCase()) ?? null;
}

/** What parts of the starter campaign `save` does not have yet for `options` (by canonical name, case-insensitive). Only a still-to-be-cleared gate (`detected`, `raiding`, or `broken`) counts as present, and missing Ledger NPCs are capped to free slots under `LIMITS.libraryNpcs`. */
export function starterMissing(save: Save, options: StarterOptions = {}): StarterMissing {
  const includePregens = options.includePregens !== false;
  const hasGate = starterGate(save) !== null;
  const seed = seedOf(save);
  const replaceSeed = !save.settings.onboarded && !hasGate && seed !== null;
  const keptHunters = replaceSeed ? save.hunters.filter(h => h !== seed) : save.hunters;
  const existingNames = new Set(keptHunters.map(h => h.name.toLowerCase()));
  const pregens = includePregens ? PREGENS.filter(p => !existingNames.has(p.name.toLowerCase())) : [];
  const existingNpcNames = new Set(save.library.npcs.map(n => n.name.toLowerCase()));
  const freeNpcSlots = Math.max(0, LIMITS.libraryNpcs - save.library.npcs.length);
  const npcs = STARTER_NPCS
    .filter(spec => !existingNpcNames.has(spec.name.toLowerCase()))
    .slice(0, freeNpcSlots);
  return { gate: !hasGate, pregens, npcs, replaceSeed };
}

const joinWords = (parts: readonly string[]): string =>
  parts.length <= 1 ? (parts[0] ?? '') : parts.length === 2 ? `${parts[0]} and ${parts[1]}` : `${parts.slice(0, -1).join(', ')}, and ${parts[parts.length - 1]}`;

/** Plain list of what `missing` adds, for the session log and post-load message. */
export function starterAddedList(missing: StarterMissing): string {
  const parts: string[] = [];
  if (missing.gate) parts.push(`${STARTER_GATE.name} (${STARTER_GATE.rank})`);
  if (missing.pregens.length > 0) {
    parts.push(`${missing.pregens.length} sample ${missing.pregens.length === 1 ? 'hunter' : 'hunters'}`);
  }
  if (missing.npcs.length > 0) {
    parts.push(`${missing.npcs.length} Ledger ${missing.npcs.length === 1 ? 'NPC' : 'NPCs'}`);
  }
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

/** Dialog body describing what a starter load will add without overwriting existing data. */
export function starterConfirmBody(missing: StarterMissing): string {
  const npcText = missing.npcs.length > 0
    ? `${missing.npcs.length} Ledger ${missing.npcs.length === 1 ? 'NPC' : 'NPCs'}`
    : '';
  if (missing.gate) {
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
  return `${STARTER_GATE.name} is already in this campaign. You can still add the missing sample hunters.`;
}

/** Toast message after a successful starter load, naming what was added and pointing to The Ledger. */
export function starterLoadedMessage(missing: StarterMissing): string {
  return `Added ${starterAddedList(missing)}. ${STARTER_NEXT}`;
}

/** Refusal messages for `ui.wrote` when `starterCampaign` refuses a write. */
export const STARTER_REFUSAL_WORDS: Readonly<Record<StarterRefusal['why'], string>> = {
  already: `The starter campaign is already loaded. ${STARTER_NEXT}`,
  gate: 'Could not load the starter campaign. Check your rules in the GM tab, then try again.',
  pregen: 'Could not load the starter campaign. Check your rules in the GM tab, then try again.',
};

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
  if (!missing.gate && missing.pregens.length === 0 && missing.npcs.length === 0) return refuse('already');

  let seq = save.seq;
  const next = <P extends string>(prefix: P): IdOf<P> => saveId(prefix, ++seq);
  const now = new Date(stamp.at);

  let gate: Gate | null = null;
  if (missing.gate) {
    const today = save.world.day;
    gate = parseGate({
      ...newGate(),
      id: next('g'),
      name: STARTER_GATE.name,
      rank: STARTER_GATE.rank,
      type: STARTER_GATE.type,
      status: 'detected',
      createdDay: today,
      breakDay: today + 1,
      monsters: STARTER_GATE.monsters.map(m => ({ ...m })),
      bossId: STARTER_GATE.bossId,
      difficulty: STARTER_GATE.difficulty,
      notes: STARTER_GATE.notes,
      classOffer: STARTER_GATE.classOffer,
      bossFell: false,
    });
    if (!gate) return refuse('gate');
  }

  const pregens: Hunter[] = [];
  for (const p of missing.pregens) {
    const created = makeHunter({ seq, settings: save.settings }, p.name, R, now);
    seq = created.seq;
    const jobbed = setJob(created.hunter, p.job, { held: false, dead: false });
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

  const addedNpcs: Npc[] = missing.npcs.map(spec => {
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
        abilities,
        notes: spec.notes,
      }, R),
      id: next('npc_'),
    };
  });
  const library = addedNpcs.length > 0
    ? { ...save.library, npcs: [...save.library.npcs, ...addedNpcs] }
    : save.library;

  let s: Save = {
    ...save,
    seq,
    hunters,
    library,
    settings: chooseMode({ ...save.settings, activeHunterId }, 'gm'),
  };
  if (gate) s = spawnGate(s, gate, [], stamp);

  return told(s, stamp, {
    kind: 'system',
    hunterId: null,
    title: 'Campaign begun',
    text: `Starter campaign loaded with ${starterAddedList(missing)}.`,
  });
}
