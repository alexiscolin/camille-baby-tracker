# Catalog phase 0, PR B (content): implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the seed rows the 2026-12-03 audit found wrong. The fixes cover age floors, suggestion flags, safety notes and one group.

**Architecture:** Only data edits in `src/data/food-seed.ts`, pinned by `src/data/food-seed.test.ts`. No new rows and no code change.

**Tech Stack:** TypeScript, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-04-catalog-phase-0-design.md`, section "PR B: content".

## Global Constraints

- **Exact copy.** Use the note text below verbatim.
- **Appending.** "Append" means: keep the existing note, add one space, then the new sentence.
- **Length.** Every note stays at or under 120 characters. The seed test already enforces this.
- **Scope.** No other field changes. In particular, `sourceRef` and nutrients stay as they are.

## Review Focus

1. **Over-long notes.** No appended note goes over 120 characters.
2. **Allergens untouched.** None of the edited rows changes its `allergens`.
3. **Sesame paste.** Moving `sesame-paste` to `protein` does not break the variety and group tests. If a test asserts the old group, update it and say why.

---

### Task 1: Row edits

**Files:**
- Modify: `src/data/food-seed.ts`.
- Test: `src/data/food-seed.test.ts`.

**The edits:**

| id | Field changes | Note |
|---|---|---|
| `honey` | none | set to `Never before 12 months: risk of infant botulism, even cooked.` |
| `dried-shrimp` | `minAgeMonths: 24` | unchanged |
| `apple-juice`, `orange-juice`, `vegetable-juice`, `drinking-yoghurt`, `amazake` | `suggest: false` | unchanged |
| `milk-low-fat`, `yoghurt-low-fat` | `suggest: false` | set to `Whole-fat is advised under 3 (France).` |
| `swordfish-boiled` | `suggest: false` | set to `France: avoid before 3 (mercury); Japan sets no limit for children.` |
| `nori-tsukudani` | `suggest: false` | set to `Very salty: a pinch at most.` |
| `hojicha` | `minAgeMonths: 19` | set to `Contains caffeine. Japanese practice: from about 19 months; France: no tea before 3. Mugicha is caffeine-free.` |
| `beef-mince-cooked`, `pork-mince-cooked`, `chicken-mince-cooked` | none | set to `Cook through: no pink in the middle.` |
| `shirasu`, `shirasuboshi`, `aonori-dried` | none | append `Packs often warn that shrimp or crab may be mixed in.` |
| `niboshi-powder`, `aosa-dried` | none | set to `Packs often warn that shrimp or crab may be mixed in.` |
| `ham-roast`, `wiener-sausage` | none | append `Check the label: often egg, milk or soy.` |
| `tamago-bolo` | none | append `Some brands add milk: check the label.` |
| `soymilk-unsweetened` | none | set to `For cooking; not a substitute for milk or formula.` |
| `sesame-paste` | `group: 'protein'` | unchanged |
| `rolled-oats-dry`, `udon-dried`, `hijiki-dried`, `shiitake-dried` | `suggest: false` | unchanged |

- [ ] **Step 1: Write the failing tests** in `food-seed.test.ts`.
  - **Age floors.** Extend the age-floor table at line ~315 with `dried-shrimp` 24 and `hojicha` 19.
  - **Not suggested.** Extend the not-suggested list at line ~320 with the 14 ids set to `suggest: false` above.
  - **Notes.** Add one test that pins every new or appended note above by id. Assert `toContain` for the appended sentence, and `toBe` for notes that are set.
  - **Group.** Add `expect(get('sesame-paste').group).toBe('protein')`.
- [ ] **Step 2: Confirm the tests fail.** Run `pnpm exec vitest run src/data/food-seed.test.ts`. Expected: FAIL.
- [ ] **Step 3: Make the edits** in the table above.
- [ ] **Step 4: Run the full checks.** Run `pnpm test`, `pnpm exec tsc -b` and `pnpm lint`. Expected: all pass, tsc is clean, and lint shows only the 3 baseline errors. Some next-foods, shopping or voice tests may depend on these flags. Update them only where the new data changes the expected value, and list each one in the report.
- [ ] **Step 5: Commit.** Include this plan. Use the message `fix(catalog): phase 0 floors, flags and safety notes`.
