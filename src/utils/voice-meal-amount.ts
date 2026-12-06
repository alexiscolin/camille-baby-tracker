import type { FoodUnit, SeedUnit } from '../types/food';

/**
 * What a dictated amount is checked against: the food's natural unit and piece weight, whether it
 * is a seed food, and whether it is counted from its own pack label (`fromLabel`). A catalog entry
 * and a food choice both carry these.
 */
export interface AmountFood { unit?: SeedUnit; gramsPerPiece?: number; seed?: true; fromLabel?: true }

export interface Amount { quantity: number; unit: FoodUnit }

/** Per-unit ceilings: above these the amount is a mis-heard number, not a real one. */
const MAX_QUANTITY: Record<FoodUnit, number> = { tsp: 30, g: 300, ml: 300, piece: 10 };
/**
 * Tiny pieces are eaten by the handful: up to 40 of a food whose piece weighs 3 g or less (the
 * 1.7 g baby senbei, the 2.1 g blueberry). Only a food with a known piece weight qualifies.
 */
const MAX_SMALL_PIECES = 40;
const SMALL_PIECE_GRAMS = 3;

function maxQuantity(unit: FoodUnit, food: AmountFood | undefined): number {
  const small = unit === 'piece' && food?.gramsPerPiece !== undefined && food.gramsPerPiece <= SMALL_PIECE_GRAMS;
  return small ? MAX_SMALL_PIECES : MAX_QUANTITY[unit];
}

/**
 * Whether an amount in this unit can be recorded for the food. Not pieces of a drink (« un
 * biberon de lait »), not millilitres of a counted food, and not pieces of a seed food or a label
 * product with no piece weight, which would silently count 30 g each (« 10 raisins secs »). A
 * custom food keeps that fallback. No food known yet: any unit.
 */
export function fitsFood(unit: FoodUnit, food: AmountFood | undefined): boolean {
  if (!food) return true;
  if (unit === 'ml') return food.unit !== 'piece';
  if (unit === 'piece') return food.unit !== 'ml' && (food.gramsPerPiece !== undefined || !(food.seed || food.fromLabel));
  return true;
}

/** The amount when it is usable for the food, null when it must be asked. */
export function validAmount(quantity: number | null, unit: FoodUnit | null, food: AmountFood | undefined): Amount | null {
  if (quantity === null || unit === null || !fitsFood(unit, food)) return null;
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > maxQuantity(unit, food)) return null;
  return { quantity, unit };
}
