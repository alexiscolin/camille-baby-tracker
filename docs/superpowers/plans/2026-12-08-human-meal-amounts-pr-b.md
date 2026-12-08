# Human Meal Amounts, PR B Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every seed food has an explicit unit. Photos estimate counted foods automatically. Dictation understands a family food's unit, its piece noun and spoken fractions.

**Architecture:**
- `SeedFood.unit` becomes required, and `'tsp'` is written out. Every place that read "no unit" as "spooned" now reads `'tsp'`.
- Photo lone estimates convert a counted food's stage portion to pieces.
- The model's response gains `foodUnit` and `pieceName` per item. They travel on `FoodChoice` and on in-memory `MealItem` fields to Save. There they are stored on a family food, and never on a seed food.

**Tech Stack:** React 19, TypeScript strict, Vitest + Testing Library, Firebase AI Logic (Gemini) structured output.

**Spec:** `docs/superpowers/specs/2026-12-07-human-meal-amounts-design.md`. Read §1, §4 and the Addendum of 2026-12-08.

## Global Constraints

- **Code rules.** TDD (a failing test first), TypeScript strict, no `any`, named exports, English UI copy and code.
- **The type gate is `pnpm exec tsc -b`.** `pnpm exec tsc --noEmit` checks nothing in this repo (the root tsconfig has `files: []`). The full gate is `pnpm exec tsc -b && pnpm test && pnpm run build`.
- **The seed is the single source** of a seed food's `unit`, `gramsPerPiece` and `pieceName`. They are joined on read and never written for a seed id. A model's `foodUnit` or `pieceName` never applies to a seed food.
- **Piece weights.** A seed food may be `piece` only with a sourced `gramsPerPiece`, cited in its `sourceRef`. Piece weight bounds are `MIN_PIECE_GRAMS` and `MAX_PIECE_GRAMS` from `src/utils/product-label.ts`.
- **In-memory fields stay off the meal.** `MealItem` fields `amountOpen`, `unitOpen`, `remembered`, `pieceGrams`, `scale` and `product`, plus the new `foodUnit` and `pieceName`, are never written to the meal. `prepareMeal` builds the payload field by field.
- **Chips:**
  - piece ≥ 18 g: `¼ ⅓ ½ ¾ 1 2`;
  - other piece: `½ 1 2 3 4 5`;
  - tsp: `½ 1 2 3 4 5`;
  - ml: `50 100 150 200`.
- **No Firestore rules change.** New food fields are validated on read.
- **Token cost stays flat.** Only a family food with no unit gets ` | unit: unknown` on its catalog line.
- **Commits.** Commit after each task on branch `feat/seed-units-dictation`, ending each message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Spooned seed foods behave exactly as before.** A photo of carrot is still a grams line, a spooned seed choice carrying a photo `scale` still becomes a `g` row, and dictation still asks in tsp. Making `'tsp'` explicit must change no behaviour. Pinned in Task 1.
2. **« la moitié » is ambiguous.** « la moitié d'une banane » is an amount (0.5 piece). « elle en a mangé la moitié » is acceptance `half`. Pinned in Task 4 (prompt test).
3. **A model `foodUnit` or `pieceName` for a seed food, or a junk `pieceName`** (empty, over 30 characters, digits, a sentence) is ignored. Pinned in Task 4.
4. **A counted food never eaten that carries an allergen** (egg before its first time) is still asked, never estimated, in photos. Pinned in Task 2.
5. **A spoken fraction lands on the exact fraction.** The model's 0.33 is stored as 1/3, so it prints ⅓ and highlights the ⅓ chip. Pinned in Task 4.

---

### Task 1: Every seed food has an explicit unit

