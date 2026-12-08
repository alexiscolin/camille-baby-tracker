import {
  collection,
  setDoc,
  updateDoc,
  doc,
  onSnapshot,
} from 'firebase/firestore';
import type { FieldValue } from 'firebase/firestore';
import { db } from './firebase';
import { FOOD_GROUPS, FOOD_STATUSES, NUTRIENT_KEYS } from '../types/food';
import { MAX_PIECE_GRAMS, MIN_PIECE_GRAMS } from '../utils/product-label';
import type { Food, SeedFood, FoodGroup, FoodStatus, NaturalUnit, PieceName } from '../types/food';
import { repairCustomFood } from '../utils/custom-food';
import { unitFields } from '../utils/natural-unit';
import { MAX_PIECE_NAME_LENGTH } from '../utils/piece-name';
import { FOOD_SEED } from '../data/food-seed';

const seedById = new Map(FOOD_SEED.map((s) => [s.id, s]));

const VALID_GROUPS = new Set<FoodGroup>(FOOD_GROUPS);
const VALID_STATUSES = new Set<FoodStatus>(FOOD_STATUSES);
const VALID_NUTRIENT_SOURCES = new Set<Food['nutrientSource']>(['seed', 'manual']);

/** firestore.rules caps a food's sourceRef at 200 characters. */
const MAX_SOURCE_REF_LENGTH = 200;

/**
 * The seed file's sourceRef is a full citation for a human reading the
 * committed table; only a provenance breadcrumb needs to reach Firestore.
 * Keeps the head — the table entry a row is named after — and drops the
 * explanation tail, which is what's expendable.
 */
function truncateSourceRef(sourceRef: string): string {
  if (sourceRef.length <= MAX_SOURCE_REF_LENGTH) return sourceRef;
  return `${sourceRef.slice(0, MAX_SOURCE_REF_LENGTH - 3)}...`;
}

function foodsCollection(familyId: string) {
  return collection(db, 'families', familyId, 'foods');
}

export function foodFromSeed(
  seed: SeedFood,
): Omit<Food, 'firstTriedAt' | 'lastTriedAt' | 'statusUpdatedAt'> {
  return {
    id: seed.id,
    name: seed.name,
    group: seed.group,
    allergens: seed.allergens,
    gramsPerTsp: seed.gramsPerTsp,
    minStage: seed.minStage,
    status: 'untried',
    usageCount: 0,
    exposureCount: 0,
    reactionEventIds: [],
    nutrients: seed.nutrients,
    nutrientSource: 'seed',
    sourceRef: truncateSourceRef(seed.sourceRef),
  };
}

/** Fields a seed food takes from its seed row only, and a family food keeps as its own. */
const OWN_FIELDS = ['unit', 'gramsPerPiece', 'pieceName', 'nameJa'] as const;

/**
 * A family food's own unit, piece weight, piece noun and Japanese name, those that are valid: the
 * rules do not check them, and a value no app writes must not weigh a meal.
 */
const isNoun = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== '' && value.length <= MAX_PIECE_NAME_LENGTH;

function ownFields(stored: Food): Pick<Food, (typeof OWN_FIELDS)[number]> {
  const { unit, gramsPerPiece, nameJa, pieceName } = stored as
    { unit?: unknown; gramsPerPiece?: unknown; nameJa?: unknown; pieceName?: { one?: unknown; other?: unknown } | null };
  const named = unit === 'piece' && typeof pieceName === 'object' && pieceName !== null
    && isNoun(pieceName.one) && isNoun(pieceName.other);
  const weighed = typeof gramsPerPiece === 'number' && gramsPerPiece >= MIN_PIECE_GRAMS && gramsPerPiece <= MAX_PIECE_GRAMS;
  return {
    // Pieces may be counted before their weight is known: the amount is saved, the grams come later.
    ...(unit === 'tsp' || unit === 'piece' || unit === 'ml' ? { unit } : {}),
    ...(weighed ? { gramsPerPiece } : {}),
    ...(named ? { pieceName: { one: pieceName.one, other: pieceName.other } as PieceName } : {}),
    ...(typeof nameJa === 'string' && nameJa.trim() ? { nameJa } : {}),
  };
}

/**
 * Stored nutrients as the charts can use them: every value a number, finite and not negative. The
 * rules do not check a family food's (a product read from its pack): one broken value drops them
 * all, so the food counts nothing rather than NaN.
 */
function isNutrients(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const values = value as Record<string, unknown>;
  return NUTRIENT_KEYS.every((key) => {
    const n = values[key];
    return typeof n === 'number' && Number.isFinite(n) && n >= 0;
  });
}

