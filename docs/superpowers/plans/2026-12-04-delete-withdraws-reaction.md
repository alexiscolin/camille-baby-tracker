# Delete withdraws reaction: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deleting a meal also withdraws the reaction it put on its foods. The withdrawal is computed on server state and happens in one atomic write.

**Architecture:**
- A new service function, `deleteMeal(familyId, mealId)`, finds the flagged foods with a server query.
- If it finds none, it deletes the event directly.
- If it finds some, one `runTransaction` re-reads them, applies `withdrawReaction`, writes the foods that changed and deletes the event.
- `EventModal.handleDelete` routes meals to `deleteMeal` and every other event type to `deleteEvent`.

**Tech Stack:** TypeScript, Firebase Firestore (`getDocs`, `runTransaction`), Vitest, Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-04-delete-withdraws-reaction-design.md`

## Global Constraints

**Fix round 1 changed this plan.** The first version used a `writeBatch` built from the screen's snapshot. A stale device could then overwrite a `confirmed_allergy` lock. The rules below replace that version.

- **`deleteMeal(familyId: string, mealId: string): Promise<void>`** lives in `src/services/events.ts`. It works in this order:
  1. It runs a `getDocs(query(foods, where('reactionEventIds', 'array-contains', mealId)))` on `families/{familyId}/foods`.
  2. **The query matches nothing:** it calls `deleteDoc` on `families/{familyId}/events/{mealId}`. It does not open a transaction.
  3. **The query matches something:** it opens one `runTransaction(db, …)`. Inside the transaction:
     - All `tx.get` reads come first. It reads every matched food's ref, and skips a food whose snapshot does not exist or fails `isValidFoodData`.
     - It runs `withdrawReaction` over the fresh foods.
     - It calls `tx.update` only for foods that `changedFoods` reports as changed, with the shared status payload.
     - It calls `tx.delete` on the event once.
- **Shared status payload.** One helper returns `{ status, reactionEventIds, statusUpdatedAt }` for a food and a stamp. Both `persistFoodChanges` and `deleteMeal` use it. On delete, `statusUpdatedAt` is `Timestamp.now()`.
- **Shared changed-foods check.** `changedFoods` (already in `src/utils/food-status.ts`) stays the single identity check.
- **EventModal.**
  - A meal calls `deleteMeal(familyId, id)`.
  - Every other event type keeps calling `deleteEvent(familyId, id)`, unchanged.
  - Delete no longer reads the on-screen catalog. The loading guard and its copy are removed.
- **Error copy on failure:** unchanged, `Could not delete — {message}`.
- **Firestore rules:** no change.
- **Code:** TS strict, no `any`, named exports, TDD, English only.

## Review Focus

1. **Lock from elsewhere.** The query returns egg, but the transaction's fresh read shows `confirmed_allergy` with `[]`. Egg is not written, and the event is still deleted.
2. **Egg suspected only by this meal.** The fresh read shows `suspected` with `['meal-1']` and exposure 1. Egg is written as `untried` with `[]`, and the event is deleted in the same transaction.
3. **Another meal's suspect.** The fresh read shows `['meal-1','meal-0']`. The food is written with `['meal-0']` and stays `suspected`.
4. **No flagged food.** `deleteDoc` deletes the event, and no transaction is opened. A pee event calls `deleteEvent` only.
5. **Transaction rejects** (for example offline). The rejection propagates, and the modal shows `Could not delete — {message}`.

---

### Task 1: Meal delete withdraws its reaction atomically

**Files:**
- Modify `src/services/events.ts`: add `deleteMeal`.
- Modify `src/utils/food-status.ts`. `changedFoods` is already there. Add the status-payload helper next to it, if it fits there.
- Modify `src/components/EventModal.tsx`: `handleDelete` and `persistFoodChanges`.
- Test `src/services/events.test.ts`. Mock `firebase/firestore` like `src/services/measurements.test.ts` does, with `getDocs`, `query`, `where`, `runTransaction` and `deleteDoc` added. `runTransaction` calls its callback with a fake `tx` that has `get`, `update` and `delete`.
- Test `src/components/EventModal.test.tsx`. The existing `../services/events` mock already has `deleteMeal`.

**Interfaces:**
- Consumes, unchanged:
  - `withdrawReaction` and `changedFoods` from `src/utils/food-status.ts`;
  - `isValidFoodData` from `src/services/food-catalog.ts`.
- Produces `deleteMeal(familyId, mealId)` as defined in Global Constraints.

- [ ] **Step 1: Write the failing tests.**
  - `deleteMeal`, in `events.test.ts`. Cover each of the five Review Focus cases at the service level, plus these three:
    - a matched doc that no longer exists is skipped;
    - every `tx.get` happens before the first `tx.update` or `tx.delete`;
    - the `where` clause is `('reactionEventIds', 'array-contains', 'meal-1')`.
  - `EventModal` tests:
    - **Meal `meal-1`:** confirming calls `deleteMeal('fam-1', 'meal-1')` and never calls `deleteEvent`.
    - **Rejection:** when the call rejects with `Error('denied')`, the modal shows `Could not delete — denied`.
    - **Pee event:** it still calls `deleteEvent` only.
    - **Loading:** a meal delete while foods are loading still calls `deleteMeal`.
- [ ] **Step 2: Confirm the new tests fail.** Run `pnpm exec vitest run src/services/events.test.ts src/components/EventModal.test.tsx src/utils/food-status.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement as in Global Constraints.**
- [ ] **Step 4: Run the full checks:** `pnpm test`, `pnpm exec tsc -b` and `pnpm lint`. Expected:
  - all tests pass;
  - tsc is clean;
  - lint shows only the 3 baseline errors.
- [ ] **Step 5: Commit** as a new commit (never amend), together with the updated spec and plan. Message: `fix(food): withdraw a deleted meal's reaction on server state`.
