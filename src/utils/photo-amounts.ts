import type { NaturalUnit, NutrientKey, PortionFood, SeedFood, WeaningStage } from '../types/food';
import { referenceFor } from '../data/nutrient-reference';
import { packGrams } from './product-label';
import { isPinchFood, servingGrams, slotOf } from './shopping-list';

export type { PortionFood } from '../types/food';

/** Counted or poured: a spooned food (tsp) is sized from a portion in grams. */
const isCountedOrPoured = (unit: NaturalUnit | undefined): unit is 'piece' | 'ml' => unit === 'piece' || unit === 'ml';

/** Above this, a lone food is too dense to size from a portion (cheeses): it is asked. */
const MAX_ESTIMATED_KCAL = 250;
/** A container weight is one meal only within this range of her stage meal. */
const PACK_RANGE = { min: 1 / 3, max: 5 } as const;
/**
 * And only within this range in grams: a baby food pouch, jar, cup or tray is 40–180 g. Below is a
 * dry product, above a family pack, whatever a grain or dairy portion makes ×5 of her meal. A
 * count of units (「15g×8個」) is small by design: only the ceiling applies to it.
 */
const CONTAINER_GRAMS = { min: 40, max: 180 } as const;

/** Each nutrient's strictest daily upper limit over the weaning ages. */
const CEILINGS: ReadonlyMap<NutrientKey, number> = (() => {
  const strictest = new Map<NutrientKey, number>();
  for (const months of [6, 9, 12, 18]) {
    for (const { key, ceiling } of referenceFor(months)) {
      if (ceiling !== undefined && ceiling > 0) strictest.set(key, Math.min(strictest.get(key) ?? Infinity, ceiling));
    }
  }
  return strictest;
})();

/** The grams of a food past which it passes a daily upper limit; undefined when none is near. */
function ceilingGrams(s: SeedFood): number | undefined {
  let grams = Infinity;
  for (const [key, ceiling] of CEILINGS) {
    const per100 = s.nutrients[key];
    if (per100 > 0) grams = Math.min(grams, (ceiling / per100) * 100);
  }
  return Number.isFinite(grams) ? grams : undefined;
}

export function toPortionFood(s: SeedFood): PortionFood {
  const ceiling = ceilingGrams(s);
  return {
    id: s.id, group: s.group, allergens: s.allergens, gramsPerTsp: s.gramsPerTsp, energyKcal: s.nutrients.energyKcal,
    ...(s.gramsPerPiece ? { gramsPerPiece: s.gramsPerPiece } : {}), ...(isCountedOrPoured(s.unit) ? { unit: s.unit } : {}),
    ...(ceiling === undefined ? {} : { ceilingGrams: ceiling }),
  };
}

const portionOf = (food: PortionFood, stage: WeaningStage): number | null =>
  food.gramsPerTsp === undefined ? null : servingGrams({ ...food, gramsPerTsp: food.gramsPerTsp }, stage);

/** Rank weights n…1: a Japanese ingredient list is by weight, most first. */
const byRank = (n: number) => Array.from({ length: n }, (_, i) => (n - i) / ((n * (n + 1)) / 2));

/**
 * Each ingredient's share of its pack. A printed % wins; the unprinted split what is left by rank.
 * Printed % that cannot be right (over 100, or leaving nothing for the unprinted) are ignored. All
 * printed and under 100: kept as printed, the rest being water or minor ingredients.
 */
export function packShares(shares: (number | null)[]): number[] {
  const printed = shares.reduce<number>((sum, s) => sum + (s ?? 0), 0);
  const unprinted = shares.filter((s) => s === null).length;
  const usable = printed <= 100 && (unprinted === 0 || printed < 100) && printed > 0;
  if (!usable) return byRank(shares.length);
  const rest = byRank(unprinted).map((w) => (w * (100 - printed)) / 100);
  let next = 0;
  return shares.map((s) => (s === null ? rest[next++] : s / 100));
}

/** Grams of each ingredient in `grams` of its pack: rounded to the gram, at least 1. */
export function splitPack(grams: number, shares: number[]): number[] {
  return shares.map((share) => Math.max(1, Math.round(grams * share)));
}

/**
 * Her stage meal for a pack's foods: per guide slot they span, the largest portion in it, summed.
 * Zero when none has a portion.
 */
function stageMeal(foods: PortionFood[], stage: WeaningStage): number {
  const bySlot = new Map<string, number>();
  for (const food of foods) {
    const slot = slotOf(food.group);
    const portion = portionOf(food, stage);
    if (slot && portion !== null) bySlot.set(slot, Math.max(bySlot.get(slot) ?? 0, portion));
  }
  return [...bySlot.values()].reduce((sum, g) => sum + g, 0);
}

/**
 * One container's grams: its printed weight when it is plausibly one meal at her stage (a freeze-dried
 * pack or a family pack is not), else her stage meal, `guessed`. Null when neither can be told.
 */
export function packOneGrams(
  content: string | null, foods: PortionFood[], stage: WeaningStage,
): { grams: number; units: boolean; guessed: boolean } | null {
  const read = packGrams(content);
  const container = read && read.grams <= CONTAINER_GRAMS.max && (read.units || read.grams >= CONTAINER_GRAMS.min) ? read : null;
  const meal = stageMeal(foods, stage);
  if (meal === 0) return container ? { ...container, guessed: false } : null;
  if (container && container.grams >= meal * PACK_RANGE.min && container.grams <= meal * PACK_RANGE.max) {
    return { ...container, guessed: false };
  }
  return { grams: meal, units: false, guessed: true };
}

/**
 * A lone food's guide portion, or null when it is asked instead: pinch, dense, counted, poured or
 * unknown foods, a food with no portion at her stage (dairy at 5–6 months), and a portion past a
 * daily upper limit (liver).
 */
function lonePortion(food: PortionFood, stage: WeaningStage): number | null {
  if (isCountedOrPoured(food.unit) || food.gramsPerTsp === undefined) return null;
  if (isPinchFood({ group: food.group, gramsPerTsp: food.gramsPerTsp })) return null;
  if ((food.energyKcal ?? 0) > MAX_ESTIMATED_KCAL) return null;
  const portion = portionOf(food, stage);
  if (portion === null || portion <= 0) return null;
  return food.ceilingGrams !== undefined && portion > food.ceilingGrams ? null : portion;
}

/**
 * Plausible grams for the lone foods of one meal: each slot's guide portion shared among the foods
 * estimated in it (two vegetables, 15 g each). Null: asked.
 */
export function lonePortions(foods: PortionFood[], stage: WeaningStage): (number | null)[] {
  const portions = foods.map((food) => lonePortion(food, stage));
  const inSlot = new Map<string, number>();
  foods.forEach((food, i) => {
    const slot = slotOf(food.group);
    if (slot && portions[i] !== null) inSlot.set(slot, (inSlot.get(slot) ?? 0) + 1);
  });
  return portions.map((portion, i) => {
    const slot = slotOf(foods[i].group);
    return portion === null || !slot ? null : Math.max(1, Math.round(portion / inSlot.get(slot)!));
  });
}
