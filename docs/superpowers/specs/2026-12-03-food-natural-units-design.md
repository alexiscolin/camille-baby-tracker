# Natural units for catalog foods: design

## Why

Seen in production on 2026-12-03:

- **A senbei is asked in teaspoons.** A dictated senbei came back as an amount in teaspoons. Today every food defaults to teaspoons:
  - "Log it" and a hand-picked food start at 1 tsp;
  - a vague amount offers ½ / 1 / 2 / 3 tsp;
  - the model is never told that a senbei is counted.
- **Every piece weighs 30 g.** `toGrams` counts each piece as 30 g whatever the food. One baby senbei (Haihain, about 1.75 g) logged as "1 piece" counts as 30 g, so its iron (20 mg per 100 g) comes out about 17 times too high. That skews the iron outlook and every nutrition chart.
- **The right senbei could not be picked.** « senbei » made the model pick the adult Shoyu senbei (soy, wheat). The first-introduction backstop asked for confirmation as designed, but its choices did not include the family's baby senbei. The parent could only Remove or add a duplicate.

## Goals

1. **A natural unit for every seed food.** Each food is counted in `piece`, measured in `ml`, or spooned in `tsp`. `tsp` is the default and is left out of the data.
2. **A real piece weight for countable foods.** Every seed food a parent may count gets `gramsPerPiece`: the edible weight of one piece as it is usually given or sold. Examples: one senbei, one tamago bolo, one strawberry, one slice of bread, one egg, one quail egg, one sausage, one cheese portion, one prune. A food can have `gramsPerPiece` while its natural unit stays `tsp`; « une banane » is still a count.
3. **Grams from the real weight.** `toGrams` uses the food's `gramsPerPiece`. The 30 g fallback stays only for foods without one, which means custom foods.
4. **A default amount in the natural unit.** It applies when a food is added by "Log it", by picking a suggestion in the meal form, and anywhere else that today hard-codes 1 tsp:
   - tsp: 1 tsp;
   - piece: 1 piece;
   - ml: 50 ml.
5. **Dictation uses the natural unit:**
   - The catalog lines tell the model a food's unit when it is not `tsp`.
   - The prompt says that a counted amount of a counted food is in pieces (« un senbei », « deux fraises » → piece), and that a bottle or glass amount stays in ml.
   - A vague or missing amount is asked in the food's natural unit, reusing the existing options: piece 1 / 2 / 3 / 4, ml 50 / 100 / 150 / 200, tsp ½ / 1 / 2 / 3.
   - The piece ceiling is 10 pieces, or 40 for foods that weigh 2 g or less per piece (bolo, baby senbei, berries, raisins).
6. **Sibling choices.** When dictation asks which food was meant (a first-introduction, variant or unknown-food question), it also offers the other catalog foods whose name or Japanese name contains the words heard:
   - matching uses the existing `comparable` normalisation, after the leading article is stripped;
   - the family's most-used foods come first;
   - the existing cap on choices applies.

   « senbei » then offers both the baby senbei and the Shoyu senbei. The prompt also says: when the words fit several catalog foods, prefer the one this family uses, and list the others in alternatives.

## Non-goals

- No new foods and no renamed foods. That is the separate catalog PR.
- No unit inference for custom foods. They stay in tsp, with the 30 g piece fallback.
- No grams default.
- No Firestore change. `unit` and `gramsPerPiece` live in `FOOD_SEED` and are joined by id where the catalog is read. They are never written, so there is no rules change and no migration.

## Consequences

- **Past meals are recomputed.** Nutrition is computed when it is read, so meals already logged in pieces now use the real weight. That corrects history: a "1 piece" senbei drops from 30 g to about 1.75 g.
- **A ruling, with its cost if wrong.** The ml default of 50 ml costs one edit when it is wrong.

## Data rules

- **Sources.** Piece weights come from the Japanese Standard Tables of Food Composition (8th ed.) and their standard-portion (目安量) references, from manufacturer labels, or from well-established Japanese portion references, in that order of preference. Each value is justified in the review table (food id, unit, gramsPerPiece, source). The table is not stored in code.
- **What a piece is.** A piece is what a parent counts for a baby or toddler: a whole cracker, a whole berry, a slice of bread, a whole egg. It is not a cut piece of a larger food, unless that is how the food is sold (a cheese portion, a sausage).
- **When unsure.** Leave `gramsPerPiece` out rather than guess. The food then falls back to 30 g and its natural unit stays tsp.

## Rulings after review (2026-12-03)

- **The 40-piece ceiling covers pieces of 3 g or less.** The line was 2 g, but the blueberry (2.1 g) is eaten by the handful like the baby senbei (1.7 g). Only a food with a known piece weight gets this ceiling. Every other piece amount stops at 10.
- **A dictated count of a seed food without a piece weight is asked.** « 10 raisins secs » or « 10 bolos » would silently count 30 g a piece: 300 g, and 6.9 mg of iron for the raisins. A count of such a food is treated as a vague amount and asked in the food's natural unit. Custom foods keep the 30 g fallback. Typing a food by hand in the form is unchanged.
- **A cut bit is not a piece.** For the model, « un morceau », « un bout », 「ひとかけ」 and 「ひと切れ」 give no amount. A counted amount of a whole food is in pieces even when the food is spooned (« une banane », « un œuf », 「バナナ1本」). A slice of bread is one piece (« une tranche de pain de mie », 「食パン1枚」), the 6枚切 slice that shokupan's piece weight is.
- **A unit that contradicts the food is asked.** Pieces of a drink (« un biberon de lait ») and millilitres of a counted food are not recorded: the amount is asked in the food's natural unit. When a food is picked from a question, an amount kept on that question is checked again against the picked food: the ceiling, the unit, and the rule above. It reopens when it fails. It is then asked in the unit said when only the number was off, else in the picked food's natural unit.
- **Sibling ordering.** In every food question, the model's alternatives and the siblings are merged and deduped, then put most used first by a stable sort, then capped at three. The tie rule decides only which foods survive the cap: on a tie the model's alternatives come before the siblings, and each keeps its own order. The choices shown are then ordered again:
  - a variant question shows the chosen food and the foods kept by usage, then by name;
  - an unknown-food question shows them by usage, with the model's own food first on a tie.

  A sibling never keeps a question that would otherwise be skipped as a duplicate.
- **Sibling lookup.**
  - A leading count is stripped: digits, « un » to « vingt », « trente », « quarante ».
  - The singular is also tried.
  - Words with kana or kanji need 2 characters, counted after NFC. Other words need 4.
  - A word of exactly 2 hiragana matches only at the start of a food's Japanese name: « なし » does not find 鶏むね肉（皮なし）, and « ごま » does not find えごま油.
  - Hiragana words of 3 characters or more, kanji, katakana and Latin words match anywhere in either name: « うどん » finds ゆでうどん, and « せんべい » finds しょうゆせんべい.
- **Drinks are out of the group and variety charts.** Water, teas, ORS, formula and breast milk (`NON_SOLID_IDS`) are no longer counted as grams eaten or as new foods. With water logged at 50 ml by default, each glass otherwise added 50 g to Other. Cow milk still counts in dairy.
- **No piece weight for lack of a source:** tamago-bolo, raisin, wiener-sausage, roll-bread and senbei-shoyu. The family may weigh their own packs later and add the value to the seed.
