# Human Meal Amounts (PR A) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A meal amount is never invented. Each row asks "how much?" in the food's own unit, with one-tap chips, fractions, a numeric keypad and a remembered last amount. Eggs are counted in eggs, and a family food with no unit asks how it is given, then its piece weight, once.

**Architecture:**
- The amount logic is pure and lives in `src/utils`:
  - formatting and parsing (`amount-format.ts`);
  - the starting amount (`natural-unit.ts`);
  - the remembered amount (`last-amount.ts`);
  - the family food's own unit and weight (`family-food-units.ts`).
- One presentational component, `AmountPicker`, is used by the meal rows (`MealFields`) and by the dictation amount question (`VoiceQuestionList`).
- `EventModal` gates Save on unanswered rows, writes `amountUnknown`, and writes the family food's own fields and `lastAmount` to Firestore.

**Tech Stack:** React 19, TypeScript strict, Vitest + Testing Library, Firebase Firestore, pnpm.

**Spec:** `docs/superpowers/specs/2026-12-07-human-meal-amounts-design.md`. Read it first; this plan covers its "PR A".

## Global Constraints

- TDD: every task starts with a failing test. TypeScript strict, no `any`, named exports, English UI copy and code (CLAUDE.md).
- Run tests with `pnpm vitest run <path>`. The full gate is `pnpm test`, `pnpm exec tsc --noEmit` and `pnpm run build`.
- The seed is the single source of a seed food's `unit`, `gramsPerPiece` and `pieceName`. They are joined on read and never written to Firestore for a seed id (`upsertFood` strips them).
- No Firestore rules change. A new food field is accepted, because `isValidFood()` has no `hasOnly`. It is validated on read.
- In-memory `MealItem` fields (`amountOpen`, `unitOpen`, `remembered`, `pieceGrams`, `scale`, `product`) are never written to the meal. `prepareMeal` builds the payload field by field, and only `amountUnknown` is added there.
- Piece weight bounds: `MIN_PIECE_GRAMS` and `MAX_PIECE_GRAMS` from `src/utils/product-label.ts`.
- Chips:
  - `piece` weighing ≥ 18 g: `¼ ⅓ ½ ¾ 1 2`;
  - other `piece` (lighter than 18 g, or no weight yet): `½ 1 2 3 4 5`;
  - `tsp`: `½ 1 2 3 4 5`;
  - `ml`: `50 100 150 200`;
  - `g`: `10 20 30 50 80`.
- Commit after each task on branch `fix/quantity-numeric-keypad`, ending each message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **French decimal comma, half-typed numbers:** "0,5", "0," and "1." in the field. Typing must never reset the field or record a wrong amount. "0," records nothing, and the text stays as typed. Pinned in Task 4.
2. **Editing an old meal saved before this change:** a stored `{ egg-whole-boiled, 1, tsp }` must show "1 tsp", stay answered, and leave Save enabled. It must never reopen as unanswered because eggs are now pieces. Pinned in Task 7.
3. **Float fractions:** ⅓ is stored as `0.333…`. It must print as ⅓, highlight the ⅓ chip when remembered, and compare equal to the value stored in `lastAmount`. Pinned in Tasks 1 and 3.
4. **Removing a row while another row's picker is open:** the remaining row must not inherit the removed row's half-typed text. Pinned in Task 5.
5. **Photo line rows (`scale`):** they never show an `AmountPicker`, never block Save, and are never remembered. Pinned in Tasks 3 and 7.

---

### Task 1: Amount formatting, parsing and chips

**Files:**
- Create: `src/utils/amount-format.ts`, `src/utils/amount-format.test.ts`
- Modify: `src/types/food.ts`: add `PieceName`, plus the `MealItem` fields `amountUnknown?: true`, `amountOpen?: true`, `unitOpen?: true`, `remembered?: true` and `pieceGrams?: number`, each with a one-line doc comment saying saved or in memory.

