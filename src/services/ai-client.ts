import { getAI, GoogleAIBackend, type AI } from 'firebase/ai';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { app } from './firebase';

// Lazy chunk only: nothing on the first-paint path may import this module.

let voiceAI: AI | undefined;

/**
 * Firebase AI Logic (Gemini Developer API) behind App Check with reCAPTCHA Enterprise.
 * Every AI request carries a fresh limited-use App Check token (replay protection). Memoised.
 */
export function getVoiceAI(): AI {
  if (voiceAI) return voiceAI;

  const siteKey = import.meta.env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY;
  if (!siteKey) throw new Error('Missing VITE_RECAPTCHA_ENTERPRISE_SITE_KEY');

  if (import.meta.env.DEV) {
    // Debug provider, development builds only; must be set before App Check starts.
    // `true` makes the SDK print a new token to register in the console.
    self.FIREBASE_APPCHECK_DEBUG_TOKEN = import.meta.env.VITE_APPCHECK_DEBUG_TOKEN || true;
  }

  // App Check first: the AI service looks App Check up once, when it is created.
  initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(siteKey),
    isTokenAutoRefreshEnabled: true,
  });
  voiceAI = getAI(app, { backend: new GoogleAIBackend(), useLimitedUseAppCheckTokens: true });
  return voiceAI;
}
