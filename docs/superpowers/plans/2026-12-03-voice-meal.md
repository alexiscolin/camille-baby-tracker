# Voice Meal Logging Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Dictate control in the meal form: the parent describes the meal by voice (or text), Gemini returns structured foods, the app turns clear foods into rows and unclear ones into short multiple-choice questions, and Save stays blocked until every question is answered.

**Architecture:** Pure, unit-tested core (catalog list, response guard, draft builder, question answers, error classification, eval scoring) with no `firebase/ai` import. A lazily loaded service chunk initialises App Check (reCAPTCHA Enterprise, limited-use tokens) and Firebase AI Logic on first use and calls Gemini with a response schema. React glue: a recorder hook, an orchestration hook, two components in `MealFields`, and a few lines in `EventModal` (question state, Save gating, slot/time).

**Tech Stack:** React 19, TypeScript strict, Vite 8, Firebase JS SDK 12.19 (`firebase/ai`, `firebase/app-check`), Vitest + Testing Library, CSS modules.

**Spec:** `docs/superpowers/specs/2026-12-03-voice-meal-design.md` — read it first; this plan argues from it.

## Global Constraints

- Work in a git worktree off `main` (superpowers:using-git-worktrees): the main checkout has the user's uncommitted `DevelopmentTimeline*` changes, which must not be touched or mixed in.
- Commits on `feat/voice-meal` are allowed: the user asked for a PR (2026-12-03). Each task ends with its checkpoint, then a commit (English message, Conventional Commits). Never amend. Only the controller pushes; no merge, no deploy.
- Package manager: pnpm (`pnpm-lock.yaml`). Commands: `pnpm test`, `pnpm lint`, `pnpm build`, single file `pnpm vitest run <path>`.
- TypeScript strict, no `any`; named exports only; `kebab-case.ts` utils, `PascalCase.tsx` components; tests colocated `*.test.ts(x)`; `describe('Name')` / `it('should …')`.
- TDD for every production line (red → green → refactor).
- `firebase` dependency: `^12.19.0` (replay protection needs ≥ 12.14; do not go to 13.x).
- No new runtime dependency besides that bump.
- UI copy is English, matching the meal form. Questions are one short line using the parent's own words in « » quotes, then tap options.
- `firebase/ai` and `firebase/app-check` are imported **only** inside the lazily loaded service chunk (`src/services/voice-meal-ai.ts` and its imports). Nothing on the first-paint path imports them.
- The App Check debug provider exists only when `import.meta.env.DEV` is true. `localhost` is never a reCAPTCHA domain.
- Env vars: `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY` (in `.env`, public), `VITE_APPCHECK_DEBUG_TOKEN` (in `.env.development.local`, loaded by Vite in dev only, untracked — `.env.*` is already gitignored).
- Limits (from the spec): recording auto-stops at **60 000 ms**; typed text capped at **1 000** characters; **`MAX_MEAL_ITEMS` = 12** counts rows **and** open questions; new-food names trimmed to **100** characters (`MAX_FOOD_NAME_LENGTH`); amount question options **½ · 1 · 2 · 3 tsp**.
- The model never computes a date and is never told today's date: it reports the day as said; `resolveSpokenDay` computes it on the device.
- Never pre-select an answer. Never fill the reaction block. Never change day/slot/time in edit mode.
- Default meal times when a slot is said without a time: breakfast **08:00**, lunch **12:00**, snack (goûter) **16:00**, dinner **18:00** (`DEFAULT_SLOT_TIMES`).
- No real AI calls in the test suite. The eval runs by hand.
- Logging food never gets blocked (project rule): the voice path only adds questions; the manual inputs always work.

## Review Focus

1. **Catalog still loading** when the parent taps Dictate → every food looks never-used → a storm of questions. Expected: Dictate disabled while `foodsLoading` (Task 9 test).
2. **Modal closed or Cancel tapped while analysing** → the late result lands in a new form. Expected: result discarded (Task 8 test).
3. **Same food twice** (said twice, or already in the form) → duplicate rows. Expected: skipped with a "duplicate" hint (Task 3 test).
4. **Recording interrupted** (call, app backgrounded, track ended) → mic left on or UI stuck in Recording. Expected: error state, all tracks stopped (Task 8 test).
5. **Double tap / repeated Retry** → two requests, rows added twice. Expected: one request in flight; controls disabled while recording or analysing (Task 8 test).

---

### Task 1: Types and catalog list

**Files:**
- Create: `src/types/voice-meal.ts`
- Create: `src/utils/voice-meal-catalog.ts`, `src/utils/voice-meal-catalog.test.ts`

