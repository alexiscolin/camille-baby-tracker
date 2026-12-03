import { describe, it, expect } from 'vitest';
import { Timestamp } from 'firebase/firestore';
import {
  buildGroupIntake, buildVarietyCurve,
  buildFirstExposureFromCatalog,
} from './food-chart-data';
import type { BabyEvent } from '../types/events';
import type { Food, Nutrients } from '../types/food';

const zero = (): Nutrients => ({
  energyKcal: 0, proteinG: 0, fatG: 0, carbsG: 0, fiberG: 0, sugarsG: 0,
  ironMg: 0, calciumMg: 0, zincMg: 0, sodiumMg: 0, potassiumMg: 0,
  vitaminAUgRae: 0, vitaminCMg: 0, vitaminDUg: 0, vitaminB12Ug: 0, folateUg: 0,
});

const kabocha = { id: 'kabocha', name: 'Kabocha', group: 'vegetable', gramsPerTsp: 5,
  nutrients: { ...zero(), energyKcal: 60, ironMg: 0.5, vitaminAUgRae: 330 } } as Food;
const cod = { id: 'cod', name: 'Cod', group: 'protein', gramsPerTsp: 5,
  nutrients: { ...zero(), energyKcal: 77, proteinG: 17 } } as Food;
const byId = new Map([['kabocha', kabocha], ['cod', cod]]);

const D1 = new Date('2026-08-30T12:00:00Z');
const D2 = new Date('2026-08-31T12:00:00Z');
const days = [
  { date: D1, label: '30' },
  { date: D2, label: '31' },
];

const meal = (date: Date, foodIds: string[]): BabyEvent => ({
  id: `m-${date.toISOString()}-${foodIds.join()}`,
  babyId: 'b1', type: 'meal', mealSlot: 'lunch',
  timestamp: Timestamp.fromDate(date), createdBy: 'u1',
  createdAt: Timestamp.fromDate(date),
  items: foodIds.map((id) => ({
    foodId: id, name: id, quantity: 4, unit: 'tsp' as const,
  })),
}) as BabyEvent;

const drinksMeal = (date: Date, foodIds: string[]): BabyEvent => ({
  ...meal(date, foodIds),
  items: foodIds.map((id) => ({ foodId: id, name: id, quantity: 50, unit: 'ml' as const })),
}) as BabyEvent;

const acceptedMeal = (
  date: Date, foodId: string, acceptance: 'all' | 'half' | 'refused',
): BabyEvent => ({
  ...meal(date, [foodId]),
  items: [{ foodId, name: foodId, quantity: 50, unit: 'g' as const, acceptance }],
}) as BabyEvent;

const pee = (date: Date): BabyEvent => ({
  id: `p-${date.toISOString()}`, babyId: 'b1', type: 'pee',
  timestamp: Timestamp.fromDate(date), createdBy: 'u1',
  createdAt: Timestamp.fromDate(date),
}) as BabyEvent;

describe('buildGroupIntake', () => {
  it('should sum grams per group per day', () => {
    const rows = buildGroupIntake([meal(D1, ['kabocha', 'cod'])], byId, days);
    expect(rows[0].vegetable).toBeCloseTo(20, 5); // 4 tsp x 5 g
    expect(rows[0].protein).toBeCloseTo(20, 5);
  });

  it('should count what was eaten, not what was served', () => {
    expect(buildGroupIntake([acceptedMeal(D1, 'cod', 'refused')], byId, days)[0].protein).toBe(0);
    expect(buildGroupIntake([acceptedMeal(D1, 'cod', 'half')], byId, days)[0].protein).toBe(25);
  });

  it('should emit a zero row for a day with no meals', () => {
    const rows = buildGroupIntake([meal(D1, ['kabocha'])], byId, days);
    expect(rows).toHaveLength(2);
    expect(rows[1].vegetable).toBe(0);
  });

  it('should ignore non-meal events', () => {
    const rows = buildGroupIntake([pee(D1)], byId, days);
    expect(rows[0].vegetable).toBe(0);
  });

  // Logged at 50 ml by default, water added 50 g to Other on every log.
  it('should leave out drinks that are not food, and keep cow milk', () => {
    const water = { id: 'water', name: 'Water', group: 'other', gramsPerTsp: 5, unit: 'ml' } as Food;
    const milk = { id: 'milk-whole', name: 'Cow milk', group: 'dairy', gramsPerTsp: 5, unit: 'ml' } as Food;
    const drinks = new Map([...byId, ['water', water], ['milk-whole', milk]]);
    const rows = buildGroupIntake([drinksMeal(D1, ['water', 'milk-whole'])], drinks, days);
    expect(rows[0].other).toBe(0);
    expect(rows[0].dairy).toBe(50);
  });
});

