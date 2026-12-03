# A flagged allergen is never pushed (design)

## Why

Two places push foods at the parent, and neither looks at allergy flags.

- **The maintenance reminder.** The allergen sheet says "Not eaten for over 7 days… worth serving again", and the shopping list adds a "keep up" line. Both come from `getAllergenStatus().needsMaintenance`, which only checks whether the allergen was introduced and how many days have passed. A confirmed egg allergy that has gone 10 days without egg is told to serve egg again.
- **Shopping-list staples.** They are the most-used introduced foods, picked with no status check. A suspected yoghurt, or an egg yolk with a confirmed allergy, can be listed as a staple to buy.

The N10 review found this on 2026-12-04 (gap N25). The user approved the fix that day (« go »). The rule: a flagged allergen gets no "serve again" and no keep-up line, and the shopping list never lists a flagged food or one that shares an allergen with a flagged food.

## Approaches

- **Chosen: one flag test, used by every push.** The status set `watch`, `suspected`, `confirmed_allergy` and `avoid` is defined in one place. Maintenance and staples both use it.
  - This set is already copied twice: `WITHHELD` in `iron-outlook.ts` and `MILK_FLAGS` in `next-foods.ts`. Both become this one helper.
- **Rejected: filter only in the UI.** The shopping list and the sheet would each need their own filter, and the next push added would forget it.

## Design

1. **One helper in `food-status.ts`.** `isFlagged(status)` is true for `watch`, `suspected`, `confirmed_allergy` and `avoid`.
   - `iron-outlook.ts` (`WITHHELD`) and the milk credit (`MILK_FLAGS`) use it instead of their own copies.
2. **Maintenance.** `needsMaintenance` is false when the allergen's rolled-up status is flagged. This silences both the sheet's "worth serving again" and the shopping list's keep-up line.
3. **Staples.** The shopping list skips a staple candidate in two cases:
   - its own status is flagged;
   - it carries an allergen that any flagged food in the catalog also carries. This is the same shared-allergen rule that next-foods holds back on.
   - The maintenance loop's chosen food follows the same rule.
   - A slot whose familiar foods are all filtered out by flags is not an empty slot. The decision "the slot has staples" is taken before the flag filter. Its new foods are listed at first-taste grams (`FIRST_TASTE_GRAMS`) and nothing else is allocated, instead of the whole week's amount going to a never-tried food.
4. **`watch` counts as flagged here.**
   - `watch` means there was a reaction, followed by fewer than 3 clean meals. The parent may be re-exposing on purpose, but the app should not push it.
   - Next-foods' hold-back of new foods uses the same flag set: `buildHoldBackMap` holds back on `isFlagged`, so a `watch` food also holds back foods sharing its allergen. The hero, the options, the shopping list's new foods and the iron pool all follow it.

## Non-goals

- No change to logging. Advice never blocks.
- No change to next-foods ranking order or to the allergen statuses themselves.
