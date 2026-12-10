// The GM's rule overrides: each list, null and open map of the rules is read entry by entry by its rule's reader
// (src/core/overrides.ts), so an entry that is not the rule's shape is refused by its path, and real data that leaves out
// an optional field still loads. The other cases (unknown rules, a value of the wrong type) are in tests/rules.test.ts.
import { describe, expect, test } from 'bun:test';
import { canonicalOverrides, isTableOverrides, parseOverrides, readerOf, tableOverrides } from '../src/core/overrides.ts';
import { RULE_OWNER, RULES, priceBaseOf, rulesOf } from '../src/core/rules.ts';
import { roomRulesFits, roomRulesOf, rulesSaved } from '../src/core/hunter/build.ts';
import { DOC_MAX } from '../src/core/protocol.ts';
import { isRefused } from '../src/core/save-step.ts';
import { priceOf } from '../src/core/registry/items.ts';

/** Each path of RULES whose shipped value cannot read an override: a list, a null, or a map the GM may add to. */
function unreadable(v: unknown, path: string, out: string[]): string[] {
  if (path === 'conditions' || path === 'items') return out;
  if (Array.isArray(v) || v === null || path === 'rarities' || path === 'fight.damageTypes') out.push(path);
  else if (typeof v === 'object') for (const [k, x] of Object.entries(v)) unreadable(x, path ? `${path}.${k}` : k, out);
  return out;
}

describe('every list rule has a reader', () => {
  test('each list, null and open map of the rules has the reader of its entries', () => {
    const paths = unreadable(RULES, '', []);
    expect(paths.length, 'the walk finds the lists').toBeGreaterThan(20);
    expect(paths.filter(p => !readerOf(p))).toEqual([]);
  });

  test('items and conditions are refused in rule overrides because they live in the Workshop', () => {
    const { overrides, refused } = parseOverrides({ items: { 'b:iron-dagger': { name: 'Hacked' } }, conditions: { burning: {} } });
    expect(overrides).toEqual({});
    expect(refused).toEqual([{ path: 'conditions', reason: 'statuses' }, { path: 'items', reason: 'items' }]);
  });
});

