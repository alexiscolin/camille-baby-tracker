import { describe, it, expect } from 'vitest';
import { Timestamp } from 'firebase/firestore';
import { changedRows, hasRealAmount, isLastAmount, rememberedAmounts } from './last-amount';
import type { Food, MealItem } from '../types/food';

const stamp = Timestamp.fromMillis(10_000);
const row = (over: Partial<MealItem>): MealItem => ({ foodId: 'egg', name: 'Egg', quantity: 1, unit: 'piece', ...over });
const catalog = (food: Partial<Food> & { id: string }) => new Map([[food.id, food as Food]]);

describe('rememberedAmounts', () => {
  it('should remember the first eligible row per food, stamped', () => {
    const got = rememberedAmounts([row({ quantity: 0.5 }), row({ quantity: 2 })], new Map(), stamp);
    expect(got.get('egg')).toEqual({ quantity: 0.5, unit: 'piece', at: stamp });
  });

  it('should skip unknown, refused and photo rows', () => {
    const rows = [
      row({ quantity: 0, amountUnknown: true }),
      row({ quantity: 3, acceptance: 'refused' }),
      row({ quantity: 4, scale: { one: 1, steps: 'count', estimated: false } }),
      row({ quantity: 5 }),
    ];
    expect(rememberedAmounts(rows, new Map(), stamp).get('egg')?.quantity).toBe(5);
  });

  it('should skip a food whose stored amount is later than the stamp', () => {
    const later = { quantity: 2, unit: 'piece', at: Timestamp.fromMillis(20_000) } as const;
    expect(rememberedAmounts([row({})], catalog({ id: 'egg', lastAmount: later }), stamp).size).toBe(0);
  });

  it('should skip a food whose stored amount is the same', () => {
    const same = { quantity: 1, unit: 'piece', at: Timestamp.fromMillis(5_000) } as const;
    expect(rememberedAmounts([row({})], catalog({ id: 'egg', lastAmount: same }), stamp).size).toBe(0);
  });

  it('should remember a different amount over an older one', () => {
    const older = { quantity: 2, unit: 'piece', at: Timestamp.fromMillis(5_000) } as const;
    expect(rememberedAmounts([row({})], catalog({ id: 'egg', lastAmount: older }), stamp).get('egg')?.quantity).toBe(1);
  });

  it('should skip open and empty rows, so a later valid row of the food is remembered', () => {
    for (const open of [{ amountOpen: true as const }, { unitOpen: true as const }, {}]) {
      const rows = [row({ quantity: 0, ...open }), row({ quantity: 2 })];
      expect(rememberedAmounts(rows, new Map(), stamp).get('egg')?.quantity).toBe(2);
    }
  });

  it('should decide once per food: a first row matching the stored amount leaves the food alone', () => {
    const same = { quantity: 1, unit: 'piece', at: Timestamp.fromMillis(5_000) } as const;
    const rows = [row({ quantity: 1 }), row({ quantity: 2 })];
    expect(rememberedAmounts(rows, catalog({ id: 'egg', lastAmount: same }), stamp).size).toBe(0);
  });

  it('should remember at an equal stamp unless the amount is the same', () => {
    const tie = (quantity: number) => ({ quantity, unit: 'piece', at: stamp }) as const;
    expect(rememberedAmounts([row({})], catalog({ id: 'egg', lastAmount: tie(2) }), stamp).get('egg')?.quantity).toBe(1);
    expect(rememberedAmounts([row({})], catalog({ id: 'egg', lastAmount: tie(1) }), stamp).size).toBe(0);
  });

  it('should skip a food tried after the meal: a back-dated meal is not its latest', () => {
    const tried = (millis: number) => catalog({ id: 'egg', lastTriedAt: Timestamp.fromMillis(millis) });
    expect(rememberedAmounts([row({})], tried(20_000), stamp).size).toBe(0);
    expect(rememberedAmounts([row({})], tried(10_000), stamp).get('egg')?.quantity).toBe(1);
    expect(rememberedAmounts([row({})], tried(5_000), stamp).get('egg')?.quantity).toBe(1);
  });

  it('should remember when the stored amount is malformed', () => {
    const food = { id: 'egg', lastAmount: { quantity: 'x' } } as unknown as Food;
    expect(rememberedAmounts([row({})], new Map([['egg', food]]), stamp).get('egg')?.quantity).toBe(1);
  });
});

describe('changedRows', () => {
  const oldBiscuit = row({ foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 1, unit: 'tsp' });

  it('should leave out a row the stored meal already had', () => {
    expect(changedRows([{ ...oldBiscuit }], [oldBiscuit])).toEqual([]);
  });

  it('should keep a row whose amount or unit changed, and a row the stored meal did not have', () => {
    const rows = [
      { ...oldBiscuit, quantity: 2 },
      { ...oldBiscuit, unit: 'piece' as const },
      row({ quantity: 1 / 3 }),
    ];
    expect(changedRows(rows, [oldBiscuit])).toEqual(rows);
  });

  it('should compare a stored fraction as the same amount', () => {
    expect(changedRows([row({ quantity: 1 / 3 })], [row({ quantity: 1 / 3 + 1e-12 })])).toEqual([]);
  });

  it('should keep every row of a meal with nothing stored', () => {
    const rows = [oldBiscuit, row({})];
    expect(changedRows(rows, [])).toEqual(rows);
  });
});

describe('isLastAmount', () => {
  const at = Timestamp.fromMillis(1);
  it('should accept a sane amount and refuse the rest', () => {
    expect(isLastAmount({ quantity: 1, unit: 'g', at })).toBe(true);
    expect(isLastAmount({ quantity: 0, unit: 'g', at })).toBe(false);
    expect(isLastAmount({ quantity: 301, unit: 'g', at })).toBe(false);
    expect(isLastAmount({ quantity: 1, unit: 'cup', at })).toBe(false);
    expect(isLastAmount({ quantity: 1, unit: 'g' })).toBe(false);
    expect(isLastAmount(null)).toBe(false);
  });
});

describe('hasRealAmount', () => {
  it('should accept a stated amount and refuse every row without one', () => {
    expect(hasRealAmount(row({}))).toBe(true);
    for (const over of [
      { amountOpen: true as const }, { unitOpen: true as const }, { amountUnknown: true as const },
      { acceptance: 'refused' as const }, { quantity: 0 },
      { scale: { one: 1, steps: 'fraction', estimated: false } as MealItem['scale'] },
    ]) expect(hasRealAmount(row(over)), JSON.stringify(over)).toBe(false);
  });
});
