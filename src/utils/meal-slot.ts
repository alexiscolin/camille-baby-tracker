import { DEFAULT_SLOT_TIMES, MEAL_SLOTS, type MealSlot } from '../types/food';

function minutesOf(time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

/**
 * The meal slot whose default time is nearest to `time` (`HH:mm`). Read from
 * the default-times table, so the two never drift apart. A tie goes to the
 * later slot: 10:00 is lunch, 14:00 a snack, 17:00 dinner.
 */
export function slotForTime(time: string): MealSlot {
  const at = minutesOf(time);
  let best: MealSlot = MEAL_SLOTS[0];
  let bestDistance = Infinity;
  for (const slot of MEAL_SLOTS) {
    const slotMinutes = minutesOf(DEFAULT_SLOT_TIMES[slot]);
    const distance = Math.abs(at - slotMinutes);
    if (distance < bestDistance || (distance === bestDistance && slotMinutes > minutesOf(DEFAULT_SLOT_TIMES[best]))) {
      best = slot;
      bestDistance = distance;
    }
  }
  return best;
}
