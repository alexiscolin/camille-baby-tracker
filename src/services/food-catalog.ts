import {
  collection,
  setDoc,
  updateDoc,
  doc,
  onSnapshot,
} from 'firebase/firestore';
import type { FieldValue } from 'firebase/firestore';
import { db } from './firebase';
import { FOOD_GROUPS, FOOD_STATUSES } from '../types/food';
import type { Food, SeedFood, FoodGroup, FoodStatus } from '../types/food';
import { repairCustomFood } from '../utils/custom-food';
import { unitFields } from '../utils/natural-unit';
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

/**
 * The seed row joined by id on read, in memory only: nothing joined is written back. A seed food
 * (nutrientSource 'seed') takes the seed's nutrients, group, piece weight, grams per tsp and stage,
 * and the union of stored and seed allergens (stored first), so a correction to the seed reaches
 * every food a family already eats. A manual food keeps its own values. The natural unit and piece
 * weight always come from the seed: foodFromSeed leaves them out on purpose, and a stored copy is
 * ignored, so the seed stays the single source.
 */
function withSeed(stored: Food): Food {
  const food = { ...stored };
  delete food.unit;
  delete food.gramsPerPiece;
  const seed = seedById.get(food.id);
  if (!seed) return food;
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

/** Never writes the natural unit or the piece weight: they are joined from the seed on read. */
export function upsertFood(familyId: string, food: Food) {
  const { id, ...data } = food;
  delete data.unit;
  delete data.gramsPerPiece;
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
