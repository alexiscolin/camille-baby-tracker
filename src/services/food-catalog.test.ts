import { describe, it, expect, expectTypeOf, vi, beforeEach } from 'vitest';
import { foodFromSeed, isValidFoodData, subscribeToFoods, updateFood, updateOwnFields, upsertFood } from './food-catalog';
import { FOOD_SEED } from '../data/food-seed';
import { mealNutrients } from '../utils/meal-nutrition';
import type { Food, SeedFood } from '../types/food';

const setDoc = vi.fn();
const onSnapshot = vi.fn();
const updateDoc = vi.fn();

vi.mock('firebase/firestore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('firebase/firestore')>();
  return {
    ...actual,
    collection: vi.fn(() => ({})),
    doc: vi.fn(() => ({})),
    setDoc: (...args: unknown[]) => setDoc(...args),
    updateDoc: (...args: unknown[]) => updateDoc(...args),
    onSnapshot: (...args: unknown[]) => onSnapshot(...args),
  };
});

vi.mock('./firebase', () => ({ db: {} }));

const seed: SeedFood = {
  id: 'kabocha',
  name: 'Kabocha squash',
  nameJa: 'かぼちゃ',
  group: 'vegetable',
  allergens: [],
  gramsPerTsp: 5,
  unit: 'tsp',
  minStage: 1,
  sourceRef: 'pumpkin, western, boiled',
  nutrients: {
    energyKcal: 60, proteinG: 1.6, fatG: 0.3, carbsG: 12.2, fiberG: 3.6,
    sugarsG: 4.1, ironMg: 0.5, calciumMg: 14, zincMg: 0.3, sodiumMg: 1,
    potassiumMg: 430, vitaminAUgRae: 330, vitaminCMg: 32, vitaminDUg: 0,
    vitaminB12Ug: 0, folateUg: 38,
  },
};

describe('foodFromSeed', () => {
  it('should carry the seed data across', () => {
    const food = foodFromSeed(seed);
    expect(food.id).toBe('kabocha');
    expect(food.name).toBe('Kabocha squash');
    expect(food.group).toBe('vegetable');
    expect(food.minStage).toBe(1);
    expect(food.nutrients).toEqual(seed.nutrients);
    expect(food.sourceRef).toBe(seed.sourceRef);
  });

  it('should start untried with no exposures', () => {
    const food = foodFromSeed(seed);
    expect(food.status).toBe('untried');
    expect(food.usageCount).toBe(0);
    expect(food.exposureCount).toBe(0);
    expect(food.reactionEventIds).toEqual([]);
  });

  it('should mark the nutrient source as seed', () => {
    expect(foodFromSeed(seed).nutrientSource).toBe('seed');
  });

  // The natural unit and piece weight live in the committed seed and are joined on read: a stored
  // copy would freeze them, and a corrected piece weight would never reach a family's catalog.
  it('should leave the natural unit and the piece weight out', () => {
    const food = foodFromSeed({ ...seed, id: 'yasai-haihain', unit: 'piece', gramsPerPiece: 1.7 });
    expect(food).not.toHaveProperty('unit');
    expect(food).not.toHaveProperty('gramsPerPiece');
  });
});

describe('upsertFood', () => {
  it('should never write the natural unit or the piece weight, even of a food read with them joined', async () => {
    setDoc.mockReset();
    const joined: Food = { ...(foodFromSeed(seed) as Food), id: 'yasai-haihain', unit: 'piece', gramsPerPiece: 1.7, pieceName: { one: 'senbei', other: 'senbei' }, nameJa: '野菜ハイハイン' };

    await upsertFood('fam-1', joined);

    const written = setDoc.mock.calls[0][1] as Record<string, unknown>;
    expect(written).not.toHaveProperty('unit');
    expect(written).not.toHaveProperty('gramsPerPiece');
    expect(written).not.toHaveProperty('nameJa');
    expect(written).not.toHaveProperty('pieceName');
    expect(written).toMatchObject({ name: seed.name, gramsPerTsp: seed.gramsPerTsp });
    expect(joined).toMatchObject({ unit: 'piece', gramsPerPiece: 1.7 });
  });
});

describe('upsertFood for a family product', () => {
  it('should write its own unit, piece weight and Japanese name: it has no seed row to take them from', async () => {
    setDoc.mockReset();
    const product: Food = {
      ...(foodFromSeed({ ...seed, id: 'senbei-apple', name: 'Rice cracker, apple' }) as Food),
      nutrientSource: 'manual', unit: 'piece', gramsPerPiece: 1.7, nameJa: 'りんごハイハイン',
    };

    await upsertFood('fam-1', product);

    expect(setDoc.mock.calls[0][1]).toMatchObject({ unit: 'piece', gramsPerPiece: 1.7, nameJa: 'りんごハイハイン' });
  });
});

