import { describe, expect, it } from 'vitest';
import { FOOD_SEED } from '../data/food-seed';
import { lonePortions, packOneGrams, piecesFromGrams, packShares, splitPack, startPortions, toPortionFood } from './photo-amounts';
import type { WeaningStage } from '../types/food';

const seed = (id: string) => toPortionFood(FOOD_SEED.find((s) => s.id === id)!);
const [apple, banana, carrot, kabocha] = ['apple', 'banana', 'carrot', 'kabocha'].map(seed);

describe('packShares', () => {
  it('should split by rank, most first, when no share is printed', () => {
    expect(packShares([null, null, null])).toEqual([3 / 6, 2 / 6, 1 / 6]);
  });

  it('should keep printed shares and split what is left by rank among the rest', () => {
    expect(packShares([40, null, null])).toEqual([0.4, 0.4, 0.2]);
  });

  it('should keep every share as printed when all are, the rest being water', () => {
    expect(packShares([40, 30, 20])).toEqual([0.4, 0.3, 0.2]);
  });

  it.each([
    ['sum over 100', [70, 50, null]],
    ['nothing left for the unprinted', [100, null]],
    ['all printed, over 100', [60, 60]],
  ])('should ignore printed shares that cannot be right (%s)', (_name, shares) => {
    const n = shares.length;
    const total = (n * (n + 1)) / 2;
    expect(packShares(shares)).toEqual(shares.map((_, i) => (n - i) / total));
  });
});

describe('splitPack', () => {
  it('should give each ingredient its grams, rounded, at least 1', () => {
    expect(splitPack(70, packShares([null, null, null]))).toEqual([35, 23, 12]);
    expect(splitPack(3, [0.9, 0.1])).toEqual([3, 1]);
  });
});

describe('packOneGrams', () => {
  it('should take the printed weight of one container', () => {
    expect(packOneGrams('70g', [apple, banana, carrot], 2)).toEqual({ grams: 70, units: false, guessed: false });
    expect(packOneGrams('15g×8個', [carrot], 2)).toEqual({ grams: 15, units: true, guessed: false, portions: 8 });
  });

  // A freeze-dried pack weighs a few grams, a family pack hundreds: neither is one meal.
  it.each([['7g'], ['500g'], [null], ['約70g']])('should fall back to her stage meal for « %s »', (content) => {
    expect(packOneGrams(content, [apple, banana, carrot], 2)).toEqual({ grams: 30, units: false, guessed: true });
  });

  it('should count one stage portion per guide slot the pack spans', () => {
    const okayu = seed('okayu-10x');
    expect(packOneGrams(null, [okayu, carrot], 2)).toEqual({ grams: 110, units: false, guessed: true });
  });

  it('should give nothing for a pack of foods without a portion, with no weight printed', () => {
    expect(packOneGrams(null, [{ ...carrot, gramsPerTsp: undefined }], 2)).toBeNull();
  });
});

