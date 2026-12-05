import { describe, expect, it } from 'vitest';
import { parsePhotoMealResponse, parseVoiceMealResponse, shortLabels } from './voice-meal-response';

const item = {
  heard: 'okayu', foodId: 'f1', newFoodName: null, alternatives: ['a', 'b'],
  quantity: 2, unit: 'tsp', acceptance: 'most',
};
const base = {
  transcript: 'she ate okayu', mealSlot: 'lunch', time: '12:30', daysAgo: 0, weekday: 'monday',
  dayOfMonth: 5, month: 3, dayVague: false, multipleMeals: false, mentionsReaction: false,
  items: [item],
};

/** A product block as the photo model returns it: every field present, null when not printed. */
const label = {
  nameJa: 'りんごハイハイン', group: 'grain', allergens: ['apple'], basisGrams: 100, piecesInBasis: null,
  energyKcal: 383, proteinG: 3.9, fatG: 1, carbohydrateG: 89.5, availableCarbsG: null, fiberG: null, sugarsG: null,
  saltG: 0.43, ironMg: 20, calciumMg: null, zincMg: null, potassiumMg: null,
  vitaminAUg: null, vitaminCMg: null, vitaminDUg: null, vitaminB12Ug: null, folateUg: null,
};

describe('parseVoiceMealResponse', () => {
  it('should accept a well-formed response', () => {
    expect(parseVoiceMealResponse(base)).toEqual(base);
    expect(parseVoiceMealResponse(JSON.stringify(base))).toEqual(base);
  });

  it('should accept nulls for nullable fields', () => {
    const r = { ...base, mealSlot: null, time: null, daysAgo: null, weekday: null, dayOfMonth: null, month: null,
      items: [{ ...item, foodId: null, newFoodName: 'x', quantity: null, unit: null, acceptance: null }] };
    expect(parseVoiceMealResponse(r)).toEqual(r);
  });

  it('should not reject a negative or huge quantity', () => {
    const r = { ...base, items: [{ ...item, quantity: -3 }, { ...item, quantity: 1e9 }] };
    expect(parseVoiceMealResponse(r)?.items.map((i) => i.quantity)).toEqual([-3, 1e9]);
  });

  it('should reject a response with a wrong type anywhere', () => {
    const noTranscript: Record<string, unknown> = { ...base };
    delete noTranscript.transcript;
    const bad: unknown[] = [
      { ...base, items: 'nope' },
      { ...base, items: [{ ...item, quantity: '3' }] },
      { ...base, items: [{ ...item, quantity: NaN }] },
      { ...base, items: [{ ...item, unit: 'cup' }] },
      { ...base, items: [{ ...item, acceptance: 'loved' }] },
      { ...base, items: [{ ...item, heard: 1 }] },
      { ...base, items: [{ ...item, foodId: 1 }] },
      { ...base, items: [{ ...item, newFoodName: 1 }] },
      { ...base, items: [{ ...item, alternatives: 'x' }] },
      { ...base, items: [null] },
      { ...base, mealSlot: 'brunch' },
      { ...base, time: 1230 },
      { ...base, weekday: 'mercredi' },
      { ...base, daysAgo: 1.5 }, { ...base, daysAgo: -1 }, { ...base, daysAgo: 32 },
      { ...base, dayOfMonth: 0 }, { ...base, dayOfMonth: 32 },
      { ...base, month: 13 }, { ...base, month: 0 },
      { ...base, dayVague: 'no' }, { ...base, multipleMeals: 1 }, { ...base, mentionsReaction: null },
      noTranscript, null, 'text', 42, [],
    ];
    for (const b of bad) expect(parseVoiceMealResponse(b)).toBeNull();
  });

  it('should reject invalid JSON', () => {
    expect(parseVoiceMealResponse('{not json')).toBeNull();
  });

  it('should cap transcript at 500, heard at 80 and newFoodName at 100 characters', () => {
    const r = parseVoiceMealResponse({
      ...base, transcript: 'a'.repeat(600),
      items: [{ ...item, heard: 'b'.repeat(100), newFoodName: 'c'.repeat(150) }],
    });
    expect(r?.transcript).toHaveLength(500);
    expect(r?.items[0].heard).toHaveLength(80);
    expect(r?.items[0].newFoodName).toHaveLength(100);
  });

  it('should keep every string alternative: the cap applies once repeats and unknown ids are dropped', () => {
    const r = parseVoiceMealResponse({ ...base, items: [{ ...item, alternatives: ['a', 'a', 'b', 'c', 'd', 'e'] }] });
    expect(r?.items[0].alternatives).toEqual(['a', 'a', 'b', 'c', 'd', 'e']);
  });

  it('should drop non-string alternatives', () => {
    const r = parseVoiceMealResponse({ ...base, items: [{ ...item, alternatives: ['a', 1, null, 'b', {}] }] });
    expect(r?.items[0].alternatives).toEqual(['a', 'b']);
  });

  it('should not leak unknown keys', () => {
    const r = parseVoiceMealResponse({ ...base, extra: 1, items: [{ ...item, evil: true }] });
    expect(r).toEqual(base);
    expect(Object.keys(r?.items[0] ?? {})).not.toContain('evil');
  });
});