/**
 * The seed row joined by id on read, in memory only: nothing joined is written back. A seed food
 * (nutrientSource 'seed') takes the seed's nutrients, group, piece weight, grams per tsp and stage,
 * and the union of stored and seed allergens (stored first), so a correction to the seed reaches
 * every food a family already eats. A manual food keeps its own values. A food with a seed row
 * takes its natural unit and piece weight from the seed only: foodFromSeed leaves them out on
 * purpose, and a stored copy is ignored, so the seed stays the single source. A family food with
 * no seed row (a product read from its pack) keeps its own.
 */
function withSeed(stored: Food): Food {
  const food = { ...stored };
  for (const key of OWN_FIELDS) delete food[key];
  if (food.nutrients !== undefined && !isNutrients(food.nutrients)) delete food.nutrients;
  const seed = seedById.get(food.id);
  if (!seed) return { ...food, ...ownFields(stored) };
  const joined = { ...food, ...unitFields(seed) };
  if (food.nutrientSource !== 'seed') return joined;
  return {
    ...joined,
    group: seed.group,
    nutrients: seed.nutrients,
    gramsPerTsp: seed.gramsPerTsp,
    minStage: seed.minStage,
    allergens: [...new Set([...food.allergens, ...seed.allergens])],
  };
}

export function isValidFoodData(data: Record<string, unknown>): boolean {
  return (
    typeof data.name === 'string' &&
    data.name.length > 0 &&
    typeof data.group === 'string' &&
    VALID_GROUPS.has(data.group as FoodGroup) &&
    typeof data.gramsPerTsp === 'number' &&
    typeof data.minStage === 'number' &&
    data.minStage >= 1 &&
    data.minStage <= 4 &&
    typeof data.status === 'string' &&
    VALID_STATUSES.has(data.status as FoodStatus) &&
    typeof data.usageCount === 'number' &&
    typeof data.exposureCount === 'number' &&
    Array.isArray(data.allergens) &&
    Array.isArray(data.reactionEventIds) &&
    typeof data.nutrientSource === 'string' &&
    VALID_NUTRIENT_SOURCES.has(data.nutrientSource as Food['nutrientSource'])
  );
}

/**
 * A food with a seed row is written without its natural unit, piece weight or Japanese name: they
 * are joined from the seed on read. A family food with no seed row is written with its own.
 */
export function upsertFood(familyId: string, food: Food) {
  const { id, ...data } = food;
  if (seedById.has(id)) for (const key of OWN_FIELDS) delete data[key];
  return setDoc(doc(foodsCollection(familyId), id), data, { merge: true });
}

/**
 * usageCount/exposureCount also accept a Firestore `increment()` FieldValue
 * (see firebase/firestore) so callers can bump them atomically on the
 * server instead of read-then-write from a client snapshot, which is what
 * let two concurrent devices both compute the same "next" value and lose
 * one real exposure. The natural unit and piece weight are never written: they come from the seed.
 */
type FoodUpdateData = Partial<Omit<Food, 'usageCount' | 'exposureCount' | 'unit' | 'gramsPerPiece'>> & {
  usageCount?: number | FieldValue;
  exposureCount?: number | FieldValue;
};

export function updateFood(
  familyId: string,
  foodId: string,
  data: FoodUpdateData,
) {
  return updateDoc(doc(foodsCollection(familyId), foodId), data);
}

/**
 * The one writer of a family food's natural unit and piece weight after its creation (`updateFood`
 * refuses them). A seed food is left alone: the seed is their single source. Nothing is written
 * for empty fields.
 */
export async function updateOwnFields(
  familyId: string,
  foodId: string,
  fields: { unit?: NaturalUnit; gramsPerPiece?: number; pieceName?: PieceName },
): Promise<void> {
  if (seedById.has(foodId) || Object.keys(fields).length === 0) return;
  await updateDoc(doc(foodsCollection(familyId), foodId), fields);
}

export interface FoodSubscriptionResult {
  foods: Food[];
  fromCache: boolean;
  hasPendingWrites: boolean;
}

export function subscribeToFoods(
  familyId: string,
  callback: (result: FoodSubscriptionResult) => void,
  onError?: (error: Error) => void,
) {
  return onSnapshot(
    foodsCollection(familyId),
    { includeMetadataChanges: true },
    (snapshot) => {
      const foods: Food[] = [];
      for (const d of snapshot.docs) {
        const raw = d.data();
        if (!isValidFoodData(raw)) continue;
        foods.push(withSeed(repairCustomFood({ id: d.id, ...raw } as Food)));
      }
      callback({
        foods,
        fromCache: snapshot.metadata.fromCache,
        hasPendingWrites: snapshot.metadata.hasPendingWrites,
      });
    },
    (error) => {
      if (onError) {
        onError(error);
      } else if (import.meta.env.DEV) {
        console.error('Foods subscription error:', error);
      }
    },
  );
}
