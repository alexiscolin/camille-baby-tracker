import { describe, expect, it } from 'vitest';
import type { FoodChoice, VoiceQuestion } from '../types/voice-meal';
import type { MealScale, ProductLabel } from '../types/food';
import { amountUnit, answerQuestion } from './voice-meal-questions';

const carrot: FoodChoice = { foodId: 'carrot', name: 'Carrot', label: 'Carrot' };
const pea: FoodChoice = { foodId: 'pea', name: 'Pea', label: 'Pea' };

const foodQuestion = (over: Partial<VoiceQuestion> = {}): VoiceQuestion => ({
  id: 'q1', heard: 'carrot', pick: { kind: 'variant', choices: [carrot, pea] }, amountOpen: false,
  quantity: 2, unit: 'tsp', acceptance: 'most', ...over,
});

describe('answerQuestion', () => {
  it('should carry a new product onto its row', () => {
    const product: ProductLabel = { group: 'grain', allergens: ['apple'], nutrients: null, gramsPerPiece: 1.7 };
    const senbei: FoodChoice = { foodId: 'senbei-apple', name: 'Senbei, apple', label: 'Add “Senbei, apple”', isNew: true, unit: 'piece', gramsPerPiece: 1.7, product };
    const q = foodQuestion({ pick: { kind: 'unknown', choices: [senbei] }, quantity: 2, unit: 'piece', acceptance: undefined });
    expect(answerQuestion(q, { type: 'food', choice: senbei }).done)
      .toEqual({ foodId: 'senbei-apple', name: 'Senbei, apple', quantity: 2, unit: 'piece', acceptance: 'all', product, foodUnit: 'piece' });
  });

  it('should turn a food answer into a row when the amount is known', () => {
    const r = answerQuestion(foodQuestion(), { type: 'food', choice: carrot });
    expect(r).toEqual({ done: { foodId: 'carrot', name: 'Carrot', quantity: 2, unit: 'tsp', acceptance: 'most' } });
  });

  it('should record a kept amount as eaten, all of it, when nothing was heard about it', () => {
    const r = answerQuestion(foodQuestion({ acceptance: undefined }), { type: 'food', choice: carrot });
    expect(r.done).toEqual({ foodId: 'carrot', name: 'Carrot', quantity: 2, unit: 'tsp', acceptance: 'all' });
  });

  it('should keep the question open for the amount after a food answer', () => {
    const q = foodQuestion({ amountOpen: true, quantity: undefined, unit: undefined });
    const r = answerQuestion(q, { type: 'food', choice: pea });
    expect(r.done).toBeUndefined();
    expect(r.next?.pick).toBeUndefined();
    expect(r.next).not.toHaveProperty('pick');
    expect(r.next?.food).toEqual(pea);
    expect(r.next?.amountOpen).toBe(true);
    expect(q.pick).toBeDefined();
  });

  // The amount asked is what she ate, all of it: it answers an acceptance heard with it (« elle en a
  // mangé la moitié »), and is recorded as such, so the eaten share counts it.
  it('should turn an amount answer into a tsp row of what she ate, all of it', () => {
    const q: VoiceQuestion = { id: 'q2', heard: 'pea', food: { ...pea, seed: true }, amountOpen: true, acceptance: 'most' };
    expect(answerQuestion(q, { type: 'amount', quantity: 0.5 })).toEqual({
      done: { foodId: 'pea', name: 'Pea', quantity: 0.5, unit: 'tsp', acceptance: 'all' },
    });
  });

  it('should ask a family food with no unit how it is given', () => {
    const biscuits: FoodChoice = { foodId: 'oat-biscuits', name: 'Oat biscuits', label: 'Oat biscuits' };
    const q: VoiceQuestion = { id: 'q4', heard: 'biscuits', food: biscuits, amountOpen: true };
    expect(amountUnit(q)).toBeNull();
    expect(answerQuestion(q, { type: 'amount', quantity: 2 })).toEqual({ next: q });
  });

  it('should answer in the unit chosen', () => {
    const q: VoiceQuestion = { id: 'q5', heard: 'biscuits', food: { foodId: 'oat-biscuits', name: 'Oat biscuits', label: 'Oat biscuits' }, amountOpen: true };
    expect(answerQuestion(q, { type: 'amount', quantity: 2, unit: 'piece' })).toEqual({
      done: { foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 2, unit: 'piece', acceptance: 'all' },
    });
  });

  // The amount is what is not known, not what she ate: what was heard (« elle a juste goûté ») stays,
  // else eaten, all of it, as a typed row starts.
  it('should save not sure with what she was heard to eat, and no amount', () => {
    const q: VoiceQuestion = { id: 'q6', heard: 'pea', food: pea, amountOpen: true, unit: 'ml', acceptance: 'taste' };
    const { done } = answerQuestion(q, { type: 'unknown' });
    expect(done).toEqual({ foodId: 'pea', name: 'Pea', quantity: 0, unit: 'ml', acceptance: 'taste', amountUnknown: true });
  });

  it('should save not sure as eaten, all of it, when nothing was heard about it', () => {
    const q: VoiceQuestion = { id: 'q6', heard: 'pea', food: pea, amountOpen: true, unit: 'ml' };
    expect(answerQuestion(q, { type: 'unknown' }).done).toMatchObject({ acceptance: 'all', amountUnknown: true });
  });

  it.each([['ml', 100], ['piece', 2]] as const)('should turn an amount answer into a %s row when the question asks in it', (unit, quantity) => {
    const q: VoiceQuestion = { id: 'q3', heard: 'du lait', food: pea, amountOpen: true, unit };
    expect(answerQuestion(q, { type: 'amount', quantity })).toEqual({
      done: { foodId: 'pea', name: 'Pea', quantity, unit, acceptance: 'all' },
    });
  });

  it('should keep the unit to ask in once the food is picked', () => {
    const q = foodQuestion({ amountOpen: true, quantity: undefined, unit: 'ml' });
    expect(answerQuestion(q, { type: 'food', choice: pea }).next).toMatchObject({ food: pea, amountOpen: true, unit: 'ml' });
  });

  it('should ask the amount in the picked food natural unit when none was said', () => {
    const senbei: FoodChoice = { foodId: 'yasai-haihain', name: 'Haihain', label: 'Haihain', unit: 'piece' };
    const q = foodQuestion({ amountOpen: true, quantity: undefined, unit: undefined, pick: { kind: 'variant', choices: [senbei, pea] } });
    expect(answerQuestion(q, { type: 'food', choice: senbei }).next).toMatchObject({ food: senbei, unit: 'piece' });
    expect(answerQuestion(q, { type: 'food', choice: pea }).next?.unit).toBeUndefined();
  });

  it('should keep the unit said over the picked food natural unit', () => {
    const senbei: FoodChoice = { foodId: 'yasai-haihain', name: 'Haihain', label: 'Haihain', unit: 'piece' };
    const q = foodQuestion({ amountOpen: true, quantity: undefined, unit: 'tsp', pick: { kind: 'variant', choices: [senbei] } });
    expect(answerQuestion(q, { type: 'food', choice: senbei }).next?.unit).toBe('tsp');
  });

  describe('a kept amount, checked again against the food picked', () => {
    const strawberry: FoodChoice = { foodId: 'strawberry', name: 'Strawberry', label: 'Strawberry', unit: 'piece', gramsPerPiece: 16.7, seed: true };
    const shoyu: FoodChoice = { foodId: 'senbei-shoyu', name: 'Shoyu senbei', label: 'Shoyu senbei', seed: true };
    const milk: FoodChoice = { foodId: 'milk-whole', name: 'Milk', label: 'Milk', unit: 'ml', seed: true };
    const kept = (quantity: number, unit: 'piece' | 'ml', choices: FoodChoice[]) =>
      foodQuestion({ quantity, unit, pick: { kind: 'variant', choices } });

    it('should make the row when the amount fits the food picked', () => {
      expect(answerQuestion(kept(3, 'piece', [strawberry]), { type: 'food', choice: strawberry }).done)
        .toMatchObject({ foodId: 'strawberry', quantity: 3, unit: 'piece' });
    });

    it('should ask again, in the unit said, when only the number is over the food ceiling', () => {
      const r = answerQuestion(kept(30, 'piece', [strawberry]), { type: 'food', choice: strawberry });
      expect(r.done).toBeUndefined();
      expect(r.next).toMatchObject({ food: strawberry, amountOpen: true, unit: 'piece' });
      expect(r.next).not.toHaveProperty('quantity');
    });

    it('should ask again in the natural unit when the unit does not fit the food picked', () => {
      const shoyuPieces = answerQuestion(kept(3, 'piece', [shoyu]), { type: 'food', choice: shoyu });
      expect(shoyuPieces.next).toMatchObject({ food: shoyu, amountOpen: true });
      expect(shoyuPieces.next).not.toHaveProperty('unit');
      expect(shoyuPieces.next).not.toHaveProperty('quantity');
      expect(answerQuestion(kept(2, 'piece', [milk]), { type: 'food', choice: milk }).next).toMatchObject({ amountOpen: true, unit: 'ml' });
      expect(answerQuestion(kept(100, 'ml', [strawberry]), { type: 'food', choice: strawberry }).next)
        .toMatchObject({ amountOpen: true, unit: 'piece' });
    });

    it('should ask an open amount in the natural unit when the unit said does not fit the food picked', () => {
      const q = foodQuestion({ amountOpen: true, quantity: undefined, unit: 'piece', pick: { kind: 'variant', choices: [shoyu] } });
      expect(answerQuestion(q, { type: 'food', choice: shoyu }).next).not.toHaveProperty('unit');
    });
  });

  it('should mark a new food row with its slug id and name', () => {
    const kiwi: FoodChoice = { foodId: 'kiwi-gold', name: 'Gold kiwi', label: 'Gold kiwi', isNew: true };
    const q = foodQuestion({ pick: { kind: 'unknown', choices: [kiwi] } });
    expect(answerQuestion(q, { type: 'food', choice: kiwi }).done)
      .toEqual({ foodId: 'kiwi-gold', name: 'Gold kiwi', quantity: 2, unit: 'tsp', acceptance: 'most' });
  });

  it('should drop the question on remove', () => {
    expect(answerQuestion(foodQuestion(), { type: 'remove' })).toEqual({});
  });

  it('should ignore an amount answer while the food is still open', () => {
    const q = foodQuestion({ amountOpen: true });
    expect(answerQuestion(q, { type: 'amount', quantity: 1 })).toEqual({ next: q });
  });

  it('should ignore a food answer that is not among the choices', () => {
    const q = foodQuestion();
    const other: FoodChoice = { foodId: 'x', name: 'X', label: 'X' };
    expect(answerQuestion(q, { type: 'food', choice: other })).toEqual({ next: q });
  });
});

