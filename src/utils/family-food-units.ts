import { FOOD_SEED } from '../data/food-seed';
import type { Food, MealItem, NaturalUnit, PieceName } from '../types/food';
import { changedRows, hasRealAmount } from './last-amount';
import { MAX_PIECE_GRAMS, MIN_PIECE_GRAMS } from './product-label';

const SEED_IDS: ReadonlySet<string> = new Set(FOOD_SEED.map((f) => f.id));
const NATURAL_UNITS: readonly string[] = ['tsp', 'piece', 'ml'];

export interface OwnFieldUpdate {
  unit?: NaturalUnit;
  gramsPerPiece?: number;
  pieceName?: PieceName;
}

const naturalUnitOf = (row: MealItem): NaturalUnit | undefined =>
  (NATURAL_UNITS.includes(row.unit) ? (row.unit as NaturalUnit) : undefined);

/**
 * What a saved meal teaches the catalog about a family food (never a seed food: the seed is the
 * single source of its unit and weight): the unit its row counted it in, when it has none, and the
 * weight of a piece typed on the row, when it has none. Only a row that states a real amount
 * teaches anything: an open, unknown, refused or photo row may carry a placeholder unit nobody
 * chose. The first such row of a food decides each.
 *
 * `stored`: the rows of the meal the form was opened from (edited or copied). A unit is learned
 * only from a row the parent changed (`changedRows`): an old row kept as it was may hold a unit the
 * old default invented. A piece weight is typed on the row by the parent, so any row gives it.
 */
export function ownFieldUpdates(
  rows: MealItem[],
  catalog: Map<string, Food>,
  stored: readonly MealItem[] = [],
): Map<string, OwnFieldUpdate> {
  const out = new Map<string, OwnFieldUpdate>();
  const told = changedRows(rows, stored);
  for (const id of new Set(rows.map((row) => row.foodId))) {
    if (SEED_IDS.has(id)) continue;
    const food = catalog.get(id);
    const first = (from: MealItem[]) => from.find((row) => row.foodId === id && hasRealAmount(row));
    const unitRow = first(told);
    const unit = !food?.unit && unitRow ? naturalUnitOf(unitRow) : undefined;
    const weightRow = first(rows);
    const grams = weightRow?.pieceGrams;
    const counted = food?.unit ?? (weightRow ? naturalUnitOf(weightRow) : undefined);
    const weighed = counted === 'piece' && !food?.gramsPerPiece && grams !== undefined
      && grams >= MIN_PIECE_GRAMS && grams <= MAX_PIECE_GRAMS;
    const fields: OwnFieldUpdate = { ...(unit ? { unit } : {}), ...(weighed ? { gramsPerPiece: grams } : {}) };
    if (Object.keys(fields).length > 0) out.set(id, fields);
  }
  return out;
}
