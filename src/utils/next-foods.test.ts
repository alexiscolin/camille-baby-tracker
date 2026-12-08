import { describe, it, expect } from 'vitest';
import { Timestamp } from 'firebase/firestore';
import { subDays } from 'date-fns';
import {
  rankNextFoods, getAllergenStatus, getPace, dailyMilkExposure, dailyMilkCredit, dailyMilkName,
} from './next-foods';
import type { NextFoodCandidate } from './next-foods';
import type { WeaningProgress } from './weaning-progress';
import { FOOD_SEED } from '../data/food-seed';
import { referenceFor } from '../data/nutrient-reference';
import type { Food, SeedFood } from '../types/food';

const NOW = new Date('2026-09-15T09:00:00');
const ts = (d: Date) => Timestamp.fromDate(d);

const food = (over: Partial<Food>): Food => ({
  id: 'x', name: 'X', group: 'vegetable', allergens: [], gramsPerTsp: 5,
  minStage: 1, status: 'safe', usageCount: 1, exposureCount: 3,
  reactionEventIds: [], nutrientSource: 'seed', firstTriedAt: ts(subDays(NOW, 20)), ...over,
});

const fromSeed = (id: string, daysAgo: number, over: Partial<Food> = {}): Food => {
  const s = FOOD_SEED.find((f) => f.id === id);
  if (!s) throw new Error(id);
  return food({ id, name: s.name, group: s.group, allergens: [...s.allergens],
    minStage: s.minStage, firstTriedAt: ts(subDays(NOW, daysAgo)), ...over });
};

const seed = (over: Partial<SeedFood>): SeedFood => ({
  id: 's', name: 'S', nameJa: 'エス', group: 'vegetable', allergens: [], gramsPerTsp: 5,
  unit: 'tsp', minStage: 1, sourceRef: 'ref',
  nutrients: {
    energyKcal: 30, proteinG: 1, fatG: 0, carbsG: 6, fiberG: 1, sugarsG: 2,
    ironMg: 0, calciumMg: 10, zincMg: 0, sodiumMg: 1, potassiumMg: 100,
    vitaminAUgRae: 0, vitaminCMg: 5, vitaminDUg: 0, vitaminB12Ug: 0, folateUg: 10,
  },
  ...over,
});

const progress = (over: Partial<WeaningProgress> = {}): WeaningProgress => ({
  ageMonths: 8, ageStage: 2, startedAt: subDays(NOW, 40), daysSinceStart: 40,
  phase: 'proteins', stage: 2, mealsPerDay: 2, eczema: false, ...over,
});

const find = (list: NextFoodCandidate[], id: string) => {
  const c = list.find((x) => x.seed.id === id);
  if (!c) throw new Error(`${id} not ranked`);
  return c;
};

