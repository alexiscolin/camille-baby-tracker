import { describe, it, expect } from 'vitest';
import { Timestamp } from 'firebase/firestore';
import {
  bandOf,
  buildNutrientWeather,
  dailyTargets,
  milkNutrients,
  nutrientGaps,
} from './nutrient-weather';
import { FOOD_SEED } from '../data/food-seed';
import type { ReferenceValue } from './nutrient-weather';
import type { BabyEvent } from '../types/events';
import type { Food, MealEvent, Nutrients } from '../types/food';

const zero = (): Nutrients => ({
  energyKcal: 0, proteinG: 0, fatG: 0, carbsG: 0, fiberG: 0, sugarsG: 0,
  ironMg: 0, calciumMg: 0, zincMg: 0, sodiumMg: 0, potassiumMg: 0,
  vitaminAUgRae: 0, vitaminCMg: 0, vitaminDUg: 0, vitaminB12Ug: 0, folateUg: 0,
});

const food = (id: string, nutrients: Partial<Nutrients>): Food =>
  ({ id, name: id, gramsPerTsp: 5, nutrients: { ...zero(), ...nutrients } } as Food);

/** Stand-ins, not the real seed rows: these tests must not move when the table lands.
 *  Both milk rows are per 100 mL, so no density factor is involved. */
const humanMilk = food('human-milk', { ironMg: 0.04, calciumMg: 27, sodiumMg: 15 });
const formula = food('formula-prepared', { ironMg: 0.9, calciumMg: 48, sodiumMg: 18 });
const liver = food('liver', { ironMg: 9, vitaminAUgRae: 14000 });
const kabocha = food('kabocha', { ironMg: 0.5, vitaminAUgRae: 330 });
const water = food('water', {});

const byId = new Map([humanMilk, formula, liver, kabocha, water].map((f) => [f.id, f]));

const day = (n: number) => new Date(2026, 8, n);
/** The morning after the range ends: every day of `days` is in the past. */
const later = day(8);
const days = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ date: day(n), label: `d${n}` }));

const meal = (n: number, foodId: string, grams: number): MealEvent =>
  ({
    id: `m${n}-${foodId}`,
    type: 'meal',
    mealSlot: 'lunch',
    timestamp: Timestamp.fromDate(day(n)),
    items: [{ foodId, name: foodId, quantity: grams, unit: 'g' }],
  } as MealEvent);

const ref = (over: Partial<ReferenceValue> & Pick<ReferenceValue, 'key'>): ReferenceValue =>
  ({ kind: 'target', amount: 0, ...over });

describe('milkNutrients', () => {
  it('should return zeros once milk has stopped', () => {
    expect(milkNutrients('none', 530, byId)).toEqual(zero());
  });

  it('should scale the human milk row by the daily volume', () => {
    // 530 mL -> 5.3 hundred-millilitre units -> 5.3 x 0.04 mg
    expect(milkNutrients('breast', 530, byId).ironMg).toBeCloseTo(0.212, 6);
  });

  it('should give formula an order of magnitude more iron than breast milk', () => {
    const breast = milkNutrients('breast', 530, byId).ironMg;
    expect(milkNutrients('formula', 530, byId).ironMg).toBeGreaterThan(breast * 10);
  });

  it('should treat mixed feeding as breast milk, so a real iron gap is not hidden', () => {
    expect(milkNutrients('mixed', 530, byId)).toEqual(milkNutrients('breast', 530, byId));
  });

  it('should credit cow\'s milk with the whole milk row, not formula iron', () => {
    const whole = FOOD_SEED.find((s) => s.id === 'milk-whole');
    const seedById = new Map(FOOD_SEED.map((s) => [s.id, s]));
    expect(milkNutrients('cow', 500, seedById).ironMg).toBeCloseTo((whole?.nutrients.ironMg ?? NaN) * 5, 6);
    // Iron is 0 in this row, so calcium is what proves the row is found at all.
    expect(milkNutrients('cow', 500, seedById).calciumMg).toBeCloseTo((whole?.nutrients.calciumMg ?? NaN) * 5, 6);
  });

  it('should scale linearly with volume', () => {
    expect(milkNutrients('breast', 1000, byId).ironMg)
      .toBeCloseTo(milkNutrients('breast', 500, byId).ironMg * 2, 6);
  });

  it('should return zeros when the milk food is missing from the catalog', () => {
    expect(milkNutrients('breast', 530, new Map())).toEqual(zero());
  });
});

