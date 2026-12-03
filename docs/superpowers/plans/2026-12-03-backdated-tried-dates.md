# Back-dated tried dates: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Saving a meal never moves a food's `lastTriedAt` backwards, and it moves `firstTriedAt` earlier when the meal is older.

**Architecture:**
- A pure helper decides which date fields to write.
- `countExposures` in `EventModal.tsx` spreads its result in place of the two fields it writes today.

**Tech Stack:** React 19, TS strict, Vitest, Testing Library, Firebase `Timestamp`.

**Spec:** `docs/superpowers/specs/2026-12-03-backdated-tried-dates-design.md`

## Global Constraints

- **The stored last date** is `lastTriedAt ?? firstTriedAt`. This is how `next-foods.ts` reads it.
- **`lastTriedAt` is written:**
  - when `stamp` is later than the stored last date, or when there is no stored date at all. The value is `stamp`.
  - when `lastTriedAt` is missing but `firstTriedAt` exists and `stamp` is earlier. The value is the old `firstTriedAt`.
  - Why the second case: moving `firstTriedAt` back must not silently move the effective last date back with it.
- **`firstTriedAt` is written** when it is missing or later than `stamp`. The value is `stamp`.
- **Equal dates write nothing.** Compare with `toMillis()`.
- **Unchanged:**
  - a refused-only food writes no dates;
  - `usageCount` and `exposureCount` logic;
  - Firestore rules.
- **Code:** TS strict, no `any`, named exports, TDD, English only.

## Review Focus

1. **A holiday week logged out of order.** The egg was eaten on the 26th, then a meal is logged for the 21st. `lastTriedAt` stays on the 26th, and `firstTriedAt` becomes the 21st if it was later.
2. **An old food with only `firstTriedAt` (no `lastTriedAt`), then a back-dated meal.** The effective last date does not move back.
3. **A brand-new food,** created by this same save, with no dates. Both fields are set to the meal's date.
4. **An edit that adds a food to an old meal** (the edit path calls `countExposures` too). It follows the same rules.

---

### Task 1: Order-aware tried dates

**Files:**
- Create `src/utils/tried-dates.ts` and `src/utils/tried-dates.test.ts`.
- Modify `src/components/EventModal.tsx`: in `countExposures`, replace the `lastTriedAt` field and the `firstTriedAt` spread with `...triedDates(food, prepared.stamp)`.
- Test: `src/components/EventModal.test.tsx`.

**Interfaces:**
- Produces: `export function triedDates(food: Pick<Food, 'firstTriedAt' | 'lastTriedAt'>, stamp: Timestamp): Partial<Pick<Food, 'firstTriedAt' | 'lastTriedAt'>>`.

- [ ] **Step 1: Write the failing tests.**
  - `triedDates`, with dates on the 19th, 21st, 23rd, 26th and 28th:
    - no stored dates, stamp 21 → `{ firstTriedAt: 21, lastTriedAt: 21 }`;
    - first 21, last 26, stamp 23 → `{}`;
    - first 21, last 26, stamp 28 → `{ lastTriedAt: 28 }`;
    - first 21, last 26, stamp 19 → `{ firstTriedAt: 19 }`;
    - first 26, no last, stamp 21 → `{ firstTriedAt: 21, lastTriedAt: 26 }`;
    - first 21, no last, stamp 28 → `{ lastTriedAt: 28 }`;
    - first 21, last 26, stamp 26 → `{}`.
  - `EventModal`: saving a meal back-dated before a food's stored `lastTriedAt` writes no `lastTriedAt` for that food. The counters are still written. Follow the existing patterns at `EventModal.test.tsx:1300-1370`.

- [ ] **Step 2: Run the tests and confirm they fail.**
  - Run: `pnpm exec vitest run src/utils/tried-dates.test.ts src/components/EventModal.test.tsx`
  - Expected: FAIL.

- [ ] **Step 3: Implement as described in Files.**
  - Update the doc comment of `countExposures`, which says "stamping `firstTriedAt` the first time".
  - Existing tests that expect both dates for a food with none stay green.

- [ ] **Step 4: Run the full checks.**
  - Run `pnpm test`, `pnpm exec tsc -b` and `pnpm lint`.
  - Expected: everything passes, tsc reports no errors, and lint shows only the 3 baseline errors.

- [ ] **Step 5: Commit.** Include the spec and this plan. Message: `fix(food): a back-dated meal keeps the tried dates in order`
