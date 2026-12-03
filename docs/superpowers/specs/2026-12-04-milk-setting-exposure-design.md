# Daily formula or cow's milk counts as milk exposure (design)

## Why

The milk allergen's status only reads meals. The milk setting (formula, mixed, cow's milk) and the bottles do not count. So a baby who drinks cow's-milk formula every day gets two kinds of wrong advice:

- **"Never introduced".** She is shown as never introduced to milk, and dairy foods are paced as a new allergen.
- **"Lapsed".** When she has had no yoghurt for 8 days, she is shown as lapsed ("Not eaten for over 7 days… worth serving again"), and the shopping list adds a dairy "keep up" line.

Both are wrong. She has cow's milk protein every day.

This was found by the 2026-12-03 gap analysis (N10). The user approved the approach on 2026-12-04 (« go »): treat formula, mixed and cow's milk as a daily milk exposure for introduction and maintenance.

## Approaches

- **Chosen: a daily-milk flag derived from the setting.** One boolean (`dailyMilk`) is computed from the milk setting and passed to the three places that judge allergens: the allergen status, the next-foods ranking and the shopping list.
- **Rejected: write a milk "exposure" for each day into the catalog.** It would invent data, fill Firestore with fake meals, and still be wrong whenever the setting changes.

## Design

1. **`dailyMilkExposure(source)`** is true for `formula`, `mixed` and `cow`. It is false for `breast` and `none`. Breast milk is not a cow's-milk exposure.
2. **When `dailyMilk` is true, for the `milk` allergen:**
   - **Allergen status:**
     - it is `introduced`;
     - its last exposure is today;
     - it never `needsMaintenance`;
     - `firstTriedAt` still comes from logged foods, if any.
     - A new flag, `viaMilk`, is true, and it records that the setting gave the credit.
   - **Next foods:** `milk` counts as an introduced allergen, so a dairy food is not paced or gated as a new allergen.
   - **Shopping list:** no milk "keep up" line. The new-food planning uses the same ranking.
3. **Flags still win.**
   - The status rollup (suspected, confirmed allergy, …) is unchanged.
   - The hold-back of foods that share a flagged allergen still applies before anything else.
   - The daily-milk credit never clears or hides a flag.
4. **Allergen sheet.** When `viaMilk` is true:
   - "Last eaten" reads `Daily ({name})`. `{name}` is `formula` for formula or mixed, and `cow's milk` for cow.
   - One line is added: `Her daily {name} counts as milk exposure.`

## Known limit

**No credit when it could mask a milk problem.** `dailyMilkCredit(source, eczema, foods)` is the single source of the flag. It is true only when `dailyMilkExposure(source)` holds, the baby has no eczema, and no milk-carrying food has a status of `watch`, `suspected`, `confirmed_allergy` or `avoid`.
- A flagged milk on formula likely means hypoallergenic formula (ペプチドミルク or アレルギー用ミルク).
- With eczema the "introduce milk with your doctor" gate stays: a partially hydrolysed formula is common and does not prove tolerance of intact milk protein.
- The setting cannot tell formula types apart, so a hypoallergenic formula with no recorded flag and no eczema is still credited. Recording the milk allergy in the app removes the credit.

**Pacing.** With the credit, a first dairy food is not a new allergen for pacing: it neither opens the few-days wait (`getPace`) nor takes a spacing slot in the shopping plan.

**Display.** A credited milk with no logged dairy reads `Introduced (daily {name})` on the tile and in the sheet's Status row.

## Non-goals

- No change to Firestore, to the setting UI or to exposure counters.
- No credit for breast milk.