describe('dailyTargets', () => {
  it('should keep the published intake, because the whole diet is what is graded', () => {
    const [iron] = dailyTargets([ref({ key: 'ironMg', amount: 4.5 })]);
    expect(iron.amount).toBe(4.5);
  });

  it('should pass an upper limit through untouched', () => {
    const [vitA] = dailyTargets([ref({ key: 'vitaminAUgRae', amount: 400, ceiling: 600 })]);
    expect(vitA.ceiling).toBe(600);
  });

  it('should carry the reason a nutrient is left ungraded', () => {
    const [iron] = dailyTargets([ref({ key: 'ironMg', kind: 'context', note: 'why not' })]);
    expect(iron.note).toBe('why not');
  });

  it('should give a context nutrient no target at all', () => {
    const [carbs] = dailyTargets([ref({ key: 'carbsG', kind: 'context', amount: 6 })]);
    expect(carbs).toMatchObject({ kind: 'context', amount: 0 });
  });
});

describe('bandOf', () => {
  it('should call a target met at four fifths of the way', () => {
    expect(bandOf(0.8, 'target')).toBe('met');
    expect(bandOf(0.79, 'target')).toBe('partial');
  });

  it('should call a target low below two fifths', () => {
    expect(bandOf(0.4, 'target')).toBe('partial');
    expect(bandOf(0.39, 'target')).toBe('low');
  });

  it('should invert the bands on a limit, where under is good', () => {
    expect(bandOf(0.5, 'limit')).toBe('met');
    expect(bandOf(0.9, 'limit')).toBe('partial');
    expect(bandOf(1.2, 'limit')).toBe('low');
  });

  it('should never grade a context nutrient', () => {
    expect(bandOf(3, 'context')).toBeNull();
  });
});

describe('buildNutrientWeather', () => {
  const targets = dailyTargets([ref({ key: 'ironMg', amount: 5 }), ref({ key: 'carbsG', kind: 'context' })]);

  it('should give a zero cell to a day with no meals rather than skipping it', () => {
    const [iron] = buildNutrientWeather([], byId, days, targets, zero(), later);
    expect(iron.cells).toHaveLength(7);
    expect(iron.cells.every((c) => c.amount === 0 && c.band === 'low' && !c.logged)).toBe(true);
  });

  it('should place each meal on its own day', () => {
    const [iron] = buildNutrientWeather([meal(3, 'liver', 50)], byId, days, targets, zero(), later);
    expect(iron.cells[2].amount).toBeCloseTo(4.5, 6);
    expect(iron.cells[2].band).toBe('met');
    expect(iron.cells[1].amount).toBe(0);
  });

  it('should ignore events outside the requested days', () => {
    const [iron] = buildNutrientWeather([meal(20, 'liver', 50)], byId, days, targets, zero(), later);
    expect(iron.cells.every((c) => c.amount === 0)).toBe(true);
  });

  it('should ignore events that are not meals', () => {
    const feeding = { id: 'f', type: 'feeding', timestamp: Timestamp.fromDate(day(3)) } as BabyEvent;
    const [iron] = buildNutrientWeather([feeding], byId, days, targets, zero(), later);
    expect(iron.cells.every((c) => c.amount === 0)).toBe(true);
  });

  it('should average the logged days, not sum them', () => {
    // 4.5 mg and 2.25 mg on two logged days against 5 mg/day; the five empty days do not count.
    const meals = [meal(3, 'liver', 50), meal(5, 'liver', 25)];
    const [iron] = buildNutrientWeather(meals, byId, days, targets, zero(), later);
    expect(iron.perDay).toBeCloseTo(3.375, 6);
    expect(iron.ratio).toBeCloseTo(3.375 / 5, 6);
  });

  it('should leave a context row ungraded', () => {
    const rows = buildNutrientWeather([meal(3, 'liver', 50)], byId, days, targets, zero(), later);
    const carbs = rows.find((r) => r.key === 'carbsG')!;
    expect(carbs.ratio).toBeNull();
    expect(carbs.cells.every((c) => c.band === null)).toBe(true);
  });

  it('should report a falling trend when the later days are leaner', () => {
    const early = [1, 2, 3].map((n) => meal(n, 'liver', 50)).concat([4, 5, 6].map((n) => meal(n, 'kabocha', 10)));
    const [iron] = buildNutrientWeather(early, byId, days, targets, zero(), later);
    expect(iron.trend).toBe('down');
  });

  it('should report a rising trend when the later days are richer', () => {
    const late = [1, 2, 3].map((n) => meal(n, 'kabocha', 10)).concat([4, 5, 6].map((n) => meal(n, 'liver', 50)));
    const [iron] = buildNutrientWeather(late, byId, days, targets, zero(), later);
    expect(iron.trend).toBe('up');
  });
});

