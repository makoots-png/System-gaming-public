// A pack of the GM's custom content (src/core/pack.ts): made from a save, read from outside data, merged with Add or Replace.
import { parseFeat } from '../src/core/hunter/feats.ts';
import { BUILT_IN_FEATS } from '../src/core/registry/feats.ts';
import { describe, expect, test } from 'bun:test';
import {
  PACK_CAP,
  PACK_KINDS,
  PACK_TABLE_WORDS,
  PACK_WORDS,
  hasPackTable,
  libraryFullWarning,
  mergePack,
  packCounts,
  packOf,
  packRollTableNames,
  packRollTablesCount,
  packRollTablesOf,
  packRuleChanges,
  packRulesOf,
  packTableStatus,
  parsePack,
} from '../src/core/pack.ts';
import type { MergeMode, MergeTarget, Pack, PackKind, PackRead } from '../src/core/pack.ts';
import { DEFAULT_SHOP_IDS } from '../src/core/registry/items.ts';
import { SHOP_MAX } from '../src/core/hunter/inventory.ts';
import { DOC_MAX } from '../src/core/protocol.ts';
import { newHunter, newQuest } from '../src/core/hunter/hunter.ts';
import { SCHEMA, newSave } from '../src/core/save.ts';
import type { Save } from '../src/core/save.ts';
import { writeInto } from '../src/core/save-step.ts';
import { builtInDefData, parseItemDef } from '../src/core/registry/item-book.ts';
import type { ItemDefData } from '../src/core/registry/item-book.ts';
import { customItemDefId, presetLineId, saveId, seedId } from '../src/core/ids.ts';
import type { CatalogId, GateBlueprintId, ItemDefId } from '../src/core/ids.ts';
import { cloneGateTemplate, parseGateBlueprint } from '../src/core/gates/templates.ts';
import type { GateBlueprint } from '../src/core/gates/templates.ts';
import { DEFAULT_DIFFICULTY } from '../src/core/gates/difficulty.ts';
import { DAGGER_DEF_ID, GM_CATALOG_ID, OTHER_CATALOG_ID, customId, grantRef, stampSeq } from './fixtures/items.ts';
import { parseMonster } from '../src/core/registry/monsters.ts';
import type { Monster } from '../src/core/registry/monsters.ts';
import { parseNpc } from '../src/core/registry/npcs.ts';
import type { Npc } from '../src/core/registry/npcs.ts';
import type { Skill } from '../src/core/registry/skills.ts';
import { abilityOf } from '../src/core/registry/ability-kinds.ts';
import { abilityId } from '../src/core/combat/ability-types.ts';
import type { Ability } from '../src/core/combat/ability-types.ts';
import { newRewards } from '../src/core/rewards.ts';
import { statusKey } from '../src/core/combat/effect-ops.ts';
import type { StatusDef } from '../src/core/combat/effect-ops.ts';
import { tick } from '../src/core/combat/timeline.ts';
import { RULES } from '../src/core/rules.ts';
import { parseBattleMap } from '../src/core/registry/maps.ts';
import type { BattleMap } from '../src/core/registry/maps.ts';
import { dev, gmKey, mid, npcid, rbid, room, skid } from './fixtures/ids.ts';
import { parseStory } from '../src/core/story/story.ts';
import type { Story } from '../src/core/story/story.ts';
import type { StoryId } from '../src/core/ids.ts';

const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const AT = '2026-11-13T10:00:00.000Z';
const FROSTBITE: StatusDef = { label: 'Frostbite', desc: 'Cold eats at you.', ops: [{ op: 'damage', type: 'arcane', amount: { kind: 'dice', count: 1, sides: 6 } }] };
const CHILL: StatusDef = { label: 'Chill', desc: 'Slower in the cold.', ops: [{ op: 'speed', pct: -10 }] };
/** A status that puts Chill on when it lands: a status naming another. */
const DEEP_FREEZE: StatusDef = { label: 'Deep Freeze', desc: 'Frozen through.', ops: [{ op: 'applyStatus', key: statusKey('chill'), def: CHILL, duration: tick(2000) }] };
/** An op that puts the GM's Frostbite on for 3 rounds, under `key`. */
const frostbite = (key = 'frostbite') => ({ op: 'applyStatus' as const, key: statusKey(key), def: FROSTBITE, duration: tick(3 * RULES.fight.round) });
const SHARD_ID = customId('frostshard');
const SHARD: ItemDefData = { ...parseItemDef({ name: 'Frost Shard', type: 'consumable', rar: 'rare' })!, effects: [frostbite()], target: 'other' };
const LANCE_ABILITY = abilityOf('shot', { id: abilityId('frost-lance'), name: 'Frost Lance', ops: [frostbite()] }, RULES);
const LANCE: Skill = { id: skid('s6'), name: 'Frost Lance', type: 'active', level: 1, label: null, desc: '', ability: LANCE_ABILITY };
const WARDEN: Monster = { ...parseMonster({ name: 'Ice Warden', rank: 'C' })!, id: mid('m7'), statuses: [{ key: 'frostbite', rounds: 3 }], abilities: [LANCE_ABILITY] };
const SCOUT_NPC: Npc = { ...parseNpc({ name: 'Frost Scout', rank: 'C', defaultSide: 'party', skill: 4 })!, id: npcid('npc_7'), statuses: [{ key: 'frostbite', rounds: 2 }], abilities: [LANCE_ABILITY] };
/** A walled hall with a patch of ice that puts the GM's Frostbite on, a start for each side, and the party's fog. */
const HALL: BattleMap = parseBattleMap({
  id: 'mp9', name: 'Frost Hall', w: 6, h: 4, tiles: '#######....##.~o.#######', fog: true, starts: { party: [{ x: 1, y: 1 }], foe: [{ x: 4, y: 2 }] },
  zones: [{ id: 'z1', name: 'Ice', ground: { kind: 'tiles', tiles: [{ x: 2, y: 1 }] }, ops: [frostbite()] }],
}, RULES)!;
/** A GM's feat whose reward names the custom status Frostbite. */
const FROST_WARD = parseFeat({ name: 'Frost Ward', window: 'COLD HANDS', desc: 'Ten wolves defeated.', show: { at: 'start' }, rule: { on: 'kill', where: [{ field: 'monster', op: '=', value: 'Wolf' }], reach: 10 }, rewards: { statuses: [{ key: 'frostbite', rounds: 2 }] } })!;
/** A GM's story of two chapters: the first's reward puts Frostbite on, the second issues a quest whose reward puts it on too. */
const WAGER: Story = { ...parseStory({ name: 'The wager', for: 'hunters', chapters: [
  { name: 'The bet', words: { title: 'The house offers a bet', line: 'Win a solo run of your rank.' }, rewards: { points: -1, statuses: [{ key: 'frostbite', rounds: 2 }] } },
  { words: { title: 'The house pays' }, quest: { title: 'Win again', objectives: [{ label: 'Solo run won', target: 1 }], rewards: { statuses: [{ key: 'frostbite', rounds: 1 }] } } },
] })!, id: 'st4' as StoryId };
const HUNT = { id: rbid('rb8'), name: 'Wolf hunt', rewards: { ...newRewards(), xp: 100, boons: [{ name: 'One free reroll', text: 'Reroll one die.' }] } };
/** A GM-saved ready gate naming the custom monster, custom NPC, custom map, a shipped seed monster, and a preset holding Frost Shard. */
const FROST_CAVERN: GateBlueprint = {
  ...parseGateBlueprint({
    name: 'Frost Cavern',
    rank: 'C',
    type: 'red',
    mapId: HALL.id,
    monsters: [{ monsterId: WARDEN.id, count: 2, wave: 1 }, { monsterId: seedId<'m'>('goblin'), count: 3, wave: 2 }],
    bossId: WARDEN.id,
    npcs: [{ npcId: SCOUT_NPC.id, count: 1, side: 'party', wave: 1 }],
    difficulty: { gate: { at: 'set', level: 7 }, boss: { at: 'own', level: 8 } },
    solo: true,
    notes: 'Freezing tunnel run.',
    preset: { at: 'edited', xp: 400, gold: 150, crystal: 25, items: [{ id: presetLineId(1), item: grantRef(SHARD_ID), checked: true, to: null }] },
  })!,
  id: saveId('gt', 5),
};

/** A GM's save with one custom status, item, skill, monster, reward bundle, map, feat, story, NPC, and ready gate. */
function gmSave(): Save {
  const s = newSave(dev('d1'));
  s.seq = 10;
  s.library.catalogId = GM_CATALOG_ID;
  s.library.statuses = { frostbite: copy(FROSTBITE) };
  s.library.items = { [SHARD_ID]: copy(SHARD) };
  s.library.skills = [copy(LANCE)];
  s.library.rewards = [copy(HUNT)];
  s.monsters = [copy(WARDEN)];
  s.library.maps = [copy(HALL)];
  s.library.feats = { 'frost-ward': copy(FROST_WARD) };
  s.library.stories = [copy(WAGER)];
  s.library.npcs = [copy(SCOUT_NPC)];
  s.library.gates = [copy(FROST_CAVERN)];
  return s;
}
const read = (v: unknown): Extract<PackRead, { ok: true }> => {
  const r = parsePack(copy(v));
  if (!r.ok) throw new Error(`not read: ${r.why}`);
  return r;
};
const target = (s: Save): MergeTarget => ({ library: s.library, monsters: s.monsters, seq: s.seq });
const noIds = <T extends { id: string }>(xs: T[]): Omit<T, 'id'>[] => xs.map(({ id: _id, ...x }) => x);
/** `n` custom item defs "Junk 1" to "Junk n", by id of `catalog`, as a pack's or a library's items. */
const items = (n: number, catalog: CatalogId = OTHER_CATALOG_ID): Record<ItemDefId, Partial<ItemDefData>> =>
  Object.fromEntries(Array.from({ length: n }, (_, i) => [customId(`junk${String(i + 1).padStart(4, '0')}`, catalog), { name: `Junk ${i + 1}` }]));
/** A fresh save on another phone whose library has a catalog of its own (`OTHER_CATALOG_ID`), so it can take custom items. */
const phone = (d = 'd2', catalog: CatalogId | null = OTHER_CATALOG_ID): Save => { const s = newSave(dev(d)); s.library.catalogId = catalog; return s; };
const defs = (s: Pick<Save, 'library'>): ItemDefData[] => Object.values(s.library.items);
const itemNames = (s: Pick<Save, 'library'>): string[] => defs(s).map(d => d.name);
/** Stamps a merge mints, shared by every merge of this file so two merges in one test never mint one id twice. */
const MINT = stampSeq('p');
const merge = <S extends MergeTarget>(t: S, p: Pack, mode: MergeMode) => mergePack(t, p, mode, MINT);