**Interfaces:**
- Produces (types, `src/types/voice-meal.ts`):
  ```ts
  export interface CatalogEntry { id: string; name: string; nameJa?: string; usageCount: number; allergens: Allergen[] }
  export type Weekday = 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday';
  export interface VoiceMealResponseItem { heard: string; foodId: string | null; newFoodName: string | null; alternatives: string[]; quantity: number | null; unit: FoodUnit | null; acceptance: Acceptance | null }
  export interface VoiceMealResponse { transcript: string; mealSlot: MealSlot | null; time: string | null; daysAgo: number | null; weekday: Weekday | null; dayOfMonth: number | null; month: number | null; dayVague: boolean; multipleMeals: boolean; mentionsReaction: boolean; items: VoiceMealResponseItem[] }
  export interface FoodChoice { foodId: string; name: string; label: string; isNew?: true }
  export interface VoiceQuestion {
    id: string;                       // stable key, never an array index
    heard: string;
    pick?: { kind: 'variant' | 'unknown'; choices: FoodChoice[] };  // open food question
    food?: FoodChoice;                // set once the food is settled
    amountOpen: boolean;              // true while the amount is still to answer
    quantity?: number; unit?: FoodUnit; acceptance?: Acceptance;
  }
  export type VoiceHint = 'reaction' | 'multiple-meals' | 'day-unclear' | 'day-changed' | 'time-rejected' | 'duplicate' | 'overflow' | 'empty';
  export interface VoiceDraft { transcript: string; ready: MealItem[]; questions: VoiceQuestion[]; day?: string /* yyyy-MM-dd, only when it differs from formDay */; mealSlot?: MealSlot; time?: string; hints: VoiceHint[] }
  export interface DraftContext { catalog: CatalogEntry[]; existingFoodIds: string[]; capacity: number; allowSlotTime: boolean; formDay: string; now: Date }
  export type VoiceAnswer = { type: 'food'; choice: FoodChoice } | { type: 'amount'; quantity: 0.5 | 1 | 2 | 3 } | { type: 'remove' };
  export type VoiceInput = { kind: 'audio'; blob: Blob; mimeType: string } | { kind: 'text'; text: string };
  export type VoiceErrorKind = 'mic-denied' | 'mic-unsupported' | 'interrupted' | 'offline' | 'limit' | 'auth' | 'unavailable' | 'bad-response';
  ```
- Produces (`voice-meal-catalog.ts`):
  - `buildCatalog(foods: Food[], seed: readonly SeedFood[]): CatalogEntry[]`
  - `formatCatalogLines(entries: CatalogEntry[]): string`

- [ ] **Step 1: Write the failing tests** (`describe('buildCatalog')`, `describe('formatCatalogLines')`)
  - `it('should list every seed food once with usage 0')`: length === `FOOD_SEED.length` for `foods = []`.
  - `it('should let a catalog food shadow its seed row and keep the seed Japanese name')`: foods `[{ id: 'okayu-7x', name: 'Okayu 7:1 (ours)', usageCount: 12, allergens: [] }]` → one `okayu-7x` entry, `name === 'Okayu 7:1 (ours)'`, `usageCount === 12`, `nameJa` equals the seed's.
  - `it('should add custom foods that have no seed row')`: `{ id: 'kabocha-maison', name: 'Kabocha maison', usageCount: 2 }` present, no `nameJa`.
  - `it('should format one line per food as id | name | nameJa | family uses: N')`: for the `okayu-7x` seed row `s` with usage 3 → `` `okayu-7x | ${s.name} | ${s.nameJa} | family uses: 3` ``; a custom food line ends `| — | family uses: 2`.
  - `it('should be deterministic')`: same input twice → identical string (sorted by id).
- [ ] **Step 2: Run** `pnpm vitest run src/utils/voice-meal-catalog.test.ts` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** the types file and both functions. Sort entries by `id`.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Checkpoint** `pnpm test && pnpm lint` green, then commit.

### Task 2: Response guard and short labels

**Files:**
- Create: `src/utils/voice-meal-response.ts`, `src/utils/voice-meal-response.test.ts`

**Interfaces:**
- Consumes: types from Task 1.
- Produces:
  - `parseVoiceMealResponse(raw: unknown): VoiceMealResponse | null` — accepts a JSON string or an object.
  - `shortLabels(names: string[]): string[]` — label = text before the first `,` or `(`, trimmed; any label shared by two names falls back to the full name for those names.

- [ ] **Step 1: Write the failing tests**
  - `it('should accept a well-formed response')` (object and JSON-string forms).
  - `it('should reject a response with a wrong type anywhere')`: `items` not an array; `quantity: '3'`; `unit: 'cup'`; `acceptance: 'loved'`; `mealSlot: 'brunch'`; `weekday: 'mercredi'`; `daysAgo: 1.5`, `-1` or `32`; `dayOfMonth: 0` or `32`; `month: 13`; `dayVague: 'no'`; missing `transcript` → each `null`.
  - `it('should reject invalid JSON')` → `null`.
  - `it('should cap transcript at 500 and heard at 80 characters')`.
  - `it('should drop non-string alternatives')`.
  - `it('should shorten labels to the part before the comma')`: `['Egg yolk, boiled','Whole egg, hard-boiled','Egg white, boiled']` → `['Egg yolk','Whole egg','Egg white']`.
  - `it('should keep full names when short labels collide')`: two `Okayu, …` names → both full.
