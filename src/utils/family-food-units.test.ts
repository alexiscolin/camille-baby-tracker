import { describe, it, expect } from 'vitest';
import { ownFieldUpdates } from './family-food-units';
import type { Food, MealItem } from '../types/food';

const row = (over: Partial<MealItem>): MealItem => ({ foodId: 'oat-biscuit', name: 'Oat biscuit', quantity: 1, unit: 'piece', ...over });
const catalogOf = (...foods: Array<Partial<Food> & { id: string }>) => new Map(foods.map((f) => [f.id, f as Food]));

describe('ownFieldUpdates', () => {
  it('should give a hand-typed food counted in pieces its unit and weight', () => {
    const got = ownFieldUpdates([row({ pieceGrams: 6 })], new Map());
    expect(got.get('oat-biscuit')).toEqual({ unit: 'piece', gramsPerPiece: 6 });
  });

  it('should give a seed food nothing', () => {
    expect(ownFieldUpdates([row({ foodId: 'egg-whole-boiled', pieceGrams: 6 })], new Map()).size).toBe(0);
  });

  it('should give a family food that already has a unit and weight nothing', () => {
    const catalog = catalogOf({ id: 'oat-biscuit', unit: 'piece', gramsPerPiece: 5 });
    expect(ownFieldUpdates([row({ pieceGrams: 6 })], catalog).size).toBe(0);
  });

  it('should give the weight alone to a food counted in pieces before it was weighed', () => {
    const catalog = catalogOf({ id: 'oat-biscuit', unit: 'piece' });
    expect(ownFieldUpdates([row({ pieceGrams: 6 })], catalog).get('oat-biscuit')).toEqual({ gramsPerPiece: 6 });
  });

  it('should give a g row no unit', () => {
    expect(ownFieldUpdates([row({ unit: 'g', quantity: 12 })], new Map()).size).toBe(0);
  });

  it('should give a spooned food its unit', () => {
    expect(ownFieldUpdates([row({ unit: 'tsp' })], new Map()).get('oat-biscuit')).toEqual({ unit: 'tsp' });
  });

  it('should ignore a weight out of bounds', () => {
    expect(ownFieldUpdates([row({ pieceGrams: 9999 })], new Map()).get('oat-biscuit')).toEqual({ unit: 'piece' });
  });

  it('should ignore a row whose unit is still being asked', () => {
    expect(ownFieldUpdates([row({ unit: 'tsp', unitOpen: true, amountOpen: true, quantity: 0 })], new Map()).size).toBe(0);
  });

  it('should let the first row of a food win', () => {
    const got = ownFieldUpdates([row({ unit: 'ml' }), row({ unit: 'piece', pieceGrams: 6 })], new Map());
    expect(got.get('oat-biscuit')).toEqual({ unit: 'ml' });
  });

  it.each([
    ['a dictation refused row', { acceptance: 'refused' as const, amountUnknown: true as const, quantity: 0 }],
    ['a dictation unknown row', { amountUnknown: true as const, quantity: 0 }],
    ['an old edited row with no amount', { quantity: 0 }],
    ['a refused row', { acceptance: 'refused' as const }],
  ])('should learn no unit from %s: its tsp is a placeholder nobody chose', (_name, over) => {
    expect(ownFieldUpdates([row({ unit: 'tsp', ...over })], new Map()).size).toBe(0);
  });

  describe('from a meal opened from a stored one (edit or copy)', () => {
    const stored = [row({ quantity: 2, unit: 'piece' })];

    it('should learn the weight typed on a row kept as stored, but not its unit', () => {
      expect(ownFieldUpdates([row({ quantity: 2, unit: 'piece', pieceGrams: 6 })], new Map(), stored).get('oat-biscuit'))
        .toEqual({ gramsPerPiece: 6 });
    });

    it('should learn no unit from a row kept as stored: the old default may have invented it', () => {
      const oldTsp = [row({ quantity: 1, unit: 'tsp' })];
      expect(ownFieldUpdates([row({ quantity: 1, unit: 'tsp' })], new Map(), oldTsp).size).toBe(0);
    });

    it('should learn the unit and weight of a row the parent changed', () => {
      expect(ownFieldUpdates([row({ quantity: 3, unit: 'piece', pieceGrams: 6 })], new Map(), stored).get('oat-biscuit'))
        .toEqual({ unit: 'piece', gramsPerPiece: 6 });
    });
  });

  // The model's foodUnit is a statement about the food, not about an amount: it teaches a family
  // food with no unit its unit even when the parent is not sure how much was eaten.
  describe('how the model said the food is given (foodUnit)', () => {
    const BISCUIT = { one: 'biscuit', other: 'biscuits' };
    const told = (over: Partial<MealItem> = {}) => row({ foodUnit: 'piece', pieceName: BISCUIT, ...over });

    it('should give a new food its unit and noun', () => {
      expect(ownFieldUpdates([told()], new Map()).get('oat-biscuit')).toEqual({ unit: 'piece', pieceName: BISCUIT });
    });

    it.each([
      ['a Not sure row', { quantity: 0, amountUnknown: true as const }],
      ['a refused row', { quantity: 0, amountUnknown: true as const, acceptance: 'refused' as const }],
      ['a photo line', { quantity: 30, unit: 'g' as const, scale: { one: 30, steps: 'fraction' as const, estimated: true } }],
    ])('should teach them from %s, which says no amount', (_name, over) => {
      expect(ownFieldUpdates([told(over)], new Map()).get('oat-biscuit')).toEqual({ unit: 'piece', pieceName: BISCUIT });
    });

    it('should teach them to an existing family food with no unit', () => {
      const catalog = catalogOf({ id: 'oat-biscuit' });
      expect(ownFieldUpdates([told({ quantity: 0, amountUnknown: true })], catalog).get('oat-biscuit'))
        .toEqual({ unit: 'piece', pieceName: BISCUIT });
    });

    // Asked in the unit the model said, as the draft asks it.
    it('should teach a spooned or poured food its unit and no noun', () => {
      expect(ownFieldUpdates([row({ quantity: 0, unit: 'tsp', amountUnknown: true, foodUnit: 'tsp' })], new Map()).get('oat-biscuit')).toEqual({ unit: 'tsp' });
      expect(ownFieldUpdates([row({ quantity: 0, unit: 'ml', amountUnknown: true, foodUnit: 'ml' })], new Map()).get('oat-biscuit')).toEqual({ unit: 'ml' });
    });

    // The row keeps what the model said (its switch never changes under the thumb): another way of
    // giving it, picked by the parent, overrides it; picked back, it holds again.
    it('should teach none of the model\'s once the parent switched to another natural unit', () => {
      expect(ownFieldUpdates([told({ quantity: 0, unit: 'tsp', amountUnknown: true })], new Map()).size).toBe(0);
      expect(ownFieldUpdates([told({ quantity: 0, unit: 'piece', amountUnknown: true })], new Map()).get('oat-biscuit')).toEqual({ unit: 'piece', pieceName: BISCUIT });
    });

    it('should teach the unit alone when the model gave no noun', () => {
      expect(ownFieldUpdates([row({ quantity: 0, amountUnknown: true, foodUnit: 'piece' })], new Map()).get('oat-biscuit')).toEqual({ unit: 'piece' });
    });

    it('should never teach a seed food', () => {
      expect(ownFieldUpdates([told({ foodId: 'egg-whole-boiled', foodUnit: 'ml', pieceName: { one: 'cup', other: 'cups' } })], new Map()).size).toBe(0);
    });

    it('should never change a family food that already has a unit', () => {
      const catalog = catalogOf({ id: 'oat-biscuit', unit: 'tsp' });
      expect(ownFieldUpdates([told({ quantity: 0, amountUnknown: true })], catalog).size).toBe(0);
    });

    // The parent's own amount is what was said or typed: it wins over the model's guess.
    it('should keep the unit of a real amount over the model unit', () => {
      expect(ownFieldUpdates([told({ quantity: 2, unit: 'tsp' })], new Map()).get('oat-biscuit')).toEqual({ unit: 'tsp' });
    });

    it('should take the model unit when the amount is in grams, which is no natural unit', () => {
      expect(ownFieldUpdates([told({ quantity: 12, unit: 'g' })], new Map()).get('oat-biscuit')).toEqual({ unit: 'piece', pieceName: BISCUIT });
    });

    it('should learn the weight typed beside it', () => {
      expect(ownFieldUpdates([told({ quantity: 2, pieceGrams: 6 })], new Map()).get('oat-biscuit'))
        .toEqual({ unit: 'piece', pieceName: BISCUIT, gramsPerPiece: 6 });
    });

    // A meal read back from storage carries no foodUnit: an edit teaches nothing new from it.
    it('should learn nothing from a stored row kept as it was', () => {
      const stored = [row({ quantity: 0, unit: 'tsp', amountUnknown: true })];
      expect(ownFieldUpdates([row({ quantity: 0, unit: 'tsp', amountUnknown: true })], new Map(), stored).size).toBe(0);
    });
  });

  it('should learn nothing from a photo line row', () => {
    const scale = { one: 1, steps: 'fraction' as const, estimated: false };
    expect(ownFieldUpdates([row({ unit: 'piece', pieceGrams: 6, scale })], new Map()).size).toBe(0);
  });
});
