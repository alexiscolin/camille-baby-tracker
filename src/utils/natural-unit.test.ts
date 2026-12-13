import { describe, it, expect } from 'vitest';
import { FOOD_SEED } from '../data/food-seed';
import { Timestamp } from 'firebase/firestore';
import { isUnanswered, naturalUnit, newMealItem, unitField, unitFields } from './natural-unit';

const seed = (id: string) => FOOD_SEED.find((s) => s.id === id)!;

const at = Timestamp.fromMillis(1_000);
const egg = { id: 'egg-whole-boiled', name: 'Boiled egg', unit: 'piece' as const };

describe('newMealItem', () => {
  it('should open a counted food with no remembered amount in pieces, never at 1 piece', () => {
    const row = newMealItem(egg);
    expect(row).toEqual({ foodId: 'egg-whole-boiled', name: 'Boiled egg', quantity: 0, unit: 'piece', amountOpen: true, acceptance: 'all' });
    expect(row).not.toHaveProperty('remembered');
  });

  // She ate it all unless the parent says otherwise: one tap fewer on the most common meal, and what
  // nutrition already counts for a row without an answer, now shown and saved as such.
  it.each([
    ['a remembered amount', newMealItem(egg, { quantity: 1, unit: 'piece', at })],
    ['an open amount', newMealItem(egg)],
    ['an open unit', newMealItem({ id: 'oat-biscuits', name: 'Oat biscuits' })],
  ])('should start a row with %s as eaten, all of it', (_name, row) => {
    expect(row.acceptance).toBe('all');
  });

  it('should start at the remembered amount and say so', () => {
    expect(newMealItem(egg, { quantity: 1 / 3, unit: 'piece', at })).toMatchObject({ quantity: 1 / 3, unit: 'piece', remembered: true });
  });

  it('should ignore a remembered unit that is not the natural unit', () => {
    const row = newMealItem(egg, { quantity: 1, unit: 'tsp', at });
    expect(row).toMatchObject({ quantity: 0, unit: 'piece', amountOpen: true });
    expect(row).not.toHaveProperty('remembered');
  });

  it('should open the row for a malformed remembered amount', () => {
    expect(newMealItem(egg, { quantity: 'x' })).toMatchObject({ quantity: 0, unit: 'piece', amountOpen: true });
  });

  it('should open a spooned seed food in tsp', () => {
    expect(newMealItem({ id: 'kabocha', name: 'Kabocha' })).toEqual({
      foodId: 'kabocha', name: 'Kabocha', quantity: 0, unit: 'tsp', amountOpen: true, acceptance: 'all',
    });
  });

  it('should ask the unit too for a food that has none and is not a seed food', () => {
    expect(newMealItem({ id: 'oat-biscuits', name: 'Oat biscuits' })).toMatchObject({ quantity: 0, unitOpen: true, amountOpen: true });
  });

  it('should open a milk in ml', () => {
    expect(newMealItem({ id: 'milk-whole', name: 'Milk', unit: 'ml' })).toMatchObject({ unit: 'ml', amountOpen: true });
  });
});

describe('naturalUnit', () => {
  it('should give the food unit, tsp for a seed food without one, and null otherwise', () => {
    expect(naturalUnit(egg)).toBe('piece');
    expect(naturalUnit({ id: 'kabocha' })).toBe('tsp');
    expect(naturalUnit({ id: 'oat-biscuits' })).toBeNull();
  });
});

describe('isUnanswered', () => {
  const row = { foodId: 'x', name: 'X', quantity: 0, unit: 'tsp' as const };
  it('should be true for an open row and false once refused', () => {
    expect(isUnanswered({ ...row, amountOpen: true })).toBe(true);
    expect(isUnanswered({ ...row, unitOpen: true })).toBe(true);
    expect(isUnanswered({ ...row, amountOpen: true, acceptance: 'refused' })).toBe(false);
    expect(isUnanswered(row)).toBe(false);
  });

  // Heard, never tapped: the model's reading of the words waits for the parent's tap.
  it('should be true for a refusal heard that no tap has confirmed', () => {
    expect(isUnanswered({ ...row, amountOpen: true, acceptance: 'refused', refusalHeard: true })).toBe(true);
  });

  it('should be false once the parent is not sure, even while the unit is still unknown', () => {
    expect(isUnanswered({ ...row, unitOpen: true, amountUnknown: true })).toBe(false);
    expect(isUnanswered({ ...row, amountOpen: true, amountUnknown: true })).toBe(false);
  });
});

describe('unitField', () => {
  it('should carry the natural unit only, tsp included for a spooned seed food', () => {
    expect(unitField(seed('blueberry'))).toEqual({ unit: 'piece' });
    expect(unitField(seed('apple'))).toEqual({ unit: 'tsp' });
  });
});

describe('unitFields', () => {
  it('should carry the natural unit and the piece weight a food has', () => {
    expect(unitFields(seed('blueberry'))).toEqual({
      unit: 'piece', gramsPerPiece: seed('blueberry').gramsPerPiece, pieceName: seed('blueberry').pieceName,
    });
    expect(unitFields(seed('milk-whole'))).toEqual({ unit: 'ml' });
    expect(unitFields(seed('apple'))).toEqual({ unit: 'tsp', gramsPerPiece: seed('apple').gramsPerPiece });
  });

  // No undefined key: Firestore refuses one, and a row must not say it has a unit when it has none.
  it('should give no key at all to a food that has neither', () => {
    expect(unitFields(seed('okayu-10x'))).toEqual({ unit: 'tsp' });
    expect(Object.keys(unitFields({ unit: undefined, gramsPerPiece: undefined }))).toEqual([]);
  });
});

describe('unitFields piece name', () => {
  it('should carry the piece name with the unit and weight', () => {
    const pieceName = { one: 'egg', other: 'eggs' };
    expect(unitFields({ unit: 'piece', gramsPerPiece: 59.3, pieceName })).toEqual({ unit: 'piece', gramsPerPiece: 59.3, pieceName });
  });

  it('should return nothing for a food with none of them', () => {
    expect(unitFields({})).toEqual({});
  });
});
