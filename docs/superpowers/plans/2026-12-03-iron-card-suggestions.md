# Iron card suggestions: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The iron card suggests only foods the baby can be served now, ranked by iron per realistic serving.

**Architecture:**
- `servingGrams(food, stage)` lives next to `PORTIONS` in `shopping-list.ts`.
- `ironOutlook` takes an eligible `pool` and a `stage` instead of scanning the whole seed.
- FoodPage builds the pool from the `rankNextFoods` 'now' candidates plus the introduced foods.

**Tech Stack:** React 19, TS strict, Vitest, Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-03-iron-card-suggestions-design.md`

## Global Constraints

- **Pool.**
  - It is the `rankNextFoods` candidates with `readiness === 'now'`, plus the introduced foods (`isIntroduced`), joined to their seed rows.
  - Exclude every food whose `effectiveStatus` is `confirmed_allergy`, `avoid`, `suspected` or `watch`.
  - There is no pool when `progress.stage` is null, so there are no suggestions.
- **Iron-rich floor:** `nutrients.ironMg >= IRON_RICH_MG` (1.5 mg per 100 g), with `suggest !== false`.
- **`servingGrams(food, stage)`:**
  - A pinch food is one with `gramsPerTsp <= 3`, or with group `other` or `fat`. Its serving is `1 × gramsPerTsp`.
  - grain → `PORTIONS[stage].grain`.
  - vegetable or fruit → `PORTIONS[stage].vegFruit`.
  - dairy → `PORTIONS[stage].dairy`.
  - protein → `PORTIONS[stage][proteinKind(food)]`.
  - When the kind is `egg`, the serving is `PORTIONS[stage].egg × (food.gramsPerPiece ?? 50)`.
- **Ranking:** `ironMg × servingGrams / 100`, highest first. The first 4 are kept (`SUGGESTION_LIMIT`).
- **Unchanged:** the iron numbers, the caution line and the card layout.
- **Code:** TS strict, no `any`, named exports, TDD, English only.

## Review Focus

1. **A 7-month-old at stage 2 with nothing introduced.**
   - No suggestion is doctor-gated (dried shrimp), above the age floor, or `later`.
   - Aonori is not first.
2. **A food with a reaction on file (`suspected` or `watch`), even if it is very iron-rich (pork liver).** It is never suggested.
3. **Before weaning starts (stage null).** The card renders with no suggestions and no crash.
4. **Ground sesame (`gramsPerTsp` 3, group protein).** It is served as 1 tsp, not as a 15 g fish portion.
5. **Egg yolk.** Its serving is `PORTIONS.egg × gramsPerPiece`, not a meat portion.

---

### Task 1: Eligible, per-serving iron suggestions

**Files:**
- Modify `src/utils/shopping-list.ts`: export `servingGrams`. `proteinKind` stays private, unless you need to export it.
- Modify `src/utils/iron-outlook.ts`: the input gains `pool: readonly SeedFood[]` and `stage: WeaningStage | null`, and suggestions come from the pool.
- Modify `src/pages/FoodPage.tsx`: build the pool from `candidates`, `foods` and `seedById`. Compute `candidates` before `iron`.
- Tests: `src/utils/shopping-list.test.ts`, `src/utils/iron-outlook.test.ts` and `src/pages/FoodPage.test.tsx`.

**Interfaces:**
- Produces: `export function servingGrams(food: Pick<SeedFood, 'id' | 'group' | 'allergens' | 'gramsPerTsp' | 'gramsPerPiece'>, stage: WeaningStage): number`.

- [ ] **Step 1: Write the failing tests.**
  - `servingGrams`:
    - `aonori-dried` gives 1;
    - `sesame-ground` gives 3;
    - `pork-liver-boiled` at stage 3 gives 15;
    - `natto` at stage 3 gives 45;
    - `komatsuna-boiled` at stage 2 gives 30;
    - `egg-yolk` at stage 3 gives 0.5 × 18.6.
  - `ironOutlook`:
    - With a pool of [aonori-dried, pork-liver-boiled, natto, komatsuna-boiled] at stage 3, the suggestion order is pork liver, then natto, then komatsuna, then aonori.
    - A food outside the pool is never suggested.
    - With `stage: null`, there are no suggestions.
  - FoodPage:
    - Given a 7-month-old at stage 2 with no foods, no shown suggestion is `dried-shrimp`.
    - A `suspected` introduced liver is not suggested.

- [ ] **Step 2: Run the tests and confirm they fail.**
  - Run: `pnpm exec vitest run src/utils/shopping-list.test.ts src/utils/iron-outlook.test.ts src/pages/FoodPage.test.tsx`
  - Expected: FAIL.

- [ ] **Step 3: Implement as in Files.** The FoodPage pool helper may live in `iron-outlook.ts` as `ironPool(candidates, foods, seedById)`, with its own unit test.

- [ ] **Step 4: Run the full checks.**
  - Run `pnpm test`, `pnpm exec tsc -b` and `pnpm lint`.
  - Expected: everything passes, tsc reports no errors, and lint shows only the 3 baseline errors.

- [ ] **Step 5: Commit.** Include the spec and this plan. Message: `feat(iron): suggest only foods she can have now, ranked per serving`
