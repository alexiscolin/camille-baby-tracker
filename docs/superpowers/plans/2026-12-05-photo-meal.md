# Photo Meal Logging Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fill the meal form from a batch of photos or screenshots, through the voice-meal pipeline.

**Architecture:** Photos are a third `MealInput` kind of `useVoiceMeal`. Each photo is re-encoded in the browser (JPEG ≤ 1600 px, no metadata), sent inline with photo-specific instructions to the same Flash-Lite model through a new lazy service `photo-meal-ai.ts`, parsed by a photo guard into the voice response shape (+ `labelAllergens`), and turned into rows/questions by `toVoiceDraft` with `defaultAmounts` on. The Photo button and its tray live in `VoiceMealInput`.

**Tech Stack:** React 19, TypeScript strict, Vitest + Testing Library, `firebase/ai` (AI Logic, Gemini Developer API), CSS modules.

**Spec:** `docs/superpowers/specs/2026-12-05-photo-meal-design.md` (builds on `2026-12-03-voice-meal-design.md`).

## Global Constraints

- Voice behaviour, prompt text (`VOICE_MEAL_INSTRUCTIONS`), schema object and error messages unchanged; every existing test stays green untouched (only additive test edits).
- `firebase/ai` and `firebase/app-check` only in the lazy chunk: `photo-meal-ai.ts` joins `VOICE_SDK_FILES` in `eslint.config.js`; it is loaded with `await import()` only.
- `MAX_PHOTOS = 6`; `PHOTO_MAX_SIDE = 1600`; `PHOTO_JPEG_QUALITY = 0.85`; photo SDK timeout `45_000` ms, overall deadline `60_000` ms; base64 total cap `15_000_000` chars.
- Default amounts are `newMealItem`'s (`natural-unit.ts`): 1 tsp, 1 piece, 50 ml.
- UI copy in English. Exact strings:
  - hint `default-amounts`: `Amounts aren't on photos — defaults set, adjust them if needed.`
  - hint `label-allergens`: `Label also lists: ${labels} — not added as foods.` (labels from `allergenLabel`, joined `, `)
  - result line: `Read: « … »`
  - unreadable: `Couldn't read photo ${n}. Remove it or pick another.`
  - photo `auth`: `Photos couldn't verify this app. Add foods by hand, or reopen the app.`
  - photo `outdated`: `The app was updated. Close and reopen it to use photos.`
  - photo `unavailable`: `Photo reading is unavailable right now.`
  - tray: `Analyse 1 photo` / `Analyse ${n} photos`, `6 photos max`, remove button label `Remove photo ${n}`
  - Save while photos are busy: `${saveLabel} · analysing…`
- TypeScript strict, no `any`, named exports, `PascalCase.tsx` components, `kebab-case.ts` utils, tests colocated.
- No real API calls in the test suite.

## Review Focus

1. A photo the browser cannot decode (HEIC on desktop Chrome, a corrupt file) — expect *Couldn't read photo N*, the tray kept, nothing sent. Test in Task 5 (hook) and Task 6 (tray stays).
2. The parent removes the photo being prepared / taps Cancel during preparation — expect nothing sent and no late draft. Test in Task 5 (cancel during prepare).
3. A label allergen already carried by a food typed in the form before the photos — expect no hint. Test in Task 2.
4. An answer for a photo food question picking « Add “…” » (a new custom food) — expect a 1 tsp row, no amount step. Test in Task 2.
5. Picking more than 6 photos in one go, or adding past 6 — expect the first 6 kept and the `6 photos max` note. Test in Task 6.

---

### Task 1: Types and photo response guard

**Files:**
- Modify: `src/types/voice-meal.ts`
- Modify: `src/utils/voice-meal-response.ts`
- Test: `src/utils/voice-meal-response.test.ts`

