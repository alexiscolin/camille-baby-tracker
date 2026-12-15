import { describe, expect, it } from 'vitest';
import { packGrams, packPortion, packPortionCount, parseProductLabel } from './product-label';

/**
 * A label as the model returns it: every value as printed, null when not printed. The apple
 * senbei: 1 bag (3.4 g, 2 pieces) = 13 kcal, iron 0.68 mg.
 */
const label = (over: Record<string, unknown> = {}) => ({
  nameJa: 'りんごハイハイン', group: 'grain', allergens: ['apple'],
  basis: '1袋(3.4g・2枚)あたり', content: '40g(2枚×12袋)', needsPreparing: false, prepared: false,
  energy: '13kcal', protein: '0.13g', fat: '0.03g', carbohydrate: '3.04g', availableCarbs: null, fiber: null,
  sugars: null, salt: '0.015g', sodium: null, iron: '0.68mg', calcium: null, zinc: null, potassium: null,
  vitaminA: null, vitaminC: null, vitaminD: null, vitaminB12: null, folate: null,
  ...over,
});
const per100 = (over: Record<string, unknown> = {}) => label({
  basis: '100gあたり', energy: '382kcal', protein: '3.8g', fat: '0.9g', carbohydrate: '89.4g', salt: '0.44g', iron: '20mg',
  ...over,
});

