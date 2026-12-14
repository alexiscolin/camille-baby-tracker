import { FOOD_SEED } from '../data/food-seed';
import type { MealItem, NaturalUnit, NaturalUnitFields } from '../types/food';
import { isLastAmount } from './last-amount';

const SEED_IDS: ReadonlySet<string> = new Set(FOOD_SEED.map((f) => f.id));

/** A seed food is spooned unless its row gives it a unit; any other food has no unit until asked. */
export function naturalUnit(food: { id: string; unit?: NaturalUnit }): NaturalUnit | null {
  if (food.unit) return food.unit;
  return SEED_IDS.has(food.id) ? 'tsp' : null;
}

/**
 * A new meal row: never an invented amount. A food starts at the amount last logged for it, when
 * that was in its natural unit; otherwise the row is open and asks "how much?" (and the unit too,
 * for a food that has none: `tsp` is then a placeholder). She ate it all until the parent says
 * otherwise: what nutrition already counts for a row with no answer, shown and saved as such.
 */
export function newMealItem(food: { id: string; name: string; unit?: NaturalUnit }, last?: unknown): MealItem {
  const unit = naturalUnit(food);
  const base = { foodId: food.id, name: food.name, acceptance: 'all' as const };
  if (unit && isLastAmount(last) && last.unit === unit) {
    return { ...base, quantity: last.quantity, unit, remembered: true };
  }
  return unit
    ? { ...base, quantity: 0, unit, amountOpen: true }
    : { ...base, quantity: 0, unit: 'tsp', unitOpen: true, amountOpen: true };
}

/**
 * A row still waiting for its answer. A refused row needs none (nothing was eaten), unless the
 * refusal was only heard (`refusalHeard`), nor does one the parent is not sure of: its unit may stay
 * unknown (`unitOpen`), asked first if it is reopened.
 */
export function isUnanswered(item: MealItem): boolean {
  return (item.amountOpen === true || item.unitOpen === true)
    && (item.acceptance !== 'refused' || item.refusalHeard === true)
    && item.amountUnknown !== true;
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
