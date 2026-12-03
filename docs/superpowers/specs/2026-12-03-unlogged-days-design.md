# Days not logged are not days of zero (design)

## Why

The nutrient grid and the iron card average over every day in the range. A day counts as zero intake when nobody logged a meal that day, and today counts too, before its meals are in.

- **Every morning, the 7-day ratio drops by up to a seventh.** A "met" week then reads "partial".
- **Daycare lunches, or a holiday week, are never logged.** Those days pull the average down, and the iron card then pushes liver for a shortfall that may not exist.
- **The iron card's "Today her meals are X short" is not about today.** It is the range average.

This was found by the 2026-12-03 gap analysis (N6). It reverses one deliberate choice of `2026-09-16-nutrient-weather-design.md`: "days with no meals are zero rows". The cells stay, but they no longer count. The user approved the approach on 2026-12-03: average over days with at least one meal, leave today out until it ends, show how many days were logged, and say "on average" instead of "Today".

## Approaches

- **Chosen: average over past days with at least one meal.** It is simple, and it can be explained in one line under the grid.
- **Rejected: keep zero days and add a warning.** The number would stay wrong; only the warning would be honest.
- **Rejected: ask the parent to mark a day "not logged".** It is one more chore, and the app can tell on its own whether a day has a meal.

## Design

1. **A logged day has at least one meal event.** A meal whose foods were all refused still counts: she was offered food and ate none, so that zero is real.
2. **The verdict counts only logged days before today.**
   - The verdict is the per-day mean, the ratio, the trend and the over-the-limit flag.
   - The same counted days feed `nutrientGaps` and the iron card.
   - Today's cell is still drawn, with whatever it has so far. Today joins the average once it is over.
3. **An unlogged day's cell reads "not logged".**
   - It gets its own hollow dot and a legend entry.
   - It never shows the "little" band.
4. **The verdict column header reads "n of N days".** "N" is the range length.
   - A line under the grid says: "Averaged over the days with a meal logged; today counts once it is over."
5. **No counted day yet** (first day of weaning, or a week with nothing logged):
   - the verdict shows "—";
   - nothing is graded and no gap is reported;
   - the iron card leaves out the shortfall sentence.
6. **Iron card wording.** "Today her meals are X short." becomes "On average her meals are X short."

## Known limit

A day with breakfast logged but a daycare lunch not logged still counts, and reads low. The app cannot tell a missing meal from a small day. This fix only stops whole unlogged days from counting.

## Non-goals

- No change to the targets, the bands or the milk estimate.
- No per-meal "not logged" marker.