describe('rankNextFoods — the guide order', () => {
  // The bug the family reported: one week in, allergens were the top picks.
  it('should suggest no allergen to a 7-month-old one week into weaning', () => {
    const foods = [fromSeed('okayu-10x', 7), fromSeed('carrot', 1)];
    const p = progress({ ageMonths: 7, stage: 1, phase: 'vegetables', daysSinceStart: 7, mealsPerDay: 1 });
    const result = rankNextFoods({ seed: FOOD_SEED, foods, progress: p, now: NOW });
    const now = result.filter((c) => c.readiness === 'now');
    expect(now.length).toBeGreaterThan(0);
    const forbidden = ['egg', 'milk', 'wheat', 'soy', 'peanut', 'walnut', 'cashew', 'almond',
      'macadamia', 'pistachio', 'shrimp', 'crab', 'buckwheat'];
    for (const c of now) {
      expect(c.seed.allergens.filter((a) => forbidden.includes(a)), c.seed.id).toEqual([]);
    }
    expect(['vegetable', 'fruit']).toContain(now[0].seed.group);
  });

  it('should offer only porridge before weaning starts', () => {
    const p = progress({ ageMonths: 6, ageStage: 1, stage: 1, phase: 'porridge', startedAt: null, daysSinceStart: null, mealsPerDay: 1 });
    const now = rankNextFoods({ seed: FOOD_SEED, foods: [], progress: p, now: NOW })
      .filter((c) => c.readiness === 'now');
    expect(now.map((c) => c.seed.id)).toEqual(['okayu-10x']);
  });

  it('should explain when vegetables and proteins open', () => {
    const p = progress({ stage: 1, phase: 'porridge', daysSinceStart: 2, mealsPerDay: 1 });
    const result = rankNextFoods({ seed: FOOD_SEED, foods: [fromSeed('okayu-10x', 2)], progress: p, now: NOW });
    expect(find(result, 'carrot').reasons[0]).toMatch(/vegetables are in/i);
    expect(find(result, 'silken-tofu').reasons[0]).toMatch(/protein foods start/i);
  });

  it('should hold egg yolk until silken tofu or white fish is in, then push it', () => {
    const base = [fromSeed('okayu-10x', 20), fromSeed('carrot', 12)];
    const p = progress({ ageMonths: 6, ageStage: 1, stage: 1, phase: 'proteins', daysSinceStart: 20, mealsPerDay: 1 });
    const before = rankNextFoods({ seed: FOOD_SEED, foods: base, progress: p, now: NOW });
    expect(find(before, 'egg-yolk')).toMatchObject({ readiness: 'later' });
    expect(find(before, 'egg-yolk').reasons[0]).toMatch(/after silken tofu or white fish/i);

    const after = rankNextFoods({ seed: FOOD_SEED, foods: [...base, fromSeed('silken-tofu', 5)], progress: p, now: NOW });
    const yolk = find(after, 'egg-yolk');
    expect(yolk.readiness).toBe('now');
    expect(yolk.reasons.join(' ')).toMatch(/not to delay egg/i);
    expect(after.find((c) => c.readiness === 'now')?.seed.id).toBe('egg-yolk');
  });

  it('should keep white → red → blue-backed fish in order', () => {
    const foods = [fromSeed('okayu-5x', 40), fromSeed('carrot', 35), fromSeed('silken-tofu', 30)];
    const result = rankNextFoods({ seed: FOOD_SEED, foods, progress: progress({ stage: 3, ageStage: 3, ageMonths: 9 }), now: NOW });
    expect(find(result, 'salmon-boiled').reasons[0]).toMatch(/after white fish/i);
    const withCod = rankNextFoods({ seed: FOOD_SEED, foods: [...foods, fromSeed('cod', 10)], progress: progress({ stage: 3, ageStage: 3, ageMonths: 9 }), now: NOW });
    expect(find(withCod, 'salmon-boiled').readiness).toBe('now');
    expect(find(withCod, 'aji-boiled').reasons[0]).toMatch(/after red fish/i);
  });

  it('should wait for the entry food of an allergen', () => {
    const foods = [fromSeed('okayu-5x', 40), fromSeed('carrot', 35), fromSeed('cod', 30)];
    const result = rankNextFoods({ seed: FOOD_SEED, foods, progress: progress(), now: NOW });
    expect(find(result, 'natto').reasons[0]).toMatch(/after silken tofu/i);
  });

  it('should explain a stage that is not reached yet', () => {
    const result = rankNextFoods({ seed: FOOD_SEED, foods: [fromSeed('okayu-10x', 30)], progress: progress({ stage: 1, ageStage: 1, ageMonths: 6, phase: 'proteins' }), now: NOW });
    expect(find(result, 'okayu-5x').reasons[0]).toMatch(/stage 2/i);
  });
});