describe('an override of a list rule', () => {
  test('a title that is not a title is refused by its index, and the GM\'s titles around it are kept', () => {
    const { overrides, refused } = parseOverrides({ titles: [{ name: 'Gatebreaker', desc: 'Broke a red gate.', bonus: { str: 3 } }, { desc: 'no name' }, 'Slayer', { name: 'Odd', bonus: { luck: 2 } }] });
    expect(overrides).toEqual({ titles: [{ key: 'gatebreaker', name: 'Gatebreaker', desc: 'Broke a red gate.', bonus: { str: 3 }, band: 'E' }] });
    expect(refused).toEqual([{ path: 'titles.1', reason: 'entry' }, { path: 'titles.2', reason: 'entry' }, { path: 'titles.3', reason: 'entry' }]);
  });

  test('a title\'s band is read when it is a rank; a title with none, or not a rank, is an E title', () => {
    const { overrides } = parseOverrides({ titles: [{ name: 'Gatebreaker', band: 'C' }, { name: 'Slayer', band: 'Z' }] });
    expect(overrides.titles).toEqual([{ key: 'gatebreaker', name: 'Gatebreaker', desc: '', bonus: {}, band: 'C' }, { key: 'slayer', name: 'Slayer', desc: '', bonus: {}, band: 'E' }]);
  });

  test('a title renamed by an override keeps the key it gives, and a GM-only title stays GM-only', () => {
    const { overrides } = parseOverrides({ titles: [{ key: 'wolf-slayer', name: 'Pack Breaker', gmOnly: true }] });
    expect(overrides.titles).toEqual([{ key: 'wolf-slayer', name: 'Pack Breaker', desc: '', bonus: {}, band: 'E', gmOnly: true }]);
  });

  test('a GM\'s title without a description or a bonus, and an objective without its progress, still load', () => {
    const { overrides, refused } = parseOverrides({ titles: [{ name: 'Survivor' }], dailyTemplate: { objectives: [{ label: 'Laps', target: 5 }] } });
    expect(refused).toEqual([]);
    expect(overrides).toEqual({ titles: [{ key: 'survivor', name: 'Survivor', desc: '', bonus: {}, band: 'E' }], dailyTemplate: { objectives: [{ label: 'Laps', target: 5, progress: 0 }] } });
    expect(rulesOf(overrides).dailyTemplate.objectives).toEqual([{ label: 'Laps', target: 5, progress: 0 }]);
  });

  test('a daily objective with no label or a target of 0 is refused by its index', () => {
    const { overrides, refused } = parseOverrides({ dailyTemplate: { objectives: [{ label: 'Push-ups', target: 50 }, { target: 3 }, { label: 'Rest', target: 0 }] } });
    expect(overrides).toEqual({ dailyTemplate: { objectives: [{ label: 'Push-ups', target: 50, progress: 0 }] } });
    expect(refused).toEqual([{ path: 'dailyTemplate.objectives.1', reason: 'entry' }, { path: 'dailyTemplate.objectives.2', reason: 'entry' }]);
  });

  test('legacy shadow.adjustMax and retired rankColors are silently dropped on parse without refusal while sibling rules are kept', () => {
    expect(parseOverrides({ shadow: { adjustMax: 10 } })).toEqual({ overrides: {}, refused: [] });
    expect(parseOverrides({ shadow: { adjustMax: 20, maxAttempts: 5 } })).toEqual({
      overrides: { shadow: { maxAttempts: 5 } },
      refused: [],
    });
    expect(parseOverrides({ rankColors: { E: '#112233', S: '#ff0000' } })).toEqual({ overrides: {}, refused: [] });
    expect(parseOverrides({ rankColors: { E: '#112233' }, pointsPerLevel: 5 })).toEqual({
      overrides: { pointsPerLevel: 5 },
      refused: [],
    });
  });

  test('legacy build, paths, slots and itemBudget.weaponStep overrides are refused as unknown while valid sibling overrides are kept', () => {
    const { overrides, refused } = parseOverrides({
      logCap: 75,
      build: { enabled: false, playerPick: false },
      paths: { vanguard: { tiers: [[{ str: 3 }, { hpMax: 25 }]] } },
      slots: ['weapon', 'tail'],
      itemBudget: { weaponStep: 2, weaponDuty: 0.2 },
    });
    expect(overrides).toEqual({ logCap: 75, itemBudget: { weaponDuty: 0.2 } });
    expect(refused).toEqual([
      { path: 'build', reason: 'unknown' },
      { path: 'paths', reason: 'unknown' },
      { path: 'slots', reason: 'unknown' },
      { path: 'itemBudget.weaponStep', reason: 'unknown' },
    ]);
    expect(parseOverrides({ itemBudget: { weaponDuty: 0.01 } }).refused.map(r => [r.path, r.reason])).toEqual([['itemBudget.weaponDuty', 'range']]);
  });

  test('the daily reward\'s items, skills and title are read as a reward\'s are', () => {
    const items = [{ kind: 'adhoc', qty: 1, item: { name: 'Ration' } }, 7, { kind: 'ref', defId: 'b:health-potion-e', qty: 2 }, { name: 'By value' }];
    const { overrides, refused } = parseOverrides({ dailyTemplate: { rewards: { items, skills: [{ name: 'Second Wind' }], title: { name: 'Early Riser' }, job: 'Monk' } } });
    expect(refused).toEqual([{ path: 'dailyTemplate.rewards.items.1', reason: 'entry' }, { path: 'dailyTemplate.rewards.items.3', reason: 'entry' }]);
    const r = rulesOf(overrides).dailyTemplate.rewards;
    const named = r.items.map(g => (g.kind === 'adhoc' ? `${g.item.name} x${g.qty}` : `${g.defId} x${g.qty}`));
    expect([named, r.skills.map(k => k.name), r.title?.name, r.job]).toEqual([['Ration x1', 'b:health-potion-e x2'], ['Second Wind'], 'Early Riser', 'Monk']);
    expect(parseOverrides({ dailyTemplate: { rewards: { title: 5, job: null } } }).refused).toEqual([{ path: 'dailyTemplate.rewards.title', reason: 'entry' }]);
  });

  test('jobs and gate names are text: an entry that is not is refused by its index', () => {
    const { overrides, refused } = parseOverrides({ jobs: ['Fighter', 3, ''], gateNames: ['Hollow Keep'] });
    expect(overrides).toEqual({ jobs: ['Fighter'], gateNames: ['Hollow Keep'] });
    expect(refused).toEqual([{ path: 'jobs.1', reason: 'entry' }, { path: 'jobs.2', reason: 'entry' }]);
  });

  test('a rank\'s three DCs and a range\'s two ends keep their length', () => {
    const { overrides, refused } = parseOverrides({ rankTable: { E: { dc: [10, 12] }, D: { dc: [12, 14, 'x'] }, C: { dc: [18, 20, 22] } }, loot: { E: { gold: [10, 60, 90] } }, gateSpawn: { regulars: { E: [2, 4] } } });
    expect(overrides).toEqual({ rankTable: { E: {}, D: {}, C: { dc: [18, 20, 22] } }, loot: { E: {} }, gateSpawn: { regulars: { E: [2, 4] } } });
    expect(refused).toEqual([{ path: 'rankTable.E.dc', reason: 'length' }, { path: 'rankTable.D.dc.2', reason: 'number' }, { path: 'loot.E.gold', reason: 'length' }]);
  });

  test('a new rarity needs its color and its rank; a shipped one may change either alone; a price factor is no rule', () => {
    const { overrides, refused } = parseOverrides({ rarities: { common: { color: '#ffffff' }, rare: { rank: 'B' }, epic: { mult: 2 }, relic: { color: '#000000', rank: 'S' }, cursed: { color: '#330000' }, broken: { color: '#111111', rank: 'Z' } } });
    expect(overrides).toEqual({ rarities: { common: { color: '#ffffff' }, rare: { rank: 'B' }, epic: {}, relic: { color: '#000000', rank: 'S' } } });
    expect(refused.map(r => [r.path, r.reason])).toEqual([['rarities.epic.mult', 'unknown'], ['rarities.cursed', 'entry'], ['rarities.broken.rank', 'entry']]);
    const R = rulesOf(overrides);
    expect(R.rarities.rare).toEqual({ color: RULES.rarities.rare.color, rank: 'B' });
    expect(priceOf(R, 'rare')).toBe(priceBaseOf(R, 'B'));
  });

  // A number of the System's clock that would break it (0 hours spawns without end) is refused at the boundary, by its path.
  test('the personal gates\' numbers keep their bounds: hours and the stay 1 to 168, held 1 to 10, a share 0 to 100, a pack of 1 to 12 low to high', () => {
    const { overrides, refused } = parseOverrides({ solo: { hours: 0, held: 11, stays: 169, ranks: { below: 101, same: 50 }, pack: [3, 2], personal: false } });
    expect(overrides).toEqual({ solo: { ranks: { same: 50 }, personal: false } });
    expect(refused.map(r => [r.path, r.reason])).toEqual([['solo.hours', 'range'], ['solo.held', 'range'], ['solo.stays', 'range'], ['solo.ranks.below', 'range'], ['solo.pack', 'order']]);
    const kept = parseOverrides({ solo: { hours: 4, held: 6, stays: 48, pack: [2, 4] } });
    expect(kept.refused).toEqual([]);
    expect(rulesOf(kept.overrides).solo).toEqual({ ...RULES.solo, hours: 4, held: 6, stays: 48, pack: [2, 4] });
  });
  test('the trading switch is true or false: anything else is refused and trading stays on', () => {
    expect(parseOverrides({ trade: { on: false } })).toEqual({ overrides: { trade: { on: false } }, refused: [] });
    expect(rulesOf(parseOverrides({ trade: { on: false } }).overrides).trade.on).toBe(false);
    const bad = parseOverrides({ trade: { on: 'no', limit: 3 } });
    expect(bad.refused.map(r => [r.path, r.reason])).toEqual([['trade.on', 'boolean'], ['trade.limit', 'unknown']]);
    expect(rulesOf(bad.overrides).trade.on).toBe(true);
  });
  test('the primer switch defaults to off and accepts only true or false', () => {
    expect(RULES.primer.on).toBe(false);
    expect(parseOverrides({ primer: { on: true } })).toEqual({ overrides: { primer: { on: true } }, refused: [] });
    expect(rulesOf(parseOverrides({ primer: { on: true } }).overrides).primer.on).toBe(true);
    const bad = parseOverrides({ primer: { on: 'yes', extra: 1 } });
    expect(bad.refused.map(r => [r.path, r.reason])).toEqual([['primer.on', 'boolean'], ['primer.extra', 'unknown']]);
    expect(rulesOf(bad.overrides).primer.on).toBe(false);
  });
  test('the Practice Gate tutorial switch defaults to on and accepts only true or false', () => {
    expect(RULES.tutorial.on).toBe(true);
    expect(parseOverrides({ tutorial: { on: false } })).toEqual({ overrides: { tutorial: { on: false } }, refused: [] });
    expect(rulesOf(parseOverrides({ tutorial: { on: false } }).overrides).tutorial.on).toBe(false);
    const bad = parseOverrides({ tutorial: { on: 'no', extra: 1 } });
    expect(bad.refused.map(r => [r.path, r.reason])).toEqual([['tutorial.on', 'boolean'], ['tutorial.extra', 'unknown']]);
    expect(rulesOf(bad.overrides).tutorial.on).toBe(true);
  });

  test('the difficulty curve lists require 10 entries in their domains and scalars respect their bounds', () => {
    const ok = parseOverrides({
      fight: {
        difficulty: {
          default: 6,
          hpExponent: 0.4,
          targets: [95, 90, 85, 80, 75, 60, 45, 30, 15, 5],
          boss: [2.5, 2.6, 2.7, 2.8, 3.0, 3.2, 3.4, 3.6, 4.0, 4.6],
          pack: [0.7, 0.8, 0.85, 0.9, 1.0, 1.1, 1.2, 1.3, 1.5, 1.7],
          rankScale: { E: 1.05, S: 0.85 },
          rankSpread: { E: 1, S: 0.4 },
          archetypeScale: { brute: 1, skirmisher: 0.8, caster: 0.7 },
        },
      },
    });
    expect(ok.refused).toEqual([]);
    const R = rulesOf(ok.overrides);
    expect(R.fight.difficulty.default).toBe(6);
    expect(R.fight.difficulty.hpExponent).toBe(0.4);
    expect(R.fight.difficulty.targets[5]).toBe(60);
    expect(R.fight.difficulty.rankScale.E).toBe(1.05);
    expect(R.fight.difficulty.rankSpread.S).toBe(0.4);
    expect(R.fight.difficulty.archetypeScale.caster).toBe(0.7);

    const bad = parseOverrides({
      fight: {
        difficulty: {
          default: 11,
          hpExponent: 1.5,
          targets: [95, 75, 5],
          boss: [0.05, 2, 2, 2, 2, 2, 2, 2, 2, 2],
          pack: [1, 1, 1, 1, 1, 1, 1, 1, 1, 25],
          rankScale: { C: 0 },
          rankSpread: { E: 1.5 },
          archetypeScale: { caster: 3 },
        },
      },
    });
    expect(bad.refused.map(r => [r.path, r.reason])).toEqual([
      ['fight.difficulty.default', 'range'],
      ['fight.difficulty.hpExponent', 'range'],
      ['fight.difficulty.targets', 'length'],
      ['fight.difficulty.boss.0', 'range'],
      ['fight.difficulty.pack.9', 'range'],
      ['fight.difficulty.rankScale.C', 'range'],
      ['fight.difficulty.rankSpread.E', 'range'],
      ['fight.difficulty.archetypeScale.caster', 'range'],
    ]);
  });

  test('fight.finesseAgi accepts shares from 0 to 1 and refuses values outside that range', () => {
    expect(parseOverrides({ fight: { finesseAgi: 0.5 } })).toEqual({ overrides: { fight: { finesseAgi: 0.5 } }, refused: [] });
    expect(rulesOf(parseOverrides({ fight: { finesseAgi: 0 } }).overrides).fight.finesseAgi).toBe(0);
    expect(parseOverrides({ fight: { finesseAgi: -0.1 } }).refused.map(r => [r.path, r.reason])).toEqual([['fight.finesseAgi', 'range']]);
    expect(parseOverrides({ fight: { finesseAgi: 1.5 } }).refused.map(r => [r.path, r.reason])).toEqual([['fight.finesseAgi', 'range']]);
  });

  test('reviveDebtShare and reviveDebtBurn together must be at most 1, and reviveDebtXpRate stays in 0 to 1', () => {
    expect(parseOverrides({ reviveDebtShare: 0.75, reviveDebtBurn: 0.25, reviveDebtXpRate: 0.5 })).toEqual({
      overrides: { reviveDebtShare: 0.75, reviveDebtBurn: 0.25, reviveDebtXpRate: 0.5 },
      refused: [],
    });
    expect(parseOverrides({ reviveDebtShare: 1, reviveDebtBurn: 0 }).refused).toEqual([]);
    const shareOnly = parseOverrides({ reviveDebtShare: 0.8 });
    expect(shareOnly.overrides).toEqual({});
    expect(shareOnly.refused).toEqual([{ path: 'reviveDebtShare', reason: 'split' }]);
    const burnOnly = parseOverrides({ reviveDebtBurn: 0.6 });
    expect(burnOnly.overrides).toEqual({});
    expect(burnOnly.refused).toEqual([{ path: 'reviveDebtBurn', reason: 'split' }]);
    const both = parseOverrides({ reviveDebtShare: 0.7, reviveDebtBurn: 0.5 });
    expect(both.overrides).toEqual({});
    expect(both.refused).toEqual([{ path: 'reviveDebtShare', reason: 'split' }, { path: 'reviveDebtBurn', reason: 'split' }]);
    const badXp = parseOverrides({ reviveDebtXpRate: 1.5 });
    expect(badXp.overrides).toEqual({});
    expect(badXp.refused.map(r => [r.path, r.reason])).toEqual([['reviveDebtXpRate', 'range']]);
  });

  test('borrowCapPrices accepts 0 to 5 (including fractions) and refuses values outside that range; priceBase validates per rank', () => {
    expect(parseOverrides({ borrowCapPrices: 0 })).toEqual({ overrides: { borrowCapPrices: 0 }, refused: [] });
    expect(parseOverrides({ borrowCapPrices: 2.5 })).toEqual({ overrides: { borrowCapPrices: 2.5 }, refused: [] });
    expect(parseOverrides({ borrowCapPrices: 5 })).toEqual({ overrides: { borrowCapPrices: 5 }, refused: [] });
    expect(parseOverrides({ borrowCapPrices: -0.5 }).refused.map(r => [r.path, r.reason])).toEqual([['borrowCapPrices', 'range']]);
    expect(parseOverrides({ borrowCapPrices: 5.1 }).refused.map(r => [r.path, r.reason])).toEqual([['borrowCapPrices', 'range']]);
    expect(parseOverrides({ priceBase: { C: 2000 } })).toEqual({ overrides: { priceBase: { C: 2000 } }, refused: [] });
    expect(parseOverrides({ priceBase: { C: -1, Z: 100 } }).refused.map(r => [r.path, r.reason])).toEqual([['priceBase.C', 'range'], ['priceBase.Z', 'unknown']]);
    expect(parseOverrides({ elixirPrices: 0 })).toEqual({ overrides: { elixirPrices: 0 }, refused: [] });
    expect(parseOverrides({ elixirPrices: 2.5 })).toEqual({ overrides: { elixirPrices: 2.5 }, refused: [] });
    expect(parseOverrides({ elixirPrices: -0.1 }).refused.map(r => [r.path, r.reason])).toEqual([['elixirPrices', 'range']]);
    expect(parseOverrides({ elixirPrices: 101 }).refused.map(r => [r.path, r.reason])).toEqual([['elixirPrices', 'range']]);
  });

  test('reviveDebtPrices validates per rank, deep-merges partial edits, and refuses non-object values including scalars', () => {
    const partial = parseOverrides({ reviveDebtPrices: { E: 4, S: 9 } });
    expect(partial).toEqual({ overrides: { reviveDebtPrices: { E: 4, S: 9 } }, refused: [] });
    expect(rulesOf(partial.overrides).reviveDebtPrices).toEqual({ ...RULES.reviveDebtPrices, E: 4, S: 9 });

    const mixed = parseOverrides({ reviveDebtPrices: { E: 0, D: 5.5, C: 'x', Z: 5, B: 8 } });
    expect(mixed.overrides).toEqual({ reviveDebtPrices: { B: 8 } });
    expect(mixed.refused.map(r => [r.path, r.reason])).toEqual([
      ['reviveDebtPrices.E', 'range'],
      ['reviveDebtPrices.D', 'range'],
      ['reviveDebtPrices.C', 'number'],
      ['reviveDebtPrices.Z', 'unknown'],
    ]);

    for (const bad of [6, 0, '6', null, [5]]) {
      expect(parseOverrides({ reviveDebtPrices: bad }).refused.map(r => [r.path, r.reason])).toEqual([['reviveDebtPrices', 'object']]);
    }
  });

  test('RULE_OWNER, tableOverrides, isTableOverrides, and rulesSaved keep only sparse table-owned rules within DOC_MAX', () => {
    expect(RULE_OWNER.pointsPerLevel).toBe('table');
    expect(RULE_OWNER.gateNames).toBe('gm');
    expect(RULE_OWNER.titles).toBe('gm');
    expect(RULE_OWNER.backupCap).toBe('phone');

    // Sparse projection strips gm/phone keys, gmTables, rarity colors, custom rarities, and default-equal values
    const mixed = parseOverrides({
      pointsPerLevel: 5,
      xpPerLevel: RULES.xpPerLevel,
      trade: { on: true },
      solo: { personal: false, hours: 6 },
      rarities: { rare: { rank: 'B', color: '#000000' }, common: { rank: 'E', color: '#111111' }, cursed: { rank: 'S', color: '#222222' } },
      gmTables: { loot: ['A'] },
      gateNames: ['My Gate'],
      titles: [{ name: 'Secret', gmOnly: true }],
      rankColors: { E: '#ffffff' },
      logCap: 50,
      rollCap: 10,
      backupCap: 4,
    }).overrides;
    const tbl = tableOverrides(mixed);
    expect(tbl).toEqual({
      pointsPerLevel: 5,
      rarities: { rare: { rank: 'B' } },
      solo: { hours: 6 },
    });
    expect(isTableOverrides(tbl)).toBe(true);
    expect(isTableOverrides({ gmTables: { loot: ['A'] } })).toBe(false);
    expect(isTableOverrides({ gateNames: ['My Gate'] })).toBe(false);
    expect(isTableOverrides({ titles: [{ key: 'a', name: 'A', desc: '', bonus: {}, band: 'E' }] })).toBe(false);
    expect(isTableOverrides({ rankColors: { E: '#fff' } })).toBe(false);
    expect(isTableOverrides({ logCap: 50 })).toBe(false);
    expect(isTableOverrides({ rarities: { rare: { color: '#000' } } })).toBe(false);
    expect(isTableOverrides({ rarities: { cursed: { rank: 'S' } } })).toBe(false);

    // Canonical ordering produces identical JSON regardless of input key order
    const a = canonicalOverrides({ z: 1, a: { b: 2, a: 1 } });
    const b = canonicalOverrides({ a: { a: 1, b: 2 }, z: 1 });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));

    // Default table produces minimal `{ ov: {} }`
    expect(roomRulesOf({})).toEqual({ ov: {} });
    expect(JSON.stringify(roomRulesOf({})).length).toBe(9);

    // rulesSaved keeps gmTables and refuses when the resulting room doc would exceed DOC_MAX without truncating
    const baseSave = { rulesOverrides: { gmTables: { loot: ['Keep me'] } } };
    const saved = rulesSaved(baseSave, { pointsPerLevel: 5 });
    expect(isRefused(saved)).toBe(false);
    if (!isRefused(saved)) expect(saved.rulesOverrides).toEqual({ pointsPerLevel: 5, gmTables: { loot: ['Keep me'] } });

    const hugeJobs = Array.from({ length: 2000 }, (_, i) => `Custom-Class-${String(i).padStart(4, '0')}-${'x'.repeat(30)}`);
    expect(roomRulesFits({ jobs: hugeJobs })).toBe(false);
    expect(JSON.stringify(roomRulesOf({ jobs: hugeJobs })).length).toBeGreaterThan(DOC_MAX);
    expect(rulesSaved(baseSave, { jobs: hugeJobs })).toEqual({ ok: false, why: 'too-big' });
    // GM-only data (gmTables / gateNames) does not count against the room rules doc size
    expect(roomRulesFits({ gateNames: hugeJobs })).toBe(true);
    expect(isRefused(rulesSaved(baseSave, { gateNames: hugeJobs }))).toBe(false);
  });
});
