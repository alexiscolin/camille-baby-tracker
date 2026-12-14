import { describe, expect, it } from 'vitest';
import type { FoodChoice, VoiceQuestion } from '../types/voice-meal';
import type { MealItem, MealScale, ProductLabel } from '../types/food';
import { amountUnit, answerQuestion, askRow, splitAsked, swapChoice } from './voice-meal-questions';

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

  // Where its words came from goes with them onto the row: a plate's egg was seen, never heard.
  it('should carry where the words came from onto the row', () => {
    const seen: VoiceQuestion = { id: 'q', heard: 'たまご', heardIn: 'photo', amountOpen: true, pick: { kind: 'variant', choices: [carrot, pea] } };
    expect(answerQuestion(seen, { type: 'food', choice: pea }).done).toMatchObject({ heard: 'たまご', heardIn: 'photo' });
  });

  it('should record a kept amount as eaten, all of it, when nothing was heard about it', () => {
    const r = answerQuestion(foodQuestion({ acceptance: undefined }), { type: 'food', choice: carrot });
    expect(r.done).toEqual({ foodId: 'carrot', name: 'Carrot', quantity: 2, unit: 'tsp', acceptance: 'all' });
  });

  // The amount is asked on the food's own row, the meal's one amount UI, where the question stood:
  // the variants stay on it, so a wrong one is swapped there, never removed and typed again.
  it('should make the food picked its row, still asking how much, with the variants and the words heard', () => {
    const q = foodQuestion({ amountOpen: true, quantity: undefined, unit: undefined, seq: 3 });
    expect(answerQuestion(q, { type: 'food', choice: { ...pea, seed: true } })).toEqual({
      done: {
        foodId: 'pea', name: 'Pea', quantity: 0, unit: 'tsp', acceptance: 'most', amountOpen: true,
        heard: 'carrot', choices: [carrot, pea], seq: 3,
      },
    });
  });

  // A food of a jar is never dosed by a guess, and a number tapped for it would be one: its amount
  // is not known, which is true, and blocks nothing. What she ate of the jar is set on joining it.
  it('should make a pack\'s food, once picked, its row with the amount not known, part of its pack', () => {
    const q = foodQuestion({ amountOpen: true, quantity: undefined, unit: undefined, acceptance: undefined, pack: { key: 'jar', name: 'Jar' } });
    expect(answerQuestion(q, { type: 'food', choice: { ...pea, seed: true } }).done).toEqual({
      foodId: 'pea', name: 'Pea', quantity: 0, unit: 'tsp', acceptance: 'all', amountUnknown: true,
      heard: 'carrot', choices: [carrot, pea], partOf: { key: 'jar', name: 'Jar' },
    });
  });

  // A note on the jar said how much: kept, still the jar's, refused and removed with it.
  it('should keep an amount said of a pack\'s food, still part of its pack', () => {
    const q = foodQuestion({ pack: { key: 'jar', name: 'Jar' } });
    expect(answerQuestion(q, { type: 'food', choice: pea }).done).toEqual({
      foodId: 'pea', name: 'Pea', quantity: 2, unit: 'tsp', acceptance: 'most',
      heard: 'carrot', choices: [carrot, pea], partOf: { key: 'jar', name: 'Jar' },
    });
  });

  it('should keep asking how a pack\'s food is given when its unit is not known, its amount still not known', () => {
    const q = foodQuestion({ amountOpen: true, quantity: undefined, unit: undefined, pack: { key: 'jar', name: 'Jar' } });
    expect(answerQuestion(q, { type: 'food', choice: pea }).done).toMatchObject({ amountUnknown: true, unitOpen: true, partOf: { key: 'jar', name: 'Jar' } });
  });

  it('should keep no variants on a row picked from a single answer', () => {
    const q = foodQuestion({ amountOpen: true, quantity: undefined, unit: undefined, pick: { kind: 'unknown', choices: [pea] } });
    expect(answerQuestion(q, { type: 'food', choice: pea }).done).not.toHaveProperty('choices');
  });

  it('should ask a family food with no unit how it is given, on its row', () => {
    const q = foodQuestion({ amountOpen: true, quantity: undefined, unit: undefined });
    expect(answerQuestion(q, { type: 'food', choice: pea }).done).toMatchObject({ amountOpen: true, unitOpen: true, unit: 'tsp', quantity: 0 });
  });

  it('should keep the unit to ask in once the food is picked', () => {
    const q = foodQuestion({ amountOpen: true, quantity: undefined, unit: 'ml' });
    const { done } = answerQuestion(q, { type: 'food', choice: pea });
    expect(done).toMatchObject({ foodId: 'pea', amountOpen: true, unit: 'ml' });
    expect(done).not.toHaveProperty('unitOpen');
  });

  it('should ask the amount in the picked food natural unit when none was said', () => {
    const senbei: FoodChoice = { foodId: 'yasai-haihain', name: 'Haihain', label: 'Haihain', unit: 'piece' };
    const q = foodQuestion({ amountOpen: true, quantity: undefined, unit: undefined, pick: { kind: 'variant', choices: [senbei, pea] } });
    expect(answerQuestion(q, { type: 'food', choice: senbei }).done).toMatchObject({ foodId: 'yasai-haihain', unit: 'piece' });
    expect(answerQuestion(q, { type: 'food', choice: pea }).done).toMatchObject({ unitOpen: true });
  });

  it('should keep the unit said over the picked food natural unit', () => {
    const senbei: FoodChoice = { foodId: 'yasai-haihain', name: 'Haihain', label: 'Haihain', unit: 'piece' };
    const q = foodQuestion({ amountOpen: true, quantity: undefined, unit: 'tsp', pick: { kind: 'variant', choices: [senbei] } });
    expect(answerQuestion(q, { type: 'food', choice: senbei }).done?.unit).toBe('tsp');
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
      expect(answerQuestion(kept(30, 'piece', [strawberry]), { type: 'food', choice: strawberry }).done)
        .toMatchObject({ foodId: 'strawberry', amountOpen: true, unit: 'piece', quantity: 0 });
    });

    it('should ask again in the natural unit when the unit does not fit the food picked', () => {
      expect(answerQuestion(kept(3, 'piece', [shoyu]), { type: 'food', choice: shoyu }).done)
        .toMatchObject({ foodId: 'senbei-shoyu', amountOpen: true, unit: 'tsp', quantity: 0 });
      expect(answerQuestion(kept(2, 'piece', [milk]), { type: 'food', choice: milk }).done).toMatchObject({ amountOpen: true, unit: 'ml' });
      expect(answerQuestion(kept(100, 'ml', [strawberry]), { type: 'food', choice: strawberry }).done)
        .toMatchObject({ amountOpen: true, unit: 'piece' });
    });

    it('should ask an open amount in the natural unit when the unit said does not fit the food picked', () => {
      const q = foodQuestion({ amountOpen: true, quantity: undefined, unit: 'piece', pick: { kind: 'variant', choices: [shoyu] } });
      expect(answerQuestion(q, { type: 'food', choice: shoyu }).done?.unit).toBe('tsp');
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

  it('should ignore a food answer that is not among the choices', () => {
    const q = foodQuestion();
    const other: FoodChoice = { foodId: 'x', name: 'X', label: 'X' };
    expect(answerQuestion(q, { type: 'food', choice: other })).toEqual({ next: q });
  });
});

