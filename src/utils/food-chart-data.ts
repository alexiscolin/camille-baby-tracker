import { format } from 'date-fns';
import { eatenGrams } from './meal-nutrition';
import { NON_SOLID_IDS } from './weaning-rules';
import { NUTRIENT_KEYS, FOOD_GROUPS } from '../types/food';
import type { BabyEvent } from '../types/events';
import type { Food, FoodGroup, MealEvent, NutrientKey } from '../types/food';

const DAY_FORMAT = 'yyyy-MM-dd';

export type GroupIntakeRow = { date: string; label: string } & Record<FoodGroup, number>;

function emptyGroupTotals(): Record<FoodGroup, number> {
  return Object.fromEntries(FOOD_GROUPS.map((g) => [g, 0])) as Record<FoodGroup, number>;
}

function mealEvents(events: BabyEvent[]): MealEvent[] {
  return events.filter((event): event is MealEvent => event.type === 'meal');
}

/**
 * Grams eaten per food group per day, with a zero row for days without meals. Water, teas, ORS,
 * formula and breast milk are not food eaten: left out (cow milk stays, in dairy).
 */
export function buildGroupIntake(
  events: BabyEvent[],
  byId: Map<string, Food>,
  days: { date: Date; label: string }[],
): GroupIntakeRow[] {
  const totalsByDay = new Map<string, Record<FoodGroup, number>>();
  for (const day of days) {
    totalsByDay.set(format(day.date, DAY_FORMAT), emptyGroupTotals());
  }

  for (const event of mealEvents(events)) {
    const key = format(event.timestamp.toDate(), DAY_FORMAT);
    const totals = totalsByDay.get(key);
    if (!totals) continue;
    for (const item of event.items) {
      const food = byId.get(item.foodId);
      if (!food || NON_SOLID_IDS.has(item.foodId)) continue;
      totals[food.group] += eatenGrams(item, food);
    }
  }

  return days.map((day) => {
    const key = format(day.date, DAY_FORMAT);
    return { date: key, label: day.label, ...totalsByDay.get(key)! };
  });
}

/** Cumulative count of distinct foods ever eaten (a refused one is not), up to and including each day, drinks left out as above. */
export function buildVarietyCurve(
  events: BabyEvent[],
  days: { date: Date; label: string }[],
): { label: string; total: number }[] {
  const eatenByDay = new Map<string, Set<string>>();
  for (const day of days) {
    eatenByDay.set(format(day.date, DAY_FORMAT), new Set<string>());
  }

  for (const event of mealEvents(events)) {
    const key = format(event.timestamp.toDate(), DAY_FORMAT);
    const eaten = eatenByDay.get(key);
    if (!eaten) continue;
    for (const item of event.items) {
      if (!NON_SOLID_IDS.has(item.foodId) && item.acceptance !== 'refused') eaten.add(item.foodId);
    }
  }

  const seen = new Set<string>();
  return days.map((day) => {
    const eaten = eatenByDay.get(format(day.date, DAY_FORMAT))!;
    for (const foodId of eaten) seen.add(foodId);
    return { label: day.label, total: seen.size };
  });
}

/**
 * Lifetime first exposure, read from the catalog instead of a range of events.
 * `firstTriedAt` is the day a food entered the diet, so the earliest such day
 * among the foods carrying a nutrient is the day that nutrient started — which
 * is the question the view exists to answer, and it does not shrink to the
 * selected range the way an events-based answer does.
 *
 * It asks only whether the food contains the nutrient at all, so a trace amount
 * that would round toward zero once scaled by an eaten quantity still counts.
 */
export function buildFirstExposureFromCatalog(
  foods: Food[],
): { nutrient: NutrientKey; date: Date | null; foodName: string | null }[] {
  const first = new Map<NutrientKey, { date: Date; foodName: string }>();

  for (const food of foods) {
    if (!food.firstTriedAt || !food.nutrients) continue;
    const date = food.firstTriedAt.toDate();
    for (const key of NUTRIENT_KEYS) {
      if (food.nutrients[key] <= 0) continue;
      const hit = first.get(key);
      if (!hit || date < hit.date) first.set(key, { date, foodName: food.name });
    }
  }

  return NUTRIENT_KEYS.map((nutrient) => {
    const hit = first.get(nutrient);
    return { nutrient, date: hit?.date ?? null, foodName: hit?.foodName ?? null };
  });
}
