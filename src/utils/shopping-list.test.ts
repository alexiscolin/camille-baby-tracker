import { describe, it, expect } from 'vitest';
import { Timestamp } from 'firebase/firestore';
import { subDays } from 'date-fns';
import { buildShoppingList, servingGrams } from './shopping-list';
import { isPacedAllergen } from './next-foods';
import type { WeaningProgress } from './weaning-progress';
import { FOOD_SEED } from '../data/food-seed';
import type { Food } from '../types/food';

const NOW = new Date('2026-09-15T09:00:00');
const fromSeed = (id: string, daysAgo: number, over: Partial<Food> = {}): Food => {
  const s = FOOD_SEED.find((f) => f.id === id);
  if (!s) throw new Error(id);
  return { id, name: s.name, group: s.group, allergens: [...s.allergens], gramsPerTsp: 5,
    minStage: s.minStage, status: 'untried', usageCount: 5, exposureCount: 5, reactionEventIds: [],
    nutrientSource: 'seed', firstTriedAt: Timestamp.fromDate(subDays(NOW, daysAgo)),
    lastTriedAt: Timestamp.fromDate(subDays(NOW, 1)), ...over };
};
const progress = (over: Partial<WeaningProgress> = {}): WeaningProgress => ({
  ageMonths: 8, ageStage: 2, startedAt: subDays(NOW, 40), daysSinceStart: 47,
  phase: 'proteins', stage: 2, mealsPerDay: 2, eczema: false, ...over,
});
const build = (p: WeaningProgress, foods: Food[], now = NOW, dailyMilk?: boolean) =>
  buildShoppingList({ progress: p, foods, seed: FOOD_SEED, now, dailyMilk });