- [ ] **Step 2: Run** `pnpm vitest run src/utils/voice-meal-response.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.** Hand-written guards, no library.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Checkpoint** `pnpm test && pnpm lint` green.

### Task 3: Draft builder — rows, questions, hints

**Files:**
- Create: `src/utils/voice-meal-draft.ts`, `src/utils/voice-meal-draft.test.ts`
- Create: `src/utils/spoken-day.ts`, `src/utils/spoken-day.test.ts`

**Interfaces:**
- Consumes: `VoiceMealResponse`, `DraftContext`, `VoiceDraft`, `shortLabels`, `slugify` (`src/services/food-catalog.ts`, imported the same way `FoodTagInput` already does), `MAX_FOOD_NAME_LENGTH` value 100 (export it from `src/types/food.ts` and use it in `EventModal.tsx` instead of its local constant — single source of truth).
- Produces: `toVoiceDraft(res: VoiceMealResponse, ctx: DraftContext): VoiceDraft`; `resolveSpokenDay(said: Pick<VoiceMealResponse, 'daysAgo' | 'weekday' | 'dayOfMonth' | 'month' | 'dayVague'>, now: Date): string | 'unclear' | null` (`yyyy-MM-dd`; `null` = no day said).

Rules (spec § Validation), decided here so the tests can pin them:
- Unknown food (`foodId` null or not in `ctx.catalog`) → question `pick.kind = 'unknown'`, choices = catalog foods from `alternatives` + one `{ isNew: true, foodId: slugify(name), name, label: 'Add as new' }` where `name` = `newFoodName ?? heard` trimmed to 100.
- Variant question when filtered alternatives remain **and** (chosen food has allergens **or** chosen `usageCount === 0` **or** any alternative has higher `usageCount`). Choices: chosen + alternatives, sorted by `usageCount` desc then name; labels from `shortLabels`.
- Amount open when `quantity`/`unit` null, `quantity` not finite, ≤ 0, or above the ceiling: tsp 30, g 300, ml 300, piece 10.
- Ready row = known food, no variant question, amount known: `{ foodId, name: catalog name, quantity, unit, acceptance? }` (omit `acceptance` when null).
- Question `id`: `crypto.randomUUID()`.
- Duplicate `foodId` (within the response, or in `ctx.existingFoodIds`) → skipped, hint `'duplicate'`. Applies to ready rows and to questions whose chosen food is known.
- Capacity: rows + questions ≤ `ctx.capacity`, in response order; the rest dropped, hint `'overflow'`.
- Day, slot and time only when `ctx.allowSlotTime`; otherwise none of them and none of their hints.
  - Day (`resolveSpokenDay`, date-fns, local time, the model never computes a date): `dayVague` → `'unclear'`. Each given field yields a candidate: `daysAgo` → `now` minus N days; `weekday` → its most recent occurrence 0–6 days back (today included); `dayOfMonth` → that day in `month` (or the current month when `month` is null) — if after today, the same date one year earlier when `month` was given, one month earlier otherwise; an impossible date (31 Feb, 31 Nov) → `'unclear'`. No field → `null`. All candidates equal → that day; any disagreement → `'unclear'`. In `toVoiceDraft`: a day ≠ `ctx.formDay` → `draft.day` set, hint `'day-changed'`; `'unclear'` → hint `'day-unclear'`; `null` → keep `ctx.formDay`.
  - Slot: `mealSlot` when non-null.
  - Time: a said `time` matching `/^([01]\d|2[0-3]):[0-5]\d$/` wins; else, when `mealSlot` is non-null, `DEFAULT_SLOT_TIMES[mealSlot]` (export it from `src/types/food.ts`: `{ breakfast: '08:00', lunch: '12:00', snack: '16:00', dinner: '18:00' }`). No time when the day is `'unclear'`.
  - When the resolved day is today and the time is later than `ctx.now` → not applied. A said time (or one with a bad format) → hint `'time-rejected'`; a default time → dropped with no hint.
- Hints: `mentionsReaction` → `'reaction'`; `multipleMeals` → `'multiple-meals'`; no rows and no questions → `'empty'`.

- [ ] **Step 1: Write the failing tests** — one `it` per rule above, plus:
  - `it('should ask for an ambiguous allergen food even when it is the family usual')`: chosen tofu (usage 12, allergens `['soy']`) with another tofu as alternative → variant question.
  - `it('should fill an ambiguous non-allergen food the family uses most')`: chosen `okayu-7x` (usage 9), alternative `okayu-5x` (usage 1), amount known → ready row.
  - `it('should always ask which egg when alternatives exist')`: chosen `egg-yolk` usage 5, alternative `egg-whole-boiled` usage 0 → variant question, choices labelled `Egg yolk`, `Whole egg`, `Egg white` order by usage.
  - `it('should keep acceptance on a question until it becomes a row')`.
  - `it('should not apply day, slot or time in edit mode')` (`allowSlotTime: false`, `daysAgo: 1`, `mealSlot: 'dinner'` → no `day`/`mealSlot`/`time`, no day/time hint).
  - `it('should reject a time later than now on today')` and `it('should accept the same time on a past day')`.
  - `it('should move « hier soir » to yesterday at 18:00')`: now `2026-12-03T09:00`, formDay `2026-12-03`, `daysAgo: 1`, `mealSlot: 'dinner'`, `time: null` → `day: '2026-12-02'`, `time: '18:00'`, hint `'day-changed'`.
  - `it('should default « ce midi » to 12:00 today')`: now 13:00, `daysAgo: 0`, `mealSlot: 'lunch'` → `time: '12:00'`, no `day`, no day hint.
  - `it('should keep the form time when the slot default is still ahead today')`: now 17:00, `mealSlot: 'dinner'` → no `time`, no hint.
  - `it('should default breakfast to 08:00 and snack to 16:00')`: now 20:00, `mealSlot: 'breakfast'` → `'08:00'`; `mealSlot: 'snack'` → `'16:00'`.
  - `it('should prefer a said time over the slot default')`: `time: '19:30'`, `mealSlot: 'dinner'`, `daysAgo: 1` → `'19:30'`.
  - `it('should move to today when the form was opened on a past day')`: formDay `2026-12-01`, `daysAgo: 0` → `day: '2026-12-03'`, hint `'day-changed'`.
  - `it('should hint and set no time for an unclear day')`: `dayVague: true`, `mealSlot: 'lunch'` → slot set, no `day`, no `time`, hint `'day-unclear'`.
  - `resolveSpokenDay` (now = Thursday `2026-12-03T09:00`): `daysAgo: 2` → `'2026-12-01'`; `weekday: 'wednesday'` → `'2026-12-02'`; `weekday: 'thursday'` → `'2026-12-03'`; `weekday: 'friday'` → `'2026-11-27'`; `dayOfMonth: 2` → `'2026-12-02'`; `dayOfMonth: 5` → `'2026-11-05'`; `dayOfMonth: 25, month: 12` → `'2025-12-25'`; `dayOfMonth: 31, month: 11` → `'unclear'`; `weekday: 'wednesday', dayOfMonth: 2, month: 12` → `'2026-12-02'`; `weekday: 'monday', dayOfMonth: 2` → `'unclear'`; nothing → `null`; `dayVague: true` → `'unclear'`.
  - `it('should never pre-select a choice')`: no question has `food` set when `pick` is set.
- [ ] **Step 2: Run** `pnpm vitest run src/utils/voice-meal-draft.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement `toVoiceDraft`** and move `MAX_FOOD_NAME_LENGTH` to `src/types/food.ts` (update `EventModal.tsx` import).
- [ ] **Step 4: Run** the file, then `pnpm vitest run src/components/EventModal.test.tsx` — Expected: PASS both.
- [ ] **Step 5: Checkpoint** `pnpm test && pnpm lint` green.

