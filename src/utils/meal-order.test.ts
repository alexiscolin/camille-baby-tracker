import { describe, it, expect } from 'vitest';
import { inListOrder, mealEntries, placeDraft } from './meal-order';
import type { MealItem } from '../types/food';
import type { VoiceQuestion } from '../types/voice-meal';

const row = (foodId: string, over: Partial<MealItem> = {}): MealItem => ({ foodId, name: foodId, quantity: 1, unit: 'tsp', ...over });
const question = (id: string, over: Partial<VoiceQuestion> = {}): VoiceQuestion => ({ id, heard: id, amountOpen: true, ...over });
const PACK = { key: 'jar', name: 'Jar', grams: 80, guessed: false };
const inJar = (foodId: string, seq: number): MealItem =>
  row(foodId, { unit: 'g', seq, scale: { one: 20, steps: 'fraction', estimated: true, pack: PACK } });

describe('placeDraft', () => {
  it('should number a draft\'s rows and questions in the order they were said, from the first free place', () => {
    const placed = placeDraft({
      ready: [row('carrot'), row('banana')],
      questions: [question('q-egg', { afterRows: 1 }), question('q-rice', { afterRows: 2 })],
    }, 5);
    expect(placed.ready.map((r) => [r.foodId, r.seq])).toEqual([['carrot', 5], ['banana', 7]]);
    expect(placed.questions.map((q) => [q.id, q.seq])).toEqual([['q-egg', 6], ['q-rice', 8]]);
    expect(placed.next).toBe(9);
  });

  it('should put a question that does not say where it was said after the draft\'s rows', () => {
    const placed = placeDraft({ ready: [row('carrot')], questions: [question('q-egg')] }, 0);
    expect(placed.questions[0].seq).toBe(1);
  });

  it('should keep nothing of the draft\'s own bookkeeping on a question', () => {
    const placed = placeDraft({ ready: [], questions: [question('q-egg', { afterRows: 0 })] }, 0);
    expect(placed.questions[0]).not.toHaveProperty('afterRows');
  });
});

describe('mealEntries', () => {
  it('should draw typed rows, photo lines and questions as one list, in the order they came', () => {
    const items = [row('rice', { seq: 0 }), inJar('carrot', 1), inJar('kabocha', 2), row('natto', { seq: 5 })];
    const entries = mealEntries(items, [question('q-chicken', { seq: 3 }), question('q-egg', { seq: 6 })]);
    expect(entries.map((e) => (e.kind === 'row' ? e.item.foodId : e.kind === 'line' ? e.line.id : e.question.id)))
      .toEqual(['rice', 'pack|jar', 'q-chicken', 'natto', 'q-egg']);
  });

  // A row answered from a question takes its place, though it joined the meal last.
  it('should draw a row where its place says, not where it sits in the meal', () => {
    const entries = mealEntries([row('rice', { seq: 0 }), row('natto', { seq: 2 }), row('carrot', { seq: 1 })], []);
    expect(entries.map((e) => e.kind === 'row' && e.item.foodId)).toEqual(['rice', 'carrot', 'natto']);
  });

  it('should draw a pack\'s line at its first food', () => {
    const entries = mealEntries([row('rice', { seq: 2 }), inJar('carrot', 1), inJar('kabocha', 3)], []);
    expect(entries.map((e) => e.kind)).toEqual(['line', 'row']);
  });

  it('should keep the meal\'s order for rows with no place yet, questions after them', () => {
    const entries = mealEntries([row('rice'), row('natto')], [question('q-b'), question('q-a')]);
    expect(entries.map((e) => (e.kind === 'row' ? e.item.foodId : e.kind === 'question' ? e.question.id : ''))).toEqual(['rice', 'natto', 'q-b', 'q-a']);
  });
});

describe('inListOrder', () => {
  // Saved without its lines, a meal reopens as plain rows in this order: the order it was seen in.
  it('should give the meal\'s rows as the list draws them, a line\'s rows together', () => {
    const items = [inJar('carrot', 0), row('rice', { seq: 3 }), row('natto', { seq: 1 }), inJar('chicken', 4)];
    expect(inListOrder(items).map((r) => r.foodId)).toEqual(['carrot', 'chicken', 'natto', 'rice']);
  });
});
