# Label products: a packaged food counted from its own label

## Why

A fortified baby snack (an iron-fortified apple senbei) is logged wrong today, by voice and by photo,
so the iron charts are wrong:

- The catalog has one fortified senbei (野菜ハイハイン, 20 mg iron / 100 g). A product it lacks becomes
  « Add “…” », a custom food with no nutrients: 0 mg iron in every chart.
- A photo splits a prepared product into its main ingredients and drops additives, so the added
  iron (ピロリン酸鉄) disappears, and the rows get spoon amounts (« 1 tsp rice » for two crackers).
- Even a product the catalog has (野菜ハイハイン) can be split: no rule says to use it whole.

The parent asked for something scalable, simple and safe: no development for each new product.

## What (approved in conversation, 2026-12-05)

A **label product** is one food that carries the values printed on its own pack.

1. **Photo rules.** A product the food list names, or a fortified product (iron, calcium or a vitamin
   added: 鉄分入り, ピロリン酸鉄, 炭酸カルシウム…), is **one item, the product**, never its
   ingredients. Any other prepared product is still split into its main ingredients (unchanged: it
   keeps the first-try tracking of each vegetable).
2. **Reading the label.** For a product item, the model also returns what its pack prints: the
   Japanese product name, its food group, its allergen box, and its nutrition table (栄養成分表示)
   with the basis it is printed for (per 100 g, or per serving of N g holding M pieces).
3. **Conversion in code, never by the model.** Values are turned into per-100 g nutrients and a
   piece weight by code. Salt (食塩相当量) becomes sodium (× 1000 / 2.54). 糖質 is used as available
   carbohydrate when printed, else 炭水化物 less 食物繊維.
4. **Safety.**
   - Only printed numbers are used. A nutrient the label does not print counts 0: never guessed.
   - The five values every Japanese label must print (energy, protein, fat, carbohydrate, salt) are
     required; without all five, or with any value out of a plausible range per 100 g (for example
     more than 50 mg iron, more than 900 kcal, macronutrients summing over 105 g), or a serving with
     no weight, the product gets **no nutrients** (the safe direction), and says so.
   - The parent sees the values before the food exists: the product is a new food, so it is always a
     question (« Add “Iron-fortified apple senbei” »), with a line under it: the label's values per
     piece (or per 100 g) and its allergens, or « No nutrition table on the photos: it won't count in
     the charts. »
   - The product carries every allergen of its label's allergen box (plus those its name implies),
     so introducing it counts those allergens as introduced and a reaction flags them.
5. **Saved once, reused.** On Save, a chosen new product is created in the family's catalog with its
   group, allergens, nutrients (per 100 g), Japanese name, unit « piece » and piece weight when the
   label gives one, `nutrientSource: 'manual'` and `sourceRef` « Pack label, read from a photo on
   <date> ». From then on, voice and photo find it like any family food, and the charts count it.
6. **Storage.** A family food with no seed row keeps its own Japanese name, unit and piece weight
   (written and read back). Seed foods are unchanged: those still come from the seed only.
   Firestore rules need no change (the food rules check named fields only; nutrients is a map).
7. **Eval.** A photo case may state a product's expected iron per 100 g and piece weight; the report
   counts them right within 5 %.

## Not in scope

- The product's ingredients as separate tried foods (the apple shows through its allergen only).
- Editing a product's values by hand; reading a label for a product already in the catalog.
- Voice reading values (it cannot): by voice, an unknown product is « Add » with no values, as today.
- Seed additions for specific products (done separately, from a label photo, when one is sent).

## Approaches considered

- **Seed entry per product** (by hand, from each label): exact, but development for every product.
  Rejected as the main path; kept for products the parent sends now.
- **Split into ingredients plus an iron row**: keeps ingredient tracking, but invents a fake food and
  still gets amounts wrong. Rejected.
- **Label product (chosen)**: one food per product, values from its label, verified by the parent.

## Revision 2 (2026-12-05, after five reviews and a live run)

The parent asked for best practices and the best UX. Five independent reviews (whole branch,
numbers, downstream code, test strength, the live model on synthetic labels) found:

- **The live API rejects the photo schema** (400 « too many states for serving »): a `maxItems` on
  a 29-value enum list, or on `items` once `product` is inside, is enough. Main's photo schema has
  the first one: production photos fail today (hotfix on its own branch). Photo schema: no
  `maxItems` on items or allergen lists; the guard enforces the limits.
