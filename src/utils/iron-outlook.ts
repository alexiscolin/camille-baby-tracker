import { referenceFor } from '../data/nutrient-reference';
import { milkNutrients } from './nutrient-weather';
import { buildHoldBackMap, ceilingWarning } from './next-foods';
import { IRON_RICH_MG, NUTRIENT_NUDGE_FROM_MONTHS } from './weaning-rules';
import { servingGrams } from './shopping-list';
import { effectiveStatus } from './food-status';
import { isIntroduced } from './weaning-progress';
import type { NextFoodCandidate } from './next-foods';
import type { BabySex, MilkSource } from '../types/events';
import type { Food, FoodStatus, SeedFood, WeaningStage } from '../types/food';

/**
 * Iron gets its own answer because it is the one nutrient where a breastfed
 * baby's milk never catches up, at any age and any volume, and because the
 * amount her meals have to bring is both large and flat — about 4.3 mg a day
 * from six months onwards, which is essentially the whole requirement.
 *
 * The deciding factor is how she is fed, not how old she is. Japanese infant
 * formula runs 0.78-0.90 mg per 100 mL prepared against breast milk's 0.04, so
 * a bottle-fed baby's milk covers the requirement at 600 mL and a breastfed
 * baby's never does. Age only sets when the requirement rises.
 */
export interface IronSuggestion {
  food: SeedFood;
  /** Serving the iron is counted on, in grams. */
  grams: number;
  /** Iron in that serving, in mg. */
  ironMg: number;
}

export interface IronOutlook {
  /** The published daily requirement for the whole diet at this age. */
  need: number;
  /** What milk brings at the volume set. */
  fromMilk: number;
  /** What the meals have to bring: the requirement less the milk. */
  needFromFood: number;
  /** How far the meals still are from that, on average. Null when no logged
   *  day is counted yet, so there is nothing to compare. */
  shortBy: number | null;
  /** The job has not started: the requirement rises ninefold at six months. */
  startsAtSixMonths: boolean;
  /** Iron-rich foods she can be served now, most iron per serving first. */
  suggestions: IronSuggestion[];
  /** A serving caution on one of the suggestions, if any carries one. */
  caution: string | null;
}

/** How many foods to name. More than a few reads as a list to work through. */
const SUGGESTION_LIMIT = 4;

/** A reaction on file, or a parent's call: never something to push. */
const WITHHELD: ReadonlySet<FoodStatus> = new Set(['confirmed_allergy', 'avoid', 'suspected', 'watch']);

/**
 * Foods the iron card may name: what is ready to start, plus what she already
 * eats, less anything with a reaction on file.
 */
export function ironPool(
  candidates: readonly NextFoodCandidate[],
  foods: readonly Food[],
  seedById: ReadonlyMap<string, SeedFood>,
): SeedFood[] {
  const pool = new Map<string, SeedFood>();
  for (const c of candidates) if (c.readiness === 'now') pool.set(c.seed.id, c.seed);
  for (const f of foods) {
    const seed = seedById.get(f.id);
    if (isIntroduced(f) && seed) pool.set(f.id, seed);
  }

  // The same rules `rankNextFoods` applies to a new food: a food's own status,
  // and an allergen it shares with a flagged one (egg yolk after a suspected egg).
  const statusById = new Map(foods.map((f) => [f.id, effectiveStatus(f)]));
  const heldAllergens = buildHoldBackMap([...foods]);
  return [...pool.values()].filter((s) =>
    !WITHHELD.has(statusById.get(s.id) ?? 'untried')
    && !s.allergens.some((a) => heldAllergens.has(a)));
}

export function ironOutlook(input: {
  ageMonths: number;
  sex?: BabySex;
  source: MilkSource;
  mlPerDay: number;
  /** Iron the meals bring per day, averaged over the logged past days. Null when none count. */
  fromFood: number | null;
  byId: ReadonlyMap<string, SeedFood>;
  /** Foods she can be served now; see `ironPool`. */
  pool: readonly SeedFood[];
  stage: WeaningStage | null;
}): IronOutlook {
  const { ageMonths, sex, source, mlPerDay, fromFood, byId, pool, stage } = input;
  const startsAtSixMonths = ageMonths < NUTRIENT_NUDGE_FROM_MONTHS;

  // Under six months the figure worth showing is the one that is coming, not
  // the milk-derived one for today — the whole point is the size of the step.
  const lookAt = Math.max(ageMonths, NUTRIENT_NUDGE_FROM_MONTHS);
  const need = referenceFor(lookAt, sex).find((r) => r.key === 'ironMg')?.amount ?? 0;

  const fromMilk = milkNutrients(source, mlPerDay, byId).ironMg;
  const needFromFood = Math.max(0, need - fromMilk);
  const shortBy = fromFood === null ? null : Math.max(0, needFromFood - fromFood);

  // Nothing to suggest when milk already covers it: pushing liver at a
  // formula-fed baby would be advice for a problem she does not have.
  const reference = referenceFor(lookAt, sex);
  const suggestions: IronSuggestion[] = needFromFood === 0 || stage === null ? [] : pool
    .filter((s) => s.suggest !== false && s.nutrients.ironMg >= IRON_RICH_MG)
    .map((food) => {
      // A food the card itself says to give by the teaspoon is ranked on a
      // teaspoon, or it would top the list on a serving it tells her to avoid.
      const grams = ceilingWarning(food, reference) !== null ? food.gramsPerTsp : servingGrams(food, stage);
      return { food, grams, ironMg: (food.nutrients.ironMg * grams) / 100 };
    })
    .sort((a, b) => b.ironMg - a.ironMg)
    .slice(0, SUGGESTION_LIMIT);

  const caution = suggestions
    .map(({ food }) => ceilingWarning(food, reference))
    .find((warning): warning is string => warning !== null) ?? null;

  return { need, fromMilk, needFromFood, shortBy, startsAtSixMonths, suggestions, caution };
}
