import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

// The AI and App Check SDKs belong to the lazily loaded voice chunk only. A static import
// anywhere else pulls them (and App Check's hold on Firestore and Auth) into the app.
const VOICE_SDK_FILES = [
  'src/services/ai-client.ts',
  'src/services/ai-client.test.ts',
  'src/services/voice-meal-ai.ts',
  'src/services/voice-meal-ai.test.ts',
  'src/services/photo-meal-ai.ts',
  'src/services/photo-meal-ai.test.ts',
]
// Those two modules are the chunk: a static import of either, from any path, pulls both SDKs
// into the importing chunk. Elsewhere they are loaded with `await import()`; `import type` is
// fine. The dev-only eval page (src/dev/) is exempt. `import { type X }` is not type-only under
// verbatimModuleSyntax: it stays as a side-effect import, so no-import-type-side-effects refuses it.
const VOICE_SERVICE_IMPORTERS = [...VOICE_SDK_FILES, 'src/dev/**']

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{
          group: [
            'firebase/ai', 'firebase/ai/*', '@firebase/ai', '@firebase/ai/*',
            'firebase/app-check', 'firebase/app-check/*', '@firebase/app-check', '@firebase/app-check/*',
          ],
          message: 'firebase/ai and firebase/app-check must stay in the lazy voice chunk: import them only in src/services/ai-client.ts, src/services/voice-meal-ai.ts or src/services/photo-meal-ai.ts (loaded with `await import()`).',
        }],
      }],
      '@typescript-eslint/no-restricted-imports': ['error', {
        patterns: [{
          group: ['**/voice-meal-ai', '**/voice-meal-ai.[jt]s', '**/photo-meal-ai', '**/photo-meal-ai.[jt]s', '**/ai-client', '**/ai-client.[jt]s'],
          allowTypeImports: true,
          message: 'services/voice-meal-ai, services/photo-meal-ai and services/ai-client are the lazy voice chunk: load them with `await import()` (`import type { … }` is fine).',
        }],
      }],
      '@typescript-eslint/no-import-type-side-effects': 'error',
    },
  },
  {
    files: VOICE_SDK_FILES,
    rules: { 'no-restricted-imports': 'off' },
  },
  {
    files: VOICE_SERVICE_IMPORTERS,
    rules: { '@typescript-eslint/no-restricted-imports': 'off' },
  },
])
