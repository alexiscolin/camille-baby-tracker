# Flags stop pushes: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A flagged allergen never gets a "serve again" reminder or a keep-up line. The shopping list never offers a flagged food as a staple.

**Architecture:**
- One `isFlagged(status)` helper in `food-status.ts` is shared by:
  - `getAllergenStatus` (maintenance);
  - `buildShoppingList` (staples and maintenance food);
  - the two existing copies of the set, which it replaces.

**Tech Stack:** TypeScript, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-04-flags-stop-pushes-design.md`

## Global Constraints

- **`isFlagged(status: FoodStatus): boolean`** is true exactly for `'watch'`, `'suspected'`, `'confirmed_allergy'` and `'avoid'`.
  - It replaces `WITHHELD` (`iron-outlook.ts:53`) and `MILK_FLAGS` (`next-foods.ts:37`).
  - Behaviour there is unchanged.
- **Maintenance.** `needsMaintenance` stays as it is, plus one extra condition: it is `false` when the allergen's rolled-up `status` is flagged.
- **Staples.** In `buildShoppingList`, the introduced foods used for staples and for maintenance lines exclude:
  - a food whose own `status` is flagged;
  - a food sharing an allergen with any food whose status is flagged.
- **Changed in fix round 1:** `buildHoldBackMap` uses `isFlagged` (so `watch` holds back shared allergens too) and `isBlockingStatus` is removed. `rankNextFoods` ordering is unchanged.
- **Code:** TS strict, no `any`, named exports, TDD, English only.

## Review Focus

1. A confirmed egg allergy, with egg last eaten 10 days ago:
   - no "worth serving again" on the sheet;
   - no egg keep-up line on the list.
2. A suspected yoghurt that is the most-used dairy food. It is not a staple, and no other milk food is listed as a staple either.
3. A `watch` food. It is neither pushed nor listed as a staple.
4. A clean catalog with no flags. The list is identical to before.

---

### Task 1: Flags stop maintenance and staples

**Files:**
- Modify:
  - `src/utils/food-status.ts` (add `isFlagged`);
  - `src/utils/next-foods.ts` (`getAllergenStatus`; `MILK_FLAGS` becomes `isFlagged`);
  - `src/utils/iron-outlook.ts` (`WITHHELD` becomes `isFlagged`);
  - `src/utils/shopping-list.ts` (the `introduced` list at ~line 181, used by staples and maintenance).
- Tests:
  - `src/utils/food-status.test.ts`;
  - `src/utils/next-foods.test.ts`;
  - `src/utils/shopping-list.test.ts`.

**Interfaces:**
- Produces `export function isFlagged(status: FoodStatus): boolean` in `food-status.ts`.

- [ ] **Step 1: Write the failing tests.**
  - `isFlagged`:
    - `true` for the four flagged statuses;
    - `false` for `'untried'` and `'safe'`.
  - `getAllergenStatus`, with egg introduced and last eaten 10 days ago:
    - when the egg food is `confirmed_allergy`, `needsMaintenance` is `false`;
    - when the egg food is `untried`, `needsMaintenance` is `true`, as before.
  - `buildShoppingList`:
    - A `suspected` yoghurt, with the highest usage among dairy foods, is not in any staple line.
    - A `safe` cheese that shares `milk` with that yoghurt is not a staple either.
    - A `confirmed_allergy` egg yolk, last eaten 10 days ago, produces no maintenance line and no staple line.
    - A `watch` food is not a staple.
    - For a catalog with no flags, the existing tests keep passing unchanged.
- [ ] **Step 2: Confirm they fail.** Run `pnpm exec vitest run src/utils/food-status.test.ts src/utils/next-foods.test.ts src/utils/shopping-list.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement as in Files.**
- [ ] **Step 4: Run the full checks.** Run `pnpm test`, `pnpm exec tsc -b` and `pnpm lint`. Expected:
  - all tests pass;
  - tsc is clean;
  - lint shows only the 3 baseline errors.
- [ ] **Step 5: Commit.** Include the spec and this plan. Message: `fix(food): a flagged allergen is never pushed`.