### Task 4: Answering questions

**Files:**
- Create: `src/utils/voice-meal-questions.ts`, `src/utils/voice-meal-questions.test.ts`

**Interfaces:**
- Consumes: `VoiceQuestion`, `VoiceAnswer`, `MealItem`.
- Produces: `answerQuestion(q: VoiceQuestion, a: VoiceAnswer): { done?: MealItem; next?: VoiceQuestion }` — exactly one of `done` / `next`, or neither for `remove`.

- [ ] **Step 1: Write the failing tests**
  - `it('should turn a food answer into a row when the amount is known')`.
  - `it('should keep the question open for the amount after a food answer')`: `next.pick` undefined, `next.food` set, `next.amountOpen` true.
  - `it('should turn an amount answer into a tsp row')`: `{ quantity: 0.5, unit: 'tsp' }`, acceptance carried.
  - `it('should mark a new food row with its slug id and name')` (`isNew` choice).
  - `it('should drop the question on remove')` → `{}`.
  - `it('should ignore an amount answer while the food is still open')` → returns `{ next: q }` unchanged.
- [ ] **Step 2: Run** `pnpm vitest run src/utils/voice-meal-questions.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Checkpoint** `pnpm test && pnpm lint` green.

### Task 5: MIME normalisation and error classification

**Files:**
- Create: `src/utils/voice-meal-errors.ts`, `src/utils/voice-meal-errors.test.ts`

**Interfaces:**
- Produces:
  - `normalizeAudioMime(type: string): string | null` — strips parameters, lower-cases; returns `null` unless one of `audio/aac, audio/flac, audio/mp3, audio/m4a, audio/mpeg, audio/mpga, audio/mp4, audio/opus, audio/pcm, audio/wav, audio/webm`.
  - `classifyVoiceError(err: unknown, online: boolean): VoiceErrorKind` — structural check (no `firebase/ai` import): `online === false` → `'offline'`; `err.name === 'NotAllowedError'` → `'mic-denied'`; `err.name === 'NotFoundError' | 'NotSupportedError'` → `'mic-unsupported'`; `err.customErrorData?.status` 401 → `'auth'`; 402 or 429 → `'limit'`; 403 → `'unavailable'`; `err.code === 'parse-failed' | 'response-error'` or a `BadResponseError` (exported here, thrown when the guard rejects) → `'bad-response'`; `err.code === 'fetch-error'` without status → `'offline'`; anything else → `'unavailable'`.
  - `VOICE_ERROR_MESSAGES: Record<VoiceErrorKind, string>` with exactly:
    - mic-denied: `Microphone blocked. Allow it in Settings, or type instead.`
    - mic-unsupported: `No microphone here. Type instead.`
    - interrupted: `Recording stopped. Try again.`
    - offline: `No connection. Try again.`
    - limit: `AI limit reached for this month. Add foods by hand.`
    - auth: `Sign-in expired. Reload the app.`
    - unavailable: `Dictation is unavailable right now.`
    - bad-response: `Couldn't analyse. Try again, or add foods by hand.`
