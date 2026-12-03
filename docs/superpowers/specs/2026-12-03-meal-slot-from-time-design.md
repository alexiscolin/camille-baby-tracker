# The meal slot follows the time (design)

## Why

A new meal always starts as Lunch (`EventModal.tsx:138-140`), whatever the time.

- Breakfast at 07:30 and dinner at 18:30 are saved as Lunch unless the parent changes the slot. The meal-rhythm chart (`getMealSlotDistribution`) is then wrong.
- Every non-lunch meal needs one more tap.

This was found by the 2026-12-03 gap analysis (N11). The user approved the approach on 2026-12-03: derive the slot from the form time, using the `DEFAULT_SLOT_TIMES` boundaries.

## Approaches

- **Chosen: the nearest slot time.**
  - The slot is the one whose `DEFAULT_SLOT_TIMES` entry is closest to the form time.
  - The boundaries are the midpoints: 10:00, 14:00 and 17:00.
  - There is one source of truth: change a slot time, and the boundaries move with it.
- **Rejected: a separate table of hour ranges.** It would be a second source of truth for the same clock.

## Design

1. **`slotForTime(time: 'HH:mm'): MealSlot`** is a pure helper next to `DEFAULT_SLOT_TIMES`.
   - It picks the slot whose default time is nearest on the clock.
   - A tie goes to the later slot, so 10:00 is lunch.
   - With 08/12/16/18 that gives:
     - before 10:00 → breakfast (this includes the small hours);
     - 10:00 to 13:59 → lunch;
     - 14:00 to 16:59 → snack;
     - 17:00 and later → dinner.
   - Plain minutes from midnight, with no wrap-around: 23:30 is dinner and 00:30 is breakfast.
2. **A new blank meal** (add mode, not a copy) starts on `slotForTime(time)`.
3. **The slot follows the time** while the parent has not picked a slot by hand.
   - Changing the time field moves the slot.
   - A dictated time with no slot moves it too.
   - A tap on a slot, or a dictated slot, stops the following for this form.
4. **Edits and copies** keep their stored slot and never follow.

## Known limit

A 10:00 morning snack opens as Lunch. One tap fixes it. The nearest-time rule does not guess snacks better than the stored defaults do.

## Non-goals

- No change to `DEFAULT_SLOT_TIMES`, to the chart, or to how dictation reads a slot.