**Interfaces:**
- Produces:
  - `export interface PieceName { one: string; other: string }` (in `types/food.ts`)
  - `export function chipsFor(unit: FoodUnit, gramsPerPiece?: number): readonly number[]`
  - `export function sameQuantity(a: number, b: number): boolean`: `Math.abs(a - b) < 1e-9`
  - `export function formatQuantity(quantity: number): string`
  - `export function formatAmount(item: Pick<MealItem, 'quantity' | 'unit' | 'amountUnknown'>, pieceName?: PieceName): string`
  - `export function parseQuantity(text: string): number | null`

- [ ] **Step 1: Write the failing tests** in `amount-format.test.ts`, under `describe('amount-format')`:
  - `chipsFor('piece', 59.3)` equals `[1/4, 1/3, 1/2, 3/4, 1, 2]`. `chipsFor('piece', 17)` and `chipsFor('piece')` equal `[1/2, 1, 2, 3, 4, 5]`. `chipsFor('tsp')` equals `[1/2, 1, 2, 3, 4, 5]`, `chipsFor('ml')` `[50, 100, 150, 200]`, `chipsFor('g')` `[10, 20, 30, 50, 80]`.
  - `formatQuantity(1/3)` is `'⅓'`, `formatQuantity(0.3333)` is `'⅓'`, `formatQuantity(1.5)` is `'1½'`, `formatQuantity(2.25)` is `'2¼'`, `formatQuantity(2)` is `'2'`, `formatQuantity(0.4)` is `'0.4'`, `formatQuantity(1.25)` is `'1¼'`, `formatQuantity(12.346)` is `'12.35'`.
  - `formatAmount({ quantity: 1/3, unit: 'piece' }, { one: 'egg', other: 'eggs' })` is `'⅓ egg'`. With quantity 2 it is `'2 eggs'`. `formatAmount({ quantity: 1, unit: 'piece' })` is `'1 piece'`, and quantity 2 gives `'2 pieces'`. `{ quantity: 2, unit: 'tsp' }` gives `'2 tsp'`, `{ quantity: 50, unit: 'ml' }` `'50 ml'`, `{ quantity: 30, unit: 'g' }` `'30 g'`. `{ quantity: 0, unit: 'tsp', amountUnknown: true }` gives `'amount not recorded'`.
  - `parseQuantity('0,5')` and `parseQuantity('0.5')` are `0.5`. `parseQuantity(' 2 ')` is `2`. `parseQuantity(',5')` is `0.5`. `parseQuantity('')`, `'0'`, `'-1'`, `'abc'`, `'0,'`, `'1.'`, `'1e3'` and `'1/3'` are all `null`.
- [ ] **Step 2: Run** `pnpm vitest run src/utils/amount-format.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** the functions:
  - `formatQuantity` prints the whole part, then a glyph when the remainder is within 0.01 of ¼, ⅓, ½, ⅔ or ¾ (a whole part of 0 is dropped). Otherwise it rounds to 2 decimals and drops trailing zeros.
  - The plural is `other` when `quantity > 1`.
  - `parseQuantity` accepts `/^\d*[.,]?\d+$/` after trimming, and requires the result to be finite and > 0.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(meal-amounts): format, parse and offer amounts in the food's own unit`.

### Task 2: Counted foods in the seed, and the piece names

**Files:**
- Modify: `src/types/food.ts`:
  - `SeedFood.pieceName?: PieceName`;
  - `Food.unit?: NaturalUnit` (was `SeedUnit`), `Food.pieceName?: PieceName` and `Food.lastAmount?: LastAmount`;
  - `export interface LastAmount { quantity: number; unit: FoodUnit; at: Timestamp }`;
  - `NaturalUnitFields = Pick<Food, 'unit' | 'gramsPerPiece' | 'pieceName'>`.
- Modify: `src/data/food-seed.ts`.
- Modify: `src/utils/natural-unit.ts`: `unitFields` also copies `pieceName` when present.
- Test: `src/data/food-seed.test.ts`, `src/utils/natural-unit.test.ts`.

**Interfaces:**
- Consumes: `PieceName` (Task 1).
- Produces: the seed rows below with `unit: 'piece'` and `pieceName`. `unitFields(seed)` returns `pieceName` too, so `withSeed` joins it into the catalog's `Food`.