describe('rankNextFoods — allergen policy', () => {
  it('should route peanut and tree nuts to the paediatrician, never to now', () => {
    const result = rankNextFoods({ seed: FOOD_SEED, foods: [], progress: progress({ stage: 4, ageStage: 4, ageMonths: 14 }), now: NOW });
    for (const id of ['peanut-paste', 'walnut-ground', 'cashew-ground', 'soba-boiled']) {
      expect(find(result, id).readiness, id).toBe('doctor');
    }
    expect(find(result, 'peanut-paste').reasons[0]).toMatch(/paediatrician/i);
  });

  it('should say "not during weaning" for raw fish roe at 6 months, before any doctor routing', () => {
    const p = progress({ ageMonths: 6, ageStage: 1, stage: 1 });
    const ikura = find(rankNextFoods({ seed: FOOD_SEED, foods: [], progress: p, now: NOW }), 'ikura');
    expect(ikura.readiness).toBe('later');
    expect(ikura.reasons[0]).toMatch(/not during weaning/i);
    const older = progress({ ageMonths: 40, ageStage: 4, stage: 4 });
    expect(find(rankNextFoods({ seed: FOOD_SEED, foods: [], progress: older, now: NOW }), 'ikura').readiness).toBe('doctor');
  });

  it('should not claim egg is the only allergen not to delay', () => {
    const foods = [fromSeed('okayu-10x', 20), fromSeed('carrot', 12), fromSeed('silken-tofu', 5)];
    const p = progress({ ageMonths: 6, ageStage: 1, stage: 1, daysSinceStart: 20, mealsPerDay: 1 });
    const yolk = find(rankNextFoods({ seed: FOOD_SEED, foods, progress: p, now: NOW }), 'egg-yolk');
    expect(yolk.reasons.join(' ')).not.toMatch(/the one allergen/i);
  });

  it('should treat an allergen already introduced by the family as a normal food', () => {
    const foods = [fromSeed('peanut-paste', 30)];
    const result = rankNextFoods({ seed: [seed({ id: 'peanut-cookie', allergens: ['peanut'], minStage: 1 })], foods, progress: progress(), now: NOW });
    expect(result[0].readiness).not.toBe('doctor');
  });

  it('should send egg, milk and wheat to the doctor when the baby has eczema', () => {
    const foods = [fromSeed('okayu-10x', 20), fromSeed('carrot', 12), fromSeed('silken-tofu', 5)];
    const p = progress({ ageMonths: 6, ageStage: 1, stage: 1, daysSinceStart: 20, mealsPerDay: 1, eczema: true });
    const yolk = find(rankNextFoods({ seed: FOOD_SEED, foods, progress: p, now: NOW }), 'egg-yolk');
    expect(yolk.readiness).toBe('doctor');
    expect(yolk.reasons[0]).toMatch(/eczema/i);
  });

  it('should not pace yoghurt as a new allergen when daily milk already counts', () => {
    const foods = [fromSeed('okayu-5x', 40), fromSeed('silken-tofu', 30), fromSeed('egg-yolk', 1)];
    const yoghurt = find(rankNextFoods({ seed: FOOD_SEED, foods, progress: progress(), now: NOW, dailyMilk: true }), 'plain-yoghurt');
    expect(yoghurt.readiness).toBe('now');
    expect(yoghurt.reasons.join(' ')).not.toMatch(/between new allergens/i);
  });

  it('should not pace egg yolk behind a first yoghurt when daily milk counts', () => {
    const foods = [fromSeed('okayu-5x', 40), fromSeed('silken-tofu', 30), fromSeed('plain-yoghurt', 0)];
    const input = { seed: FOOD_SEED, foods, progress: progress(), now: NOW };
    expect(find(rankNextFoods({ ...input, dailyMilk: true }), 'egg-yolk').readiness).toBe('now');
    expect(find(rankNextFoods(input), 'egg-yolk').readiness).toBe('later');
  });

  it('should space new allergens and say from when', () => {
    const foods = [fromSeed('okayu-5x', 40), fromSeed('silken-tofu', 30), fromSeed('egg-yolk', 1)];
    const result = rankNextFoods({ seed: FOOD_SEED, foods, progress: progress(), now: NOW });
    const yoghurt = find(result, 'plain-yoghurt');
    expect(yoghurt.readiness).toBe('later');
    expect(yoghurt.reasons[0]).toMatch(/between new allergens/i);
  });

  it('should hold back a food sharing an allergen with a suspected food', () => {
    const result = rankNextFoods({ seed: [seed({ id: 'kiwi', allergens: ['kiwi'] })],
      foods: [food({ id: 'mango', name: 'Mango', status: 'suspected', allergens: ['kiwi'] })],
      progress: progress(), now: NOW });
    expect(result[0]).toMatchObject({ readiness: 'held', heldBy: { allergen: 'kiwi', foodName: 'Mango' } });
  });

  it('should hold back whole egg after a watched egg yolk', () => {
    const foods = [fromSeed('okayu-5x', 40), fromSeed('egg-yolk', 10, { status: 'watch' })];
    const result = rankNextFoods({ seed: FOOD_SEED, foods, progress: progress(), now: NOW });
    expect(find(result, 'egg-whole-boiled').readiness).toBe('held');
  });

  it('should ignore an allergen key retired from the labelling list', () => {
    const result = rankNextFoods({ seed: [seed({ id: 'daikon' })],
      foods: [food({ id: 'm', name: 'M', status: 'suspected', allergens: ['matsutake' as never] })],
      progress: progress(), now: NOW });
    expect(result[0].readiness).toBe('now');
  });
});

