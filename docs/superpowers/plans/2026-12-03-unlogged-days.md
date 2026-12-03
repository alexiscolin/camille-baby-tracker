# Unlogged days: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The nutrient verdict and the iron card average only over past days that have a meal logged.

**Architecture:**
- `buildNutrientWeather` learns `today`, marks each cell `logged`, and computes the row verdict over the counted days.
- The grid draws unlogged cells and the count.
- `ironOutlook` accepts `fromFood: null` when no day is counted.

**Tech Stack:** React 19, TS strict, Vitest, Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-03-unlogged-days-design.md`

## Global Constraints

- **Logged day:** at least one `type === 'meal'` event that calendar day. This includes a meal whose items are all refused.
- **Counted day:** a logged day strictly before `today`'s calendar day.
- **Computed over counted days only:**
  - `perDay`, `ratio`, `trend` and `overCeiling`;
  - the iron card's `fromFood`, which is the mean of the iron row's `fromFood` over counted days.
- **No counted day:**
  - `days: 0`, `perDay: 0`, `ratio: null`, `trend: null`, `overCeiling: false`;
  - the verdict cell shows `—`;
  - `fromFood: null`, so `shortBy: null`, so the card has no shortfall sentence.
- **Exact copy:**
  - verdict header: `{counted} of {total} days`;
  - line under the grid: `Averaged over the days with a meal logged; today counts once it is over.`;
  - legend entry: `not logged`;
  - iron card: ` On average her meals are {mg(shortBy)} short.` (it replaces ` Today her meals are … short.`).
- **Unlogged cell:** `data-band="unlogged"`, a hollow dot (border, no fill), for graded and ungraded rows alike. Its aria-label ends with `— not logged`.
- **Code:** TS strict, no `any`, named exports, TDD, English only.

## Review Focus

1. **The first morning of a week.** Meals were logged every past day, and none yet today. The verdict equals the mean of the 6 past days, not that sum divided by 7.
2. **Daycare weekdays that were never logged.** These days do not lower `ratio` and do not make the trend `down`.
3. **The first day of weaning.** Meals exist only today, so the verdict shows "—", there are no gaps, and the iron card has no shortfall sentence and does not crash.
4. **A meal with every item refused.** The day is logged and counted, as a real zero.
5. **Milk only (before six months, ungraded rows).** Unlogged days are drawn as "not logged", not as "nothing that day".

---

### Task 1: Count only logged past days

**Files:**
- Modify `src/utils/nutrient-weather.ts`:
  - `WeatherCell` gains `logged: boolean`;
  - `WeatherRow` gains `days: number` (the counted days) and `foodPerDay: number` (the mean of `fromFood` over the counted days, 0 when there are none);
  - `buildNutrientWeather(events, byId, days, targets, milk, today: Date)`;
  - update the doc comment that says "Days without meals are zero rows".
- Modify `src/components/NutrientWeatherGrid.tsx` and its `.module.css`: the unlogged dot, the header, the `—` verdict, the line under the grid, and the legend entry in both legends.
- Modify `src/utils/iron-outlook.ts`: `fromFood: number | null` and `shortBy: number | null`.
- Modify `src/components/IronOutlookCard.tsx`: the new wording; no sentence when `shortBy === null`.
- Modify `src/pages/FoodPage.tsx`:
  - pass `today`;
  - the iron `fromFood` is `row.days > 0 ? row.foodPerDay : null`.
- Tests:
  - `src/utils/nutrient-weather.test.ts`;
  - `src/components/NutrientWeatherGrid.test.tsx`;
  - `src/utils/iron-outlook.test.ts`;
  - `src/components/IronOutlookCard.test.tsx`;
  - `src/pages/FoodPage.test.tsx`.

**Interfaces:**
- Produces `WeatherCell.logged`, `WeatherRow.days` and `WeatherRow.foodPerDay`, plus the new `buildNutrientWeather` parameter `today: Date`.

- [ ] **Step 1: Write the failing tests.** `buildNutrientWeather`, with 7 days ending on `today`:
  - **Past days only.** Meals on 3 past days and on today. Then `days === 3`, and `perDay` is the mean of those 3 days' `amount`s. Today's cell still carries its own `amount` and `band`.
  - **Cell flags.** A day with no meal has `logged: false`, and a day with a meal has `logged: true`.
  - **Refused meal.** A day whose only meal has every item refused is `logged: true` and is counted.
  - **Nothing counted.** Meals only today give `days === 0`, `ratio === null`, `trend === null`, `perDay === 0` and `overCeiling === false`, and `nutrientGaps(rows)` is `[]`.
  - **Trend.** Equal meals on days 1 to 3, and days 4 to 6 unlogged, give a trend of `flat`. The old code said `down`.
  - **Food per day.** `foodPerDay` is the mean of `fromFood` over the counted days.
  - Grid:
    - an unlogged cell has `data-band="unlogged"` and its label ends with `— not logged`;
    - the header reads `3 of 7 days`;
    - a row with `days: 0` shows `—`;
    - the line under the grid and the `not logged` legend entry are present.
  - `ironOutlook`: `fromFood: null` gives `shortBy: null`.
  - `IronOutlookCard`:
    - `shortBy: 1.2` renders "On average her meals are 1.2 mg short." (match the existing `mg` format);
    - `shortBy: null` renders no "short" sentence;
    - "Today" does not appear.
  - FoodPage: with meals logged only today, the iron card has no "short" sentence.

- [ ] **Step 2: Run and confirm the tests fail.**
  - Run `pnpm exec vitest run src/utils/nutrient-weather.test.ts src/components/NutrientWeatherGrid.test.tsx src/utils/iron-outlook.test.ts src/components/IronOutlookCard.test.tsx src/pages/FoodPage.test.tsx`.
  - Expected: FAIL.

- [ ] **Step 3: Implement as described in Files.**
  - Update the existing tests that call `buildNutrientWeather` to pass `today`.
  - The existing "zero cell" test keeps its zero cell, now with `logged: false`.

- [ ] **Step 4: Run the full checks.**
  - Run `pnpm test`, `pnpm exec tsc -b` and `pnpm lint`.
  - Expected: everything passes, tsc is clean, and lint shows only the 3 baseline errors.

- [ ] **Step 5: Commit.** Include the spec and this plan. Message: `fix(food): average nutrients over logged days only`