describe('a pack made and read back', () => {
  test('one of each kind arrives on an empty phone as it was made, under new ids', () => {
    const from = gmSave();
    const r = read(packOf(from, AT));
    expect(packCounts(r.pack)).toEqual({ statuses: 1, items: 1, skills: 1, rewards: 1, monsters: 1, npcs: 1, maps: 1, feats: 1, stories: 1, gates: 1 });
    const { save } = mergePack(target(phone()), r.pack, 'add', stampSeq('n'));
    expect(save.library.statuses).toEqual(from.library.statuses);
    expect(defs(save)).toEqual(defs(from));
    expect(noIds(save.library.skills)).toEqual(noIds(from.library.skills));
    expect(noIds(save.library.rewards)).toEqual(noIds(from.library.rewards));
    expect(noIds(save.monsters)).toEqual(noIds(from.monsters));
    expect(noIds(save.library.npcs)).toEqual(noIds(from.library.npcs));
    expect(noIds(save.library.maps)).toEqual(noIds(from.library.maps));
    expect(save.library.feats).toEqual(from.library.feats);
    expect(noIds(save.library.stories)).toEqual(noIds(from.library.stories));
    expect(save.library.gates).toHaveLength(1);
    const arrivedGate = save.library.gates[0]!;
    expect(arrivedGate.name).toBe('Frost Cavern');
    expect(arrivedGate.mapId).toBe(save.library.maps[0]!.id);
    expect(arrivedGate.monsters).toEqual([
      { monsterId: save.monsters[0]!.id, count: 2, wave: 1 },
      { monsterId: seedId<'m'>('goblin'), count: 3, wave: 2 },
    ]);
    expect(arrivedGate.bossId).toBe(save.monsters[0]!.id);
    expect(arrivedGate.npcs).toEqual([{ npcId: save.library.npcs[0]!.id, count: 1, side: 'party', wave: 1 }]);
    expect(Object.keys(save.library.items)).toEqual([customItemDefId(OTHER_CATALOG_ID, stampSeq('n')())]);
  });

  test('an icon a GM picked travels on a monster, an item and a status, and one a build lacks is dropped on arrival', () => {
    const from = gmSave();
    from.monsters = [{ ...WARDEN, icon: 'bear' }];
    from.library.items = { [SHARD_ID]: { ...SHARD, icon: 'crystal' } };
    from.library.statuses = { frostbite: { ...FROSTBITE, icon: 'ward' } };
    const { save } = merge(target(phone()), read(packOf(from, AT)).pack, 'add');
    expect([save.monsters[0]!.icon, defs(save)[0]!.icon, save.library.statuses.frostbite!.icon]).toEqual(['bear', 'crystal', 'ward']);
    const wire = copy(packOf(from, AT)) as unknown as { monsters: { icon?: string }[]; library: { items: Record<string, { icon?: string }> } };
    wire.monsters[0]!.icon = 'gone'; wire.library.items[SHARD_ID]!.icon = 'gone';
    const later = merge(target(phone()), read(wire).pack, 'add').save;
    expect(later.monsters[0]).not.toHaveProperty('icon');
    expect(defs(later)[0]).not.toHaveProperty('icon');
  });

  test('a pack holds the library and the monsters only: no hunter, no settings, no room key', () => {
    const from = gmSave();
    from.settings.sync = { ...from.settings.sync, room: room('ABCDEF'), gmKey: gmKey('secret-gm-key') };
    const doc = packOf(from, AT);
    expect(Object.keys(doc).sort()).toEqual(['kind', 'library', 'monsters', 'savedAt', 'schema']);
    expect(JSON.stringify(doc)).not.toContain('secret-gm-key');
    expect(JSON.stringify(doc)).not.toContain('ABCDEF');
  });

  test('one kind holds that kind and the statuses its entries name', () => {
    const doc = packOf(gmSave(), AT, 'items');
    expect(Object.keys(doc.library).sort()).toEqual(['items', 'statuses']);
    expect(doc.library.statuses).toEqual({ frostbite: FROSTBITE });
    expect(doc.monsters).toBeUndefined();
  });

  test('one entry holds that entry alone with the statuses it names, and the statuses those name', () => {
    const s = gmSave();
    s.library.statuses = { frostbite: copy(FROSTBITE), chill: copy(CHILL), 'deep-freeze': copy(DEEP_FREEZE), unrelated: { label: 'Unrelated', desc: '', ops: [] } };
    s.library.items[customId('freezer')] = { ...parseItemDef({ name: 'Freezer' })!, effects: [{ op: 'applyStatus', key: statusKey('deep-freeze'), def: DEEP_FREEZE, duration: tick(1000) }, { op: 'cureStatus', key: statusKey('hasted') }] };
    const doc = packOf(s, AT, 'items', customId('freezer'));
    expect(Object.values(doc.library.items!).map(i => i.name)).toEqual(['Freezer']);
    expect(Object.keys(doc.library.statuses!).sort()).toEqual(['chill', 'deep-freeze']);
  });

  test('one monster brings its starting status; one status brings only itself when it names none', () => {
    expect(Object.keys(packOf(gmSave(), AT, 'monsters', 'm7').library)).toEqual(['statuses']);
    expect(packOf(gmSave(), AT, 'statuses', 'frostbite').library).toEqual({ statuses: { frostbite: FROSTBITE } });
  });
});

describe('a pack from outside data', () => {
  test('anything but an object of kind library is not a pack, and missing, newer, older, or malformed schemas are refused', () => {
    for (const v of [null, 'HS1.x', 42, [], {}, { kind: 'hunter', hunters: [] }, { schema: 3, library: {} }, { kind: 'library', library: {} }]) expect(parsePack(v)).toEqual({ ok: false, why: 'not-a-pack' });
    for (const schema of [undefined, 0, -1, 4.5, Number.NaN, Number.POSITIVE_INFINITY, '4', null]) {
      expect(parsePack({ schema, kind: 'library', library: {} })).toEqual({ ok: false, why: 'not-a-pack' });
    }
    expect(parsePack({ schema: SCHEMA + 1, kind: 'library', library: {} })).toEqual({ ok: false, why: 'newer' });
    expect(parsePack({ schema: SCHEMA - 1, kind: 'library', library: {} })).toEqual({ ok: false, why: 'older' });
  });

  test('parts of the wrong type hold nothing', () => {
    const r = read({ schema: SCHEMA, kind: 'library', library: { statuses: [], items: 'x', skills: {}, rewards: 5, npcs: 'none' }, monsters: { a: 1 } });
    expect(packCounts(r.pack)).toEqual({ statuses: 0, items: 0, skills: 0, rewards: 0, monsters: 0, npcs: 0, maps: 0, feats: 0, stories: 0, gates: 0 });
  });

  test('entries the parsers refuse are counted unreadable, and a wrong field takes its default', () => {
    const r = read({
      schema: SCHEMA,
      kind: 'library',
      library: {
        statuses: {
          'Bad Key!': FROSTBITE, dead: FROSTBITE, nolabel: { desc: 'x', ops: [] }, bad: { label: 'Bad', desc: '', ops: [{ op: 'explode', amount: 9 }, { op: 'hold' }] },
          old: { label: 'Old', desc: '', ops: [{ op: 'mod', stat: 'ac', value: -1 }] }, ok: { label: 'Ok', desc: '', ops: [{ op: 'heal', amount: { kind: 'number', value: 2 } }] },
        },
        items: { [customId('blank')]: { name: '' }, 'Bad Key!': { name: 'Sword' }, [customId('sword')]: { name: 'Sword', qty: 1e12, rar: 'godly' } },
        skills: [{ type: 'active' }, { name: 'Jab', ability: 'punch' }],
        rewards: [{ rewards: {} }, { name: 'Bag', rewards: 'gold' }],
        maps: [{ w: 5 }, { name: 'Pit', w: 99, tiles: 'xyz', sight: -3 }],
        feats: { 'Bad Key!': FROST_WARD, nameless: { ...FROST_WARD, name: '' }, ok: FROST_WARD },
        stories: [{ name: 'No chapters', chapters: [] }, { name: '', chapters: WAGER.chapters }, { name: 'Odd', for: 'everyone', chapters: [{ words: { title: 'Hi' } }] }],
        npcs: [{ name: '' }, { name: 'Scout', tier: 'mythic', skill: 99 }],
        gates: [{ name: '' }, { name: 'Broken Gate', rank: 'Z', type: 'break', map: { kind: 'pack', index: 99 }, monsters: [{ monster: { kind: 'pack', index: 5 }, count: 2 }] }],
      },
      monsters: [7, { name: 'Rat', tweak: { hp: 'lots' } }],
    });
    expect(r.counts).toEqual({
      statuses: { kept: 1, unreadable: 5, over: 0 }, items: { kept: 1, unreadable: 2, over: 0 }, skills: { kept: 1, unreadable: 1, over: 0 },
      rewards: { kept: 1, unreadable: 1, over: 0 }, monsters: { kept: 1, unreadable: 1, over: 0 }, npcs: { kept: 1, unreadable: 1, over: 0 }, maps: { kept: 1, unreadable: 1, over: 0 },
      feats: { kept: 1, unreadable: 2, over: 0 }, stories: { kept: 1, unreadable: 2, over: 0 }, gates: { kept: 1, unreadable: 1, over: 0 },
    });
    expect(r.pack.gates[0]).toMatchObject({ name: 'Broken Gate', rank: 'E', type: 'normal', map: null, monsters: [], boss: null, npcs: [] });
    expect(r.pack.stories[0]).toMatchObject({ name: 'Odd', for: 'table', chapters: [{ words: { title: 'HI', line: '' }, quest: null }] });
    expect(r.pack.maps[0]).toMatchObject({ name: 'Pit', w: RULES.fight.grid.w, sight: RULES.fight.sight, fog: false });
    expect(r.pack.statuses.ok!.ops).toEqual([{ op: 'heal', amount: { kind: 'number', value: 2 } }]);
    expect(r.pack.items[customId('sword')]).toMatchObject({ name: 'Sword', rar: 'common' });
    expect(r.pack.items[customId('sword')], 'a def holds no count').not.toHaveProperty('qty');
    expect(r.pack.skills[0]).toMatchObject({ name: 'Jab', type: 'active', ability: null });
    expect(r.pack.rewards[0]!.rewards).toEqual(newRewards());
    expect(r.pack.monsters[0]!.tweak).toEqual({});
  });

  test('500 items keep the first 200 and count 300 over', () => {
    const r = read({ schema: SCHEMA, kind: 'library', library: { items: items(500) } });
    expect(r.counts.items).toEqual({ kept: PACK_CAP.items, unreadable: 0, over: 500 - PACK_CAP.items });
    expect(Object.values(r.pack.items).at(-1)!.name).toBe('Junk 200');
  });

  test('an entry keeps no key its parser does not know, nor an id', () => {
    const r = read({ schema: SCHEMA, kind: 'library', library: { items: { [customId('gem')]: { name: 'Gem', id: 'i1', hunters: [{ name: 'x' }], gmKey: 'k' } } } });
    expect(r.pack.items[customId('gem')]).toMatchObject({ name: 'Gem' });
    expect(r.pack.items[customId('gem')]).not.toHaveProperty('gmKey');
    expect(r.pack.items[customId('gem')]).not.toHaveProperty('id');
  });
});