describe('rankNextFoods — ages, exclusions and order', () => {
  it('should never list unsuggested foods such as honey or water', () => {
    const ids = rankNextFoods({ seed: FOOD_SEED, foods: [], progress: progress({ stage: 4, ageStage: 4, ageMonths: 15 }), now: NOW })
      .map((c) => c.seed.id);
    expect(ids).not.toContain('honey');
    expect(ids).not.toContain('water');
  });

  it('should put squid off until after weaning', () => {
    const result = rankNextFoods({ seed: FOOD_SEED, foods: [], progress: progress({ stage: 4, ageStage: 4, ageMonths: 15 }), now: NOW });
    expect(find(result, 'squid-boiled')).toMatchObject({ readiness: 'later' });
    expect(find(result, 'squid-boiled').reasons[0]).toMatch(/not during weaning/i);
  });

  it('should exclude foods already in the catalog', () => {
    const result = rankNextFoods({ seed: [seed({ id: 'carrot' }), seed({ id: 'daikon' })],
      foods: [food({ id: 'carrot' })], progress: progress(), now: NOW });
    expect(result.map((c) => c.seed.id)).toEqual(['daikon']);
  });

  it('should order now, later, doctor, held', () => {
    const order = { now: 0, later: 1, doctor: 2, held: 3 };
    const result = rankNextFoods({ seed: FOOD_SEED, foods: [fromSeed('okayu-10x', 10)], progress: progress({ stage: 1, phase: 'vegetables' }), now: NOW });
    const ranks = result.map((c) => order[c.readiness]);
    expect([...ranks].sort((a, b) => a - b)).toEqual(ranks);
  });

  it('should not let seaweed, oils or sesame paste crowd out fish and egg', () => {
    const foods = [fromSeed('okayu-10x', 45), fromSeed('carrot', 38), fromSeed('kabocha', 35),
      fromSeed('silken-tofu', 30), fromSeed('cod', 25), fromSeed('egg-yolk', 20), fromSeed('banana', 16)];
    const top = rankNextFoods({ seed: FOOD_SEED, foods, progress: progress(), now: NOW })
      .filter((c) => c.readiness === 'now').slice(0, 5);
    for (const c of top) expect(['fat', 'other'], c.seed.id).not.toContain(c.seed.group);
  });

  it('should nudge iron-rich foods from 6 months without claiming a deficit', () => {
    const result = rankNextFoods({ seed: [
      seed({ id: 'daikon' }),
      seed({ id: 'komatsuna', nutrients: { ...seed({}).nutrients, ironMg: 2.1 } }),
    ], foods: [food({ id: 'carrot' })], progress: progress(), now: NOW });
    expect(result[0].seed.id).toBe('komatsuna');
    expect(result[0].reasons.join(' ')).toMatch(/rich in iron/i);
    expect(result[0].reasons.join(' ')).not.toMatch(/running low/i);
  });

  it('should alternate groups among tied candidates', () => {
    const result = rankNextFoods({ seed: [
      seed({ id: 'a1', group: 'vegetable' }), seed({ id: 'a2', group: 'vegetable' }),
      seed({ id: 'b1', group: 'fruit' }), seed({ id: 'b2', group: 'fruit' }),
    ], foods: [food({ id: 'v', group: 'vegetable' }), food({ id: 'f', group: 'fruit' })], progress: progress(), now: NOW });
    expect(result.map((c) => c.seed.group)).toEqual(['vegetable', 'fruit', 'vegetable', 'fruit']);
  });

  it('should carry the seed note', () => {
    const result = rankNextFoods({ seed: FOOD_SEED, foods: [fromSeed('okayu-10x', 10)], progress: progress({ stage: 1, phase: 'vegetables' }), now: NOW });
    expect(find(result, 'apple').seed.note).toMatch(/cook/i);
  });
});