describe('buildShoppingList', () => {
  it('should return nothing before 5 months', () => {
    expect(build(progress({ stage: null, ageStage: null, ageMonths: 4 }), [])).toBeNull();
  });

  it('should list only porridge for a baby about to start', () => {
    const list = build(progress({ ageMonths: 6, ageStage: 1, stage: 1, phase: 'porridge', startedAt: null, daysSinceStart: null, mealsPerDay: 1 }), []);
    expect(list?.vegFruit).toEqual([]);
    expect(list?.protein).toEqual([]);
    expect(list?.grain.map((l) => l.foodId)).toEqual(['okayu-10x']);
    expect(list?.grain[0]).toMatchObject({ reason: 'new', grams: 210, packs: 1 });
    expect(list?.grain[0].buy).toMatchObject({ kind: 'coop' });
    expect(list?.grain[0].nameJa).toBe('10倍がゆ');
  });

  it('should size a stage-2 staple grain from the guide portion', () => {
    const foods = [fromSeed('okayu-5x', 40), fromSeed('carrot', 30), fromSeed('silken-tofu', 20)];
    const list = build(progress(), foods);
    // Guide p.34: 全がゆ up to 80 g × 2 meals × 7 days, less 15 g per new grain tasted this week.
    const newGrains = list?.grain.filter((l) => l.reason === 'new').length ?? 0;
    expect(list?.grain.find((l) => l.reason === 'staple')).toMatchObject({
      foodId: 'okayu-5x', grams: Math.ceil((80 * 14 - 15 * newGrains) / 10) * 10,
    });
  });

  it('should split protein meals across kinds, never summing portions', () => {
    const foods = [fromSeed('okayu-5x', 40), fromSeed('carrot', 30), fromSeed('silken-tofu', 20), fromSeed('cod', 15)];
    const list = build(progress(), foods);
    const staples = list?.protein.filter((l) => l.reason === 'staple') ?? [];
    expect(staples.find((l) => l.foodId === 'silken-tofu')?.grams).toBe(280); // 7 meals × 40 g
    expect(staples.find((l) => l.foodId === 'cod')?.grams).toBe(110);         // 7 meals × 15 g, rounded up
  });

  it('should plan at most one new food a day and space new allergens', () => {
    const foods = [fromSeed('okayu-5x', 40), fromSeed('carrot', 30), fromSeed('silken-tofu', 20), fromSeed('cod', 15)];
    const list = build(progress(), foods);
    const fresh = [...(list?.grain ?? []), ...(list?.vegFruit ?? []), ...(list?.protein ?? [])].filter((l) => l.reason === 'new');
    expect(fresh.length).toBeLessThanOrEqual(7);
    const withAllergen = fresh.filter((l) => FOOD_SEED.find((s) => s.id === l.foodId)?.allergens.some(isPacedAllergen));
    expect(withAllergen.length).toBeLessThanOrEqual(3);
  });

  it('should add a portion for an allergen not eaten this week', () => {
    // Stage 1: no other egg food is suggested yet, so nothing else keeps egg up.
    const foods = [fromSeed('okayu-10x', 28), fromSeed('carrot', 20),
      fromSeed('silken-tofu', 18, { usageCount: 9 }), fromSeed('cod', 16, { usageCount: 9 }),
      fromSeed('chicken-sasami-boiled', 14, { usageCount: 9 }),
      fromSeed('egg-yolk', 12, { lastTriedAt: Timestamp.fromDate(subDays(NOW, 10)), usageCount: 1 })];
    const list = build(progress({ stage: 1, ageStage: 1, ageMonths: 6, mealsPerDay: 1, daysSinceStart: 28 }), foods);
    expect(list?.protein.find((l) => l.foodId === 'egg-yolk')).toMatchObject({ reason: 'maintenance', eggs: 1 });
  });

  it('should not add a milk keep-up line when milk is drunk daily', () => {
    const foods = [fromSeed('okayu-10x', 28), fromSeed('carrot', 20),
      fromSeed('plain-yoghurt', 14, { lastTriedAt: Timestamp.fromDate(subDays(NOW, 10)), usageCount: 1 })];
    const p = progress({ stage: 1, ageStage: 1, ageMonths: 6, mealsPerDay: 1, daysSinceStart: 28 });
    const lines = (dailyMilk: boolean) => {
      const list = build(p, foods, NOW, dailyMilk);
      return [...(list?.grain ?? []), ...(list?.vegFruit ?? []), ...(list?.protein ?? [])];
    };
    expect(lines(false).some((l) => l.foodId === 'plain-yoghurt' && l.reason === 'maintenance')).toBe(true);
    expect(lines(true).some((l) => l.foodId === 'plain-yoghurt' && l.reason === 'maintenance')).toBe(false);
  });

  it('should not let a dairy food use a new-allergen slot when milk is credited', () => {
    const foods = [fromSeed('okayu-5x', 40), fromSeed('carrot', 30), fromSeed('silken-tofu', 20), fromSeed('cod', 15),
      fromSeed('egg-yolk', 14), fromSeed('udon-boiled', 12), fromSeed('tuna-boiled', 10)];
    const planned = (dailyMilk: boolean) => {
      const list = build(progress(), foods, NOW, dailyMilk);
      return [...(list?.grain ?? []), ...(list?.vegFruit ?? []), ...(list?.protein ?? [])]
        .filter((l) => l.reason === 'new');
    };
    const dairy = planned(true)
      .filter((l) => FOOD_SEED.find((s) => s.id === l.foodId)?.allergens.includes('milk'));
    // Two dairy foods in one week: neither takes the 3-day new-allergen spacing slot.
    expect(dairy.length).toBeGreaterThanOrEqual(2);
  });

  it('should not add a keep-up line for an allergen already on the list', () => {
    const lapsed = { lastTriedAt: Timestamp.fromDate(subDays(NOW, 10)), usageCount: 9 };
    const foods = [fromSeed('okayu-5x', 40), fromSeed('carrot', 35), fromSeed('silken-tofu', 30, lapsed)];
    const tofu = build(progress(), foods)?.protein.filter((l) => l.foodId === 'silken-tofu') ?? [];
    expect(tofu.map((l) => l.reason)).toEqual(['staple']);
  });

  it('should plan only a couple of new foods a week during the first stage', () => {
    // First-month calendars (那覇市, 豊見城市, 港区) add about one new food a week.
    const foods = [fromSeed('okayu-10x', 12), fromSeed('carrot', 3)];
    const list = build(progress({ ageMonths: 6, ageStage: 1, stage: 1, phase: 'vegetables', mealsPerDay: 1, daysSinceStart: 12 }), foods);
    const fresh = [...(list?.grain ?? []), ...(list?.vegFruit ?? []), ...(list?.protein ?? [])].filter((l) => l.reason === 'new');
    expect(fresh.length).toBeLessThanOrEqual(2);
  });

  it('should spread the week\'s new foods across grain, vegetables and protein', () => {
    const foods = [fromSeed('okayu-5x', 40), fromSeed('silken-tofu', 30), fromSeed('cod', 20)];
    const list = build(progress(), foods);
    expect(list?.vegFruit.filter((l) => l.reason === 'new').length).toBeLessThanOrEqual(3);
    expect(list?.protein.filter((l) => l.reason === 'new').length).toBeLessThanOrEqual(3);
  });

  it('should buy the island carrot in November and the frozen purée in September', () => {
    const foods = [fromSeed('okayu-5x', 40), fromSeed('carrot', 30, { usageCount: 20 })];
    const sept = build(progress(), foods)?.vegFruit.find((l) => l.foodId === 'carrot');
    const nov = build(progress(), foods, new Date('2026-11-10T09:00:00'))?.vegFruit.find((l) => l.foodId === 'carrot');
    expect(sept?.buy).toMatchObject({ kind: 'coop' });
    expect(nov?.buy).toMatchObject({ kind: 'local', name: '島にんじん' });
  });

  it('should carry the preparation note', () => {
    const foods = [fromSeed('okayu-5x', 40), fromSeed('shirasu', 30), fromSeed('carrot', 30)];
    expect(build(progress(), foods)?.protein.find((l) => l.foodId === 'shirasu')?.note).toMatch(/desalt/i);
  });

  describe('flags', () => {
    const lines = (list: ReturnType<typeof build>) =>
      [...(list?.grain ?? []), ...(list?.vegFruit ?? []), ...(list?.protein ?? [])];
    const base = () => [fromSeed('okayu-5x', 40), fromSeed('carrot', 30)];

    it('should not stock a suspected yoghurt or a food sharing its allergen', () => {
      const foods = [...base(),
        fromSeed('plain-yoghurt', 20, { status: 'suspected', usageCount: 50 }),
        fromSeed('cottage-cheese', 20, { status: 'safe', usageCount: 10 })];
      const ids = lines(build(progress(), foods)).filter((l) => l.reason !== 'new').map((l) => l.foodId);
      expect(ids).not.toContain('plain-yoghurt');
      expect(ids).not.toContain('cottage-cheese');
    });

    it('should neither keep up nor stock a confirmed egg allergy', () => {
      const foods = [...base(), fromSeed('egg-yolk', 12, { status: 'confirmed_allergy',
        lastTriedAt: Timestamp.fromDate(subDays(NOW, 10)), usageCount: 9 })];
      const ids = lines(build(progress(), foods)).filter((l) => l.reason !== 'new').map((l) => l.foodId);
      expect(ids).not.toContain('egg-yolk');
    });

    it('should not stock a food sharing the allergen of a watched food', () => {
      const foods = [...base(),
        fromSeed('plain-yoghurt', 20, { status: 'watch', usageCount: 50 }),
        fromSeed('cottage-cheese', 20, { status: 'safe', usageCount: 10 })];
      const ids = lines(build(progress(), foods)).filter((l) => l.reason === 'staple').map((l) => l.foodId);
      expect(ids).not.toContain('plain-yoghurt');
      expect(ids).not.toContain('cottage-cheese');
    });

    it('should not keep up an allergen with a food that carries another flagged allergen', () => {
      const foods = [...base(), fromSeed('silken-tofu', 20, { status: 'confirmed_allergy', usageCount: 1 }),
        fromSeed('egg-yolk', 12, { allergens: ['egg', 'soy'], lastTriedAt: Timestamp.fromDate(subDays(NOW, 10)), usageCount: 9 })];
      const ids = lines(build(progress(), foods)).filter((l) => l.reason !== 'new').map((l) => l.foodId);
      expect(ids).not.toContain('egg-yolk');
    });

    it('should list a new grain at first-taste grams when every familiar grain is flagged', () => {
      const foods = [fromSeed('okayu-5x', 40, { status: 'suspected' }), fromSeed('okayu-7x', 40, { status: 'suspected' }),
        fromSeed('okayu-8x', 40, { status: 'suspected' }), fromSeed('carrot', 30)];
      const grain = build(progress(), foods)?.grain ?? [];
      expect(grain.filter((l) => l.reason === 'staple')).toEqual([]);
      const fresh = grain.filter((l) => l.reason === 'new');
      expect(fresh.length).toBeGreaterThan(0);
      for (const l of fresh) expect(l.grams).toBe(20); // FIRST_TASTE_GRAMS rounded up to 10 g
    });

    it('should not plan a new egg after a watched egg yolk', () => {
      const foods = [...base(), fromSeed('egg-yolk', 12, { status: 'watch' })];
      expect(lines(build(progress(), foods)).map((l) => l.foodId)).not.toContain('egg-whole-boiled');
    });

    it('should not stock a watched food', () => {
      const foods = [...base(), fromSeed('cod', 15, { status: 'watch', usageCount: 50 })];
      const ids = lines(build(progress(), foods)).filter((l) => l.reason === 'staple').map((l) => l.foodId);
      expect(ids).not.toContain('cod');
    });
  });
});

