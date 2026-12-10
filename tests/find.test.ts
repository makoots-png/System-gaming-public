import { describe, expect, test } from 'bun:test';
import { haystack, matches, tokens } from '../src/core/find.ts';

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
