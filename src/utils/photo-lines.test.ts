import { describe, expect, it } from 'vitest';
import type { MealItem, MealScale } from '../types/food';
import { foodIdOf, joinLine, lineKey, photoLines, removeLine, setLine } from './photo-lines';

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

describe('photo lines', () => {
  const pouch = [inPouch('apple', 35), inPouch('banana', 23), inPouch('carrot', 12)];
  const kabocha: MealItem = { foodId: 'kabocha', name: 'Kabocha', quantity: 30, unit: 'g', acceptance: 'all', scale: { one: 30, steps: 'fraction', estimated: true } };
  const meal = [pouch[0], plain('pea'), pouch[1], kabocha, pouch[2]];

  it('should draw a pack as one line, any other photo row as its own, and no line for a row typed by hand', () => {
    expect(photoLines(meal)).toEqual([
      { id: 'pack|pouch', rows: pouch, factor: 1 }, { id: 'kabocha', rows: [kabocha], factor: 1 },
    ]);
  });

  it('should rescale every row of a line together, as no longer estimated', () => {
    const next = setLine(meal, 'pack|pouch', 0.5);
    expect(next.filter((i) => i.scale?.pack).map((i) => [i.quantity, i.acceptance, i.scale?.estimated])).toEqual([
      [17.5, 'all', false], [11.5, 'all', false], [6, 'all', false],
    ]);
    expect(next.filter((i) => !i.scale?.pack)).toEqual([plain('pea'), kabocha]);
    expect(photoLines(next)[0].factor).toBe(0.5);
  });

  it('should refuse a line at its whole amount', () => {
    const next = setLine(meal, 'kabocha', 'refused');
    expect(next.find((i) => i.foodId === 'kabocha')).toEqual({ ...kabocha, acceptance: 'refused', scale: { ...kabocha.scale, estimated: false } });
    expect(photoLines(next)[1].factor).toBe('refused');
  });

  it('should remove a whole line', () => {
    expect(removeLine(meal, 'pack|pouch')).toEqual([plain('pea'), kabocha]);
  });
});
