import { describe, it, expect } from 'vitest';
import { Timestamp } from 'firebase/firestore';
import {
  toGrams, uncountedRows, piecesFit, eatenGrams, isRefusedOnly, mealNutrients, markFirstTry, buildReactionPayload,
} from './meal-nutrition';
import type { BabyEvent } from '../types/events';
import type { Food, MealItem, Nutrients, Reaction } from '../types/food';

const zero = (): Nutrients => ({
  energyKcal: 0, proteinG: 0, fatG: 0, carbsG: 0, fiberG: 0, sugarsG: 0,
  ironMg: 0, calciumMg: 0, zincMg: 0, sodiumMg: 0, potassiumMg: 0,
  vitaminAUgRae: 0, vitaminCMg: 0, vitaminDUg: 0, vitaminB12Ug: 0, folateUg: 0,
});

const kabocha = {
  id: 'kabocha', gramsPerTsp: 5,
  nutrients: { ...zero(), energyKcal: 60, proteinG: 1.6, ironMg: 0.5 },
} as Food;

const item = (over: Partial<MealItem>): MealItem =>
  ({ foodId: 'kabocha', name: 'Kabocha', quantity: 1, unit: 'tsp', ...over });

describe('toGrams', () => {
  it('should convert tsp using the food gramsPerTsp', () => {
    expect(toGrams(item({ quantity: 3, unit: 'tsp' }), kabocha)).toBe(15);
  });

  it('should default to 5 g per tsp when the food is unknown', () => {
    expect(toGrams(item({ quantity: 2, unit: 'tsp' }), undefined)).toBe(10);
  });

  it('should pass grams through unchanged', () => {
    expect(toGrams(item({ quantity: 30, unit: 'g' }), kabocha)).toBe(30);
  });

  it('should treat millilitres as grams', () => {
    expect(toGrams(item({ quantity: 50, unit: 'ml' }), kabocha)).toBe(50);
  });

  it('should weigh a piece at the food gramsPerPiece', () => {
    const senbei = { ...kabocha, gramsPerPiece: 1.7 } as Food;
    expect(toGrams(item({ quantity: 2, unit: 'piece' }), senbei)).toBeCloseTo(3.4, 5);
  });

  it('should weigh nothing for a piece of a food without a piece weight, never 30 g', () => {
    expect(toGrams(item({ quantity: 2, unit: 'piece' }), kabocha)).toBe(0);
    expect(toGrams(item({ quantity: 2, unit: 'piece' }), undefined)).toBe(0);
  });

  it('should weigh nothing for an amount the parent did not give', () => {
    expect(toGrams({ foodId: 'kabocha', name: 'Kabocha', quantity: 0, unit: 'tsp', amountUnknown: true }, kabocha)).toBe(0);
  });

  // Never invent a weight: 30 g of an iron-fortified senbei would be 17 times its iron.
  it('should weigh nothing for a piece of a product counted from its label with no piece weight', () => {
    const product = { ...kabocha, nutrientSource: 'manual' } as Food;
    expect(toGrams(item({ quantity: 2, unit: 'piece' }), product)).toBe(0);
    expect(toGrams(item({ quantity: 2, unit: 'tsp' }), product)).toBe(10);
  });
});

describe('eatenGrams', () => {
  it('should scale the served amount by acceptance', () => {
    const served = (acceptance: MealItem['acceptance']) =>
      eatenGrams(item({ quantity: 4, unit: 'tsp', acceptance }), kabocha);
    expect(served('all')).toBe(20);
    expect(served('most')).toBe(15);
    expect(served('half')).toBe(10);
    expect(served('taste')).toBe(2);
    expect(served('refused')).toBe(0);
  });

  it('should count the whole served amount when acceptance is not given', () => {
    const served = item({ quantity: 4, unit: 'tsp' });
    expect(eatenGrams(served, kabocha)).toBe(toGrams(served, kabocha));
  });
});

describe('isRefusedOnly', () => {
  const liver = (acceptance: MealItem['acceptance']) => item({ foodId: 'liver', acceptance });

  it('should be true when every item of the food was refused', () => {
    expect(isRefusedOnly([liver('refused')], 'liver')).toBe(true);
  });

  it('should be false when the food was also eaten in another item', () => {
    expect(isRefusedOnly([liver('refused'), liver('half')], 'liver')).toBe(false);
  });

  it('should be false for a food that is not in the meal', () => {
    expect(isRefusedOnly([liver('refused')], 'kabocha')).toBe(false);
  });

  it('should be false for a taste', () => {
    expect(isRefusedOnly([liver('taste')], 'liver')).toBe(false);
  });
});

describe('mealNutrients', () => {
  const byId = new Map([['kabocha', kabocha]]);

  it('should scale nutrients from per-100 g to the eaten amount', () => {
    const result = mealNutrients([item({ quantity: 4, unit: 'tsp' })], byId);
    // 4 tsp = 20 g = 0.2 x per-100g values
    expect(result.energyKcal).toBeCloseTo(12, 5);
    expect(result.proteinG).toBeCloseTo(0.32, 5);
    expect(result.ironMg).toBeCloseTo(0.1, 5);
  });

  it('should sum across several items', () => {
    const result = mealNutrients(
      [item({ quantity: 2, unit: 'tsp' }), item({ quantity: 2, unit: 'tsp' })],
      byId,
    );
    expect(result.energyKcal).toBeCloseTo(12, 5);
  });

  it('should skip items whose food has no nutrients', () => {
    const result = mealNutrients([item({ foodId: 'unknown' })], new Map());
    expect(result.energyKcal).toBe(0);
  });

  it('should give no nutrients for a refused item', () => {
    const result = mealNutrients([item({ quantity: 4, unit: 'tsp', acceptance: 'refused' })], byId);
    expect(result).toEqual(zero());
  });

  it('should return an all-zero object for an empty meal', () => {
    expect(mealNutrients([], byId)).toEqual(zero());
  });
});