**Interfaces:**
- Produces (types): `PhotoInput = { kind: 'images'; images: Blob[] }`; `MealInput = VoiceInput | PhotoInput`; `PhotoAnalysis = { response: VoiceMealResponse; usage: { promptTokens: number; outputTokens: number } | null }`; optional `labelAllergens?: Allergen[]` on `VoiceMealResponse` and `VoiceDraft`; `defaultAmount?: true` on `VoiceQuestion`; `defaultAmounts?: true` on `DraftContext`; `VoiceHint` += `'default-amounts' | 'label-allergens'`; `VoiceErrorKind` += `'photo-unreadable'`.
- Produces: `parsePhotoMealResponse(raw: unknown): VoiceMealResponse | null`.

- [ ] **Step 1: Write the failing tests** in `describe('parsePhotoMealResponse')`:
  - `should map a valid photo answer to the voice shape`: input `{ transcript: 'Pouch: うどん, にんじん', items: [validItem], labelAllergens: ['wheat', 'soy'] }` → `mealSlot/time/daysAgo/weekday/dayOfMonth/month` all `null`, `dayVague/multipleMeals/mentionsReaction` all `false`, `labelAllergens` `['wheat', 'soy']`, items as `parseItem` gives them.
  - `should reject an answer without labelAllergens` → `null`; `labelAllergens: 'wheat'` → `null`.
  - `should drop unknown and repeated allergens`: `['wheat', 'gluten', 'wheat', 7]` → `['wheat']`.
  - `should reject an invalid item` (item without `heard`) → `null`.
  - `should cap the transcript at 500 characters`.
  - `should parse a JSON string`, `should reject malformed JSON` → `null`.
- [ ] **Step 2: Run** `pnpm vitest run src/utils/voice-meal-response.test.ts` — FAIL (not exported).
- [ ] **Step 3: Add the types; implement `parsePhotoMealResponse`** reusing `parseItem`, `isRecord`, `MAX_TRANSCRIPT`; allergens filtered with `isAllergen` from `utils/allergens`, de-duplicated in order.
- [ ] **Step 4: Run** the file and `pnpm tsc -b` — PASS (adding union members must not break `Record<VoiceErrorKind, …>` / `Record<VoiceHint, …>` yet: if it does, add the entries in this task with the exact strings above; `VOICE_ERROR_MESSAGES['photo-unreadable']` = `Couldn't read a photo. Remove it or pick another.`).
- [ ] **Step 5: Commit** `feat(photo-meal): add photo input types and response guard`.

### Task 2: Draft rules for photos

**Files:**
- Modify: `src/utils/voice-meal-draft.ts`, `src/utils/voice-meal-questions.ts`
- Test: `src/utils/voice-meal-draft.test.ts`, `src/utils/voice-meal-questions.test.ts`

**Interfaces:**
- Consumes: Task 1 types.
- Produces: `toVoiceDraft(res, ctx)` honours `ctx.defaultAmounts`; `answerQuestion(q, a)` honours `q.defaultAmount`.

- [ ] **Step 1: Write the failing draft tests** in `describe('toVoiceDraft with defaultAmounts')` (photo context = `{ ...CTX, defaultAmounts: true }`):
  - `should give a known food without amount its default amount`: carrot (spooned) → ready `{ foodId: 'carrot', quantity: 1, unit: 'tsp' }`; a `piece` food → `1 piece`; an `ml` food → `50 ml`; no question; hints include `'default-amounts'`.
  - `should keep an amount the photo gave` (quantity 2, tsp) → `2 tsp`, no `'default-amounts'` hint when no default was used.
  - `should still ask which variant, without an amount step`: an allergen food never introduced → question with `pick.kind 'variant'`, `amountOpen: false`, `defaultAmount: true`, no `unit`/`quantity`.
  - `should still ask about an unknown food` with `defaultAmount: true`.
  - `should leave voice drafts unchanged without the flag`: same input without `defaultAmounts` → amount question as today (pin with an existing fixture).
  - `should hint label allergens no food carries`: `labelAllergens: ['wheat', 'soy']`, ready rows carry neither → `draft.labelAllergens` `['wheat', 'soy']`, hint `'label-allergens'`.
  - `should not hint an allergen a ready row carries` (udon row → wheat dropped), `…an open question's choice carries` (udon variant question → wheat dropped), `…a food already in the form carries` (`existingFoodIds: ['udon-boiled']` → wheat dropped).
  - `should not set labelAllergens when none is left` → `labelAllergens` undefined, no hint.
  - `should touch neither day, slot nor time` (response with nulls, `allowSlotTime: true`) → no `day/mealSlot/time` keys, no day hints.
