# Catalog phase 0, PR A (code): implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**
- Seed corrections reach foods already logged.
- A food logged under its age floor, or a food tried for the first time, shows its caution under the meal row.

**Architecture:**
- **Task 1** extends the existing read-time seed join (`withSeedUnits` in `food-catalog.ts`).
- **Task 2** adds a pure `foodHint` helper. `MealFields` renders it under each row, using the baby's age at the meal's date.

**Tech Stack:** React 19, TS strict, Vitest, Testing Library, Firestore.

**Spec:** `docs/superpowers/specs/2026-12-04-catalog-phase-0-design.md` (section "PR A: code")

## Global Constraints

- **Join scope.**
  - It applies only to a stored food with `nutrientSource: 'seed'` and a seed row with the same id.
  - It takes `nutrients`, `gramsPerTsp`, `group` and `minStage` from the seed.
  - `allergens` is the union of stored and seed, with stored order first and no duplicates.
  - Nothing is written back to Firestore.
  - A `nutrientSource: 'manual'` food, or one with no seed row, keeps its stored fields. The unit join stays as it is.
- **Hint copy.**
  - Under the floor: `From {minAgeMonths} months.`, then a space and the seed `note` when there is one.
  - First try: the seed `note` alone.
  - No hint otherwise.
- **Hint rules.**
  - The floor hint shows whenever the baby's age in whole months at the meal's date (`differenceInMonths(mealDate, birthDate)`) is below `minAgeMonths`. This includes `suggest: false` rows.
  - With no birth date, there is no floor hint.
  - The note shows only when `item.firstTry` is true.
  - The hint never blocks saving and changes no payload.
- **Code.** TS strict, no `any`, named exports, TDD, English only.

## Review Focus

1. **Honey at 9 months, logged by hand or by dictation.** The hint shows, even when honey was tried before.
2. **Honey at 13 months, tried before.** No hint.
3. **A seed food logged months ago, whose seed row later changed group or gained an allergen.** The page reads the new group and both allergens. A seed fix never removes a stored allergen.
4. **A `manual` food with a seed id** (the parent edited the nutrients). The parent's values are kept.
5. **A back-dated meal on the day before her first birthday.** The age is taken at the meal's date, not today.

---

### Task 1: Seed corrections reach logged foods (N3)

**Files:**
- Modify `src/services/food-catalog.ts`. Extend the read-time join (`withSeedUnits`, line ~66); rename it if the name no longer fits.
- Test: `src/services/food-catalog.test.ts`.

**Interfaces:**
- Produces: `subscribeToFoods` foods carry the joined fields. No signature change.

- [ ] **Step 1: Write the failing tests.** Use the existing subscription test harness in `food-catalog.test.ts`.
  - **Group from the seed.** A stored `nutrientSource: 'seed'` food `sesame-paste` with `group: 'other'` and stale `nutrients` (`ironMg: 0`) comes back with the seed's `group` and `nutrients`.
  - **Allergen union.** A stored seed food with allergens `['egg']`, whose seed row has `['milk']`, comes back with `['egg', 'milk']`.
  - **Seed numbers.** A stored seed food comes back with the seed's `gramsPerTsp` and `minStage`.
  - **Manual food kept.** A stored `nutrientSource: 'manual'` food with a seed id keeps its stored `nutrients`, `group` and `allergens`.
  - **No seed row.** A food with no seed row is unchanged.
- [ ] **Step 2: Run the tests and confirm they fail.** Run: `pnpm exec vitest run src/services/food-catalog.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Make the change described in Files.
- [ ] **Step 4: Run the tests and confirm they pass.** Same command. Expected: PASS.
- [ ] **Step 5: Commit.** Include the spec and this plan. Message: `fix(food): seed corrections reach foods already logged`

### Task 2: Age-floor and first-try hint at logging

**Files:**
- Create `src/utils/food-hint.ts` and `src/utils/food-hint.test.ts`.
- Modify `src/components/EventModal/MealFields.tsx`:
  - it gains a prop for the baby's age in months at the meal date (`ageMonths?: number`);
  - it renders the hint under each row's toggle button, in a `<p>` with its own CSS class.
- Modify `src/components/EventModal.tsx`: compute `ageMonths` from `babyBirthDate` and the form's day and time, and pass it.
- Modify `src/components/EventModal/MealFields.module.css`, or the stylesheet the row uses, for the hint style. Make it muted and small, like the existing `newFoodHint`.
- Test: `src/components/EventModal.test.tsx`.

**Interfaces:**
- Produces: `export function foodHint(seed: Pick<SeedFood, 'minAgeMonths' | 'note'> | undefined, ageMonths: number | undefined, firstTry: boolean): string | null`.

- [ ] **Step 1: Write the failing tests.**
  - `foodHint`:
    - `{ minAgeMonths: 12, note: 'N.' }`, 9, `false` → `'From 12 months. N.'`;
    - `{ minAgeMonths: 12 }`, 9, `false` → `'From 12 months.'`;
    - `{ minAgeMonths: 12, note: 'N.' }`, 12, `false` → `null`;
    - `{ minAgeMonths: 12, note: 'N.' }`, 12, `true` → `'N.'`;
    - `{ note: 'N.' }`, `undefined`, `true` → `'N.'`;
    - `{ minAgeMonths: 12 }`, `undefined`, `false` → `null`;
    - `undefined`, 9, `true` → `null`.
  - `EventModal`:
    - Birth date 2026-01-01, meal on 2026-10-01, honey added. The text starting `From 12 months.` is shown under the Honey row.
    - The same with the meal on 2027-01-15 → no such text.
    - Saving with the hint showing still calls `addEvent` once.
- [ ] **Step 2: Run the tests and confirm they fail.** Run: `pnpm exec vitest run src/utils/food-hint.test.ts src/components/EventModal.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** Make the changes described in Files. Look up the seed row by `item.foodId` with the module's existing seed map, or a `FOOD_SEED` map built once.
- [ ] **Step 4: Run the full checks.** Run `pnpm test`, `pnpm exec tsc -b` and `pnpm lint`. Expected: everything passes, tsc is clean, and lint shows only the 3 baseline errors.
- [ ] **Step 5: Commit.** Message: `feat(meal): show a food's age floor and caution when it is logged`