// A question whose food is known asks only how much: it is that food's row, asking, as a food typed
// in is. What was heard stays, else all of it, as a typed row starts.
describe('askRow', () => {
  const asked = (food: FoodChoice, over: Partial<VoiceQuestion> = {}): VoiceQuestion & { food: FoodChoice } => ({
    id: 'qa', heard: 'un peu de carotte', food, amountOpen: true, ...over,
  });

  it('should ask a seed food in spoons, with the words heard, where its question stood', () => {
    expect(askRow(asked({ ...carrot, seed: true }, { seq: 4 }))).toEqual({
      foodId: 'carrot', name: 'Carrot', quantity: 0, unit: 'tsp', acceptance: 'all', amountOpen: true, heard: 'un peu de carotte', seq: 4,
    });
  });

  it('should keep what she was heard to eat', () => {
    expect(askRow(asked({ ...carrot, seed: true }, { acceptance: 'taste' })).acceptance).toBe('taste');
  });

  it('should ask in the unit the question asks in', () => {
    expect(askRow(asked(pea, { unit: 'ml' }))).toMatchObject({ unit: 'ml', amountOpen: true });
  });

  it('should ask a family food with no unit how it is given, its unit a placeholder', () => {
    const biscuits: FoodChoice = { foodId: 'oat-biscuits', name: 'Oat biscuits', label: 'Oat biscuits' };
    expect(amountUnit(asked(biscuits))).toBeNull();
    expect(askRow(asked(biscuits))).toMatchObject({ unit: 'tsp', unitOpen: true, amountOpen: true, quantity: 0 });
  });

  it("should carry a new product's label onto its row, so the product is created on Save", () => {
    const product: ProductLabel = { group: 'grain', allergens: ['apple'], nutrients: null, unit: 'piece', gramsPerPiece: 1.7 };
    const senbei: FoodChoice = { foodId: 'senbei-apple', name: 'Senbei, apple', label: 'Add “Senbei, apple”', isNew: true, unit: 'piece', gramsPerPiece: 1.7, product };
    expect(askRow(asked(senbei, { unit: 'piece' }))).toMatchObject({ product, foodUnit: 'piece' });
  });

  // What the row tells the catalog about the food at Save, never written on the meal.
  describe('how a family food is given, kept on its row', () => {
    const BISCUIT = { one: 'biscuit', other: 'biscuits' };
    const biscuits: FoodChoice = { foodId: 'oat-biscuits', name: 'Oat biscuits', label: 'Add “Oat biscuits”', isNew: true, unit: 'piece', pieceName: BISCUIT };

    it('should copy the unit and noun of a family food onto its row', () => {
      expect(askRow(asked(biscuits, { unit: 'piece' }))).toMatchObject({ unit: 'piece', foodUnit: 'piece', pieceName: BISCUIT });
    });

    it('should copy them when the food is picked with its amount kept', () => {
      const q: VoiceQuestion = { id: 'qp', heard: 'biscuits', amountOpen: false, quantity: 2, unit: 'piece', pick: { kind: 'unknown', choices: [biscuits] } };
      expect(answerQuestion(q, { type: 'food', choice: biscuits }).done).toMatchObject({ quantity: 2, foodUnit: 'piece', pieceName: BISCUIT });
    });

    it('should copy no noun for a food that is not counted', () => {
      const row = askRow(asked({ ...biscuits, unit: 'tsp' }, { unit: 'tsp' }));
      expect(row).toMatchObject({ foodUnit: 'tsp' });
      expect(row).not.toHaveProperty('pieceName');
    });

    it('should copy nothing for a food of unknown unit', () => {
      const row = askRow(asked({ foodId: 'oat-biscuits', name: 'Oat biscuits', label: 'Oat biscuits' }));
      expect(row).not.toHaveProperty('foodUnit');
      expect(row).not.toHaveProperty('pieceName');
    });

    // Asked in another unit than the model gave (the one said, which fits): the model's is not taught.
    it('should copy nothing when the row asks in another unit than the model gave', () => {
      const row = askRow(asked(biscuits, { unit: 'tsp' }));
      expect(row).not.toHaveProperty('foodUnit');
      expect(row).not.toHaveProperty('pieceName');
    });

    it('should copy nothing from a seed food: the seed is its single source', () => {
      const egg: FoodChoice = { foodId: 'egg-whole-boiled', name: 'Whole egg', label: 'Whole egg', unit: 'piece', gramsPerPiece: 59.3, pieceName: { one: 'egg', other: 'eggs' }, seed: true };
      const row = askRow(asked(egg, { unit: 'piece' }));
      expect(row).not.toHaveProperty('foodUnit');
      expect(row).not.toHaveProperty('pieceName');
    });
  });
});

