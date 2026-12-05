# Security

## Authentication

- Firebase Authentication with providers:
  - Email / password
  - Google sign-in
- Each user gets a unique UID from Firebase Auth
- No open registration: only users invited to a family can access its data

## Firestore Security Rules

See full rules in [firebase/firestore.rules](../firebase/firestore.rules).

Principle: a user can only read/write data belonging to their family.

### Access Control
- All reads/writes require family membership (checked via `isFamilyMember()`)
- `createdBy` must match the authenticated user's UID on event creation
- Family and baby deletion is forbidden

### Data Validation (server-side)
- **Event timestamps**: cannot be more than 48h in the future
- **Text fields**: validated for type (string) and length:
  - `medicationName`, `dose`: 1-200 chars
  - `notes`: max 500 chars
  - `familyName`, `babyName`: 1-100 chars
- **Numeric fields**: validated for type and bounds:
  - `durationMinutes`: positive integer, max 300
- **Enum fields**: validated against allowed values:
  - `type`: must be one of `feeding`, `pee`, `poop`, `medication`
  - `feedingType`: must be one of `left`, `right`, `bottle`

### Client-side Validation
- Input length limits enforced with `maxLength` and `slice()`
- Duration parsed and validated before submission
- Timestamps validated (max 24h in the future)
- Error messages shown to user on validation failure
- Error messages shown on Firestore write failures (network, permissions)

## AI Logic (voice meal logging)

Voice meal logging calls Gemini through Firebase AI Logic (Gemini Developer API backend, model `gemini-3.5-flash-lite`), directly from the client.

### App Check
- App Check with **reCAPTCHA Enterprise** (auto-refresh) must protect the AI endpoint, with **replay protection set to Enforced** in the console (see the checklist below). The client already sends limited-use tokens (`useLimitedUseAppCheckTokens: true`), but a reused token is refused only once that console setting is Enforced; under "Monitoring only" it is just counted.
- `firebase/ai` and `firebase/app-check` live only in the lazily loaded `voice-meal-ai` chunk. App Check is initialised lazily on first dictation (warmed up when recording starts or the text box opens), before `getAI`.
- **App Check starts only once reCAPTCHA Enterprise is ready.** App Check is initialised on the same Firebase app as Firestore and Auth, and once it exists both wait for its token before their requests. The SDK's own reCAPTCHA loader has no error handler and no timeout: if the script never loads (flaky network, content blocker, the installed iPhone app), the token never settles and Firestore writes, listeners and the Auth token refresh would hang for the rest of the session, manual Save included. So the voice service loads `enterprise.js?render=explicit` itself, with an error handler and a 10 s timeout, and waits for `grecaptcha.enterprise.ready` before calling `initializeAppCheck` (the SDK then skips its own script load). reCAPTCHA counts as loaded only once `ready`, `render` and `execute` all exist: the loader alone defines a `ready` stub, and a stub left by a failed library load gets a fresh loader on the next attempt instead of a 10 s wait. On failure the dictation shows "unavailable", App Check stays uninitialised, and the next attempt starts over. A 45 s app-side deadline covers the whole analysis (reCAPTCHA, token, request) on top of the SDK's 30 s request timeout.
- **If App Check enforcement is ever turned on for Firestore or Auth, App Check initialisation must move to app startup.** Today those services are not enforced, so the lazy init is safe for access; the point above keeps it safe for availability. Once enforced, every Firestore or Auth request would be rejected until the AI chunk had loaded.

### Console-side controls (outside the code)

Required configuration checklist: these must be configured before dictation ships. They are not enforced by the code and are not all in place yet.

