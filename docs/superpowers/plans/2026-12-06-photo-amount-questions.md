# Photo meals ask how much was eaten — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After photos, every food is confirmed in one tap on a question card (« how much did she eat? » with a Refused answer), as dictation does, instead of landing at a default amount to edit by hand.

**Architecture:** Drop the photo-only default path (`DraftContext.defaultAmounts`, `VoiceQuestion.defaultAmount`, hint `default-amounts`) so photo drafts build exactly like voice drafts: a matched food with no amount becomes an amount question, a food question goes to the amount step once picked. `answerQuestion` gains a `refused` answer; an amount answer is the amount eaten (no acceptance). The amount card copy and its Refused button are shared by both flows.

**Tech Stack:** React 19, TypeScript strict, Vitest + Testing Library, pnpm.

**Spec:** `docs/superpowers/specs/2026-12-06-photo-amount-questions-design.md`

## Global Constraints

- Amount line: `« ${heard} » · ${food} — how much did she eat?`; the Refused button's label: `Refused`.
- Amount sets unchanged: tsp `[0.5, 1, 2, 3]`, ml `[50, 100, 150, 200]`, piece `[1, 2, 3, 4]`.
- An amount answer saves that amount with no `acceptance`; Refused saves the food's default amount (`newMealItem` on the choice) with `acceptance: 'refused'`.
- A product's label (`product`) and `fromLabel` rules are unchanged: never pieces without a piece weight.
- Save stays disabled while any question is open.
- English in code, comments, copy and commits.

## Review Focus

1. A pack whose label allergen is carried by a food matched outright (now an amount question) must not raise the « label allergens » hint — Task 1 test.
2. A new product added, then answered, is created with its label on Save — Task 3 test.
3. A new product answered Refused is still created, its row `refused` — Task 2 and Task 3 tests.
4. A dictated « she ate half » with no amount: the answered amount replaces the acceptance — Task 2 test.
5. A label product without a piece weight is asked in teaspoons, never pieces — Task 2 test.

---

### Task 1: Photo drafts ask amounts like dictation

**Files:**
- Modify: `src/types/voice-meal.ts` (remove `DraftContext.defaultAmounts`, `VoiceQuestion.defaultAmount`, `'default-amounts'` from `VoiceHint`)
- Modify: `src/utils/voice-meal-draft.ts` (`baseQuestion`, `settleItem`, `buildItems`, `labelAllergensLeft`)
- Modify: `src/hooks/useVoiceMeal.ts:83`, `src/dev/PhotoMealEvalPage.tsx:74`, `src/components/VoiceMealInput.tsx:24`
- Test: `src/utils/voice-meal-draft.test.ts` (replace `describe('toVoiceDraft with defaultAmounts (photos)')`), `src/hooks/useVoiceMeal.photo.test.ts`, `src/components/VoiceMealInput.photo.test.tsx`, `src/utils/voice-meal-eval.test.ts`

**Interfaces:**
- Produces: `toVoiceDraft(res, ctx)` unchanged signature; `DraftContext` without `defaultAmounts`.

- [ ] **Step 1: Rewrite the photo describe as `describe('toVoiceDraft for photos')`**, with:
  - `should ask how much of a known food the photo gave no amount for` — carrot, senbei (piece), formula (ml, acceptance 'all') with no amount → `ready: []`, three questions with `food.foodId` carrot/senbei/formula, `amountOpen: true`, units `undefined`/`'piece'`/`'ml'`; `hints: []`.
  - `should keep an amount the photo gave` — unchanged expectation.
  - `should ask which variant, then the amount` — `q.pick.kind === 'variant'`, `q.amountOpen === true`, no `defaultAmount` property.
  - `should not hint a label allergen carried by a food it asks the amount of` — item udon-boiled (wheat) with no amount, `labelAllergens: ['wheat']` → `d.labelAllergens` undefined, hints without `'label-allergens'`.