describe('getPace', () => {
  it('should not pace fruit on the recommended labelling list', () => {
    const pace = getPace([food({ name: 'Banana', allergens: ['banana'], firstTriedAt: ts(NOW) })], NOW);
    expect(pace.allergensOpenFrom).toBeNull();
  });

  it('should report a food first tried today', () => {
    const pace = getPace([food({ name: 'Carrot', firstTriedAt: ts(NOW) })], NOW);
    expect(pace.newToday?.name).toBe('Carrot');
  });

  it('should open the next allergen three calendar days after the last', () => {
    const pace = getPace([food({ name: 'Egg yolk', allergens: ['egg'], firstTriedAt: ts(new Date('2026-09-14T18:00:00')) })], NOW);
    expect(pace.lastAllergen?.name).toBe('Egg yolk');
    expect(pace.allergensOpenFrom?.toDateString()).toBe(new Date('2026-09-17T00:00:00').toDateString());
  });

  it('should leave allergens open when the last one is old enough', () => {
    const pace = getPace([food({ allergens: ['egg'], firstTriedAt: ts(subDays(NOW, 3)) })], NOW);
    expect(pace.allergensOpenFrom).toBeNull();
  });

  it('should count an allergen as new only on its first food', () => {
    const pace = getPace([
      food({ id: 'y', allergens: ['egg'], firstTriedAt: ts(subDays(NOW, 10)) }),
      food({ id: 'w', allergens: ['egg'], firstTriedAt: ts(subDays(NOW, 1)) }),
    ], NOW);
    expect(pace.allergensOpenFrom).toBeNull();
  });
});

describe('getAllergenStatus', () => {
  it('should return one row per allergen, all 29', () => {
    expect(getAllergenStatus([], NOW)).toHaveLength(29);
  });

  it('should flag maintenance just past 7 days, not at 7', () => {
    const at = (d: Date) => [food({ allergens: ['egg'], firstTriedAt: ts(subDays(NOW, 30)), lastTriedAt: ts(d) })];
    const egg = (d: Date) => getAllergenStatus(at(d), NOW).find((a) => a.allergen === 'egg');
    expect(egg(subDays(NOW, 7))?.needsMaintenance).toBe(false);
    expect(egg(new Date(subDays(NOW, 7).getTime() - 1000))?.needsMaintenance).toBe(true);
  });

  it('should not ask to keep up an allergen that is flagged', () => {
    const egg = (status: Food['status']) => getAllergenStatus([food({ allergens: ['egg'], status,
      firstTriedAt: ts(subDays(NOW, 30)), lastTriedAt: ts(subDays(NOW, 10)) })], NOW)
      .find((a) => a.allergen === 'egg');
    expect(egg('confirmed_allergy')?.needsMaintenance).toBe(false);
    expect(egg('untried')?.needsMaintenance).toBe(true);
  });

  it('should only ask to keep up the major allergens, not fruit on the recommended list', () => {
    const lapsed = (allergen: 'apple' | 'egg') => food({ allergens: [allergen],
      firstTriedAt: ts(subDays(NOW, 30)), lastTriedAt: ts(subDays(NOW, 20)) });
    const status = getAllergenStatus([lapsed('apple'), lapsed('egg')], NOW);
    expect(status.find((a) => a.allergen === 'apple')?.needsMaintenance).toBe(false);
    expect(status.find((a) => a.allergen === 'egg')?.needsMaintenance).toBe(true);
  });

  it('should turn an allergen clear after three uneventful meals, though nothing stored the status', () => {
    const egg = (counts: number[]) => getAllergenStatus(
      counts.map((n, i) => food({ id: `egg-${i}`, allergens: ['egg'], status: 'untried', exposureCount: n })),
      NOW,
    ).find((a) => a.allergen === 'egg')?.status;
    expect(egg([2])).toBe('untried');
    expect(egg([2, 1])).toBe('safe');
  });

  it('should keep a suspicion over any number of clean meals', () => {
    const status = getAllergenStatus([
      food({ id: 'a', allergens: ['egg'], status: 'untried', exposureCount: 5 }),
      food({ id: 'b', allergens: ['egg'], status: 'suspected', exposureCount: 1 }),
    ], NOW).find((a) => a.allergen === 'egg')?.status;
    expect(status).toBe('suspected');
  });

  it('should not flag maintenance for an allergen never introduced', () => {
    expect(getAllergenStatus([], NOW).find((a) => a.allergen === 'egg')?.needsMaintenance).toBe(false);
  });
});

