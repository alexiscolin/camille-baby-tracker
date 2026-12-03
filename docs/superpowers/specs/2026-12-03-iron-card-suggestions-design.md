# Iron card: only servable foods, ranked per serving (design)

## Why

The iron card suggests the four catalog foods with the most iron per 100 g (`iron-outlook.ts`). Each suggestion is a one-tap "Log it". Two problems follow.

- **Nothing is filtered:** not stage, not age floor, not the doctor gate, not allergy status. A 6-month-old's parent is shown dried shrimp, while the next-foods list sends shrimp to the paediatrician.
- **Per 100 g is not what a baby eats.** Aonori has 77 mg per 100 g, but a sprinkle of it gives about 0.1 mg.

This was found by the 2026-12-03 gap analysis (N5). The user approved this design on 2026-12-03.

## Approaches

**Chosen.** Reuse the next-foods eligibility, and rank by iron per realistic serving.

**Rejected:**
- **A hand-kept list of iron foods.** It would be a second source of truth.
- **Filtering only.** Aonori would still come out on top.

## Design

1. **Eligible foods.**
   - The pool is the `rankNextFoods` candidates whose readiness is `now`, plus foods already introduced.
   - Never suggested: foods whose effective status is `confirmed_allergy`, `avoid`, `suspected` or `watch`.
   - Before weaning starts (no stage), the card shows no food suggestions: there is no eligible pool yet.
2. **Iron-rich floor.** The existing per-100 g floor (`IRON_RICH_MG`, 1.5 mg) still decides which foods count as iron-rich.
3. **Ranking.** Rank by iron per realistic serving, highest first, keeping 4.
   - **A pinch food is served as 1 tsp.** A pinch food is one with `gramsPerTsp` of 3 g or less, or one in the `other` or `fat` group. Examples: aonori, nori, niboshi powder, kinako, katsuobushi, ground sesame, ground nuts, dried seaweed.
   - **Any other food is served as its guide portion for the baby's stage.** The portion comes from `PORTIONS` in `shopping-list.ts`:
     - grain → grain;
     - vegetable and fruit → vegFruit;
     - protein → its protein kind;
     - dairy → dairy.
     - An egg portion is eggs per meal × the food's `gramsPerPiece`.
4. **Shared helper.** One helper, `servingGrams(food, stage)`, sits next to `PORTIONS`. The catalog PR's phase 0 reuses it for the same per-serving fix in the next-foods list.

**Accepted trade-off.** Dry staples with small spoons (rolled oats, koya-dofu, yaki-fu) are ranked as pinches, so they rank low as iron sources.

## Non-goals

- No change to the iron numbers, to the caution line or to the card's layout.

## Rulings after review (2026-12-03)

1. **A food with a serving caution is ranked on a teaspoon.** When `ceilingWarning` is non-null for a food, it is ranked on `gramsPerTsp` (pork liver at 4 g), the serving the card's own caution recommends. Otherwise liver would top the list on a serving the card says to avoid.
3. **The card shows iron per serving.** Each suggestion carries its serving grams and the iron in that serving. The button reads "x mg in y g" (grams rounded, at least 1), so the label agrees with the order. `onPick` still receives the seed food.
4. **Shared allergens are excluded.** `buildHoldBackMap` is exported from `next-foods.ts`. Any pool food whose allergens hit the map is dropped, and a withheld status is checked for every pool food, candidates included. These are the rules `rankNextFoods` applies to new foods (egg yolk is not suggested after a suspected whole egg).
7. **Egg servings.**
   - Egg kind is decided by id (`EGG_IDS`: whole, yolk, white, quail), not by the egg allergen. Kamaboko, chikuwa and hanpen are fish, in the shopping list too.
   - At stage 1, where the guide gives no egg portion, an egg food is served as 1 tsp.
   - `PORTIONS.egg` counts chicken eggs. Yolk and white use their own `gramsPerPiece`; whole and quail egg use the whole chicken egg's weight from the seed.
