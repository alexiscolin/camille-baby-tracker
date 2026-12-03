# What the baby ate counts: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Nutrition counts what the baby ate, which is the served amount scaled by acceptance. A refused food is not an allergen exposure.

**Architecture:**
- One helper, `eatenGrams`, sits next to `toGrams`, and every intake sum uses it.
- `countExposures` in `EventModal` gives a food whose every item in the meal is refused only a `usageCount` increment.
- The variety curve skips refused items.

**Tech stack:** React 19, TS strict, Vitest, Testing Library, Firestore (no rules change).

**Spec:** `docs/superpowers/specs/2026-12-03-acceptance-counts-design.md`

## Global constraints

- **Acceptance factors:** all 1, most 0.75, half 0.5, taste 0.1, refused 0. A missing acceptance counts as 1.
- **Reading of quantity:** a meal item's quantity is what was served.
- **A food whose every item in the meal is `refused`:** `usageCount` +1 only. It gets no `exposureCount` increment, no `lastTriedAt` and no `firstTriedAt`.
- **`taste` counts as an exposure.**
- **`firstTry` on items is unchanged.** A refused item can still be suspected by a reaction.
- **No recount when acceptance is edited** on a saved meal. No Firestore rules change.
- **Code rules:** TS strict, no `any`, named exports, TDD.
- **Language:** all code and comments in English.

## Review focus

1. **A meal holding the same food twice, one refused and one eaten.** The food must count as an exposure.
2. **Edit mode.** A food added on edit as refused must get `usageCount` +1 only. A food already in the meal is not recounted, whatever its acceptance.
3. **A meal with a reaction where the only new food was refused.** That food must still be suspected (`firstTry` kept).
4. **Old meals with no acceptance.** Their nutrition is unchanged, with factor 1.
5. **The groups chart.** It must use eaten grams, so a refused 50 g liver adds 0 to protein.

---

### Task 1: Eaten grams, and refused is not an exposure

**Files:**
- Modify: `src/utils/meal-nutrition.ts`. Add `ACCEPTANCE_FACTOR` and `eatenGrams`, and make `mealNutrients` use `eatenGrams`.
- Modify: `src/utils/food-chart-data.ts`. Make `buildGroupIntake` use `eatenGrams`, and make `buildVarietyCurve` skip `refused` items.
- Modify: `src/components/EventModal.tsx`. Change `countExposures`, around line 359, and both callers, around lines 519 and 595.
- Test: `src/utils/meal-nutrition.test.ts`, `src/utils/food-chart-data.test.ts`, `src/components/EventModal.test.tsx`.

**Interfaces:**
- Produces:
  - `export const ACCEPTANCE_FACTOR: Record<Acceptance, number>`
  - `export function eatenGrams(item: MealItem, food?: Pick<Food, 'gramsPerTsp' | 'gramsPerPiece'>): number`, which returns `toGrams(item, food) * (item.acceptance ? ACCEPTANCE_FACTOR[item.acceptance] : 1)`
  - `export function isRefusedOnly(items: MealItem[], foodId: string): boolean` in `meal-nutrition.ts`. It is true when the meal has at least one item for `foodId` and every one of them is `refused`.

- [ ] **Step 1: Write the failing tests.**
  - In `meal-nutrition.test.ts`, inside `describe('eatenGrams')`:
    - `it('should scale the served amount by acceptance')`: 4 tsp of a 5 g/tsp food gives 20 for `all`, 15 for `most`, 10 for `half`, 2 for `taste` and 0 for `refused`;
    - `it('should count the whole served amount when acceptance is not given')`: it equals `toGrams`.
  - In `describe('mealNutrients')`: `it('should give no nutrients for a refused item')`, using a liver item with `acceptance: 'refused'`, where every nutrient is 0.
  - In `describe('isRefusedOnly')`:
    - true for `[liver refused]`;
    - false for `[liver refused, liver half]`;
    - false for a food not in the meal;
    - false for `[liver taste]`.
  - In `food-chart-data.test.ts`:
    - `buildGroupIntake`: `it('should count what was eaten, not what was served')`. A 50 g protein item `refused` adds 0, and `half` adds 25.
    - `buildVarietyCurve`: `it('should not count a refused food as eaten')`.
  - In `EventModal.test.tsx`, add mode, with `mockUpdateFood`:
    - `it('should count only usage for a food the baby refused')`. Save a meal whose only item has `acceptance: 'refused'`. The update for that food has `usageCount` and has none of `exposureCount`, `lastTriedAt` or `firstTriedAt`.
    - `it('should count a food eaten in one item and refused in another as an exposure')`.
    - `it('should count a tasted food as an exposure')`.
  - In `EventModal.test.tsx`, edit mode: `it('should count only usage for a refused food added on edit')`.

- [ ] **Step 2: Run the tests and confirm they fail.**
  - Run: `pnpm exec vitest run src/utils/meal-nutrition.test.ts src/utils/food-chart-data.test.ts src/components/EventModal.test.tsx`
  - Expected: FAIL, because `eatenGrams` and `isRefusedOnly` are not defined and the exposure assertions do not hold.

- [ ] **Step 3: Implement.**
  - Add `ACCEPTANCE_FACTOR`, `eatenGrams` and `isRefusedOnly` to `meal-nutrition.ts`.
  - Make `mealNutrients` and `buildGroupIntake` use `eatenGrams`.
  - Make `buildVarietyCurve` skip items whose `acceptance === 'refused'`.
  - Make `countExposures` take the prepared items. For each id where `isRefusedOnly(prepared.items, id)`, write `{ usageCount: increment(1) }` only; otherwise write what it writes today.
  - Update the doc comment on `mealNutrients` to say the served amount is scaled by acceptance.

- [ ] **Step 4: Run the focused tests and confirm they pass.**
  - Run: the same command as in step 2.
  - Expected: PASS.

- [ ] **Step 5: Run the full checks.**
  - Run: `pnpm test`, `pnpm exec tsc -b` and `pnpm lint`.
  - Expected: all tests pass, tsc reports no errors, and lint shows only the 3 baseline errors (useBaby, useFamily, useMeasurements).

- [ ] **Step 6: Commit.** Use logical commits, with the spec and this plan in the first one.
  ```bash
  git add docs/superpowers/specs/2026-12-03-acceptance-counts-design.md docs/superpowers/plans/2026-12-03-acceptance-counts.md src/utils/meal-nutrition.ts src/utils/meal-nutrition.test.ts src/utils/food-chart-data.ts src/utils/food-chart-data.test.ts
  git commit -m "feat(nutrition): count what the baby ate, not what was served"
  git add src/components/EventModal.tsx src/components/EventModal.test.tsx
  git commit -m "feat(food): a refused food is not an allergen exposure"
  ```
