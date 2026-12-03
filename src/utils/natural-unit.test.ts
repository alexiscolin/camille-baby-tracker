import { describe, it, expect } from 'vitest';
import { FOOD_SEED } from '../data/food-seed';
import { DEFAULT_AMOUNT, newMealItem } from './natural-unit';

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
});

describe('DEFAULT_AMOUNT', () => {
  it('should be one spoon, one piece, or a 50 ml cup', () => {
    expect(DEFAULT_AMOUNT).toEqual({ tsp: 1, piece: 1, ml: 50 });
  });
});