describe('parseProductLabel', () => {
  describe('basis and piece weight', () => {
    // Final review, 2026-12-05: 「入」 and a bag weight misread pieces per pack, 4 to 12 times off.
    it.each([
      ['2枚入×12袋', '40.8g(2枚入×12袋)', 1.7],
      ['6枚入り×4袋, the total after', '6枚入×4袋(計48g)', 2],
      ['a bag weight times bags', '3.4g×12袋(24枚)', 1.7],
      ['bags times pieces per bag', '40g(12袋×2枚入)', 1.667],
    ])('should weigh a piece from 内容量 with %s', (_name, content, grams) => {
      expect(parseProductLabel(per100({ content }))!.gramsPerPiece).toBe(grams);
    });

    it.each([
      ['pieces counted per bag, not in all', '40g(12袋、1袋あたり2枚)'],
      ['a piece heavier than its bag', '3.4g×12袋(2枚)'],
    ])('should give no piece weight from 内容量 with %s', (_name, content) => {
      expect(parseProductLabel(per100({ content }))!.gramsPerPiece).toBeNull();
    });

    it('should never weigh a piece more than the bag its basis names', () => {
      const p = parseProductLabel(label({ basis: '1袋(3.4g)当たり', content: '40g(2枚)' }))!;
      expect(p.gramsPerPiece).toBeNull();
      expect(p.nutrients!.ironMg).toBe(20);
    });

    it('should scale a serving of pieces with no grams by what 内容量 gives a piece', () => {
      const p = parseProductLabel(label({ basis: '1食分(2枚)当たり', content: '36g(2枚入×6袋)' }))!;
      expect(p.gramsPerPiece).toBe(3);
      expect(p.nutrients!.ironMg).toBeCloseTo(11.33, 2);
    });

    it('should count a powder from its prepared column in ml when the basis gives both', () => {
      const p = parseProductLabel(per100({
        group: 'dairy', basis: '粉末13g(調乳液100ml)当たり', content: '820g', needsPreparing: true, prepared: true,
        energy: '66kcal', protein: '1.5g', fat: '3.5g', carbohydrate: '7.2g', salt: '0.05g', iron: '0.8mg',
      }))!;
      expect(p).toMatchObject({ unit: 'ml', gramsPerPiece: null });
      expect(p.nutrients).toMatchObject({ energyKcal: 66, ironMg: 0.8 });
    });

    it('should scale a serving to 100 g and weigh a piece from the serving', () => {
      const p = parseProductLabel(label())!;
      expect(p).toMatchObject({ unit: 'piece', gramsPerPiece: 1.7 });
      expect(p.nutrients).toMatchObject({ ironMg: 20, energyKcal: 382.35, sodiumMg: 173.69 });
      expect(p).not.toHaveProperty('issue');
    });

    it('should weigh a piece from 内容量 when the table is per 100 g', () => {
      const p = parseProductLabel(per100())!;
      expect(p.gramsPerPiece).toBe(1.667);
      expect(p.unit).toBe('piece');
      expect(p.nutrients!.ironMg).toBe(20);
    });

    it('should weigh a 1-piece basis printed without grams from 内容量', () => {
      const p = parseProductLabel(label({ basis: '1枚あたり', energy: '6.4kcal', protein: '0.06g', fat: '0.01g', carbohydrate: '1.5g', salt: '0.007g', iron: '0.33mg' }))!;
      expect(p.gramsPerPiece).toBe(1.667);
      expect(p.nutrients!.ironMg).toBeCloseTo(19.8, 1);
    });

    it('should keep a tiny piece: bolo, 7 g for about 80', () => {
      const p = parseProductLabel(label({
        basis: '1袋(7g・約80粒)あたり', content: '7g×3袋', energy: '28kcal', protein: '0.3g', fat: '0.2g', carbohydrate: '6.3g', salt: '0.01g', iron: '0.1mg',
      }))!;
      expect(p.gramsPerPiece).toBe(0.088);
      expect(p.unit).toBe('piece');
    });

    it('should not count pieces in bags, meals or boxes', () => {
      const p = parseProductLabel(label({ basis: '1袋(10g)あたり', content: '10g×6袋' }))!;
      expect(p.gramsPerPiece).toBeNull();
      expect(p).not.toHaveProperty('unit');
      expect(p.nutrients).not.toBeNull();
    });

    it('should refuse a piece count that is not whole', () => {
      expect(parseProductLabel(label({ basis: '1袋(3.4g・0.5枚)あたり', content: null }))!.gramsPerPiece).toBeNull();
    });

    it('should keep a piece weight of 0.01 to 200 g only', () => {
      const piece = (g: string) => parseProductLabel(per100({ basis: `1枚(${g})あたり`, content: null }))!.gramsPerPiece;
      expect(piece('200g')).toBe(200);
      expect(piece('250g')).toBeNull();
      expect(parseProductLabel(per100({ basis: '1袋(1g・200粒)あたり', content: null }))!.gramsPerPiece).toBeNull();
    });

    it('should give no nutrients for a basis over 1000 g', () => {
      expect(parseProductLabel(per100({ basis: '1袋(2000g)あたり' }))).toMatchObject({ nutrients: null, issue: 'unreadable' });
    });

    it('should make a product with a 100 ml basis a drink', () => {
      const p = parseProductLabel(per100({ basis: '100mlあたり', content: '125ml', energy: '45kcal', protein: '0.2g', fat: '0g', carbohydrate: '11g', salt: '0.01g', iron: '0mg' }))!;
      expect(p).toMatchObject({ unit: 'ml', gramsPerPiece: null });
      expect(p.nutrients!.energyKcal).toBe(45);
    });

    it('should give no nutrients for a serving printed without its weight', () => {
      const p = parseProductLabel(label({ basis: '1袋あたり', content: null }))!;
      expect(p.nutrients).toBeNull();
      expect(p.issue).toBe('no-weight');
    });
  });

  describe('values as printed', () => {
    it('should read a thousands separator as one, and a decimal comma as a point', () => {
      expect(parseProductLabel(per100({ calcium: '1,100mg' }))!.nutrients!.calciumMg).toBe(1100);
      expect(parseProductLabel(per100({ iron: '0,5mg' }))!.nutrients!.ironMg).toBe(0.5);
    });

    it('should map every printed value to its own nutrient', () => {
      expect(parseProductLabel(per100({
        energy: '361kcal', protein: '4g', fat: '1g', carbohydrate: '85g', fiber: '2g', sugars: '3g', salt: '0.254g',
        iron: '7mg', calcium: '300mg', zinc: '2mg', potassium: '150mg', vitaminA: '200µg', vitaminC: '40mg',
        vitaminD: '5µg', vitaminB12: '0.6µg', folate: '60µg',
      }))!.nutrients).toEqual({
        energyKcal: 361, proteinG: 4, fatG: 1, carbsG: 83, fiberG: 2, sugarsG: 3, ironMg: 7, calciumMg: 300, zincMg: 2,
        sodiumMg: 100, potassiumMg: 150, vitaminAUgRae: 200, vitaminCMg: 40, vitaminDUg: 5, vitaminB12Ug: 0.6, folateUg: 60,
      });
    });

    it('should read full-width digits, a decimal comma and µg', () => {
      const p = parseProductLabel(per100({ iron: '２０ｍｇ', calcium: '120,5mg', vitaminD: '1.2µg' }))!;
      expect(p.nutrients).toMatchObject({ ironMg: 20, calciumMg: 120.5, vitaminDUg: 1.2 });
    });

    it('should convert a value printed in another unit', () => {
      expect(parseProductLabel(per100({ iron: '0.02g' }))!.nutrients!.ironMg).toBe(20);
      expect(parseProductLabel(per100({ folate: '0.05mg' }))!.nutrients!.folateUg).toBe(50);
      expect(parseProductLabel(per100({ salt: '440mg' }))!.nutrients!.sodiumMg).toBe(173.23);
    });

    it('should take kcal beside kJ, and convert kJ alone', () => {
      expect(parseProductLabel(per100({ energy: '1598kJ/382kcal' }))!.nutrients!.energyKcal).toBe(382);
      expect(parseProductLabel(per100({ energy: '1598kJ' }))!.nutrients!.energyKcal).toBe(381.93);
    });

    it('should turn salt into sodium, or take sodium printed alone', () => {
      expect(parseProductLabel(per100({ salt: '0.254g' }))!.nutrients!.sodiumMg).toBe(100);
      expect(parseProductLabel(per100({ salt: null, sodium: '100mg' }))!.nutrients!.sodiumMg).toBe(100);
    });

    it('should count Tr, 0 and a value under a threshold as 0', () => {
      const n = parseProductLabel(per100({ fat: 'Tr', calcium: '0mg', zinc: '0.1mg未満' }))!.nutrients!;
      expect(n).toMatchObject({ fatG: 0, calciumMg: 0, zincMg: 0 });
    });

    it('should count vitamin D in IU, and drop vitamin A in IU', () => {
      const n = parseProductLabel(per100({ vitaminD: '40IU', vitaminA: '1000IU' }))!.nutrients!;
      expect(n.vitaminDUg).toBe(1);
      expect(n.vitaminAUgRae).toBe(0);
    });

    it('should take 糖質 as available carbohydrate, else 炭水化物 less 食物繊維', () => {
      expect(parseProductLabel(per100({ availableCarbs: '88g', fiber: '1.4g' }))!.nutrients!.carbsG).toBe(88);
      expect(parseProductLabel(per100({ fiber: '1.4g' }))!.nutrients!.carbsG).toBe(88);
    });

    it('should count a nutrient the label does not print as 0, never a guess', () => {
      const n = parseProductLabel(per100())!.nutrients!;
      expect(n).toMatchObject({ calciumMg: 0, zincMg: 0, vitaminDUg: 0, sugarsG: 0, folateUg: 0 });
    });
  });

  describe('a table that does not read cleanly', () => {
    it.each([
      ['a percent of a daily value', { iron: '31%' }],
      ['a value with words after its unit', { iron: '0.68mg相当' }],
      ['a range with an en dash', { iron: '1.0–3.0mg' }],
    ])('should not read %s as a value', (_name, over) => {
      expect(parseProductLabel(per100(over))).toMatchObject({ nutrients: null, issue: 'unreadable' });
    });

    it('should say there is no table when nothing is printed', () => {
      const none = Object.fromEntries(['energy', 'protein', 'fat', 'carbohydrate', 'salt', 'iron'].map((k) => [k, null]));
      const p = parseProductLabel(label({ ...none, basis: null }))!;
      expect(p).toMatchObject({ nutrients: null, issue: 'no-table' });
      expect(p.group).toBe('grain');
    });

    it.each([
      ['energy', { energy: null }],
      ['protein', { protein: null }],
      ['fat', { fat: null }],
      ['carbohydrate', { carbohydrate: null }],
      ['salt and sodium', { salt: null }],
    ])('should give no nutrients when %s, which every label prints, is missing', (_name, over) => {
      expect(parseProductLabel(per100(over))).toMatchObject({ nutrients: null, issue: 'unreadable' });
    });

    it.each([
      ['kJ read as kcal', { energy: '1598kcal' }],
      ['an energy that the macronutrients do not give', { energy: '120kcal' }],
      ['a misread iron (200 mg per 100 g)', { iron: '200mg' }],
      ['macronutrients over 105 g per 100 g', { protein: '40g', fat: '40g', carbohydrate: '40g', energy: '680kcal' }],
      ['fibre over carbohydrate', { fiber: '95g' }],
      ['sugars over carbohydrate', { sugars: '95g' }],
      ['a range', { iron: '15〜25mg' }],
      ['a value with no number', { iron: 'some' }],
      ['vitamin B12 in IU', { vitaminB12: '3IU' }],
      ['calcium over 3000 mg', { calcium: '3001mg' }],
      ['zinc over 50 mg', { zinc: '51mg' }],
      ['potassium over 5000 mg', { potassium: '5001mg' }],
      ['vitamin A over 10000 µg', { vitaminA: '10001µg' }],
      ['vitamin C over 2000 mg', { vitaminC: '2001mg' }],
      ['vitamin D over 100 µg', { vitaminD: '101µg' }],
      ['vitamin B12 over 100 µg', { vitaminB12: '101µg' }],
      ['folate over 3000 µg', { folate: '3001µg' }],
      ['salt over 30 g', { salt: '31g' }],
    ])('should give no nutrients for %s', (_name, over) => {
      expect(parseProductLabel(per100(over))).toMatchObject({ nutrients: null, issue: 'unreadable' });
    });

    it('should accept a tiny serving whose rounded macronutrients miss its energy by a few kcal', () => {
      const p = parseProductLabel(label({ basis: '1枚(1.7g)あたり', energy: '6kcal', protein: '0g', fat: '0g', carbohydrate: '1g', salt: '0g', iron: '0.34mg' }))!;
      expect(p.nutrients).not.toBeNull();
    });

    it('should give no nutrients for a powder read as sold', () => {
      const p = parseProductLabel(per100({ needsPreparing: true, iron: '9.4mg', energy: '511kcal', protein: '15g', fat: '26g', carbohydrate: '54g' }))!;
      expect(p).toMatchObject({ nutrients: null, issue: 'powder' });
    });

    it('should count a powder from its prepared column, as a drink', () => {
      const p = parseProductLabel(per100({
        needsPreparing: true, prepared: true, basis: '調乳液100mlあたり', content: '800g',
        energy: '67kcal', protein: '1.9g', fat: '3.4g', carbohydrate: '7.2g', salt: '0.06g', iron: '1.3mg',
      }))!;
      expect(p).toMatchObject({ unit: 'ml', gramsPerPiece: null });
      expect(p.nutrients!.ironMg).toBe(1.3);
    });
  });

  describe('what the parent checks', () => {
    it('should keep the table as printed, on its own basis', () => {
      expect(parseProductLabel(label({ calcium: '20mg' }))!.printed).toEqual({
        basis: '1袋(3.4g・2枚)あたり', energyKcal: 13, ironMg: 0.68, calciumMg: 20, vitaminDUg: 0,
      });
    });

    it('should show nothing as printed when the table gives no nutrients', () => {
      expect(parseProductLabel(per100({ iron: '200mg' }))).not.toHaveProperty('printed');
    });
  });

  describe('allergens and name', () => {
    // Seen live: a photo of the front alone gave an empty list. Without its back, nothing is known.
    it('should take an empty allergen list as unknown when no nutrition table was on the photos', () => {
      const front = per100({ basis: null, energy: null, protein: null, fat: null, carbohydrate: null, salt: null, iron: null, allergens: [] });
      expect(parseProductLabel(front)).toMatchObject({ issue: 'no-table', allergens: null });
      expect(parseProductLabel(per100({ allergens: [] }))!.allergens).toEqual([]);
    });

    it('should drop unknown and repeated allergens, and cap the Japanese name', () => {
      const p = parseProductLabel(label({ allergens: ['apple', 'apple', 'soya', 7], nameJa: 'あ'.repeat(150) }))!;
      expect(p.allergens).toEqual(['apple']);
      expect(p.nameJa).toHaveLength(100);
    });

    it('should keep « none declared » apart from « not on the photos »', () => {
      expect(parseProductLabel(label({ allergens: [] }))!.allergens).toEqual([]);
      expect(parseProductLabel(label({ allergens: null }))!.allergens).toBeNull();
      expect(parseProductLabel(label({ allergens: 'apple' }))!.allergens).toBeNull();
    });

    it('should leave the Japanese name out when none is printed', () => {
      expect(parseProductLabel(label({ nameJa: null }))!).not.toHaveProperty('nameJa');
      expect(parseProductLabel(label({ nameJa: '  ' }))!).not.toHaveProperty('nameJa');
    });
  });

  it.each([
    ['not an object', 'label'],
    ['null', null],
    ['an unknown group', label({ group: 'snack' })],
  ])('should not be a product at all for %s', (_name, raw) => {
    expect(parseProductLabel(raw)).toBeNull();
  });
});

