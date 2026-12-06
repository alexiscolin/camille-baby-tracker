import type { FoodUnit, MealItem, MealScale } from '../types/food';
import type { FoodChoice, VoiceAnswer, VoiceQuestion } from '../types/voice-meal';
import { fitsFood, validAmount, type AmountFood } from './voice-meal-amount';
import { newMealItem } from './natural-unit';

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

/**
 * The unit to ask an open amount in: the unit said when it fits the food (only its number was off:
 * « 400 ml »), else the food's natural unit. None: teaspoons, see amountUnit.
 */
export function askedUnit(said: FoodUnit | undefined, food: AmountFood | undefined): FoodUnit | undefined {
  return said && isAmountUnit(said) && fitsFood(said, food) ? said : food?.unit;
}

/** The unit an open amount is asked in, and saved in. */
export const amountUnit = (q: VoiceQuestion): AmountUnit => (q.unit && isAmountUnit(q.unit) ? q.unit : 'tsp');

function toRow(food: FoodChoice, q: VoiceQuestion, quantity: number, unit: MealItem['unit']): MealItem {
  const row: MealItem = { foodId: food.foodId, name: food.name, quantity, unit };
  if (q.acceptance) row.acceptance = q.acceptance;
  if (food.product) row.product = food.product;
  return row;
}

/**
 * A pick that joins a photo line: at `factor` times its line's one (one bag of a product, in its
 * pieces), in grams for a pack's row or a portion; eaten, unless a note said otherwise.
 */
function lineRow(food: FoodChoice, q: VoiceQuestion, scale: MealScale): MealItem {
  const unit = !scale.pack && food.unit ? food.unit : 'g';
  return { ...toRow(food, { ...q, acceptance: q.acceptance ?? 'all' }, scale.one * (food.factor ?? 1), unit), scale };
}

/** Applies one tap to a question: a finished row, a still-open question, or nothing (removed). */
export function answerQuestion(q: VoiceQuestion, a: VoiceAnswer): { done?: MealItem; next?: VoiceQuestion } {
  if (a.type === 'remove') return {};

  // The amount asked is what she ate, all of it: it answers any acceptance heard with it, and says
  // so, or the eaten share would only ever count refusals.
  if (a.type === 'amount') {
    if (!q.food) return { next: q };
    return { done: toRow(q.food, { ...q, acceptance: 'all' }, a.quantity, amountUnit(q)) };
  }

  // Served, not eaten: the food's default amount, as when added by hand, so it counts as tried.
  if (a.type === 'refused') {
    if (!q.food) return { next: q };
    const { quantity, unit } = newMealItem({ id: q.food.foodId, name: q.food.name, unit: q.food.unit });
    return { done: toRow(q.food, { ...q, acceptance: 'refused' }, quantity, unit) };
  }

  if (!q.pick?.choices.some((c) => c.foodId === a.choice.foodId)) return { next: q };
  // A kept amount was checked against the model's guess: 30 baby senbei are not 30 shoyu senbei.
  const kept = q.amountOpen || q.quantity === undefined || !q.unit ? null : validAmount(q.quantity, q.unit, a.choice);
  if (kept) return { done: toRow(a.choice, q, kept.quantity, kept.unit) };
  if (a.choice.scale) return { done: lineRow(a.choice, q, a.choice.scale) };
  const next: VoiceQuestion = { ...q, food: a.choice, amountOpen: true };
  delete next.pick;
  delete next.quantity;
  // In the unit said when it fits the picked food, else in its natural unit (a senbei in pieces).
  const unit = askedUnit(q.unit, a.choice);
  if (unit) next.unit = unit;
  else delete next.unit;
  return { next };
}