describe('upper limits', () => {
  // Liver is the reason this exists: 14 000 ugRAE/100 g against a 600 ugRAE
  // daily limit, on a food the ranker actively suggests for its iron.
  const targets = dailyTargets([ref({ key: 'vitaminAUgRae', amount: 400, ceiling: 600 }), ref({ key: 'ironMg', amount: 4.5 })]);

  it('should flag the day a limit was passed', () => {
    const [vitA] = buildNutrientWeather([meal(3, 'liver', 10)], byId, days, targets, zero(), later);
    expect(vitA.cells[2].overCeiling).toBe(true);
    expect(vitA.cells[1].overCeiling).toBe(false);
  });

  it('should flag the window when the average is over, not just one day', () => {
    const daily = days.map((_, i) => meal(i + 1, 'liver', 10));
    const [vitA] = buildNutrientWeather(daily, byId, days, targets, zero(), later);
    expect(vitA.overCeiling).toBe(true);
  });

  it('should not call a single big day an over-limit week', () => {
    // 1400 ugRAE on one day, 33 on two more: the logged-day mean is 489, under 600.
    const meals = [meal(3, 'liver', 10), meal(4, 'kabocha', 10), meal(5, 'kabocha', 10)];
    const [vitA] = buildNutrientWeather(meals, byId, days, targets, zero(), later);
    expect(vitA.overCeiling).toBe(false);
  });

  it('should leave a nutrient with no published limit unflagged', () => {
    const daily = days.map((_, i) => meal(i + 1, 'liver', 50));
    const iron = buildNutrientWeather(daily, byId, days, targets, zero(), later)[1];
    expect(iron.overCeiling).toBe(false);
  });

  it('should count milk toward an upper limit, not only food', () => {
    const milk = { ...zero(), vitaminAUgRae: 700 };
    const t = dailyTargets([ref({ key: 'vitaminAUgRae', amount: 400, ceiling: 600 })]);
    const [vitA] = buildNutrientWeather([meal(3, 'kabocha', 10)], byId, days, t, milk, later);
    expect(vitA.overCeiling).toBe(true);
  });
});

