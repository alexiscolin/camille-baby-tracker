import { describe, expect, it } from 'vitest';
import { parseProductLabel } from './product-label';

/** A label as the model returns it: every field present, null when not printed. */
const label = (over: Record<string, unknown> = {}) => ({
  nameJa: 'りんごハイハイン', group: 'grain', allergens: ['apple'],
  basisGrams: 100, piecesInBasis: null,
  energyKcal: 383, proteinG: 3.9, fatG: 1.0, carbohydrateG: 89.5, availableCarbsG: null, fiberG: 0.6, sugarsG: null,
  saltG: 0.43, ironMg: 20, calciumMg: null, zincMg: null, potassiumMg: null,
  vitaminAUg: null, vitaminCMg: null, vitaminDUg: null, vitaminB12Ug: null, folateUg: null,
  ...over,
});

describe('parseProductLabel', () => {
  it('should keep a per-100 g label as printed, with its group, allergens and Japanese name', () => {
    const p = parseProductLabel(label())!;
    expect(p).toMatchObject({ nameJa: 'りんごハイハイン', group: 'grain', allergens: ['apple'], gramsPerPiece: null });
    expect(p.nutrients).toMatchObject({ energyKcal: 383, proteinG: 3.9, fatG: 1, ironMg: 20, fiberG: 0.6 });
  });

  it('should scale a per-serving label to 100 g and give the weight of one piece', () => {
    // 1 bag (3.4 g, 2 pieces): 13 kcal, 0.68 mg iron.
    const p = parseProductLabel(label({
      basisGrams: 3.4, piecesInBasis: 2, energyKcal: 13, proteinG: 0.13, fatG: 0.03, carbohydrateG: 3.04, fiberG: null,
      saltG: 0.015, ironMg: 0.68,
    }))!;
    expect(p.gramsPerPiece).toBe(1.7);
    expect(p.nutrients!.ironMg).toBe(20);
    expect(p.nutrients!.energyKcal).toBe(382.35);
  });

  it('should turn salt into sodium', () => {
    expect(parseProductLabel(label({ saltG: 0.254 }))!.nutrients!.sodiumMg).toBe(100);
  });

  it('should take 糖質 as available carbohydrate when printed, else 炭水化物 less 食物繊維', () => {
    expect(parseProductLabel(label({ availableCarbsG: 80 }))!.nutrients!.carbsG).toBe(80);
    expect(parseProductLabel(label({ carbohydrateG: 89.5, fiberG: 0.5 }))!.nutrients!.carbsG).toBe(89);
    expect(parseProductLabel(label({ carbohydrateG: 89.5, fiberG: null }))!.nutrients!.carbsG).toBe(89.5);
  });

  it('should count a nutrient the label does not print as 0, never a guess', () => {
    const n = parseProductLabel(label())!.nutrients!;
    expect(n).toMatchObject({ calciumMg: 0, zincMg: 0, vitaminDUg: 0, sugarsG: 0, folateUg: 0 });
  });

  it.each(['energyKcal', 'proteinG', 'fatG', 'saltG'])('should give no nutrients when %s, which every label prints, is missing', (key) => {
    const p = parseProductLabel(label({ [key]: null }))!;
    expect(p.nutrients).toBeNull();
    expect(p.group).toBe('grain');
  });

  it('should give no nutrients when no carbohydrate is printed', () => {
    expect(parseProductLabel(label({ carbohydrateG: null, availableCarbsG: null }))!.nutrients).toBeNull();
  });

  it.each([
    ['a misread iron (200 mg per 100 g)', { ironMg: 200 }],
    ['an energy over 900 kcal per 100 g', { energyKcal: 1200 }],
    ['macronutrients over 105 g per 100 g', { proteinG: 40, fatG: 40, carbohydrateG: 40 }],
    ['a negative value', { fatG: -1 }],
    ['a value that is not a number', { ironMg: '20' }],
    ['a per-serving value scaled out of range', { basisGrams: 1, ironMg: 1 }],
  ])('should give no nutrients for %s', (_name, over) => {
    expect(parseProductLabel(label(over))!.nutrients).toBeNull();
  });

  it('should give no nutrients and no piece weight for a serving printed without its weight', () => {
    const p = parseProductLabel(label({ basisGrams: null, piecesInBasis: 2 }))!;
    expect(p.nutrients).toBeNull();
    expect(p.gramsPerPiece).toBeNull();
  });

  it('should refuse a basis over 1000 g, and a piece weight out of 0.1-200 g', () => {
    expect(parseProductLabel(label({ basisGrams: 2000 }))!.nutrients).toBeNull();
    expect(parseProductLabel(label({ basisGrams: 100, piecesInBasis: 2000 }))!.gramsPerPiece).toBeNull();
    expect(parseProductLabel(label({ basisGrams: 100, piecesInBasis: 0 }))!.gramsPerPiece).toBeNull();
  });

  it('should drop unknown and repeated allergens, and cap the Japanese name', () => {
    const p = parseProductLabel(label({ allergens: ['apple', 'apple', 'soya', 7], nameJa: 'あ'.repeat(150) }))!;
    expect(p.allergens).toEqual(['apple']);
    expect(p.nameJa).toHaveLength(100);
  });

  it('should leave the Japanese name out when none is printed', () => {
    expect(parseProductLabel(label({ nameJa: null }))!).not.toHaveProperty('nameJa');
    expect(parseProductLabel(label({ nameJa: '  ' }))!).not.toHaveProperty('nameJa');
  });

  it.each([
    ['not an object', 'label'],
    ['null', null],
    ['an unknown group', label({ group: 'snack' })],
    ['allergens that are not a list', label({ allergens: 'apple' })],
  ])('should not be a product at all for %s', (_name, raw) => {
    expect(parseProductLabel(raw)).toBeNull();
  });
});
