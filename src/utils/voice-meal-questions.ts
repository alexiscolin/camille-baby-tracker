import type { FoodUnit, MealItem } from '../types/food';
import type { FoodChoice, VoiceAnswer, VoiceQuestion } from '../types/voice-meal';

/**
 * Amounts offered when one must be asked: in the unit said when only its number was off (over the
 * ceiling), else in the food's natural unit, else in teaspoons. Grams have no set of their own and
 * are asked in teaspoons.
 */
export const AMOUNT_OPTIONS = {
  tsp: [0.5, 1, 2, 3],
  ml: [50, 100, 150, 200],
  piece: [1, 2, 3, 4],
} as const satisfies Partial<Record<FoodUnit, readonly number[]>>;
export type AmountUnit = keyof typeof AMOUNT_OPTIONS;

export const isAmountUnit = (unit: FoodUnit): unit is AmountUnit => unit in AMOUNT_OPTIONS;

/** The unit an open amount is asked in, and saved in. */
export const amountUnit = (q: VoiceQuestion): AmountUnit => (q.unit && isAmountUnit(q.unit) ? q.unit : 'tsp');

function toRow(food: FoodChoice, q: VoiceQuestion, quantity: number, unit: MealItem['unit']): MealItem {
  const row: MealItem = { foodId: food.foodId, name: food.name, quantity, unit };
  if (q.acceptance) row.acceptance = q.acceptance;
  return row;
}

/** Applies one tap to a question: a finished row, a still-open question, or nothing (removed). */
export function answerQuestion(q: VoiceQuestion, a: VoiceAnswer): { done?: MealItem; next?: VoiceQuestion } {
  if (a.type === 'remove') return {};

  if (a.type === 'amount') {
    if (!q.food) return { next: q };
    return { done: toRow(q.food, q, a.quantity, amountUnit(q)) };
  }

  if (!q.pick?.choices.some((c) => c.foodId === a.choice.foodId)) return { next: q };
  if (!q.amountOpen && q.quantity !== undefined && q.unit) {
    return { done: toRow(a.choice, q, q.quantity, q.unit) };
  }
  const next: VoiceQuestion = { ...q, food: a.choice, amountOpen: true };
  delete next.pick;
  // Nothing said: the amount is asked in the picked food's natural unit (a senbei in pieces).
  if (!next.unit && a.choice.unit) next.unit = a.choice.unit;
  return { next };
}