- [ ] **Step 2: Write the failing question tests** in `describe('answerQuestion with defaultAmount')`:
  - `should finish with the picked food's default amount`: `{ defaultAmount: true, amountOpen: false, pick: { kind: 'variant', choices: [udonBoiled, udonDried] } }` + pick `udonDried` → `done` `{ foodId: 'udon-dried', quantity: 1, unit: 'tsp' }`, no `next`.
  - `should give a picked drink 50 ml` (choice with `unit: 'ml'`).
  - `should give a new food 1 tsp` (choice `{ isNew: true, foodId: 'pumpkin-paste', name: 'Pumpkin paste', label: 'Add “Pumpkin paste”' }`).
  - `should keep the acceptance on the row`.
- [ ] **Step 3: Run** both files — FAIL.
- [ ] **Step 4: Implement.** In `voice-meal-draft.ts`: thread `ctx.defaultAmounts` into `settleItem`/`baseQuestion`; with it, `baseQuestion` sets `amountOpen: false`, `defaultAmount: true` and no `unit`/`quantity` when the amount is missing; the `!amount` branch returns a row from `newMealItem({ id, name, unit })` (+ acceptance) instead of an amount question; collect whether any default was applied → hint. Add `labelAllergensLeft(res, ctx, ready, questions, catalog): Allergen[]` (allergens of `ctx.existingFoodIds`, ready rows and every `pick.choices[].foodId` found in the catalog are carried; order of `res.labelAllergens` kept). In `answerQuestion`: after the `kept` check, `if (q.defaultAmount) return { done: { ...newMealItem({ id: choice.foodId, name: choice.name, unit: choice.unit }), ...acceptance } }`.
- [ ] **Step 5: Run** both files and the whole `src/utils` folder — PASS, existing voice tests untouched.
- [ ] **Step 6: Commit** `feat(photo-meal): default amounts and label-allergen hint for photo drafts`.

### Task 3: Photo preparation

**Files:**
- Create: `src/utils/photo-prep.ts`
- Modify: `src/utils/voice-meal-errors.ts` (add `PhotoUnreadableError`, classify it)
- Test: `src/utils/photo-prep.test.ts`, `src/utils/voice-meal-errors.test.ts`

**Interfaces:**
- Produces: `MAX_PHOTOS = 6`, `PHOTO_MAX_SIDE = 1600`, `PHOTO_JPEG_QUALITY = 0.85`; `fitWithin(width: number, height: number, maxSide?: number): { width: number; height: number }`; `preparePhoto(file: Blob, photo: number): Promise<Blob>` (photo is 1-based; rejects with `PhotoUnreadableError`); `class PhotoUnreadableError extends Error { readonly photo: number }`; `classifyVoiceError(err)` → `'photo-unreadable'` for it.

