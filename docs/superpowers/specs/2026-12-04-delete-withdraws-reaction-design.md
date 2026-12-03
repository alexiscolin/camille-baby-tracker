# Deleting a meal withdraws its reaction (design)

## Why

A meal can carry a reaction ("rash after the meal"). Saving such a meal marks its suspected foods `suspected` and stores the meal's id in each food's `reactionEventIds`.

- **Editing** a meal already undoes this: `persistAttribution` runs `withdrawReaction` before it re-applies the reaction.
- **Deleting** a meal does not. `handleDelete` only deletes the event. The foods keep the id of a meal that no longer exists, so they stay `suspected` for good.
- Since #57, a flagged food also holds back every food that shares its allergen. One deleted meal can therefore block suggestions for a whole allergen, and nothing left on screen explains why.

This is gap N14, part 1. The user approved it on 2026-12-04 (« ok go »). Part 2 is out of scope: rolling back exposure counters and tried dates would need a Firestore rules change.

## Approaches

- **Chosen: server-side read, then one transaction.**
  - The service asks the server which foods list this meal.
  - If none do, it deletes the event as today.
  - Otherwise one transaction runs. It re-reads those foods, computes the withdrawal on what the server holds, writes the foods that changed and deletes the event. Either all of it lands or none of it does.
- **Rejected: one `writeBatch` built from the screen's food snapshot.** It was the first version and the review rejected it. The snapshot can be stale, for example on a phone that was offline while the other parent set egg to `confirmed_allergy`. The batch would then write `untried` with no reaction ids over that lock. The rules allow it, because an empty `reactionEventIds` is exactly how a parent unlocks a status. A web batch cannot carry a precondition.
- **Rejected: delete first, then withdraw.** If the second write fails, the meal is gone and its foods stay suspected. That is today's bug, and no screen can fix it afterwards.
- **Rejected: withdraw first, then delete.** If the delete fails, a reaction stays on file while no food is suspected. That is the unsafe direction.
- **Rejected: ignore dangling ids when reading.** Every reader of `status` would need the events list, which is a much bigger change.

## Design

1. **Service.** `deleteMeal(familyId, mealId)` lives in `src/services/events.ts`.
   1. It queries the family's foods with `reactionEventIds` `array-contains` `mealId`.
   2. **No match:** it calls `deleteDoc` on the event, exactly like `deleteEvent`. This still works offline.
   3. **Some match:** it opens `runTransaction`, which works like this:
      - it re-reads each matched food with `tx.get`, skipping any food that is missing or fails `isValidFoodData`;
      - it runs `withdrawReaction` on the fresh foods;
      - it writes the foods that changed (same identity check as `persistFoodChanges`), each with `status`, `reactionEventIds` and `statusUpdatedAt: Timestamp.now()`;
      - it deletes the event.
2. **One status payload.** A single helper builds `{ status, reactionEventIds, statusUpdatedAt }`. Both `persistFoodChanges` and the service use it.
3. **EventModal `handleDelete`.**
   - **Meal:** it calls `deleteMeal(familyId, id)`. Delete no longer needs the on-screen food catalog, so there is no loading guard.
   - **Any other event type:** it calls `deleteEvent`, as today.
4. **What a withdrawal does.** This is the existing `withdrawReaction` logic, unchanged, now run on server state:
   - **Suspected only because of this meal:** the food goes back to `untried`. With 3 or more exposures, `deriveStatus` stores `safe` instead.
   - **Also suspected because of another meal:** the food keeps that meal's id and stays `suspected`.
   - **`confirmed_allergy` or `avoid`:** the food is never written. A lock set on another device is seen, because the transaction reads the server.
5. **No rules change.** Each write already passes the rules:
   - an event delete is allowed for family members;
   - a food update leaves the counters untouched;
   - a food update never touches a locked status.

## Known limits

- **Offline, a meal that carried a reaction cannot be deleted.** The transaction needs the server. The parent sees "Could not delete — …" and nothing is written. Meals without a reaction delete offline as before.
- **A food the query does not see is missed.** That food stays suspected, which is the over-cautious direction. It happens in two cases:
  - another device adds this meal's id to the food between the query and the transaction;
  - the device is offline and its local cache has not yet seen a flag set on the server.
- **Counters and dates stay** (N14 part 2, N22). A wrong « œuf » that was dictated, saved and then deleted still counts as tried.
- **The edit path keeps the same stale-snapshot hazard** (gap N26). It applies when a reaction is removed by editing the meal. That code is unchanged here.

## Non-goals

- No change to logging, to how reactions are applied, or to the edit path.
