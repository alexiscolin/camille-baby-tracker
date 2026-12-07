import { FOOD_SEED } from '../data/food-seed';
import type { Food, MealItem, NaturalUnit } from '../types/food';
import { hasRealAmount } from './last-amount';
import { MAX_PIECE_GRAMS, MIN_PIECE_GRAMS } from './product-label';

const SEED_IDS: ReadonlySet<string> = new Set(FOOD_SEED.map((f) => f.id));
const NATURAL_UNITS: readonly string[] = ['tsp', 'piece', 'ml'];

export interface OwnFieldUpdate {
  unit?: NaturalUnit;
  gramsPerPiece?: number;
}

/**
 * What a saved meal teaches the catalog about a family food (never a seed food: the seed is the
 * single source of its unit and weight): the unit its row counted it in, when it has none, and the
 * weight of a piece typed on the row, when it has none. Only a row that states a real amount
 * teaches anything: an open, unknown, refused or photo row may carry a placeholder unit nobody chose.
 * The first such row of a food decides.
 */
export function ownFieldUpdates(rows: MealItem[], catalog: Map<string, Food>): Map<string, OwnFieldUpdate> {
  const out = new Map<string, OwnFieldUpdate>();
  const decided = new Set<string>();
  for (const row of rows) {
    if (SEED_IDS.has(row.foodId) || decided.has(row.foodId) || !hasRealAmount(row)) continue;
    decided.add(row.foodId);
    const food = catalog.get(row.foodId);
    const unit = !food?.unit && NATURAL_UNITS.includes(row.unit) ? (row.unit as NaturalUnit) : undefined;
    const counted = food?.unit ?? unit;
    const grams = row.pieceGrams;
    const weighed = counted === 'piece' && !food?.gramsPerPiece && grams !== undefined
      && grams >= MIN_PIECE_GRAMS && grams <= MAX_PIECE_GRAMS;
    const fields: OwnFieldUpdate = { ...(unit ? { unit } : {}), ...(weighed ? { gramsPerPiece: grams } : {}) };
    if (Object.keys(fields).length > 0) out.set(row.foodId, fields);
  }
  return out;
}