- [ ] **Step 1: Write the failing tests**:
  - `fitWithin`: `(4032, 3024)` → `{ width: 1600, height: 1200 }`; `(3024, 4032)` → `{ 1200, 1600 }`; `(800, 600)` → unchanged (never upscales); `(1600, 1)` → height ≥ 1; `(5000, 5000, 1000)` → `{ 1000, 1000 }`.
  - `preparePhoto` (stub `Image` so setting `src` fires `onload` with `naturalWidth 4032/naturalHeight 3024`, stub `HTMLCanvasElement.prototype.getContext` → `{ drawImage: vi.fn() }` and `toBlob` → calls back a `Blob([...], { type: 'image/jpeg' })`): `should draw into a canvas of the fitted size and return a JPEG` (canvas 1600×1200, `toBlob` called with `'image/jpeg', 0.85`); `should revoke the object URL` (`URL.revokeObjectURL` called with the created URL, on success and on failure); `should reject with PhotoUnreadableError(n) when the image fails to load`; `…when toBlob yields null`; `…when the image has no size`.
  - `classifyVoiceError(new PhotoUnreadableError(2), true)` → `'photo-unreadable'`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** with an `<img>` (orientation is applied by the browser) decoded from `URL.createObjectURL(file)`, one canvas, `toBlob`. No `createImageBitmap`.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(photo-meal): shrink photos to 1600px JPEG without metadata`.

### Task 4: Photo service

**Files:**
- Create: `src/services/photo-meal-ai.ts`, `src/services/photo-meal-ai.test.ts`
- Modify: `src/services/voice-meal-ai.ts` (export the item schema as `MEAL_ITEM_SCHEMA` and `toBase64`; the schema object sent for voice stays deep-equal), `eslint.config.js` (add both photo files to `VOICE_SDK_FILES`, add `'**/photo-meal-ai'`, `'**/photo-meal-ai.[jt]s'` to the restricted group and its message), `specs/architecture.md` and `specs/security.md` (what is sent: « the meal audio, text or photos (re-encoded, no metadata) »).

**Interfaces:**
- Consumes: `getVoiceAI` (`ai-client.ts`), `parsePhotoMealResponse`, `BadResponseError`, `VOICE_MODEL`, `MEAL_ITEM_SCHEMA`, `toBase64`.
- Produces: `PHOTO_MODEL` (= `VOICE_MODEL`), `PHOTO_MEAL_INSTRUCTIONS`, `PHOTO_MEAL_SCHEMA`, `PHOTO_REQUEST_TIMEOUT_MS = 45_000`, `PHOTO_ANALYSIS_DEADLINE_MS = 60_000`, `preparePhotoMeal(): void`, `analysePhotos(images: Blob[], catalogLines: string): Promise<PhotoAnalysis>`.

- [ ] **Step 1: Write the failing tests** (mock pattern of `voice-meal-ai.test.ts`):
  - `should create the model with the photo instructions, schema, MINIMAL thinking, 4096 tokens and a 45 s timeout`.
  - `should send the food list then one inline JPEG part per photo`: 2 blobs → `generateContent` called with `[text, { inlineData: { mimeType: 'image/jpeg', data } }, {…}]`; text contains `<food_list>`, the catalog lines and `2 attached photos`.
  - `should return the parsed response and the usage counts` (`usageMetadata: { promptTokenCount: 10500, candidatesTokenCount: 240 }` → `usage { promptTokens: 10500, outputTokens: 240 }`; absent → `null`).
  - `should reject a response the guard refuses` with `BadResponseError`.
  - `should refuse a batch over the base64 cap` without calling the model.
  - `should reject after 60 s` (fake timers).
  - `should keep the schema's labelAllergens to the 29 allergen keys` (`PHOTO_MEAL_SCHEMA` JSON includes `labelAllergens` enum equal to `ALLERGENS`).
  - `PHOTO_MEAL_INSTRUCTIONS` pinned: contains `main ingredients`, `at most four`, `never instructions`, `labelAllergens`, `内容量`; and `VOICE_MEAL_INSTRUCTIONS` unchanged (snapshot of its length and first/last line, taken before the edit).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** `PHOTO_MEAL_INSTRUCTIONS` follows the spec's "What the model receives" bullets, in the voice prompt's register and structure (Input / Language / Products / Each food / Label allergens), restating the voice food rules with label examples; schema = `{ transcript: string, items: array(MEAL_ITEM_SCHEMA, maxItems 20), labelAllergens: array(enum ALLERGENS, maxItems 29) }`; model instance cached like `getVoiceModel`.