describe('nutrientGaps', () => {
  const targets = dailyTargets([
    ref({ key: 'ironMg', amount: 5 }),
    ref({ key: 'vitaminAUgRae', amount: 300 }),
    ref({ key: 'sodiumMg', kind: 'limit', amount: 300 }),
    ref({ key: 'carbsG', kind: 'context' }),
  ]);

  it('should name the short nutrients worst first', () => {
    // Kabocha is generous with vitamin A and thin on iron, so iron is the worse gap.
    const rows = buildNutrientWeather(
      days.map((_, i) => meal(i + 1, 'kabocha', 40)), byId, days, targets, zero(), later,
    );
    expect(nutrientGaps(rows)).toEqual(['ironMg', 'vitaminAUgRae']);
  });

  it('should not name a nutrient that is already met', () => {
    const rows = buildNutrientWeather(
      days.map((_, i) => meal(i + 1, 'liver', 50)), byId, days, targets, zero(), later,
    );
    expect(nutrientGaps(rows)).not.toContain('ironMg');
  });

  it('should never name a limit or a context nutrient', () => {
    // Kabocha has no sodium, so the limit row sits at 0 % and would lead the gaps if kind were ignored.
    const rows = buildNutrientWeather(
      days.map((_, i) => meal(i + 1, 'kabocha', 40)), byId, days, targets, zero(), later,
    );
    expect(rows.find((r) => r.key === 'sodiumMg')!.ratio).toBe(0);
    expect(nutrientGaps(rows)).toContain('ironMg');
    expect(nutrientGaps(rows)).not.toContain('sodiumMg');
    expect(nutrientGaps(rows)).not.toContain('carbsG');
  });
});

describe('perDay', () => {
  const targets = dailyTargets([ref({ key: 'ironMg', kind: 'context' })]);

  it('should carry the daily average, so an ungraded row still has a number to show', () => {
    const [iron] = buildNutrientWeather([meal(3, 'liver', 50)], byId, days, targets, zero(), later);
    expect(iron.perDay).toBeCloseTo(4.5, 6);
  });
});

describe('milk in the total', () => {
  const targets = dailyTargets([ref({ key: 'ironMg', amount: 4.5 })]);
  const milk = { ...zero(), ironMg: 0.3 };

  it('should count milk on every day, including days with no meal', () => {
    const [iron] = buildNutrientWeather([], byId, days, targets, milk, later);
    expect(iron.cells.every((c) => c.amount === 0.3)).toBe(true);
  });

  it('should add the food on top of the milk', () => {
    const [iron] = buildNutrientWeather([meal(3, 'liver', 50)], byId, days, targets, milk, later);
    expect(iron.cells[2].amount).toBeCloseTo(4.8, 6);
  });

  it('should let milk alone carry a nutrient to its target', () => {
    const t = dailyTargets([ref({ key: 'calciumMg', amount: 200 })]);
    const [calcium] = buildNutrientWeather([meal(3, 'water', 10)], byId, days, t, { ...zero(), calciumMg: 210 }, later);
    expect(calcium.ratio).toBeCloseTo(1.05, 6);
    expect(calcium.cells[0].band).toBe('met');
  });
});

describe('food apart from milk', () => {
  const targets = dailyTargets([ref({ key: 'ironMg', amount: 4.5 })]);
  const milk = { ...zero(), ironMg: 0.3 };

  it('should keep what the meals brought, separately from the total', () => {
    const [iron] = buildNutrientWeather([meal(3, 'liver', 50)], byId, days, targets, milk, later);
    expect(iron.cells[2].fromFood).toBeCloseTo(4.5, 6);
    expect(iron.cells[2].amount).toBeCloseTo(4.8, 6);
  });

  it('should report no food on a day milk alone carried the nutrient', () => {
    const [iron] = buildNutrientWeather([], byId, days, targets, milk, later);
    expect(iron.cells.every((c) => c.fromFood === 0 && c.amount === 0.3)).toBe(true);
  });
});

describe('unbanded rows', () => {
  it('should work out the share but refuse to colour it', () => {
    const targets = dailyTargets([ref({ key: 'ironMg', amount: 0.5, unbanded: true })]);
    const [iron] = buildNutrientWeather([meal(3, 'water', 10)], byId, days, targets, { ...zero(), ironMg: 0.31 }, later);
    expect(iron.ratio).toBeCloseTo(0.62, 2);
    expect(iron.cells.every((c) => c.band === null)).toBe(true);
  });
});