describe('merging a pack', () => {
  test('Add keeps both: a name or key that exists arrives as "… 2", and its entries name the renamed status', () => {
    const s = gmSave();
    const { save, report } = merge(target(s), read(packOf(s, AT)).pack, 'add');
    expect(save.library.statuses.frostbite).toEqual(FROSTBITE);
    expect(save.library.statuses['frostbite-2']).toEqual({ ...FROSTBITE, label: 'Frostbite 2' });
    expect(itemNames(save)).toEqual(['Frost Shard', 'Frost Shard 2']);
    expect(defs(save)[0]!.effects).toEqual([frostbite()]);
    expect(defs(save)[1]!.effects).toEqual([frostbite('frostbite-2')]);
    expect(save.library.skills.map(k => k.name)).toEqual(['Frost Lance', 'Frost Lance 2']);
    expect(save.library.skills.map(k => k.type === 'active' && k.ability?.ops)).toEqual([[frostbite()], [frostbite('frostbite-2')]]);
    expect(save.monsters.map(m => m.abilities[0]!.ops)).toEqual([[frostbite()], [frostbite('frostbite-2')]]);
    expect(save.library.rewards.map(b => b.name)).toEqual(['Wolf hunt', 'Wolf hunt 2']);
    expect(save.monsters.map(m => m.name)).toEqual(['Ice Warden', 'Ice Warden 2']);
    expect(save.monsters[1]!.statuses).toEqual([{ key: 'frostbite-2', rounds: 3 }]);
    expect(report.items).toEqual({ added: 1, renamed: 1, replaced: 0, full: 0 });
    expect(Object.keys(save.library.items)).toHaveLength(2);
  });

  test('Add a second time makes "… 3"', () => {
    const s = gmSave(), pack = read(packOf(s, AT)).pack;
    const once = merge(target(s), pack, 'add').save;
    const twice = merge(once, pack, 'add').save;
    expect(itemNames(twice)).toEqual(['Frost Shard', 'Frost Shard 2', 'Frost Shard 3']);
    expect(Object.values(twice.library.statuses).map(d => d.label)).toEqual(['Frostbite', 'Frostbite 2', 'Frostbite 3']);
  });

  test('Add renames a status whose label a built-in has, and one whose key is a built-in\'s', () => {
    const pack: Pack = { ...read({ schema: SCHEMA, kind: 'library' }).pack, statuses: { 'my-poison': { label: 'Poisoned', desc: 'Mine.', ops: [] }, hasted: { label: 'Quick', desc: '', ops: [] } } };
    const { save } = merge(target(newSave(dev('d'))), pack, 'add');
    expect(save.library.statuses).toEqual({ 'poisoned-2': { label: 'Poisoned 2', desc: 'Mine.', ops: [] }, 'quick-2': { label: 'Quick 2', desc: '', ops: [] } });
  });

  test('Add renames a status inside the statuses that apply it', () => {
    const s = gmSave();
    s.library.statuses = { chill: copy(CHILL), 'deep-freeze': copy(DEEP_FREEZE) };
    const { save } = merge(target(s), read(packOf(s, AT, 'statuses')).pack, 'add');
    expect(save.library.statuses['deep-freeze-2']!.ops[0]).toEqual({ ...DEEP_FREEZE.ops[0]!, key: statusKey('chill-2') });
    expect(save.library.statuses['deep-freeze']!.ops[0]).toEqual(DEEP_FREEZE.ops[0]);
  });

  test('a kit travels whole: a passive skill and a worn item with their worn statuses, a monster\'s starting stacks, and the statuses their triggers, thresholds and ends apply', () => {
    const s = gmSave();
    const ROT: StatusDef = { label: 'Rot', desc: '', ops: [], stack: { cap: 10, leave: { kind: 'never' }, keep: 'fight', threshold: null } };
    const BURST: StatusDef = { label: 'Burst', desc: '', ops: [], stack: { cap: 3, leave: { kind: 'never' }, keep: 'fight',
      threshold: { at: { kind: 'count', n: 3 }, to: { kind: 'bearer' }, then: 'spend', ops: [{ op: 'applyStatus', key: statusKey('chill'), def: CHILL, duration: null }] } } };
    const LATE: StatusDef = { label: 'Late', desc: '', ops: [], end: { ops: [{ op: 'applyStatus', key: statusKey('rot'), def: ROT, duration: null, stacks: 2 }], cleanse: 'cancel' } };
    const worn: StatusDef = { label: 'Festering', desc: '', ops: [],
      triggers: [{ on: 'hitDealt', tag: null, to: 'other', limit: { kind: 'each' }, ops: [{ op: 'applyStatus', key: statusKey('rot'), def: ROT, duration: null }] }] };
    s.library.statuses = { rot: ROT, chill: CHILL, burst: BURST, late: LATE };
    s.library.skills = [{ id: skid('s1'), name: 'Festering', type: 'passive', level: 1, label: null, desc: '', bonus: {}, worn }];
    const RING_ID = customId('burstring');
    s.library.items = { [RING_ID]: { ...parseItemDef({ name: 'Burst Ring', type: 'accessory', slot: 'ring1' })!, worn: { ...worn, triggers: [{ ...worn.triggers![0]!, ops: [{ op: 'applyStatus', key: statusKey('burst'), def: BURST, duration: null }] }] } } };
    s.monsters = [{ ...parseMonster({ name: 'Einar', rank: 'C' })!, id: mid('m1'), statuses: [{ key: 'late', rounds: 2, stacks: 3 }] }];
    expect(Object.keys(packOf(s, AT, 'skills', 's1').library.statuses!)).toEqual(['rot']);
    expect(Object.keys(packOf(s, AT, 'items', RING_ID).library.statuses!)).toEqual(['chill', 'burst']);
    expect(Object.keys(packOf(s, AT, 'monsters', 'm1').library.statuses!)).toEqual(['rot', 'late']);
    const r = read(packOf(s, AT));
    expect(r.pack.skills[0]).toEqual(noIds(s.library.skills)[0]!);
    expect(r.pack.items[RING_ID]!.worn).toEqual(s.library.items[RING_ID]!.worn!);
    expect(r.pack.monsters[0]!.statuses).toEqual([{ key: 'late', rounds: 2, stacks: 3 }]);
    const { save } = merge(target(s), r.pack, 'add');
    const skill = save.library.skills.find(k => k.name === 'Festering 2')!;
    expect(skill.type === 'passive' && skill.worn?.triggers?.[0]!.ops[0]).toMatchObject({ op: 'applyStatus', key: 'rot-2' });
    expect(save.library.statuses['burst-2']!.stack!.threshold!.ops[0]).toMatchObject({ key: 'chill-2' });
    expect(save.library.statuses['late-2']!.end!.ops[0]).toMatchObject({ key: 'rot-2', stacks: 2 });
  });

  test('Replace overwrites the status with the same key and the entry with the same name, keeping its id', () => {
    const s = gmSave();
    const pack = read(packOf(s, AT)).pack;
    pack.statuses.frostbite = { ...pack.statuses.frostbite!, desc: 'Colder now.' };
    pack.items[SHARD_ID] = { ...pack.items[SHARD_ID]!, rar: 'epic' };
    pack.monsters[0]!.xp = 300;
    const { save, report } = merge(target(s), pack, 'replace');
    expect(save.library.statuses).toEqual({ frostbite: { ...FROSTBITE, desc: 'Colder now.' } });
    expect(save.library.items).toEqual({ [SHARD_ID]: { ...SHARD, rar: 'epic' } });
    expect(save.monsters.map(m => [m.id, m.xp])).toEqual([['m7', 300]]);
    expect(report.items).toEqual({ added: 0, renamed: 0, replaced: 1, full: 0 });
    expect(save.seq).toBe(s.seq);
  });

  test('Replace adds what has no match, and the same pack replaced twice changes nothing the second time', () => {
    const pack = read(packOf(gmSave(), AT)).pack;
    const s = phone();
    s.library.items = { [customId('rope', OTHER_CATALOG_ID)]: parseItemDef({ name: 'Rope' })! };
    const once = merge(target(s), pack, 'replace');
    expect(itemNames(once.save)).toEqual(['Rope', 'Frost Shard']);
    const twice = merge(once.save, pack, 'replace');
    expect(twice.save).toEqual(once.save);
    expect(twice.report.items).toEqual({ added: 0, renamed: 0, replaced: 1, full: 0 });
  });

  test('a merge never grows a list past its cap, and counts what did not fit', () => {
    const s = phone('d', GM_CATALOG_ID);
    s.library.items = Object.fromEntries(Object.entries(items(PACK_CAP.items - 1, GM_CATALOG_ID)).map(([k, it]) => [k, parseItemDef(it)!]));
    const pack = read({ schema: SCHEMA, kind: 'library', library: { items: { [customId('junk1')]: { name: 'Junk 1' }, [customId('newa')]: { name: 'New A' }, [customId('newb')]: { name: 'New B' } } } }).pack;
    const add = merge(target(s), pack, 'add');
    expect(Object.keys(add.save.library.items)).toHaveLength(PACK_CAP.items);
    expect(add.report.items).toEqual({ added: 1, renamed: 1, replaced: 0, full: 2 });
    const replace = merge(target(s), pack, 'replace');
    expect(Object.keys(replace.save.library.items)).toHaveLength(PACK_CAP.items);
    expect(replace.report.items).toEqual({ added: 1, renamed: 0, replaced: 1, full: 1 });
  });

  test('a full status library takes no new status, and Replace still overwrites one it holds', () => {
    const s = newSave(dev('d'));
    for (let i = 0; i < PACK_CAP.statuses; i++) s.library.statuses[`s-${i}`] = { label: `S ${i}`, desc: '', ops: [] };
    const pack = read({ schema: SCHEMA, kind: 'library', library: { statuses: { 's-0': { label: 'S 0', desc: 'new', ops: [] }, fresh: { label: 'Fresh', desc: '', ops: [] } } } }).pack;
    const r = merge(target(s), pack, 'replace');
    expect(Object.keys(r.save.library.statuses).length).toBe(PACK_CAP.statuses);
    expect(r.save.library.statuses['s-0']!.desc).toBe('new');
    expect(r.report.statuses).toEqual({ added: 0, renamed: 0, replaced: 1, full: 1 });
  });

  test('the status an imported item applies arrives with it when the pack holds it', () => {
    const { save } = merge(target(phone('d')), read(packOf(gmSave(), AT, 'items', SHARD_ID)).pack, 'add');
    expect(save.library.statuses).toEqual({ frostbite: FROSTBITE });
    expect(defs(save)[0]!.effects).toEqual(SHARD.effects);
  });

  test('when the pack does not hold the status, the item\'s op is kept as it was, its own def included', () => {
    const def = { label: 'Numb', desc: 'Cannot feel.', ops: [] };
    const numb = { op: 'applyStatus' as const, key: statusKey('numb'), def, duration: tick(2000) };
    const pack = read({ schema: SCHEMA, kind: 'library', library: { items: { [customId('dart')]: { name: 'Numbing Dart', effects: [numb] } } } }).pack;
    const { save } = merge(target(phone('d')), pack, 'add');
    expect(save.library.statuses).toEqual({});
    expect(defs(save)[0]!.effects).toEqual([numb]);
  });

  test('the save given to a merge is not changed', () => {
    const s = gmSave(), before = copy(s);
    merge(target(s), read(packOf(s, AT)).pack, 'add');
    merge(target(s), read(packOf(s, AT)).pack, 'replace');
    expect(s).toEqual(before);
  });

  test('merging into a full save returns the whole save so writeInto keeps every other field intact', () => {
    const from = gmSave();
    const live = phone() as Save & { futureField?: { keep: boolean } };
    live.futureField = { keep: true };
    const beforeKeys = Object.keys(live).sort();
    const huntersRef = live.hunters;
    const merged = merge(live, read(packOf(from, AT)).pack, 'add');
    expect(Object.keys(merged.save).sort()).toEqual(beforeKeys);
    expect(merged.save.futureField).toEqual({ keep: true });
    writeInto(live, merged.save);
    expect(Object.keys(live).sort()).toEqual(beforeKeys);
    expect(live.hunters).toBe(huntersRef);
    expect(live.futureField).toEqual({ keep: true });
    expect(itemNames(live)).toEqual(['Frost Shard']);
    expect(live.monsters.map(m => m.name)).toEqual(['Ice Warden']);
  });
});