// A pack of frozen blocks: she eats several. One block is a portion, however small beside her meal.
describe('packOneGrams for a pack of portions', () => {
  const okayu = seed('okayu-10x');
  const each = (grams: number, portions = 8) => ({ grams, units: true, guessed: false, portions });
  /** Her stage meal, guessed, in parts of one pack: what a pack with no portion read was given before. */
  const guessedMeal = (grams: number) => ({ grams, units: false, guessed: true });
  /** A printed unit taken as a container, by the rules from before portions were counted. */
  const asUnits = (grams: number) => ({ grams, units: true, guessed: false });
  const noPortion = [{ ...carrot, gramsPerTsp: undefined }];

  it.each(['15g×8個', '15gx8', '8個×15g', '8X15g', '8*15g'])('should take a printed unit weight as one portion, small beside her stage meal (« %s »)', (content) => {
    expect(packOneGrams(content, [okayu, carrot], 2)).toEqual(each(15));
  });

  // Over five of her meals, a printed unit is not hers to count in (a 100 g pouch at 5–6 months):
  // her meal, guessed, in parts of it, as before.
  it.each(['100g×2袋', '2袋×150g'])('should keep the bound of five of her meals on a printed unit weight (« %s »)', (content) => {
    const meal = packOneGrams(null, [carrot], 1)!;
    expect(meal.grams * 5).toBeLessThan(100);
    expect(packOneGrams(content, [carrot], 1)).toEqual(meal);
  });

  // Over the ceiling, a printed unit is a family pack's bag, not a portion: as before.
  it.each(['200g×2袋', '2袋×200g'])('should keep the ceiling on a printed unit weight (« %s »)', (content) => {
    expect(packOneGrams(content, [okayu, carrot], 2)).toEqual(guessedMeal(110));
  });

  it('should weigh a portion as the printed total over its count', () => {
    expect(packOneGrams('90g（6ブロック）', [carrot], 2)).toEqual(each(15, 6));
    expect(packOneGrams('100g(6個入)', [carrot], 2)).toEqual(each(16.7, 6));
    expect(packOneGrams('30g（6個）', [carrot], 2)).toEqual(each(5, 6));
  });

  it('should keep the ceiling on the total over its count', () => {
    expect(packOneGrams('400g(2食入り)', [okayu, carrot], 2)).toEqual(guessedMeal(110));
  });

  // Under 5 g, a « portion » is a freeze-dried cube or a sachet (eaten mixed with water), or one
  // block's weight read as the pack's: each gives what it gave before portions were counted.
  it.each([
    ['15g（6ブロック）', guessedMeal(30), null],
    ['15g 6個入', guessedMeal(30), null],
    ['29g（6個）', guessedMeal(30), null],
    ['7.5g（6個）', guessedMeal(30), null],
    ['2.1g×8袋', guessedMeal(30), asUnits(2.1)],
    ['1.2g×6個', guessedMeal(30), asUnits(1.2)],
    ['4.9g×6個', guessedMeal(30), asUnits(4.9)],
    ['40g(2枚×12袋)', { grams: 40, units: false, guessed: false }, { grams: 40, units: false, guessed: false }],
  ])('should never count a portion under 5 g: « %s » as before', (content, atHerMeal, unknownMeal) => {
    expect(packOneGrams(content, [apple, banana, carrot], 2)).toEqual(atHerMeal);
    expect(packOneGrams(content, noPortion, 2)).toEqual(unknownMeal);
  });

  // A count with no weight printed, or one not printed exactly: never portions each her whole meal.
  it.each([
    ['6個入', guessedMeal(30)],
    ['（6ブロック）', guessedMeal(30)],
    ['6ブロック', guessedMeal(30)],
    ['約15g×6個', guessedMeal(30)],
    ['90g（約6個）', guessedMeal(30)],
    ['約90g（6個）', guessedMeal(30)],
    ['90g（1.5個）', { grams: 90, units: false, guessed: false }],
    ['90g（0.5食）', { grams: 90, units: false, guessed: false }],
  ])('should size « %s » as before, with no portion counted', (content, expected) => {
    expect(packOneGrams(content, [apple, banana, carrot], 2)).toEqual(expected);
  });

  it('should give nothing for a count alone when her meal is unknown, as before', () => {
    expect(packOneGrams('6個入', noPortion, 2)).toBeNull();
    expect(packOneGrams('6個入', [okayu, carrot], 2)).toEqual(guessedMeal(110));
  });
});

// Untouched, a pack of portions saves about her meal, never one block of it.
describe('startPortions', () => {
  const okayu = seed('okayu-10x');

  it('should start at the count of portions nearest her stage meal', () => {
    expect(startPortions(15, 6, [apple, banana, carrot], 2)).toBe(2);
    expect(startPortions(25, 6, [apple, banana, carrot], 2)).toBe(1);
  });

  // The pack's chips count 1 · 2 · 3: one of them always stands lit.
  it('should start within the chips, 1 to 3', () => {
    expect(startPortions(15, 6, [okayu, carrot], 2)).toBe(3);
    expect(startPortions(100, 6, [apple, banana, carrot], 2)).toBe(1);
  });

  // Untouched, a pack never saves more than it held.
  it('should start at no more portions than the pack holds', () => {
    expect(startPortions(15, 2, [okayu, carrot], 2)).toBe(2);
  });

  it('should start at one portion when her stage meal is unknown', () => {
    expect(startPortions(15, 6, [{ ...carrot, gramsPerTsp: undefined }], 2)).toBe(1);
  });
});

describe('lonePortions', () => {
  it('should still estimate a spooned seed food in grams', () => {
    expect(FOOD_SEED.find((s) => s.id === 'carrot')?.unit).toBe('tsp');
    expect(carrot.unit).toBeUndefined();
    expect(lonePortions([carrot], 2)[0]).not.toBeNull();
  });

  it('should give a lone food the guide portion at her stage', () => {
    expect(lonePortions([kabocha], 2)).toEqual([30]);
  });

  it('should share one slot portion among the lone foods of that slot', () => {
    expect(lonePortions([kabocha, carrot, seed('okayu-10x')], 2)).toEqual([15, 15, 80]);
  });

  it.each([
    ['a pinch food', seed('shokupan')],
    ['a cheese, over 250 kcal per 100 g', seed('processed-cheese')],
    ['a food counted in pieces with no weight', { ...kabocha, unit: 'piece' as const }],
    ['a drink', { ...kabocha, unit: 'ml' as const }],
    ['a family food without a seed row', { ...kabocha, gramsPerTsp: undefined }],
  ])('should not estimate %s', (_name, food) => {
    expect(lonePortions([food], 2)).toEqual([null]);
  });
});