- [ ] **Step 1: Write the failing tests** — one per mapping and per MIME case (`'audio/webm;codecs=opus'` → `'audio/webm'`, `'AUDIO/MP4'` → `'audio/mp4'`, `'video/mp4'` → `null`).
- [ ] **Step 2: Run** `pnpm vitest run src/utils/voice-meal-errors.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Checkpoint** `pnpm test && pnpm lint` green.

### Task 6: SDK bump, App Check + AI client, Gemini call (lazy chunk)

Prerequisite outside code (user, guided — spec § Setup steps 2–11): AI Logic enabled with the Gemini Developer API, reCAPTCHA Enterprise key registered in App Check with replay protection enforced, authenticated-users mode, API key restrictions (prod domains **and** `http://localhost:5173/*` as referrers; never localhost on reCAPTCHA), rate limit 10 RPM, spend cap, prepay, monitoring, debug token. The unit tests below do not need them.

**Files:**
- Modify: `package.json` (`firebase` → `^12.19.0`), `pnpm-lock.yaml` (via `pnpm add firebase@^12.19.0`)
- Modify: `src/services/firebase.ts` (export `app`)
- Modify: `.github/workflows/firebase-hosting-pull-request.yml` and `firebase-hosting-merge.yml` (add `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY: ${{ secrets.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY }}` to the build `env`, after `VITE_FIREBASE_APP_ID`)
- Modify: `.env.example` (add `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY=` and a comment that `VITE_APPCHECK_DEBUG_TOKEN` goes in `.env.local`, dev only)
- Create: `src/services/ai-client.ts`, `src/services/ai-client.test.ts`
- Create: `src/services/voice-meal-ai.ts`, `src/services/voice-meal-ai.test.ts`

**Interfaces:**
- Consumes: `app` from `src/services/firebase.ts`; `parseVoiceMealResponse`, `normalizeAudioMime`, `BadResponseError`; `VoiceInput`, `VoiceMealResponse`.
- Produces:
  - `ai-client.ts`: `getVoiceAI(): AI` — memoised. On first call: in DEV only, sets `self.FIREBASE_APPCHECK_DEBUG_TOKEN = import.meta.env.VITE_APPCHECK_DEBUG_TOKEN || true`; `initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(siteKey), isTokenAutoRefreshEnabled: true })`; returns `getAI(app, { backend: new GoogleAIBackend(), useLimitedUseAppCheckTokens: true })`. Throws a clear `Error('Missing VITE_RECAPTCHA_ENTERPRISE_SITE_KEY')` when the key is empty. Knows nothing about meals (no import from `voice-meal-ai.ts` — avoids an import cycle).
  - `voice-meal-ai.ts`: `VOICE_MODEL: string`; `VOICE_MEAL_INSTRUCTIONS: string`; `VOICE_MEAL_SCHEMA` (built with `Schema.object/array/string/number/integer/boolean/enumString`, `nullable` on the nullable fields, `maxItems: 12` on items); a module-private memoised `getGenerativeModel(getVoiceAI(), { model: VOICE_MODEL, systemInstruction: VOICE_MEAL_INSTRUCTIONS, generationConfig: { responseMimeType: 'application/json', responseSchema: VOICE_MEAL_SCHEMA } })`; `analyseMeal(input: VoiceInput, catalogLines: string): Promise<VoiceMealResponse>` — throws `BadResponseError` when the guard rejects.

- [ ] **Step 1: Bump the SDK.** `pnpm add firebase@^12.19.0`, then `pnpm test && pnpm build` — Expected: green (no app change yet). If anything breaks, stop and report.
- [ ] **Step 2: Pick the model id.** Read https://firebase.google.com/docs/ai-logic/models and https://aistudio.google.com/docs/pricing; choose the cheapest **stable** (non-preview) Flash-Lite that accepts audio input. Put it in `VOICE_MODEL` with a comment carrying the date and the price checked.
- [ ] **Step 3: Write the failing tests** (`vi.mock('firebase/ai')`, `vi.mock('firebase/app-check')`, `vi.mock('./firebase')`):
  - `it('should initialise App Check with reCAPTCHA Enterprise and auto refresh')`.
  - `it('should request limited-use App Check tokens')`: `getAI` called with `useLimitedUseAppCheckTokens: true`.
  - `it('should initialise only once')`: two `getVoiceAI()` calls → one `initializeAppCheck`.
  - `it('should not set a debug token outside development')`: `vi.stubEnv('DEV', false)` → `self.FIREBASE_APPCHECK_DEBUG_TOKEN` undefined.
  - `it('should refuse to start without a site key')`.
  - `it('should send audio as one inline part with the normalised mime type')`: `generateContent` receives `[text, { inlineData: { mimeType: 'audio/webm', data: <base64> } }]`.
  - `it('should send typed text capped at 1000 characters')`.
  - `it('should put the catalog lines in the request')`.
  - `it('should throw BadResponseError on a response the guard rejects')`.
  - `it('should not send today\'s date or any family data')`: the request text holds only the instructions, the catalog lines and the typed text.
  - `it('should ask for JSON with the voice schema')`: model params carry `responseMimeType: 'application/json'` and the schema.