describe('custom items in a pack (item sync PR 2)', () => {
  test('a custom item arrives in the target\'s catalog under a stamp the merge mints; a built-in\'s edit keeps its id', () => {
    const from = gmSave(), dagger = { ...builtInDefData(DAGGER_DEF_ID, RULES)!, name: 'Old Dagger' };
    from.library.items = { ...from.library.items, [DAGGER_DEF_ID]: dagger };
    const { save, report } = mergePack(target(phone()), read(packOf(from, AT, 'items')).pack, 'add', stampSeq('x'));
    const minted = customItemDefId(OTHER_CATALOG_ID, stampSeq('x')());
    expect(save.library.items).toEqual({ [minted]: SHARD, [DAGGER_DEF_ID]: dagger });
    expect(report.items).toEqual({ added: 2, renamed: 0, replaced: 0, full: 0 });
  });

  test('a bundle and a monster\'s loot that give a custom item follow it to its new id', () => {
    const from = gmSave();
    from.library.rewards = [{ ...HUNT, rewards: { ...HUNT.rewards, items: [grantRef(SHARD_ID, 2)] } }];
    from.monsters = [{ ...WARDEN, loot: { gold: 5, items: [grantRef(SHARD_ID, 1)] } }];
    const doc = packOf(from, AT, 'rewards', 'rb8');
    expect(Object.keys(doc.library.items ?? {}), 'the item a bundle gives travels with it').toEqual([SHARD_ID]);
    const { save } = mergePack(target(phone()), read(packOf(from, AT)).pack, 'add', stampSeq('y'));
    const minted = customItemDefId(OTHER_CATALOG_ID, stampSeq('y')());
    expect(Object.keys(save.library.items)).toEqual([minted]);
    expect(save.library.rewards[0]!.rewards.items).toEqual([grantRef(minted, 2)]);
    expect(save.monsters[0]!.loot.items).toEqual([grantRef(minted, 1)]);
  });

  test('a pack item of the target\'s own catalog that its library lacks keeps its id', () => {
    const { save } = mergePack(target(phone('d3', GM_CATALOG_ID)), read(packOf(gmSave(), AT, 'items')).pack, 'add', stampSeq('z'));
    expect(save.library.items).toEqual({ [SHARD_ID]: SHARD });
  });

  test('a target with no catalog counts every custom item full and takes none; a built-in\'s edit still lands', () => {
    const from = gmSave(), dagger = { ...builtInDefData(DAGGER_DEF_ID, RULES)!, name: 'Old Dagger' };
    from.library.items = { ...from.library.items, [DAGGER_DEF_ID]: dagger };
    const { save, report } = merge(target(phone('d4', null)), read(packOf(from, AT, 'items')).pack, 'add');
    expect(save.library.items).toEqual({ [DAGGER_DEF_ID]: dagger });
    expect(report.items).toEqual({ added: 1, renamed: 0, replaced: 0, full: 1 });
  });
});

