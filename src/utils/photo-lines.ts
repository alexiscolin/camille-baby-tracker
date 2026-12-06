import type { MealItem, MealScale } from '../types/food';

/**
 * Where a row stands in the meal: its food, or for a pack's row that food within that pack, so a
 * pouch's carrot is its own row beside a carrot eaten on its own. A pack key is a nameKey (no « | »),
 * a food id a slug.
 */
export function lineKey(foodId: string, scale?: MealScale): string {
  return scale?.pack ? `${scale.pack.key}|${foodId}` : foodId;
}

/** The food a line key stands for. */
export const foodIdOf = (key: string): string => key.slice(key.lastIndexOf('|') + 1);

/**
 * A picked food lands in the meal once: on its pack's line, at the factor that line is at now,
 * refused or corrected with it.
 */
export function joinLine(items: MealItem[], row: MealItem): MealItem[] {
  const key = lineKey(row.foodId, row.scale);
  if (items.some((i) => lineKey(i.foodId, i.scale) === key)) return items;
  const pack = row.scale?.pack;
  const mate = pack ? items.find((i) => i.scale?.pack?.key === pack.key) : undefined;
  if (!mate?.scale || !row.scale) return [...items, row];
  const joined: MealItem = {
    ...row,
    quantity: row.scale.one * (mate.quantity / mate.scale.one),
    scale: { ...row.scale, estimated: mate.scale.estimated },
  };
  if (mate.acceptance) joined.acceptance = mate.acceptance;
  return [...items, joined];
}

/** A line's chip: a factor of its rows' one, or Refused (served, not eaten, at its whole amount). */
export type LineFactor = number | 'refused';

/** One photo line: a pack's rows, or one row; `factor`: the chip it stands at. */
export interface PhotoLine { id: string; rows: MealItem[]; factor: LineFactor }

const lineIdOf = (item: MealItem) => (item.scale?.pack ? `pack|${item.scale.pack.key}` : item.foodId);

/** The meal's photo lines in the order their first row comes; a row typed by hand has none. */
export function photoLines(items: MealItem[]): PhotoLine[] {
  const lines = new Map<string, MealItem[]>();
  for (const item of items) {
    if (!item.scale) continue;
    const id = lineIdOf(item);
    lines.set(id, [...(lines.get(id) ?? []), item]);
  }
  return [...lines].map(([id, rows]) => ({
    id, rows, factor: rows[0].acceptance === 'refused' ? 'refused' : rows[0].quantity / rows[0].scale!.one,
  }));
}

const onLine = (item: MealItem, id: string) => item.scale !== undefined && lineIdOf(item) === id;

/** Every row of a line at one chip, together; a tapped line is no longer an estimate. */
export function setLine(items: MealItem[], id: string, factor: LineFactor): MealItem[] {
  return items.map((item) => (onLine(item, id) ? {
    ...item,
    quantity: item.scale!.one * (factor === 'refused' ? 1 : factor),
    acceptance: factor === 'refused' ? 'refused' : 'all',
    scale: { ...item.scale!, estimated: false },
  } : item));
}

export function removeLine(items: MealItem[], id: string): MealItem[] {
  return items.filter((item) => !onLine(item, id));
}