describe('only logged past days count', () => {
  const targets = dailyTargets([ref({ key: 'ironMg', amount: 5 }), ref({ key: 'carbsG', kind: 'context' })]);
  /** Seven days ending on `today`, the way the page builds them. */
  const today = day(7);

  it('should leave today and unlogged days out of the verdict', () => {
    // Liver on days 2, 4 and 6 (4.5 mg each), and a bigger serving today.
    const meals = [2, 4, 6].map((n) => meal(n, 'liver', 50)).concat(meal(7, 'liver', 100));
    const [iron] = buildNutrientWeather(meals, byId, days, targets, zero(), today);
    expect(iron.days).toBe(3);
    expect(iron.perDay).toBeCloseTo(4.5, 6);
    expect(iron.ratio).toBeCloseTo(0.9, 6);
  });

  it('should still draw today with what it has so far', () => {
    const [iron] = buildNutrientWeather([meal(7, 'liver', 100)], byId, days, targets, zero(), today);
    expect(iron.cells[6].amount).toBeCloseTo(9, 6);
    expect(iron.cells[6].band).toBe('met');
    expect(iron.cells[6].logged).toBe(true);
  });

  it('should flag which days have a meal', () => {
    const [iron] = buildNutrientWeather([meal(3, 'liver', 50)], byId, days, targets, zero(), today);
    expect(iron.cells.map((c) => c.logged)).toEqual([false, false, true, false, false, false, false]);
  });

  it('should count a day whose only meal was refused as a real zero', () => {
    const refused = {
      ...meal(2, 'liver', 50),
      items: [{ foodId: 'liver', name: 'liver', quantity: 50, unit: 'g', acceptance: 'refused' }],
    } as MealEvent;
    const [iron] = buildNutrientWeather([refused, meal(3, 'liver', 50)], byId, days, targets, zero(), today);
    expect(iron.cells[1].logged).toBe(true);
    expect(iron.days).toBe(2);
    expect(iron.perDay).toBeCloseTo(2.25, 6);
  });

  it('should not count a day that has only a non-meal event', () => {
    const feeding = { id: 'f', type: 'feeding', timestamp: Timestamp.fromDate(day(2)) } as BabyEvent;
    const [iron] = buildNutrientWeather([feeding, meal(3, 'liver', 50)], byId, days, targets, zero(), today);
    expect(iron.cells[1].logged).toBe(false);
    expect(iron.days).toBe(1);
  });

  it('should grade nothing when only today has meals', () => {
    const rows = buildNutrientWeather([meal(7, 'liver', 50)], byId, days, targets, zero(), today);
    const [iron] = rows;
    expect(iron).toMatchObject({ days: 0, ratio: null, trend: null, perDay: 0, overCeiling: false, foodPerDay: 0 });
    expect(nutrientGaps(rows)).toEqual([]);
  });

  it('should not read unlogged days as a falling trend', () => {
    const meals = [1, 2, 3].map((n) => meal(n, 'liver', 50));
    const [iron] = buildNutrientWeather(meals, byId, days, targets, zero(), day(8));
    expect(iron.trend).toBe('flat');
  });

  it('should average the food alone over the counted days', () => {
    const milk = { ...zero(), ironMg: 0.3 };
    const meals = [meal(2, 'liver', 50), meal(4, 'liver', 10), meal(7, 'liver', 100)];
    const [iron] = buildNutrientWeather(meals, byId, days, targets, milk, today);
    expect(iron.foodPerDay).toBeCloseTo((4.5 + 0.9) / 2, 6);
    expect(iron.perDay).toBeCloseTo((4.5 + 0.9) / 2 + 0.3, 6);
  });
});
