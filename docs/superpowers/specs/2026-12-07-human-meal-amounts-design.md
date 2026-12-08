# Human meal amounts: design

## Why

Seen in production on 2026-12-07:

- **An egg is asked in teaspoons.** A whole egg logged from a dictation came back as "how much? ½ / 1 / 2 / 3 tsp". A parent says "a third of an egg", and the Japanese guide also counts egg as a share of an egg (全卵1/3個 at 7–8 months). The app's own shopping list already counts ⅓, ½ and ⅔ of an egg per meal.
- **The family's oat biscuits only offer teaspoons.** A family food (no seed row) has no unit, so it falls back to tsp everywhere.
- **The quantity field opens the full keyboard** on the phone, and it steps by 0.5, so ⅓ cannot be entered.

The root cause is one rule from #47: **tsp is the default unit** (277 of 299 seed foods, and every family food). Whenever the app does not know a food's unit, it quietly assumes teaspoons, and "Log it" or a hand-picked food quietly records **1 tsp**, an amount nobody gave.

The parent's words: "il faut les bonnes unités de mesure pour un humain qui va entrer, pense à l'UX"; "il faut arrêter les teaspoon par défaut"; "quand il ne sait pas, il devrait poser la question, le modèle devrait réussir à comprendre ce que c'est". Asked to choose between the options, they asked for the best UX.

## Goals

1. **No blind default.** The app never records an amount the parent did not give. A food added without an amount asks "how much?" until it is answered, or until the parent taps "Not sure".
2. **Every food has a chosen unit.** Each seed food gets an explicit natural unit: `piece`, `tsp` or `ml`. Spoons stay right for purées, porridges and powders, but as a decision made for each food. A family food's unit is understood by the model from what the food is, or picked by the parent in one tap. It is then stored on the food.
3. **Amounts in the parent's words.** "⅓ egg", "2 biscuits", "1 slice", "2 tsp", "50 ml". Never "0.33 piece".
4. **One tap for the usual amount.** Chips in the food's unit, plus a field that opens the numeric keypad.
5. **The app remembers.** A food starts at the amount and unit the family last logged for it, and shows "same as last time".
6. **Pieces are weighed truthfully.** A family food counted in pieces with no piece weight asks for it once: "One biscuit weighs __ g". The answer is stored. A weight is never invented.

## Non-goals

- No tablespoon (大さじ) unit. No Japanese unit labels.
- No web search for piece weights. It was considered and deferred (see Approaches). Asking once, or reading the pack, comes first.
- No change to photo lines (`PhotoLines`): they already offer ¼ ½ ¾ 1 ×2 or 1–4 in one tap.
- No migration of past meals. A meal saved in teaspoons stays in teaspoons.
- No change to the Growth, Settings or FoodCharts number fields. Only meal quantities are in scope.

## Anti-goals: a failure even if it works

