import type { Acceptance, MealItem, MealScale, PackRef } from '../types/food';

/**
 * Where a row stands in the meal: its food, or for a pack's row, or a food asked apart from a pack
 * (`partOf`), that food within that pack, so a pouch's carrot is its own row beside a carrot eaten
 * on its own, and two jars' chicken two rows. A pack key is a nameKey (no « | »), a food id a slug.
 */
export function lineKey(foodId: string, scale?: MealScale, partOf?: PackRef): string {
  const pack = scale?.pack ?? partOf;
  return pack ? `${pack.key}|${foodId}` : foodId;
}

/** A row's place in the meal (see lineKey). */
export const keyOf = (item: MealItem): string => lineKey(item.foodId, item.scale, item.partOf);

/** The food a line key stands for. */
export const foodIdOf = (key: string): string => key.slice(key.lastIndexOf('|') + 1);

/**
 * A pack's food asked apart, refused with its pack: what she ate of it otherwise is kept, to give
 * back when the pack is eaten again. One the parent refused stays as it is.
 */
function refusedWithPack(item: MealItem): MealItem {
  return item.acceptance === 'refused' ? item : { ...item, acceptance: 'refused', ownAcceptance: item.acceptance ?? 'all' };
}

/** A food asked apart from its pack, eaten as the pack's line is now: refused with a refused pack. */
function asItsPack(items: MealItem[], row: MealItem): MealItem {
  const line = row.partOf && items.find((i) => i.scale?.pack?.key === row.partOf!.key);
  if (line?.acceptance === 'refused') return refusedWithPack(row);
  return line && line.acceptance ? { ...row, acceptance: line.acceptance } : row;
}

/**
 * A picked food lands in the meal once where it stands (see lineKey): on its pack's line, at the
 * factor that line is at now, refused or corrected with it; asked apart from a pack, a row of that
 * pack's. Never merged with the same food elsewhere (another pack's, eaten on its own): each row
 * follows its own pack, or the parent, alone.
 */
export function joinLine(items: MealItem[], row: MealItem): MealItem[] {
  const key = keyOf(row);
  if (items.some((i) => keyOf(i) === key)) return items;
  // Asked apart from its pack: eaten as the pack's line is, refused with it.
  if (row.partOf) return [...items, asItsPack(items, row)];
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

/**
 * One photo line: a pack's rows, or one row; `factor`: the amount it stands at, a factor of its rows'
 * one. What she ate of it is its rows' acceptance, apart from the amount, as on a row typed by hand.
 */
export interface PhotoLine { id: string; rows: MealItem[]; factor: number }

const lineIdOf = (item: MealItem) => (item.scale?.pack ? `pack|${item.scale.pack.key}` : item.foodId);

/** The meal's photo lines in the order their first row comes; a row typed by hand has none. */
export function photoLines(items: MealItem[]): PhotoLine[] {
  const lines = new Map<string, MealItem[]>();
  for (const item of items) {
    if (!item.scale) continue;
    const id = lineIdOf(item);
    lines.set(id, [...(lines.get(id) ?? []), item]);
  }
  return [...lines].map(([id, rows]) => ({ id, rows, factor: rows[0].quantity / rows[0].scale!.one }));
}

const onLine = (item: MealItem, id: string) => item.scale !== undefined && lineIdOf(item) === id;
/** A food asked apart from a pack's line (see MealItem.partOf): it goes, and is refused, with the line. */
const partOfLine = (item: MealItem, id: string) => item.partOf !== undefined && `pack|${item.partOf.key}` === id;

/** Every row of a line at the amount `quantityOf` gives it, together: no longer an estimate. */
function sized(items: MealItem[], id: string, quantityOf: (scale: MealScale) => number): MealItem[] {
  return items.map((item) => (onLine(item, id)
    ? { ...item, quantity: quantityOf(item.scale!), scale: { ...item.scale!, estimated: false } }
    : item));
}

/**
 * Every row of a line at one amount, `factor` times its one, together (a chip, a pack's typed count);
 * a tapped line is no longer an estimate. Only the amount: what she ate of it, refused included,
 * stays as it was, and so do the foods asked apart from it.
 */
export function setLine(items: MealItem[], id: string, factor: number): MealItem[] {
  return sized(items, id, (scale) => scale.one * factor);
}

/** A lone line (one row) at an amount typed in its own unit, exactly: never one × typed / one, float noise saved. */
export function setLineQuantity(items: MealItem[], id: string, quantity: number): MealItem[] {
  return sized(items, id, () => quantity);
}

/**
 * What she ate of a line: every row of it, together, at the amount it stands at. A food asked apart
 * from the pack is refused with it, and given back what she ate of it when the pack is eaten again;
 * what the parent said she ate of it stands, their Refused included, its amount not being the line's.
 */
export function setLineAcceptance(items: MealItem[], id: string, acceptance: Acceptance): MealItem[] {
  return items.map((item) => {
    if (partOfLine(item, id)) {
      if (acceptance === 'refused') return refusedWithPack(item);
      if (!item.ownAcceptance) return item;
      const back: MealItem = { ...item, acceptance: item.ownAcceptance };
      delete back.ownAcceptance;
      return back;
    }
    return onLine(item, id) ? { ...item, acceptance } : item;
  });
}

/**
 * A pack refused: she ate none of it, so none of its foods asked apart is asked (nor recorded) while
 * it is; eaten again, they are asked again. Read as its card shows it, by its first food (see
 * asTheirPacks).
 */
export function isRefusedPack(pack: PackRef | undefined, items: MealItem[]): boolean {
  return pack !== undefined && items.find((i) => i.scale?.pack?.key === pack.key)?.acceptance === 'refused';
}

/**
 * Every pack's foods answered as its card shows the pack: as its first food is, eaten or refused, at
 * its amount (a refused pack's included: refused at the amount the parent gave it). A photo may read them apart (one eaten, one refused): the card would show the jar eaten
 * while its foods asked apart were not asked, a first allergen she ate dropped with no tap.
 */
export function asTheirPacks(items: MealItem[]): MealItem[] {
  const firsts = new Map<string, MealItem>();
  return items.map((item) => {
    const key = item.scale?.pack?.key;
    if (!key || !item.scale) return item;
    const first = firsts.get(key);
    if (!first?.scale) {
      firsts.set(key, item);
      return item;
    }
    const same: MealItem = { ...item, quantity: item.scale.one * (first.quantity / first.scale.one) };
    if (first.acceptance) same.acceptance = first.acceptance;
    else delete same.acceptance;
    return same;
  });
}

/** A line goes with the foods asked apart from it: they were only ever read as part of it. */
export function removeLine(items: MealItem[], id: string): MealItem[] {
  return items.filter((item) => !onLine(item, id) && !partOfLine(item, id));
}
