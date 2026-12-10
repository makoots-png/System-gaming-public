import { describe, expect, test } from 'bun:test';
import { keystoneSwitched, primerRuleSet, ruleSet, rulesReset, withRoomRules, roomRulesOf, rulesSaved, tutorialRuleSet } from '../src/core/hunter/build.ts';
import { fits, loadoutCap, overwriteLoadout, removeLoadout, renameLoadout, saveLoadout, swapLoadout } from '../src/core/hunter/loadouts.ts';
import { LIMITS, newHunter, newSave } from '../src/core/save.ts';
import type { Hunter, Save } from '../src/core/save.ts';
import { parseItemDef } from '../src/core/registry/item-book.ts';
import type { HeldItem } from '../src/core/registry/item-book.ts';
import { RULES, rulesOf } from '../src/core/rules.ts';
import type { Rules } from '../src/core/rules.ts';
import { priceOf, valueOf, RARITIES } from '../src/core/registry/items.ts';
import { FULL_HEAL } from '../src/core/combat/effect-ops.ts';
import { sellPrice } from '../src/core/hunter/inventory.ts';
import { DOCS, WIRES } from '../src/core/protocol.ts';
import type { RoomRules } from '../src/core/protocol.ts';
import { isRefused } from '../src/core/save-step.ts';
import type { Refused } from '../src/core/save-step.ts';
import { dev, iid, loid } from './fixtures/ids.ts';

const ok = <T>(r: T | Refused): T => { if (isRefused(r)) throw new Error(`refused: ${r.why}`); return r as T; };
const R = RULES as Rules;
/** A C-rank hunter at level 3 with 100 gold. */
const hunter = (o: Partial<Hunter> = {}): Hunter => ({ ...newHunter(R), rank: 'C', level: 3, gold: 100, ...o });

