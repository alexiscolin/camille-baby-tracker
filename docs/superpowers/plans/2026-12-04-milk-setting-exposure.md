# Milk setting exposure: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A baby on formula, mixed feeds or cow's milk is treated as exposed to the milk allergen every day.

**Architecture:**
- A `dailyMilk` boolean is derived from the milk setting.
- `getAllergenStatus`, `rankNextFoods` and `buildShoppingList` each take it as an optional input.
- `FoodPage` computes the boolean and passes it to all three.
- The allergen sheet shows where the credit comes from.

**Tech Stack:** React 19, TS strict, Vitest, Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-04-milk-setting-exposure-design.md`

## Global Constraints

- **Which settings count.** `dailyMilkExposure(source: MilkSource): boolean` is true only for `'formula'`, `'mixed'` and `'cow'`.
- **Effect on the `milk` allergen when `dailyMilk` is true:**
  - **Status.** `introduced: true`, `lastTriedAt: now`, `needsMaintenance: false`, `viaMilk: true`. `firstTriedAt` comes from logged foods, or stays `undefined`. `status` and `exposureCount` are unchanged.
  - **Next foods.** `rankNextFoods` treats `'milk'` as introduced.
  - **Shopping list.** `buildShoppingList` passes `dailyMilk` to both `getAllergenStatus` and `rankNextFoods`.
- **Defaults.** Every new input is optional and defaults to `false`. Without it, behaviour is unchanged, so existing callers and tests stay green.
- **Allergen sheet copy.** Only when `viaMilk` is true:
  - "Last eaten" reads `Daily ({name})`;
  - the sheet adds the line `Her daily {name} counts as milk exposure.`;
  - `{name}` is `formula` for formula or mixed, and `cow's milk` for cow.
- **Code.** TS strict, no `any`, named exports, TDD, English only.

## Review Focus

1. **A formula-fed baby who has had no dairy for 8 days.** Milk is not lapsed, and the shopping list has no milk maintenance line.
2. **A breastfed baby.** Nothing changes: milk is still not introduced until a dairy food is eaten.
3. **A formula-fed baby whose yoghurt is flagged `suspected`.**
   - Milk still shows `suspected`.
   - Dairy foods are still held back.
   - No milk maintenance line appears.
4. **A cow's-milk toddler.** Yoghurt is not paced as a new allergen.
5. **The sheet for a credited milk.** It reads `Daily (formula)` and does not show a raw date.

---

### Task 1: Daily milk counts as exposure

**Files:**
- **Modify `src/utils/next-foods.ts`:**
  - add `dailyMilkExposure`;
  - add the `viaMilk?: boolean` field on `AllergenStatus`;
  - add the `getAllergenStatus(foods, now, dailyMilk = false)` parameter;
  - add `dailyMilk?: boolean` on `NextFoodsInput`.
- **Modify `src/utils/shopping-list.ts`:** `buildShoppingList` input gains `dailyMilk?: boolean`, and passes it on.
- **Modify `src/pages/FoodPage.tsx`:**
  - compute `dailyMilk` from `milkSource`;
  - pass it to the three call sites (lines ~150, ~204, ~207).
- **Modify `src/components/AllergenGrid.tsx`:** the sheet copy. The component receives the milk source, or the label to show, from FoodPage. Pick the simpler option.
- **Tests:**
  - `src/utils/next-foods.test.ts`;
  - `src/utils/shopping-list.test.ts`;
  - `src/components/AllergenGrid.test.tsx`, if it exists, or the FoodPage test.

**Interfaces:**
- **Produces:**
  - `export function dailyMilkExposure(source: MilkSource): boolean`;
  - `AllergenStatus.viaMilk?: boolean`.

- [ ] **Step 1: Write the failing tests.**
  - **`dailyMilkExposure`:** `formula`, `mixed` and `cow` give `true`; `breast` and `none` give `false`.
  - **`getAllergenStatus`:**
    - **Lapsed yoghurt.** A yoghurt was last eaten 8 days ago. With `dailyMilk: true`, milk has `needsMaintenance: false`, `viaMilk: true` and `lastTriedAt` equal to `now`. With `false`, `needsMaintenance` is `true`, as before.
    - **No dairy food.** With `dailyMilk: true`, milk is `introduced: true` and `firstTriedAt` is `undefined`.
    - **Flag kept.** A `suspected` yoghurt plus `dailyMilk: true` keeps status `suspected`.
  - **`rankNextFoods`:** with no dairy introduced, yoghurt carries no new-allergen pacing reason when `dailyMilk: true`. Use the pace setup from the existing tests: a recent other allergen makes new allergens wait.
  - **`buildShoppingList`:** a lapsed yoghurt gives no milk maintenance line when `dailyMilk: true`, and still gives one when it is `false`.
  - **Sheet:** a credited milk shows `Daily (formula)` and `Her daily formula counts as milk exposure.`
- [ ] **Step 2: Confirm the tests fail.**
  - Run `pnpm exec vitest run src/utils/next-foods.test.ts src/utils/shopping-list.test.ts`, plus the sheet test file.
  - Expected: FAIL.
- [ ] **Step 3: Implement** as listed in Files.
- [ ] **Step 4: Run the full checks.**
  - Run `pnpm test`, `pnpm exec tsc -b` and `pnpm lint`.
  - Expected: all pass, tsc is clean, and lint shows only the 3 baseline errors.
- [ ] **Step 5: Commit.**
  - Include the spec and this plan.
  - Message: `fix(food): daily formula or cow's milk counts as milk exposure`