describe('splitAsked', () => {
  it('should make a question whose food is known its row, and keep a food to pick a question', () => {
    const amount: VoiceQuestion = { id: 'qa', heard: 'carotte', food: { ...carrot, seed: true }, amountOpen: true, seq: 1 };
    const pick = foodQuestion({ seq: 2 });
    expect(splitAsked([amount, pick])).toEqual({ rows: [askRow({ ...amount, food: amount.food! })], picks: [pick] });
  });

  // A refusal heard is not tapped: the row waits for the parent's, its Refused already lit.
  it('should make a food heard refused its row, still waiting for a tap', () => {
    const amount: VoiceQuestion = { id: 'qa', heard: 'carotte', food: { ...carrot, seed: true }, amountOpen: true, acceptance: 'refused' };
    expect(splitAsked([amount]).rows[0]).toMatchObject({ acceptance: 'refused', amountOpen: true, refusalHeard: true });
  });

  // « Add “Rice cakes” » alone only confirmed the name, which the row shows before its amount is tapped.
  describe('a new food that is the only answer', () => {
    const cakes: FoodChoice = { foodId: 'rice-cakes', name: 'Rice cakes', label: 'Add “Rice cakes”', isNew: true, unit: 'piece' };
    const unknown = (choices: FoodChoice[], over: Partial<VoiceQuestion> = {}): VoiceQuestion => ({
      id: 'qn', heard: 'des galettes de riz', amountOpen: true, pick: { kind: 'unknown', choices }, seq: 5, ...over,
    });

    it('should land as its row, asking how much in its unit', () => {
      expect(splitAsked([unknown([cakes])])).toEqual({
        rows: [{ foodId: 'rice-cakes', name: 'Rice cakes', quantity: 0, unit: 'piece', acceptance: 'all', amountOpen: true, heard: 'des galettes de riz', seq: 5, foodUnit: 'piece' }],
        picks: [],
      });
    });

    // The tap on the amount is the confirmation: an amount said is asked again, in the unit said.
    it('should still ask the amount said, so a tap confirms the food', () => {
      const { rows } = splitAsked([unknown([cakes], { amountOpen: false, quantity: 2, unit: 'piece' })]);
      expect(rows[0]).toMatchObject({ quantity: 0, unit: 'piece', amountOpen: true });
    });

    it('should keep a question with another food offered beside the new one', () => {
      const q = unknown([carrot, cakes]);
      expect(splitAsked([q]).picks).toEqual([q]);
    });

    it('should keep a question whose only answer is a food of the list', () => {
      const q = unknown([carrot]);
      expect(splitAsked([q]).picks).toEqual([q]);
    });

    // A photo's product joins a line at an estimate: that is a confirmation the parent gives with a tap.
    it('should keep a question whose new food would join a photo line', () => {
      const q = unknown([{ ...cakes, scale: { one: 1, steps: 'count', estimated: true } }]);
      expect(splitAsked([q]).picks).toEqual([q]);
    });

    // Heard refused, its Add is the one tap confirming a food that is created on Save.
    it('should keep a question for a new food heard refused', () => {
      const q = unknown([cakes], { acceptance: 'refused' });
      expect(splitAsked([q])).toEqual({ rows: [], picks: [q] });
    });

    // A jar's ingredient the list lacks (チキンエキス) is the jar's: confirmed in one tap, its amount not
    // known, refused and removed with its jar. As a row of its own it would ask a dose nobody knows
    // and stay eaten when the jar is refused.
    it('should keep a question for a pack\'s new food, which a tap makes part of its pack', () => {
      const extract: FoodChoice = { foodId: 'chicken-extract', name: 'Chicken extract', label: 'Add “Chicken extract”', isNew: true };
      const q = unknown([extract], { heard: 'チキンエキス', pack: { key: 'jar', name: 'Jar' } });
      expect(splitAsked([q])).toEqual({ rows: [], picks: [q] });
      expect(answerQuestion(q, { type: 'food', choice: extract }).done)
        .toMatchObject({ foodId: 'chicken-extract', amountUnknown: true, partOf: { key: 'jar', name: 'Jar' } });
    });
  });
});

