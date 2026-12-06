import { NUTRIENT_KEYS } from '../types/food';
import { novelFoodIds } from './food-status';
import type { Acceptance, Food, MealItem, Nutrients, Reaction } from '../types/food';

/** 小さじ = 5 ml. firestore.rules rejects gramsPerTsp <= 0, so never default it to 0. */
export const DEFAULT_GRAMS_PER_TSP = 5;
/** A piece of a food without a seed piece weight: a custom food. */
const DEFAULT_GRAMS_PER_PIECE = 30;

type WeighedFood = Pick<Food, 'gramsPerTsp' | 'gramsPerPiece' | 'nutrientSource' | 'nutrients'>;

/** A family food counted from its own nutrients: a product read from its pack label. */
export function countedFromLabel(food: Pick<Food, 'nutrientSource' | 'nutrients'>): boolean {
  return food.nutrientSource === 'manual' && food.nutrients !== undefined;
}

/**
 * Whether a row can be counted in pieces: not a product counted from its label with no piece
 * weight, whether read from a photo just now (`item.product`, before Save) or saved.
 */
export function canCountPieces(item: MealItem, food: Pick<Food, 'gramsPerPiece' | 'nutrientSource' | 'nutrients'> | undefined): boolean {
  if (item.product) return item.product.nutrients === null || item.product.gramsPerPiece !== null;
  return !food || food.gramsPerPiece !== undefined || !countedFromLabel(food);
}

/**
 * Converts an eaten amount to grams. Millilitres are treated as grams. A piece of a product
 * counted from its label with no piece weight weighs nothing: never the 30 g of a custom food.
 */
export function toGrams(item: MealItem, food?: WeighedFood): number {
  switch (item.unit) {
    case 'tsp':
      return item.quantity * (food?.gramsPerTsp ?? DEFAULT_GRAMS_PER_TSP);
    case 'piece':
      if (food && food.gramsPerPiece === undefined && countedFromLabel(food)) return 0;
      return item.quantity * (food?.gramsPerPiece ?? DEFAULT_GRAMS_PER_PIECE);
    case 'g':
    case 'ml':
    default:
      return item.quantity;
  }
}

/** The share of the served amount the baby ate. No acceptance recorded means all of it. */
export const ACCEPTANCE_FACTOR: Record<Acceptance, number> = {
  all: 1,
  most: 0.75,
  half: 0.5,
  taste: 0.1,
  refused: 0,
};

/** Grams the baby ate: the served amount scaled by acceptance. */
export function eatenGrams(item: MealItem, food?: WeighedFood): number {
  return toGrams(item, food) * (item.acceptance ? ACCEPTANCE_FACTOR[item.acceptance] : 1);
}

/** An item the baby ate at least a taste of: anything but refused. */
export function isEaten(item: MealItem): boolean {
  return item.acceptance !== 'refused';
}

/** True when the meal serves the food and every item of it was refused: served, but never eaten. */
export function isRefusedOnly(items: MealItem[], foodId: string): boolean {
  const own = items.filter((i) => i.foodId === foodId);
  return own.length > 0 && own.every((i) => !isEaten(i));
}

/**
 * Flags every item whose food has never been eaten. Must be computed from the
 * catalog as it stands *before* the meal is saved — reading it back after
 * `firstTriedAt` has been written would mark nothing as a first try, and the
 * whole allergy attribution chain hangs off this flag.
 */
export function markFirstTry(items: MealItem[], byId: Map<string, Food>): MealItem[] {
  return items.map((item) => ({
    ...item,
    firstTry: !byId.get(item.foodId)?.firstTriedAt,
  }));
}

/**
 * The single guarantee that a reaction is attributed conservatively. A reaction
 * after a multi-food meal cannot identify the culprit, so novelFoodIds(items)
 * is the floor and is always kept whole, whatever the UI sent up; the UI's set
 * only ever adds to it. The one thing removed is an id no longer in the meal —
 * a food that was not served cannot have caused this reaction, and that can
 * never cut into the floor, which is a subset of the items by construction.
 *
 * Also drops optional keys that are unset: Firestore rejects `undefined`
 * client-side and firestore.rules rejects `null`, so they must be absent.
 */
export function buildReactionPayload(reaction: Reaction, items: MealItem[]): Reaction {
  return {
    symptoms: reaction.symptoms,
    severity: reaction.severity,
    suspectedFoodIds: [...new Set([
      ...novelFoodIds(items),
      ...reaction.suspectedFoodIds.filter((id) => items.some((i) => i.foodId === id)),
    ])],
    ...(reaction.onsetMinutes !== undefined ? { onsetMinutes: reaction.onsetMinutes } : {}),
    ...(reaction.resolvedMinutes !== undefined ? { resolvedMinutes: reaction.resolvedMinutes } : {}),
    ...(reaction.note ? { note: reaction.note } : {}),
  };
}

export function emptyNutrients(): Nutrients {
  return Object.fromEntries(NUTRIENT_KEYS.map((k) => [k, 0])) as unknown as Nutrients;
}

/** Sums per-100 g nutrients scaled to what was eaten: the served amount times its acceptance. */
export function mealNutrients(items: MealItem[], byId: Map<string, Food>): Nutrients {
  const total = emptyNutrients();
  for (const item of items) {
    const food = byId.get(item.foodId);
    if (!food?.nutrients) continue;
    const factor = eatenGrams(item, food) / 100;
    for (const key of NUTRIENT_KEYS) {
      total[key] += food.nutrients[key] * factor;
    }
  }
  return total;
}
