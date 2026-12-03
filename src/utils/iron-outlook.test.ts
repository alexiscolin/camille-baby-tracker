import { describe, it, expect } from 'vitest';
import { ironOutlook, ironPool } from './iron-outlook';
import type { NextFoodCandidate } from './next-foods';
import type { Food } from '../types/food';
import { FOOD_SEED } from '../data/food-seed';

const byId = new Map(FOOD_SEED.map((s) => [s.id, s]));
const seedOf = (...ids: string[]) => ids.map((id) => {
  const s = byId.get(id);
  if (!s) throw new Error(id);
  return s;
});
const IRON_POOL = seedOf('aonori-dried', 'pork-liver-boiled', 'natto', 'komatsuna-boiled', 'egg-yolk', 'okayu-10x');
const at = (over: Partial<Parameters<typeof ironOutlook>[0]> = {}) =>
  ironOutlook({ ageMonths: 8, sex: 'female', source: 'breast', mlPerDay: 600, fromFood: 0.4, byId,
    pool: IRON_POOL, stage: 3, ...over });

describe('ironOutlook', () => {
  it('should say what the meals must bring once milk is counted', () => {
    // 4.5 mg needed, breast milk at 600 ml brings about 0.24.
    expect(at().needFromFood).toBeCloseTo(4.26, 2);
  });

  it('should not say how short the meals are when no day was counted', () => {
    expect(at({ fromFood: null }).shortBy).toBeNull();
    expect(at({ fromFood: null }).needFromFood).toBeCloseTo(4.26, 2);
  });

  it('should not ask the meals for iron that formula already brings', () => {
    expect(at({ source: 'formula' }).needFromFood).toBe(0);
  });

  it('should still ask for some once a bottle-fed baby drinks less', () => {
    // Every Japanese formula falls short of 4.5 mg at 450 ml.
    expect(at({ source: 'formula', mlPerDay: 450 }).needFromFood).toBeGreaterThan(0);
  });

  it('should still suggest iron-rich food for a toddler on cow\'s milk', () => {
    const o = at({ ageMonths: 14, source: 'cow', mlPerDay: 450 });
    expect(o.suggestions.length).toBeGreaterThan(0);
    expect(o.fromMilk).toBeLessThan(0.5);
  });

  it('should ask the meals for the lot once milk has stopped', () => {
    expect(at({ source: 'none', mlPerDay: 0 }).needFromFood).toBeCloseTo(4.5, 2);
  });

  it('should treat mixed feeding as breast, the conservative side', () => {
    expect(at({ source: 'mixed' }).needFromFood).toBeCloseTo(at().needFromFood, 6);
  });

  it('should count what the meals already bring', () => {
    expect(at({ fromFood: 1.2 }).shortBy).toBeCloseTo(3.06, 2);
  });

  it('should not report a shortfall once the meals have caught up', () => {
    expect(at({ fromFood: 9 }).shortBy).toBe(0);
  });

  it('should say the job has not started yet before six months', () => {
    expect(at({ ageMonths: 5 }).startsAtSixMonths).toBe(true);
    expect(at({ ageMonths: 6 }).startsAtSixMonths).toBe(false);
  });

  it('should quote the six-month figure while still under six months', () => {
    // The point of showing it early is the size of what is coming.
    expect(at({ ageMonths: 5, mlPerDay: 780 }).needFromFood).toBeGreaterThan(4);
  });

  it('should name iron-rich foods that are worth the trouble', () => {
    const foods = at().suggestions;
    expect(foods.length).toBeGreaterThan(0);
    expect(foods.every(({ food }) => food.nutrients.ironMg >= 1.5)).toBe(true);
  });

  it('should warn on a food whose serving would pass another limit', () => {
    const o = at({ pool: seedOf('pork-liver-boiled', 'natto') });
    expect(o.suggestions.map((s) => s.food.id)).toContain('pork-liver-boiled');
    expect(o.caution).toMatch(/vitamin a/i);
  });

  it('should have nothing to suggest when formula already covers it', () => {
    expect(at({ source: 'formula' }).suggestions).toEqual([]);
  });

  it('should rank the pool by iron per serving, not per 100 g', () => {
    // Liver is ranked on a teaspoon, the serving the card's own caution recommends.
    const o = at({ pool: seedOf('aonori-dried', 'pork-liver-boiled', 'natto', 'komatsuna-boiled') });
    expect(o.suggestions.map((s) => s.food.id)).toEqual(['natto', 'komatsuna-boiled', 'aonori-dried', 'pork-liver-boiled']);
    expect(o.suggestions[0].grams).toBe(45);
    expect(o.suggestions[0].ironMg).toBeCloseTo(1.49, 2);
  });

  it('should rank a food with a ceiling warning on a teaspoon, not a full portion', () => {
    const [liver] = seedOf('pork-liver-boiled');
    const o = at({ pool: [liver] });
    expect(o.suggestions[0].grams).toBe(liver.gramsPerTsp);
    expect(o.suggestions[0].ironMg).toBeCloseTo((liver.nutrients.ironMg * liver.gramsPerTsp) / 100, 6);
  });

  it('should never suggest a food outside the pool', () => {
    const o = at({ pool: seedOf('natto') });
    expect(o.suggestions.map((s) => s.food.id)).toEqual(['natto']);
  });

  it('should suggest nothing before weaning has a stage', () => {
    expect(at({ stage: null }).suggestions).toEqual([]);
  });
});

