import type { Timestamp } from 'firebase/firestore';
import type { Food, FoodStatus, MealEvent, MealItem } from '../types/food';

const CLEAN_EXPOSURES_FOR_SAFE = 3;
const MANUAL_STATUSES: readonly FoodStatus[] = ['confirmed_allergy', 'avoid'];

export function isManualStatus(status: FoodStatus): boolean {
  return MANUAL_STATUSES.includes(status);
}

const FLAGGED_STATUSES: readonly FoodStatus[] = ['watch', 'suspected', 'confirmed_allergy', 'avoid'];

/** A reaction on file, or a parent's call: never something to push. */
export function isFlagged(status: FoodStatus): boolean {
  return FLAGGED_STATUSES.includes(status);
}

export function deriveStatus(
  food: Pick<Food, 'status' | 'exposureCount' | 'reactionEventIds'>,
  cleanExposuresSinceReaction: number,
): FoodStatus {
  if (isManualStatus(food.status)) return food.status;

  const hasReaction = food.reactionEventIds.length > 0;
  if (!hasReaction) {
    return food.exposureCount >= CLEAN_EXPOSURES_FOR_SAFE ? 'safe' : 'untried';
  }
  if (cleanExposuresSinceReaction === 0) return 'suspected';
  if (cleanExposuresSinceReaction >= CLEAN_EXPOSURES_FOR_SAFE) return 'safe';
  return 'watch';
}

/**
 * Nothing writes `safe` when a meal is saved: `untried` only means "no reaction
 * on file", so the third clean meal is read off the counter at display time.
 */
export function effectiveStatus(food: Pick<Food, 'status' | 'exposureCount'>): FoodStatus {
  return food.status === 'untried' && food.exposureCount >= CLEAN_EXPOSURES_FOR_SAFE
    ? 'safe'
    : food.status;
}

/** Foods to suspect after a reaction: the novel ones, or all of them. */
export function novelFoodIds(items: MealItem[]): string[] {
  const novel = items.filter((i) => i.firstTry).map((i) => i.foodId);
  return novel.length > 0 ? novel : items.map((i) => i.foodId);
}

export function applyReaction(foods: Food[], meal: MealEvent, mealId: string): Food[] {
  const suspects = new Set(
    meal.reaction?.suspectedFoodIds.length
      ? meal.reaction.suspectedFoodIds
      : novelFoodIds(meal.items),
  );
  return foods.map((food) => {
    if (!suspects.has(food.id) || isManualStatus(food.status)) return food;
    if (food.reactionEventIds.includes(mealId)) return food;
    return {
      ...food,
      status: 'suspected',
      reactionEventIds: [...food.reactionEventIds, mealId],
    };
  });
}

/**
 * The inverse of applyReaction, for when a reaction is removed from a meal.
 * Only this meal's id is dropped: a food suspected because of a *different*
 * meal stays suspected. Untouched foods keep their identity, so a caller can
 * persist just the ones that changed.
 */
export function withdrawReaction(foods: Food[], mealId: string): Food[] {
  return foods.map((food) => {
    if (!food.reactionEventIds.includes(mealId) || isManualStatus(food.status)) return food;
    const reactionEventIds = food.reactionEventIds.filter((id) => id !== mealId);
    return {
      ...food,
      reactionEventIds,
      // 0 clean exposures: a food still carrying another reaction stays suspected.
      status: deriveStatus({ ...food, reactionEventIds }, 0),
    };
  });
}

/**
 * The foods a pass (applyReaction, withdrawReaction) actually changed. Both
 * return the same object for an untouched food, so identity against the
 * catalog entry is the change check. Shared by every write-back of such a pass.
 */
export function changedFoods(foods: Food[], catalog: Map<string, Food>): Food[] {
  return foods.filter((food) => food !== catalog.get(food.id));
}

/** The fields a reaction pass writes back for one food. */
export function reactionUpdate(food: Food, stamp: Timestamp) {
  return {
    status: food.status,
    reactionEventIds: food.reactionEventIds,
    statusUpdatedAt: stamp,
  };
}

const LABELS: Record<Exclude<FoodStatus, 'safe'>, string> = {
  untried: 'Not introduced',
  watch: 'Watch',
  suspected: 'Suspected',
  confirmed_allergy: 'Allergy',
  avoid: 'Avoid',
};

/**
 * Never says "safe". Three uneventful meals mean "no reaction observed",
 * not "harmless" — the distinction matters most on the major allergens.
 */
export function statusLabel(food: Pick<Food, 'status' | 'exposureCount'>): string {
  const status = effectiveStatus(food);
  if (status === 'safe') return `No reaction ×${food.exposureCount}`;
  // `untried` also covers the first two tastes, before three clean ones make it `safe`.
  if (status === 'untried' && food.exposureCount > 0) return `Tried ×${food.exposureCount}`;
  return LABELS[status];
}