**Files:**
- Modify: `src/types/food.ts` (`SeedFood.unit: NaturalUnit`, required; `PortionFood.unit?: NaturalUnit`; keep `SeedUnit` only where a product label uses it).
- Modify: `src/data/food-seed.ts`. Every row without a unit gets `unit: 'tsp'`. Three rows move to `piece`, with weight, noun and citation appended to `sourceRef`:
  - `roll-bread`: 30 g, `{ one: 'roll', other: 'rolls' }`, citing カロリーSlism 101034 「バターロール1個「30g」」;
  - `wiener-sausage`: 18 g, `{ one: 'sausage', other: 'sausages' }`, citing カロリーSlism 111186 「18g(1本)」;
  - `kamaboko`: 9 g, `{ one: 'slice', other: 'slices' }`, citing カロリーSlism 110379 「1切れ分（9g）」.
- Modify: `src/utils/photo-amounts.ts` (`toPortionFood` and `lonePortion`) and `src/utils/voice-meal-questions.ts` (`lineRow`, line 40). Each currently reads unit presence as "counted or poured". Change it to `unit === 'piece' || unit === 'ml'`. Also audit `src/utils/natural-unit.ts`, `voice-meal-catalog.ts`, `food-search.ts`, `family-food-units.ts`, `MealFields.tsx` and `voice-meal-amount.ts` for the same assumption.
- Test: `src/data/food-seed.test.ts`, `src/utils/photo-amounts.test.ts`, `src/utils/voice-meal-questions.test.ts`.

**Interfaces:**
- Produces: `SeedFood.unit: NaturalUnit` (required). The unit counts in the seed become 19 piece, 16 ml and 264 tsp.

- [ ] **Step 1: Write the failing tests.**
  - `food-seed.test.ts`:
    - `it('should give every seed food a unit')`.
    - `it('should weigh and name every counted seed food')`: every `piece` row has `gramsPerPiece` within bounds, `pieceName.one` and `pieceName.other`, and its `sourceRef` mentions the weight.
    - `it('should pour only drinks')`: the `ml` ids equal the 16 current drink ids.
    - `it('should count rolls, sausages and kamaboko slices')`.
  - `photo-amounts.test.ts`: `it('should still estimate a spooned seed food in grams')`, with `lonePortions([toPortionFood(carrot)], 2)` not null.
  - `voice-meal-questions.test.ts`: `it('should keep a spooned seed choice with a photo scale in grams')`, where the row unit is `'g'`.
- [ ] **Step 2:** Run `pnpm vitest run src/data/food-seed.test.ts src/utils/photo-amounts.test.ts src/utils/voice-meal-questions.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. Write `unit: 'tsp'` with a script or an editor, keeping the row field order (`unit` right after `gramsPerTsp`, as the existing piece rows do).
- [ ] **Step 4:** Run `pnpm exec tsc -b && pnpm test`. Expected: PASS.
- [ ] **Step 5:** Commit with the message `feat(seed): every food has an explicit unit; rolls, sausages and kamaboko are counted`.

### Task 2: Photos estimate counted foods in pieces

**Files:**
- Modify: `src/utils/photo-amounts.ts`, `src/utils/photo-draft.ts` (`sizeLone`, `lineRow`) and `src/components/EventModal/PhotoLines.tsx`, with their tests.

**Interfaces:**
- Produces: `export function piecesFromGrams(grams: number, gramsPerPiece: number): number`.
  - Pieces weighing 18 g or more snap to the nearest of `[1/4, 1/3, 1/2, 3/4, 1]`, and above 1 to the nearest whole number.
  - Lighter pieces round to the nearest whole number, at least 1.
- **`lonePortion`:** a `piece` food with `gramsPerPiece` is estimated. `ml` is still asked. The pinch, dense, ceiling and no-portion rules are unchanged, and the first-introduction rule in `photo-draft.ts` is unchanged.
- **`sizeLone`:** a counted food's row is `{ unit: 'piece', quantity: pieces, scale: { one: pieces, steps: 'fraction', estimated: true } }`. Any other food's row stays in grams.
- **`PhotoLines`:** a piece row reads `≈⅓ egg`, through `formatAmount` with the food's `pieceName`. PhotoLines has no catalog today, so pass a `pieceNameOf(foodId)` lookup (or the names) from its parent.

- [ ] **Step 1: Write the failing tests.**
  - `piecesFromGrams(19.8, 59.3)` is `1/3`, `(29.7, 59.3)` is `1/2`, `(39.5, 59.3)` is `3/4`, `(25, 16.7)` is `1` (1.497 rounds down), `(40, 2.1)` is `19`, `(150, 59.3)` is `3`.
  - `photo-draft.test.ts`: at stage 2, a photographed egg (introduced) becomes a row `{ unit: 'piece', quantity: 1/3 }` with `scale.estimated`.
  - A banana becomes a piece row.
  - An egg never eaten (allergen, not introduced) stays a question.
  - Milk stays a question.
  - `PhotoLines.test.tsx`: an egg line shows `≈⅓ egg`.
- [ ] **Step 2:** Run the focused files. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `pnpm exec tsc -b && pnpm test`. Expected: PASS.
- [ ] **Step 5:** Commit with the message `feat(photo-meal): counted foods arrive with an estimated count, in the food's own noun`.