describe('the GM\'s room switches', () => {
  test('keystoneSwitched flips only fight.keystone.on via ruleSet and keeps other overrides sparse', () => {
    const save = { rulesOverrides: { logCap: 50, fight: { armorK: 55 } }, hunters: [], other: 1 };
    const on = ok(keystoneSwitched(save, true));
    expect(on).toEqual({ rulesOverrides: { logCap: 50, fight: { armorK: 55, keystone: { on: true } } }, hunters: [], other: 1 });
    expect(ok(keystoneSwitched(on, false))).toEqual({ rulesOverrides: { logCap: 50, fight: { armorK: 55 } }, hunters: [], other: 1 });
  });
  test('in a room a player\'s personal gates follow the room\'s overrides, and their own overrides are ignored until they leave', () => {
    const own = rulesOf({ solo: { hours: 12, held: 5 }, pointsPerLevel: 7 });
    const inRoom = withRoomRules(own, roomRulesOf({ solo: { personal: true, hours: 4 } }));
    expect(inRoom.solo).toEqual({ ...RULES.solo, personal: true, hours: 4 });
    expect(inRoom.pointsPerLevel, 'player\'s own pointsPerLevel is ignored in a room').toBe(RULES.pointsPerLevel);
    expect(withRoomRules(own, null), 'out of the room: the player\'s own rules, the same object').toBe(own);
    expect(roomRulesOf({ solo: { hours: 6 } })).toEqual({ ov: { solo: { hours: 6 } } });
    expect(roomRulesOf({ solo: { personal: true, hours: 6 } })).toEqual({ ov: { solo: { hours: 6, personal: true } } });
  });
  test('in a room a player\'s feats follow the GM\'s switch', () => {
    const own = rulesOf({ feats: { on: false } });
    expect(roomRulesOf({ feats: { on: false } })).toEqual({ ov: { feats: { on: false } } });
    expect(withRoomRules(rulesOf({}), roomRulesOf({ feats: { on: false } })).feats.on).toBe(false);
    expect(withRoomRules(own, roomRulesOf({})).feats.on, 'shipped room default overrides player\'s own off').toBe(true);
  });
  test('in a room a player\'s trading follows the GM\'s switch, whatever its own', () => {
    expect(roomRulesOf({ trade: { on: false } })).toEqual({ ov: { trade: { on: false } } });
    expect(withRoomRules(rulesOf({}), roomRulesOf({ trade: { on: false } })).trade.on, 'the GM turned it off').toBe(false);
    const own = rulesOf({ trade: { on: false } });
    expect(withRoomRules(own, roomRulesOf({})).trade.on, 'the GM\'s on over a player\'s own off').toBe(true);
    expect(withRoomRules(own, null).trade.on, 'out of the room: the player\'s own').toBe(false);
  });
  test('primerRuleSet flips only primer.on via ruleSet, keeps other overrides, and players follow the GM\'s room switch', () => {
    const save = { rulesOverrides: { logCap: 50, trade: { on: false } }, hunters: [], other: 1 };
    const on = ok(primerRuleSet(save, true));
    expect(on).toEqual({ rulesOverrides: { logCap: 50, trade: { on: false }, primer: { on: true } }, hunters: [], other: 1 });
    expect(ok(primerRuleSet(on, false))).toEqual({ rulesOverrides: { logCap: 50, trade: { on: false } }, hunters: [], other: 1 });
    expect(RULES.primer.on, 'default is locked').toBe(false);
    expect(roomRulesOf({ primer: { on: true } })).toEqual({ ov: { primer: { on: true } } });
    expect(withRoomRules(rulesOf({}), roomRulesOf({ primer: { on: true } })).primer.on).toBe(true);
    const ownOn = rulesOf({ primer: { on: true } });
    expect(withRoomRules(ownOn, roomRulesOf({})).primer.on, 'locked room overrides own true').toBe(false);
    expect(withRoomRules(ownOn, null).primer.on, 'out of the room: own rules').toBe(true);
  });
  test('tutorialRuleSet flips only tutorial.on via ruleSet, keeps other overrides, and players follow the GM\'s room switch', () => {
    const save = { rulesOverrides: { logCap: 50, trade: { on: false } }, hunters: [], other: 1 };
    const off = ok(tutorialRuleSet(save, false));
    expect(off).toEqual({ rulesOverrides: { logCap: 50, trade: { on: false }, tutorial: { on: false } }, hunters: [], other: 1 });
    expect(ok(tutorialRuleSet(off, true))).toEqual({ rulesOverrides: { logCap: 50, trade: { on: false } }, hunters: [], other: 1 });
    expect(RULES.tutorial.on, 'default is on').toBe(true);
    expect(roomRulesOf({ tutorial: { on: false } })).toEqual({ ov: { tutorial: { on: false } } });
    expect(withRoomRules(rulesOf({}), roomRulesOf({ tutorial: { on: false } })).tutorial.on).toBe(false);
    const ownOff = rulesOf({ tutorial: { on: false } });
    expect(withRoomRules(ownOff, roomRulesOf({})).tutorial.on, 'room on overrides own false').toBe(true);
    expect(withRoomRules(ownOff, null).tutorial.on, 'out of the room: own rules').toBe(false);
  });
  test('table rules like pointsPerLevel and fight numbers travel to players, while phone-owned overrides stay local', () => {
    const mine = rulesOf({
      pointsPerLevel: 9,
      xpPerLevel: 50,
      fight: { armorK: 90, hpBase: 80 },
      logCap: 42,
      rollCap: 15,
      backupCap: 3,
      rarities: { rare: { color: '#123456', rank: 'S' } },
    });
    const gmRoom = roomRulesOf({
      pointsPerLevel: 5,
      fight: { armorK: 55 },
      logCap: 500,
      rarities: { rare: { rank: 'B', color: '#000000' } },
    });
    const active = withRoomRules(mine, gmRoom);
    // Table-owned rules come from GM over shipped RULES (never player's own)
    expect(active.pointsPerLevel).toBe(5);
    expect(active.xpPerLevel).toBe(RULES.xpPerLevel);
    expect(active.fight.armorK).toBe(55);
    expect(active.fight.hpBase).toBe(RULES.fight.hpBase);
    expect(active.rarities.rare).toEqual({ color: '#123456', rank: 'B' });
    // Phone-owned rules stay the player's own
    expect(active.logCap).toBe(42);
    expect(active.rollCap).toBe(15);
    expect(active.backupCap).toBe(3);
    // Leaving the room restores player's own rules untouched
    expect(withRoomRules(mine, null)).toBe(mine);
    expect(rulesSaved({ rulesOverrides: {} }, { pointsPerLevel: 5 })).toEqual({ rulesOverrides: { pointsPerLevel: 5 } });
  });
  test('ruleSet writes sparse overrides, validates domains, removes keys on null, and enforces DOC_MAX', () => {
    const base = { ...newSave(dev('d')), rulesOverrides: { gmTables: { whisper: ['Hi'] } } };
    const s1 = ok(ruleSet(base, 'pointsPerLevel', 5));
    expect(s1.rulesOverrides).toEqual({ gmTables: { whisper: ['Hi'] }, pointsPerLevel: 5 });
    const s2 = ok(ruleSet(s1, 'solo.pack', [2, 4]));
    expect(s2.rulesOverrides).toEqual({ gmTables: { whisper: ['Hi'] }, pointsPerLevel: 5, solo: { pack: [2, 4] } });
    // Setting back to shipped default prunes the key
    const s3 = ok(ruleSet(s2, 'pointsPerLevel', RULES.pointsPerLevel));
    expect(s3.rulesOverrides).toEqual({ gmTables: { whisper: ['Hi'] }, solo: { pack: [2, 4] } });
    // Passing null removes the key and prunes empty parent objects
    const s4 = ok(ruleSet(s3, 'solo.pack', null));
    expect(s4.rulesOverrides).toEqual({ gmTables: { whisper: ['Hi'] } });
    // Out-of-domain, bad order, or unknown path is refused as invalid
    expect(ruleSet(base, 'pointsPerLevel', 99)).toEqual({ ok: false, why: 'invalid' });
    expect(ruleSet(base, 'solo.pack', [4, 2])).toEqual({ ok: false, why: 'invalid' });
    expect(ruleSet(base, 'noSuchRule', 1)).toEqual({ ok: false, why: 'invalid' });
    expect(ruleSet(base, 'fight.damageTypes.attack', 'true')).toEqual({ ok: false, why: 'invalid' });
    // Open map fight.damageTypes supports set and null removal
    const dt = ok(ruleSet(base, 'fight.damageTypes.arc-bolt', 'true'));
    expect(dt.rulesOverrides).toEqual({ gmTables: { whisper: ['Hi'] }, fight: { damageTypes: { 'arc-bolt': 'true' } } });
    expect(ok(ruleSet(dt, 'fight.damageTypes.arc-bolt', null)).rulesOverrides).toEqual({ gmTables: { whisper: ['Hi'] } });
    // No-op writes return the exact same save reference
    expect(ruleSet(s1, 'pointsPerLevel', 5), 'same value is a no-op').toBe(s1);
    expect(ruleSet(base, 'pointsPerLevel', RULES.pointsPerLevel), 'default on empty override is a no-op').toBe(base);
    expect(ruleSet(base, 'pointsPerLevel', null), 'delete on absent key is a no-op').toBe(base);
    // DOC_MAX guard refuses too-big on set, but never refuses a delete/reset that shrinks the doc
    expect(ruleSet(base, 'pointsPerLevel', 5, 10)).toEqual({ ok: false, why: 'too-big' });
    expect(ok(ruleSet(s2, 'solo.pack', null, 1)).rulesOverrides).toEqual({ gmTables: { whisper: ['Hi'] }, pointsPerLevel: 5 });
    expect(ok(ruleSet(s2, 'pointsPerLevel', RULES.pointsPerLevel, 1)).rulesOverrides).toEqual({ gmTables: { whisper: ['Hi'] }, solo: { pack: [2, 4] } });
    // rulesReset clears rule numbers while preserving gmTables
    expect(rulesReset(s2).rulesOverrides).toEqual({ gmTables: { whisper: ['Hi'] } });
  });
});

