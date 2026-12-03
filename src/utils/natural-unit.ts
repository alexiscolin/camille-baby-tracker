import type { MealItem, NaturalUnit, SeedUnit } from '../types/food';

/** The amount a food starts at when added without one: one spoon, one piece, or a small cup. */
export const DEFAULT_AMOUNT: Record<NaturalUnit, number> = { tsp: 1, piece: 1, ml: 50 };

/**
 * A new meal row in its food's natural unit. A food without one, a custom food included, is
 * spooned: 1 tsp.
 */
export function newMealItem(food: { id: string; name: string; unit?: SeedUnit }): MealItem {
  const unit: NaturalUnit = food.unit ?? 'tsp';
  return { foodId: food.id, name: food.name, quantity: DEFAULT_AMOUNT[unit], unit };
}
