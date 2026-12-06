import { describe, it, expect } from 'vitest';
import { inferCustomFood, repairCustomFood, foldText } from './custom-food';
import type { Food } from '../types/food';

describe('foldText', () => {
  it('should fold katakana, half-width and full-width text to one form', () => {
    expect(foldText('ウドン')).toBe('うどん');
    expect(foldText('ｳﾄﾞﾝ')).toBe('うどん');
    expect(foldText('ｕｄｏｎ')).toBe('udon');
  });
});

describe('inferCustomFood', () => {
  it.each(['kitsune udon', 'udon noodles', 'Udon (frozen)', '冷凍うどん', 'ウドン', 'ｕｄｏｎ'])(
    'should count %s as a wheat grain',
    (name) => {
      const inferred = inferCustomFood(name);
      expect(inferred.group).toBe('grain');
      expect(inferred.allergens).toContain('wheat');
    },
  );

  // Final review: a label product named « egg-free » was saved with egg, a false first introduction.
  it.each([
    ['卵不使用ボーロ', 'egg'],
    ['小麦不使用 米粉クッキー', 'wheat'],
    ['卵・乳・小麦不使用 おせんべい', 'wheat'],
    ['卵・乳・小麦不使用 おせんべい', 'egg'],
    ['乳成分不使用 ボーロ', 'milk'],
    ['Egg-free bolo', 'egg'],
    ['egg free cookie', 'egg'],
    ['Cookie, no egg', 'egg'],
    ['Wheat-free crackers', 'wheat'],
  ] as const)('should not read %s as %s: the name says it has none', (name, allergen) => {
    expect(inferCustomFood(name).allergens).not.toContain(allergen);
  });

  it('should keep an allergen the name says it has beside one it says it has not', () => {
    expect(inferCustomFood('えびせん 小麦不使用').allergens).toContain('shrimp');
    expect(inferCustomFood('卵不使用 小麦のクッキー').allergens).toContain('wheat');
    expect(inferCustomFood('Egg-free wheat cookie').allergens).toContain('wheat');
  });

  it('should not call yakisoba buckwheat', () => {
    const inferred = inferCustomFood('焼きそば');
    expect(inferred.allergens).toContain('wheat');
    expect(inferred.allergens).not.toContain('buckwheat');
  });

  it('should prefer the longest seed name it contains', () => {
    expect(inferCustomFood('パン粉 homemade').allergens).toEqual(['wheat']);
  });

  it('should keep the allergens of every food the name contains', () => {
    expect(inferCustomFood('かぼちゃパン').allergens).toContain('wheat');
  });

  it('should not read the butter in peanut butter as milk', () => {
    expect(inferCustomFood('peanut butter').allergens).toEqual(['peanut']);
  });

  it.each(['ソーメン', 'pasta'])('should count %s as wheat', (name) => {
    expect(inferCustomFood(name).allergens).toContain('wheat');
  });

  it('should still apply allergens a word implies without a seed match', () => {
    expect(inferCustomFood('bread roll with egg').allergens).toEqual(
      expect.arrayContaining(['wheat', 'egg']),
    );
  });

  // English names a dictated new food gets (« yaourt » → "Yogurt"), without a seed row of their own.
  it.each([
    ['Yogurt', 'milk'], ['Honey yogurt', 'milk'],
    ['Eggs', 'egg'], ['Scrambled eggs', 'egg'],
    ['Milk', 'milk'], ['Whole milk', 'milk'], ['Growing-up milk', 'milk'],
    ['Cream', 'milk'], ['Ice cream', 'milk'],
    ['Prawn', 'shrimp'], ['Prawns', 'shrimp'],
    ['Buckwheat', 'buckwheat'], ['Buckwheat galette', 'buckwheat'],
    ['Pistachio', 'pistachio'], ['Macadamia', 'macadamia'],
    ['Yoghurt', 'milk'], ['Greek yogurt', 'milk'],
  ] as const)('should read %s as %s', (name, allergen) => {
    expect(inferCustomFood(name).allergens).toContain(allergen);
  });

  it.each(['Breast milk', 'coconut-milk'])('should not read the milk in %s as cow milk', (name) => {
    expect(inferCustomFood(name).allergens).not.toContain('milk');
  });

  // Plant milks, yoghurts and creams: no dairy in them, but the plant keeps its own allergen. An
  // extra milk on an eaten food would record a false first exposure to milk.
  it.each([
    ['Almond milk', ['almond']],
    ['Cashew milk', ['cashew']],
    ['Macadamia milk', ['macadamia']],
    ['Soy milk', ['soy']],
    ['Soya milk', ['soy']],
    ['Hemp milk', []],
    ['Oat milk', []],
    ['Pea milk', []],
    ['Rice milk', []],
    ['Coconut milk', []],
    ['Soy yoghurt', ['soy']],
    ['Soya yogurt', ['soy']],
    ['Coconut cream', []],
    ['Rice cream', []],
    ['Cream of rice', []],
    ['Chestnut cream', []],
    ['Cream of wheat', ['wheat']],
  ] as const)('should read %s as %j only', (name, allergens) => {
    expect(inferCustomFood(name).allergens).toEqual(allergens);
  });

  // « Yaourt à la noix de coco » is almost always a dairy yoghurt with coconut: the ambiguous name
  // keeps the dairy default, since a lost milk exposure is as bad as a false one.
  it.each(['Coconut yoghurt', 'Coconut yogurt'])('should still read %s as milk', (name) => {
    expect(inferCustomFood(name).allergens).toEqual(['milk']);
  });

  it('should keep the plant\'s own food group in a plant milk', () => {
    expect(inferCustomFood('Almond milk').group).toBe(inferCustomFood('Almond').group);
  });

  it.each([['Almond milk with cream', 'cream'], ['Coconut cream and milk', 'milk']])(
    'should still read the dairy word outside the plant name in %s (%s)', (name) => {
      expect(inferCustomFood(name).allergens).toContain('milk');
    });

  it.each(['Goat milk', 'Fermented goat milk'])('should still read %s as milk, though it ends in « oat milk »', (name) => {
    expect(inferCustomFood(name).allergens).toContain('milk');
  });

  it('should not read the cream in cream-style sweetcorn as milk', () => {
    expect(inferCustomFood('Cream-style sweetcorn').allergens).not.toContain('milk');
  });

  it('should leave an unknown food as other with no allergens', () => {
    expect(inferCustomFood('mystery mash')).toEqual({ group: 'other', allergens: [] });
  });
});

describe('repairCustomFood', () => {
  const custom = (overrides: Partial<Food>): Food => ({
    id: 'kitsune-udon', name: 'Kitsune udon', group: 'other', allergens: [],
    gramsPerTsp: 5, minStage: 1, status: 'untried', usageCount: 1, exposureCount: 1,
    reactionEventIds: [], nutrientSource: 'manual', ...overrides,
  });

  it('should fill in the group and allergens of a custom food saved without them', () => {
    expect(repairCustomFood(custom({}))).toMatchObject({ group: 'grain', allergens: ['wheat'] });
  });

  it('should keep allergens already on the food', () => {
    expect(repairCustomFood(custom({ allergens: ['egg'] })).allergens).toEqual(['egg', 'wheat']);
  });

  it('should leave a seed food alone', () => {
    const seedFood = custom({ nutrientSource: 'seed' });
    expect(repairCustomFood(seedFood)).toBe(seedFood);
  });
});