describe('dailyMilkExposure', () => {
  it('should count formula, mixed and cow milk only', () => {
    expect(dailyMilkExposure('formula')).toBe(true);
    expect(dailyMilkExposure('mixed')).toBe(true);
    expect(dailyMilkExposure('cow')).toBe(true);
    expect(dailyMilkExposure('breast')).toBe(false);
    expect(dailyMilkExposure('none')).toBe(false);
  });
});

describe('dailyMilkName', () => {
  it('should call formula and mixed feeding formula, and cow milk cow\'s milk', () => {
    expect(dailyMilkName('formula')).toBe('formula');
    expect(dailyMilkName('mixed')).toBe('formula');
    expect(dailyMilkName('cow')).toBe("cow's milk");
  });
});

describe('dailyMilkCredit', () => {
  const yoghurt = (status: Food['status']) => fromSeed('plain-yoghurt', 30, { status });

  it('should credit a formula-fed baby with no flag and no eczema', () => {
    expect(dailyMilkCredit('formula', false, [yoghurt('safe')])).toBe(true);
    expect(dailyMilkCredit('cow', false, [])).toBe(true);
  });

  it('should not credit breast milk', () => {
    expect(dailyMilkCredit('breast', false, [])).toBe(false);
  });

  it('should not credit when milk is flagged', () => {
    for (const status of ['watch', 'suspected', 'confirmed_allergy', 'avoid'] as const) {
      expect(dailyMilkCredit('formula', false, [yoghurt(status)]), status).toBe(false);
    }
  });

  it('should not credit with eczema', () => {
    expect(dailyMilkCredit('formula', true, [])).toBe(false);
  });
});

describe('getPace — daily milk', () => {
  it('should not make a first yoghurt the last new allergen', () => {
    const foods = [fromSeed('plain-yoghurt', 0)];
    expect(getPace(foods, NOW).lastAllergen?.name).toBeTruthy();
    expect(getPace(foods, NOW, true).lastAllergen).toBeNull();
    expect(getPace(foods, NOW, true).allergensOpenFrom).toBeNull();
  });
});

describe('getAllergenStatus — daily milk', () => {
  const milk = (foods: Food[], dailyMilk: boolean) =>
    getAllergenStatus(foods, NOW, dailyMilk).find((a) => a.allergen === 'milk');
  const yoghurt = (over: Partial<Food> = {}) => fromSeed('plain-yoghurt', 30, { lastTriedAt: ts(subDays(NOW, 8)), ...over });

  it('should not call milk lapsed when it is drunk daily', () => {
    const on = milk([yoghurt()], true);
    expect(on?.needsMaintenance).toBe(false);
    expect(on?.viaMilk).toBe(true);
    expect(on?.lastTriedAt?.getTime()).toBe(NOW.getTime());
    expect(milk([yoghurt()], false)?.needsMaintenance).toBe(true);
  });

  it('should introduce milk with no dairy food logged', () => {
    const on = milk([], true);
    expect(on?.introduced).toBe(true);
    expect(on?.firstTriedAt).toBeUndefined();
  });

  it('should keep a flag on the allergen', () => {
    expect(milk([yoghurt({ status: 'suspected' })], true)?.status).toBe('suspected');
  });
});

