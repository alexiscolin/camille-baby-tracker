# Deleting a meal withdraws its reaction (design)

## Why

A meal can carry a reaction ("rash after the meal"). Saving it marks the meal's suspected foods `suspected` and stores the meal's id in each food's `reactionEventIds`.

- **Editing** a meal already undoes this. `persistAttribution` runs `withdrawReaction` before it re-applies the reaction.
- **Deleting** a meal does not. `handleDelete` only deletes the event. The foods keep the id of a meal that no longer exists, so they stay `suspected` for good.
- Since #57, a flagged food also holds back every food that shares its allergen. One deleted meal can therefore silence a whole allergen's suggestions, with nothing left on screen that explains why.

This is gap N14, part 1. The user approved it on 2026-12-04 (« ok go »). Part 2 is out of scope: rolling back exposure counters and tried dates needs a Firestore rules change.

## Approaches

- **Chosen: one atomic write.** The event delete and the food updates go in one Firestore `writeBatch`. Either all of it lands or none of it does.
- **Rejected: delete, then withdraw.** If the second write fails, the meal is gone and its foods stay suspected. That is today's bug, and no screen can fix it afterwards.
- **Rejected: withdraw, then delete.** If the delete fails, a reaction stays on file while no food is suspected. This is the unsafe direction.
- **Rejected: ignore dangling ids when reading.** Every reader of `status` would need the events list. That is a much bigger change.

## Design

1. **Service.** `deleteMeal(familyId, mealId, changed, stamp)` in `src/services/events.ts` commits one batch:
   - it deletes the event;
   - it updates each food in `changed` with `status`, `reactionEventIds` and `statusUpdatedAt: stamp`.
2. **EventModal `handleDelete`.**
   - **Meal, catalog still loading:** do nothing and show "Still loading foods. Try again in a moment." Without the catalog, the delete would silently leave the foods suspected.
   - **Meal, catalog loaded:**
     - run `withdrawReaction` over the whole catalog;
     - keep only the foods it changed, using the same identity check as `persistFoodChanges`;
     - call `deleteMeal` with `Timestamp.now()`.
   - **Any other event type:** call `deleteEvent`, as today.
3. **What a withdrawal does.** This is the existing `withdrawReaction` logic, unchanged:
   - **Suspected only because of this meal:** the food goes back to `untried`. A food with 3 or more exposures reads as `safe` through `effectiveStatus`.
   - **Also suspected because of another meal:** the food keeps that meal's id and stays `suspected`.
   - **`confirmed_allergy` or `avoid`:** the food is never written. It is the parent's call.
4. **No rules change.** Each write already passes the rules:
   - event delete is allowed for family members;
   - the food update leaves the counters untouched;
   - the update never touches a locked status.

## Known limits

- **Counters and dates stay** (N14 part 2, N22). An "œuf" dictated by mistake, saved, then deleted still counts as tried.
- **Stale snapshot.** Suppose another device sets a food to `confirmed_allergy` and this device deletes the meal before its listener catches up. The withdrawal can then overwrite the lock. The meal edit path already has this hazard, and this change does not make it worse.

## Non-goals

- No change to logging, to how reactions are applied, or to the edit path.
