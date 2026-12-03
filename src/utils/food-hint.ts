import type { SeedFood } from '../types/food';

/**
 * Advisory line shown under a meal row. Never blocks logging.
 * - Age floor: shown whenever the baby's age is known and below the floor.
 * - Note: shown only on a first try.
 */
export function foodHint(
  seed: Pick<SeedFood, 'minAgeMonths' | 'note'> | undefined,
  ageMonths: number | undefined,
  firstTry: boolean,
): string | null {
  if (!seed) return null;
  const parts: string[] = [];
  const belowFloor =
    seed.minAgeMonths !== undefined && ageMonths !== undefined && ageMonths < seed.minAgeMonths;
  if (belowFloor) parts.push(`From ${seed.minAgeMonths} months.`);
  if (seed.note && (belowFloor || firstTry)) parts.push(seed.note);
  return parts.length > 0 ? parts.join(' ') : null;
}
