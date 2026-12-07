import type { MealItem, NaturalUnit, NaturalUnitFields, SeedUnit } from '../types/food';

/** The amount a food starts at when added without one: one spoon, one piece, or a small cup. */
const DEFAULT_AMOUNT: Record<NaturalUnit, number> = { tsp: 1, piece: 1, ml: 50 };

/**
 * A new meal row in its food's natural unit. A food without one, a custom food included, is
 * spooned: 1 tsp.
 */
export function newMealItem(food: { id: string; name: string; unit?: SeedUnit }): MealItem {
  const unit: NaturalUnit = food.unit ?? 'tsp';
  return { foodId: food.id, name: food.name, quantity: DEFAULT_AMOUNT[unit], unit };
}

/** A food's natural unit, only when it has one: no key is ever undefined. */
export function unitField(food: Pick<NaturalUnitFields, 'unit'>): Pick<NaturalUnitFields, 'unit'> {
  return food.unit ? { unit: food.unit } : {};
}

/** A food's natural unit, piece weight and piece name, only those it has: no key is ever undefined. */
export function unitFields(food: NaturalUnitFields): NaturalUnitFields {
  return {
    ...unitField(food),
    ...(food.gramsPerPiece ? { gramsPerPiece: food.gramsPerPiece } : {}),
    ...(food.pieceName ? { pieceName: food.pieceName } : {}),
  };
}
