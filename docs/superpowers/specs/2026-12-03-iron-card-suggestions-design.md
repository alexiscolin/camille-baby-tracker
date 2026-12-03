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