| id | pieceName |
|---|---|
| egg-whole-boiled | egg / eggs |
| egg-yolk | yolk / yolks |
| egg-white-boiled | egg white / egg whites |
| quail-egg-boiled | quail egg / quail eggs |
| banana | banana / bananas |
| mikan | mikan / mikans |
| kiwi-green | kiwi / kiwis |
| shokupan | slice / slices |
| processed-cheese | portion / portions |
| persimmon-dried | hoshigaki / hoshigaki |
| cherry-tomato | tomato / tomatoes |
| strawberry | strawberry / strawberries |
| blueberry | blueberry / blueberries |
| prune-dried | prune / prunes |
| yasai-haihain | senbei / senbei |
| fig-dried | fig / figs |

The first 10 rows switch to `unit: 'piece'`. The last 6 are already in pieces and only gain a `pieceName`.

- [ ] **Step 1: Write the failing tests:**
  - In `food-seed.test.ts`:
    - `it('should name the piece of every counted food')`: every row with `unit: 'piece'` has `gramsPerPiece` and a non-empty `pieceName.one` and `pieceName.other`;
    - `it('should name pieces only for counted foods')`: no row without `unit: 'piece'` has a `pieceName`;
    - `it('should count every egg in eggs')`: the four egg ids above have `unit: 'piece'`.
  - In `natural-unit.test.ts`: `unitFields({ unit: 'piece', gramsPerPiece: 59.3, pieceName: { one: 'egg', other: 'eggs' } })` returns all three. `unitFields({})` returns `{}`.
