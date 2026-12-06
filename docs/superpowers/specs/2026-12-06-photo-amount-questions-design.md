# Photo meals ask how much was eaten — short design

## Intent

After photos of a meal, the parent confirms what the AI read, or corrects it, in one tap per food. No row
to open, no Quantity field, no Unit or Acceptance menu. Today a photo never gives an amount: each food
lands at a default (1 tsp, 1 piece, 50 ml) with the hint « Amounts aren't on photos — defaults set,
adjust them if needed », and every food has to be opened and edited by hand.

## Goals

- Same system as dictation: every food the photos give becomes a question card, answered in one tap.
- The amount card asks what she ate: « « heard » · Food — how much did she eat? », in the food's natural
  unit (pieces, ml, else teaspoons), with a **Refused** answer beside the amounts.
- A food the AI was unsure of is asked first (which one?), then its amount, exactly as dictation does.

## Non-goals

- A pack-sized answer (« ¼, ½, ¾, the whole pouch ») for a product counted in teaspoons: it needs the
  pack's weight read from the label. Later, if wanted.
- Suggesting an amount: a photo of a pack does not show how much she ate, so there is nothing honest
  to suggest. A written note on the photos (« 3 cuillères ») still gives the amount, and that food
  needs no question, as in dictation.
- Changing manual entry or the edit panel.

## Anti-goals

- A default amount saved without the parent seeing it.
- A food dropped because its question was not answered (Save stays disabled while one is open).

## Approaches

- **Chosen — the dictation questions, for every photo food.** Reuses the amount card; photos stop being
  a special case.
- Given + eaten on two rows per food (Tout, La plupart, La moitié, Un goût, Refusé): more precise, twice
  the taps. Rejected by the parent.
- Keep defaults and the edit panel: today's behaviour, the one being replaced.

## Decisions

- The answer is the amount eaten: the row is saved with that amount and no acceptance (all of it).
  Any acceptance heard in a dictation is replaced by the answer.
- **Refused** saves the food at its default amount with acceptance `refused`: served, not eaten, so it
  counts as tried and not as introduced, as a refused food does today.
- Refused is on every amount card, dictation included: one system.
- The photo-only default path goes: `DraftContext.defaultAmounts`, `VoiceQuestion.defaultAmount` and the
  `default-amounts` hint.

## Found in the completeness pass

- The label-allergen check (`labelAllergensLeft`) counts the foods of ready rows and of food
  questions, not the food behind an amount question. Photo foods matched outright used to be ready
  rows; as amount questions they would drop out, and the meal would be told an allergen on the label
  is carried by no food when one of its foods does carry it. The food behind an amount question counts.
- A new product's label (`product`) rides on the food choice and reaches the row through the amount
  answer, as it did through the default: nothing to change, but tested.
- Every place that knew the photo-only default goes with it: the draft (`baseQuestion`, `settleItem`,
  the hint in `buildItems`), `answerQuestion`, the hint copy in `VoiceMealInput`, the flag set in
  `useVoiceMeal` and in the dev photo eval page, and their tests.
- A food heard as refused with no amount (dictation, or a written note on a photo) is still asked;
  Refused answers it in one tap. Not special-cased.

## Left to the builder

- The amount sets stay as they are (½–3 tsp, 1–4 pieces, 50–200 ml).
- Copy for the amount line and the Refused button, in the app's English.