describe('answerQuestion — Refused', () => {
  const formula: FoodChoice = { foodId: 'formula', name: 'Formula', label: 'Formula', unit: 'ml' };
  const amountQuestion = (food: FoodChoice, over: Partial<VoiceQuestion> = {}): VoiceQuestion => ({
    id: 'qa', heard: food.name, food, amountOpen: true, ...over,
  });

  it("should save a refused food as served and not eaten, with its open row's amount", () => {
    expect(answerQuestion(amountQuestion({ ...carrot, seed: true }), { type: 'refused' }))
      .toEqual({ done: { foodId: 'carrot', name: 'Carrot', quantity: 0, unit: 'tsp', acceptance: 'refused', amountUnknown: true } });
    expect(answerQuestion(amountQuestion(formula, { unit: 'ml' }), { type: 'refused' }).done)
      .toEqual({ foodId: 'formula', name: 'Formula', quantity: 0, unit: 'ml', acceptance: 'refused', amountUnknown: true, foodUnit: 'ml' });
  });

  it('should save a refused food with no invented amount', () => {
    const done = answerQuestion(amountQuestion(carrot), { type: 'refused' }).done;
    expect(done).toMatchObject({ amountUnknown: true, quantity: 0 });
  });

  it('should replace an acceptance heard with Refused', () => {
    expect(answerQuestion(amountQuestion(carrot, { acceptance: 'all' }), { type: 'refused' }).done?.acceptance).toBe('refused');
  });

  it("should keep a new product's label on a refused row, so the product is still created", () => {
    const product: ProductLabel = { group: 'grain', allergens: ['apple'], nutrients: null, unit: 'piece', gramsPerPiece: 1.7 };
    const senbei: FoodChoice = { foodId: 'senbei-apple', name: 'Senbei, apple', label: 'Add “Senbei, apple”', isNew: true, unit: 'piece', gramsPerPiece: 1.7, product };
    expect(answerQuestion(amountQuestion(senbei, { unit: 'piece' }), { type: 'refused' }).done)
      .toEqual({ foodId: 'senbei-apple', name: 'Senbei, apple', quantity: 0, unit: 'piece', acceptance: 'refused', amountUnknown: true, product, foodUnit: 'piece' });
  });

  it.each([
    ['refused', { acceptance: 'refused' as const }],
    ['unknown', { acceptance: 'all' as const }],
  ] as const)('should keep the unit asked of a food with no known unit when %s, so the placeholder is never its unit', (type, extra) => {
    const biscuits: FoodChoice = { foodId: 'oat-biscuits', name: 'Oat biscuits', label: 'Oat biscuits' };
    expect(answerQuestion(amountQuestion(biscuits), { type }).done)
      .toEqual({ foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 0, unit: 'tsp', ...extra, amountUnknown: true, unitOpen: true });
  });

  it.each(['refused', 'unknown'] as const)('should not ask the unit again of a food whose unit is known when %s', (type) => {
    expect(answerQuestion(amountQuestion({ ...carrot, seed: true }), { type }).done).not.toHaveProperty('unitOpen');
    expect(answerQuestion(amountQuestion(formula, { unit: 'ml' }), { type }).done).not.toHaveProperty('unitOpen');
  });

  it('should leave a question whose food is still open as it is', () => {
    const q = foodQuestion({ amountOpen: true, quantity: undefined, unit: undefined });
    expect(answerQuestion(q, { type: 'refused' })).toEqual({ next: q });
  });
});