describe('shortLabels', () => {
  it('should shorten labels to the part before the comma', () => {
    expect(shortLabels(['Egg yolk, boiled', 'Whole egg, hard-boiled', 'Egg white, boiled']))
      .toEqual(['Egg yolk', 'Whole egg', 'Egg white']);
  });

  it('should shorten labels at an opening parenthesis', () => {
    expect(shortLabels(['Tofu (silken)', 'Rice'])).toEqual(['Tofu', 'Rice']);
  });

  it('should keep the full name when the short label would be empty', () => {
    expect(shortLabels([', plain', 'Rice'])).toEqual([', plain', 'Rice']);
    expect(shortLabels(['(organic) tofu', 'Tofu (silken)'])).toEqual(['(organic) tofu', 'Tofu']);
  });

  it('should keep full names when short labels collide', () => {
    expect(shortLabels(['Okayu, plain', 'Okayu, salmon', 'Rice']))
      .toEqual(['Okayu, plain', 'Okayu, salmon', 'Rice']);
  });
});

describe('parsePhotoMealResponse', () => {
  const photo = { transcript: 'Pouch: うどん, にんじん', items: [item], labelAllergens: ['wheat', 'soy'] };

  it('should map a valid photo answer to the voice shape', () => {
    expect(parsePhotoMealResponse(photo)).toEqual({
      transcript: 'Pouch: うどん, にんじん',
      mealSlot: null, time: null, daysAgo: null, weekday: null, dayOfMonth: null, month: null,
      dayVague: false, multipleMeals: false, mentionsReaction: false,
      items: [item],
      labelAllergens: ['wheat', 'soy'],
    });
  });

  it('should parse a JSON string and reject malformed JSON', () => {
    expect(parsePhotoMealResponse(JSON.stringify(photo))?.labelAllergens).toEqual(['wheat', 'soy']);
    expect(parsePhotoMealResponse('{not json')).toBeNull();
  });

  it('should reject an answer without a labelAllergens list', () => {
    const without: Record<string, unknown> = { ...photo };
    delete without.labelAllergens;
    expect(parsePhotoMealResponse(without)).toBeNull();
    expect(parsePhotoMealResponse({ ...photo, labelAllergens: 'wheat' })).toBeNull();
  });

  it('should drop unknown and repeated allergens', () => {
    expect(parsePhotoMealResponse({ ...photo, labelAllergens: ['wheat', 'gluten', 'wheat', 7] })?.labelAllergens)
      .toEqual(['wheat']);
  });

  it('should reject an invalid item', () => {
    const noHeard: Record<string, unknown> = { ...item };
    delete noHeard.heard;
    expect(parsePhotoMealResponse({ ...photo, items: [noHeard] })).toBeNull();
    expect(parsePhotoMealResponse({ ...photo, items: 'nope' })).toBeNull();
    expect(parsePhotoMealResponse({ ...photo, transcript: 3 })).toBeNull();
  });

  it('should cap the transcript at 500 characters', () => {
    expect(parsePhotoMealResponse({ ...photo, transcript: 'x'.repeat(600) })?.transcript).toHaveLength(500);
  });

  it('should attach a product read from its label to its item', () => {
    const parsed = parsePhotoMealResponse({ ...photo, items: [{ ...item, foodId: null, product: label }] })!;

    expect(parsed.items[0].product).toMatchObject({ nameJa: 'りんごハイハイン', group: 'grain', allergens: ['apple'] });
    expect(parsed.items[0].product!.nutrients!.ironMg).toBe(20);
  });

  it('should keep the item and drop a product block that is not a product', () => {
    const parsed = parsePhotoMealResponse({ ...photo, items: [{ ...item, product: { ...label, group: 'snack' } }] })!;

    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]).not.toHaveProperty('product');
  });

  it('should keep an item whose product is null', () => {
    expect(parsePhotoMealResponse({ ...photo, items: [{ ...item, product: null }] })!.items[0]).toEqual(item);
  });
});

describe('parseVoiceMealResponse with a product block', () => {
  it('should ignore it: voice never reads a label', () => {
    expect(parseVoiceMealResponse({ ...base, items: [{ ...item, product: label }] })!.items[0]).toEqual(item);
  });
});
