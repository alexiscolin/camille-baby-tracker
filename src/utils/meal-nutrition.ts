import { NUTRIENT_KEYS } from '../types/food';
import { novelFoodIds } from './food-status';
import { FOOD_SEED } from '../data/food-seed';
import type { BabyEvent } from '../types/events';
import type { Acceptance, Food, MealItem, NaturalUnit, Nutrients, Reaction, SeedFood } from '../types/food';

/** 小さじ = 5 ml. firestore.rules rejects gramsPerTsp <= 0, so never default it to 0. */
export const DEFAULT_GRAMS_PER_TSP = 5;

type WeighedFood = Pick<Food, 'gramsPerTsp' | 'gramsPerPiece' | 'nutrientSource' | 'nutrients'>;

/** A family food counted from its own nutrients: a product read from its pack label. */
export function countedFromLabel(food: Pick<Food, 'nutrientSource' | 'nutrients'>): boolean {
  return food.nutrientSource === 'manual' && food.nutrients !== undefined;
}

const SEED_BY_ID: ReadonlyMap<string, SeedFood> = new Map(FOOD_SEED.map((f) => [f.id, f]));

/**
 * Whether a food can be counted in pieces. A seed food needs its seed piece weight; any other
 * food fits unless it is poured: its piece weight is the family's to say, and until it is a
 * piece weighs nothing rather than a guessed 30 g.
 */
export function piecesFit(foodId: string, food: { unit?: NaturalUnit; gramsPerPiece?: number } | undefined): boolean {
  const seed = SEED_BY_ID.get(foodId);
  if (seed) return seed.gramsPerPiece !== undefined;
  return food?.unit !== 'ml';
}

/** True when the row cannot be weighed: no amount given, or pieces of a food with no piece weight. */
export function isWeightless(item: MealItem, food?: WeighedFood): boolean {
  return Boolean(item.amountUnknown) || (item.unit === 'piece' && food?.gramsPerPiece == null);
}

/**
 * Converts an eaten amount to grams. Millilitres are treated as grams. An amount the parent did
 * not give weighs nothing, and so does a piece of a food with no known piece weight.
 */
export function toGrams(item: MealItem, food?: WeighedFood): number {
  if (isWeightless(item, food)) return 0;
  switch (item.unit) {
    case 'tsp':
      return item.quantity * (food?.gramsPerTsp ?? DEFAULT_GRAMS_PER_TSP);
    case 'piece':
      return item.quantity * (food?.gramsPerPiece ?? 0);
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

/** Eaten meal rows the intake charts cannot weigh, so they say how many were left out. */
export function uncountedRows(events: BabyEvent[], byId: Map<string, Food>): number {
  let count = 0;
  for (const event of events) {
    if (event.type !== 'meal') continue;
    for (const item of event.items) {
      if (isEaten(item) && isWeightless(item, byId.get(item.foodId))) count++;
    }
  }
  return count;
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
