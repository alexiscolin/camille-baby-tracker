import { getAI, GoogleAIBackend, type AI } from 'firebase/ai';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { app } from './firebase';

// Lazy chunk only: nothing on the first-paint path may import this module.

const RECAPTCHA_SCRIPT_URL = 'https://www.google.com/recaptcha/enterprise.js?render=explicit';
/** How long reCAPTCHA Enterprise gets to load and become ready before the dictation fails. */
export const RECAPTCHA_TIMEOUT_MS = 10_000;

/**
 * The main library is in. The enterprise.js loader defines `grecaptcha.enterprise` with only a
 * `ready` stub, then fetches the library; if that fetch failed, the stub waits forever.
 */
function recaptchaLoaded(): boolean {
  const enterprise = self.grecaptcha?.enterprise;
  return typeof enterprise?.ready === 'function'
    && typeof enterprise.render === 'function'
    && typeof enterprise.execute === 'function';
}

/**
 * Loads reCAPTCHA Enterprise and resolves once `grecaptcha.enterprise.ready` fires; rejects on a
 * load error or after 10 s. App Check must not start before this: its own loader has no error
 * handling and no timeout, and a script that never loads leaves every App Check token pending for
 * good, including the ones Firestore and Auth wait for once App Check exists on the app. With
 * `grecaptcha.enterprise` already defined, the App Check SDK does not load the script again.
 * Short of the whole library (a stub left by a failed attempt), a fresh loader is added, which
 * fetches the library again.
 */
function loadRecaptchaEnterprise(): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = recaptchaLoaded() ? undefined : document.createElement('script');
    const fail = (message: string) => {
      clearTimeout(timer);
      script?.remove(); // the next attempt adds a fresh one
      reject(new Error(message));
    };
    const timer = setTimeout(() => fail('reCAPTCHA Enterprise did not get ready in time'), RECAPTCHA_TIMEOUT_MS);
    const whenReady = () => {
      const enterprise = self.grecaptcha?.enterprise;
      if (!enterprise) return fail('reCAPTCHA Enterprise is missing after its script loaded');
      enterprise.ready(() => {
        clearTimeout(timer);
        resolve();
      });
    };

    if (!script) return whenReady();
    script.src = RECAPTCHA_SCRIPT_URL;
    script.async = true;
    script.onload = whenReady;
    script.onerror = () => fail('reCAPTCHA Enterprise failed to load');
    document.head.appendChild(script);
  });
}

async function startVoiceAI(): Promise<AI> {
  const siteKey = import.meta.env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY;
  if (!siteKey) throw new Error('Missing VITE_RECAPTCHA_ENTERPRISE_SITE_KEY');

  await loadRecaptchaEnterprise();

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
  return getAI(app, { backend: new GoogleAIBackend(), useLimitedUseAppCheckTokens: true });
}

let voiceAI: Promise<AI> | undefined;

/**
 * Firebase AI Logic (Gemini Developer API) behind App Check with reCAPTCHA Enterprise.
 * Every AI request carries a fresh limited-use App Check token (replay protection).
 * Memoised once it succeeds; a failure is not kept, so the next dictation or Retry starts over,
 * with App Check still off.
 */
export function getVoiceAI(): Promise<AI> {
  voiceAI ??= startVoiceAI().catch((err: unknown) => {
    voiceAI = undefined;
    throw err;
  });
  return voiceAI;
}