### Task 3: A family food keeps its piece noun

**Files:**
- Modify: `src/services/food-catalog.ts`: `ownFields` keeps a valid `pieceName`, and the `updateOwnFields` fields gain `pieceName`.
- Modify: `src/utils/family-food-units.ts`: `OwnFieldUpdate` gains `pieceName`.
- Add tests for both.

**Interfaces:**
- **`ownFields`:** keeps `pieceName` when `unit === 'piece'` and `one` and `other` are non-empty trimmed strings of at most 30 characters. Otherwise the field is dropped.
- **`export function pieceNameFrom(singular: string): PieceName | null`**, in `src/utils/piece-name.ts`.
  - It trims and lowercases the input.
  - It rejects any input that is empty, longer than 30 characters, contains a digit, or has more than 3 words.
  - It builds the plural with English rules: `s`/`x`/`ch`/`sh` → `+es`; a consonant followed by `y` → `ies`; otherwise `+s`.

- [ ] **Step 1: Write the failing tests.**
  - `ownFields` keeps `{ one: 'biscuit', other: 'biscuits' }` on a piece family food, and drops it on a tsp food and on a malformed value.
  - `pieceNameFrom('Biscuit')` returns `{ one: 'biscuit', other: 'biscuits' }`.
  - `('peach')` returns `peaches`, `('berry')` returns `berries`, and `('rice cracker')` returns `rice crackers`.
  - `('')`, `('2 biscuits')` and a 40-character string return `null`.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `pnpm exec tsc -b && pnpm test`. Expected: PASS.
- [ ] **Step 5:** Commit with the message `feat(foods): a family food keeps the noun it is counted in`.

### Task 4: Dictation understands a family food's unit, its noun and fractions

**Files:**
- Modify the following, with their tests:
  - `src/types/voice-meal.ts` (`VoiceMealResponseItem` gains `foodUnit: NaturalUnit | null` and `pieceName: string | null`);
  - `src/services/voice-meal-ai.ts` (`mealItemsSchema` and the prompt);
  - `src/services/photo-meal-ai.ts` (prompt, the same foodUnit rule);
  - `src/utils/voice-meal-response.ts` (`parseItem`);
  - `src/utils/voice-meal-catalog.ts` (`formatCatalogLines`);
  - `src/utils/voice-meal-draft.ts` (`withNewFood`, `toChoices`);
  - `src/utils/voice-meal-questions.ts` (`toRow`);
  - `src/types/food.ts` (in-memory `MealItem.foodUnit?` and `MealItem.pieceName?`);
  - `src/utils/family-food-units.ts` (`ownFieldUpdates`);
  - `src/components/EventModal.tsx`.