describe('a status named anywhere in a shared thing travels with it', () => {
  const ROT: StatusDef = { label: 'Rot', desc: 'Flesh decays.', ops: [{ op: 'damage', type: 'physical', amount: { kind: 'number', value: 1 } }], stack: { cap: 5, leave: { kind: 'never' }, keep: 'fight', threshold: null } };
  /** The other phone's own status under the same key, so Add must rename the pack's Rot to "Rot 2" under `rot-2`. */
  const RUST: StatusDef = { label: 'Rust', desc: 'Metal flakes.', ops: [] };
  const rot = statusKey('rot');
  const apply = { op: 'applyStatus', key: rot, def: ROT, duration: null } as const;
  const heal = { op: 'heal', amount: { kind: 'number', value: 1 } } as const;
  const each = { kind: 'each' } as const;
  const one = (n: number) => ({ kind: 'number', value: n }) as const;
  const active = (extra: Partial<Ability>): Skill => ({ id: skid('s1'), name: 'Rotting Touch', type: 'active', level: 1, label: null, desc: '',
    ability: { ...abilityOf('strike', { id: abilityId('rotting-touch'), name: 'Rotting Touch' }, RULES), ...extra } });
  const passive = (def: Omit<StatusDef, 'label' | 'desc'>): Skill => ({ id: skid('s1'), name: 'Hunger', type: 'passive', level: 1, label: null, desc: '', bonus: {},
    worn: { label: 'Hunger', desc: '', ...def } as StatusDef });
  const zone = { name: 'Mire', duration: null, ops: [], endsWithOwner: false, around: null, grow: null };
  const bundle = (def: Omit<StatusDef, 'label' | 'desc'>) => ({ id: rbid('rb1'), name: 'Spoils', rewards: { ...newRewards(), statuses: [{ key: statusKey('marked'), rounds: 2, def: { label: 'Marked', desc: '', ...def } as StatusDef }] } });
  const hall = (z: object): BattleMap => parseBattleMap({ id: 'mp1', name: 'Bog', w: 4, h: 4, zones: [{ id: 'z1', name: 'Bog', ground: { kind: 'tiles', tiles: [{ x: 1, y: 1 }] }, ops: [], ...z }] }, RULES)!;
  type Case = { where: string; kind: PackKind; name: string; put: (s: Save) => void };
  const CASES: Case[] = [
    { where: 'the ops of the zone an ability leaves', kind: 'skills', name: 'Rotting Touch', put: s => { s.library.skills = [active({ zone: { ...zone, ops: [apply] } })]; } },
    { where: 'a trigger of the zone an ability leaves', kind: 'skills', name: 'Rotting Touch', put: s => { s.library.skills = [active({ zone: { ...zone, triggers: [{ on: 'turnStart', to: 'self', limit: each, ops: [apply] }] } })]; } },
    { where: 'the end of the zone an ability leaves', kind: 'skills', name: 'Rotting Touch', put: s => { s.library.skills = [active({ zone: { ...zone, end: [apply] } })]; } },
    { where: 'an ability\'s price in stacks', kind: 'skills', name: 'Rotting Touch', put: s => { s.library.skills = [active({ prices: [{ kind: 'stacks', key: rot, from: 'self', take: { kind: 'n', n: 1 } }] })]; } },
    { where: 'an ability\'s condition that a status is held', kind: 'skills', name: 'Rotting Touch', put: s => { s.library.skills = [active({ gates: [{ kind: 'holds', key: rot, on: 'self', atLeast: 1 }] })]; } },
    { where: 'the starting statuses of an ability\'s summon', kind: 'skills', name: 'Rotting Touch', put: s => { s.library.skills = [active({ summon: { name: 'Ghoul', archetype: 'brute', rounds: 2, statuses: [{ key: rot, rounds: 2 }] } })]; } },
    { where: 'the status a move op takes', kind: 'skills', name: 'Rotting Touch', put: s => { s.library.skills = [active({ ops: [{ op: 'move', key: rot, take: 'all', from: 'target', as: null }] })]; } },
    { where: 'the status a move op turns its stacks into', kind: 'skills', name: 'Rotting Touch', put: s => { s.library.skills = [active({ ops: [{ op: 'move', key: 'harmful', take: 'all', from: 'target', as: rot }] })]; } },
    { where: 'an ability\'s hand formula', kind: 'skills', name: 'Rotting Touch', put: s => { s.library.skills = [active({ effect: { type: 'physical', by: 'hand', formula: { kind: 'stacks', whose: 'target', key: rot } } })]; } },
    { where: 'the formula of an ability\'s op', kind: 'skills', name: 'Rotting Touch', put: s => { s.library.skills = [active({ ops: [{ op: 'shield', amount: { kind: 'field', key: rot } }] })]; } },
    { where: 'one tier of a worn status\'s op formula', kind: 'skills', name: 'Hunger', put: s => { s.library.skills = [passive({ ops: [{ op: 'damage', type: 'arcane', amount: [one(1), one(2), one(3), one(4), one(5), { kind: 'held', key: rot }] }] })]; } },
    { where: 'a worn status\'s trigger on a status gained', kind: 'skills', name: 'Hunger', put: s => { s.library.skills = [passive({ ops: [], triggers: [{ on: 'statusGained', key: rot, to: 'self', limit: each, ops: [heal] }] })]; } },
    { where: 'a worn status\'s trigger that needs a status held', kind: 'skills', name: 'Hunger', put: s => { s.library.skills = [passive({ ops: [], triggers: [{ on: 'turnStart', to: 'self', limit: each, need: { kind: 'holds', key: rot }, ops: [heal] }] })]; } },
    { where: 'a worn status\'s threshold formula', kind: 'skills', name: 'Hunger', put: s => {
      s.library.skills = [passive({ ops: [], stack: { cap: 5, leave: { kind: 'never' }, keep: 'fight', threshold: { at: { kind: 'formula', formula: { kind: 'stacks', whose: 'user', key: rot } }, to: { kind: 'bearer' }, ops: [heal], then: 'spend' } } })];
    } },
    { where: 'the formula of an item\'s use', kind: 'items', name: 'Rot Salve', put: s => { s.library.items = { [customId('rotsalve')]: { ...parseItemDef({ name: 'Rot Salve', type: 'consumable' })!, effects: [{ op: 'heal', amount: { kind: 'stacks', whose: 'user', key: rot } }] } }; } },
    { where: 'a library status\'s trigger on a status ended', kind: 'statuses', name: 'hunger', put: s => { s.library.statuses.hunger = { label: 'Hunger', desc: '', ops: [], triggers: [{ on: 'statusEnded', key: rot, to: 'self', limit: each, ops: [heal] }] }; } },
    { where: 'a trigger of a reward status\'s def', kind: 'rewards', name: 'Spoils', put: s => { s.library.rewards = [bundle({ ops: [], triggers: [{ on: 'struck', tag: null, to: 'self', limit: each, ops: [apply] }] })]; } },
    { where: 'the threshold of a reward status\'s def', kind: 'rewards', name: 'Spoils', put: s => {
      s.library.rewards = [bundle({ ops: [], stack: { cap: 3, leave: { kind: 'never' }, keep: 'fight', threshold: { at: { kind: 'count', n: 3 }, to: { kind: 'bearer' }, ops: [apply], then: 'spend' } } })];
    } },
    { where: 'the end of a reward status\'s def', kind: 'rewards', name: 'Spoils', put: s => { s.library.rewards = [bundle({ ops: [], end: { ops: [apply], cleanse: 'cancel' } })]; } },
    { where: 'the worn status of a reward\'s title', kind: 'rewards', name: 'Spoils', put: s => {
      s.library.rewards = [{ id: rbid('rb1'), name: 'Spoils', rewards: { ...newRewards(), title: { name: 'Plague Bearer', desc: '', bonus: {}, worn: { label: 'Plague', desc: '', ops: [], triggers: [{ on: 'hitDealt', tag: null, to: 'other', limit: each, ops: [apply] }] } } } }];
    } },
    { where: 'the active of a worn item (powers.ts)', kind: 'items', name: 'Rot Ring', put: s => {
      s.library.items = { [customId('rotring')]: { ...parseItemDef({ name: 'Rot Ring', type: 'accessory', slot: 'ring1' })!, active: { ...LANCE_ABILITY, ops: [apply] } } };
    } },
    { where: 'the active of a reward\'s title (powers.ts)', kind: 'rewards', name: 'Spoils', put: s => {
      s.library.rewards = [{ id: rbid('rb1'), name: 'Spoils', rewards: { ...newRewards(), title: { name: 'Plague Bearer', desc: '', bonus: {}, active: { ...LANCE_ABILITY, ops: [apply] } } } }];
    } },
    { where: 'a monster ability\'s condition', kind: 'monsters', name: 'Ghoul', put: s => {
      s.monsters = [{ ...parseMonster({ name: 'Ghoul', rank: 'C' })!, id: mid('m1'), abilities: [{ ...LANCE_ABILITY, ops: [], gates: [{ kind: 'holds', key: rot, on: 'target', atLeast: 2 }] }] }];
    } },
    { where: 'an NPC\'s ability and starting status', kind: 'npcs', name: 'Rot Guard', put: s => {
      s.library.npcs = [{ ...parseNpc({ name: 'Rot Guard', rank: 'C' })!, id: npcid('npc_1'), statuses: [{ key: 'rot', rounds: 2 }], abilities: [{ ...LANCE_ABILITY, ops: [apply] }] }];
    } },
    { where: 'a trigger of a map\'s zone', kind: 'maps', name: 'Bog', put: s => { s.library.maps = [hall({ triggers: [{ on: 'turnStart', to: 'self', limit: each, ops: [apply] }] })]; } },
    { where: 'the end of a map\'s zone', kind: 'maps', name: 'Bog', put: s => { s.library.maps = [hall({ end: [apply] })]; } },
    { where: 'what a story\'s quest takes when it fails', kind: 'stories', name: 'The debt', put: s => {
      s.library.stories = [{ ...parseStory({ name: 'The debt', for: 'hunters', chapters: [{ words: { title: 'Pay up' }, quest: { title: 'Pay', objectives: [{ label: 'Paid', target: 1 }], onFail: { statuses: [{ key: 'rot', rounds: 3 }] } } }] })!, id: 'st1' as StoryId }];
    } },
  ];
  /** The thing of `kind` called `name` (a status or a feat by its key). */
  const thing = (s: Pick<Save, 'library' | 'monsters'>, kind: PackKind, name: string): unknown => {
    if (kind === 'statuses' || kind === 'feats') return s.library[kind][name];
    if (kind === 'items') return defs(s).find(x => x.name === name);
    const list: readonly { name: string }[] = kind === 'monsters' ? s.monsters : s.library[kind];
    return list.find(x => x.name === name);
  };
  /** The id or key `packOf` takes for the thing of `kind` called `name`. */
  const idOf = (s: Pick<Save, 'library' | 'monsters'>, kind: PackKind, name: string): string => {
    if (kind === 'statuses') return name;
    if (kind === 'items') return Object.entries(s.library.items).find(([, d]) => d.name === name)![0];
    return (thing(s, kind, name) as { id: string }).id;
  };
  /** How many times `key` is written as a whole value in `v`: each place it names that status. */
  const named = (v: unknown, key: string): number => JSON.stringify(v).split(`"${key}"`).length - 1;

  for (const c of CASES) {
    test(`a status named in ${c.where} travels with the shared ${PACK_WORDS[c.kind][0]}, named under its new key when Add renames it`, () => {
      const from = newSave(dev('d1'));
      from.seq = 10;
      from.library.statuses = { rot: copy(ROT) };
      c.put(from);
      const sent = thing(from, c.kind, c.name);
      expect(named(sent, 'rot')).toBeGreaterThan(0);
      const there = phone();
      there.library.statuses = { rot: copy(RUST) };
      const { save } = merge(target(there), read(packOf(from, AT, c.kind, idOf(from, c.kind, c.name))).pack, 'add');
      expect(save.library.statuses.rot).toEqual(RUST);
      expect(save.library.statuses['rot-2']).toEqual({ ...ROT, label: 'Rot 2' });
      const got = thing(save, c.kind, c.name);
      expect({ rot: named(got, 'rot'), 'rot-2': named(got, 'rot-2') }).toEqual({ rot: 0, 'rot-2': named(sent, 'rot') });
    });
  }
});

describe('feats in a pack', () => {
  test('one feat brings the status its reward names; Add of a feat whose key the library holds arrives as "Frost Ward 2", Replace overwrites it', () => {
    const from = gmSave();
    const one = read(packOf(from, AT, 'feats', 'frost-ward'));
    expect(packCounts(one.pack)).toMatchObject({ feats: 1, statuses: 1 });
    const added = merge(target(from), one.pack, 'add');
    expect(Object.keys(added.save.library.feats).sort()).toEqual(['frost-ward', 'frost-ward-2']);
    expect(added.save.library.feats['frost-ward-2']!.name).toBe('Frost Ward 2');
    expect(added.report.feats).toEqual({ added: 1, renamed: 1, replaced: 0, full: 0 });
    const changed = { ...one.pack, feats: { 'frost-ward': { ...FROST_WARD, desc: 'Twenty wolves.' } } };
    const replaced = merge(target(from), changed, 'replace');
    expect(replaced.save.library.feats).toEqual({ 'frost-ward': { ...FROST_WARD, desc: 'Twenty wolves.' } });
    expect(merge({ ...target(from), library: replaced.save.library }, changed, 'replace').save.library.feats).toEqual(replaced.save.library.feats);
  });
  test('a pack holding a built-in as it shipped leaves no entry, and Replace of a changed one brings it back as shipped; a built-in turned off arrives off', () => {
    const from = gmSave(), shipped = BUILT_IN_FEATS.find(([k]) => k === 'ratcatcher')![1];
    const holding = (feats: Record<string, unknown>) => read({ ...packOf(from, AT, 'feats'), library: { feats } }).pack;
    const none = { added: 0, renamed: 0, replaced: 0, full: 0 };
    for (const mode of ['add', 'replace'] as const) {
      const m = merge(target(from), holding({ ratcatcher: shipped }), mode);
      expect(m.save.library.feats).toEqual(from.library.feats);
      expect(m.report.feats).toEqual(none);
    }
    const changed = { ...target(from), library: { ...from.library, feats: { ...from.library.feats, ratcatcher: { ...shipped, rule: { ...shipped.rule, reach: 40 } } } } };
    const back = merge(changed, holding({ ratcatcher: shipped }), 'replace');
    expect(back.save.library.feats).toEqual(from.library.feats);
    expect(back.report.feats).toEqual({ ...none, replaced: 1 });
    const off = merge(target(from), holding({ ratcatcher: { ...shipped, off: true } }), 'add');
    expect(off.save.library.feats).toEqual({ ...from.library.feats, ratcatcher: { ...shipped, off: true } });
    expect(off.report.feats).toEqual({ ...none, added: 1 });
  });
});