describe('updateFood', () => {
  it('should not take the natural unit or the piece weight', () => {
    expectTypeOf<Parameters<typeof updateFood>[2]>().not.toHaveProperty('unit');
    expectTypeOf<Parameters<typeof updateFood>[2]>().not.toHaveProperty('gramsPerPiece');
  });
});

describe('updateOwnFields', () => {
  beforeEach(() => updateDoc.mockReset());

  it('should write a piece noun with the own fields', async () => {
    const pieceName = { one: 'biscuit', other: 'biscuits' };
    await updateOwnFields('fam-1', 'oat-biscuit', { unit: 'piece', pieceName });
    expect(updateDoc).toHaveBeenCalledWith(expect.anything(), { unit: 'piece', pieceName });
  });

  it('should write the unit and the weight of a family food', async () => {
    await updateOwnFields('fam-1', 'oat-biscuit', { unit: 'piece', gramsPerPiece: 6 });
    expect(updateDoc).toHaveBeenCalledWith(expect.anything(), { unit: 'piece', gramsPerPiece: 6 });
  });

  it('should make no write for a seed food', async () => {
    await updateOwnFields('fam-1', 'egg-whole-boiled', { unit: 'piece', gramsPerPiece: 6 });
    expect(updateDoc).not.toHaveBeenCalled();
  });

  it('should make no write for empty fields', async () => {
    await updateOwnFields('fam-1', 'oat-biscuit', {});
    expect(updateDoc).not.toHaveBeenCalled();
  });
});