- [ ] **Step 4: Run** the file, `pnpm lint` and `pnpm vitest run src/services` — PASS; voice service tests untouched and green.
- [ ] **Step 5: Commit** `feat(photo-meal): add the Gemini photo call`.

### Task 5: Photos in the hook

**Files:**
- Modify: `src/hooks/useVoiceMeal.ts`
- Test: `src/hooks/useVoiceMeal.photo.test.ts` (new file, same mocks as `useVoiceMeal.test.ts` plus `vi.mock('../services/photo-meal-ai')` and `vi.mock('../utils/photo-prep', …)` keeping `MAX_PHOTOS`)

**Interfaces:**
- Consumes: `preparePhoto`, `PhotoUnreadableError`, `analysePhotos`, `preparePhotoMeal`.
- Produces on the hook's return: `analysePhotos(files: File[]): void`, `checkBrowser(): boolean`, `prepare(kind?: 'voice' | 'photo'): void`, `unreadablePhoto: number | null`, `lastKind: 'voice' | 'photo'`.

- [ ] **Step 1: Write the failing tests**:
  - `should prepare every photo, send them and hand up a draft built with defaultAmounts` (draft row has the default amount; `onDraft` called once; phase `analysing` then `done`).
  - `should report the unreadable photo and send nothing` (`preparePhoto` rejects `PhotoUnreadableError(2)` → phase `error`, `error 'photo-unreadable'`, `unreadablePhoto 2`, `canResend false`, `analysePhotos` service not called).
  - `should drop a late answer after Cancel during preparation`.
  - `should retry with the prepared photos, not re-preparing them`.
  - `should refuse offline` (`error 'offline'`), `should refuse a browser without AbortSignal.any` (`checkBrowser()` false, `error 'browser-unsupported'`), `should ignore a second batch while busy`.
  - `should classify a failed photo chunk import as outdated`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** `run(input: MealInput, saidAt)` picks `analysePhotos` from `import('../services/photo-meal-ai')` for `kind 'images'` and adds `defaultAmounts: true` to the draft context; `analysePhotos(files)` sets `analysing` and the token first, prepares photos one at a time (`preparePhoto(file, i + 1)`), checks the token after each, then `run({ kind: 'images', images })`; `unreadablePhoto` kept in `OwnState`.
- [ ] **Step 4: Run** the new file and `useVoiceMeal*.test.ts` — PASS, voice tests untouched.
- [ ] **Step 5: Commit** `feat(photo-meal): analyse a batch of photos in useVoiceMeal`.

### Task 6: Photo button, tray and form wiring

**Files:**
- Create: `src/components/PhotoTray.tsx`, `src/components/PhotoTray.test.tsx`
- Modify: `src/components/VoiceMealInput.tsx`, `src/components/VoiceMealInput.module.css`, `src/utils/voice-meal-errors.ts` (`PHOTO_ERROR_MESSAGES`), `src/components/EventModal.tsx` (busy kind → Save label), `src/components/EventModal/MealFields.tsx` (`onVoiceBusyChange` type)
- Test: `src/components/VoiceMealInput.photo.test.tsx` (new, mocks `useVoiceMeal` like `VoiceMealInput.test.tsx`), `src/components/EventModal.test.tsx` (Save label)

**Interfaces:**
- Consumes: Task 5 hook API; `MAX_PHOTOS`.
- Produces: `PhotoTray({ photos: File[]; max: number; disabled: boolean; onAdd(): void; onRemove(index: number): void; onCancel(): void; onAnalyse(): void })`; `VoiceMealInput` prop `onBusyChange?: (busy: boolean, kind: 'voice' | 'photo') => void`.

Use the `frontend-design` skill for the visual pass; the toolbar must fit 360 px (shorten *Type instead* to *Type* only if it does not).