describe('markFirstTry', () => {
  const tried = { id: 'kabocha', firstTriedAt: Timestamp.now() } as Food;
  const untried = { id: 'natto' } as Food;

  it('should not flag a food that has been tried before', () => {
    const byId = new Map([['kabocha', tried]]);
    expect(markFirstTry([item({ foodId: 'kabocha' })], byId)[0].firstTry).toBe(false);
  });

  it('should flag a food in the catalog that has never been tried', () => {
    const byId = new Map([['natto', untried]]);
    expect(markFirstTry([item({ foodId: 'natto' })], byId)[0].firstTry).toBe(true);
  });

  it('should flag a food that is not in the catalog at all', () => {
    expect(markFirstTry([item({ foodId: 'shirasu' })], new Map())[0].firstTry).toBe(true);
  });

  it('should keep every other field of the item', () => {
    const byId = new Map([['kabocha', tried]]);
    const [result] = markFirstTry([item({ quantity: 3, unit: 'g', acceptance: 'half' })], byId);
    expect(result).toMatchObject({ foodId: 'kabocha', quantity: 3, unit: 'g', acceptance: 'half' });
  });
});

describe('buildReactionPayload', () => {
  const reaction = (suspected: string[]): Reaction => ({
    symptoms: ['hives'],
    severity: 'mild',
    suspectedFoodIds: suspected,
  });
  const meal: MealItem[] = [
    item({ foodId: 'natto', firstTry: true }),
    item({ foodId: 'egg', firstTry: true }),
    item({ foodId: 'rice' }),
  ];

  it('should fall back to every novel food when the UI sent nothing', () => {
    expect(buildReactionPayload(reaction([]), meal).suspectedFoodIds)
      .toEqual(['natto', 'egg']);
  });

  it('should keep a novel food the UI left out', () => {
    // The one way attribution can be defeated from outside: a caller naming a
    // single culprit. The floor must survive it.
    expect(buildReactionPayload(reaction(['natto']), meal).suspectedFoodIds)
      .toEqual(expect.arrayContaining(['natto', 'egg']));
  });

  it('should keep a food the user widened onto', () => {
    expect(buildReactionPayload(reaction(['rice']), meal).suspectedFoodIds.sort())
      .toEqual(['egg', 'natto', 'rice']);
  });

  it('should drop a food that is no longer in the meal but keep the floor', () => {
    const result = buildReactionPayload(reaction(['kabocha', 'rice']), meal);
    expect(result.suspectedFoodIds).not.toContain('kabocha');
    expect(result.suspectedFoodIds.sort()).toEqual(['egg', 'natto', 'rice']);
  });

  it('should suspect every item when no food in the meal is novel', () => {
    const familiar = [item({ foodId: 'rice' }), item({ foodId: 'carrot' })];
    expect(buildReactionPayload(reaction([]), familiar).suspectedFoodIds.sort())
      .toEqual(['carrot', 'rice']);
  });

  it('should omit optional keys that are unset', () => {
    const result = buildReactionPayload(reaction([]), meal);
    expect(Object.keys(result).sort())
      .toEqual(['severity', 'suspectedFoodIds', 'symptoms']);
  });
});

describe('piecesFit', () => {
  it('should refuse pieces of a seed food without a seed piece weight', () => {
    expect(piecesFit('raisin', { ...kabocha } as Food)).toBe(false);
  });

  it('should accept pieces of a seed food with a piece weight', () => {
    expect(piecesFit('egg-whole-boiled', undefined)).toBe(true);
  });

  it('should accept pieces of any other food unless it is poured', () => {
    expect(piecesFit('oat-biscuits', undefined)).toBe(true);
    expect(piecesFit('oat-biscuits', { unit: 'ml' })).toBe(false);
    expect(piecesFit('label-product', {})).toBe(true);
  });
});

describe('uncountedRows', () => {
  const mealOf = (items: MealItem[]) =>
    ({ id: 'm', type: 'meal', items }) as unknown as BabyEvent;
  const bare = { id: 'bare', gramsPerTsp: 5, nutrients: zero() } as Food;
  const byId = new Map<string, Food>([['kabocha', kabocha], ['bare', bare]]);

  it('should count eaten rows with no amount or no piece weight, not refused ones', () => {
    const events = [mealOf([
      item({ amountUnknown: true, quantity: 0 }),
      item({ foodId: 'bare', quantity: 2, unit: 'piece' }),
      item({ amountUnknown: true, quantity: 0, acceptance: 'refused' }),
      item({ quantity: 3, unit: 'tsp' }),
    ])];
    expect(uncountedRows(events, byId)).toBe(2);
  });

  it('should count a piece row whose food is missing from the catalog', () => {
    const events = [mealOf([item({ foodId: 'ghost', quantity: 1, unit: 'piece' })])];
    expect(uncountedRows(events, byId)).toBe(1);
  });
});