describe('stories in a pack', () => {
  test('one story travels whole with the statuses its chapters\' rewards and quests name, without its id', () => {
    const doc = packOf(gmSave(), AT, 'stories', 'st4');
    expect(Object.keys(doc.library).sort()).toEqual(['statuses', 'stories']);
    expect(doc.library.statuses).toEqual({ frostbite: FROSTBITE });
    expect(read(doc).pack.stories).toEqual(noIds([WAGER]));
    expect(JSON.stringify(doc.library.stories)).not.toContain('st4');
  });

  test('Add of a story whose name the library holds arrives as "The wager 2" under a new id, its chapters naming the renamed status', () => {
    const s = gmSave();
    const { save, report } = merge(target(s), read(packOf(s, AT)).pack, 'add');
    expect(save.library.stories.map(x => x.name)).toEqual(['The wager', 'The wager 2']);
    expect(new Set(save.library.stories.map(x => x.id)).size).toBe(2);
    const [kept, added] = save.library.stories;
    expect(kept).toEqual(WAGER);
    expect([added!.chapters[0]!.rewards.statuses[0]!.key, added!.chapters[1]!.quest!.rewards.statuses[0]!.key]).toEqual(['frostbite-2', 'frostbite-2']);
    expect(added!.chapters[0]!.rewards.points).toBe(-1);
    expect(report.stories).toEqual({ added: 1, renamed: 1, replaced: 0, full: 0 });
  });

  test('Replace overwrites the story of the same name and keeps its id; replaced twice changes nothing the second time', () => {
    const s = gmSave(), pack = read(packOf(s, AT, 'stories')).pack;
    const changed = { ...pack, stories: [{ ...pack.stories[0]!, when: 'When a hunter bets.' }] };
    const once = merge(target(s), changed, 'replace');
    expect(once.save.library.stories).toEqual([{ ...WAGER, when: 'When a hunter bets.' }]);
    expect(once.report.stories).toEqual({ added: 0, renamed: 0, replaced: 1, full: 0 });
    expect(merge(once.save, changed, 'replace').save).toEqual(once.save);
  });

  test(`a pack holds at most ${PACK_CAP.stories} stories, and a full library takes no more`, () => {
    const r = read({ schema: SCHEMA, kind: 'library', library: { stories: Array.from({ length: 40 }, (_, i) => ({ name: `S${i}`, chapters: [{ words: { title: 'T' } }] })) } });
    expect(r.counts.stories).toEqual({ kept: PACK_CAP.stories, unreadable: 0, over: 40 - PACK_CAP.stories });
    const full = newSave(dev('d'));
    full.library.stories = r.pack.stories.map((x, i) => ({ ...x, name: `Mine ${i}`, id: `st${i + 1}` as StoryId }));
    const merged = merge(target(full), { ...r.pack, stories: r.pack.stories.slice(0, 2) }, 'add');
    expect([merged.save.library.stories.length, merged.report.stories.full]).toEqual([PACK_CAP.stories, 2]);
  });
});

describe('ready gates in a pack (R4)', () => {
  test('one ready gate travels with its custom monsters, NPCs, map, preset items, and statuses, with zero raw save ids', () => {
    const from = gmSave();
    const doc = packOf(from, AT, 'gates', FROST_CAVERN.id);
    expect(Object.keys(doc.library).sort()).toEqual(['gates', 'items', 'maps', 'npcs', 'statuses']);
    expect(doc.monsters).toHaveLength(1);
    const wire = JSON.stringify(doc);
    expect(wire).not.toContain(FROST_CAVERN.id);
    expect(wire).not.toContain(WARDEN.id);
    expect(wire).not.toContain(HALL.id);
    expect(wire).not.toContain(SCOUT_NPC.id);
    expect(doc.library.gates![0]!.map).toEqual({ kind: 'pack', index: 0 });
    expect(doc.library.gates![0]!.monsters).toEqual([
      { monster: { kind: 'pack', index: 0 }, count: 2, wave: 1 },
      { monster: { kind: 'seed', slug: 'goblin' }, count: 3, wave: 2 },
    ]);
    expect(doc.library.gates![0]!.boss).toEqual({ kind: 'pack', index: 0 });
    expect(doc.library.gates![0]!.npcs).toEqual([{ npc: { kind: 'pack', index: 0 }, count: 1, side: 'party', wave: 1 }]);
  });

  test('a ready gate referencing only shipped seeds bundles no extra monsters or maps, and passes seed slugs through', () => {
    const s = newSave(dev('d-seed'));
    const seedGate: GateBlueprint = {
      ...parseGateBlueprint({
        name: 'Crypt Run',
        rank: 'E',
        type: 'normal',
        mapId: seedId<'mp'>('sunken-crypt'),
        monsters: [{ monsterId: seedId<'m'>('tunnel-rat'), count: 3 }],
        bossId: seedId<'m'>('sump-troll'),
        npcs: [],
        difficulty: DEFAULT_DIFFICULTY,
        solo: false,
        notes: 'Seed only.',
      })!,
      id: saveId('gt', 1),
    };
    s.library.gates = [seedGate];
    const doc = packOf(s, AT, 'gates', seedGate.id);
    expect(Object.keys(doc.library)).toEqual(['gates']);
    expect(doc.monsters).toBeUndefined();
    const dst = merge(target(phone()), read(doc).pack, 'add').save;
    expect(dst.library.gates[0]!.mapId).toBe(seedId<'mp'>('sunken-crypt'));
    expect(dst.library.gates[0]!.monsters).toEqual([{ monsterId: seedId<'m'>('tunnel-rat'), count: 3 }]);
    expect(dst.library.gates[0]!.bossId).toBe(seedId<'m'>('sump-troll'));
  });

  test('Add twice creates "Frost Cavern 2" linked to the newly renamed monster, map, NPC, and preset item; Replace is idempotent', () => {
    const s = gmSave();
    const pack = read(packOf(s, AT, 'gates', FROST_CAVERN.id)).pack;
    const added = merge(target(s), pack, 'add');
    expect(added.save.library.gates.map(g => g.name)).toEqual(['Frost Cavern', 'Frost Cavern 2']);
    expect(added.report.gates).toEqual({ added: 1, renamed: 1, replaced: 0, full: 0 });
    const g2 = added.save.library.gates[1]!;
    expect(g2.mapId).toBe(added.save.library.maps[1]!.id);
    expect(g2.monsters[0]!.monsterId).toBe(added.save.monsters[1]!.id);
    expect(g2.monsters[1]!.monsterId).toBe(seedId<'m'>('goblin'));
    expect(g2.bossId).toBe(added.save.monsters[1]!.id);
    expect(g2.npcs[0]!.npcId).toBe(added.save.library.npcs[1]!.id);
    expect(g2.preset.at).toBe('edited');
    if (g2.preset.at !== 'none') {
      const ref = g2.preset.items[0]!.item;
      expect(ref.kind).toBe('ref');
      if (ref.kind === 'ref') expect(ref.defId).not.toBe(SHARD_ID);
    }

    const rep1 = merge(target(s), pack, 'replace');
    expect(rep1.report.gates).toEqual({ added: 0, renamed: 0, replaced: 1, full: 0 });
    expect(rep1.save.library.gates[0]!.id).toBe(FROST_CAVERN.id);
    const rep2 = merge(rep1.save, pack, 'replace');
    expect(rep2.save).toEqual(rep1.save);
  });

  test('an unreadable monster, NPC or map ahead of the ones a ready gate names leaves the gate naming the right ones after import', () => {
    const made = packOf(gmSave(), AT, 'gates', FROST_CAVERN.id);
    const bat = parseMonster({ name: 'Cave Bat', rank: 'E' })!;
    // Each list starts with an entry its parser refuses, so the kept lists are shorter than the data.
    const doc = {
      ...made,
      monsters: [7, bat, ...made.monsters!],
      library: {
        ...made.library,
        npcs: [7, ...made.library.npcs!],
        maps: [7, ...made.library.maps!],
        gates: [{
          ...made.library.gates![0]!,
          map: { kind: 'pack', index: 1 },
          monsters: [
            { monster: { kind: 'pack', index: 2 }, count: 2, wave: 1 },
            { monster: { kind: 'seed', slug: 'goblin' }, count: 3, wave: 2 },
            { monster: { kind: 'pack', index: 1 }, count: 1 },
            { monster: { kind: 'pack', index: 0 }, count: 9 },
          ],
          boss: { kind: 'pack', index: 2 },
          npcs: [{ npc: { kind: 'pack', index: 1 }, count: 1, side: 'party', wave: 1 }, { npc: { kind: 'pack', index: 0 }, count: 4, side: 'foe' }],
        }],
      },
    };
    const r = read(doc);
    expect([r.counts.monsters, r.counts.npcs, r.counts.maps]).toEqual([
      { kept: 2, unreadable: 1, over: 0 }, { kept: 1, unreadable: 1, over: 0 }, { kept: 1, unreadable: 1, over: 0 },
    ]);
    const g = r.pack.gates[0]!;
    expect(g.monsters).toEqual([
      { monster: { kind: 'pack', index: 1 }, count: 2, wave: 1 },
      { monster: { kind: 'seed', slug: 'goblin' }, count: 3, wave: 2 },
      { monster: { kind: 'pack', index: 0 }, count: 1 },
    ]);
    expect([g.boss, g.map]).toEqual([{ kind: 'pack', index: 1 }, { kind: 'pack', index: 0 }]);
    expect(g.npcs).toEqual([{ npc: { kind: 'pack', index: 0 }, count: 1, side: 'party', wave: 1 }]);

    const dst = merge(target(phone()), r.pack, 'add').save;
    const landed = dst.library.gates[0]!;
    const monsterName = (id: string | null) => dst.monsters.find(m => m.id === id)?.name;
    expect(landed.monsters.map(m => monsterName(m.monsterId) ?? m.monsterId)).toEqual(['Ice Warden', seedId<'m'>('goblin'), 'Cave Bat']);
    expect(monsterName(landed.bossId)).toBe('Ice Warden');
    expect(landed.npcs.map(n => dst.library.npcs.find(x => x.id === n.npcId)?.name)).toEqual(['Frost Scout']);
    expect(dst.library.maps.find(m => m.id === landed.mapId)?.name).toBe(HALL.name);
  });

  test('importing a ready gate into a full second phone drops unmerged custom refs cleanly and clones into a live fightable gate on a clean phone', () => {
    const from = gmSave();
    const pack = read(packOf(from, AT, 'gates', FROST_CAVERN.id)).pack;
    const dst = phone('d-live');
    const merged = mergePack(dst, pack, 'add', stampSeq('cl'));
    const bp = merged.save.library.gates[0]!;
    const cloned = cloneGateTemplate(merged.save, bp.id, { at: AT, cap: RULES.logCap }, RULES);
    expect('ok' in cloned).toBe(false);
    if ('ok' in cloned) return;
    expect(cloned.dropped).toEqual({ monsters: 0, boss: false, npcs: 0, map: false });
    expect(cloned.gate.mapId).toBe(merged.save.library.maps[0]!.id);
    expect(cloned.gate.bossId).toBe(merged.save.monsters[0]!.id);
    expect(cloned.gate.npcs[0]!.npcId).toBe(merged.save.library.npcs[0]!.id);

    // When target save's maps/monsters/npcs are already full, the gate still merges with unmerged custom refs dropped.
    const full = phone('d-full');
    full.library.maps = Array.from({ length: PACK_CAP.maps }, (_, i) => ({ ...HALL, id: `mp${i + 1}` as BattleMap['id'], name: `Map ${i}` }));
    full.monsters = Array.from({ length: PACK_CAP.monsters }, (_, i) => ({ ...WARDEN, id: `m${i + 1}` as Monster['id'], name: `Mon ${i}` }));
    full.library.npcs = Array.from({ length: PACK_CAP.npcs }, (_, i) => ({ ...SCOUT_NPC, id: `npc_${i + 1}` as Npc['id'], name: `Npc ${i}` }));
    const mergedFull = merge(target(full), pack, 'add');
    expect(mergedFull.save.library.gates).toHaveLength(1);
    const landed = mergedFull.save.library.gates[0]!;
    expect(landed.mapId).toBeNull();
    expect(landed.monsters).toEqual([{ monsterId: seedId<'m'>('goblin'), count: 3, wave: 2 }]);
    expect(landed.bossId).toBeNull();
    expect(landed.difficulty.boss).toEqual({ at: 'follows' });
    expect(landed.npcs).toEqual([]);
    expect(mergedFull.trimmedGates, 'reports ready gates that lost linked entries due to full lists').toEqual([FROST_CAVERN.name]);
    expect(merged.trimmedGates, 'clean import reports no trimmed ready gates').toEqual([]);

    expect(libraryFullWarning(merged.report, merged.trimmedGates), 'no warning when everything fit').toBeNull();
    const warnFull = libraryFullWarning(mergedFull.report, mergedFull.trimmedGates);
    expect(warnFull, 'warning emitted when lists were full and a ready gate was trimmed').not.toBeNull();
    expect(Array.isArray(warnFull!.body), 'separate sentences for skipped entries and trimmed ready gates').toBe(true);
    expect(warnFull!.body).toEqual([
      'Your library was full, so the skipped entries below were not imported.',
      'The ready gates listed below were imported without links to full lists. Delete some entries in the Workshop and import again.',
    ]);
    expect(warnFull!.lines).toContain(`Ready gate "${FROST_CAVERN.name}": imported without linked monsters, NPCs, or map because their lists were full`);
    const skippedOnly = libraryFullWarning(mergedFull.report, []);
    expect(skippedOnly?.body).toBe('Your library was full, so these entries were not imported. Delete some entries in the Workshop and import again.');
  });

  test(`a pack holds at most ${PACK_CAP.gates} ready gates, and a full library takes no more`, () => {
    const r = read({ schema: SCHEMA, kind: 'library', library: { gates: Array.from({ length: 60 }, (_, i) => ({ name: `Gate ${i}` })) } });
    expect(r.counts.gates).toEqual({ kept: PACK_CAP.gates, unreadable: 0, over: 60 - PACK_CAP.gates });
    const full = newSave(dev('d-gfull'));
    full.library.gates = Array.from({ length: PACK_CAP.gates }, (_, i) => ({
      ...parseGateBlueprint({ name: `Mine ${i}` })!,
      id: `gt${i + 1}` as GateBlueprintId,
    }));
    const merged = merge(target(full), { ...r.pack, gates: r.pack.gates.slice(0, 2) }, 'add');
    expect([merged.save.library.gates.length, merged.report.gates.full]).toEqual([PACK_CAP.gates, 2]);
  });
});