describe('packGrams', () => {
  it.each([
    ['70g', { grams: 70, units: false }],
    ['１００ｍｌ', { grams: 100, units: false }],
    ['40g(2枚×12袋)', { grams: 40, units: false }],
    ['15g×8個', { grams: 15, units: true }],
    ['7g×3袋', { grams: 7, units: true }],
  ])('should read one container of « %s »', (content, expected) => {
    expect(packGrams(content)).toEqual(expected);
  });

  // An approximate or ranged weight is not read: never a number the pack does not print.
  it.each(['約70g', '70〜80g', '1kg', '', 'りんご', null, 70])('should read nothing from %s', (content) => {
    expect(packGrams(content)).toBeNull();
  });
});

// A pack of frozen blocks says how many portions it holds, in more than one form: each is one portion.
describe('packPortionCount', () => {
  it.each([
    ['90g（6ブロック）', 6],
    ['6個入', 6],
    ['2食入り', 2],
    ['120g(2食分)', 2],
    ['15g×6個', 6],
    ['6 cubes', 6],
  ])('should read the portions of « %s »', (content, expected) => {
    expect(packPortionCount(content)).toBe(expected);
  });

  // One portion is no count; two different counts may be per bag or in all: never guessed.
  it.each(['70g', '1個', '1食分', '3袋(1袋あたり6個)', '12個(6個×2袋)', '100個', '', null, 6])('should read no count from %s', (content) => {
    expect(packPortionCount(content)).toBeNull();
  });

  // As a weight is: never a count the pack does not print exactly.
  it.each(['90g（約6個）', '約90g（6個）', '約15g×6個', '6〜8個', '1.5個', '90g（1.5個）', '0.5食'])('should read no approximate or decimal count from %s', (content) => {
    expect(packPortionCount(content)).toBeNull();
  });
});