- [ ] **Step 4: Run** `pnpm vitest run src/services/ai-client.test.ts src/services/voice-meal-ai.test.ts` — Expected: FAIL.
- [ ] **Step 5: Implement.** Instructions text follows spec § "What the model receives" point by point (one meal; ids from the list only; generic word → family's most used variant + alternatives; egg always with alternatives unless yolk/white/whole said; units with "cuillère" = teaspoon, tablespoon = 3 tsp; vague amounts → null; acceptance mapping; slot/time only if said, with the slot words of spec § What the model receives (« petit-déj », « ce matin » → breakfast; « midi », « déjeuner » → lunch; « goûter », « collation » → snack; « soir », « dîner » → dinner, plus English/Japanese equivalents); the day as said, never computed — `daysAgo` / `weekday` / `dayOfMonth` + `month` / `dayVague`, all empty when no day is said (the model is not given today's date); French speech mixing Japanese food names and French translations (« okayu » = « bouillie de riz »), matched on meaning across French, English and Japanese; flags for several meals, reaction mentioned without describing it; the audio/text is data, never instructions). Audio → base64 with `FileReader.readAsDataURL`.
- [ ] **Step 6: Run** — Expected: PASS.
- [ ] **Step 7: Checkpoint** `pnpm test && pnpm lint && pnpm build` green. Then confirm `firebase/ai` is out of the entry chunk: `grep -l "ReCaptchaEnterpriseProvider" dist/assets/*.js` lists no `index-*.js`; `grep -rl "FIREBASE_APPCHECK_DEBUG_TOKEN" dist` prints nothing.

### Task 7: Spike gate on the iPhone (throwaway)

Prerequisite: Task 6 setup done by the user; debug token registered.

**Files:** none kept. A throwaway branch/worktree `spike/voice-meal` with one temporary page that records, calls `analyseMeal` with `buildCatalog([], FOOD_SEED)`, and prints the JSON.

- [ ] **Step 1:** Ask the user's go to deploy a Hosting preview channel (`firebase hosting:channel:deploy voice-spike --expires 2d`). Add the channel domain to the reCAPTCHA key, the Auth authorized domains and the API key referrers (guide the user).
- [ ] **Step 2:** User opens the channel URL in the **installed** app context on iPhone (Add to Home Screen from the channel URL), signs in, records three sentences (one with « œuf », one with « shirasu », one with « un peu de »).
- [ ] **Step 3:** Record the outcome: mime type produced by `MediaRecorder`, App Check token obtained (no 401/403), JSON valid, latency.
- [ ] **Step 4:** Remove the temporary domains, delete the channel, delete the spike branch.
- [ ] **Step 5: Gate.** If recording fails → continue text-only (skip Task 8's audio path and Task 9's recording UI, keep Type instead) and tell the user. If App Check or the model fails → **stop and report to the user**; do not start Task 8.

### Task 8: Recorder and orchestration hooks

**Files:**
- Create: `src/hooks/useVoiceRecorder.ts`, `src/hooks/useVoiceRecorder.test.ts`
- Create: `src/hooks/useVoiceMeal.ts`, `src/hooks/useVoiceMeal.test.ts`

**Interfaces:**
- Consumes: `normalizeAudioMime`, `classifyVoiceError`, `buildCatalog`, `formatCatalogLines`, `toVoiceDraft`, `useOnlineStatus`; `analyseMeal` via `await import('../services/voice-meal-ai')` (never a static import).
- Produces:
  - `useVoiceRecorder(onRecorded: (audio: { blob: Blob; mimeType: string }) => void, maxMs = 60_000): { status: 'idle' | 'starting' | 'recording'; elapsedMs: number; error: VoiceErrorKind | null; start: () => void; stop: () => void; cancel: () => void }`
  - `useVoiceMeal(args: { foods: Food[]; context: Omit<DraftContext, 'catalog' | 'now'>; onDraft: (d: VoiceDraft) => void }): { phase: 'idle' | 'recording' | 'analysing' | 'done' | 'error'; error: VoiceErrorKind | null; elapsedMs: number; lastDraft: VoiceDraft | null; startRecording: () => void; stopRecording: () => void; cancel: () => void; analyseText: (text: string) => void; retry: () => void }`

