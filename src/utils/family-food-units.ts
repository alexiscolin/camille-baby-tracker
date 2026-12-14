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
 * single source of its unit, weight and noun): its unit and noun, when it has no unit yet, and the
 * weight of a piece typed on the row, when it has none. The first row of a food that says each decides it.
 *
 * The unit, first from an amount: only a row that states a real amount, one the parent changed
 * (`changedRows`; `stored`: the rows of the meal the form was opened from, edited or copied). An
 * open, unknown, refused or photo row may carry a placeholder unit nobody chose, and an old row
 * kept as it was may hold a unit the old default invented. The parent's own amount wins.
 * Else from the row's `foodUnit`: how the model or a label said the food is given, a statement
 * about the food rather than an amount, so taught even when not sure how much or refused, unless
 * the parent switched the row to another natural unit (and not back): their unit wins. It is in
 * memory only: a row read back from a stored meal has none. The noun comes with it, when counted.
 *
 * A piece weight is typed on the row by the parent, so any row gives it.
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
    // The model's unit, unless the parent switched the row to another way of giving it (another
    // natural unit). Grams say nothing about it: a photo's estimate, an amount said in grams.
    const given = rows.find((row) => row.foodId === id && row.foodUnit
      && (row.unit === row.foodUnit || naturalUnitOf(row) === undefined));
    const unit = food?.unit ? undefined : (unitRow ? naturalUnitOf(unitRow) : undefined) ?? given?.foodUnit;
    const pieceName = unit === 'piece' && given?.foodUnit === 'piece' ? given.pieceName : undefined;
    const weightRow = first(rows);
    const grams = weightRow?.pieceGrams;
    const counted = food?.unit ?? (weightRow ? naturalUnitOf(weightRow) : undefined);
    const weighed = counted === 'piece' && !food?.gramsPerPiece && grams !== undefined
      && grams >= MIN_PIECE_GRAMS && grams <= MAX_PIECE_GRAMS;
    const fields: OwnFieldUpdate = {
      ...(unit ? { unit } : {}),
      ...(pieceName ? { pieceName } : {}),
      ...(weighed ? { gramsPerPiece: grams } : {}),
    };
    if (Object.keys(fields).length > 0) out.set(id, fields);
  }
  return out;
}