describe('the room carries the economy', () => {
  /** The GM's rules as a player's phone reads them: the rules doc of `ov` on the wire and back through the room's parser. */
  const fromGM = (ov: Record<string, unknown>): RoomRules => {
    const doc = DOCS.rules(JSON.parse(JSON.stringify(WIRES.rules(roomRulesOf(ov)))));
    if (!doc) throw new Error('the room refused the GM\'s own rules doc');
    return doc;
  };
  const own = rulesOf({});

  test('a player\'s shop prices a rare item by the GM\'s C priceBase, and every other rarity as before', () => {
    const inRoom = withRoomRules(own, fromGM({ priceBase: { C: 2000 } }));
    expect(priceOf(inRoom, 'rare'), 'a rare is ranked C: the GM\'s priceBase.C of 2000').toBe(2000);
    expect(priceOf(own, 'rare'), 'out of the room: the shipped priceBase.C of 1250').toBe(1250);
    for (const rar of RARITIES.filter(r => r !== 'rare')) expect(priceOf(inRoom, rar), rar).toBe(priceOf(own, rar));
    expect(valueOf({ rar: 'rare', type: 'weapon' }, inRoom), 'the shop\'s price of a rare weapon').toBe(2000);
    expect(valueOf({ rar: 'rare', type: 'consumable' }, inRoom), 'a rare consumable: the shipped used-up share, 0.35, of 2000').toBe(700);
    expect(valueOf({ rar: 'rare', type: 'consumable', effects: [{ op: 'heal', amount: FULL_HEAL }] }, inRoom), 'a rare full-heal consumable: elixirPrices (1.0) of 2000').toBe(2000);
  });

  test('a player\'s sale pays the GM\'s sale share', () => {
    const inRoom = withRoomRules(own, fromGM({ saleShare: 0.5 }));
    expect(sellPrice({ rar: 'rare', type: 'weapon' }, inRoom), 'half of the shipped rare price, 1250').toBe(625);
    expect(sellPrice({ rar: 'rare', type: 'weapon' }, own), 'out of the room: the shipped quarter of 1250, rounded down').toBe(312);
  });

  // Each economy rule the GM may edit, the GM's edit, and where the player's rules hold it.
  const EDITS: ReadonlyArray<readonly [string, Record<string, unknown>, (R: Rules) => unknown, unknown]> = [
    ['a rarity\'s rank', { rarities: { rare: { rank: 'B' } } }, R => R.rarities.rare.rank, 'B'],
    ['a rank\'s base price', { priceBase: { C: 2000 } }, R => R.priceBase.C, 2000],
    ['the grade step', { gradeStep: 1.2 }, R => R.gradeStep, 1.2],
    ['the sale share', { saleShare: 0.5 }, R => R.saleShare, 0.5],
    ['a used-up item\'s share', { usedUpShare: 0.3 }, R => R.usedUpShare, 0.3],
    ['the base-price multiple a full-heal consumable costs', { elixirPrices: 1.5 }, R => R.elixirPrices, 1.5],
    ['the base-price multiple a reviving item costs', { revivePrices: 20 }, R => R.revivePrices, 20],
    ['the base-price multiple a full point respec costs', { respecPrices: 1.5 }, R => R.respecPrices, 1.5],
    ['a rank\'s System raise on debt multiple', { reviveDebtPrices: { C: 8 } }, R => R.reviveDebtPrices.C, 8],
    ['the share of gate clear gold paid toward debt', { reviveDebtShare: 0.25 }, R => R.reviveDebtShare, 0.25],
    ['the share of gate clear gold lost to debt costs', { reviveDebtBurn: 0.1 }, R => R.reviveDebtBurn, 0.1],
    ['the XP multiplier while in debt', { reviveDebtXpRate: 0.5 }, R => R.reviveDebtXpRate, 0.5],
    ['the shop borrow limit multiple', { borrowCapPrices: 2.5 }, R => R.borrowCapPrices, 2.5],
    ['the share of the level a raising takes', { reviveLevelShare: 0.1 }, R => R.reviveLevelShare, 0.1],
    ['a personal gate\'s share of the loot', { solo: { lootShare: 0.5 } }, R => R.solo.lootShare, 0.5],
    ['the party a world gate is made for', { gateParty: 6 }, R => R.gateParty, 6],
    ['a rank\'s loot gold', { loot: { C: { gold: [1000, 3000] } } }, R => R.loot.C.gold, [1000, 3000]],
    ['a rank\'s loot weights', { loot: { E: { weights: { rare: 50 } } } }, R => R.loot.E.weights.rare, 50],
    ['a rank\'s shadow summon mana cost', { shadow: { summonMp: { S: 15 } } }, R => R.shadow.summonMp.S, 15],
  ];
  for (const [rule, edit, at, want] of EDITS) {
    test(`the GM's edit of ${rule} reaches a player's rules in the room, and leaves them once out of it`, () => {
      expect(at(own), 'the edit is not the shipped value').not.toEqual(want);
      expect(at(withRoomRules(own, fromGM(edit)))).toEqual(want);
      expect(at(withRoomRules(own, null))).toEqual(at(own));
    });
  }

  test('a rarity keeps the player\'s own color under the room\'s rank, and the room carries only shipped rarities with rank', () => {
    const mine = rulesOf({ rarities: { rare: { color: '#123456' } } });
    const gmOv = { rarities: { rare: { rank: 'B', color: '#000000' }, cursed: { color: '#330000', rank: 'S' } } };
    expect(roomRulesOf(gmOv)).toEqual({ ov: { rarities: { rare: { rank: 'B' } } } });
    expect(withRoomRules(mine, fromGM(gmOv)).rarities.rare).toEqual({ color: '#123456', rank: 'B' });
  });

  test('a legacy all-fields room rules doc without ov is refused until the GM republishes', () => {
    expect(DOCS.rules({ solo: { personal: false, hours: 8, lootShare: 0.25 }, feats: { on: true } })).toBeNull();
  });
});