- [ ] **Step 2: Run** `pnpm vitest run src/utils/voice-meal-draft.test.ts` — Expected: the new tests FAIL (rows ready, hint `default-amounts`, label hint raised).
- [ ] **Step 3: Implement.** Remove the default path from `baseQuestion` and `settleItem` (photos fall through to the voice `!amount` branch), the hint line in `buildItems`, and the flag from the types, the hook, the eval page and the `VoiceMealInput` hint map. In `labelAllergensLeft`, count `q.food?.foodId` beside the pick choices.
- [ ] **Step 4: Fix the fixtures** that set `defaultAmounts`/`defaultAmount`/`'default-amounts'` in the listed tests (the `VoiceMealInput` hint test keeps only `label-allergens`).
- [ ] **Step 5: Run** `pnpm vitest run src/utils src/hooks src/components/VoiceMealInput.photo.test.tsx && pnpm tsc -b` — Expected: PASS, except the `answerQuestion`/UI tests Task 2 and 3 own.

### Task 2: Answers — the amount eaten, or Refused

**Files:**
- Modify: `src/types/voice-meal.ts` (`VoiceAnswer` gains `{ type: 'refused' }`)
- Modify: `src/utils/voice-meal-questions.ts` (`toRow`, `answerQuestion`)
- Test: `src/utils/voice-meal-questions.test.ts` (replace `describe('answerQuestion with defaultAmount (photos)')`)

**Interfaces:**
- Produces: `VoiceAnswer = { type: 'food'; choice } | { type: 'amount'; quantity } | { type: 'refused' } | { type: 'remove' }`.

- [ ] **Step 1: Write `describe('answerQuestion — what she ate')`**:
  - `should save an answered amount with no acceptance, even one heard` — amount question with `acceptance: 'half'`, answer amount 2 → `done` without `acceptance`.
  - `should save Refused at the food's default amount` — carrot (tsp) → `{ quantity: 1, unit: 'tsp', acceptance: 'refused' }`; formula (`unit: 'ml'`) → `{ quantity: 50, unit: 'ml', acceptance: 'refused' }`.
  - `should keep a new product's label through the amount and through Refused` — choice with `product`, `isNew`, `unit: 'piece'`, `gramsPerPiece: 1.7` → `done.product` equals it in both answers.
  - `should ask a label product without a piece weight in teaspoons` — pick a `fromLabel` choice with no `unit` → `next.unit` undefined, `amountUnit(next) === 'tsp'`.
  - `should leave a question with no food open on Refused` — food question, answer refused → `{ next: q }`.
- [ ] **Step 2: Run** `pnpm vitest run src/utils/voice-meal-questions.test.ts` — Expected: FAIL (acceptance kept, `refused` unknown).
- [ ] **Step 3: Implement** in `answerQuestion`: `refused` → `newMealItem` on `q.food` (id, name, unit) with `acceptance: 'refused'`; `amount` → `toRow` without acceptance. Remove the `defaultAmount` branch.
- [ ] **Step 4: Run** the same command — Expected: PASS.

### Task 3: The card — « how much did she eat? » and Refused

**Files:**
- Modify: `src/components/VoiceQuestionList.tsx` (`questionLine`, amount buttons)
- Test: `src/components/VoiceQuestionList.test.tsx`, `src/components/EventModal.test.tsx`, `src/components/EventModal/MealFields.test.tsx`, `src/utils/voice-meal-eval.test.ts` (copy only)

- [ ] **Step 1: Write the tests**:
  - VoiceQuestionList: `should offer Refused after the amounts and answer it` — buttons in order `['½ tsp', '1 tsp', '2 tsp', '3 tsp', 'Refused', 'Remove']`; click Refused → `onAnswer(id, { type: 'refused' })`.
  - EventModal (product describe): `addAndSave` now taps Add, then `1 piece` (or `1 tsp`) on « … — how much did she eat? », then Save; existing expectations hold. Add `should create a refused product on Save, its row refused`.
  - Update the copy `— how much?` → `— how much did she eat?` across the listed tests.
- [ ] **Step 2: Run** `pnpm vitest run src/components` — Expected: FAIL on copy and the Refused button.
- [ ] **Step 3: Implement** the line and a `Refused` button after the amount buttons (same `styles.option`).
- [ ] **Step 4: Run** `pnpm vitest run && pnpm tsc -b && pnpm eslint src` — Expected: all PASS (eslint: only the 3 pre-existing hook errors).
- [ ] **Step 5: Commit** each task's files; final review; push, PR, merge when green.
