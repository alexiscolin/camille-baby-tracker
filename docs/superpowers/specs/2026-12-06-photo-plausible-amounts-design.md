# Photo meals arrive with plausible amounts, one tap to correct — design

Supersedes the amount part of `2026-12-06-photo-amount-questions-design.md`: its one-tap amount card
stays, as the fallback for whatever cannot be estimated honestly, and for dictation.

## Intent

The parent photographs what the baby ate. As much as possible is filled in for them: each thing eaten
arrives with an amount that was read when it is written somewhere, else estimated plausibly, and Save
confirms it all. Correcting is one tap on the thing eaten — a pouch, a senbei, a food — never on one of
a pouch's ingredients: « it is the whole product that is ×2, its ingredients included ». The app does
the proportions, never the parent. Today every photo food lands at 1 tsp, which is absurd.

## Goals

- One line per thing eaten, its amount pre-selected, a row of chips to rescale it, Save confirms.
- Read before estimating: a written note, then % printed on the pack, then the pack's net weight;
  only what is printed nowhere is estimated, and an estimate is marked « ≈ ».
- Example meal (pouch, new iron-fortified senbei, kabocha from a recipe, first egg yolk): 4 taps
  (Add senbei, the yolk, its amount, Save), not 9.

## Non-goals

- Nutrition from a pouch's own table (it prints energy, protein, fat, carbs and salt, no iron or
  vitamins: weighed ingredients give the charts more).
- Saving the pack grouping with the meal: a saved pouch reads back as its gram rows.
- Estimates for dictation: a spoken amount beats an invented one; dictation keeps its cards.
- The « given + eaten » two-row card (rejected by the parent).

## Anti-goals

- A first allergen introduction filled without an explicit tap, food or dose: a wrong one records a
  false first exposure. Never estimated.
- A new product created without the parent seeing its label card (Add stays a tap).
- An estimate wrong by an order of magnitude: a label product is never sized from a stage portion
  (an 80 g grain portion of a fortified cracker would count about 16 mg of iron).

## Approaches

- **Chosen — estimate what she cannot know, pre-select it, Save confirms.** Lines with chips; food
  questions unchanged; the amount card as fallback.
- One card per food with « Confirm all »: one more tap, and still per ingredient for a pouch. Dropped.
- The amount card for every food (this branch before this design): a pouch costs one tap per
  ingredient, which the parent rejected. Never released alone.

## What the parent sees

