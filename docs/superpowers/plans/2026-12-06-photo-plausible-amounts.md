# Photo plausible amounts — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Photo meals arrive with one line per thing eaten, its amount read or plausibly estimated and pre-selected; one chip rescales a whole line; Save confirms.

**Architecture:** A pure estimation module (`photo-amounts.ts`) sizes pack ingredients, lone foods and label products from what was read and the guide's stage portions. The draft turns them into rows carrying an in-memory `scale`; MealFields draws scaled rows as lines with chips. Food questions and the amount card stay for what cannot be estimated.

**Tech Stack:** React 19, TypeScript strict, Vitest + Testing Library, Firebase AI Logic (Gemini).

**Spec:** `docs/superpowers/specs/2026-12-06-photo-plausible-amounts-design.md`

## Global Constraints

- Estimates only where nothing is printed; an estimate is marked « ≈ ».
- A first allergen introduction is never estimated: food and dose are asked.
- A label product is never sized from a stage portion.
- Grams rounded to the gram, at least 1. Pack weight used only within ⅓×–5× of the stage meal.
- Chips: fractions `¼ ½ ¾ 1 ×2` or counts `1 2 3 4`, then `Refused`. Rows save acceptance `all`, Refused `refused` at ×1.
- `scale` is never saved (Save whitelist).
- Copy in English; legend: `≈ estimated · tap to correct · Save confirms`.

## Review Focus

1. A pouch whose ingredient is a first allergen introduction: that food is asked on its own, the rest of the pouch keeps its shares — Task 5.
2. A freeze-dried pack (「7g」) or a family pack (「500g」): the guard falls back to the stage meal, labelled — Task 2.
3. Printed % summing over 100, or partial % leaving nothing: ignored — Task 2.
4. A pack that does not fit the meal's capacity: not admitted at all, overflow hint — Task 5.
5. A pouch's carrot beside a carrot already in the meal: two rows, both saved — Task 5 and Task 7.

---

### Task 1: Read a pack's weight and pieces per bag

**Files:** `src/utils/product-label.ts`, `src/types/food.ts` (`ProductLabel.piecesPerPack`), test `src/utils/product-label.test.ts`

**Produces:** `packGrams(content: unknown): { grams: number; units: boolean } | null`; `ProductLabel.piecesPerPack: number | null`.

- [ ] Tests: `packGrams('70g')` → `{ grams: 70, units: false }`; `'15g×8個'` → `{ grams: 15, units: true }`; `'100ml'` → `{ grams: 100, units: false }`; `'40g(2枚×12袋)'` → `{ grams: 40, units: false }`; `'7g×3袋'` → `{ grams: 7, units: true }`; `'約70g'`, `''`, `null`, `'70〜80g'` → null. `parseProductLabel` with content `'40g(2枚×12袋)'` → `piecesPerPack: 2`; with basis `'1袋(3.4g・2枚)あたり'` → 2; with neither → null.
- [ ] Run, watch fail; implement; run `pnpm vitest run src/utils/product-label.test.ts` → PASS.

### Task 2: The estimation module

**Files:** create `src/utils/photo-amounts.ts`, test `src/utils/photo-amounts.test.ts`; export `guideSlot(group)` from `src/utils/shopping-list.ts`.

**Produces:**
- `packShares(shares: (number | null)[]): number[]` (fractions summing to 1);
- `packOneGrams(content: string | null, foods: PortionFood[], stage: WeaningStage): { grams: number; units: boolean; guessed: boolean }`;
- `lonePortion(food: PortionFood, stage: WeaningStage): number | null` (null: ask);
- `PortionFood = Pick<SeedFood, 'id' | 'group' | 'allergens' | 'gramsPerTsp' | 'gramsPerPiece'> & { energyKcal: number }`.