describe('table packs (house rules, shop stock, roll tables)', () => {
  test('an old build pack without table still imports, and a new pack without table options loads in the old shape', () => {
    const oldWire = {
      schema: 6,
      kind: 'library',
      savedAt: AT,
      library: { statuses: { frostbite: copy(FROSTBITE) } },
    };
    const rOld = read(oldWire);
    expect(rOld.pack.table).toBeUndefined();
    expect(hasPackTable(rOld.pack)).toBe(false);
    const dst = phone('d-old');
    dst.rulesOverrides = { xpPerLevel: 80 };
    dst.shop = [DAGGER_DEF_ID];
    const mOld = mergePack(dst, rOld.pack, 'add', stampSeq('o'));
    expect(mOld.table).toEqual({ rules: false, shop: false, tables: false });
    expect(mOld.save.rulesOverrides).toEqual({ xpPerLevel: 80 });
    expect(mOld.save.shop).toEqual([DAGGER_DEF_ID]);

    const from = gmSave();
    from.rulesOverrides = { xpPerLevel: 50, gmTables: { urgent: ['Save the town | Move fast | 200'] } };
    from.shop = [DAGGER_DEF_ID, SHARD_ID];
    const docNoTable = packOf(from, AT);
    expect(docNoTable.schema).toBe(6);
    expect(docNoTable).not.toHaveProperty('table');
    expect(Object.keys(docNoTable).sort()).toEqual(['kind', 'library', 'monsters', 'savedAt', 'schema']);
    const rNew = read(docNoTable);
    expect(rNew.pack.table).toBeUndefined();
    expect(hasPackTable(rNew.pack)).toBe(false);
    expect(PACK_KINDS).not.toContain('table');
  });

  test('exporting house rules strips phone caps, rarity colors, and roll tables, keeps table and GM rules, and bundles daily reward items and statuses', () => {
    const from = gmSave();
    from.rulesOverrides = {
      xpPerLevel: 50,
      pointsPerLevel: 4,
      logCap: 999,
      rollCap: 888,
      backupCap: 15,
      rarities: { rare: { color: '#ff00ff', rank: 'B' } },
      titles: [{ key: 'iron-vanguard', name: 'Iron Vanguard', desc: 'Stands first.', bonus: { vit: 2 }, band: 'D' }],
      dailyTemplate: {
        title: 'Winter Drill',
        rewards: {
          xp: 120,
          items: [grantRef(SHARD_ID)],
          statuses: [{ key: 'frostbite', rounds: 2 }],
        },
      },
      gateNames: ['Glass Spire', 'Ashen Vault'],
      gmTables: { urgent: ['Hold the breach | Keep the line | 250'] },
    };

    // Export rules only (`kind: 'none'`) -> custom item and status named by dailyTemplate travel automatically!
    const doc = packOf(from, AT, 'none', null, { rules: true });
    expect(doc.schema).toBe(6);
    expect(doc.table?.rules).toBeDefined();
    expect(doc.table?.shop).toBeUndefined();
    expect(doc.table?.tables).toBeUndefined();
    expect(doc.table?.rules).not.toHaveProperty('logCap');
    expect(doc.table?.rules).not.toHaveProperty('rollCap');
    expect(doc.table?.rules).not.toHaveProperty('backupCap');
    expect(doc.table?.rules).not.toHaveProperty('gmTables');
    expect(doc.table?.rules).not.toHaveProperty('gateNames');
    expect((doc.table?.rules?.rarities as Record<string, Record<string, unknown>>)?.rare).toEqual({ rank: 'B' });
    expect(Object.keys(doc.library.items ?? {})).toEqual([SHARD_ID]);
    expect(Object.keys(doc.library.statuses ?? {})).toEqual(['frostbite']);

    const r = read(doc);
    expect(hasPackTable(r.pack)).toBe(true);
    const changes = packRuleChanges(r.pack.table!.rules!);
    const paths = changes.map(c => c.path);
    for (const p of ['xpPerLevel', 'pointsPerLevel', 'rarities.rare.rank', 'titles', 'dailyTemplate.title', 'dailyTemplate.rewards.xp']) {
      expect(paths).toContain(p);
    }

    // Target has existing rules, phone caps, rarity color, roll tables, an existing Frostbite status, and an unfinished daily quest.
    const dst = phone('d-rules');
    dst.library.statuses = { frostbite: { label: 'Frostbite', desc: 'Old local one.', ops: [] } };
    dst.rulesOverrides = {
      gateParty: 6,
      backupCap: 12,
      logCap: 300,
      rarities: { rare: { color: '#112233', rank: 'A' } },
      gateNames: ['My Gate'],
      gmTables: { whisper: ['Stay quiet.'] },
    };
    const h = {
      ...newHunter(RULES),
      name: 'Aria',
      quests: [{
        ...newQuest(),
        kind: 'daily' as const,
        from: 'system' as const,
        title: 'Winter Drill',
        objectives: RULES.dailyTemplate.objectives.map(o => ({ ...o })),
        rewards: copy(RULES.dailyTemplate.rewards),
      }],
    };
    dst.hunters = [h];

    // Leaving tableApply.rules off does not touch rulesOverrides.
    const untouched = mergePack(dst, r.pack, 'add', stampSeq('u'));
    expect(untouched.table).toEqual({ rules: false, shop: false, tables: false });
    expect(untouched.save.rulesOverrides).toEqual(dst.rulesOverrides);

    // Applying tableApply.rules replaces table/GM rules whole (dropping gateParty: 6), preserves phone caps, rarity color, and roll tables,
    // rekeys dailyTemplate's custom item id and renames its status key to frostbite-2, and updates today's unfinished daily reward.
    const applied = mergePack(dst, r.pack, 'add', stampSeq('r'), { rules: true });
    expect(applied.table).toEqual({ rules: true, shop: false, tables: false });
    const ov = applied.save.rulesOverrides;
    expect(ov.xpPerLevel).toBe(50);
    expect(ov.pointsPerLevel).toBe(4);
    expect(ov.gateParty).toBeUndefined();
    expect(ov.backupCap).toBe(12);
    expect(ov.logCap).toBe(300);
    expect((ov.rarities as Record<string, Record<string, unknown>>).rare).toEqual({ color: '#112233', rank: 'B' });
    expect(ov.gateNames).toEqual(['My Gate']);
    expect(ov.gmTables).toEqual({ whisper: ['Stay quiet.'] });

    const newItemId = Object.keys(applied.save.library.items)[0]!;
    expect(newItemId).not.toBe(SHARD_ID);
    const dailyOv = ov.dailyTemplate as { rewards: { items: { kind: string; defId: string }[]; statuses: { key: string }[] } };
    expect(dailyOv.rewards.items[0]!.defId).toBe(newItemId);
    expect(dailyOv.rewards.statuses[0]!.key).toBe('frostbite-2');
    expect(applied.save.hunters[0]!.quests[0]!.rewards.xp).toBe(120);
  });

  test('exporting shop stock bundles stocked custom items and their statuses, and import rekeys shop ids to the target catalog', () => {
    const from = gmSave();
    from.shop = [DAGGER_DEF_ID, SHARD_ID];
    const doc = packOf(from, AT, 'none', null, { shop: true });
    expect(doc.table?.shop).toEqual([DAGGER_DEF_ID, SHARD_ID]);
    expect(Object.keys(doc.library.items ?? {})).toEqual([SHARD_ID]);
    expect(Object.keys(doc.library.statuses ?? {})).toEqual(['frostbite']);

    const r = read(doc);
    const dst = phone('d-shop');
    dst.shop = [DAGGER_DEF_ID];
    const applied = mergePack(dst, r.pack, 'add', stampSeq('sh'), { shop: true });
    expect(applied.table).toEqual({ rules: false, shop: true, tables: false });
    const newItemId = Object.keys(applied.save.library.items)[0]!;
    expect(applied.save.shop).toEqual([DAGGER_DEF_ID, newItemId]);

    // Default shop (save.shop === null) exports DEFAULT_SHOP_IDS when shop is requested, and importing it writes null so the target keeps following future builds.
    const defSave = phone('d-defshop');
    defSave.shop = null;
    const defDoc = packOf(defSave, AT, 'none', null, { shop: true });
    expect(defDoc.table?.shop).toEqual([...DEFAULT_SHOP_IDS]);
    const customDst = phone('d-custom-to-def');
    customDst.shop = [DAGGER_DEF_ID];
    const restoredDef = mergePack(customDst, read(defDoc).pack, 'add', stampSeq('ds'), { shop: true });
    expect(restoredDef.table.shop).toBe(true);
    expect(restoredDef.save.shop).toBeNull();

    // When target's item library is already full, unmerged custom shop ids are dropped while built-ins still land.
    const fullDst = phone('d-fullshop');
    fullDst.library.items = Object.fromEntries(
      Object.entries(items(PACK_CAP.items, OTHER_CATALOG_ID)).map(([k, d]) => [k, parseItemDef(d)!]),
    ) as Record<ItemDefId, ItemDefData>;
    const fullMerged = mergePack(fullDst, r.pack, 'add', stampSeq('fs'), { shop: true });
    expect(fullMerged.report.items.full).toBe(1);
    expect(fullMerged.save.shop).toEqual([DAGGER_DEF_ID]);
  });

  test('exporting and importing roll tables replaces gmTables and gateNames whole while keeping house rules and phone caps', () => {
    const from = gmSave();
    from.rulesOverrides = {
      xpPerLevel: 60,
      gateNames: ['Obsidian Gate', 'Ivory Vault'],
      gmTables: {
        encounter: { E: ['3 frost goblins'] },
        urgent: ['Seal the rift | Close it before dusk | 220'],
      },
    };
    const doc = packOf(from, AT, 'none', null, { tables: true });
    expect(doc.table?.rules).toBeUndefined();
    expect(doc.table?.tables?.gateNames).toEqual(['Obsidian Gate', 'Ivory Vault']);
    expect(doc.table?.tables?.gmTables).toEqual({
      encounter: { E: ['3 frost goblins'] },
      urgent: ['Seal the rift | Close it before dusk | 220'],
    });
    expect(packRollTablesCount(doc.table?.tables)).toBe(3);
    expect(packRollTableNames(doc.table?.tables)).toEqual(['Random fight', 'Urgent quests', 'Gate names']);

    const r = read(doc);
    const dst = phone('d-tables');
    dst.rulesOverrides = {
      xpPerLevel: 200,
      backupCap: 10,
      gmTables: { whisper: ['Old whisper.'] },
    };
    const applied = mergePack(dst, r.pack, 'add', stampSeq('tb'), { tables: true });
    expect(applied.table).toEqual({ rules: false, shop: false, tables: true });
    expect(applied.save.rulesOverrides.xpPerLevel).toBe(200);
    expect(applied.save.rulesOverrides.backupCap).toBe(10);
    expect(applied.save.rulesOverrides.gateNames).toEqual(['Obsidian Gate', 'Ivory Vault']);
    expect(applied.save.rulesOverrides.gmTables).toEqual({
      encounter: { E: ['3 frost goblins'] },
      urgent: ['Seal the rift | Close it before dusk | 220'],
    });
  });

  test('parsePack sanitizes invalid table fields, caps shop at SHOP_MAX, and drops oversized or all-invalid table.rules', () => {
    const hugeList = Array.from({ length: 800 }, (_, i) => `Custom Job Name ${i} ${'x'.repeat(80)}`);
    const overDoc = read({
      schema: SCHEMA,
      kind: 'library',
      library: {},
      table: {
        rules: { jobs: hugeList },
        shop: [DAGGER_DEF_ID, 'not-an-id', 42, ...Array.from({ length: SHOP_MAX + 10 }, (_, i) => customId(`item${String(i).padStart(4, '0')}`))],
        tables: { gmTables: { encounter: {} }, gateNames: [123] },
      },
    });
    expect(JSON.stringify({ ov: { jobs: hugeList } }).length).toBeGreaterThan(DOC_MAX);
    expect(overDoc.pack.table?.rules).toBeUndefined();
    expect(overDoc.tableNotes).toEqual([PACK_TABLE_WORDS.rulesTooLarge]);
    expect(overDoc.pack.table?.shop).toHaveLength(SHOP_MAX);
    expect(overDoc.pack.table?.tables).toBeUndefined();

    const allBad = read({
      schema: SCHEMA,
      kind: 'library',
      library: {},
      table: {
        rules: { totallyUnknownRule: 999 },
        shop: ['bad-id', 99],
        tables: 'nope',
      },
    });
    expect(allBad.pack.table).toBeUndefined();
    expect(allBad.tableNotes).toEqual([PACK_TABLE_WORDS.rulesUnreadable]);
    expect(hasPackTable(allBad.pack)).toBe(false);

    // Explicit empty rules ({}) is valid (resets to Standard defaults).
    const std = read({ schema: SCHEMA, kind: 'library', library: {}, table: { rules: {} } });
    expect(std.pack.table?.rules).toEqual({});
    expect(std.tableNotes).toBeUndefined();
    expect(hasPackTable(std.pack)).toBe(true);
    expect(PACK_TABLE_WORDS.importRules(1)).toBe('Replace house rules (1 change)');
    expect(PACK_TABLE_WORDS.importRules(3)).toBe('Replace house rules (3 changes)');
    expect(PACK_TABLE_WORDS.importShop(1)).toBe('Replace shop stock (1 item)');
    expect(PACK_TABLE_WORDS.importShop(5)).toBe('Replace shop stock (5 items)');

    const st = packTableStatus(phone('d-status'));
    expect(st).toEqual({ rulesCount: 0, shopCount: DEFAULT_SHOP_IDS.length, shopCustom: false, tablesCount: 0 });
    expect(packRulesOf({ backupCap: 14, xpPerLevel: 75 })).toEqual({ xpPerLevel: 75 });
    expect(packRollTablesOf({ gmTables: { encounter: {} } })).toBeNull();
  });

  test('non-shipped custom rarity stays whole, rules+tables tick together, Replace is idempotent, and unknown rule keys apply in part', () => {
    const from = gmSave();
    from.rulesOverrides = {
      xpPerLevel: 55,
      rarities: { rare: { color: '#ff00ff', rank: 'B' } },
      gateNames: ['Obsidian Gate'],
      gmTables: { urgent: ['Hold the bridge | Do not retreat | 200'] },
    };
    from.shop = [DAGGER_DEF_ID, SHARD_ID];
    const doc = packOf(from, AT, 'all', null, { rules: true, shop: true, tables: true });
    // Inject an unknown future key beside valid rules in the wire doc.
    const wire = copy(doc) as unknown as { table: { rules: Record<string, unknown> } };
    wire.table.rules.futureToggle = true;
    const r = read(wire);
    expect(r.tableNotes).toBeUndefined();
    expect(r.pack.table?.rules).toMatchObject({ xpPerLevel: 55, rarities: { rare: { rank: 'B' } } });
    expect(r.pack.table?.rules).not.toHaveProperty('futureToggle');

    // Target has a non-shipped custom rarity (kept whole) plus a shipped rarity color (color kept, rank updated) and phone backupCap.
    const dst = phone('d-combo');
    dst.rulesOverrides = {
      gateParty: 6,
      backupCap: 14,
      rarities: {
        rare: { color: '#112233', rank: 'A' },
        relic: { color: '#ff8800', rank: 'S' },
      },
      gmTables: { whisper: ['Old whisper.'] },
    };

    // Rules + tables + shop ticked together under Replace.
    const once = mergePack(dst, r.pack, 'replace', stampSeq('c1'), { rules: true, shop: true, tables: true });
    expect(once.table).toEqual({ rules: true, shop: true, tables: true });
    expect(once.save.rulesOverrides).toEqual({
      xpPerLevel: 55,
      backupCap: 14,
      rarities: {
        rare: { color: '#112233', rank: 'B' },
        relic: { color: '#ff8800', rank: 'S' },
      },
      gateNames: ['Obsidian Gate'],
      gmTables: { urgent: ['Hold the bridge | Do not retreat | 200'] },
    });

    // Running Replace a second time with the same table pack is idempotent.
    const twice = mergePack(once.save, r.pack, 'replace', stampSeq('c2'), { rules: true, shop: true, tables: true });
    expect(twice.save.rulesOverrides).toEqual(once.save.rulesOverrides);
    expect(twice.save.shop).toEqual(once.save.shop);
    expect(Object.keys(twice.save.library.items)).toEqual(Object.keys(once.save.library.items));
  });
});