// What the row tells the catalog about the food at Save, never written on the meal.
describe('answerQuestion — how a family food is given, kept on its row', () => {
  const BISCUIT = { one: 'biscuit', other: 'biscuits' };
  const biscuits: FoodChoice = { foodId: 'oat-biscuits', name: 'Oat biscuits', label: 'Add “Oat biscuits”', isNew: true, unit: 'piece', pieceName: BISCUIT };
  const asked = (food: FoodChoice): VoiceQuestion => ({ id: 'qb', heard: 'biscuits', food, amountOpen: true, ...(food.unit ? { unit: food.unit } : {}) });

  it('should copy the unit and noun of a family food onto its row', () => {
    expect(answerQuestion(asked(biscuits), { type: 'amount', quantity: 2 }).done).toEqual({
      foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 2, unit: 'piece', acceptance: 'all', foodUnit: 'piece', pieceName: BISCUIT,
    });
  });

  it.each(['refused', 'unknown'] as const)('should copy them onto a %s row, which has no amount', (type) => {
    expect(answerQuestion(asked(biscuits), { type }).done).toMatchObject({ amountUnknown: true, foodUnit: 'piece', pieceName: BISCUIT });
  });

  it('should copy them when the food is picked with its amount kept', () => {
    const q: VoiceQuestion = { id: 'qp', heard: 'biscuits', amountOpen: false, quantity: 2, unit: 'piece', pick: { kind: 'unknown', choices: [biscuits] } };
    expect(answerQuestion(q, { type: 'food', choice: biscuits }).done).toMatchObject({ quantity: 2, foodUnit: 'piece', pieceName: BISCUIT });
  });

  it('should copy no noun for a food that is not counted', () => {
    const done = answerQuestion(asked({ ...biscuits, unit: 'tsp' }), { type: 'amount', quantity: 1 }).done;
    expect(done).toMatchObject({ foodUnit: 'tsp' });
    expect(done).not.toHaveProperty('pieceName');
  });

  it('should copy nothing for a food of unknown unit', () => {
    const done = answerQuestion(asked({ foodId: 'oat-biscuits', name: 'Oat biscuits', label: 'Oat biscuits' }), { type: 'unknown' }).done;
    expect(done).not.toHaveProperty('foodUnit');
    expect(done).not.toHaveProperty('pieceName');
  });

  // The parent's unit overrides the model's, as on a row whose unit is switched: the model's is never taught.
  describe('when the parent answers in another unit than the model gave', () => {
    const cakes: FoodChoice = { ...biscuits, foodId: 'rice-cakes', name: 'Rice cakes', label: 'Add “Rice cakes”', unit: 'tsp', unitFromModel: true };

    it('should drop the model unit from a row with an amount', () => {
      expect(answerQuestion(asked(cakes), { type: 'amount', quantity: 2, unit: 'piece' }).done).toEqual({
        foodId: 'rice-cakes', name: 'Rice cakes', quantity: 2, unit: 'piece', acceptance: 'all',
      });
    });

    it('should drop the model noun with it', () => {
      expect(answerQuestion(asked(biscuits), { type: 'amount', quantity: 1, unit: 'tsp' }).done).toEqual({
        foodId: 'oat-biscuits', name: 'Oat biscuits', quantity: 1, unit: 'tsp', acceptance: 'all',
      });
    });

    it.each([
      ['unknown', { acceptance: 'all' as const }],
      ['refused', { acceptance: 'refused' as const }],
    ] as const)('should keep the unit picked on a %s row, and teach nothing from the model', (type, extra) => {
      expect(answerQuestion(asked(cakes), { type, unit: 'piece' }).done).toEqual({
        foodId: 'rice-cakes', name: 'Rice cakes', quantity: 0, unit: 'piece', ...extra, amountUnknown: true,
      });
    });

    it('should keep the model unit when the parent picks it back', () => {
      expect(answerQuestion(asked(cakes), { type: 'unknown', unit: 'tsp' }).done).toMatchObject({ unit: 'tsp', foodUnit: 'tsp' });
    });
  });

  it('should copy nothing from a seed food: the seed is its single source', () => {
    const egg: FoodChoice = { foodId: 'egg-whole-boiled', name: 'Whole egg', label: 'Whole egg', unit: 'piece', gramsPerPiece: 59.3, pieceName: { one: 'egg', other: 'eggs' }, seed: true };
    const done = answerQuestion(asked(egg), { type: 'amount', quantity: 1 / 3 }).done;
    expect(done).toEqual({ foodId: 'egg-whole-boiled', name: 'Whole egg', quantity: 1 / 3, unit: 'piece', acceptance: 'all' });
  });
});