describe('loadouts', () => {
  const SWORD = parseItemDef({ name: 'Sword', type: 'weapon', slot: 'weapon' })!, RING = parseItemDef({ name: 'Ring', type: 'accessory', slot: 'ring1' })!;
  const sword = (id: string, qty = 1): HeldItem => ({ kind: 'adhoc', id: iid(id), qty, item: SWORD });
  const ring = (id: string): HeldItem => ({ kind: 'adhoc', id: iid(id), qty: 1, item: RING });
  const armed = (): Hunter => { const h = hunter({ items: [sword('i1'), ring('i2')] }); return { ...h, equipped: { ...h.equipped, weapon: iid('i1'), ring2: iid('i2') } }; };
  test('the cap is the rules\', 0 or more, never past the save\'s limit', () => {
    expect(loadoutCap(R)).toBe(R.loadoutCap);
    expect(loadoutCap({ ...R, loadoutCap: -3 } as Rules)).toBe(0);
    expect(loadoutCap({ ...R, loadoutCap: 999 } as Rules)).toBe(LIMITS.loadouts);
  });
  test('saved holds the gear worn; a blank name is "Set n"; past the cap it is refused', () => {
    const h = ok(saveLoadout(armed(), loid('lo1'), '  ', R));
    expect(h.loadouts).toEqual([{ id: 'lo1', name: 'Set 1', slots: { weapon: 'i1', ring2: 'i2' } }]);
    expect(saveLoadout(h, loid('lo2'), 'x', { ...R, loadoutCap: 1 } as Rules)).toEqual({ ok: false, why: 'full' });
  });
  test('saved then deleted, and renamed then renamed back, leave the hunter as it was', () => {
    const h = armed(), saved = ok(saveLoadout(h, loid('lo1'), 'Day', R));
    expect(ok(removeLoadout(saved, 'lo1'))).toEqual(h);
    expect(ok(renameLoadout(ok(renameLoadout(saved, 'lo1', 'Night')), 'lo1', 'Day'))).toEqual(saved);
    expect(renameLoadout(saved, 'lo1', '  ')).toEqual({ ok: false, why: 'no-name' });
  });
  test('overwrite takes the gear worn now', () => {
    const saved = ok(saveLoadout(armed(), loid('lo1'), 'Day', R)), bare = { ...saved, equipped: { ...saved.equipped, weapon: null } };
    expect(ok(overwriteLoadout(bare, 'lo1', R)).loadouts[0]!.slots).toEqual({ ring2: 'i2' });
  });
  test('a ring fits either ring slot', () => {
    expect(fits(RING, 'ring2')).toBe(true);
    expect(fits(SWORD, 'head')).toBe(false);
  });
  test('a swap puts the set back on; take off, swap, and the gear is as it was', () => {
    const saved = ok(saveLoadout(armed(), loid('lo1'), 'Day', R));
    const bare = { ...saved, equipped: { ...saved.equipped, weapon: null, ring2: null } };
    const r = ok(swapLoadout<Save>({ ...newSave(dev('d')), hunters: [bare] }, bare.id, 'lo1', R, false));
    expect(r.skipped).toEqual([]);
    expect(r.save.hunters[0]!.equipped).toEqual(saved.equipped);
  });
  test('a stack is split: one copy worn under a new id from seq, the set names it from then on', () => {
    const bare: Hunter = { ...hunter({ items: [sword('i1', 3)] }), loadouts: [{ id: loid('lo1'), name: 'Day', slots: { weapon: iid('i1') } }] };
    const r = ok(swapLoadout<Save>({ ...newSave(dev('d')), seq: 40, hunters: [bare] }, bare.id, 'lo1', R, false)), h = r.save.hunters[0]!;
    expect(h.items.map(i => [i.id, i.qty])).toEqual([['i1', 2], ['i41', 1]]);
    expect(h.equipped.weapon).toBe(iid('i41'));
    expect(h.loadouts[0]!.slots.weapon).toBe(iid('i41'));
    expect(r.save.seq).toBe(41);
  });
  test('an item gone is skipped and its slot keeps what is validly worn there; in a fight the swap is refused', () => {
    const saved = ok(saveLoadout(armed(), loid('lo1'), 'Day', R));
    const sold = { ...saved, items: [sword('i3'), ring('i2')], equipped: { ...saved.equipped, weapon: iid('i3') } };
    const r = ok(swapLoadout<Save>({ ...newSave(dev('d')), hunters: [sold] }, sold.id, 'lo1', R, false));
    expect(r.skipped).toEqual(['weapon']);
    expect(r.save.hunters[0]!.equipped.weapon).toBe(iid('i3'));
    expect(swapLoadout<Save>({ ...newSave(dev('d')), hunters: [saved] }, saved.id, 'lo1', R, true)).toEqual({ ok: false, why: 'in-fight' });
  });
});