describe('subscribeToFoods', () => {
  const stored = (seedFood: SeedFood, over: Partial<Food> = {}) => {
    const { id, ...data } = { ...foodFromSeed(seedFood), ...over };
    return { id, data: () => data };
  };
  const seedRow = (id: string) => FOOD_SEED.find((s) => s.id === id)!;

  /** The foods the listener hands on for one snapshot of the given documents. */
  function read(docs: ReturnType<typeof stored>[]): Food[] {
    onSnapshot.mockReset();
    const callback = vi.fn();
    subscribeToFoods('fam-1', callback);
    const onNext = onSnapshot.mock.calls[0][2] as (snapshot: unknown) => void;
    onNext({ docs, metadata: { fromCache: false, hasPendingWrites: false } });
    return callback.mock.calls[0][0].foods as Food[];
  }

  beforeEach(() => onSnapshot.mockReset());

  it('should join the natural unit and the piece weight from the seed by id', () => {
    const [haihain] = read([stored(seedRow('yasai-haihain'))]);
    expect(haihain.unit).toBe('piece');
    expect(haihain.gramsPerPiece).toBe(seedRow('yasai-haihain').gramsPerPiece);
  });

  // The seed is the single source: a copy stored by an older or buggy write is ignored.
  it('should take the unit, piece weight and Japanese name of a seed food from the seed only, never from a stored copy', () => {
    const [haihain, okayu] = read([
      stored(seedRow('yasai-haihain'), { gramsPerPiece: 30, nameJa: 'べつ' }),
      stored(seedRow('okayu-7x'), { unit: 'ml', gramsPerPiece: 99 }),
    ]);
    expect(haihain.gramsPerPiece).toBe(seedRow('yasai-haihain').gramsPerPiece);
    expect(haihain).not.toHaveProperty('nameJa');
    expect(okayu).toHaveProperty('unit', 'tsp');
    expect(okayu).not.toHaveProperty('gramsPerPiece');
  });

  it('should keep a family food\'s own unit, piece weight and Japanese name', () => {
    const [product] = read([stored({ ...seed, id: 'senbei-apple', name: 'Rice cracker, apple' },
      { nutrientSource: 'manual', unit: 'piece', gramsPerPiece: 1.7, nameJa: 'りんごハイハイン' })]);
    expect(product).toMatchObject({ unit: 'piece', gramsPerPiece: 1.7, nameJa: 'りんごハイハイン' });
  });

  // The rules do not check these fields: a value no app writes must not weigh a meal.
  it.each([
    ['a unit that is not tsp, piece or ml', { unit: 'cup' }],
    ['a piece weight out of 0.01-200 g', { unit: 'piece', gramsPerPiece: 500 }],
    ['a piece weight under 0.01 g', { unit: 'piece', gramsPerPiece: 0.005 }],
    ['a piece weight that is not a number', { unit: 'piece', gramsPerPiece: '2' }],
    ['a Japanese name that is not text', { nameJa: 7 }],
  ])('should drop %s from a family food', (_name, over) => {
    const [product] = read([stored({ ...seed, id: 'senbei-apple', name: 'Rice cracker, apple' },
      { nutrientSource: 'manual', ...(over as Partial<Food>) })]);
    const key = Object.keys(over).at(-1)!;
    expect(product).not.toHaveProperty(key);
  });

  it('should keep the piece noun of a family food counted in pieces', () => {
    const [product] = read([stored({ ...seed, id: 'oat-biscuit', name: 'Oat biscuit' },
      { nutrientSource: 'manual', unit: 'piece', pieceName: { one: 'biscuit', other: 'biscuits' } })]);
    expect(product.pieceName).toEqual({ one: 'biscuit', other: 'biscuits' });
  });

  it.each([
    ['a tsp food', { unit: 'tsp', pieceName: { one: 'biscuit', other: 'biscuits' } }],
    ['a food with no unit', { pieceName: { one: 'biscuit', other: 'biscuits' } }],
    ['an empty noun', { unit: 'piece', pieceName: { one: '', other: 'biscuits' } }],
    ['a noun over 30 characters', { unit: 'piece', pieceName: { one: 'a'.repeat(31), other: 'biscuits' } }],
    ['a noun that is not text', { unit: 'piece', pieceName: { one: 1, other: 'biscuits' } }],
    ['a noun that is not an object', { unit: 'piece', pieceName: 'biscuit' }],
  ])('should drop the piece noun of %s', (_name, over) => {
    const [product] = read([stored({ ...seed, id: 'oat-biscuit', name: 'Oat biscuit' },
      { nutrientSource: 'manual', ...(over as Partial<Food>) })]);
    expect(product).not.toHaveProperty('pieceName');
  });

  it('should keep the piece weight of a tiny piece, such as a bolo', () => {
    const [bolo] = read([stored({ ...seed, id: 'bolo-x', name: 'Bolo' }, { nutrientSource: 'manual', unit: 'piece', gramsPerPiece: 0.088 })]);
    expect(bolo).toMatchObject({ unit: 'piece', gramsPerPiece: 0.088 });
  });

  it('should keep a family food counted in pieces before its weight is known', () => {
    const [product] = read([stored({ ...seed, id: 'oat-biscuit', name: 'Oat biscuit' }, { nutrientSource: 'manual', unit: 'piece' })]);
    expect(product).toMatchObject({ unit: 'piece' });
    expect(product).not.toHaveProperty('gramsPerPiece');
  });

  it('should keep the piece unit but drop a piece weight out of bounds', () => {
    const [product] = read([stored({ ...seed, id: 'oat-biscuit', name: 'Oat biscuit' },
      { nutrientSource: 'manual', unit: 'piece', gramsPerPiece: 500 })]);
    expect(product).toMatchObject({ unit: 'piece' });
    expect(product).not.toHaveProperty('gramsPerPiece');
  });

  it('should keep a family food that is spooned', () => {
    const [product] = read([stored({ ...seed, id: 'oat-biscuit', name: 'Oat biscuit' }, { nutrientSource: 'manual', unit: 'tsp' })]);
    expect(product).toMatchObject({ unit: 'tsp' });
  });

  // The rules do not check a family food's nutrients: a broken value must not reach a chart as NaN.
  it.each([
    ['a value that is not a number', { ironMg: '20' }],
    ['a negative value', { ironMg: -1 }],
    ['a value that is not finite', { ironMg: Infinity }],
    ['a missing value', { ironMg: undefined }],
  ])('should drop the nutrients of a family food with %s', (_name, over) => {
    const nutrients = { ...seed.nutrients, ...over } as unknown as Food['nutrients'];
    const [product] = read([stored({ ...seed, id: 'senbei-apple', name: 'Rice cracker, apple' }, { nutrientSource: 'manual', nutrients })]);
    expect(product).not.toHaveProperty('nutrients');
  });

  it('should keep the nutrients of a family food read from its label', () => {
    const [product] = read([stored({ ...seed, id: 'senbei-apple', name: 'Rice cracker, apple' }, { nutrientSource: 'manual' })]);
    expect(product.nutrients).toEqual(seed.nutrients);
  });

  it('should leave a custom food without a unit or a piece weight', () => {
    const [crepe] = read([stored({ ...seed, id: 'home-crepe', name: 'Home crepe' }, { nutrientSource: 'manual' })]);
    expect(crepe).not.toHaveProperty('unit');
    expect(crepe).not.toHaveProperty('gramsPerPiece');
  });

  describe('seed corrections', () => {
    it('should take the group and the nutrients from the seed for a seed food', () => {
      const sesame = seedRow('sesame-paste');
      const [food] = read([
        stored(sesame, { group: 'other', nutrients: { ...sesame.nutrients, ironMg: 0 } }),
      ]);
      expect(food.group).toBe(sesame.group);
      expect(food.nutrients).toEqual(sesame.nutrients);
    });

    it('should return the union of stored and seed allergens, stored first', () => {
      const milk = { ...seedRow('milk-whole'), allergens: ['milk' as const] };
      expect(milk.allergens).toEqual(['milk']);
      const [food] = read([stored(seedRow('milk-whole'), { allergens: ['egg'] })]);
      expect(food.allergens).toEqual(['egg', ...seedRow('milk-whole').allergens]);
      expect(food.allergens).toEqual(['egg', 'milk']);
    });

    it('should take gramsPerTsp and minStage from the seed', () => {
      const sesame = seedRow('sesame-paste');
      const [food] = read([stored(sesame, { gramsPerTsp: 99, minStage: 4 })]);
      expect(food.gramsPerTsp).toBe(sesame.gramsPerTsp);
      expect(food.minStage).toBe(sesame.minStage);
    });

    it('should keep the stored nutrients, group and allergens of a manual food with a seed id', () => {
      const sesame = seedRow('sesame-paste');
      const nutrients = { ...sesame.nutrients, ironMg: 0 };
      const [food] = read([
        stored(sesame, { name: 'Home mix', nutrientSource: 'manual', group: 'other', nutrients, allergens: ['egg'], gramsPerTsp: 99 }),
      ]);
      expect(food.group).toBe('other');
      expect(food.nutrients).toEqual(nutrients);
      expect(food.allergens).toEqual(['egg']);
      expect(food.gramsPerTsp).toBe(99);
    });

    it('should leave a food with no seed row unchanged', () => {
      const [food] = read([stored({ ...seed, id: 'home-soup', name: 'Home soup' }, { group: 'other', allergens: ['egg'] })]);
      expect(food.group).toBe('other');
      expect(food.allergens).toEqual(['egg']);
      expect(food.nutrients).toEqual(seed.nutrients);
    });
  });

  // Nutrition is computed on read, so a meal logged before the piece weights existed is corrected:
  // one baby senbei used to count as 30 g, 17 times its iron.
  it('should weigh a past meal that logged 1 piece of yasai-haihain at its real weight', () => {
    const [haihain] = read([stored(seedRow('yasai-haihain'), { usageCount: 3, exposureCount: 3 })]);
    const pastMeal = [{ foodId: 'yasai-haihain', name: 'Haihain', quantity: 1, unit: 'piece' as const }];

    const iron = mealNutrients(pastMeal, new Map([[haihain.id, haihain]])).ironMg;

    const grams = seedRow('yasai-haihain').gramsPerPiece!;
    expect(grams).toBeLessThan(2);
    expect(iron).toBeCloseTo((haihain.nutrients!.ironMg * grams) / 100, 5);
    expect(iron).toBeLessThan(0.5);
  });
});

describe('isValidFoodData', () => {
  const valid = {
    name: 'Tofu', group: 'protein', allergens: ['soy'], gramsPerTsp: 5,
    minStage: 2, status: 'untried', usageCount: 0, exposureCount: 0,
    reactionEventIds: [], nutrientSource: 'seed',
  };

  it('should accept a well-formed document', () => {
    expect(isValidFoodData(valid)).toBe(true);
  });

  it('should reject a missing name', () => {
    expect(isValidFoodData({ ...valid, name: '' })).toBe(false);
  });

  it('should reject an unknown group', () => {
    expect(isValidFoodData({ ...valid, group: 'candy' })).toBe(false);
  });

  it('should reject an unknown status', () => {
    expect(isValidFoodData({ ...valid, status: 'delicious' })).toBe(false);
  });

  it('should reject an out-of-range stage', () => {
    expect(isValidFoodData({ ...valid, minStage: 9 })).toBe(false);
  });

  it('should reject an unknown nutrient source', () => {
    expect(isValidFoodData({ ...valid, nutrientSource: 'ai' })).toBe(false);
  });

  it('should reject non-array allergens', () => {
    expect(isValidFoodData({ ...valid, allergens: 'soy' })).toBe(false);
  });
});
