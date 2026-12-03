import { describe, expect, it } from 'vitest';
import type { FoodChoice, VoiceQuestion } from '../types/voice-meal';
import { answerQuestion } from './voice-meal-questions';

const carrot: FoodChoice = { foodId: 'carrot', name: 'Carrot', label: 'Carrot' };
const pea: FoodChoice = { foodId: 'pea', name: 'Pea', label: 'Pea' };

const foodQuestion = (over: Partial<VoiceQuestion> = {}): VoiceQuestion => ({
  id: 'q1', heard: 'carrot', pick: { kind: 'variant', choices: [carrot, pea] }, amountOpen: false,
  quantity: 2, unit: 'tsp', acceptance: 'most', ...over,
});

describe('answerQuestion', () => {
  it('should turn a food answer into a row when the amount is known', () => {
    const r = answerQuestion(foodQuestion(), { type: 'food', choice: carrot });
    expect(r).toEqual({ done: { foodId: 'carrot', name: 'Carrot', quantity: 2, unit: 'tsp', acceptance: 'most' } });
  });

  it('should omit acceptance when absent', () => {
    const r = answerQuestion(foodQuestion({ acceptance: undefined }), { type: 'food', choice: carrot });
    expect(r.done).toEqual({ foodId: 'carrot', name: 'Carrot', quantity: 2, unit: 'tsp' });
    expect(r.done).not.toHaveProperty('acceptance');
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

  it('should turn an amount answer into a tsp row', () => {
    const q: VoiceQuestion = { id: 'q2', heard: 'pea', food: pea, amountOpen: true, acceptance: 'most' };
    expect(answerQuestion(q, { type: 'amount', quantity: 0.5 })).toEqual({
      done: { foodId: 'pea', name: 'Pea', quantity: 0.5, unit: 'tsp', acceptance: 'most' },
    });
  });

  it.each([['ml', 100], ['piece', 2]] as const)('should turn an amount answer into a %s row when the question asks in it', (unit, quantity) => {
    const q: VoiceQuestion = { id: 'q3', heard: 'du lait', food: pea, amountOpen: true, unit };
    expect(answerQuestion(q, { type: 'amount', quantity })).toEqual({
      done: { foodId: 'pea', name: 'Pea', quantity, unit },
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
