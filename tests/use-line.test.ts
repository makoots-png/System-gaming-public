// The sentence a use writes to the fight's log (src/core/combat/use-line.ts), which the log, the room doc and the line
// over the battle map read: every outcome a use can have is said in plain words, with its amount.
import { describe, expect, test } from 'bun:test';
import { useSentence } from '../src/core/combat/use-line.ts';
import type { UseHead, UseOutcome } from '../src/core/combat/use-line.ts';
import { freshUses, logWords } from '../src/core/combat/map-view.ts';
import { lineRound } from '../src/core/combat/fight-turn.ts';

const KAI: UseHead = { user: 'Kai', ability: 'Strike', how: 'used' };
const told = (target: string, o: Partial<UseOutcome> = {}): UseOutcome => ({ target, self: false, avoid: 'caught', crit: false, dealt: 9, type: 'physical', ...o });

describe('the sentence of a use', () => {
  test('a hit says who used what, on whom, and for how much', () => {
    expect(useSentence(KAI, [told('Cave Rat A')], true)).toBe('Kai used Strike and hit Cave Rat A for 9.');
  });
  test('a crit, an outer-ring hit, a heal and a shield each say so with their amount', () => {
    expect(useSentence(KAI, [told('Cave Rat A', { crit: true, dealt: 18 })], true)).toBe('Kai used Strike and hit Cave Rat A for 18 (critical hit).');
    expect(useSentence({ ...KAI, ability: 'Fireball' }, [told('Cave Rat A'), told('Cave Rat B', { avoid: 'ring', dealt: 4 })], true))
      .toBe('Kai used Fireball and hit Cave Rat A for 9 and Cave Rat B in the outer ring for 4.');
    expect(useSentence({ ...KAI, ability: 'Mend' }, [told('Brakk', { type: 'heal', dealt: 12 })], true)).toBe('Kai used Mend and healed Brakk for 12.');
    expect(useSentence({ ...KAI, ability: 'Ward' }, [told('Brakk', { type: 'shield', dealt: 10 })], true)).toBe('Kai used Ward and shielded Brakk for 10.');
  });
  test('a body that dodged or resisted it is named after what the use did to the others', () => {
    expect(useSentence(KAI, [told('Cave Rat A', { avoid: 'out', dealt: 0 })], true)).toBe('Kai used Strike. Cave Rat A dodged it.');
    expect(useSentence({ ...KAI, ability: 'Hex' }, [told('Cave Rat A', { avoid: 'resisted', dealt: 0, type: null })], true)).toBe('Kai used Hex. Cave Rat A resisted it.');
    expect(useSentence({ ...KAI, ability: 'Fireball' }, [told('Cave Rat A'), told('Cave Rat B', { avoid: 'out' }), told('Cave Rat C', { avoid: 'out' })], true))
      .toBe('Kai used Fireball and hit Cave Rat A for 9. Cave Rat B and Cave Rat C dodged it.');
  });
  test('a use that lands on nobody says so; one with no target, or only on its user with no amount, is told as used', () => {
    expect(useSentence({ ...KAI, ability: 'Fireball' }, [], true)).toBe('Kai used Fireball and hit nobody.');
    expect(useSentence({ ...KAI, ability: 'Arise' }, [], false)).toBe('Kai used Arise.');
    expect(useSentence({ ...KAI, ability: 'Stealth' }, [told('Kai', { self: true, type: null, dealt: 0 })], false)).toBe('Kai used Stealth.');
    expect(useSentence({ ...KAI, ability: 'Taunt' }, [told('Cave Rat A', { type: null, dealt: 0 })], true)).toBe('Kai used Taunt on Cave Rat A.');
  });
  test('a GM\'s forced use and a channel released at its charge say how it went', () => {
    expect(useSentence({ ...KAI, how: 'forced' }, [told('Cave Rat A')], true)).toBe('Kai used Strike (GM) and hit Cave Rat A for 9.');
    expect(useSentence({ ...KAI, ability: 'Fireball', how: { charge: 3 } }, [told('Cave Rat A', { dealt: 27 })], true)).toBe('Kai released Fireball at charge 3 and hit Cave Rat A for 27.');
    expect(useSentence({ ...KAI, ability: 'Fireball', how: { charge: 2 } }, [], true)).toBe('Kai released Fireball at charge 2 and hit nobody.');
  });
});

describe('the uses a phone reads from the log as they come', () => {
  test('the lines on top of the log since it was last read are new, and only those that tell a use are said, oldest first, without their round', () => {
    const before = { log: ["R1: Kai's turn.", 'R1: Cave Rat joins.'], uses: [] };
    const now = { log: ["R2: Kai's turn.", 'R1: Cave Rat used Bite and hit Kai for 6.', 'R1: Cave Rat moves 2 tiles.', 'R1: Brakk used Strike and hit Cave Rat for 9.', "R1: Kai's turn."], uses: [1, 3] };
    expect(freshUses(before, now)).toEqual(['Brakk used Strike and hit Cave Rat for 9.', 'Cave Rat used Bite and hit Kai for 6.']);
  });
  test('a line written again with the same words is still new; nothing is new on the first read, and every use is new after a log read empty', () => {
    const hit = 'R1: Cave Rat used Bite and hit Kai for 6.';
    const before = { log: [hit, "R1: Cave Rat's turn."], uses: [0] };
    expect(freshUses(before, { log: [hit, hit, "R1: Cave Rat's turn."], uses: [0, 1] })).toEqual(['Cave Rat used Bite and hit Kai for 6.']);
    expect(freshUses(null, before)).toEqual([]);
    expect(freshUses({ log: [], uses: [] }, before)).toEqual(['Cave Rat used Bite and hit Kai for 6.']);
    expect(freshUses(before, before)).toEqual([]);
  });
  test('the Log shows a line\'s round in words', () => {
    expect(logWords('R3: Kai used Strike and hit Cave Rat for 9.')).toBe('Round 3: Kai used Strike and hit Cave Rat for 9.');
    expect(logWords('Cave Rat joins.')).toBe('Cave Rat joins.');
    expect(lineRound('R12: x')).toEqual({ round: 12, words: 'x' });
  });
});
