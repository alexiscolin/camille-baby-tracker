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

  it('should learn nothing from a photo line row', () => {
    const scale = { one: 1, steps: 'fraction' as const, estimated: false };
    expect(ownFieldUpdates([row({ unit: 'piece', pieceGrams: 6, scale })], new Map()).size).toBe(0);
  });
});
