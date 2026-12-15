import { MEAL_SLOTS, MAX_FOOD_NAME_LENGTH } from '../types/food';
import { nameKey } from './custom-food';
import type { Acceptance, FoodUnit, MealSlot, NaturalUnit } from '../types/food';
import type { VoiceMealResponse, VoiceMealResponseItem, Weekday } from '../types/voice-meal';
import { isAllergen, type Allergen } from './allergens';
import { MAX_PACK_PORTIONS, parseProductLabel } from './product-label';
import { snapFraction } from './amount-format';
import { pieceNameFrom } from './piece-name';

const MAX_TRANSCRIPT = 500;
const MAX_HEARD = 80;
/**
 * Alternatives kept per food: the schema asks for at most this many. The draft applies the cap
 * once repeats, unknown ids and the chosen id are dropped, so padding cannot push a real one out.
 */
export const MAX_ALTERNATIVES = 3;
/**
 * Items an answer may hold: more than the 12 a meal holds (MAX_MEAL_ITEMS), so the draft sees the
 * foods past its capacity and says they were dropped instead of losing them silently. The voice
 * schema caps its list at this; the photo schema cannot (the API refuses it), so the guard does.
 */
export const MAX_RESPONSE_ITEMS = 20;

export const WEEKDAYS: readonly Weekday[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
export const UNITS: readonly FoodUnit[] = ['tsp', 'g', 'ml', 'piece'];
/** How a food is given (`foodUnit`): never grams. */
export const NATURAL_UNITS: readonly NaturalUnit[] = ['piece', 'tsp', 'ml'];
export const ACCEPTANCES: readonly Acceptance[] = ['all', 'most', 'half', 'taste', 'refused'];

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isOneOf = <T extends string>(list: readonly T[], v: unknown): v is T =>
  typeof v === 'string' && (list as readonly string[]).includes(v);

const isIntInRange = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

const isString = (v: unknown): v is string => typeof v === 'string';
const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Validates a nullable field: null passes through, a failing value yields `undefined`. */
function nullable<T>(v: unknown, guard: (x: unknown) => x is T): T | null | undefined {
  if (v === null) return null;
  return guard(v) ? v : undefined;
}

/**
 * What the model says of how the food is given and what one piece is called: each kept only when
 * well-formed, else null, never fatal. An answer without them (older, or a model that left them
 * out) reads as null too.
 */
function foodUnitFields(raw: Record<string, unknown>): Pick<VoiceMealResponseItem, 'foodUnit' | 'pieceName'> {
  const foodUnit = isOneOf(NATURAL_UNITS, raw.foodUnit) ? raw.foodUnit : null;
  const noun = typeof raw.pieceName === 'string' ? pieceNameFrom(raw.pieceName) : null;
  return { foodUnit, pieceName: noun ? noun.one : null };
}

function parseItem(raw: unknown): VoiceMealResponseItem | null {
  if (!isRecord(raw)) return null;
  const { heard, alternatives } = raw;
  const foodId = nullable(raw.foodId, isString);
  const newFoodName = nullable(raw.newFoodName, isString);
  const quantity = nullable(raw.quantity, isFiniteNumber);
  const unit = nullable(raw.unit, (x): x is FoodUnit => isOneOf(UNITS, x));
  const acceptance = nullable(raw.acceptance, (x): x is Acceptance => isOneOf(ACCEPTANCES, x));
  if (typeof heard !== 'string' || !Array.isArray(alternatives)) return null;
  if (foodId === undefined || newFoodName === undefined || quantity === undefined
    || unit === undefined || acceptance === undefined) return null;
  return {
    heard: heard.slice(0, MAX_HEARD),
    foodId,
    newFoodName: newFoodName === null ? null : newFoodName.slice(0, MAX_FOOD_NAME_LENGTH),
    alternatives: alternatives.filter(isString),
    // A spoken fraction of a piece (« un tiers d'œuf » → 0.33) lands on the exact one.
    quantity: quantity !== null && unit === 'piece' ? snapFraction(quantity) : quantity,
    unit,
    acceptance,
    ...foodUnitFields(raw),
  };
}

/** Trust boundary: the model's output is untrusted. Returns a fresh validated object, or null. */
export function parseVoiceMealResponse(raw: unknown): VoiceMealResponse | null {
  let data = raw;
  if (typeof raw === 'string') {
    try { data = JSON.parse(raw); } catch { return null; }
  }
  if (!isRecord(data)) return null;

  const mealSlot = nullable(data.mealSlot, (x): x is MealSlot => isOneOf(MEAL_SLOTS, x));
  const time = nullable(data.time, isString);
  const daysAgo = nullable(data.daysAgo, (x): x is number => isIntInRange(x, 0, 31));
  const weekday = nullable(data.weekday, (x): x is Weekday => isOneOf(WEEKDAYS, x));
  const dayOfMonth = nullable(data.dayOfMonth, (x): x is number => isIntInRange(x, 1, 31));
  const month = nullable(data.month, (x): x is number => isIntInRange(x, 1, 12));
  const { transcript, dayVague, multipleMeals, mentionsReaction, items } = data;

  if (typeof transcript !== 'string' || !Array.isArray(items)) return null;
  if (typeof dayVague !== 'boolean' || typeof multipleMeals !== 'boolean' || typeof mentionsReaction !== 'boolean') return null;
  if (mealSlot === undefined || time === undefined || daysAgo === undefined
    || weekday === undefined || dayOfMonth === undefined || month === undefined) return null;

  const parsedItems = parseItems(items);
  if (!parsedItems) return null;

  return {
    transcript: transcript.slice(0, MAX_TRANSCRIPT),
    mealSlot, time, daysAgo, weekday, dayOfMonth, month,
    dayVague, multipleMeals, mentionsReaction,
    items: parsedItems,
  };
}

/** Character pairs of a name, for comparing two readings of it. */
function bigrams(text: string): string[] {
  const t = nameKey(text);
  return Array.from({ length: Math.max(0, t.length - 1) }, (_, i) => t.slice(i, i + 2));
}

/**
 * The words printed for an item name the product itself, not one of its ingredients: they hold the
 * product's name, or read as it with a slip (Dice ≥ 0.6 on character pairs). A pouch's « にんじん »
 * does not read as « まるごと果実 りんごバナナにんじん ». No printed name: nothing to compare.
 */
function namesProduct(heard: string, nameJa: string | undefined): boolean {
  if (!nameJa) return true;
  const a = bigrams(heard);
  const b = bigrams(nameJa);
  if (b.length === 0 || a.join('').includes(b.join(''))) return true;
  const pool = [...b];
  let shared = 0;
  for (const pair of a) {
    const at = pool.indexOf(pair);
    if (at !== -1) { shared++; pool.splice(at, 1); }
  }
  return (2 * shared) / (a.length + b.length) >= 0.6;
}

/**
 * A photo item's own product: never on a food of the list (its values are the catalog's), never on
 * a food split out of a pack (the table is the whole pack's). A block that is not a product loses
 * the block, not the food.
 */
function ownProduct(item: VoiceMealResponseItem, raw: unknown) {
  if (item.foodId !== null) return null;
  const product = parseProductLabel(raw);
  return product && namesProduct(item.heard, product.nameJa) ? product : null;
}

const MAX_PACK_TEXT = 100;
const packText = (raw: unknown) => (typeof raw === 'string' ? raw.trim().slice(0, MAX_PACK_TEXT) : '');

/**
 * A photo item's pack fields, each kept only when well-formed: a bad one is dropped, never the item.
 * `packPortions`: a whole number of 2 or more, as printed (one portion is a single container).
 */
function packFields(raw: Record<string, unknown>): Pick<VoiceMealResponseItem, 'pack' | 'packContent' | 'share' | 'packPortions'> {
  const pack = packText(raw.pack);
  const packContent = packText(raw.packContent);
  const share = raw.share;
  return {
    ...(pack ? { pack } : {}),
    ...(packContent ? { packContent } : {}),
    ...(typeof share === 'number' && share > 0 && share <= 100 ? { share } : {}),
    ...(isIntInRange(raw.packPortions, 2, MAX_PACK_PORTIONS) ? { packPortions: raw.packPortions } : {}),
  };
}

/** Items of an answer, or null when any one fails its check. Photos also carry a label and pack fields. */
function parseItems(items: unknown[], photo = false): VoiceMealResponseItem[] | null {
  const parsed: VoiceMealResponseItem[] = [];
  for (const entry of items.slice(0, MAX_RESPONSE_ITEMS)) {
    const item = parseItem(entry);
    if (!item) return null;
    if (!photo) {
      parsed.push(item);
      continue;
    }
    const raw = entry as Record<string, unknown>;
    const product = ownProduct(item, raw.product);
    parsed.push({ ...item, ...(product ? { product } : {}), ...packFields(raw) });
  }
  return parsed;
}

/**
 * Trust boundary for a photo answer: transcript, items (with a whole product's label) and the label's allergens. Returned in the
 * voice shape, with nothing said about the day, slot or time and no reaction or second meal, so
 * the draft treats it like any meal. Unknown and repeated allergens are dropped, not fatal.
 */
export function parsePhotoMealResponse(raw: unknown): VoiceMealResponse | null {
  let data = raw;
  if (typeof raw === 'string') {
    try { data = JSON.parse(raw); } catch { return null; }
  }
  if (!isRecord(data)) return null;
  const { transcript, items, labelAllergens } = data;
  if (typeof transcript !== 'string' || !Array.isArray(items) || !Array.isArray(labelAllergens)) return null;
  const parsedItems = parseItems(items, true);
  if (!parsedItems) return null;
  const allergens = [...new Set(labelAllergens.filter((a): a is Allergen => typeof a === 'string' && isAllergen(a)))];
  return {
    transcript: transcript.slice(0, MAX_TRANSCRIPT),
    mealSlot: null, time: null, daysAgo: null, weekday: null, dayOfMonth: null, month: null,
    dayVague: false, multipleMeals: false, mentionsReaction: false,
    items: parsedItems,
    labelAllergens: allergens,
  };
}

/**
 * Short label = text before the first `,` or `(`. Falls back to the full name when that is empty
 * (a name starting with `,` or `(`) or shared by two names.
 */
export function shortLabels(names: string[]): string[] {
  const labels = names.map((n) => n.split(/[,(]/)[0].trim());
  return names.map((name, i) => (!labels[i] || labels.filter((l) => l === labels[i]).length > 1 ? name : labels[i]));
}