describe('servingGrams', () => {
  const serving = (id: string, stage: 1 | 2 | 3 | 4) => {
    const s = FOOD_SEED.find((f) => f.id === id);
    if (!s) throw new Error(id);
    return servingGrams(s, stage);
  };

  it('should serve a pinch food as one teaspoon', () => {
    expect(serving('aonori-dried', 3)).toBe(1);
  });

  it('should serve ground sesame as a teaspoon, not a fish portion', () => {
    expect(serving('sesame-ground', 3)).toBe(3);
  });

  it('should serve liver as a meat portion', () => {
    expect(serving('pork-liver-boiled', 3)).toBe(15);
  });

  it('should serve natto as a tofu-row portion', () => {
    expect(serving('natto', 3)).toBe(45);
  });

  it('should serve a vegetable as a veg portion', () => {
    expect(serving('komatsuna-boiled', 2)).toBe(30);
  });

  it('should serve egg yolk as a share of an egg', () => {
    expect(serving('egg-yolk', 3)).toBeCloseTo(0.5 * 18.6, 6);
  });
});

describe('servingGrams eggs and egg-containing products', () => {
  const seed = (id: string) => {
    const s = FOOD_SEED.find((f) => f.id === id);
    if (!s) throw new Error(id);
    return s;
  };

  it('should serve egg yolk by the teaspoon at stage 1, when egg is not yet portioned', () => {
    expect(servingGrams(seed('egg-yolk'), 1)).toBe(seed('egg-yolk').gramsPerTsp);
  });

  it('should serve a quail egg as a share of a chicken egg, not of a quail egg', () => {
    expect(servingGrams(seed('quail-egg-boiled'), 3)).toBeCloseTo(0.5 * (seed('egg-whole-boiled').gramsPerPiece ?? 0), 6);
  });

  it('should serve kamaboko as fish, not egg', () => {
    expect(servingGrams(seed('kamaboko'), 3)).toBe(15);
  });

  it('should not count kamaboko as an egg on the shopping list', () => {
    const list = build(progress(), [fromSeed('okayu-5x', 40), fromSeed('kamaboko', 5)]);
    expect(list?.protein.find((l) => l.foodId === 'kamaboko')?.eggs).toBeUndefined();
  });
});