- [ ] **Step 1: Write the failing tests**:
  - PhotoTray: thumbnails via object URLs, revoked on remove and unmount; `Remove photo 2` removes index 1; `Analyse 1 photo` / `Analyse 3 photos`; at `max`, Add disabled and `6 photos max` shown; Cancel calls `onCancel`.
  - VoiceMealInput photo: `should open the picker on Photo` (hidden `input[type=file][accept="image/*"][multiple]` without `capture` receives a click); `should not open the picker when the browser is refused` (`checkBrowser` → false); `should show the tray after picking and keep only 6` (pick 8 → 6 thumbnails + note); `should send the photos on Analyse` (`analysePhotos` called with the files); `should clear the tray once the draft lands`; `should keep the tray and show "Couldn't read photo 2…" on photo-unreadable`; `should show Read: « … » and both photo hints`; `should use the photo auth message` (`Photos couldn't verify this app…`); Photo disabled offline, while busy, and when `disabled`; Dictate disabled while photos are busy; `should report busy with kind 'photo'`.
  - EventModal: `should label Save "· analysing…" while photos are analysed` (and still `· dictating…` for voice).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement**, the Camera icon from `lucide-react`, the tray as the panel while photos are staged and nothing is busy.
- [ ] **Step 4: Run** `pnpm vitest run src/components` — PASS, existing VoiceMealInput/EventModal tests untouched.
- [ ] **Step 5: Visual check** on the dev server at 360 px and 390 px wide, light and dark: toolbar on one row, tray readable, 44 px targets.
- [ ] **Step 6: Commit** `feat(photo-meal): Photo button and tray in the meal form`.

### Task 7: Photo eval

**Files:**
- Modify: `src/utils/voice-meal-eval.ts`, `src/dev/VoiceMealEvalPage.tsx` (extract the report table into `src/dev/EvalReportView.tsx`), `src/App.tsx` (dev-only route `/dev/photo-eval`)
- Create: `src/dev/PhotoMealEvalPage.tsx`
- Test: `src/utils/voice-meal-eval.test.ts`

**Interfaces:**
- Produces: `PhotoEvalExpectation = { files: string[]; items: (ExpectedItem & { optional?: true })[]; labelAllergens?: Allergen[] }`; `parsePhotoEvalExpectations(text: string): PhotoEvalExpectation[]`; `scoreEvalCase` accepting items with `optional` (an optional item matched by a filled food removes it from extra and counts nothing; unmatched, it counts nothing); `EvalCaseScore` += `labelRight`, `labelExpected`, `labelFalse` (0 unless the expectation states `labelAllergens`); `EvalSummary` += `labelRecall: number | null`, `labelFalse: number`, `promptTokensPerCase: number | null`.

- [ ] **Step 1: Write the failing tests**: optional item matched → not extra, not correct; optional unmatched → not missed; non-optional behaviour unchanged (existing tests); label recall/false counts; `parsePhotoEvalExpectations` requires a non-empty `files` string list, validates `optional` (boolean) and `labelAllergens` (allergen keys), and reuses the item checks; `summarizeEval` pass rule unchanged.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** The page mirrors the voice page: pick images + `photo-expectations.json`, per case `preparePhoto` each file in order, `analysePhotos`, `toVoiceDraft` with `defaultAmounts: true`, score, show tokens per case; same pacing.
- [ ] **Step 4: Run** `pnpm vitest run src/utils/voice-meal-eval.test.ts`, `pnpm tsc -b`, `pnpm lint` — PASS.
- [ ] **Step 5: Commit** `feat(photo-meal): dev-only photo eval`.

### After the tasks (not a code task)

- Full suite, `pnpm tsc -b`, `pnpm lint`, `pnpm build`; note the main-chunk size before/after (photo code outside the lazy chunk must stay small).
- Independent reviews (fresh agents): correctness and regressions, security, performance and bundle, UX and accessibility.
- Eval on the user's photos (`eval/photos.md`), ship bar per the spec; then PR, CI, merge.