```
How much did she eat?   ≈ estimated · tap to correct · Save confirms
┌ まるごと果実 りんごバナナにんじん · 70 g                Remove ┐
│ Apple ≈35 g · Banana ≈23 g · Carrot ≈12 g                     │
│ [¼] [½] [¾] [■ 1] [×2] [Refused]                              │
└───────────────────────────────────────────────────────────────┘
┌ Kabocha · ≈30 g, a portion at her stage               Remove ┐
│ [¼] [½] [¾] [■ 1] [×2] [Refused]                              │
└───────────────────────────────────────────────────────────────┘
? « 鉄分りんごせんべい » — not in your list   [Add “Rice cracker, apple, iron-fortified”]  (+ label card)
? « 卵黄 » — which one?   [Egg yolk, boiled] [Something else: add “Egg yolk”]
```
After Add: `Rice cracker, apple, iron-fortified · ≈1 bag  [1] [■ 2] [3] [4] pieces [Refused]`.
After the yolk: the amount card, nothing pre-selected (a first exposure's dose is never estimated).

- A chip rescales the whole line: every ingredient of a pouch moves together. Rows save acceptance
  `all`; Refused saves the line at ×1 with acceptance `refused`.
- Remove takes the whole line out.
- Food questions block Save as today; lines are rows and never block it.

## Amount rules, in priority order

1. **A written note** on the photos of what she ate: taken as is, no « ≈ » (today's ready row).
2. **A pouch, jar, cup or ready meal split into ingredients** (`pack` set on its foods):
   - **One container's grams** from `packContent`: 「70g」 → 70; 「15g×8個」 → one unit of 15 g, and the
     chips count units [1] [2] [3] [4] instead of fractions; ml counts as g.
   - **Plausibility guard**: the stage meal is the sum, over the guide slots its ingredients fall in
     (grain, veg/fruit, protein), of the largest `servingGrams` in each slot. A container weight is used
     only within ⅓× to 5× of it (below: a dry product; above: a family pack). Otherwise, or when no
     weight is readable, the container counts as the stage meal and the line says « weight not on the
     photos ».
   - **Shares**: a printed % wins. Foods without one split what is left by rank weights n…1 (a
     Japanese list is by weight, most first). Printed % summing over 100, or leaving nothing for the
     unprinted foods, are ignored. All printed and under 100: kept as printed. No % at all: n…1,
     normalised (3 : 2 : 1 → 35 / 23 / 12 g for 70 g). Grams rounded to the gram, at least 1.
3. **A label product counted in pieces** (a new product, after Add): one bag, `piecesPerPack` pieces
   (「40g(2枚×12袋)」 or the basis 「1袋(3.4g・2枚)あたり」 → 2). Chips: pieces 1–4. Without a pieces-per-bag
   count it gets the amount card.
4. **A lone spoon food** (not from a pack, not a label product): `servingGrams(food, stage)`, split
   equally among the lone estimated foods of the same guide slot in the meal, saved in g.
5. **Everything else gets the amount card**, nothing pre-selected:
   - a first allergen introduction (always, rules 2–4 included: that food leaves its pack line and is
     asked on its own);
   - drinks (unit ml) and catalog foods counted in pieces;
   - pinch foods (`gramsPerTsp` ≤ 3: bread, shirasu, dried fruit, ハイハイン), seasonings, fats, other;
   - foods over 250 kcal per 100 g (cheeses);
   - family foods without a seed row (no grams per teaspoon, no group portion);
   - no birth date set (no stage).

## Data

- **Photo response, per item** (photo schema only, through `mealItemsSchema`'s `extra`):
  - `pack` (string, nullable): for each food read from a prepared baby food split into ingredients, that
    product's name as printed on its front, the same text on each of its foods; null for a food sold
    alone, a product taken whole, a recipe or a note.
  - `packContent` (string, nullable): its 内容量 as printed, the same on each of its foods; null when not
    visible, and for a product mixed with water or milk before eating.
  - `share` (number, nullable): the % printed beside this food in that product's ingredient list
    (りんご(40%) → 40); never 果汁100%, a % of daily value or a nutrition value.
  - One live request with the new schema comes first: if Gemini refuses it (« too many states »),
    `share` is dropped first.
- **Parse guard**: a bad value becomes null, never fatal; `share` in (0, 100]; strings capped.
- **`product-label.ts`**: `packGrams(content)` → `{ grams, units: boolean } | null`;
  `ProductLabel.piecesPerPack: number | null` from the content's per-bag count or the basis's pieces.
- **`MealItem.scale`** (in memory only, like `product`; the Save whitelist drops it):
  `{ one: number; steps: 'fraction' | 'count'; estimated: boolean; pack?: { key: string; name: string; grams: number; guessed: boolean } }`,
  `quantity = one × factor`. The pack key is `nameKey(pack)`.
- **`VoiceQuestion.scale` / `FoodChoice.scale`**: what a food question's row becomes once picked — a pack
  ingredient joins its line at the line's current factor; a lone food takes its portion when its pick
  qualifies, else the amount card.
- **`CatalogEntry`** gains `group`, `gramsPerTsp` and `energyKcal` (seed rows); **`DraftContext.stage`**,
  set for photos only, from the birth date at the meal's date.

## Interplay

- **Duplicates**: a pack ingredient's settled key is `${packKey}|${foodId}`, in the draft and in
  EventModal's answer merge: a pouch's carrot beside a carrot already in the meal is its own row, so
  nutrients add up. Two photos of one pouch stay one line (the parent taps ×2 for two pouches).
- **Capacity** (12, enforced by the Firestore rules): a pack is admitted whole or not at all; the
  overflow hint names it.
- **Eaten stat**: rows save `all` or `refused`, so the stat counts them.
- **Edit panel**: unchanged for hand-typed and dictated rows; photo lines do not use it.

## Risks

1. A wrong pack weight (freeze-dried, family pack, another product's 内容量) is the only
   order-of-magnitude risk: the prompt's null rule, the ⅓–5× guard and reading one unit of 「Xg×N」.
2. The model fails to link an ingredient to its pack: names grouped by `nameKey`; an unlinked
   ingredient becomes its own lone line, visible, never dropped.
3. A quick Save turns estimates into data that nothing later tells apart from a measure.

## Release

The pack line, lone-food portions and the bag rule ship together with the amount card and the review
fixes already on this branch, after a live schema check and an eval on the parent's real pouches.
