import type { MealItem } from '../types/food';
import type { FoodChoice, VoiceAnswer, VoiceQuestion } from '../types/voice-meal';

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
    return { done: toRow(q.food, q, a.quantity, 'tsp') };
  }

  if (!q.pick?.choices.some((c) => c.foodId === a.choice.foodId)) return { next: q };
  if (!q.amountOpen && q.quantity !== undefined && q.unit) {
    return { done: toRow(a.choice, q, q.quantity, q.unit) };
  }
  const next: VoiceQuestion = { ...q, food: a.choice, amountOpen: true };
  delete next.pick;
  return { next };
}
