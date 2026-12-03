# Back-dated meals keep the tried dates in order (design)

## Why

Each eaten food carries two dates:
- `firstTriedAt`, the day it entered the diet;
- `lastTriedAt`, the last day it was eaten.

When a meal is saved, `countExposures` in `EventModal.tsx` always sets `lastTriedAt` to the meal's own date. It sets `firstTriedAt` only when the food has none yet.

Two problems follow from that.

- **A meal logged late moves `lastTriedAt` backwards.** Egg eaten on the 26th and then logged for the 21st is flagged as lapsed on the 29th (maintenance, `next-foods.ts:396-398`). The weekly pace (`getPace`) reads the wrong day too.
- **A meal logged late never moves `firstTriedAt` earlier.** A food first eaten on the 21st but logged after the 26th's meal stays "first tried on the 26th". The allergen card, the "new today" pace and the introduction chart all read that date.

Dictation makes this common: « hier », « avant-hier », or a holiday week logged in random order.

This was found by the 2026-12-03 gap analysis (N13). The user approved the approach on 2026-12-03: write `lastTriedAt` only when the new date is later, and set `firstTriedAt` to the earlier of the two.

## Approaches

- **Chosen: compare with the stored dates on write.**
  - One pure helper decides which dates to write.
  - `countExposures` uses it.
  - It reads the same catalog snapshot that `firstTriedAt` already uses.
- **Rejected: recompute both dates from every meal event.** It is exact, but it needs a scan of the meal history on every save. That cost belongs to N14 (delete undoes exposure), if it is ever done.

## Design

1. A pure helper, `triedDates(food, stamp)`, returns only the fields to write:
   - `lastTriedAt` when the stored `lastTriedAt` is missing or earlier than `stamp`. When `lastTriedAt` is missing, compare with `firstTriedAt` instead. This matches how `next-foods` reads the last date, as `lastTriedAt ?? firstTriedAt`.
   - `firstTriedAt` when the stored one is missing or later than `stamp`.
   - An equal date writes nothing.
2. `countExposures` spreads `triedDates(...)` in place of today's two fields. The counters (`usageCount`, `exposureCount`) are unchanged.
3. A food whose every item was refused writes no dates, as today.

## Known limits

- **Editing a meal to another date** does not move `lastTriedAt`, earlier or later. The stored date was right for the meal as first saved. Fixing it would need the full recompute.
- **The per-item `firstTry` flag is not rewritten** on the later meal when an earlier one is back-dated. Besides the "new food" hint, it decides which foods a reaction auto-suspects and the new-foods pace, so a first taste logged after a later meal of the same food is not auto-suspected in that later meal's reaction. This predates the change.
- **Two devices with stale catalogs** can still move `lastTriedAt` back: each writes from its own snapshot. Not new.

## Non-goals

- No change to counters, Firestore rules or the delete path (N14).
