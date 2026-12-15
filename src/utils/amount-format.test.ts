import { describe, expect, it } from 'vitest';
import { chipsFor, formatAmount, formatQuantity, parseQuantity, sameQuantity, snapFraction } from './amount-format';

describe('amount-format', () => {
  describe('chipsFor', () => {
    it('should offer fractions for a big piece', () => {
      expect(chipsFor('piece', 59.3)).toEqual([1 / 4, 1 / 3, 1 / 2, 3 / 4, 1, 2]);
    });
    it('should switch to fractions at 18 g', () => {
      expect(chipsFor('piece', 18.6)).toEqual([1 / 4, 1 / 3, 1 / 2, 3 / 4, 1, 2]);
      expect(chipsFor('piece', 18)).toEqual([1 / 4, 1 / 3, 1 / 2, 3 / 4, 1, 2]);
      expect(chipsFor('piece', 17.9)).toEqual([1 / 2, 1, 2, 3, 4, 5]);
    });
    it('should offer counts for a small or unknown piece', () => {
      expect(chipsFor('piece', 17)).toEqual([1 / 2, 1, 2, 3, 4, 5]);
      expect(chipsFor('piece')).toEqual([1 / 2, 1, 2, 3, 4, 5]);
    });
    it('should offer spoons, millilitres and grams', () => {
      expect(chipsFor('tsp')).toEqual([1 / 2, 1, 2, 3, 4, 5]);
      expect(chipsFor('ml')).toEqual([50, 100, 150, 200]);
      expect(chipsFor('g')).toEqual([10, 20, 30, 50, 80]);
    });
  });

  // A model writes ⅓ as 0.33: the exact third prints ⅓ and presses the ⅓ chip.
  describe('snapFraction', () => {
    it('should land a decimal on the exact fraction it names', () => {
      expect(snapFraction(0.33)).toBe(1 / 3);
      expect(snapFraction(0.5)).toBe(1 / 2);
      expect(snapFraction(0.26)).toBe(1 / 4);
      expect(snapFraction(0.67)).toBe(2 / 3);
      expect(snapFraction(0.74)).toBe(3 / 4);
    });
    it('should snap within 0.02 only', () => {
      expect(snapFraction(0.35)).toBe(1 / 3);
      expect(snapFraction(0.36)).toBe(0.36);
      expect(snapFraction(0.4)).toBe(0.4);
      expect(snapFraction(0.6)).toBe(0.6);
    });
    it('should keep whole amounts and halves as they are', () => {
      expect(snapFraction(1)).toBe(1);
      expect(snapFraction(1.5)).toBe(1.5);
      expect(snapFraction(2)).toBe(2);
      expect(snapFraction(2.0)).toBe(2);
    });
    // « un œuf et un tiers » → 1.33: the whole part plus its fraction, exactly.
    it('should land the fraction of a mixed amount on the exact one', () => {
      expect(snapFraction(1.33)).toBe(1 + 1 / 3);
      expect(snapFraction(1.67)).toBe(1 + 2 / 3);
      expect(snapFraction(2.26)).toBe(2 + 1 / 4);
      expect(snapFraction(1.4)).toBe(1.4);
      expect(snapFraction(1.98)).toBe(1.98);
    });
    it('should print a snapped mixed amount with its glyph', () => {
      expect(formatQuantity(snapFraction(1.33))).toBe('1⅓');
      expect(formatQuantity(snapFraction(2.74))).toBe('2¾');
    });
    it('should give a snapped third that prints ⅓ and equals the ⅓ chip', () => {
      expect(formatQuantity(snapFraction(0.33))).toBe('⅓');
      expect(chipsFor('piece', 59.3)).toContain(snapFraction(0.33));
    });
  });

  describe('sameQuantity', () => {
    it('should compare with a tolerance', () => {
      expect(sameQuantity(1 / 3, 0.3333333333)).toBe(true);
      expect(sameQuantity(1, 2)).toBe(false);
    });
  });

  describe('formatQuantity', () => {
    it.each([
      [1 / 3, '⅓'], [0.3333, '⅓'], [1.5, '1½'], [2.25, '2¼'], [2, '2'],
      [0.4, '0.4'], [1.25, '1¼'], [12.346, '12.35'],
    ])('should write %s as %s', (quantity, expected) => {
      expect(formatQuantity(quantity)).toBe(expected);
    });
  });

  describe('formatAmount', () => {
    const egg = { one: 'egg', other: 'eggs' };
    it('should use the food piece name', () => {
      expect(formatAmount({ quantity: 1 / 3, unit: 'piece' }, egg)).toBe('⅓ egg');
      expect(formatAmount({ quantity: 2, unit: 'piece' }, egg)).toBe('2 eggs');
    });
    it('should fall back to piece', () => {
      expect(formatAmount({ quantity: 1, unit: 'piece' })).toBe('1 piece');
      expect(formatAmount({ quantity: 2, unit: 'piece' })).toBe('2 pieces');
    });
    it('should write other units as they are', () => {
      expect(formatAmount({ quantity: 2, unit: 'tsp' })).toBe('2 tsp');
      expect(formatAmount({ quantity: 50, unit: 'ml' })).toBe('50 ml');
      expect(formatAmount({ quantity: 30, unit: 'g' })).toBe('30 g');
    });
    it('should say when the amount was not recorded', () => {
      expect(formatAmount({ quantity: 0, unit: 'tsp', amountUnknown: true })).toBe('amount not recorded');
    });
  });

  describe('parseQuantity', () => {
    it('should accept a point or comma decimal', () => {
      expect(parseQuantity('0,5')).toBe(0.5);
      expect(parseQuantity('0.5')).toBe(0.5);
      expect(parseQuantity(' 2 ')).toBe(2);
      expect(parseQuantity(',5')).toBe(0.5);
    });
    // A pack not read as portions: « 1/6 » of it typed in Packs, as a parent reads a label.
    it.each([
      ['1/6', 1 / 6], ['1/3', 1 / 3], ['3/2', 1.5], [' 2 / 3 ', 2 / 3],
      ['1 1/2', 1.5], ['2 3/4', 2.75], ['0 1/2', 0.5],
    ])('should accept the fraction %j', (text, value) => {
      expect(parseQuantity(text)).toBe(value);
    });
    it.each([
      ['½', 1 / 2], ['⅓', 1 / 3], ['¼', 1 / 4], ['⅙', 1 / 6], ['¾', 3 / 4], ['⅔', 2 / 3], ['⅛', 1 / 8],
      ['1½', 1.5], ['2 ¼', 2.25], ['1⅓', 1 + 1 / 3],
    ])('should accept %j as written', (text, value) => {
      expect(parseQuantity(text)).toBe(value);
    });
    // Every amount a field is drawn with reads back as itself.
    it.each([1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4, 1.5, 2 + 1 / 3, 5, 0.17, 12.35])('should read back what formatQuantity writes for %d', (q) => {
      expect(parseQuantity(formatQuantity(q))).toBeCloseTo(q, 9);
    });
    it.each([
      '', '0', '-1', 'abc', '0,', '1.', '1e3', '0/6',
      // A zero denominator, and anything a reader could take two ways.
      '1/0', '1 1/0', '1/2/3', '1/', '/2', '1.5/2', '1,5/2', '1/2.5', '1 3/2', '1 1', '½½', '½1', '1.5½', '1 ½ 2', '-1/2', '1 -1/2',
    ])('should reject %j', (text) => {
      expect(parseQuantity(text)).toBeNull();
    });
  });
});
