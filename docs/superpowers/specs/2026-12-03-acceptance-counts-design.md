# What the baby ate counts, not what was served: design

## Why

A meal item's quantity is what was **served**. The stats already read it that way: "share of served items eaten", in `quick-stats.ts`. Its acceptance (`all`, `most`, `half`, `taste`, `refused`) is recorded, but nothing else uses it:
- **Nutrition counts the full served amount.** A refused liver fills the iron outlook.
- **Every item counts as an exposure.** An egg yolk refused three times reads "No reaction ×3", and egg counts as introduced. The allergen record says the baby has eaten egg safely three times, when she never ate any. The voice design calls this its anti-goal.

This was found by the 2026-12-03 gap analysis (N1). The user approved this design on 2026-12-03.

## Approaches

- **Chosen: scale by acceptance, and do not count a refusal as an exposure.** No new input, and history is corrected on read.
- **Rejected: ask the parent for the eaten quantity instead of the served one.** It changes the meaning of every past row and adds friction at every meal.

## Design

1. **Eaten grams = served grams × the acceptance factor.**
   - The factors are all 1, most 0.75, half 0.5, taste 0.1 and refused 0. No acceptance means 1.
   - One helper next to `toGrams` computes it. Every intake calculation uses it: the nutrient grid, the iron outlook's "from food", and the groups chart.
2. **A refused item is not an exposure.**
   - When a meal is saved, a food whose every item in that meal is `refused` still gets `usageCount` +1, because it was served and it stays high in the family's lists.
   - It gets no `exposureCount` increment, no `lastTriedAt` and no `firstTriedAt`.
   - `taste` counts as an exposure: a taste is an ingestion, and the Japanese guide starts allergens with tiny amounts.
3. **The variety curve counts foods eaten**, so it skips `refused` items.
4. **Reactions do not change.** A refused item keeps its `firstTry` flag, so a reaction logged on that meal can still suspect it: contact urticaria around the mouth is real, and wider suspicion is the safe side. Its next real meal is again a first try, because `firstTriedAt` was not stamped.

## Non-goals

- No recount when acceptance is edited on a saved meal. Edits only count added foods today; recounting is gap N14.
- No Firestore rules change. Skipping an increment is always allowed.
- No change to dictation. Acceptance is already extracted.

## Consequences

- **Past meals.** Nutrition from past meals with an acceptance drops to what was eaten. Past exposure counters are not rewritten: a food refused in the past keeps the exposures it was given.