// The variants a pick offered stay on its row: a wrong one is swapped in place.
describe('swapChoice', () => {
  const yolk: FoodChoice = { foodId: 'egg-yolk', name: 'Egg yolk', label: 'Egg yolk', unit: 'piece', gramsPerPiece: 17, seed: true };
  const whole: FoodChoice = { foodId: 'egg-whole-boiled', name: 'Whole egg', label: 'Whole egg', unit: 'piece', gramsPerPiece: 59.3, seed: true };
  const shoyu: FoodChoice = { foodId: 'senbei-shoyu', name: 'Shoyu senbei', label: 'Shoyu senbei', seed: true };
  const row = (over: Partial<MealItem> = {}): MealItem => ({
    foodId: 'egg-yolk', name: 'Egg yolk', quantity: 0.5, unit: 'piece', acceptance: 'half', heard: "de l'œuf", choices: [yolk, whole], seq: 2, ...over,
  });

  it('should change the food and keep the amount, what she ate, the words heard and the place', () => {
    expect(swapChoice(row(), whole)).toEqual(row({ foodId: 'egg-whole-boiled', name: 'Whole egg' }));
  });

  it('should keep a row still asking how much, asking', () => {
    expect(swapChoice(row({ quantity: 0, amountOpen: true }), whole)).toEqual(row({ foodId: 'egg-whole-boiled', name: 'Whole egg', quantity: 0, amountOpen: true }));
  });

  it('should keep an amount not known, not known', () => {
    expect(swapChoice(row({ quantity: 0, amountUnknown: true }), whole)).toMatchObject({ foodId: 'egg-whole-boiled', amountUnknown: true });
  });

  // A jar's chicken swapped for another: still the jar's, its amount still not known, never asked again
  // even when the food swapped in takes another unit.
  it('should keep a jar food\'s amount not known, and its jar, when the variant swapped in takes another unit', () => {
    const partOf = { key: 'jar', name: 'Jar' };
    const swapped = swapChoice(row({ quantity: 0, amountUnknown: true, partOf }), shoyu);
    expect(swapped).toMatchObject({ foodId: 'senbei-shoyu', amountUnknown: true, partOf });
    expect(swapped).not.toHaveProperty('amountOpen');
  });

  // 3 eggs are not 3 shoyu senbei, nor 30 strawberries 30 anything: never an amount the new food does not take.
  it('should ask the amount again, in the new food\'s own unit, when it does not fit the new food', () => {
    const swapped = swapChoice(row({ quantity: 2 }), shoyu);
    expect(swapped).toMatchObject({ foodId: 'senbei-shoyu', quantity: 0, unit: 'tsp', amountOpen: true, acceptance: 'half' });
    expect(swapped).not.toHaveProperty('unitOpen');
  });

  it('should ask how the new food is given only when it has no unit known', () => {
    const kiwi: FoodChoice = { foodId: 'kiwi-gold', name: 'Gold kiwi', label: 'Add “Gold kiwi”', isNew: true };
    const asking = row({ foodId: 'kiwi-gold', name: 'Gold kiwi', quantity: 0, unit: 'tsp', amountOpen: true, unitOpen: true });
    expect(swapChoice(asking, kiwi)).toMatchObject({ unit: 'tsp', amountOpen: true, unitOpen: true });
    const egg = swapChoice(asking, whole);
    expect(egg).toMatchObject({ foodId: 'egg-whole-boiled', unit: 'piece', amountOpen: true });
    expect(egg).not.toHaveProperty('unitOpen');
  });

  it('should take how the new food is given, and leave the old one\'s behind', () => {
    const BISCUIT = { one: 'biscuit', other: 'biscuits' };
    const product: ProductLabel = { group: 'grain', allergens: [], nutrients: null, unit: 'piece', gramsPerPiece: 1.7 };
    const biscuits: FoodChoice = { foodId: 'oat-biscuits', name: 'Oat biscuits', label: 'Add “Oat biscuits”', isNew: true, unit: 'piece', pieceName: BISCUIT, product };
    const swapped = swapChoice(row({ quantity: 2, foodUnit: 'piece', pieceName: { one: 'x', other: 'xs' }, pieceGrams: 12, remembered: true }), biscuits);
    expect(swapped).toMatchObject({ foodId: 'oat-biscuits', quantity: 2, unit: 'piece', foodUnit: 'piece', pieceName: BISCUIT, product });
    expect(swapped).not.toHaveProperty('pieceGrams');
    expect(swapped).not.toHaveProperty('remembered');
    expect(swapChoice(swapped, yolk)).not.toHaveProperty('product');
    expect(swapChoice(swapped, yolk)).not.toHaveProperty('foodUnit');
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
