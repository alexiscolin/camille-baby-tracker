import type { Timestamp } from 'firebase/firestore';
import type { Food, LastAmount, MealItem } from '../types/food';
import { sameQuantity } from './amount-format';

/** Above this a stored amount is a slip of the finger, not a meal. */
const MAX_LAST_QUANTITY = 300;
const LAST_UNITS: readonly string[] = ['tsp', 'g', 'ml', 'piece'];

/** Whether a stored value is a usable last amount: it comes from Firestore, so nothing is assumed. */
export function isLastAmount(value: unknown): value is LastAmount {
  if (typeof value !== 'object' || value === null) return false;
  const { quantity, unit, at } = value as Record<string, unknown>;
  return typeof quantity === 'number' && Number.isFinite(quantity) && quantity > 0 && quantity <= MAX_LAST_QUANTITY
    && typeof unit === 'string' && LAST_UNITS.includes(unit)
    && typeof at === 'object' && at !== null && typeof (at as { toMillis?: unknown }).toMillis === 'function';
}

/** A row that says a real amount: not open, not unknown, not refused, not a photo line. */
export function hasRealAmount(row: MealItem): boolean {
  return !row.amountOpen && !row.unitOpen && !row.amountUnknown && row.acceptance !== 'refused' && !row.scale && row.quantity > 0;
}

/**
 * The rows of a meal that say something the stored meal it was opened from (the meal edited, or
 * the one copied) did not: a row with the same food, quantity and unit as a stored row is left out.
 * Only these teach a family food its unit or are remembered: an old meal re-saved as it was may
 * hold an amount the old default invented (« 1 tsp » of biscuits) that nobody confirmed.
 */
export function changedRows(rows: MealItem[], stored: readonly MealItem[]): MealItem[] {
  return rows.filter((row) => !stored.some((old) =>
    old.foodId === row.foodId && old.unit === row.unit && sameQuantity(old.quantity, row.quantity)));
}

/**
 * The amount to remember for each food of a saved meal: the food's first row with a real amount,
 * stamped. That row alone decides: the food is left out when this meal is not its latest (the
 * food was tried, or its amount stored, after the stamp: a back-dated or older edited meal) or its
 * stored amount already says the same thing, and no later row of the food takes its place.
 */
export function rememberedAmounts(rows: MealItem[], catalog: Map<string, Food>, stamp: Timestamp): Map<string, LastAmount> {
  const out = new Map<string, LastAmount>();
  const decided = new Set<string>();
  for (const row of rows) {
    if (decided.has(row.foodId) || !hasRealAmount(row)) continue;
    decided.add(row.foodId);
    const food = catalog.get(row.foodId);
    if (food?.lastTriedAt && food.lastTriedAt.toMillis() > stamp.toMillis()) continue;
    const stored = food?.lastAmount;
    if (isLastAmount(stored)) {
      if (stored.at.toMillis() > stamp.toMillis()) continue;
      if (stored.unit === row.unit && sameQuantity(stored.quantity, row.quantity)) continue;
    }
    out.set(row.foodId, { quantity: row.quantity, unit: row.unit, at: stamp });
  }
  return out;
}
