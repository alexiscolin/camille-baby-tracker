# Photo line: portions, a free amount, and « She ate » — design

Approved in conversation with the owner on 2026-12-15 (short design: a small change).

## Why

A photo of a product (a pack of frozen blocks, a jar, a pouch) lands in the meal as a photo line
card (`PhotoLineCard`) with estimated amounts (≈) to confirm. Two things make the parent leave the
meal and redo it:

1. **The amount choices do not fit the product.** A pack printed « 6 blocks » offers ¼ · ½ · ¾ · 1 · ×2
   of a guessed portion instead of « 1, 2, 3 blocks ». There is no field to type what was given.
   - Root cause found: `packOneGrams` (`src/utils/photo-amounts.ts`) drops a printed unit weight
     (「15g×6個」→ 15 g units) when one unit is under ⅓ of her stage meal, and falls back to a guessed
     meal in fractions. A small unit is normal: she eats several.
   - A count printed in another form (「90g（6ブロック）」, 「6個入」, « 6 blocks » on the front) is
     never read as portions.
2. **« She ate » is missing on a photo line.** A typed row has « She ate » (All · Most · Half ·
   Taste · Refused). A photo line has only « Refused ». The owner: it must show every time the app
   asks to confirm or correct the grams it anticipated, i.e. on every product entered.

## Goals

- **The pack says how many portions it holds:** its chips count portions: `1 · 2 · 3`, then a free field.
- **The product is one container (a jar, a pouch):** `¼ · ½ · 1`, then a free field.
- **Free field on every photo line.** The owner insisted: « dans tous les cas », as the escape hatch
  when the chips do not fit. Its unit is the chips' unit for a pack (portions, or packs), and the
  line's own unit for a lone food (g, or its pieces).
- **« She ate » on every photo line** (pack or lone), the same control, options and labels as a
  typed row. It replaces the lone « Refused » button.

## Non-goals and anti-goals

- **No change to how « She ate » works on typed rows.** The owner said it works well.
- **No change to saved meal data shapes beyond optional fields.** Amounts are still saved in grams.
- **Never invent a weight.** A count with no printed weight keeps today's rule (weight guessed, title
  says « weight not on the photos »).
- **No regression on PR3's allergen-safety rules:**
  - a pack's food still asked apart is never estimated;
  - a refused pack's asked food says « not asked » and records nothing;
  - no exposure when every row is refused;
  - no amounts copied between foods.
- **No regression on the double-tap rules:**
  - `holdTaps` holds 400 ms after motion and 700 ms after a slide-up;
  - an answer never moves its own row's controls;
  - one-line summaries.

## Approaches considered

- **Chosen: chips in the product's own portions, plus a free field.** The model also reports the
  portion count; the parser reads 「g×N」 and 「…(N個/ブロック)」 forms.
- **Rejected: only add more fractions (⅙, ⅓…).** It still makes the parent turn « 1 block of 6 »
  into a fraction, and offers no escape.
- **Rejected: a free field in grams only.** The parent reads the pack, not a scale. Grams stay the
  field's unit only for a lone food already shown in grams.

## Decided calls (owner, or controller where marked)

- **Owner:** the free field is in portions for a portioned pack. It is present in every case.
- **Owner:** « She ate » on every product entered.
- **Controller:**
  - Chip labels in English like the rest of the form. The label above a pack's chips reads
    « Portions » for a portioned pack and « Packs » otherwise (as today).
  - Lone foods keep their current chips, with the free field appended.
  - An amount tap never changes « She ate », as on a typed row. Today `setLine` resets it to
    « all ».

## Left to the builder

- The model field and prompt wording for the portion count.
- The bounds of the free field (reuse the typed amount field's rules).
- Its accessible name.
- How the refused state is modelled internally, as long as saved data and the PR3 safety rules are
  unchanged.
