import type { FoodUnit, MealItem, MealScale } from '../types/food';
import type { FoodChoice, VoiceAnswer, VoiceQuestion } from '../types/voice-meal';
import { fitsFood, validAmount, type AmountFood } from './voice-meal-amount';
import { allergenLabel } from './allergens';

/** The units a question can be asked in. Grams have none of their own and are asked in teaspoons. */
export const ASKED_UNITS = ['tsp', 'ml', 'piece'] as const;
export type AmountUnit = (typeof ASKED_UNITS)[number];

export const isAmountUnit = (unit: FoodUnit): unit is AmountUnit => (ASKED_UNITS as readonly FoodUnit[]).includes(unit);

/**
 * The unit to ask an open amount in: the unit said when it fits the food (only its number was off:
 * « 400 ml »), else the food's natural unit. None: see amountUnit.
 */
export function askedUnit(said: FoodUnit | undefined, food: AmountFood | undefined): FoodUnit | undefined {
  return said && isAmountUnit(said) && fitsFood(said, food) ? said : food?.unit;
}

/**
 * The unit an open amount is asked in, and saved in: the question's own, else teaspoons for a seed
 * food (spooned). None for a family food of unknown unit: the parent says how it is given.
 */
export const amountUnit = (q: VoiceQuestion): AmountUnit | null => {
  if (q.unit && isAmountUnit(q.unit)) return q.unit;
  return q.food?.seed ? 'tsp' : null;
};

/**
 * How a row's food is given, kept on the row in memory for Save to teach a family food with no
 * unit yet: its choice's unit (the model's judgment, or a label's), and its noun when counted.
 * Nothing for a seed food: the seed is the single source of its unit and noun.
 */
export function givenFields(food: Pick<FoodChoice, 'unit' | 'pieceName' | 'seed'>): Pick<MealItem, 'foodUnit' | 'pieceName'> {
  if (food.seed || !food.unit) return {};
  return { foodUnit: food.unit, ...(food.unit === 'piece' && food.pieceName ? { pieceName: food.pieceName } : {}) };
}

function toRow(food: FoodChoice, q: VoiceQuestion, quantity: number, unit: MealItem['unit'], given = true): MealItem {
  const row: MealItem = { foodId: food.foodId, name: food.name, quantity, unit, ...(given ? givenFields(food) : {}) };
  if (q.acceptance) row.acceptance = q.acceptance;
  if (food.product) row.product = food.product;
  return row;
}

/**
 * The row an amount question becomes, in the unit it was answered in. How its food is given is
 * kept only when that is the food's own unit: a parent who answered in another unit overrode the
 * model, as on a row whose unit is switched, so the model's unit and noun are never taught.
 */
const askedRow = (food: FoodChoice, q: VoiceQuestion, quantity: number, unit: FoodUnit): MealItem =>
  toRow(food, q, quantity, unit, unit === food.unit);

/**
 * A pick that joins a photo line: at `factor` times its line's one (one bag of a product, in its
 * pieces), in grams for a pack's row or a portion; eaten, unless a note said otherwise.
 */
function lineRow(food: FoodChoice, q: VoiceQuestion, scale: MealScale): MealItem {
  const unit = !scale.pack && (food.unit === 'piece' || food.unit === 'ml') ? food.unit : 'g';
  return { ...toRow(food, { ...q, acceptance: q.acceptance ?? 'all' }, scale.one * (food.factor ?? 1), unit), scale };
}

/** Words as a sentence says them: « egg », « wheat and milk », « wheat, milk and egg ». */
function inWords(words: readonly string[]): string {
  return words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}

/** The allergens a question's food would be the family's first of, in a sentence's words; null when none. */
export function firstAllergenWords(q: Pick<VoiceQuestion, 'firstAllergens'>): string | null {
  return q.firstAllergens?.length ? inWords(q.firstAllergens.map((a) => allergenLabel(a).toLowerCase())) : null;
}

/**
 * What a question asks about, as a title the parent recognises: the allergen it would be a first
 * of (« Chicken »: the pack's label says 鶏肉), else the words heard or read.
 */
export function questionSubject(q: Pick<VoiceQuestion, 'firstAllergens' | 'heard'>): string {
  const first = firstAllergenWords(q);
  return first ? `${first[0].toUpperCase()}${first.slice(1)}` : `« ${q.heard} »`;
}

/** Applies one tap to a question: a finished row, a still-open question, or nothing (removed). */
export function answerQuestion(q: VoiceQuestion, a: VoiceAnswer): { done?: MealItem; next?: VoiceQuestion } {
  if (a.type === 'remove') return {};

  // The amount asked is what she ate, all of it: it answers any acceptance heard with it, and says
  // so, or the eaten share would only ever count refusals.
  if (a.type === 'amount') {
    if (!q.food) return { next: q };
    const unit = a.unit ?? amountUnit(q);
    if (!unit) return { next: q };
    return { done: askedRow(q.food, { ...q, acceptance: 'all' }, a.quantity, unit) };
  }

  // Refused, or eaten with no amount known: nothing is invented, the row says so. Not knowing the
  // amount says nothing of what she ate: what was heard stays, else all of it, as a typed row starts.
  // It is in the unit the parent picked, if any. A food of unknown unit keeps its unit asked (`tsp`
  // is then a placeholder), so a later answer on the row asks it first.
  if (a.type === 'refused' || a.type === 'unknown') {
    if (!q.food) return { next: q };
    const unit = a.unit ?? amountUnit(q);
    const row = askedRow(q.food, { ...q, acceptance: a.type === 'refused' ? 'refused' : q.acceptance ?? 'all' }, 0, unit ?? 'tsp');
    return { done: { ...row, amountUnknown: true, ...(unit ? {} : { unitOpen: true as const }) } };
  }

  if (!q.pick?.choices.some((c) => c.foodId === a.choice.foodId)) return { next: q };
  // A kept amount was checked against the model's guess: 30 baby senbei are not 30 shoyu senbei.
  const kept = q.amountOpen || q.quantity === undefined || !q.unit ? null : validAmount(q.quantity, q.unit, a.choice);
  // A new row: what was heard, else eaten, all of it.
  if (kept) return { done: toRow(a.choice, { ...q, acceptance: q.acceptance ?? 'all' }, kept.quantity, kept.unit) };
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