- [ ] **App Check**: the web app registered with the reCAPTCHA Enterprise key (production domains only, never `localhost`); Firebase AI Logic **replay protection set to Enforced** (after a monitoring period); a development **debug token** registered under App Check → Manage debug tokens.
- [ ] **Authenticated-users mode** on: requests without valid Firebase Auth credentials get `401`.
- [ ] **API key restrictions** on the web key: HTTP-referrer restriction to the app's domains and an API allowlist (Firebase services in use plus `firebasevertexai.googleapis.com`).
- [ ] **Per-user rate limit** lowered from 100 RPM to 20 RPM, on every region row of both "Generate content" and "Bidi generate content": the docs do not say which region the Gemini Developer API counts against, so all rows are lowered.
- [ ] **AI monitoring** on, plus the Cloud Logging exclusion filter `resource.type="firebasevertexai.googleapis.com/Model"` on the `_Default` sink, so prompt and response content is never stored. Without the filter, AI monitoring keeps the prompt and output of every sampled request in Cloud Logging (100 % sampling and 30-day retention by default): every transcript, typed description and family catalog.
- [ ] **Spend cap on AI Logic**, $2/month (Firebase console; Preview feature, not a hard cap: enforcement can lag and overages are billed).
- [ ] **Project spend cap in AI Studio**, $2/month (Spend page), on top of the AI Logic cap. Treat it as a brake too until its enforcement is checked.
- [ ] **Project budget alert** (alert only, pauses nothing).
- [ ] **Gemini Prepay credits** bought, minimum amount, **auto-reload off**. New Gemini billing accounts default to Prepay, and this project's billing account was already on Prepay with a $0 balance: the first real call failed with `429` "Your prepayment credits are depleted" (shown as the limit error). No credits, no dictation. The balance is shared by every project on that billing account, so their Gemini usage draws on it too. With auto-reload off it is the only hard stop.
- [ ] **Closing sign-up**: check whether Firebase Auth can refuse new sign-ups (existing family accounts keep working; inviting a new member would need it re-enabled briefly) and, if so, propose it to the user.

### Keys and tokens
- The reCAPTCHA site key is public (like the Firebase config). It lives in `.env` at the project root locally (gitignored, next to the Firebase config) and in the GitHub secret `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY` for CI builds. A build without it tree-shakes App Check away and dictation fails with "unavailable".
- The App Check **debug token** lives only in `.env.development.local` (loaded by Vite in dev only), is read only under `import.meta.env.DEV`, and must never be committed or shared. `localhost` is never added to the reCAPTCHA key's domains.
- No secret exists in the client; the Gemini key is held by Firebase.

### Data sent to the model
- Instructions, the catalog lines (food id, names, family usage counts) and the meal audio, text or photos (photos re-encoded in the browser as JPEG, at most 1600 px, with no metadata, so no location). No baby name and no dates. The catalog does include the family's own custom food names and how often each food was used.
- The app stores neither the audio (sent inline) nor the transcript. On Google's side, the prompt and response content stay out of Cloud Logging only with the AI monitoring exclusion filter in the checklist above.

### Model output and prompt injection
- The model output is untrusted. It has no tools and no data access, its output is validated field by field, uncertain foods become questions, and nothing is saved without the parent pressing Save. Worst case of an injected or wrong answer: wrong rows in a form the parent reviews.

### Residual risk
Any Google account can sign in, so any signed-in user could call the AI endpoint. Family data stays protected by Firestore rules; the exposure is money only. Once the checklist above is configured, spend is bounded by the two $2/month caps (AI Logic service and AI Studio project). They are brakes, not hard stops: the AI Logic cap can lag and bills overages, and the AI Studio cap is treated the same way until checked. The only hard stop is the Prepay balance with auto-reload off, which is shared with the other projects on the billing account. The 20 RPM per-user limit only slows one account down: every new Google account gets its own 20 RPM, so it puts no ceiling on the total. Closing sign-up (checklist) would remove the exposure.

## Best Practices

- All communications over HTTPS (Firebase Hosting default)
- No sensitive data stored client-side (no tokens in visible localStorage)
- Firebase SDK handles session tokens automatically
- Environment variables for Firebase config (no secrets in source code)
- Firebase API keys are safe client-side (security relies on Security Rules, not key secrecy)
- `.gitignore` explicitly excludes `.env`, `.env.*` files (except `.env.example`)
- React JSX prevents XSS by default (no `dangerouslySetInnerHTML` used)
- All user inputs use controlled components (state-driven)
