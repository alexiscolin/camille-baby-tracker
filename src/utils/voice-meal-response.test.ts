import { describe, expect, it } from 'vitest';
import { parsePhotoMealResponse, parseVoiceMealResponse, shortLabels } from './voice-meal-response';

const item = {
  heard: 'okayu', foodId: 'f1', newFoodName: null, alternatives: ['a', 'b'],
  quantity: 2, unit: 'tsp', acceptance: 'most', foodUnit: null, pieceName: null,
};
const base = {
  transcript: 'she ate okayu', mealSlot: 'lunch', time: '12:30', daysAgo: 0, weekday: 'monday',
  dayOfMonth: 5, month: 3, dayVague: false, multipleMeals: false, mentionsReaction: false,
  items: [item],
};

/** A product block as the photo model returns it: every field present, null when not printed. */
const label = {
  nameJa: 'りんごハイハイン', group: 'grain', allergens: ['apple'], basis: '100gあたり', content: '40g(2枚×12袋)',
  needsPreparing: false, prepared: false, energy: '382kcal', protein: '3.8g', fat: '0.9g', carbohydrate: '89.4g',
  availableCarbs: null, fiber: null, sugars: null, salt: '0.44g', sodium: null, iron: '20mg', calcium: null, zinc: null,
  potassium: null, vitaminA: null, vitaminC: null, vitaminD: null, vitaminB12: null, folate: null,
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

  describe('how a food is given and its noun', () => {
    const biscuits = { ...item, foodId: null, newFoodName: 'Oat biscuits', quantity: null, unit: null };

    it('should read foodUnit and pieceName', () => {
      const r = parseVoiceMealResponse({ ...base, items: [{ ...biscuits, foodUnit: 'piece', pieceName: 'biscuit' }] });
      expect(r?.items[0]).toMatchObject({ foodUnit: 'piece', pieceName: 'biscuit' });
    });

    it.each(['piece', 'tsp', 'ml'] as const)('should read foodUnit %s', (foodUnit) => {
      expect(parseVoiceMealResponse({ ...base, items: [{ ...biscuits, foodUnit }] })?.items[0].foodUnit).toBe(foodUnit);
    });

    // An answer from before these fields, or a model that left them out, is still a meal.
    it('should read an answer without them as null', () => {
      const old: Record<string, unknown> = { ...item };
      delete old.foodUnit;
      delete old.pieceName;
      const r = parseVoiceMealResponse({ ...base, items: [old] });
      expect(r?.items[0]).toEqual({ ...item, foodUnit: null, pieceName: null });
    });

    it('should drop a foodUnit that is not a natural unit, never the meal', () => {
      for (const foodUnit of ['g', 'cup', 1, true]) {
        const r = parseVoiceMealResponse({ ...base, items: [{ ...biscuits, foodUnit, pieceName: 'biscuit' }] });
        expect(r?.items[0].foodUnit, String(foodUnit)).toBeNull();
      }
    });

    it('should keep a noun as written once trimmed and lower-cased', () => {
      const r = parseVoiceMealResponse({ ...base, items: [{ ...biscuits, foodUnit: 'piece', pieceName: '  Biscuit ' }] });
      expect(r?.items[0].pieceName).toBe('biscuit');
    });

    it('should drop a junk noun, never the meal', () => {
      for (const pieceName of ['', '   ', '2 biscuits', 'a very long noun that keeps on going', 'one two three four', 3, {}]) {
        const r = parseVoiceMealResponse({ ...base, items: [{ ...biscuits, foodUnit: 'piece', pieceName }] });
        expect(r?.items[0].pieceName, JSON.stringify(pieceName)).toBeNull();
        expect(r?.items[0].foodUnit).toBe('piece');
      }
    });

    it('should read them on a photo answer too', () => {
      const r = parsePhotoMealResponse({ transcript: 't', items: [{ ...biscuits, foodUnit: 'piece', pieceName: 'cracker' }], labelAllergens: [] });
      expect(r?.items[0]).toMatchObject({ foodUnit: 'piece', pieceName: 'cracker' });
    });
  });

  // « un tiers d'œuf » arrives as 0.33: it must print ⅓ and press the ⅓ chip, which compare exactly.
  describe('a spoken fraction of a piece', () => {
    it.each([
      [0.33, 1 / 3], [0.333, 1 / 3], [0.5, 1 / 2], [0.25, 1 / 4], [0.67, 2 / 3], [0.66, 2 / 3], [0.75, 3 / 4], [1.33, 1 + 1 / 3],
    ])('should land %s piece on the exact fraction', (quantity, exact) => {
      const r = parseVoiceMealResponse({ ...base, items: [{ ...item, quantity, unit: 'piece' }] });
      expect(r?.items[0].quantity).toBe(exact);
    });

    it.each([0.4, 1.5, 2])('should keep %s piece as said', (quantity) => {
      const r = parseVoiceMealResponse({ ...base, items: [{ ...item, quantity, unit: 'piece' }] });
      expect(r?.items[0].quantity).toBe(quantity);
    });

    it('should leave an amount in another unit as said', () => {
      const r = parseVoiceMealResponse({ ...base, items: [{ ...item, quantity: 0.33, unit: 'tsp' }] });
      expect(r?.items[0].quantity).toBe(0.33);
    });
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
    const parsed = parsePhotoMealResponse({ ...photo, items: [{ ...item, heard: 'りんごハイハイン', foodId: null, product: label }] })!;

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

  // Seen live: 野菜ハイハイン matched with its label filled, and a pouch's label put on its carrot.
  it('should drop the product of a food the list has', () => {
    const parsed = parsePhotoMealResponse({ ...photo, items: [{ ...item, heard: '野菜ハイハイン', foodId: 'yasai-haihain', product: { ...label, nameJa: '野菜ハイハイン' } }] })!;
    expect(parsed.items[0]).not.toHaveProperty('product');
  });

  it('should drop a pack label from a food split out of it', () => {
    const pouch = { ...label, nameJa: 'まるごと果実 りんごバナナにんじん', group: 'fruit' };
    const parsed = parsePhotoMealResponse({ ...photo, items: [{ ...item, heard: 'にんじん', foodId: null, product: pouch }] })!;
    expect(parsed.items[0]).not.toHaveProperty('product');
  });

  it('should keep a product whose name was read with a small slip', () => {
    for (const heard of ['りんごハイハイイン', 'りんごハイハ', 'Ringo Haihain りんごハイハイン']) {
      const parsed = parsePhotoMealResponse({ ...photo, items: [{ ...item, heard, foodId: null, product: label }] })!;
      expect(parsed.items[0].product, heard).toBeDefined();
    }
  });

  it('should keep a product whose front was not on the photos', () => {
    const parsed = parsePhotoMealResponse({ ...photo, items: [{ ...item, heard: 'Rice cracker', foodId: null, product: { ...label, nameJa: null } }] })!;
    expect(parsed.items[0].product).toBeDefined();
  });

  it("should keep a food's pack, the pack contents and its printed share", () => {
    const parsed = parsePhotoMealResponse({ ...photo, items: [{ ...item, pack: 'まるごと果実 りんごバナナにんじん', packContent: '70g', share: 40 }] })!;
    expect(parsed.items[0]).toMatchObject({ pack: 'まるごと果実 りんごバナナにんじん', packContent: '70g', share: 40 });
  });

  it('should leave out pack fields that are null', () => {
    const parsed = parsePhotoMealResponse({ ...photo, items: [{ ...item, pack: null, packContent: null, share: null }] })!;
    expect(parsed.items[0]).toEqual(item);
  });

  it.each([0, 120, -5, '40', NaN])('should drop a share of %s, never the item', (share) => {
    const parsed = parsePhotoMealResponse({ ...photo, items: [{ ...item, pack: 'P', share }] })!;
    expect(parsed.items[0]).toMatchObject({ pack: 'P' });
    expect(parsed.items[0]).not.toHaveProperty('share');
  });

  // « 6 blocks » on a pack's front: how many portions it holds, a whole number of 2 or more.
  it('should keep the portions a pack holds', () => {
    const parsed = parsePhotoMealResponse({ ...photo, items: [{ ...item, pack: 'P', packPortions: 6 }] })!;
    expect(parsed.items[0]).toMatchObject({ pack: 'P', packPortions: 6 });
  });

  it.each([null, 1, 0, 2.5, '6', 51, -3, NaN])('should drop portions of %s, never the item', (packPortions) => {
    const parsed = parsePhotoMealResponse({ ...photo, items: [{ ...item, pack: 'P', packPortions }] })!;
    expect(parsed.items[0]).toMatchObject({ pack: 'P' });
    expect(parsed.items[0]).not.toHaveProperty('packPortions');
  });

  it('should trim pack names and contents, cap them at 100 characters, and drop empty or non-string ones', () => {
    const parsed = parsePhotoMealResponse({ ...photo, items: [
      { ...item, pack: `  ${'p'.repeat(150)} `, packContent: 70 },
      { ...item, pack: '   ', packContent: ' 70g ' },
    ] })!;
    expect(parsed.items[0].pack).toHaveLength(100);
    expect(parsed.items[0]).not.toHaveProperty('packContent');
    expect(parsed.items[1]).not.toHaveProperty('pack');
    expect(parsed.items[1].packContent).toBe('70g');
  });

  it('should keep 20 photo items at most: the schema no longer caps them', () => {
    expect(parsePhotoMealResponse({ ...photo, items: Array.from({ length: 25 }, () => item) })!.items).toHaveLength(20);
  });
});

describe('parseVoiceMealResponse with a product block', () => {
  it('should ignore it: voice never reads a label', () => {
    expect(parseVoiceMealResponse({ ...base, items: [{ ...item, product: label }] })!.items[0]).toEqual(item);
  });

  it('should ignore pack fields: voice never reads a pack', () => {
    expect(parseVoiceMealResponse({ ...base, items: [{ ...item, pack: 'P', packContent: '70g', share: 40, packPortions: 6 }] })!.items[0]).toEqual(item);
  });
});
