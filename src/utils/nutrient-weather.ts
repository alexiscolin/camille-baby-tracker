import { format } from 'date-fns';
import { NUTRIENT_KEYS } from '../types/food';
import { emptyNutrients, mealNutrients } from './meal-nutrition';
import type { BabyEvent, MilkSource } from '../types/events';
import type { Food, NutrientKey, Nutrients } from '../types/food';

const DAY_FORMAT = 'yyyy-MM-dd';

/**
 * Which seed row stands in for each milk. The human milk and formula rows are
 * held per 100 mL — the 成分表 publishes 人乳 per 100 g and gives the
 * conversion in its own 備考 (100 mL = 101.7 g), so the density is applied
 * once, in the seed, instead of being a factor every caller has to remember.
 * Formula was already per 100 mL.
 *
 * `milk-whole` is the exception: it stays per 100 g, and 100 mL weighs 103.2 g,
 * so treating 100 mL as 100 g under-credits by 3 %. That is accepted: it is
 * negligible on iron and errs toward suggesting iron.
 *
 * `mixed` deliberately uses human milk rather than a blend: formula is
 * iron-fortified at roughly twenty times the level, so assuming it would hide
 * a real iron gap. Under-crediting milk errs toward suggesting iron-rich food,
 * which is the direction the guide already pushes for a breastfed baby.
 */
export const MILK_FOOD_ID: Record<MilkSource, string | null> = {
  breast: 'human-milk',
  mixed: 'human-milk',
  formula: 'formula-prepared',
  cow: 'milk-whole',
  none: null,
};

/**
 * How each milk reads in a sentence.
 */
export const MILK_NAME: Record<MilkSource, string> = {
  breast: 'breast milk',
  mixed: 'breast milk',
  formula: 'formula',
  cow: "cow's milk",
  none: 'milk',
};

export type NutrientKind = 'target' | 'limit' | 'context';

/** One published daily intake, before milk is taken off it. */
export interface ReferenceValue {
  key: NutrientKey;
  kind: NutrientKind;
  amount: number;
  /** The published 耐容上限量, where one exists at this age. */
  ceiling?: number;
  /** Why this nutrient is shown as an amount instead of graded. */
  note?: string;
  /**
   * Work out the share, but do not colour it. For a figure that is real and
   * worth reading yet would mislead as a verdict — iron before six months,
   * whose reference is set above what breast milk supplies, so every
   * exclusively breastfed baby would sit in amber for months with nothing to
   * do about it.
   */
  unbanded?: boolean;
}

export interface NutrientTarget {
  key: NutrientKey;
  kind: NutrientKind;
  /** The published daily intake for the whole diet. 0 for an ungraded row. */
  amount: number;
  /** The published upper limit for the whole diet. */
  ceiling?: number;
  /** Why this nutrient is shown as an amount instead of graded. */
  note?: string;
  /** Work out the share, but do not colour it. */
  unbanded?: boolean;
}

export type Band = 'met' | 'partial' | 'low';
export type Trend = 'up' | 'down' | 'flat';

export interface WeatherCell {
  date: string;
  /** The whole diet that day: what the meals brought, plus the milk. */
  amount: number;
  /** What the meals alone brought. Milk is the same every day, so this is the
   *  only part that answers "did she eat any of this today". */
  fromFood: number;
  ratio: number;
  band: Band | null;
  /** Past the upper limit on this day. Independent of `band`: a nutrient can be
   *  short of its target on the week and still blow the limit on one day. */
  overCeiling: boolean;
  /** At least one meal was logged this day, even one the baby refused. A day
   *  with none is not a day of zero intake: nobody said what she ate. */
  logged: boolean;
}

export interface WeatherRow {
  key: NutrientKey;
  kind: NutrientKind;
  /** The daily target this row was graded against, for the tooltip. */
  target: number;
  cells: WeatherCell[];
  /** How many days the verdict averages: logged days before today. */
  days: number;
  /** Mean of what the meals alone brought over those days. 0 when none count. */
  foodPerDay: number;
  /** Mean daily intake over the counted days, in the nutrient's own unit. */
  perDay: number;
  /** Mean daily intake over the counted days, as a share of the target. Null
   *  when no day counts. */
  ratio: number | null;
  trend: Trend | null;
  /** The counted-day average is past the upper limit — a habit, not a one-off day. */
  overCeiling: boolean;
  /** Why this nutrient is shown as an amount instead of graded. */
  note?: string;
}

/**
 * ponytail: heuristic band edges — no source gives daily cut-offs for an
 * infant, and the guide talks in weeks, not days. They exist to colour a grid,
 * never to diagnose. Move them if a source ever gives real ones.
 */
const MET = 0.8;
const PARTIAL = 0.4;
/** Relative change over the window before a trend is worth drawing an arrow for. */
const TREND_DELTA = 0.1;

const mean = (xs: number[]): number => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);

/** A target of zero means milk already covers it, so food has nothing to make up. */
const ratioOf = (amount: number, target: number): number => (target > 0 ? amount / target : 1);

/** What the milk alone brings in a day. Zero once milk has stopped. */
export function milkNutrients(
  source: MilkSource,
  mlPerDay: number,
  /** Read-only, and widened past Food: milk composition is reference data, so
   *  it comes from the seed rather than from what this family has logged. */
  byId: ReadonlyMap<string, { nutrients?: Nutrients }>,
): Nutrients {
  const id = MILK_FOOD_ID[source];
  const per100ml = id ? byId.get(id)?.nutrients : undefined;
  if (!per100ml) return emptyNutrients();

  const factor = mlPerDay / 100;
  const total = emptyNutrients();
  for (const key of NUTRIENT_KEYS) total[key] = per100ml[key] * factor;
  return total;
}

