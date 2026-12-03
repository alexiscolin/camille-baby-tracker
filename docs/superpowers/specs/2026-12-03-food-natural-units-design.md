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
