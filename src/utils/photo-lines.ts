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
