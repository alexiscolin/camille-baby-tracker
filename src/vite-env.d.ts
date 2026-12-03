// Typed Vite env vars used by the voice service (see .env.example).
interface ImportMetaEnv {
  /** reCAPTCHA Enterprise site key registered for this web app in App Check (a public identifier). */
  readonly VITE_RECAPTCHA_ENTERPRISE_SITE_KEY?: string;
  /** App Check debug token: development only, kept in the untracked .env.development.local. */
  readonly VITE_APPCHECK_DEBUG_TOKEN?: string;
}

interface Window {
  /** Read by firebase/app-check when App Check starts. Set only in development builds. */
  FIREBASE_APPCHECK_DEBUG_TOKEN?: boolean | string;
  /**
   * Defined by the reCAPTCHA Enterprise script, which the voice service loads itself: its loader
   * defines a `ready` stub first, and the main library adds `render` and `execute`.
   */
  grecaptcha?: { enterprise?: { ready(callback: () => void): void; render?: unknown; execute?: unknown } };
}
