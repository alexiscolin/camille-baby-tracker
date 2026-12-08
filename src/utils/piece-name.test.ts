import { describe, it, expect } from 'vitest';
import { pieceNameFrom } from './piece-name';

describe('pieceNameFrom', () => {
  it('should trim, lowercase and pluralise a plain noun', () => {
    expect(pieceNameFrom('  Biscuit ')).toEqual({ one: 'biscuit', other: 'biscuits' });
  });

  it.each([
    ['peach', 'peaches'],
    ['berry', 'berries'],
    ['rice cracker', 'rice crackers'],
    ['box', 'boxes'],
    ['bus', 'buses'],
    ['dish', 'dishes'],
    ['toy', 'toys'],
  ])('should pluralise %s as %s', (one, other) => {
    expect(pieceNameFrom(one)).toEqual({ one, other });
  });

  it.each([
    ['empty', ''],
    ['blank', '   '],
    ['with a digit', '2 biscuits'],
    ['over 30 characters', 'a'.repeat(40)],
    ['over 3 words', 'one two three four'],
  ])('should reject a noun that is %s', (_name, input) => {
    expect(pieceNameFrom(input)).toBeNull();
  });
});