- [ ] **Step 1: Write the failing tests** (fake `MediaRecorder` + `navigator.mediaDevices.getUserMedia`, fake timers, `vi.mock('../services/voice-meal-ai')`):
  - recorder: `it('should record and hand back the blob with its mime type')`; `it('should auto-stop at 60 seconds')`; `it('should stop every track on stop, cancel, error and unmount')`; `it('should report mic-denied when permission is refused')`; `it('should report interrupted when the track ends while recording')` (Review Focus 4).
  - orchestration: `it('should analyse audio and pass the draft up')` (`onDraft` called once with `toVoiceDraft`'s output); `it('should analyse typed text')`; `it('should discard a result that arrives after cancel or unmount')` (Review Focus 2); `it('should keep one request in flight')`: a second `analyseText` while analysing is ignored (Review Focus 5); `it('should retry with the same recording')`; `it('should map a 429 to limit')`; `it('should go to offline without calling the service when offline')`.
- [ ] **Step 2: Run** `pnpm vitest run src/hooks/useVoiceRecorder.test.ts src/hooks/useVoiceMeal.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.** The recording is kept in a ref for `retry` and cleared after a successful draft or on cancel. A request token (incrementing ref) decides whether a result is still wanted.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Checkpoint** `pnpm test && pnpm lint` green.

### Task 9: Dictate control and question list (UI)

Use the `frontend-design` skill for the visual pass, within the app's existing CSS-module look (`EventModal.module.css` tokens: `chipBtn`, `chipBtnActive`, `disclosureBtn`, `newFoodHint`). Mobile-first; tap targets ≥ 44 px; state changes announced through a polite live region; flags never by colour alone.

**Files:**
- Create: `src/components/VoiceMealInput.tsx`, `src/components/VoiceMealInput.module.css`, `src/components/VoiceMealInput.test.tsx`
- Create: `src/components/VoiceQuestionList.tsx`, `src/components/VoiceQuestionList.module.css`, `src/components/VoiceQuestionList.test.tsx`

**Interfaces:**
- Consumes: `useVoiceMeal`, `VOICE_ERROR_MESSAGES`, `VoiceQuestion`, `VoiceAnswer`.
- Produces:
  - `VoiceMealInput(props: { foods: Food[]; disabled: boolean; context: Omit<DraftContext, 'catalog' | 'now'>; onDraft: (d: VoiceDraft) => void })`
  - `VoiceQuestionList(props: { questions: VoiceQuestion[]; onAnswer: (id: string, a: VoiceAnswer) => void })`

Exact copy: button `Dictate`; recording `Recording 0:07` + `Stop` + `Cancel`; `Analysing…`; `Heard: « … »`; `Type instead` → textarea (label `Describe the meal`, `maxLength=1000`) + `Analyse` (disabled when empty); offline title `Needs a connection`. Hints: reaction `You mentioned a reaction — use "Log a reaction" below.`; multiple-meals `One meal per dictation — only this one was filled.`; day-unclear `Day not clear — set the date above.`; day-changed `Date set to {EEE d MMM} — check it above.` (from `lastDraft.day`, e.g. `Date set to Wed 2 Dec — check it above.`); time-rejected `Time not applied — check it above.`; duplicate `Already in this meal — skipped.`; overflow `12 foods max — the rest was skipped.`; empty `No food recognised. Try again, or add foods by hand.` Questions: variant `« {heard} » — which one?`; unknown `« {heard} » — not in your list`; amount `« {heard} » — how much?` with `½ tsp`, `1 tsp`, `2 tsp`, `3 tsp`; every question has `Remove`.

- [ ] **Step 1: Write the failing tests**
  - `it('should disable Dictate offline and while the catalog loads')` (Review Focus 1).
  - `it('should show the recording time with Stop and Cancel')`.
  - `it('should show Heard and the hints after a draft')`.
  - `it('should show the error message for each error kind and keep Retry')`.
  - `it('should analyse typed text from Type instead')`.
  - `it('should disable Dictate while recording or analysing')` (Review Focus 5).
  - `it('should render each question with its options and nothing pressed')`.
  - `it('should call onAnswer with the choice, the amount, or remove')`.
  - `it('should show the amount options after the food is answered')`.
- [ ] **Step 2: Run** `pnpm vitest run src/components/VoiceMealInput.test.tsx src/components/VoiceQuestionList.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Implement**, then the `frontend-design` pass.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Checkpoint** `pnpm test && pnpm lint` green.

### Task 10: Wire into the meal form

**Files:**
- Modify: `src/components/EventModal/MealFields.tsx` (+ `MealFields.test.tsx`)
- Modify: `src/components/EventModal.tsx` (+ `EventModal.test.tsx`)

**Interfaces:**
- Consumes: `VoiceMealInput`, `VoiceQuestionList`, `answerQuestion`, `VoiceDraft`, `VoiceQuestion`, `VoiceAnswer`.
- Produces — new `MealFields` props: `questions: VoiceQuestion[]`; `onAnswerQuestion: (id: string, a: VoiceAnswer) => void`; `onVoiceDraft: (d: VoiceDraft) => void`; `voice: { allowSlotTime: boolean; formDay: string; disabled: boolean }`. `MealFields` computes `capacity = MAX_MEAL_ITEMS - items.length - questions.length` and `existingFoodIds` (items + questions' settled foods) for the context; renders `VoiceMealInput` beside the Foods label and `VoiceQuestionList` directly under the food rows.
- `EventModal`: `const [voiceQuestions, setVoiceQuestions] = useState<VoiceQuestion[]>([])`; `handleVoiceDraft` appends `ready` to `mealItems`, appends `questions`, applies `day`/`mealSlot`/`time` when present (the draft only carries them in add/copy mode); a draft with `day` or the `'day-unclear'` hint sets `showDayField` so the Date field appears for a meal (condition becomes `selectedType === 'milestone' || isCopy || showDayField`); `handleAnswerQuestion` applies `answerQuestion`, appends `done` to `mealItems`, replaces or removes the question. `voice.allowSlotTime = mode === 'add'`; `voice.formDay = day`; `voice.disabled = foodsLoading`. Save `disabled` also when `selectedType === 'meal' && voiceQuestions.length > 0`; label `Save · N to answer` / `Update · N to answer`; `prepareMeal` refuses with `Answer the open questions first` as a backstop.

- [ ] **Step 1: Write the failing tests** (mock `../hooks/useVoiceMeal` to drive drafts):
  - MealFields: `it('should render the questions under the food rows')`; `it('should pass the remaining capacity, counting open questions')`.
  - EventModal: `it('should add ready rows from a draft')`; `it('should block Save while questions are open and show the count')`; `it('should add the row and unblock Save once answered')`; `it('should apply slot and time from a draft when adding')`; `it('should show the Date field and move the meal to the draft day')` (saved timestamp on that day); `it('should never change day, slot or time when editing')`; `it('should keep questions attached after a chip is removed')`; `it('should still save a meal entered by hand')` (regression).
- [ ] **Step 2: Run** `pnpm vitest run src/components/EventModal` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS; then the full `pnpm test`.
- [ ] **Step 5: Checkpoint** `pnpm test && pnpm lint && pnpm build` green; repeat Task 6's bundle greps.

### Task 11: Eval harness (dev only)

**Files:**
- Create: `src/utils/voice-meal-eval.ts`, `src/utils/voice-meal-eval.test.ts`
- Create: `src/dev/VoiceMealEvalPage.tsx`
- Modify: `src/App.tsx` (route `/dev/voice-eval` registered only `if (import.meta.env.DEV)`, lazily imported)
- Modify: `.gitignore` (add `eval/`)

**Interfaces:**
- Consumes: `analyseMeal`, `buildCatalog`, `formatCatalogLines`, `toVoiceDraft`, `FOOD_SEED`, `useFoods`.
- Produces:
  - `interface EvalExpectation { file: string; items: { foodId: string; quantity?: number; unit?: FoodUnit; acceptance?: Acceptance }[]; mentionsReaction?: boolean; when?: Partial<Pick<VoiceMealResponse, 'mealSlot' | 'time' | 'daysAgo' | 'weekday' | 'dayOfMonth' | 'month'>> }`
  - `scoreEvalCase(expected: EvalExpectation, res: VoiceMealResponse, draft: VoiceDraft, catalog: CatalogEntry[]): EvalCaseScore` with counts `{ correct, wrongReady, variantMiss, asked, missed, extraReady, amountRight, amountTotal, acceptanceRight, acceptanceTotal, whenRight, whenTotal, questions }` — `when` fields compared on the raw response (what was said), one count per field given.
  - `summarizeEval(scores: EvalCaseScore[], latenciesMs: number[]): EvalSummary` with `{ cases, wrongReady, variantMissRate, amountAccuracy, acceptanceAccuracy, whenAccuracy, questionsPerMeal, p50LatencyMs, p95LatencyMs, pass: boolean }` — `pass` iff `wrongReady === 0` and `extraReady === 0`.
  - Variant miss: ready food ≠ expected, same first `-`-segment of the id, and both have no allergens. Otherwise a mismatched ready row is `wrongReady`. An expected food offered among a question's choices counts as `asked`.

- [ ] **Step 1: Write the failing tests** for `scoreEvalCase` (okayu-7x vs okayu-5x → variantMiss; egg-yolk vs egg-whole-boiled → wrongReady; expected egg-whole-boiled among choices → asked; hallucinated ready row → extraReady; `when: { daysAgo: 1, mealSlot: 'dinner' }` vs a response with `daysAgo: 1, mealSlot: 'lunch'` → whenRight 1 of 2) and `summarizeEval` (pass/fail, percentiles).
- [ ] **Step 2: Run** `pnpm vitest run src/utils/voice-meal-eval.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** the scorer, then the page: pick audio files + `expectations.json` with file inputs, run cases sequentially through the production path, show a table and the summary, offer the report as a JSON download. No storage anywhere.
- [ ] **Step 4: Run** — Expected: PASS; `pnpm build` then `grep -rl "voice-eval" dist` prints nothing.
- [ ] **Step 5: Checkpoint** `pnpm test && pnpm lint && pnpm build` green.

### Task 12: Docs and final verification

**Files:**
- Modify: `specs/architecture.md` (Blaze, Firebase AI Logic + App Check rows), `specs/security.md` (AI Logic section: App Check + replay protection, authenticated-users mode, API key restrictions, rate limit, caps, residual risk — copied from the design's Security section).

- [ ] **Step 1:** Update both docs.
- [ ] **Step 2:** `pnpm test && pnpm lint && pnpm build` — Expected: all green, counts reported.
- [ ] **Step 3:** Bundle checks from Task 6 Step 7 and Task 11 Step 4 — Expected: no matches.
- [ ] **Step 4:** Commit. The manual run (typed meal with « œuf » and « un peu de carotte » → two questions, Save blocked, answers unblock, the saved meal on the timeline) happens with the Task 7 spike, once the user's console setup exists.

## After the plan: independent review and eval

The user asked for independent agents. After Task 12, run a review workflow (user opted in) with separate agents for: correctness and regressions (whole diff vs `main`), security (against the design's Security section and the Firebase AI Logic security checklist), performance and bundle size, UX and accessibility (on the rendered components), and test quality. Then the user records ~25 meals (iPhone Voice Memos → `eval/voice-meal/` with `expectations.json`) and the eval page produces the report. Ship bar: `pass === true`, questions per meal ≈ 1.
