import type { Timestamp } from 'firebase/firestore';
import type { Food } from '../types/food';

type TriedDates = Pick<Food, 'firstTriedAt' | 'lastTriedAt'>;

/**
 * The tried dates a meal at `stamp` changes, and only those. `firstTriedAt` is
 * the earliest meal and `lastTriedAt` the latest, so a back-dated meal can move
 * the first one earlier but never the last one backwards. A date already in
 * order is left out: no write.
 */
export function triedDates(food: TriedDates, stamp: Timestamp): Partial<TriedDates> {
  const { firstTriedAt, lastTriedAt } = food;
  const out: Partial<TriedDates> = {};
  if (!firstTriedAt || stamp.toMillis() < firstTriedAt.toMillis()) out.firstTriedAt = stamp;
  if (!lastTriedAt) {
    if (!firstTriedAt) {
      out.lastTriedAt = stamp;
    } else if (stamp.toMillis() > firstTriedAt.toMillis()) {
      out.lastTriedAt = stamp;
    } else if (stamp.toMillis() < firstTriedAt.toMillis()) {
      // The stored first date is the latest meal we know.
      out.lastTriedAt = firstTriedAt;
    }
  } else if (stamp.toMillis() > lastTriedAt.toMillis()) {
    out.lastTriedAt = stamp;
  }
  return out;
}