/**
 * The reference intake is for the whole diet, and the whole diet is what gets
 * graded — milk counted in, not subtracted out. It answers "is she getting what
 * she needs", which is the question a parent asks, rather than "are the meals
 * hitting a quota", which is a question about cooking.
 *
 * The trade is that a nutrient milk already covers reads as fine even when the
 * meals bring none of it, and that the figure moves with the milk volume the
 * family estimated. The view says so on screen.
 */
export function dailyTargets(reference: ReferenceValue[]): NutrientTarget[] {
  return reference.map(({ key, kind, amount, ceiling, note, unbanded }) => ({
    key,
    kind,
    amount: kind === 'context' ? 0 : amount,
    ...(ceiling === undefined ? {} : { ceiling }),
    ...(note === undefined ? {} : { note }),
    ...(unbanded ? { unbanded } : {}),
  }));
}

/** On a limit the scale is inverted: staying under it is the good outcome. */
export function bandOf(ratio: number, kind: NutrientKind): Band | null {
  if (kind === 'context') return null;
  if (kind === 'limit') {
    if (ratio > 1) return 'low';
    return ratio >= MET ? 'partial' : 'met';
  }
  if (ratio >= MET) return 'met';
  return ratio >= PARTIAL ? 'partial' : 'low';
}

/**
 * Direction of the amount itself, not of whether it is good news — on a limit
 * row, `up` is the bad way. The row carries its `kind` so the view can say so.
 * The middle day of an odd window is dropped rather than counted twice.
 */
function trendOf(amounts: number[], kind: NutrientKind): Trend | null {
  if (kind === 'context' || amounts.length < 2) return null;
  const half = Math.floor(amounts.length / 2);
  const early = mean(amounts.slice(0, half));
  const late = mean(amounts.slice(amounts.length - half));
  const scale = Math.max(early, late);
  if (scale === 0) return 'flat';
  if (late - early > scale * TREND_DELTA) return 'up';
  if (early - late > scale * TREND_DELTA) return 'down';
  return 'flat';
}

/**
 * One row per target, one cell per day. Every day gets a cell, but only days
 * with a meal logged, and before `today`, count toward the verdict: a day nobody
 * logged is not a day she ate nothing, and today is unfinished until it ends.
 * Today's cell is still drawn with whatever it has so far.
 *
 * The verdict is the mean over those days rather than any single day. One meal of liver
 * covers several days of iron, so a per-day pass mark would report which
 * vegetable was cooked, not whether the baby is short.
 */
export function buildNutrientWeather(
  events: BabyEvent[],
  byId: Map<string, Food>,
  days: { date: Date; label: string }[],
  targets: NutrientTarget[],
  /** What milk brings in a day, added to every day including days with no meal. */
  milk: Nutrients,
  today: Date,
): WeatherRow[] {
  const loggedDays = new Set<string>();
  const totalsByDay = new Map<string, Nutrients>();
  for (const day of days) totalsByDay.set(format(day.date, DAY_FORMAT), emptyNutrients());

  for (const event of events) {
    if (event.type !== 'meal') continue;
    const totals = totalsByDay.get(format(event.timestamp.toDate(), DAY_FORMAT));
    if (!totals) continue;
    loggedDays.add(format(event.timestamp.toDate(), DAY_FORMAT));
    const eaten = mealNutrients(event.items, byId);
    for (const key of NUTRIENT_KEYS) totals[key] += eaten[key];
  }

  const dayKeys = days.map((day) => format(day.date, DAY_FORMAT));
  const todayKey = format(today, DAY_FORMAT);
  // Day keys sort as dates, so "before today" is a string comparison.
  const counted = dayKeys.map((dayKey) => loggedDays.has(dayKey) && dayKey < todayKey);
  const onlyCounted = (xs: number[]) => xs.filter((_, i) => counted[i]);

  const over = (amount: number, ceiling?: number) => ceiling !== undefined && amount > ceiling;

  return targets.map(({ key, kind, amount, ceiling, note, unbanded }) => {
    // Milk is the same every day, so the shape of the row still comes from the
    // food; what changes is that a day reads as the diet, not as the cooking.
    const fromFood = dayKeys.map((dayKey) => totalsByDay.get(dayKey)![key]);
    const amounts = fromFood.map((eaten) => eaten + milk[key]);
    const cells = dayKeys.map((date, i) => {
      const ratio = ratioOf(amounts[i], amount);
      return {
        date,
        amount: amounts[i],
        fromFood: fromFood[i],
        ratio,
        band: unbanded ? null : bandOf(ratio, kind),
        overCeiling: over(amounts[i], ceiling),
        logged: loggedDays.has(date),
      };
    });

    const countedAmounts = onlyCounted(amounts);
    const perDay = mean(countedAmounts);
    const hasDays = countedAmounts.length > 0;

    return {
      key,
      kind,
      target: amount,
      cells,
      days: countedAmounts.length,
      foodPerDay: mean(onlyCounted(fromFood)),
      perDay,
      ratio: kind === 'context' || !hasDays ? null : ratioOf(perDay, amount),
      trend: trendOf(countedAmounts, kind),
      overCeiling: over(perDay, ceiling),
      ...(note === undefined ? {} : { note }),
    };
  });
}

/**
 * The nutrients worth acting on, worst first. Only floors: a ceiling is not
 * something to go shopping for, and an ungraded row has no opinion to give.
 */
export function nutrientGaps(rows: WeatherRow[], count = 2): NutrientKey[] {
  return rows
    .filter((row): row is WeatherRow & { ratio: number } =>
      row.kind === 'target' && row.ratio !== null && row.ratio < MET)
    .sort((a, b) => a.ratio - b.ratio)
    .slice(0, count)
    .map((row) => row.key);
}
