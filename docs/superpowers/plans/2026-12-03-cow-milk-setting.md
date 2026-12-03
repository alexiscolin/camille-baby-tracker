# Cow's milk in the milk setting: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A toddler on cow's milk gets a matching milk setting. Formula's added iron is no longer credited to it.

**Architecture:** `MilkSource` gains `'cow'`, mapped to the `milk-whole` seed row. A single milk-name map replaces the two hand-written ones. The Firestore rules accept the new value.

**Tech stack:** React 19, TS strict, Vitest, Testing Library, Firestore rules.

**Spec:** `docs/superpowers/specs/2026-12-03-cow-milk-setting-design.md`

## Global constraints

- `MilkSource` = `'breast' | 'formula' | 'mixed' | 'cow' | 'none'`.
- `cow` maps to the seed id `milk-whole`. Its assumed volume is the band's `milkMl`, which is 450 ml from 12 months.
- The segment label is `Cow`. When `cow` is selected and the baby is under 12 months, show this hint: "Cow's milk as a main drink is advised from 12 months." It is advisory and blocks nothing.
- One map, `MILK_NAME: Record<MilkSource, string>`, in `src/utils/nutrient-weather.ts`:
  - `breast` → 'breast milk'
  - `mixed` → 'breast milk'
  - `formula` → 'formula'
  - `cow` → "cow's milk"
  - `none` → 'milk'
- `firestore.rules` accepts `'cow'` for `milkSource`. CI does not deploy rules: the controller deploys them before merging.
- TS strict, no `any`, named exports, TDD.
- English only.

## Review focus

1. **The iron outlook for a 14-month-old on 500 ml of cow's milk.** `fromMilk` is about 0, so iron suggestions appear. Today, on Formula, it says milk covers it.
2. **The FoodPage milk note and the iron card wording.** They name cow's milk and never call it "breast milk".
3. **Existing families keep their setting.** The default stays `'breast'`.
4. **The cow hint.** It shows only under 12 months and only when `cow` is selected.
5. **Every `Record<MilkSource, …>`.** Each one is exhaustive, so tsc catches any one that is missed.

---

### Task 1: The cow's milk source

**Files:**
- `src/types/events.ts:9`: the `MilkSource` type.
- `src/utils/nutrient-weather.ts`: `MILK_FOOD_ID` gains `cow: 'milk-whole'`, and `MILK_NAME` is added.
- `src/data/nutrient-reference.ts`: `ASSUMED_MILK_ML` returns `band.milkMl` for `cow`. This is already the non-formula branch; add a test.
- `src/components/IronOutlookCard.tsx`: replace `MILK_NOUN` with a capitalised `MILK_NAME[source]`.
- `src/pages/FoodPage.tsx`: around line 176, `milkNote` uses `MILK_NAME`.
- `src/pages/SettingsPage.tsx`: `MILK_SOURCES` becomes breast, formula, mixed, cow, none. Add `MILK_SOURCE_LABELS.cow = 'Cow'`, and the under-12-months hint.
- `firestore.rules:139`: add `'cow'` to the list.
- Tests:
  - `src/utils/nutrient-weather.test.ts`
  - `src/utils/iron-outlook.test.ts`
  - `src/data/nutrient-reference.test.ts`
  - `src/pages/SettingsPage.test.tsx`
  - `src/components/IronOutlookCard.test.tsx`
  - `src/pages/FoodPage.test.tsx`

- [ ] **Step 1: Write the failing tests.**
  - `milkNutrients('cow', 500, seedById).ironMg` equals `milk-whole`'s iron × 5. Use the seed row.
  - The iron outlook for a 14-month-old on `cow` at 450 ml has suggestions, and its `fromMilk` is below 0.5 mg.
  - `ASSUMED_MILK_ML(14, 'cow')` returns 450.
  - In `SettingsPage`, clicking `Cow` calls `updateBaby` with `{ milkSource: 'cow' }`.
  - The hint is shown when the baby is 10 months old and on `cow`, and hidden at 14 months.
  - `IronOutlookCard` with `source: 'cow'` shows "Cow's milk brings".
  - The FoodPage milk note with `cow` includes "of cow's milk a day".

- [ ] **Step 2: Run the tests and confirm they fail.**
  - Run: `pnpm exec vitest run src/utils/nutrient-weather.test.ts src/utils/iron-outlook.test.ts src/data/nutrient-reference.test.ts src/pages/SettingsPage.test.tsx src/components/IronOutlookCard.test.tsx src/pages/FoodPage.test.tsx`
  - Expected: FAIL.

- [ ] **Step 3: Implement the files above.**

- [ ] **Step 4: Run the full checks.**
  - Run: `pnpm test`, `pnpm exec tsc -b` and `pnpm lint`.
  - Expected: all tests pass, tsc reports no errors, and lint shows only the 3 baseline errors.

- [ ] **Step 5: Commit.** Include the spec and this plan.
  - Message: `feat(milk): a cow's milk setting that credits no formula iron`
