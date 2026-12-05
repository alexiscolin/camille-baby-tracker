# Architecture

## Technical Stack

| Layer       | Technology                    | Rationale                                                      |
| ----------- | ----------------------------- | -------------------------------------------------------------- |
| Frontend    | React 19 + Vite + TypeScript  | Fast builds, type-safe, mature ecosystem                       |
| PWA         | vite-plugin-pwa (Workbox)     | Installable on mobile/desktop, works offline                   |
| Auth        | Firebase Authentication       | Google sign-in + email/password, free tier                     |
| Database    | Cloud Firestore               | Real-time sync, per-user security rules, Blaze plan (pay-as-you-go, free quotas kept) |
| Hosting     | Firebase Hosting              | Free, CDN, automatic HTTPS                                    |
| Voice meal  | Firebase AI Logic (Gemini Developer API) | Dictated or typed meal to structured JSON, model `gemini-3.5-flash-lite`, audio sent inline and never stored |
| Abuse guard | Firebase App Check (reCAPTCHA Enterprise) | Limited-use tokens on AI calls, initialised lazily with the AI chunk |
| Charts      | Recharts                      | Lightweight, React-native, good DX                             |
| Styling     | CSS Modules or Tailwind CSS   | Locally scoped, no class conflicts                             |
| Tests       | Vitest + Testing Library      | Fast, Vite-compatible, Jest-like API                           |

## Firebase Overview

Firebase is Google's cloud platform for web/mobile apps. It bundles several services under one project, one console, one billing plan:

- **Firebase Auth** — user management and sign-in
- **Cloud Firestore** — NoSQL real-time database
- **Firebase Hosting** — static hosting with CDN
- **Firebase Security Rules** — declarative data access control
- **Firebase AI Logic** — Gemini calls from the client without shipping a Gemini key (voice meal logging)
- **Firebase App Check** — attests that AI requests come from the real app (reCAPTCHA Enterprise)

## Billing Plan

The project is on the **Blaze** plan (pay-as-you-go), required for Firebase AI Logic. Firestore, Hosting and Auth keep their no-cost quotas, listed below, but usage beyond them is billed instead of blocked. The AI spend is bounded by the controls in [security.md](security.md).

## Free Quotas (no-cost usage on Blaze)

| Service    | Limit                              |
| ---------- | ---------------------------------- |
| Firestore  | 1 GB storage, 50k reads/day, 20k writes/day |
| Hosting    | 10 GB storage, 360 MB/day transfer |
| Auth       | Unlimited                          |

For family use (2-3 users), these limits will never be reached.

## Voice Meal Logging (AI)

- `firebase/ai` and `firebase/app-check` are imported only by the lazily loaded `voice-meal-ai` chunk (`src/services/voice-meal-ai.ts`, `src/services/ai-client.ts`). The entry chunk never contains them; the chunk is fetched on first dictation.
- App Check (reCAPTCHA Enterprise, auto-refresh) is initialised on first dictation (warmed up when recording starts or the text box opens), before `getAI`, with limited-use tokens (`useLimitedUseAppCheckTokens: true`). It starts only once reCAPTCHA Enterprise has loaded: see App Check in [security.md](./security.md).
- `firebase` is pinned to `~12.14.0` on purpose. 12.14 is the first release with limited-use App Check tokens for AI Logic (`@firebase/ai` 2.13). From 12.15 on, Firestore statically pulls in `re2js`, which adds about 61 kB gzip (214 kB raw) to every cold start for no feature this app uses. Do not bump it without re-measuring the startup bundle.
- The model id lives in one constant, `VOICE_MODEL`. The app stores neither the audio (sent inline) nor the transcript. Google keeps neither only with the AI monitoring exclusion filter `resource.type="firebasevertexai.googleapis.com/Model"` on the `_Default` sink (required checklist in [security.md](./security.md)); without it, AI monitoring keeps prompts and outputs in Cloud Logging for 30 days.
- Sent to the model: instructions, the catalog lines (food id, names, family usage counts) and the meal audio, text or photos (photos re-encoded in the browser as JPEG, at most 1600 px, with no metadata, so no location). No baby name and no dates. The catalog does include the family's own custom food names and how often each food was used.
- The model output is untrusted: it is validated field by field, uncertain foods become questions, and nothing is saved until the parent presses Save.
- Build configuration: `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY` must be set at build time (`.env` at the project root locally, gitignored; GitHub secret of the same name in both Hosting workflows). Without it App Check is tree-shaken away and dictation reports "unavailable".
- Cost (estimate as of 2026-12-03): about $0.0035–0.0045 per meal. Input measured from the prompt at about 8.5–11k tokens (catalog lines about 6–7.7k, instructions about 2–2.6k, the schema, audio at 32 tokens per second); output a few hundred tokens. Measured on 2026-12-03, one typed meal: 8,224 prompt tokens and 257 output tokens, about $0.003 (no audio). About $3.8–4.9 a year at three meals a day (about $0.40 a month), drawn from the Gemini Prepay balance (required: the billing account is on Prepay, see [security.md](./security.md)), well under the $2/month spend caps (AI Logic service and AI Studio project). A $5 balance would last about 12 months at that pace, with no headroom for snacks or retries, and is shared with the other projects on the billing account. Price note and pricing source in the `VOICE_MODEL` comment (input $0.30 per 1M tokens, text and audio; output $2.50 per 1M, thinking included).
- Design: [docs/superpowers/specs/2026-12-03-voice-meal-design.md](../docs/superpowers/specs/2026-12-03-voice-meal-design.md).

## Project Structure

```
feeding-nursing/
├── specs/                  # Specifications (this folder)
├── src/
│   ├── components/         # Reusable React components
│   ├── pages/              # App pages/views
│   ├── hooks/              # Custom hooks (auth, data, etc.)
│   ├── services/           # Firebase, API calls
│   ├── types/              # Shared TypeScript types
│   ├── utils/              # Utility functions
│   ├── App.tsx
│   └── main.tsx
├── public/
├── tests/                  # Unit and integration tests
├── firebase/
│   └── firestore.rules     # Firestore security rules
├── CLAUDE.md
├── package.json
└── vite.config.ts
```
