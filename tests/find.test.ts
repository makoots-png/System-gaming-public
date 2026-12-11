import { describe, expect, test } from 'bun:test';
import {
  FIND_WORDS,
  buildFindIndex,
  haystack,
  matches,
  placeFindRows,
  questFindRows,
  searchFind,
  tokens,
  whoMatches,
  type FindProvider,
} from '../src/core/find.ts';
import { PLACES, placeLabel } from '../src/core/places.ts';
import { saveId } from '../src/core/ids.ts';

describe('tokens', () => {
  test('returns an empty list for blank or missing input', () => {
    expect(tokens('')).toEqual([]);
    expect(tokens('   \t\n  ')).toEqual([]);
    expect(tokens(null)).toEqual([]);
    expect(tokens(undefined)).toEqual([]);
  });

  test('splits whitespace and lowercases every token', () => {
    expect(tokens('  Health   Potion\t(C) ')).toEqual(['health', 'potion', '(c)']);
    expect(tokens('RANK\nE')).toEqual(['rank', 'e']);
  });
});

describe('haystack', () => {
  test('joins non-empty parts as lowercase text and skips missing or false values', () => {
    expect(haystack('Health Potion (C)', null, undefined, false, '', '   ', 'Rare', 'Rank C', 438))
      .toBe('health potion (c) rare rank c 438');
  });
});

describe('matches', () => {
  test('empty queries match any text', () => {
    expect(matches('', 'Iron Dagger')).toBe(true);
    expect(matches('   ', '')).toBe(true);
    expect(matches([], 'Iron Dagger')).toBe(true);
    expect(matches(null, 'Iron Dagger')).toBe(true);
  });

  test('requires every token in any order, case-insensitively', () => {
    const text = 'Health Potion (C) rare rank c consumable Restores half max HP';
    expect(matches('potion c', text)).toBe(true);
    expect(matches('RANK RARE potion', text)).toBe(true);
    expect(matches(tokens('c health'), text)).toBe(true);
    expect(matches(['POTION', 'RARE'], text)).toBe(true);
    expect(matches('potion d', text)).toBe(false);
    expect(matches(tokens('potion mana'), text)).toBe(false);
  });

  test('accepts an array of parts for cross-field matching', () => {
    const parts = ['Steel Longsword', 'common', 'rank E', 'weapon', null, false, '+2 STR'] as const;
    expect(matches('sword str', parts)).toBe(true);
    expect(matches(tokens('rank e weapon'), parts)).toBe(true);
    expect(matches('rare sword', parts)).toBe(false);
  });
});