- [ ] **Step 2: Run** `pnpm vitest run src/data/food-seed.test.ts src/utils/natural-unit.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement:** edit the 16 seed rows per the table, and the types and `unitFields`. Run `pnpm exec tsc --noEmit`. Fix only type errors caused by `Food.unit` widening to `NaturalUnit`; a family food can now hold `'tsp'`.
- [ ] **Step 4: Run** the full suite, `pnpm test`. Expected: PASS, except tests that assert today's behaviour for these 10 foods. The likely ones are in `photo-amounts.test.ts`, `voice-meal-draft.test.ts` and `food-search.test.ts`. A counted food is now asked in pieces rather than estimated in grams. Update each such assertion to the counted behaviour, and keep a test named `it('should ask a lone banana in pieces, never estimate it in grams')` in `photo-amounts.test.ts`.
- [ ] **Step 5: Commit**: `feat(foods): count eggs, bananas, mikan, kiwi, bread, cheese portions and hoshigaki in their own pieces`.

### Task 3: The starting amount, the remembered amount and pieces that fit

**Files:**
- Create: `src/utils/last-amount.ts`, `src/utils/last-amount.test.ts`
- Modify: `src/utils/natural-unit.ts`, `src/utils/natural-unit.test.ts`
- Modify: `src/utils/meal-nutrition.ts`, `src/utils/meal-nutrition.test.ts`
- Modify: `src/utils/voice-meal-amount.ts` (`fitsFood`) and its tests
- Modify the callers of `newMealItem`:
  - `src/components/FoodTagInput.tsx`, which passes `foods.find((f) => f.id === suggestion.id)?.lastAmount`;
  - `src/pages/FoodPage.tsx`, where `logFood` passes `foodById.get(seed.id)?.lastAmount`.

**Interfaces:**
- Consumes: `LastAmount`, `sameQuantity`.
- Produces:
  - `export function isLastAmount(value: unknown): value is LastAmount`: quantity finite, > 0 and ≤ 300; unit in `'tsp' | 'g' | 'ml' | 'piece'`; `at` has a `toMillis` function.
  - `export function rememberedAmounts(rows: MealItem[], catalog: Map<string, Food>, stamp: Timestamp): Map<string, LastAmount>`
  - `export function naturalUnit(food: { id: string; unit?: NaturalUnit }): NaturalUnit | null`: the food's unit; else `'tsp'` for a seed id; else `null`.
  - `export function newMealItem(food: { id: string; name: string; unit?: NaturalUnit }, last?: unknown): MealItem`
  - `export function isUnanswered(item: MealItem): boolean`: `(item.amountOpen === true || item.unitOpen === true) && item.acceptance !== 'refused'`
  - `export function piecesFit(foodId: string, food: { unit?: NaturalUnit; gramsPerPiece?: number } | undefined): boolean`, which replaces `canCountPieces`. A seed id needs the seed's `gramsPerPiece`; any other food fits unless its unit is `ml`.

- [ ] **Step 1: Write the failing tests:**
  - `natural-unit.test.ts`:
    - `newMealItem(egg)`, with egg `{ id: 'egg-whole-boiled', name, unit: 'piece' }` and no last amount, gives `{ quantity: 0, unit: 'piece', amountOpen: true }` and no `remembered`.
    - With last `{ quantity: 1/3, unit: 'piece', at }`, the quantity is ⅓ and `remembered` is `true`.
    - With last `{ quantity: 1, unit: 'tsp', at }`, the row is open in pieces: a remembered unit that is not the natural unit is ignored.
    - With a malformed last (`{ quantity: 'x' }`), the row is open.
    - `newMealItem({ id: 'kabocha', name })` is open in `tsp`.
    - `newMealItem({ id: 'oat-biscuits', name })` has `unitOpen: true` and `amountOpen: true`.
    - `isUnanswered` is false for a refused open row and true for an open row.
  - `last-amount.test.ts`:
    - It remembers the first eligible row per food, with `at: stamp`.
    - It skips rows that are `amountUnknown`, refused or `scale` (photo).
    - It skips a food whose stored `lastAmount.at` is later than `stamp`, and a food whose stored amount is the same (`sameQuantity`, same unit).
    - It remembers when the stored `lastAmount` is malformed.
  - `meal-nutrition.test.ts`:
    - `toGrams` is 0 for `{ quantity: 0, unit: 'tsp', amountUnknown: true }`.
    - `toGrams({ quantity: 2, unit: 'piece' }, customFoodWithoutWeight)` is 0, no longer 60.
    - `toGrams({ quantity: 2, unit: 'piece' }, undefined)` is 0.
    - `piecesFit('raisin', seedWithoutWeight)` is false; `piecesFit('oat-biscuits', undefined)` is true; `piecesFit('oat-biscuits', { unit: 'ml' })` is false; `piecesFit('label-product', { })` is true.
  - `voice-meal-amount.test.ts`: `fitsFood('piece', { fromLabel: true })` is now `true`; `fitsFood('piece', { seed: true })` stays `false`.
- [ ] **Step 2: Run** `pnpm vitest run src/utils/natural-unit.test.ts src/utils/last-amount.test.ts src/utils/meal-nutrition.test.ts src/utils/voice-meal-amount.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the interfaces above:
  - delete `DEFAULT_GRAMS_PER_PIECE` and `canCountPieces`;
  - in `fitsFood`, drop `food.fromLabel` from the piece refusal;
  - update the two callers of `newMealItem` and the existing tests that assumed `1 tsp`, `1 piece` or `50 ml` as a starting amount.
- [ ] **Step 4: Run** `pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(meal-amounts): start a food at the family's last amount or ask, never at 1 tsp`.

### Task 4: AmountPicker

**Files:**
- Create: `src/components/AmountPicker.tsx`, `src/components/AmountPicker.module.css`, `src/components/AmountPicker.test.tsx`

**Interfaces:**
- Consumes: `chipsFor`, `formatQuantity`, `parseQuantity`, `sameQuantity`, `PieceName`.
- Produces:
  ```ts
  export interface AmountPickerProps {
    name: string;                 // the food, for the group's accessible name: `${name} amount`
    unit: FoodUnit | null;        // null: ask how it is given first
    quantity: number | null;      // null: nothing chosen yet
    units: readonly FoodUnit[];   // units offered in the switch; one unit: no switch shown
    gramsPerPiece?: number;
    pieceName?: PieceName;
    onAmount: (quantity: number) => void;
    onUnit: (unit: FoodUnit) => void;
    onNotSure?: () => void;       // absent: no Not sure button
  }
  export function AmountPicker(props: AmountPickerProps): JSX.Element
  ```