describe('answerQuestion — a pick that joins a photo line', () => {
  const PACK = { key: 'pouch', name: 'Pouch', grams: 70, guessed: false };
  const line: MealScale = { one: 12, steps: 'fraction', estimated: true, pack: PACK };
  const open = { amountOpen: true, quantity: undefined, unit: undefined, acceptance: undefined };

  it('should finish at its one, in grams, eaten, with its line', () => {
    const q = foodQuestion({ ...open, pick: { kind: 'variant', choices: [{ ...carrot, scale: line }, pea] } });
    expect(answerQuestion(q, { type: 'food', choice: { ...carrot, scale: line } })).toEqual({
      done: { foodId: 'carrot', name: 'Carrot', quantity: 12, unit: 'g', acceptance: 'all', scale: line },
    });
  });

  it('should keep a spooned seed choice with a photo scale in grams', () => {
    const portion: MealScale = { one: 12, steps: 'fraction', estimated: true };
    const q = foodQuestion({ ...open, pick: { kind: 'variant', choices: [{ ...carrot, unit: 'tsp', scale: portion }, pea] } });
    const done = answerQuestion(q, { type: 'food', choice: { ...carrot, unit: 'tsp', scale: portion } }).done;
    expect(done?.unit).toBe('g');
    expect(done?.quantity).toBe(12);
  });

  it('should start a new product at one bag, counted in pieces', () => {
    const product: ProductLabel = {
      nameJa: '鉄分りんごせんべい', group: 'grain', allergens: [], nutrients: null, unit: 'piece', gramsPerPiece: 1.7, piecesPerPack: 2,
    };
    const bag: MealScale = { one: 1, steps: 'count', estimated: true };
    const choice: FoodChoice = { foodId: 'senbei-iron', name: 'Senbei', label: 'Add “Senbei”', isNew: true, unit: 'piece', gramsPerPiece: 1.7, product, scale: bag, factor: 2 };
    const q = foodQuestion({ ...open, pick: { kind: 'unknown', choices: [choice] } });
    expect(answerQuestion(q, { type: 'food', choice }).done).toEqual({
      foodId: 'senbei-iron', name: 'Senbei', quantity: 2, unit: 'piece', acceptance: 'all', product, scale: bag, foodUnit: 'piece',
    });
  });

  it('should keep what a note says she ate', () => {
    const q = foodQuestion({ ...open, acceptance: 'refused', pick: { kind: 'variant', choices: [{ ...carrot, scale: line }, pea] } });
    expect(answerQuestion(q, { type: 'food', choice: { ...carrot, scale: line } }).done).toMatchObject({ quantity: 12, acceptance: 'refused' });
  });

  it('should keep an amount written on the photos over the line', () => {
    const q = foodQuestion({ amountOpen: false, quantity: 3, unit: 'tsp', pick: { kind: 'variant', choices: [{ ...carrot, scale: line }, pea] } });
    const { done } = answerQuestion(q, { type: 'food', choice: { ...carrot, scale: line } });
    expect(done).toMatchObject({ foodId: 'carrot', quantity: 3, unit: 'tsp' });
    expect(done).not.toHaveProperty('scale');
  });
});