describe('a counted food', () => {
  it('should size a lone banana in grams first, to be turned into pieces', () => {
    expect(banana.unit).toBe('piece');
    expect(lonePortions([banana], 2)[0]).not.toBeNull();
  });

  it('should size a lone egg at her stage portion', () => {
    expect(lonePortions([seed('egg-whole-boiled')], 2)[0]).toBeCloseTo(19.8, 0);
  });

  it('should share the fruit portion between two fruits, each then counted', () => {
    const [a, b] = lonePortions([apple, banana], 2);
    expect(a).toBe(b);
  });

  // A whole egg's 5 g stage-1 portion would be ¼ egg, 14.8 g: three times it.
  describe('a portion under ⅛ of its piece', () => {
    const egg = seed('egg-whole-boiled');
    const counted = FOOD_SEED.filter((s) => s.unit === 'piece');
    const asked = (stage: WeaningStage) => counted.filter((s) => lonePortions([toPortionFood(s)], stage)[0] === null).map((s) => s.id);
    // Asked at every stage for their own reasons: no piece weight's portion, pinch, dense, no portion.
    const ALWAYS_ASKED = ['egg-yolk', 'shokupan', 'persimmon-dried', 'processed-cheese', 'roll-bread', 'yasai-haihain', 'fig-dried', 'wiener-sausage'];

    it('should ask a whole egg at stage 1', () => {
      expect(lonePortions([egg], 1)).toEqual([null]);
    });

    it('should still size an egg at stage 2 to ⅓', () => {
      const [grams] = lonePortions([egg], 2);
      expect(piecesFromGrams(grams!, egg.gramsPerPiece!)).toBeCloseTo(1 / 3, 9);
    });

    it('should newly ask only the whole egg and the egg white, both at stage 1', () => {
      const order = (ids: string[]) => counted.map((s) => s.id).filter((id) => ids.includes(id));
      expect(asked(1)).toEqual(order([...ALWAYS_ASKED, 'egg-whole-boiled', 'egg-white-boiled']));
      for (const stage of [2, 3, 4] as const) expect(asked(stage), `stage ${stage}`).toEqual(order(ALWAYS_ASKED));
    });

    // Like any food with no usable portion: it takes no share of its slot.
    it('should leave the protein portion to the tofu beside the egg it asks', () => {
      const tofu = seed('silken-tofu');
      const [alone] = lonePortions([tofu], 1);
      expect(alone).not.toBeNull();
      expect(lonePortions([egg, tofu], 1)).toEqual([null, alone]);
    });
  });
});

describe('piecesFromGrams', () => {
  it.each([
    [19.8, 59.3, 1 / 3],
    [29.7, 59.3, 1 / 2],
    [39.5, 59.3, 3 / 4],
    [25, 16.7, 1],
    [40, 2.1, 19],
    [150, 59.3, 3],
  ])('should turn %f g of a %f g piece into %f pieces', (grams, perPiece, pieces) => {
    expect(piecesFromGrams(grams, perPiece)).toBeCloseTo(pieces, 9);
  });

  it('should never go below one for a light piece', () => {
    expect(piecesFromGrams(0.5, 2.1)).toBe(1);
  });
});

describe('the final review', () => {
  const okayu = seed('okayu-7x');
  const yoghurt = seed('yoghurt-low-fat');
  const liver = seed('chicken-liver-boiled');

  // Grain and dairy portions are large: ⅓–5× of her meal let a 500 g family pack through.
  it('should never take a family pack or a dry pack for one container, whatever its foods', () => {
    expect(packOneGrams('500g', [okayu, carrot], 2)?.guessed).toBe(true);
    expect(packOneGrams('400g', [okayu, carrot], 3)?.guessed).toBe(true);
    expect(packOneGrams('7g', [apple, carrot], 1)?.guessed).toBe(true);
  });

  it('should check a printed weight even when no food of the pack has a portion', () => {
    expect(packOneGrams('500g', [], 2)).toBeNull();
    expect(packOneGrams('70g', [], 2)).toEqual({ grams: 70, units: false, guessed: false });
  });

  it('should ask, never estimate at ≈1 g, a food with no portion at her stage', () => {
    expect(lonePortions([yoghurt], 1)).toEqual([null]);
  });

  // Chicken liver: a 15 g meat portion is about three times the daily vitamin A ceiling.
  it('should ask, never estimate, a portion past a daily upper limit', () => {
    expect(lonePortions([liver], 2)).toEqual([null]);
    expect(lonePortions([kabocha], 2)).toEqual([30]);
  });
});
