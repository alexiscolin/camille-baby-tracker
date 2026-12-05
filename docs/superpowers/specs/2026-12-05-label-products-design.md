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