- [ ] Tests: shares `[null, null, null]` → `[3/6, 2/6, 1/6]`; `[40, null, null]` → `[0.4, 0.4, 0.2]`; `[40, 30, 20]` → `[0.4, 0.3, 0.2]` as printed; `[70, 50, null]` and `[100, null]` → ignored, rank weights. Grams for 70 g × `[null ×3]` → 35/23/12. `packOneGrams('70g', [apple, banana, carrot], 2)` → `{ 70, false, false }`; `'7g'` and `'500g'` → stage meal 30, `guessed: true`; null → 30, guessed. `lonePortion(kabocha, 2)` → 30; pinch (`gramsPerTsp` 3), group `other`/`fat`, 260 kcal → null.
- [ ] Run, fail; implement; PASS.

### Task 3: The model reads packs

**Files:** `src/services/photo-meal-ai.ts` (schema `extra`, prompt), `src/utils/voice-meal-response.ts`, `src/types/voice-meal.ts` (`VoiceMealResponseItem.pack?`, `packContent?`, `share?`), tests beside them.

- [ ] Tests: schema has the three nullable fields on photo items only; parse keeps valid values, nulls a `share` of 0, 120, '40', and caps strings at 100; voice ignores them.
- [ ] Implement; prompt rules verbatim from the spec's Data section.
- [ ] Live: one request from `/dev/photo-eval` on the dev server; the schema must be accepted. Refused → drop `share`, ledger a ruling.

### Task 4: Draft context

**Files:** `src/utils/voice-meal-catalog.ts` (`group`, `gramsPerTsp`, `energyKcal` from the seed row), `src/types/voice-meal.ts` (`DraftContext.stage?`), `src/hooks/useVoiceMeal.ts` (stage for images only), `src/components/EventModal.tsx` (`getWeaningStage(birth, meal date)` into the voice context).

- [ ] Tests: catalog entries carry the three fields for seed rows only; the hook passes `stage` for photos, never for voice.

### Task 5: The draft builds lines

**Files:** `src/types/food.ts` (`MealItem.scale`), `src/types/voice-meal.ts` (`FoodChoice.scale`), `src/utils/voice-meal-draft.ts`, test `src/utils/voice-meal-draft.test.ts`.

- [ ] Tests (photo context with `stage: 2`): the pouch example → three ready rows in g 35/23/12, each `scale: { one, steps: 'fraction', estimated: true, pack: { key, name, grams: 70, guessed: false } }`, acceptance `all`; kabocha alone → 30 g; two lone vegetables → 15 g each; a pouch ingredient that is a first allergen introduction → its own question, the others keep their shares of the whole; a pack over capacity → no row of it, `overflow`; a pouch carrot with carrot in `existingFoodIds` → still a row; a new product's Add choice carries `scale: { one: 2, steps: 'count' }` from `piecesPerPack`; no `stage` → today's amount cards.
- [ ] Implement; run the draft tests and the full suite.

### Task 6: Picking a food lands it on its line

**Files:** `src/utils/voice-meal-questions.ts`, `src/components/EventModal.tsx` (merge by `${packKey}|${foodId}`, a picked pack food at its line's current factor), tests.

- [ ] Tests: a food answer whose choice has `scale` → `done` row at `one`, acceptance `all`, `scale` kept; EventModal puts it at the line's factor (line at ½ → half its `one`); a pack carrot and a plain carrot both kept.

### Task 7: Lines with chips

**Files:** create `src/components/EventModal/PhotoLines.tsx` (+ `.module.css`), wire in `MealFields.tsx`; Save drops `scale`.

- [ ] Tests: the pouch renders one group « まるごと果実 … · 70 g » with « Apple ≈35 g · Banana ≈23 g · Carrot ≈12 g » and chips `¼ ½ ¾ 1 ×2 Refused`, `1` pressed; ½ halves every row; Refused saves `refused` at ×1; Remove removes the three rows; a guessed pack says « weight not on the photos »; the legend shows when any line is estimated; the saved payload has no `scale`; scaled rows are not in the edit list.
- [ ] Implement; full suite, tsc, eslint; screenshot at 390 px light and dark.

### Task 8: Release gate

- [ ] Eval: run the parent's real pouches and the senbei through `/dev/photo-eval`; packs linked, weights read; record results.
- [ ] Final review (fresh reviewer), fixes, push, PR, merge when green, check the deploy.