describe('ironPool', () => {
  const candidate = (id: string, readiness: NextFoodCandidate['readiness']): NextFoodCandidate => {
    const seed = byId.get(id);
    if (!seed) throw new Error(id);
    return { seed, readiness, score: 0, reasons: [] };
  };
  const tried = (id: string, status: Food['status']): Food => ({
    id, name: id, group: 'protein', allergens: [], gramsPerTsp: 5, minStage: 1, status,
    usageCount: 1, exposureCount: 1, reactionEventIds: [], nutrientSource: 'seed',
    firstTriedAt: { toMillis: () => 0 } as never,
  });

  it('should keep only the foods she can have now', () => {
    const pool = ironPool([candidate('natto', 'now'), candidate('dried-shrimp', 'later')], [], byId);
    expect(pool.map((s) => s.id)).toEqual(['natto']);
  });

  it('should add introduced foods, once', () => {
    const pool = ironPool([candidate('natto', 'now')], [tried('natto', 'safe'), tried('pork-liver-boiled', 'safe')], byId);
    expect(pool.map((s) => s.id).sort()).toEqual(['natto', 'pork-liver-boiled']);
  });

  it('should drop a new food sharing an allergen with a watched one', () => {
    const yolk: Food = { ...tried('egg-yolk', 'watch'), allergens: ['egg'] };
    const pool = ironPool([candidate('egg-whole-boiled', 'now')], [yolk], byId);
    expect(pool.map((s) => s.id)).not.toContain('egg-whole-boiled');
  });

  it('should drop an introduced food sharing an allergen with a flagged one', () => {
    const yolk: Food = { ...tried('egg-yolk', 'safe'), allergens: ['egg'] };
    const whole: Food = { ...tried('egg-whole-boiled', 'suspected'), allergens: ['egg'] };
    expect(ironPool([], [yolk, whole], byId)).toEqual([]);
  });

  it('should apply a withheld status to a candidate too', () => {
    const flagged: Food = { ...tried('natto', 'avoid'), firstTriedAt: undefined };
    expect(ironPool([candidate('natto', 'now')], [flagged], byId)).toEqual([]);
  });

  it.each(['suspected', 'watch', 'avoid', 'confirmed_allergy'] as const)(
    'should drop an introduced food that is %s', (status) => {
      expect(ironPool([], [tried('pork-liver-boiled', status)], byId)).toEqual([]);
    });
});