describe('buildVarietyCurve', () => {
  it('should be monotonically non-decreasing', () => {
    const curve = buildVarietyCurve(
      [meal(D1, ['kabocha']), meal(D2, ['cod'])], days);
    expect(curve.map((c) => c.total)).toEqual([1, 2]);
  });

  it('should count a food once even when eaten on several days', () => {
    const curve = buildVarietyCurve(
      [meal(D1, ['kabocha']), meal(D2, ['kabocha'])], days);
    expect(curve.map((c) => c.total)).toEqual([1, 1]);
  });

  it('should not count a refused food as eaten', () => {
    const curve = buildVarietyCurve(
      [acceptedMeal(D1, 'cod', 'refused'), acceptedMeal(D2, 'cod', 'half')], days);
    expect(curve.map((c) => c.total)).toEqual([0, 1]);
  });

  it('should ignore non-meal events', () => {
    expect(buildVarietyCurve([pee(D1)], days).map((c) => c.total)).toEqual([0, 0]);
  });

  it('should not count water, tea or formula as a new food, and count cow milk', () => {
    const curve = buildVarietyCurve([drinksMeal(D1, ['water', 'barley-tea', 'formula-prepared', 'milk-whole'])], days);
    expect(curve.map((c) => c.total)).toEqual([1, 1]);
  });
});

describe('buildFirstExposureFromCatalog', () => {
  /** A catalog food: nutrients as given, and the day it entered the diet. */
  const tried = (id: string, name: string, on: Date, nutrients: Partial<Nutrients>): Food =>
    ({ id, name, group: 'other', gramsPerTsp: 5,
       firstTriedAt: Timestamp.fromDate(on),
       nutrients: { ...zero(), ...nutrients } } as Food);

  it('should date a nutrient from the food that carries it', () => {
    const rows = buildFirstExposureFromCatalog([tried('k', 'Kabocha', D1, { vitaminAUgRae: 330 })]);
    const vitA = rows.find((r) => r.nutrient === 'vitaminAUgRae');
    expect(vitA?.date?.toISOString()).toBe(D1.toISOString());
    expect(vitA?.foodName).toBe('Kabocha');
  });

  it('should keep the earliest food when several carry the nutrient', () => {
    const rows = buildFirstExposureFromCatalog([
      tried('late', 'Carrot', D2, { vitaminAUgRae: 700 }),
      tried('early', 'Kabocha', D1, { vitaminAUgRae: 330 }),
    ]);
    const vitA = rows.find((r) => r.nutrient === 'vitaminAUgRae');
    expect(vitA?.date?.toISOString()).toBe(D1.toISOString());
    expect(vitA?.foodName).toBe('Kabocha');
  });

  it('should skip a food that was never tried', () => {
    const untried = { id: 'u', name: 'Natto', group: 'protein', gramsPerTsp: 5,
      nutrients: { ...zero(), vitaminB12Ug: 1 } } as Food;
    const rows = buildFirstExposureFromCatalog([untried]);
    expect(rows.find((r) => r.nutrient === 'vitaminB12Ug')?.date).toBeNull();
  });

  it('should skip a food with no nutrient data', () => {
    const bare = { id: 'b', name: 'Mystery', group: 'other', gramsPerTsp: 5,
      firstTriedAt: Timestamp.fromDate(D1) } as Food;
    expect(buildFirstExposureFromCatalog([bare]).every((r) => r.date === null)).toBe(true);
  });

  it('should leave a nutrient no food supplies as null', () => {
    const rows = buildFirstExposureFromCatalog([tried('k', 'Kabocha', D1, { vitaminAUgRae: 330 })]);
    expect(rows.find((r) => r.nutrient === 'vitaminDUg')?.date).toBeNull();
  });

  it('should count a trace amount that scaling by quantity would round away', () => {
    const rows = buildFirstExposureFromCatalog([tried('k', 'Kabocha', D1, { vitaminDUg: 0.0001 })]);
    expect(rows.find((r) => r.nutrient === 'vitaminDUg')?.foodName).toBe('Kabocha');
  });
});