- The unit chooser, shown when `unit === null`, offers three buttons:
  - `Pieces`, which calls `onUnit('piece')`;
  - `Spoons`, which calls `onUnit('tsp')`;
  - `Drink (ml)`, which calls `onUnit('ml')`.
- The unit switch is a native `<select aria-label="Unit">`. Its options are labelled `tsp`, `g`, `ml` and `pieceName?.other ?? 'pieces'`.
- The field is `<input type="text" inputMode="decimal" aria-label="Amount">`. It keeps its own text state, and calls `onAmount` only when `parseQuantity` returns a number. Its text resets when `unit` changes.
- Chips are `<button aria-pressed>`, labelled with `formatQuantity`, and pressed when `sameQuantity` with `quantity`.

- [ ] **Step 1: Write the failing tests**, under `describe('AmountPicker')`:
  - `it('should offer egg fractions and answer a third')`: with `unit: 'piece'` and `gramsPerPiece: 59.3`, the buttons ¼ ⅓ ½ ¾ 1 2 exist; clicking ⅓ calls `onAmount` with `1/3`.
  - `it('should open the numeric keypad')`: the textbox has `inputmode="decimal"` and `type="text"`.
  - `it('should take a French decimal comma')`: typing `0,5` calls `onAmount(0.5)`.
  - `it('should keep a half-typed number without recording it')`: typing `0,` makes no call, and the field shows `0,`.
  - `it('should press the remembered chip')`: with `quantity: 1/3`, ⅓ has `aria-pressed="true"`.
  - `it('should ask how a food is given when its unit is unknown')`: with `unit: null`, clicking `Pieces` calls `onUnit('piece')`, and no chips are shown.
  - `it('should switch units from the select')`: selecting `tsp` calls `onUnit('tsp')`.
  - `it('should not show a switch for a single unit')`: with `units: ['piece']`, there is no combobox.
  - `it('should answer not sure')`: clicking `Not sure` calls `onNotSure`.
- [ ] **Step 2: Run** `pnpm vitest run src/components/AmountPicker.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** the component. Styling follows `PhotoLines.module.css` (chip row, 44 px tap targets).
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(meal-amounts): one-tap amount picker with a numeric keypad`.

### Task 5: Meal rows ask, show and remember amounts

**Files:**
- Modify: `src/components/EventModal/MealFields.tsx`, `src/components/EventModal/MealFields.test.tsx`
- Modify: `src/components/EventModal.module.css`, only for the new row states.

