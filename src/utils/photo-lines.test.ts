import { describe, expect, it } from 'vitest';
import type { MealItem, MealScale } from '../types/food';
import { foodIdOf, joinLine, lineKey } from './photo-lines';

const PACK = { key: 'pouch', name: 'Pouch', grams: 70, guessed: false };
const inPouch = (foodId: string, one: number, factor = 1, over: Partial<MealItem> = {}, scale: Partial<MealScale> = {}): MealItem => ({
  foodId, name: foodId, quantity: one * factor, unit: 'g', acceptance: 'all',
  scale: { one, steps: 'fraction', estimated: true, pack: PACK, ...scale }, ...over,
});
const plain = (foodId: string): MealItem => ({ foodId, name: foodId, quantity: 1, unit: 'tsp' });

describe('lineKey', () => {
  it('should name a pack\'s food within its pack, any other row by its food', () => {
    expect(lineKey('carrot', inPouch('carrot', 12).scale)).toBe('pouch|carrot');
    expect(lineKey('carrot', { one: 30, steps: 'fraction', estimated: true })).toBe('carrot');
    expect(lineKey('carrot')).toBe('carrot');
    expect(foodIdOf('pouch|carrot')).toBe('carrot');
    expect(foodIdOf('carrot')).toBe('carrot');
  });
});

describe('joinLine', () => {
  it('should put a pack\'s food on its line at the factor the line is at now', () => {
    const items = [inPouch('apple', 35, 0.5)];
    expect(joinLine(items, inPouch('carrot', 12))).toEqual([...items, inPouch('carrot', 12, 0.5)]);
  });

  it('should join a refused line refused, and a corrected line as no longer estimated', () => {
    expect(joinLine([inPouch('apple', 35, 1, { acceptance: 'refused' })], inPouch('carrot', 12))[1])
      .toEqual(inPouch('carrot', 12, 1, { acceptance: 'refused' }));
    expect(joinLine([inPouch('apple', 35, 2, {}, { estimated: false })], inPouch('carrot', 12))[1])
      .toEqual(inPouch('carrot', 12, 2, {}, { estimated: false }));
  });

  it('should never add a second row of one food on one line, nor of one food typed by hand', () => {
    const items = [inPouch('carrot', 12, 0.5), plain('pea')];
    expect(joinLine(items, inPouch('carrot', 12))).toBe(items);
    expect(joinLine(items, plain('pea'))).toBe(items);
  });

  it('should keep a pouch\'s carrot beside a carrot eaten on its own', () => {
    expect(joinLine([plain('carrot')], inPouch('carrot', 12)).map((i) => lineKey(i.foodId, i.scale))).toEqual(['carrot', 'pouch|carrot']);
    expect(joinLine([inPouch('carrot', 12)], plain('carrot'))).toHaveLength(2);
  });
});