- **A product with no piece weight counted 30 g a piece** (≈ 17× the iron): by hand, from a photo
  note, or by a later dictation. Tiny pieces (bolo, 0.09 g) lost their weight to rounding.
- **Wrong allergens saved for good**: a hidden allergen box read as « none »; a pouch's label put on
  one of its split ingredients (seen live, twice: on a matched carrot and on 野菜ハイハイン);
  two brands with the same English name merged.
- **10× errors under the caps**: a misread basis, mixed columns, kJ as kcal, sodium as salt, IU as
  µg, a powder read as sold and logged as prepared (≈ 7×).
- **The card could not be checked against the pack** (values per piece or per 100 g only).

### Principles
1. The model transcribes, code interprets: the basis, 内容量 and every value as printed text with
   its unit; units, counters, kJ, 未満 and Tr are read by code.
2. Keep the label's basis, as Open Food Facts does: per 100 g / 100 ml or per serving, as sold or
   prepared. A powder counts only from a prepared column.
3. Never invent a weight: a product without a piece weight is never counted in pieces (form,
   dictation, photo note), and a piece of it weighs nothing rather than 30 g.
4. Cross-checks beside the caps: energy against 4·protein + 9·fat + 4·carbohydrate + 2·fibre;
   fibre and sugars within carbohydrate; whole piece counts; bounds checked before rounding.
5. A product is identified by its printed name (nameJa), never by a generic English name.
6. Unknown is said, never shown as empty: an allergen list not on the photos is not « none ».
7. The parent checks before it exists: the card sits under the « Add » it describes, shows the
   values as printed on the pack's own basis, and when a product won't count says why and what to do.

### Changes
- **Product block** (strings as printed): nameJa, group, allergens (null when the 原材料名 /
  allergen declaration is not on the photos), basis, content (内容量), needsPreparing, prepared,
  energy, protein, fat, carbohydrate, availableCarbs (糖質), fiber, sugars, salt, sodium, iron,
  calcium, zinc, potassium, vitaminA, vitaminC, vitaminD, vitaminB12, folate. One column only: per
  100 g / 100 ml when printed, else the serving column; the prepared column when there is one.
- **Piece weight**: from the basis (grams and a 枚・個・粒・本・切れ count) else from 内容量
  (「40g(2枚×12袋)」 → 40 g / 24); 0.01–200 g unrounded, kept to 3 decimals. A 100 ml basis makes
  the product a drink (unit ml).
- **A product is dropped** from an item with a foodId, and from an item whose printed words are
  not the product's name (a split ingredient).
- **Add id**: when another food (catalog or the same draft) already has the slug with a different
  nameJa, the slug gets a short hash of the nameJa.
- **Allergens saved**: the label's (when shown) ∪ those the English or Japanese name implies.
- **Counting**: fitsFood refuses pieces for a food with nutrients and no piece weight; the meal
  form offers no « piece » for it; toGrams counts such a piece as 0 g.
- **Stored nutrients** of a family food are checked on read (every key a number ≥ 0) or dropped;
  typed search finds a product by its Japanese name.
- **Allergen sheet**: setting an allergen's status names the other allergens it also changes
  through a food carrying several (a label product often carries 小麦・乳成分・大豆).
- **Eval**: a case may state a product's allergens, or that no product is expected.

### Card copy (exact)
- `Pack, ${basis}: ${kcal} kcal, iron ${iron} mg, calcium ${ca} mg, vitamin D ${d} µg.` — iron,
  calcium and vitamin D only when printed and above 0; `${basis}` as printed.
- `Counted as ${g} g a piece.` | `Counted in ml.` | `No piece weight on the pack: counted in teaspoons.`
- `Label allergens: ${list}.` | `Label allergens: none.` | `Allergen list not on the photos: check the pack before adding.`
- Won't count: `No nutrition table on the photos: it won't count in the nutrient charts. To count it, remove this and add photos of the front and back together.`
  | `The table gives no serving weight: it won't count in the nutrient charts.`
  | `The table is for the powder, not the prepared food: it won't count in the nutrient charts.`
  | `The table didn't read cleanly: it won't count in the nutrient charts. To count it, remove this and retake the back, flat and sharp, with the front.`

### Still out of scope
Editing a saved product's values; completing a saved product from a new photo (a product with an
issue says to retake the back before it is added); per-allergen statuses.
