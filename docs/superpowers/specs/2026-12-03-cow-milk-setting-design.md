# Cow's milk in the milk setting: design

## Why

The milk setting offers only Breast, Formula, Mixed and None, so a toddler who drinks cow's milk has no matching choice:
- **"Formula" is the nearest one, and it credits formula's added iron.** That is about 0.8 mg per 100 ml, against almost none in cow's milk.
- **The iron card falsely reassures.** At the 12-month default of 750 ml of formula, it says milk covers her iron need and that there is no reason to push iron-rich foods.

This was found by the 2026-12-03 gap analysis (N2). The user approved this design on 2026-12-03.

## Approaches

- **Chosen: a `cow` milk source.**
- **Rejected: a free mix of milks with volumes.** It is more input for a rare case.

## Design

1. **The type.** `MilkSource` gains `'cow'`.
   - It maps to the seed row `milk-whole` in `MILK_FOOD_ID`.
   - Its assumed daily volume is the band's `milkMl`, which is 450 ml from 12 months. The parent can still edit it.
2. **The setting.** The segment label is `Cow`. Under 12 months, a hint reads "Cow's milk as a main drink is advised from 12 months." It is offered at every age: the age is a hint, not a block (advisory rule).
3. **The rules.** `firestore.rules` accepts `'cow'` in `milkSource`.
   - **Deploy the rules before the app**: `firebase deploy --only firestore:rules`. CI deploys only hosting. The new rules are backward compatible, and an app shipped first would fail to save "Cow's milk".
4. **Density.** `milk-whole` is per 100 g. Its 100 ml weighs 103.2 g, so treating 100 ml as 100 g under-credits by 3 %. That is accepted: the error is negligible on iron, and it errs toward suggesting iron.

## Non-goals

- **Growing-up milk (フォローアップミルク).** It needs a catalog row first, in the catalog PR.
- **The milk allergen counting milk drinks as exposures.** That is gap N10, separate.