**Interfaces:**
- Consumes: `AmountPicker`, `formatAmount`, `isUnanswered`, `piecesFit`, `parseQuantity`, `MIN_PIECE_GRAMS`, `MAX_PIECE_GRAMS`.
- Behaviour:
  - **Row summary:** `formatAmount(item, pieceName)`, where `pieceName` is the food's `pieceName`: catalog first, then the seed row. Append `· same as last time` when `item.remembered`, and `· how much?` when `isUnanswered(item)`.
  - **Picker placement:** an unanswered row renders its `AmountPicker` inline, without expanding. An answered row keeps today's expand-to-edit panel, where `AmountPicker` replaces the quantity input and the unit `SegmentedControl`. Acceptance stays below.
  - **`units` offered:** `['tsp', 'g', 'ml', 'piece']`, with `piece` kept only when `item.unit === 'piece' || piecesFit(item.foodId, food)`.
  - **Patches:**
    - `onAmount(q)` → `{ quantity: q, amountOpen: undefined, remembered: undefined, amountUnknown: undefined }`;
    - `onUnit(u)` → `{ unit: u, quantity: 0, amountOpen: true, unitOpen: undefined, remembered: undefined }`;
    - `onNotSure()` → `{ quantity: 0, amountUnknown: true, amountOpen: undefined, remembered: undefined }`.
    
    Strip `undefined` keys so the item never holds `key: undefined`.
  - **Weight, once:** when `item.unit === 'piece'` and the food is not a seed id, and no weight is known (neither the catalog food's `gramsPerPiece` nor `item.product?.gramsPerPiece`), show a text field labelled `One piece weighs (g)`. It is `inputMode="decimal"`. A value `parseQuantity` accepts within `[MIN_PIECE_GRAMS, MAX_PIECE_GRAMS]` patches `pieceGrams`. The field is optional and never blocks Save.
  - **Keys:** each row's key includes `foodId` and index, as today. The picker's text state lives inside the keyed row.

- [ ] **Step 1: Write the failing tests** in `MealFields.test.tsx`; replace the two tests that type into the old spinbutton:
  - `it('should ask an egg in eggs and save a third')`: items `[{ foodId: 'egg-whole-boiled', name: 'Whole egg', quantity: 0, unit: 'piece', amountOpen: true }]`, and `foods` holds the egg joined with seed fields. The row shows `how much?` and chips. Clicking ⅓ calls `onItemsChange` with `[{ foodId: 'egg-whole-boiled', name: 'Whole egg', quantity: 1/3, unit: 'piece' }]` (no `amountOpen` key).
  - `it('should ask how a hand-typed food is given, then count it, then its weight')`: an `oat-biscuits` row with `unitOpen` and `amountOpen`. Clicking `Pieces` calls `onItemsChange` with `unit: 'piece'`, `amountOpen: true` and no `unitOpen`. Rerendered with that, chips ½ 1 2 3 4 5 show, plus the `One piece weighs (g)` field. Typing `6` patches `pieceGrams: 6`.
  - `it('should show a remembered amount as same as last time')`: a row with `remembered: true`, `quantity: 1/3`, `unit: 'piece'` shows `⅓ egg · same as last time`.
  - `it('should show an old teaspoon egg as it was saved')`: `{ foodId: 'egg-whole-boiled', quantity: 1, unit: 'tsp' }` shows `1 tsp` and no `how much?`.
  - `it('should record not sure')`: clicking `Not sure` patches `amountUnknown: true` and `quantity: 0`.
  - `it('should not carry half-typed text to the next row')`: two open rows; type `0,` in the first, remove the first chip; the remaining row's field is empty.
  - `it('should never ask a photo line row')`: a row with `scale` renders no `AmountPicker`.
- [ ] **Step 2: Run** `pnpm vitest run src/components/EventModal/MealFields.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** the behaviour above.
- [ ] **Step 4: Run** `pnpm vitest run src/components/EventModal/MealFields.test.tsx src/components/FoodTagInput.test.tsx`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(meal-entry): rows ask how much in the food's unit, remember it, and weigh a family piece once`.

### Task 6: Dictation questions use the picker; Refused and Not sure invent nothing

**Files:**
- Modify: `src/types/voice-meal.ts`. `VoiceAnswer` gains `{ type: 'unknown' }`, and the `amount` variant becomes `{ type: 'amount'; quantity: number; unit?: FoodUnit }`.
- Modify: `src/utils/voice-meal-questions.ts` and its tests.
- Modify: `src/components/VoiceQuestionList.tsx` and its tests.

**Interfaces:**
- Consumes: `AmountPicker`, `chipsFor`.
- Produces:
  - **`ASKED_UNITS`:** `export const ASKED_UNITS = ['tsp', 'ml', 'piece'] as const`, which replaces `AMOUNT_OPTIONS`; `AmountUnit = (typeof ASKED_UNITS)[number]`, and `isAmountUnit` checks membership.
  - **`amountUnit(q): AmountUnit | null`:** `q.unit` when askable; else `'tsp'` when `q.food?.seed`; else `null`.
  - **`answerQuestion`:**
    - `amount` → a row in `a.unit ?? amountUnit(q)`; a null unit is an error the picker prevents, so return `{ next: q }`;
    - `refused` → `{ foodId, name, quantity: 0, unit: amountUnit(q) ?? 'tsp', acceptance: 'refused', amountUnknown: true }`;
    - `unknown` → the same row without `acceptance`.
  - **The question renders `AmountPicker`** with:
    - `units: [unit]` when the unit is known, and `unit: null` (the chooser) when it is not;
    - the chooser's pick held in local state, then `onAmount` → `{ type: 'amount', quantity, unit }`;
    - `onNotSure` → `{ type: 'unknown' }`;
    - the existing Refused and Remove buttons kept.

- [ ] **Step 1: Write the failing tests:**
  - `voice-meal-questions.test.ts`:
    - `it('should save a refused food with no invented amount')`: the done row has `amountUnknown: true` and `quantity: 0`.
    - `it('should save not sure as eaten with no amount')`: `{ type: 'unknown' }` gives `amountUnknown: true` and no `acceptance`.
    - `it('should ask a family food with no unit how it is given')`: `amountUnit` is `null` for `food: { foodId: 'oat-biscuits', name, label }`.
    - `it('should answer in the unit chosen')`: `{ type: 'amount', quantity: 2, unit: 'piece' }` gives a `piece` row.
  - `VoiceQuestionList.test.tsx`:
    - `it('should ask an egg in egg fractions')`: a question with `food: { foodId: 'egg-whole-boiled', unit: 'piece', gramsPerPiece: 59.3, seed: true, … }` and `amountOpen` shows ⅓; clicking it calls `onAnswer` with `{ type: 'amount', quantity: 1/3, unit: 'piece' }`.
    - `it('should offer pieces for the oat biscuits')`: no unit, so `Pieces`, then chip `2`, sends `{ type: 'amount', quantity: 2, unit: 'piece' }`.
    - Replace the tests asserting `½ tsp`, `1 tsp`, `2 tsp` and `3 tsp` labels.
- [ ] **Step 2: Run** `pnpm vitest run src/utils/voice-meal-questions.test.ts src/components/VoiceQuestionList.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** Use `grep -rn "AMOUNT_OPTIONS\|amountUnit\|isAmountUnit" src` and update every caller.
- [ ] **Step 4: Run** `pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(voice-meal): ask amounts in the food's unit; refused and not sure record no amount`.

### Task 7: Save: gate, payload, the family food's own unit and weight, remembered amounts

**Files:**
- Create: `src/utils/family-food-units.ts`, `src/utils/family-food-units.test.ts`
- Modify:
  - `src/services/food-catalog.ts` and its tests (`ownFields`, new `updateOwnFields`);
  - `src/components/EventModal.tsx` and `src/components/EventModal.test.tsx`.

**Interfaces:**
- Consumes: `isUnanswered`, `rememberedAmounts`, `naturalUnit`, `NaturalUnit`.
- Produces:
  - **`ownFieldUpdates`:** `export function ownFieldUpdates(rows: MealItem[], catalog: Map<string, Food>): Map<string, { unit?: NaturalUnit; gramsPerPiece?: number }>`. It covers non-seed foods only. It sets `unit` when the food has none and the row's unit is `tsp`, `piece` or `ml`. It sets `gramsPerPiece` from `row.pieceGrams` when the food has none. The first row of a food wins.
  - **`updateOwnFields`:** `export function updateOwnFields(familyId: string, foodId: string, fields: { unit?: NaturalUnit; gramsPerPiece?: number }): Promise<void>`. It resolves without writing for a seed id and for empty fields.
  - **`ownFields` (food-catalog):** keeps `unit` when it is `'tsp'`, `'piece'` (with or without a weight) or `'ml'`, and keeps `gramsPerPiece` when it is in bounds.
  - **`EventModal` changes:**
    - `openAmounts = items.filter(isUnanswered).length`, added to `openQuestions` in `saveBlocked`, in the disabled condition and in the label (`Save · N to answer`);
    - Save stays disabled while blocked, like open questions today. This drops the design's "focus the first unanswered row", because a disabled button takes no tap; the unanswered rows already show `how much?` inline;
    - `prepareMeal` refuses with `setError('Say how much of each food first')` while any row is unanswered;
    - the payload writes `quantity: 0` and `amountUnknown: true` for a row with `amountUnknown` or `amountOpen` (refused);
    - a new non-seed food is created with its own fields from `ownFieldUpdates`;
    - after the counters, in both the create and edit paths, it calls `updateOwnFields` for existing non-seed foods, then `updateFood(familyId, id, { lastAmount })` for each entry of `rememberedAmounts(items, prepared.catalog, prepared.stamp)`, where `items` still carry `scale`.

- [ ] **Step 1: Write the failing tests:**
  - `family-food-units.test.ts`:
    - A hand-typed food row in `piece` with `pieceGrams: 6` and no catalog food gives `{ unit: 'piece', gramsPerPiece: 6 }`.
    - A seed id gives nothing.
    - A family food that already has a unit and weight gives nothing.
    - A `g` row gives no unit.
  - `food-catalog.test.ts`:
    - `it('should keep a family food counted in pieces before its weight is known')`.
    - `it('should keep a family food that is spooned')`.
    - `updateOwnFields` makes no `updateDoc` call for `'egg-whole-boiled'`.
  - `EventModal.test.tsx`:
    - `it('should block Save while a food has no amount')`: the label reads `Save · 1 to answer`, and the button is disabled.
    - `it('should save a refused food with no amount')`: the payload item has `quantity: 0` and `amountUnknown: true`.
    - `it('should remember the amount given')`: `mockUpdateFood` is called with `('fam', 'egg-whole-boiled', { lastAmount: { quantity: 1/3, unit: 'piece', at: expect.anything() } })`.
    - `it('should store the oat biscuits in pieces with their weight')`: `mockUpsertFood` receives the new food with `unit: 'piece'` and `gramsPerPiece: 6`.
    - `it('should keep an old teaspoon egg answered on edit')`: editing a stored `{ egg-whole-boiled, 1, tsp }` meal leaves Save enabled and saves `1 tsp` unchanged.
    - `it('should never remember a photo line amount')`.
- [ ] **Step 2: Run** `pnpm vitest run src/utils/family-food-units.test.ts src/services/food-catalog.test.ts src/components/EventModal.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(meal-save): no invented amount, family foods keep their unit and weight, amounts remembered`.

### Task 8: Charts say what they could not count

**Files:**
- Modify: `src/utils/meal-nutrition.ts` and its tests, `src/pages/FoodCharts.tsx` and `src/pages/FoodCharts.test.tsx`.

**Interfaces:**
- Produces: `export function uncountedRows(events: BabyEvent[], byId: Map<string, Food>): number`. It counts eaten rows (`isEaten`) of meal events that are `amountUnknown`, or that are `piece` while their food has no `gramsPerPiece`.
- `FoodCharts` renders `<p>` with `${n} ${n === 1 ? 'food' : 'foods'} without an amount or piece weight ${n === 1 ? 'is' : 'are'} not counted.` when `n > 0`.

- [ ] **Step 1: Write the failing tests:**
  - `uncountedRows` is 2 for a range holding an `amountUnknown` row, a 2-piece row of a weightless family food, and a refused `amountUnknown` row (the refused one is not counted).
  - `FoodCharts` shows `2 foods without an amount or piece weight are not counted.`, and nothing when it is 0.
- [ ] **Step 2: Run** `pnpm vitest run src/utils/meal-nutrition.test.ts src/pages/FoodCharts.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(charts): say how many foods were not counted for lack of an amount or weight`.

### Task 9: Gate, review, ship

- [ ] **Step 1:** Run `pnpm test && pnpm exec tsc --noEmit && pnpm run build`. Expected: all green, and the build succeeds.
- [ ] **Step 2:** Get a whole-branch review (superpowers:requesting-code-review) against the spec and this plan's Review Focus. Fix what it confirms, and re-run Step 1.
- [ ] **Step 3:** Commit the spec and this plan (`docs(meal-amounts): design and plan`), push the branch, and open a PR against `main`. The body must include:
  - what changed, and the reported cases fixed (egg in eggs, oat biscuits in pieces, numeric keypad);
  - the consequence that past family-food piece rows without a weight drop from nutrition until their weight is entered;
  - that the photo flow now asks counted foods instead of estimating grams;
  - that the "Read it on the pack" shortcut is not in this PR;
  - that the model's behaviour was not measured live.
  
  End the body with the attribution line.
- [ ] **Step 4:** Wait for CI. When it is green, squash-merge and delete the branch (memory: merge when green). Report what shipped.