// One portion's weight, as printed: per portion only when written as a product, else the total over the count.
describe('packPortion', () => {
  it.each([
    ['15g×6個', 15, 6],
    ['15gx6', 15, 6],
    ['6個×15g', 15, 6],
    ['6X15g', 15, 6],
    ['6*15g', 15, 6],
    ['6袋×100g', 100, 6],
    ['180g（15g×12個）', 15, 12],
    ['2.1g×8袋', 2.1, 8],
    ['90g（6ブロック）', 15, 6],
    ['100g(6個入)', 100 / 6, 6],
    // The weight beside a count is a total: whether it was one block's cannot be told.
    ['15g（6ブロック）', 2.5, 6],
    ['15g 6個入', 2.5, 6],
  ])('should weigh one portion of « %s », and count them', (content, grams, count) => {
    expect(packPortion(content)).toEqual({ grams, count });
  });

  // One of one is a container, not a pack of portions: « ×1 » says nothing more than its weight.
  it.each(['6ブロック', '6個入', '90g', '90g（約6個）', '約90g（6個）', '約15g×6個', '90g（1.5個）', '90g（0.5食）', '70g×1袋', '1x70g', '1袋×90g', '', null, 6])(
    'should weigh no portion of %s', (content) => {
      expect(packPortion(content)).toBeNull();
    },
  );
});

describe('parseProductLabel — pieces per bag', () => {
  it('should count the pieces in one bag from its basis', () => {
    expect(parseProductLabel(label())!.piecesPerPack).toBe(2);
  });

  it.each([
    ['2枚×12袋', '40g(2枚×12袋)'],
    ['bags times pieces', '40g(12袋×2枚入)'],
  ])('should count them from 内容量 when the basis gives none (%s)', (_name, content) => {
    expect(parseProductLabel(per100({ content }))!.piecesPerPack).toBe(2);
  });

  it('should give none for pieces sold loose, or a product not counted in pieces', () => {
    expect(parseProductLabel(per100({ content: '40g(24枚)' }))).not.toHaveProperty('piecesPerPack');
    expect(parseProductLabel(per100({ content: '70g', basis: '100gあたり' }))).not.toHaveProperty('piecesPerPack');
  });
});