describe('rankNextFoods — upper limits', () => {
  // Liver is a stage 3 food, and it sits behind the sasami rung of the meat
  // ladder, so both have to be true before it can be offered at all.
  const reference = referenceFor(10, 'female');
  const foods = [fromSeed('okayu-10x', 70), fromSeed('carrot', 60), fromSeed('chicken-sasami-boiled', 50)];
  const p = progress({
    ageMonths: 10, ageStage: 3, stage: 3, mealsPerDay: 3,
    startedAt: subDays(NOW, 70), daysSinceStart: 70,
  });
  const rank = (over: Partial<Parameters<typeof rankNextFoods>[0]> = {}) =>
    rankNextFoods({ seed: FOOD_SEED, foods, progress: p, now: NOW, ...over });

  it('should warn that a normal serving of liver passes the vitamin A limit', () => {
    // 14 000 ugRAE per 100 g against a 600 ugRAE daily limit: 4 g reaches it.
    const liver = find(rank({ reference }), 'chicken-liver-boiled');
    expect(liver.reasons.some((r) => /vitamin a/i.test(r))).toBe(true);
  });

  it('should still offer liver rather than hiding it', () => {
    expect(find(rank({ reference }), 'chicken-liver-boiled').readiness).toBe('now');
  });

  it('should stop pushing a food it has just warned about', () => {
    const warned = find(rank({ reference }), 'chicken-liver-boiled');
    const unwarned = find(rank(), 'chicken-liver-boiled');
    expect(warned.score).toBeLessThan(unwarned.score);
  });

  it('should leave a food that cannot pass a limit unwarned', () => {
    const carrotish = find(rank({ reference }), 'kabocha');
    expect(carrotish.reasons.some((r) => /limit/i.test(r))).toBe(false);
  });

  it('should say nothing about limits when no reference is given', () => {
    expect(find(rank(), 'chicken-liver-boiled').reasons.some((r) => /limit/i.test(r))).toBe(false);
  });
});

describe('rankNextFoods — measured gaps', () => {
  const reference = referenceFor(8, 'female');
  const base = seed({}).nutrients;
  const ironRich = seed({ id: 'iron-rich', nutrients: { ...base, ironMg: 9 } });
  const ironTrace = seed({ id: 'iron-trace', nutrients: { ...base, ironMg: 0.02 } });
  const rank = (over: Partial<Parameters<typeof rankNextFoods>[0]> = {}) =>
    rankNextFoods({
      seed: [ironRich, ironTrace], foods: [fromSeed('okayu-10x', 40)],
      progress: progress(), now: NOW, ...over,
    });

  it('should lift a food that supplies what the week was short of', () => {
    const lifted = find(rank({ reference, gaps: ['ironMg'] }), 'iron-rich');
    expect(lifted.score).toBeGreaterThan(find(rank({ reference }), 'iron-rich').score);
  });

  it('should say which gap it is answering', () => {
    const lifted = find(rank({ reference, gaps: ['ironMg'] }), 'iron-rich');
    expect(lifted.reasons.some((r) => /short of iron/i.test(r))).toBe(true);
  });

  it('should not lift a food carrying only a trace of it', () => {
    const traced = find(rank({ reference, gaps: ['ironMg'] }), 'iron-trace');
    expect(traced.score).toBe(find(rank({ reference }), 'iron-trace').score);
  });

  it('should change nothing when the week was short of nothing', () => {
    expect(rank({ reference, gaps: [] })).toEqual(rank({ reference }));
  });
});