**Interfaces:**
- **Schema:** each item gains `foodUnit`, a nullable enum of `piece`, `tsp` and `ml`, and `pieceName`, a nullable string.
- **`parseItem`:** an absent `foodUnit` or `pieceName` is read as null, so older responses still parse. A `pieceName` that fails `pieceNameFrom` is dropped.
- **Exact fractions:** `export function snapFraction(q: number): number` returns the exact ¼ ⅓ ½ ⅔ ¾ when `q` is within 0.02 of one of them, else `q`. It is applied to `piece` quantities at parse time.
- **Catalog line:** a family food (no seed row) with no unit ends with ` | unit: unknown`. Seed lines are unchanged.
- **Prompt (dictation):**
  - Spoken fractions are amounts: « un tiers d'œuf » → 0.33 piece; « la moitié d'une banane », « une demi banane », 半分, 1/3個 → 0.5 or 0.33 piece.
  - « elle en a mangé la moitié » stays acceptance `half`.
  - « un peu de » stays null.
  - `foodUnit` is required when the line says `unit: unknown` or the food is new; otherwise it is null. The model judges how the food is given: biscuits, crackers, bread, eggs and sausages are counted; purées, yoghurt, porridge and powders are spooned; drinks are ml.
  - `pieceName` is the English singular noun when `foodUnit` is `piece` ("biscuit"), else null.
- **Prompt (photo):** the same `foodUnit`/`pieceName` rule for a new food. A label's own unit wins.
- **Draft:**
  - A new food's choice, and a unit-less family food's choice, carry `unit: foodUnit` and `pieceName` when valid. Their amount is then asked in that unit, with no chooser.
  - A seed food's choice ignores both.
  - `toRow` copies the choice's `unit` → `MealItem.foodUnit` and `pieceName` for a non-seed food, in memory only.
- **Save:**
  - `ownFieldUpdates` learns `unit` from `row.foodUnit` for a non-seed food with no unit, even when the amount is Not sure or refused. This is a statement about the food, not the amount.
  - It learns `pieceName` when the unit is `piece`.
  - A new food is created with them; an existing unit-less family food gets them through `updateOwnFields`.

- [ ] **Step 1: Write the failing tests.**
  - The prompt text contains « un tiers d'œuf », 半分, `unit: unknown`, and the « la moitié » acceptance-versus-amount rule.
  - The schema has `foodUnit` and `pieceName`.
  - `parseItem` reads them, tolerates their absence and drops a junk noun.
  - `snapFraction(0.33)` is `1/3`, `(0.5)` is `1/2`, and `(0.4)` is `0.4`.
  - The catalog line for a unit-less family food ends with `| unit: unknown`, and a seed line has no unit suffix.
  - Draft: `{ newFoodName: 'oat biscuits', foodUnit: 'piece', pieceName: 'biscuit', quantity: 2, unit: 'piece' }` becomes a row of 2 pieces. The same with `quantity: null` asks in pieces, with no chooser.
  - A seed food with `foodUnit: 'ml'` is ignored.
  - EventModal: saving a dictated new "oat biscuits" upserts the food with `unit: 'piece'` and `pieceName: { one: 'biscuit', other: 'biscuits' }`, also when the amount is Not sure. The meal row has no `foodUnit` or `pieceName` keys.
- [ ] **Step 2:** Run the focused files. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `pnpm exec tsc -b && pnpm test`. Expected: PASS.
- [ ] **Step 5:** Commit with the message `feat(voice-meal): the model says how a new food is given and its noun; spoken fractions are amounts`.

### Task 5: Gate, review table, review, ship

- [ ] **Step 1:** Run `pnpm exec tsc -b && pnpm test && pnpm run build`. Expected: all green.
- [ ] **Step 2:** Generate the seed unit review table. List all 299 rows by group, with id, name, unit, piece weight and noun. It goes in the PR body inside `<details>`.
- [ ] **Step 3:** Get a whole-branch review against the spec, its Addendum and this plan's Review Focus. Fix what it confirms, then re-run Step 1.
- [ ] **Step 4:** Commit the plan and the spec addendum (`docs(meal-amounts): PR B plan, photo addendum`), push, and open a PR against `main`. The body states:
  - every seed food now has a unit, and three more foods are counted, with sources;
  - photos estimate counted foods again, now in pieces (the parent's decision);
  - dictation understands a new food's unit and noun, and spoken fractions;
  - bolo, senbei, chikuwa and French bread stay spooned, because no citable weight was found;
  - the model's behaviour was not measured live.
  
  The body ends with the attribution line.
- [ ] **Step 5:** Wait for CI. When it is green, squash-merge and delete the remote branch (merge when green), then report.