- Any path that saves an amount the parent did not give or confirm. This is the bug being fixed.
- A guessed piece weight counted as real (the project rule from #47 and #61 stands).
- Blocking a parent who does not know the amount, for example when someone else fed her. "Not sure" must always be one tap away.
- A remembered amount slipping through unseen. "Same as last time" must be visible on the row.
- Regressions in existing flows: dictation, photo lines, pack labels, the first-introduction backstop, reactions, exposure counting, nutrition charts. The one intended change in past numbers is listed under Consequences.

## Constraints

- TDD, TypeScript strict, no `any`, English UI and code (CLAUDE.md).
- The seed (`src/data/food-seed.ts`) stays the single source for a seed food's unit and piece weight. They are joined on read and never written (`withSeed`, `upsertFood`).
- Meal `items` are not validated by the Firestore rules (rules line 86). Foods are validated by `isValidFood()`, with no `hasOnly`, so new optional fields are accepted. The merge workflow deploys hosting only, not rules, and this design needs no rules change.
- Manual entry must work offline (PWA). Only dictation and photos call the model.
- Token cost stays flat. Today a dictation is about 8–9k input tokens, about 6.4k of them the 299 catalog lines. Units are therefore decided in the seed, not sent as 299 extra fields.

## Approaches

**Amount entry** (the parent picked "best UX", which is C):

- A. Numeric keypad, and counted foods default to pieces. Cheap, but ⅓ stays impossible and blind defaults remain.
- B. One-tap chips in the food's unit, plus a numeric field. The same gesture as the photo lines.
- **C. B, plus units named after the food** ("⅓ egg", "1 slice", "2 biscuits"). Picked.

**Where a food's unit comes from:**

- Model for every food on every dictation: non-deterministic, and costs tokens.
- Every unit sent on all 299 lines: about +1.2k tokens per dictation, still non-deterministic for family foods.
- **Explicit units in the seed, and the model only for a family food with no unit yet, once, then stored.** Picked: deterministic after the first time, and token-neutral.

**Piece weight of a family food** (parent accepted the recommendation):

- Model estimate with web search: zero friction. But it adds seconds of latency, a mandatory Google Search suggestions block, and a weight that can be wrong unseen. Cost is not the issue: 5,000 free grounded queries a month. Deferred.
- Model estimate without search: a guessed weight. Rejected (anti-goal).
- **Ask once, with the pack photo as a shortcut.** Picked.

## Design

### 1. Units in the data

- `SeedFood.unit` becomes **required**: `'tsp' | 'piece' | 'ml'`. `tsp` is written explicitly. A review pass over all 299 rows sets each one, with the review table in the PR, as #47 did. Already decided in conversation:
  - `piece`: egg-yolk, egg-whole-boiled, egg-white-boiled, quail-egg-boiled, banana, mikan, kiwi-green, shokupan, processed-cheese and persimmon-dried, plus the 6 already in pieces.
  - `tsp`: apple, peach and persimmon (served grated or puréed), and purées, porridges and powders.
  - `ml`: the 16 drinks.
  - A food with no sourced piece weight cannot be `piece` (rule from #47).
- `SeedFood.pieceName?: { one: string; other: string }`: the noun for a counted food ("egg"/"eggs", "yolk"/"yolks", "slice"/"slices", "portion"/"portions", "strawberry"/"strawberries"). The default is "piece"/"pieces".
- Family `Food` (no seed row) can store `unit` (now `tsp` too), `gramsPerPiece` and `pieceName`. `ownFields` must keep `unit: 'piece'` even before a weight is known.
- `Food.lastAmount?: { quantity: number; unit: FoodUnit }` is written on every family catalog doc, seed foods included (a seed food's unit stays seed-only; `lastAmount` is a separate field). *Builder's call:* **no rules change.**
  - The project has no rules tests or emulator, and adding them pulls against "minimal dependencies".
  - `isValidFood()` has no `hasOnly`, so the field is accepted.
  - It is validated on read instead, like `ownFields`: a malformed value is ignored.
  - So no rules deploy is needed.
- `FoodUnit` keeps `'g'` for weighed or photo amounts. It is not a natural unit.
- *Builder's call:* **a pack-label product saved without a unit** (#61 saved those spooned on purpose, with no unit stored) counts as a family food with no unit yet. It gets the one-tap chooser and `unit: unknown` in dictation. `fitsFood` stops refusing pieces for a label product without a piece weight, because the weight is then asked (3). Its pieces count 0 g until then, as `toGrams` already does for it. This is what fixes the reported biscuits if they were read from their pack.

### 2. Amount picker (one component, reused)

`AmountPicker`, used by the meal row and by the dictation amount question (`VoiceQuestionList`), replacing `AMOUNT_OPTIONS`:

```
Whole egg — how much?
  [ ¼ ][ ⅓ ][ ½ ][ ¾ ][ 1 ][ 2 ]   [ ____ ] egg ▾   Not sure
```

- **Chips by unit:**
  - `piece` weighing ≥ 18 g: `¼ ⅓ ½ ¾ 1 2` (egg, yolk, banana, bread, mikan, kiwi, hoshigaki);
  - `piece` lighter than 18 g, or with no weight yet: `½ 1 2 3 4 5` (strawberry, senbei, cheese portion, biscuits);
  - `tsp`: `½ 1 2 3 4 5`;
  - `ml`: `50 100 150 200`;
  - `g`: `10 20 30 50 80`.
- **Field:** `type="text"` with `inputMode="decimal"`. It accepts `,` and `.` as the decimal separator, so a French phone's "0,5" works. Anything not a positive finite number is invalid and does not change the amount. The field is not `type="number"`, because a comma there is dropped silently by some browsers.
- **Unit switch** (▾): every unit that fits the food (`fitsFood`). Switching units clears the amount: a number never carries across units.
- **Not sure:** records the row with `amountUnknown: true` (see 5).
- *Builder's call:* **Refused is a complete answer.** A refused row needs no amount: nothing was eaten, and exposure already ignores it (`isRefusedOnly`). It saves with `amountUnknown: true`, never with an invented starting amount. This replaces today's `refused` branch of `answerQuestion`, which saves `newMealItem`'s 1 tsp / 1 piece / 50 ml. The Refused button stays on dictation questions, and a row whose acceptance is Refused counts as answered for the Save block.
- `formatAmount(item, food)` is the only place amounts become text, used by the row, the question and any history view:
  - fractions within 0.01 of n/2, n/3 or n/4 print as glyphs (`⅓`, `1½`, `2¼`);
  - pieces use `pieceName` with a plural rule (`quantity > 1` → other);
  - tsp, ml and g print as `2 tsp`, `50 ml`, `30 g`.

### 3. The meal form

- **Adding a food** (picker, suggestion, "Log it"):
  - with a `lastAmount`: the row starts at it, labelled "same as last time";
  - otherwise: the row is unanswered and shows its `AmountPicker` inline, without expanding.
  - `newMealItem` no longer invents `1 tsp`.
- **A family food with no unit**, typed by hand while offline: the picker first asks `[ Pieces ][ Spoons ][ ml ]` (one tap). The choice is stored on the food at Save.
- **Save:** an unanswered row blocks Save exactly as an open dictation question does today (`Save · 2 to answer`). Tapping the blocked Save focuses the first unanswered row.
- **Pieces of a family food with no weight:** under the row, once per food, show `One biscuit weighs [ __ ] g · Read it on the pack`. The weight is stored on the food at Save (`updateFood` must accept `gramsPerPiece` for a food with no seed row). "Read it on the pack" reuses the existing pack-label reading; if attaching it to an existing food is not a small change, ship without it and say so in the PR. Skipping the weight is allowed: the row saves, and its pieces count no grams (see 5).

### 4. Dictation

- **Catalog lines:** a family food with no unit yet ends with `| unit: unknown`. Seed lines keep today's format: spooned foods say nothing. Token cost is about flat.
- **Response schema**, per item (nullable):
  - `foodUnit`: `piece`, `tsp` or `ml`, required when the food's line says `unit: unknown` or the food is new (`newFoodName`);
  - `pieceName`: the singular noun when `foodUnit` is `piece` ("biscuit").
  
  They are stored on the family food at Save and never apply to a seed food.
- **Prompt:**
  - Spoken fractions are amounts: « un tiers d'œuf » → ⅓ piece, « la moitié d'une banane », « un demi », 半分, 1/3個.
  - A counted amount of a counted food stays in pieces (existing rule).
  - « un peu de / de l' » stays vague, so it is asked.
  - The model judges how a family food is given: biscuits, crackers and eggs are counted; purées, yoghurt and porridge are spooned; drinks are ml.
- **Amount question:** asked with `AmountPicker` in the food's unit, now always known. `fitsFood` allows `piece` for a family food with no weight yet (the weight is then asked as in 3).
- **Eval:** not run live (see Delivery). The parent checks in use.

### 5. Amount unknown and nutrition

- `MealItem.amountUnknown?: true`, with `quantity: 0`, is written to the meal payload. `toGrams` returns 0 for it, and for `piece` of a food with no `gramsPerPiece` (today a custom food falls back to 30 g).
- Exposure, first tries and reactions are unchanged: a food eaten with an unknown amount is still a food eaten.
- Nutrition charts show one line when the range holds rows not counted: "3 foods without an amount or piece weight are not counted".

### 6. Remembering

- At meal save, write `lastAmount` for each food of the meal, in the same `updateFood` call as the counters (`countExposures`). Only do it when this meal is the food's latest (`stamp ≥ lastTriedAt`), so a back-dated meal never overwrites it, as `triedDates` does.
- Skip rows that are `amountUnknown`, refused, or come from photo lines (`scale`): a photo estimate is not the family's habit.
- *Builder's call:* **editing a meal updates it too.** Correcting a saved meal (egg 1 → ⅓) is the likeliest way a wrong amount gets fixed. On edit, write `lastAmount` for each food whose amount changed, when this meal is that food's latest. This is a separate `updateFood` from the counters, which are only written for newly added foods.
- *Builder's call:* **a remembered amount in another unit is ignored.** When `lastAmount.unit` is not the food's natural unit, the row asks instead. Example: a "1 tsp" of egg logged before the egg moved to pieces. Asking costs one tap; a stale unit would bring back the bug.

## Delivery

Two PRs, each test-first, reviewed, and merged when CI is green. The parent asked for push and merge without a further ask once this design is approved.

*Builder's call:* PR A carries everything the hand-entry path needs, so it fixes both reported cases on its own and never falls back to teaspoons in between.

- **PR A, entry and the reported foods:**
  - `AmountPicker`, `formatAmount`, the numeric keypad and fractions;
  - no blind default, the Save gating, Not sure, Refused as an answer, and `lastAmount`;
  - the seed's `pieceName`, and `unit: 'piece'` for the ten foods already decided (egg family, banana, mikan, kiwi, shokupan, cheese portion, hoshigaki);
  - the one-tap unit chooser for a family food with no unit, and the piece weight asked once;
  - tests reproducing the two reported cases: an egg row offers ⅓ and saves "⅓ egg"; a biscuit row with no unit asks Pieces, then counts, then its weight.
- **PR B, the rest of the catalog and dictation:**
  - the review of all 299 seed rows (`unit` becomes required);
  - the model's `foodUnit` and `pieceName`, and the prompt's fractions;
  - the eval run.
- **No live eval (parent's decision, 2026-12-07).** A live run needs the parent's signed-in account and an App Check debug token, and the parent chose automated tests only, then checking in use. PR B is guarded by unit tests:
  - on the prompt text (fractions, `unit: unknown`, how a family food is given);
  - on the response schema and its parsing (`foodUnit`, `pieceName`);
  - on the draft logic that stores the unit.

  The PR body says the model's behaviour was not measured live.

## Consequences

- **Past meals of family foods logged in pieces drop from nutrition** until their piece weight is entered. Today they count 30 g a piece, which is 5× too much for a 6 g biscuit. Once the weight is entered, all past meals are corrected on read, because nutrition is computed when read. The PR body must say this.
- Seed foods switched to pieces change only new rows. Old rows keep their unit and their grams.
- No Firestore rules change, so there is nothing to deploy besides hosting.

## Left to the builder

- Component structure and styling, consistent with `PhotoLines` and `SegmentedControl`.
- The exact plural rule for irregular nouns (only the seed's own `pieceName` values need to be right).
- How the field displays a chip value (a decimal or empty with the chip highlighted), as long as the row's summary uses `formatAmount`.
- Whether `lastAmount` is skipped for refused rows or kept: default skip.

## Addendum, 2026-12-08 (after PR A shipped)

- **Photos estimate counted foods automatically (parent's decision).** PR A moved ten foods to pieces, and `lonePortion` asks every food with a unit, so a photographed egg or banana became a question. The parent: « non ça doit être auto ».
  - A lone counted food (unit `piece`, with a piece weight) gets its stage portion converted to pieces, as an estimated photo line: "≈⅓ egg, a portion at her stage".
  - Rounding: pieces of 18 g or more snap to ¼ ⅓ ½ ¾ 1, then whole numbers. Lighter pieces round to a whole number, at least 1.
  - Unchanged: drinks (`ml`) stay asked. The pinch, dense (> 250 kcal), daily-ceiling and first-introduction rules still ask.
- **More counted seed foods, on sourced weights only:**
  - roll bread: 30 g a roll (カロリーSlism 101034, 「バターロール1個「30g」」);
  - wiener sausage: 18 g a sausage (カロリーSlism 111186, 「18g(1本)」);
  - kamaboko: 9 g a slice (カロリーSlism 110379, 「1切れ分（9g）」).
  
  Tamago bolo, senbei, chikuwa and French bread stay spooned. The weights found for them were contradictory or generic, and a guessed weight is never counted.
