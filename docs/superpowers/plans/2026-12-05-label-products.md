# Label Products Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A packaged product photographed with its label becomes one family food carrying the label's nutrients, so the charts count a fortified snack's iron.

**Architecture:** The photo model returns a `product` block per product item (printed values, basis, allergens); a pure guard converts it to per-100 g `Nutrients` and a piece weight, or drops the nutrients. The draft's « Add » choice carries it, the question shows it, and Save creates the food with it. Non-seed foods keep their own unit, piece weight and Japanese name.

**Tech Stack:** React 19, TypeScript strict, Vitest, Firebase AI Logic (`firebase/ai` Schema), Firestore.

**Spec:** `docs/superpowers/specs/2026-12-05-label-products-design.md`

## Global Constraints

- Copy, exact: `From the label, per piece (${g} g): ${kcal} kcal, iron ${iron} mg.` (iron part omitted when 0; `per 100 g` when no piece weight); `Label allergens: ${list}.`; `No nutrition table on the photos: it won't count in the charts.`
- `sourceRef`: `Pack label, read from a photo on ${yyyy-MM-dd}` (≤ 200 chars).
- Bounds per 100 g: energy ≤ 900 kcal; protein, fat, carbohydrate, fibre, sugars ≤ 100 g; protein + fat + carbohydrate ≤ 105 g; salt ≤ 30 g; iron ≤ 50 mg; calcium ≤ 3000 mg; zinc ≤ 50 mg; potassium ≤ 5000 mg; vitamin A ≤ 10000 µg; vitamin C ≤ 2000 mg; vitamin D ≤ 100 µg; B12 ≤ 100 µg; folate ≤ 3000 µg; every value ≥ 0. Basis 0 < g ≤ 1000; piece weight 0.1–200 g.
- Voice prompt, voice schema and voice behaviour unchanged. Firestore rules unchanged.

## Review Focus

1. A label printed per serving with no serving weight — expect no nutrients, the « No nutrition table » line.
2. A misread digit (iron 200 mg / 100 g) — expect no nutrients.
3. Two products in one batch with different allergens — expect each product to carry only its own.
4. A seed food (野菜ハイハイン) photographed — expect the seed food, no new product, seed values.
5. An existing family product re-photographed — expect the existing food (same id), not a duplicate.

---

### Task 1: Product label guard

**Files:** Create `src/utils/product-label.ts`, `src/utils/product-label.test.ts`; Modify `src/types/voice-meal.ts`.

**Produces:** `ProductLabel = { nameJa?: string; group: FoodGroup; allergens: Allergen[]; nutrients: Nutrients | null; gramsPerPiece: number | null }`; `parseProductLabel(raw: unknown): ProductLabel | null` (null only when the block is not a product at all: no valid group); `VoiceMealResponseItem.product?: ProductLabel`.

- [ ] Tests: per-100 g label kept as is; per-serving (3.4 g, 2 pieces) scaled ×100/3.4 and piece weight 1.7; salt 0.0254 g → sodium 10 mg; 糖質 preferred, else 炭水化物 − 食物繊維; unprinted nutrient → 0; any of the five missing → nutrients null; iron 200/100 g → null; macros sum > 105 → null; serving with no grams → nutrients null and piece weight null; unknown allergens dropped, repeats removed; nameJa capped at 100 chars.
- [ ] Implement; run `pnpm vitest run src/utils/product-label.test.ts`; commit `feat(label-products): read a product's label into per-100 g nutrients`.

### Task 2: Photo prompt, schema and response guard

**Files:** Modify `src/services/photo-meal-ai.ts` (+ test), `src/utils/voice-meal-response.ts` (+ test).

**Consumes:** `parseProductLabel`. **Produces:** `PHOTO_ITEMS_SCHEMA` (meal item + nullable `product` object); photo items carry `product` when valid.

- [ ] Tests: instructions pin « one item, the product » for listed and fortified products and the label fields; schema has `product` with the printed-value fields; guard attaches a valid product, drops an invalid one (item kept), and voice parsing ignores `product`.
- [ ] Implement; run `pnpm vitest run src/services src/utils/voice-meal-response.test.ts`; commit `feat(label-products): ask the photo model for a product's label`.

### Task 3: Draft and answers carry the product

**Files:** Modify `src/types/voice-meal.ts` (`FoodChoice.product?`), `src/types/food.ts` (`MealItem.product?`, in memory only), `src/utils/voice-meal-draft.ts`, `src/utils/voice-meal-questions.ts` (+ tests).

- [ ] Tests: a new product's « Add » choice carries the product, unit `piece` and its piece weight; answering it gives a 1-piece row carrying the product; a product with no piece weight gives a 1 tsp row; the label-allergen hint counts a product choice's own allergens as carried.
- [ ] Implement; run `pnpm vitest run src/utils`; commit `feat(label-products): carry the label from the photo to the meal row`.

### Task 4: Family foods keep their own unit, piece weight and Japanese name

**Files:** Modify `src/types/food.ts` (`Food.nameJa?`), `src/services/food-catalog.ts` (+ test), `src/utils/voice-meal-catalog.ts` (+ test).

- [ ] Tests: `upsertFood` writes `unit`, `gramsPerPiece`, `nameJa` for a non-seed food and still strips them for a seed food; reading keeps them for a non-seed food and joins the seed's for a seed food; the model's food list shows a family product's Japanese name and `unit: piece`.
- [ ] Implement; run `pnpm vitest run src/services/food-catalog.test.ts src/utils/voice-meal-catalog.test.ts`; commit `feat(label-products): keep a family product's unit, piece weight and Japanese name`.

### Task 5: Save creates the product, the question shows its label

**Files:** Modify `src/components/EventModal.tsx` (+ test), `src/components/VoiceQuestionList.tsx` (+ test).

- [ ] Tests: saving a row carrying a product creates the food with its group, allergens (label ∪ name), nutrients, `nameJa`, `unit: 'piece'`, `gramsPerPiece`, `nutrientSource: 'manual'`, the `sourceRef`; the meal row itself is saved without the product; the question shows the per-piece line, the per-100 g line, the allergen line, and the « No nutrition table » line, exactly.
- [ ] Implement; run `pnpm vitest run src/components`; commit `feat(label-products): create the product on Save and show its label`.

### Task 6: Eval checks the label values

**Files:** Modify `src/utils/voice-meal-eval.ts` (+ test), `src/dev/PhotoMealEvalPage.tsx`, `src/dev/EvalReportView.tsx`.

- [ ] Tests: an item may state `product: { ironMg?, gramsPerPiece? }`; a filled product choice or row within 5 % counts right; parse validates the numbers.
- [ ] Implement; run `pnpm vitest run src/utils/voice-meal-eval.test.ts`; commit `feat(label-products): score label values in the photo eval`.
