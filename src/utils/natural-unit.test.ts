import { describe, it, expect } from 'vitest';
import { FOOD_SEED } from '../data/food-seed';
import { newMealItem, unitField, unitFields } from './natural-unit';

const seed = (id: string) => FOOD_SEED.find((s) => s.id === id)!;

describe('newMealItem', () => {
  it('should start a counted food at 1 piece', () => {
    expect(newMealItem(seed('yasai-haihain'))).toEqual({
      foodId: 'yasai-haihain', name: seed('yasai-haihain').name, quantity: 1, unit: 'piece',
    });
  });

  it('should start a milk at 50 ml', () => {
    expect(newMealItem(seed('milk-whole'))).toMatchObject({ foodId: 'milk-whole', quantity: 50, unit: 'ml' });
  });

  it('should start a spooned food at 1 tsp', () => {
    expect(newMealItem(seed('okayu-10x'))).toMatchObject({ foodId: 'okayu-10x', quantity: 1, unit: 'tsp' });
  });

  it('should start a food without a unit, such as a custom food, at 1 tsp', () => {
    expect(newMealItem({ id: 'home-crepe', name: 'Home crepe' }))
      .toEqual({ foodId: 'home-crepe', name: 'Home crepe', quantity: 1, unit: 'tsp' });
  });

  // An apple has a piece weight but is spooned: a new row is a spoonful, not a whole apple.
  it('should start a food with a piece weight but no counted unit at 1 tsp', () => {
    expect(seed('apple').gramsPerPiece).toBeGreaterThan(0);
    expect(newMealItem(seed('apple'))).toMatchObject({ quantity: 1, unit: 'tsp' });
  });

  it('should start every seed food in the unit its row gives it', () => {
    for (const food of FOOD_SEED) {
      expect(newMealItem(food).unit, food.id).toBe(food.unit ?? 'tsp');
    }
  });
});

describe('unitField', () => {
  it('should carry the natural unit only, and no key for a spooned food', () => {
    expect(unitField(seed('blueberry'))).toEqual({ unit: 'piece' });
    expect(Object.keys(unitField(seed('apple')))).toEqual([]);
  });
});

describe('unitFields', () => {
  it('should carry the natural unit and the piece weight a food has', () => {
    expect(unitFields(seed('blueberry'))).toEqual({
      unit: 'piece', gramsPerPiece: seed('blueberry').gramsPerPiece, pieceName: seed('blueberry').pieceName,
    });
    expect(unitFields(seed('milk-whole'))).toEqual({ unit: 'ml' });
    expect(unitFields(seed('apple'))).toEqual({ gramsPerPiece: seed('apple').gramsPerPiece });
  });

  // No undefined key: Firestore refuses one, and a row must not say it has a unit when it has none.
  it('should give no key at all to a food that has neither', () => {
    expect(Object.keys(unitFields(seed('okayu-10x')))).toEqual([]);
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
