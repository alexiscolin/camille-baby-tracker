# Meal slot from time: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new meal opens on the slot that matches its time, and follows the time until the parent picks a slot.

**Architecture:**
- A pure `slotForTime` helper reads `DEFAULT_SLOT_TIMES`.
- `EventModal` seeds the slot from it.
- `EventModal` re-derives the slot on every time change, until the slot has been chosen.

**Tech Stack:** React 19, TS strict, Vitest, Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-03-meal-slot-from-time-design.md`

## Global Constraints

- **`slotForTime(time)`** returns the slot whose `DEFAULT_SLOT_TIMES` entry is nearest in minutes from midnight.
  - There is no wrap-around.
  - A tie goes to the later slot.
  - With the current table this gives:
    - before 10:00 → breakfast;
    - 10:00–13:59 → lunch;
    - 14:00–16:59 → snack;
    - 17:00 and later → dinner.
  - Compute the slot from the table. Never hard-code the boundaries.
- **A new blank meal** starts on `slotForTime(form time)`. This is add mode where the source is not a meal.
- **The slot follows the time** (time input, or a dictated `time`) until the slot is chosen.
  - Choosing means a tap on the slot picker, or a dictated `mealSlot`.
  - When a dictation brings both `mealSlot` and `time`, the dictated slot wins.
- **An edit, or a copy of a meal,** keeps the stored slot and never follows.
- **Code:** TS strict, no `any`, named exports, TDD, English only.

## Review Focus

1. **"Log a meal" at 18:30.** The meal saves as dinner with no tap.
2. **Back-dating by hand at 21:00 to 07:30.** The slot becomes breakfast.
3. **The parent picks Snack, then fixes the time.** Snack stays.
4. **Dictation « à 8h »** gives a time with no slot, so breakfast (the slot follows the time). Dictation « au dîner » sets dinner, and a later change of the time keeps dinner.
5. **Editing a stored dinner** and changing its time keeps dinner.

---

### Task 1: Slot follows time

**Files:**
- Create `src/utils/meal-slot.ts` and `src/utils/meal-slot.test.ts`.
- Modify `src/components/EventModal.tsx`:
  - the initial `mealSlot` (line ~138);
  - the time input `onChange` (line ~754);
  - `handleVoiceDraft` (line ~244);
  - the `onMealSlotChange` passed to `MealFields` (line ~788).
  - Use a ref for "the slot was chosen", seeded `true` when the source is a meal.
- Test: `src/components/EventModal.test.tsx`.

**Interfaces:**
- Produces `export function slotForTime(time: string): MealSlot`. The `time` argument is `HH:mm`.

- [ ] **Step 1: Write the failing tests.**
  - `slotForTime`:
    - `'07:30'` → breakfast;
    - `'09:59'` → breakfast;
    - `'10:00'` → lunch;
    - `'13:59'` → lunch;
    - `'14:00'` → snack;
    - `'16:59'` → snack;
    - `'17:00'` → dinner;
    - `'23:30'` → dinner;
    - `'00:30'` → breakfast.
  - `EventModal` (follow the existing meal tests near lines 1150–1265):
    - add at 18:30 and save → `mealSlot` is `'dinner'`;
    - add at 12:00 → still `'lunch'`, so the existing "entered by hand" test stays green;
    - add at 12:00, change the time input to 07:30 and save → `'breakfast'`;
    - add at 12:00, pick Snack, change the time to 19:00 and save → `'snack'`;
    - a dictation with `time: '08:00'` and no `mealSlot`, on a form opened at 12:00 → `'breakfast'`;
    - a dictation with `mealSlot: 'dinner'` and no time, then a time change to 08:00 → `'dinner'`;
    - edit a stored dinner meal, change the time to 08:00 and save → the update's `mealSlot` is `'dinner'`.

- [ ] **Step 2: Run the tests and confirm they fail.**
  - Run: `pnpm exec vitest run src/utils/meal-slot.test.ts src/components/EventModal.test.tsx`
  - Expected: FAIL.

- [ ] **Step 3: Implement as described in Files.**

- [ ] **Step 4: Run the full checks.**
  - Run: `pnpm test`, `pnpm exec tsc -b` and `pnpm lint`.
  - Expected: everything passes, tsc is clean, and lint shows only the 3 baseline errors.

- [ ] **Step 5: Commit.** Include the spec and this plan. Message: `fix(meal): the meal slot follows the time until it is picked`
