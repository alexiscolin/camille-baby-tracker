import type { Acceptance, MealItem, MealScale, PackRef } from '../types/food';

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
 * A pack's food asked apart, refused with its pack: what she ate of it otherwise is kept, to give
 * back when the pack is eaten again. One the parent refused stays as it is.
 */
function refusedWithPack(item: MealItem): MealItem {
  return item.acceptance === 'refused' ? item : { ...item, acceptance: 'refused', ownAcceptance: item.acceptance ?? 'all' };
}

/**
 * A food asked apart from its packs, eaten as their lines are now: refused only while every one of
 * them is, else eaten as the first eaten one is.
 */
function asItsPacks(items: MealItem[], row: MealItem): MealItem {
  const packs = row.partOf;
  if (!packs) return row;
  if (packs.every((pack) => isRefusedPack(pack, items))) return refusedWithPack(row);
  const eaten = items.find((i) => i.acceptance !== 'refused' && packs.some((pack) => i.scale?.pack?.key === pack.key));
  return eaten?.acceptance ? { ...row, acceptance: eaten.acceptance } : row;
}

/** The packs of two rows of one food, each once, in the order they came. */
function bothPacks(a: PackRef[] = [], b: PackRef[] = []): PackRef[] {
  return [...a, ...b.filter((pack) => !a.some((other) => other.key === pack.key))];
}

/** What she ate, from the least: of two sides she ate, the more eaten wins (none said is the least). */
const EATEN: (Acceptance | undefined)[] = [undefined, 'taste', 'half', 'most', 'all'];
const moreEaten = (a: Acceptance | undefined, b: Acceptance | undefined) => (EATEN.indexOf(a) >= EATEN.indexOf(b) ? a : b);

/** Two rows saying the same amount: the same quantity, unit, and what is still to say or not known. */
const sameAmount = (a: MealItem, b: MealItem) => a.quantity === b.quantity && a.unit === b.unit
  && a.amountUnknown === b.amountUnknown && a.amountOpen === b.amountOpen && a.unitOpen === b.unitOpen;

/** `into` says what `from` says she ate, and how much, together: never one side's of each. */
function answerOf(into: MealItem, from: MealItem) {
  into.quantity = from.quantity;
  into.unit = from.unit;
  for (const key of ['acceptance', 'amountUnknown', 'amountOpen', 'unitOpen'] as const) delete into[key];
  if (from.acceptance) into.acceptance = from.acceptance;
  if (from.amountUnknown) into.amountUnknown = true;
  if (from.amountOpen) into.amountOpen = true;
  if (from.unitOpen) into.unitOpen = true;
}

/**
 * A food picked again, one of the two a pack's: one row. Of every pack either came from, refused or
 * taken away only with all of them; of none once she ate it on its own too, which no pack takes back
 * (a Refused said of it on its own leaves only the packs to say she ate it). Never a pick dropped:
 * eaten on one side only, it takes that side's answer, its amount with it, never the refused side's
 * amount; eaten on both, the more eaten, its amount not recorded unless both say the same (a part of
 * a jar and a food on its own have no known total); refused on both, the row kept. The words a label
 * printed go with its pack; words heard stay.
 */
function acrossPacks(kept: MealItem, row: MealItem): MealItem {
  const merged: MealItem = { ...kept };
  const own = [kept, row].find((side) => !side.partOf);
  const packs = own && own.acceptance !== 'refused' ? [] : bothPacks(kept.partOf, row.partOf);
  if (packs.length > 0) merged.partOf = packs;
  else delete merged.partOf;
  delete merged.ownAcceptance;
  if (kept.partOf) delete merged.heard;
  if (!row.partOf && row.heard !== undefined) merged.heard = row.heard;
  const ateKept = kept.acceptance !== 'refused';
  const ateRow = row.acceptance !== 'refused';
  if (ateKept !== ateRow) answerOf(merged, ateKept ? kept : row);
  else if (ateKept) {
    const acceptance = moreEaten(kept.acceptance, row.acceptance);
    if (acceptance) merged.acceptance = acceptance;
    if (!sameAmount(kept, row)) {
      merged.quantity = 0;
      merged.amountUnknown = true;
      delete merged.amountOpen;
      delete merged.unitOpen;
    }
  }
  // Refused with its packs: what she ate of it comes back when one is eaten again. Only the kept
  // row's, which goes with its own amount.
  if (merged.partOf && merged.acceptance === 'refused' && kept.ownAcceptance) merged.ownAcceptance = kept.ownAcceptance;
  return merged;
}

/**
 * A picked food lands in the meal once: on its pack's line, at the factor that line is at now,
 * refused or corrected with it.
 */
export function joinLine(items: MealItem[], row: MealItem): MealItem[] {
  const key = lineKey(row.foodId, row.scale);
  const there = items.find((i) => lineKey(i.foodId, i.scale) === key);
  if (there) {
    if (!there.partOf && !row.partOf) return items;
    const merged = acrossPacks(there, asItsPacks(items, row));
    return items.map((i) => (i === there ? merged : i));
  }
  // Asked apart from its pack: eaten as the pack's line is, refused with it.
  if (row.partOf) return [...items, asItsPacks(items, row)];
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
/** A food asked apart from a pack's line, maybe among others (see MealItem.partOf): eaten, refused and removed with them. */
const ofPack = (pack: PackRef, id: string) => `pack|${pack.key}` === id;
const partOfLine = (item: MealItem, id: string) => item.partOf?.some((pack) => ofPack(pack, id)) ?? false;

/**
 * Every row of a line at one chip, together; a tapped line is no longer an estimate. A food asked
 * apart from the pack is refused with it, once every other pack it came from is refused too, and
 * given back what she ate of it when the pack is eaten again; what the parent said she ate of it
 * stands, their Refused included, its amount not being the line's.
 */
export function setLine(items: MealItem[], id: string, factor: LineFactor): MealItem[] {
  return items.map((item) => {
    if (partOfLine(item, id)) {
      if (factor === 'refused') {
        const others = item.partOf!.filter((pack) => !ofPack(pack, id));
        return others.every((pack) => isRefusedPack(pack, items)) ? refusedWithPack(item) : item;
      }
      if (!item.ownAcceptance) return item;
      const back: MealItem = { ...item, acceptance: item.ownAcceptance };
      delete back.ownAcceptance;
      return back;
    }
    return onLine(item, id) ? {
      ...item,
      quantity: item.scale!.one * (factor === 'refused' ? 1 : factor),
      acceptance: factor === 'refused' ? 'refused' : 'all',
      scale: { ...item.scale!, estimated: false },
    } : item;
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
 * its chip. A photo may read them apart (one eaten, one refused): the card would show the jar eaten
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
    const refused = first.acceptance === 'refused';
    const same: MealItem = { ...item, quantity: item.scale.one * (refused ? 1 : first.quantity / first.scale.one) };
    if (first.acceptance) same.acceptance = first.acceptance;
    else delete same.acceptance;
    return same;
  });
}

/**
 * A line goes with the foods asked apart from it alone: they were only ever read as part of it. One
 * another pack holds too stays, of that pack, refused if it is.
 */
export function removeLine(items: MealItem[], id: string): MealItem[] {
  return items.flatMap((item) => {
    if (onLine(item, id)) return [];
    if (!partOfLine(item, id)) return [item];
    const left = item.partOf!.filter((pack) => !ofPack(pack, id));
    if (left.length === 0) return [];
    const rest: MealItem = { ...item, partOf: left };
    return [left.every((pack) => isRefusedPack(pack, items)) ? refusedWithPack(rest) : rest];
  });
}
