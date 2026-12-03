# Delete withdraws reaction: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deleting a meal also withdraws the reaction it put on its foods, in one atomic write.

**Architecture:**
- A new service function, `deleteMeal`, commits a single `writeBatch`. The batch deletes the event and writes the foods that `withdrawReaction` changed.
- `EventModal.handleDelete` routes meals to `deleteMeal` and every other event type to `deleteEvent`.

**Tech Stack:** TypeScript, Firebase Firestore (`writeBatch`), Vitest, Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-04-delete-withdraws-reaction-design.md`

## Global Constraints

- **Signature:**
  ```ts
  deleteMeal(familyId: string, mealId: string, changed: Food[], stamp: Timestamp): Promise<void>
  ```
  - It lives in `src/services/events.ts`.
  - It makes one `writeBatch(db)`, with `batch.delete` for the event doc `families/{familyId}/events/{mealId}`.
  - For each food in `changed`, it calls `batch.update` on `families/{familyId}/foods/{food.id}` with exactly `{ status, reactionEventIds, statusUpdatedAt: stamp }`.
  - It calls `batch.commit()` exactly once.
- **Which foods are "changed":** a food whose object identity differs from the catalog's entry. This is the check `persistFoodChanges` already uses (`food === catalog.get(food.id)` means unchanged). Both call sites share one helper. Do not copy the check.
- **Catalog still loading:** a meal delete is refused with the exact copy `Still loading foods. Try again in a moment.` In that case nothing is written, the confirm state is left as it is, and `deleting` stays false.
- **Non-meal events:** they keep calling `deleteEvent(familyId, id)`, unchanged.
- **Error copy on failure:** unchanged, `Could not delete — {message}`.
- **Firestore rules:** no change.
- **Code:** TS strict, no `any`, named exports, TDD, English only.

## Review Focus

1. **Meal whose reaction suspected egg only, with egg at 1 exposure.** One batch deletes the meal. Egg is written with `status: 'untried'` and `reactionEventIds: []`.
2. **Food also suspected by another meal (`['m1','m2']`), deleting m1.** It is written with `reactionEventIds: ['m2']` and stays `'suspected'`.
3. **A `confirmed_allergy` food that lists this meal's id.** It is not in `changed`, so it is never written.
4. **Deleting a meal while the foods are loading.** No delete call is made, and the loading copy is shown.
5. **Deleting a meal with no reaction.** `deleteMeal` is called with an empty `changed` list. Deleting a pee event calls `deleteEvent` only.

---

### Task 1: Meal delete withdraws its reaction atomically

**Files:**
- Modify `src/services/events.ts`: add `deleteMeal`.
- Modify `src/components/EventModal.tsx`:
  - `handleDelete`, around line 656;
  - `persistFoodChanges`, around line 408. Extract the shared changed-foods filter here.
- Test `src/services/events.test.ts` (new). Mock `firebase/firestore` the way `src/services/measurements.test.ts` does, and add `writeBatch`.
- Test `src/components/EventModal.test.tsx`. Add `deleteMeal` to the existing `../services/events` mock.

**Interfaces:**
- Consumes these, unchanged:
  - `withdrawReaction(foods: Food[], mealId: string): Food[]` from `src/utils/food-status.ts`;
  - `useFoods` with its `{ foods, loading }`.
- Produces `deleteMeal` as defined in Global Constraints.

- [ ] **Step 1: Write the failing tests.**
  - `deleteMeal`, in `events.test.ts`:
    - **Two changed foods:** one `delete` and two `update` calls, each `update` with exactly the three fields, and one `commit`.
    - **Empty `changed`:** one `delete`, no `update`, and one `commit`.
  - `EventModal`, delete flow in edit mode for a meal event `meal-1`:
    - **Single suspect.** Egg is `suspected` with `reactionEventIds: ['meal-1']`. Confirming the delete calls `deleteMeal('fam-1', 'meal-1', [egg'], <Timestamp>)`, where egg' has `status: 'untried'` and `reactionEventIds: []`. `deleteEvent` is not called.
    - **Two meals.** Tofu has `reactionEventIds: ['meal-1', 'meal-0']`. Its entry in `changed` keeps `['meal-0']` and status `suspected`.
    - **Locked food.** A `confirmed_allergy` food with `['meal-1']` is not in `changed`.
    - **Foods loading.** With `mockFoods.loading = true`, confirming shows `Still loading foods. Try again in a moment.` and neither `deleteMeal` nor `deleteEvent` is called.
    - **Batch failure.** When `deleteMeal` rejects with `Error('denied')`, the modal shows `Could not delete — denied`.
    - **Pee event.** The existing `should call deleteEvent when confirmed` test keeps passing, and `deleteMeal` is not called.
- [ ] **Step 2: Confirm the new tests fail.** Run:
  ```sh
  pnpm exec vitest run src/services/events.test.ts src/components/EventModal.test.tsx
  ```
  Expected: FAIL.
- [ ] **Step 3: Implement as in Files and Global Constraints.** `statusUpdatedAt` is `Timestamp.now()` at delete time.
- [ ] **Step 4: Run the full checks:** `pnpm test`, `pnpm exec tsc -b` and `pnpm lint`. Expected:
  - all tests pass;
  - `tsc` is clean;
  - lint shows only the 3 baseline errors.
- [ ] **Step 5: Commit.** Include the spec and this plan. Use the message `fix(food): deleting a meal withdraws its reaction`.