describe('global Find index and search', () => {
  test('every place in PLACES is found by its own label for its role', () => {
    for (const role of ['gm', 'player'] as const) {
      const opened: string[] = [];
      const index = buildFindIndex(
        [{ id: '__places__', who: 'both', rows: () => placeFindRows(role, id => opened.push(id)) }],
        role,
      );
      const expected = PLACES.filter(p => whoMatches(p.who, role));
      expect(index.length).toBe(expected.length);
      for (const p of expected) {
        const lbl = placeLabel(p.id, role);
        const { results } = searchFind(index, lbl);
        expect(
          results.some(r => r.label === lbl),
          `role=${role} place=${p.id} label="${lbl}" must be found by its own label`,
        ).toBe(true);
      }
      // Verify invoking open() forwards the canonical place id
      const hit = searchFind(index, placeLabel('backup', role)).results[0];
      expect(hit).toBeDefined();
      hit!.open();
      expect(opened).toEqual(['backup']);
    }
  });

  test('a player Find returns no GM row and no secret quest', () => {
    const gmProvider: FindProvider = {
      id: 'workshop',
      who: 'gm',
      rows: () => [{ label: 'GM Secret Forge', who: 'gm', open: () => {} }],
    };
    const mixedProvider: FindProvider = {
      id: 'mixed',
      who: 'both',
      rows: () => [
        { label: 'Public Rule', who: 'both', open: () => {} },
        { label: 'GM Quick Card Secret Row', who: 'gm', open: () => {} },
      ],
    };
    const questsProvider: FindProvider = {
      id: 'quests',
      who: 'both',
      rows: () =>
        questFindRows(
          [
            { id: saveId('q', 1), title: 'Clear the Dock Gate', desc: 'Open mission', kind: 'main', status: 'active', secret: false },
            { id: saveId('q', 2), title: 'Shadow Betrayal Plot', desc: 'Hidden GM agenda', kind: 'urgent', status: 'active', secret: true },
          ],
          () => {},
        ),
    };
    const placesProvider = (role: 'gm' | 'player'): FindProvider => ({
      id: '__places__',
      who: 'both',
      rows: () => placeFindRows(role, () => {}),
    });

    const playerIndex = buildFindIndex([placesProvider('player'), gmProvider, mixedProvider, questsProvider], 'player');
    expect(playerIndex.every(r => r.who !== 'gm'), 'player index contains zero gm-only rows').toBe(true);
    expect(searchFind(playerIndex, 'GM Secret Forge').results).toHaveLength(0);
    expect(searchFind(playerIndex, 'GM Quick Card Secret Row').results).toHaveLength(0);
    expect(searchFind(playerIndex, 'House rules').results).toHaveLength(0);
    expect(searchFind(playerIndex, 'Workshop').results).toHaveLength(0);
    expect(searchFind(playerIndex, 'Shadow Betrayal Plot').results).toHaveLength(0);
    expect(searchFind(playerIndex, 'Clear the Dock Gate').results).toHaveLength(1);
    expect(searchFind(playerIndex, 'Public Rule').results).toHaveLength(1);

    const gmIndex = buildFindIndex([placesProvider('gm'), gmProvider, mixedProvider, questsProvider], 'gm');
    expect(searchFind(gmIndex, 'GM Secret Forge').results).toHaveLength(1);
    expect(searchFind(gmIndex, 'GM Quick Card Secret Row').results).toHaveLength(1);
    expect(searchFind(gmIndex, 'House rules').results.some(r => r.label === 'House rules')).toBe(true);
    expect(searchFind(gmIndex, 'Shadow Betrayal Plot').results).toHaveLength(1);
  });

  test('available filter omits unavailable views such as Keystones when off', () => {
    const offIndex = buildFindIndex(
      [{ id: '__places__', who: 'both', rows: () => placeFindRows('player', () => {}, v => v !== 'keystones') }],
      'player',
    );
    expect(searchFind(offIndex, 'Keystones').results.some(r => r.meta === 'Screen')).toBe(false);
    const onIndex = buildFindIndex(
      [{ id: '__places__', who: 'both', rows: () => placeFindRows('player', () => {}, () => true) }],
      'player',
    );
    expect(searchFind(onIndex, 'Keystones').results.some(r => r.meta === 'Screen')).toBe(true);
  });

  test('places rank ahead of non-places on matching queries, and empty query returns no rows', () => {
    const index = buildFindIndex(
      [
        {
          id: 'items',
          who: 'both',
          rows: () => [
            { label: 'Shop Token', who: 'both', meta: 'Item', priority: 1, open: () => {} },
            { label: 'Rules Scroll', who: 'both', meta: 'Item', priority: 1, open: () => {} },
          ],
        },
        { id: '__places__', who: 'both', rows: () => placeFindRows('player', () => {}) },
      ],
      'player',
    );
    expect(searchFind(index, '   ')).toEqual({ results: [], total: 0 });
    const shopHits = searchFind(index, 'shop');
    expect(shopHits.results[0]?.label).toBe('Shop');
    expect(shopHits.results[0]?.group).toBe('Places');
    const ruleHits = searchFind(index, 'rules');
    expect(ruleHits.results[0]?.label).toBe('Rules');
    expect(FIND_WORDS.placeholder).toBe('Find a screen, rule, monster, item, or tool');
  });
});
