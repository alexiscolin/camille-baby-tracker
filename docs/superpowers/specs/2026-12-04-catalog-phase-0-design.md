# Catalog phase 0: fix what is there (design)

## Why

The 2026-12-03 catalog audit (§4) found rows that contradict the catalog's own rules, safety caveats that no screen shows, and one age floor with no effect anywhere. The worst case is honey: the row says "never before 12 months", but because it is `suggest: false`, nothing checks its floor. Logging « yaourt au miel » at 9 months shows nothing.

The gap analysis adds two more:
- **N3:** seed corrections never reach foods already logged, so a content fix is invisible exactly where it matters.
- **N19:** `dried-shrimp` has no 24-month floor.

The user approved this design on 2026-12-04 (« ok fais tout maintenant »), with the two recommended answers:
- notes show on the first try only, while the age floor always shows;
- swordfish follows the French caution, and hojicha follows Japanese practice (19 months).

## Approaches

- **Chosen: two PRs, code first, then content.**
  - The code PR makes seed fixes visible: it adds the by-id join and the logging hint.
  - The content PR then edits rows, and its changes actually show.
  - This also respects the rule that catalog content goes in its own PR.
- **Rejected: content only.** The group change, new notes and new floors would not reach foods already in the family's catalog, and honey would still warn nowhere.
- **Rejected: one combined PR.** It mixes a reviewable code change with about 25 row edits, and it breaks the content-PR rule.

## PR A: code

1. **The by-id join (N3).**
   - For a stored food with `nutrientSource: 'seed'`, the read path (`subscribeToFoods`, next to `withSeedUnits`) takes these fields from the seed row with the same id: `nutrients`, `gramsPerTsp`, `group` and `minStage`.
   - `allergens` becomes the union of stored and seed. A seed fix can add an allergen but never removes one from a family's food.
   - Nothing is written back.
   - Custom foods and foods with no seed row are unchanged.
2. **A logging hint for age floors and notes.** This is advisory and never blocks.
   - **Where:** in the meal form and in dictated rows, one line under a food row. It uses the seed row joined by id, and the baby's age in months.
   - **Under the floor:** when the baby is younger than the food's `minAgeMonths`, the hint always shows. It reads `From {N} months.`, followed by the row's `note` when there is one. Example: "From 12 months. Never before 12 months: risk of infant botulism, even cooked." Rows marked `suggest: false` get the hint too.
   - **First try:** otherwise, the row's `note` shows only the first time the food is logged (`firstTry`). The mince "cook through" note and the ham "check the label" note are seen once, not at every meal.
   - **Never blocks:** the row saves as typed.

## PR B: content (row edits only, no new rows)

| Rows | Change | Why |
|---|---|---|
| `honey` | Add the note "Never before 12 months: risk of infant botulism, even cooked." | Today the warning lives only in `sourceRef`, which no screen shows. |
| `dried-shrimp` | `minAgeMonths: 24` | This is N19. It brings the row in line with shrimp and crab. |
| `apple-juice`, `orange-juice`, `vegetable-juice`, `drinking-yoghurt`, `amazake` | `suggest: false` | Drinks are not suggested, by the catalog's own rule. France advises against juice. |
| `milk-low-fat`, `yoghurt-low-fat` | `suggest: false`, plus the note "Whole-fat is advised under 3 (France)." | SPF says low-fat is not suitable under 3. |
| `swordfish-boiled` | `suggest: false`, plus the note "France: avoid before 3 (mercury); Japan sets no limit for children." | Its mercury caveat is invisible today. It also gets the vitamin-D boost. |
| `nori-tsukudani` | `suggest: false`, plus the note "Very salty: a pinch at most." | It has 3200 mg of sodium per 100 g, and it is boosted as an iron food. |
| `hojicha` | `minAgeMonths: 19`, plus the note "Contains caffeine; France: no tea before 3. Mugicha is caffeine-free." | It has the same caffeine as `sencha`, which already has the floor. |
| `beef-mince-cooked`, `pork-mince-cooked`, `chicken-mince-cooked` | The note "Cook through: no pink in the middle." | Steak haché carries a STEC risk (ANSES 70 °C; MHLW 75 °C for 1 min). |
| `shirasu`, `shirasuboshi`, `niboshi-powder`, `aosa-dried`, `aonori-dried` | Append the note "Packs often warn that shrimp or crab may be mixed in." | Shirasu is a stage-1 food, while crustaceans are doctor-gated. |
| `ham-roast`, `wiener-sausage`, `tamago-bolo` | Append the note "Check the label: often egg, milk or soy." | The listed allergens depend on the label. |
| `soymilk-unsweetened` | The note "For cooking; not a substitute for milk or formula." | |
| `rolled-oats-dry`, `udon-dried`, `hijiki-dried`, `shiitake-dried` | `suggest: false` | Only the cooked form is suggested, as is already done for `rice-flour`. |

Rows that already have a note keep it; the new sentence is appended.

## Deferred (not phase 0)

- **`sesame-paste` to `protein`.** It waits for `servingGrams` to treat nut and seed pastes as teaspoon foods; as protein it would be planned and ranked on a fish portion. (`peanut-paste`, already protein at 5 g/tsp, has the same issue.)
- **The stage-4 label after 18 months and the doctor-gate wording for older toddlers.** They only matter from about 18 months, so they wait until she gets there.
- **Units on new rows (N8).** Phase 0 adds no rows; this goes with phase 1.
- **The iron boost per serving in next-foods** (audit §4.8). It reuses `servingGrams`, so it gets its own small PR.
- **Melon, the EU allergen list (hazelnut) and `nameFr`.** These belong to phases 1 and 3.

## Non-goals

- Nothing blocks logging or choosing a food.
- No new rows and no Firestore rules change.
