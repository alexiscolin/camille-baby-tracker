import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  class ReCaptchaEnterpriseProvider {
    readonly siteKey: string;
    constructor(siteKey: string) {
      this.siteKey = siteKey;
    }
  }
  class GoogleAIBackend {
    readonly backendType = 'GOOGLE_AI';
  }
  const app = { name: 'test-app' };
  const ai = { app, backend: 'fake-ai' };
  return {
    ReCaptchaEnterpriseProvider,
    GoogleAIBackend,
    app,
    ai,
    initializeAppCheck: vi.fn(),
    getAI: vi.fn(() => ai),
  };
});

vi.mock('firebase/app-check', () => ({
  initializeAppCheck: mocks.initializeAppCheck,
  ReCaptchaEnterpriseProvider: mocks.ReCaptchaEnterpriseProvider,
}));
vi.mock('firebase/ai', () => ({
  getAI: mocks.getAI,
  GoogleAIBackend: mocks.GoogleAIBackend,
}));
vi.mock('./firebase', () => ({ app: mocks.app }));

const SITE_KEY = 'test-recaptcha-site-key';
const RECAPTCHA_URL = 'https://www.google.com/recaptcha/enterprise.js?render=explicit';

async function loadClient() {
  const { getVoiceAI } = await import('./ai-client');
  return getVoiceAI;
}

const recaptchaScripts = () =>
  [...document.head.querySelectorAll('script')].filter((s) => s.src === RECAPTCHA_URL);

/**
 * What reCAPTCHA Enterprise defines. The enterprise.js loader first defines a `ready` stub that
 * only queues callbacks, then fetches the main library, which adds `render` and `execute` and
 * fires them. `loaded: false` is the stub alone: the main library failed or has not come yet.
 */
function defineRecaptcha({ loaded }: { loaded: boolean }) {
  self.grecaptcha = {
    enterprise: loaded
      ? { ready: (callback: () => void) => callback(), render: () => 0, execute: () => Promise.resolve('token') }
      : { ready: () => {} },
  };
}

/** The script tag the client added finishes loading. */
function scriptLoads({ loaded = true } = {}) {
  defineRecaptcha({ loaded });
  const [script] = recaptchaScripts();
  script.dispatchEvent(new Event('load'));
}

/** Lets pending promise callbacks run. */
const settle = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

describe('getVoiceAI', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.stubEnv('VITE_RECAPTCHA_ENTERPRISE_SITE_KEY', SITE_KEY);
    vi.stubEnv('VITE_APPCHECK_DEBUG_TOKEN', '');
    self.FIREBASE_APPCHECK_DEBUG_TOKEN = undefined;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    self.FIREBASE_APPCHECK_DEBUG_TOKEN = undefined;
    Reflect.deleteProperty(self, 'grecaptcha');
    recaptchaScripts().forEach((s) => s.remove());
  });

  /** reCAPTCHA already loaded: getVoiceAI resolves without a script tag. */
  async function readyClient() {
    defineRecaptcha({ loaded: true });
    return loadClient();
  }

  it('should load reCAPTCHA Enterprise itself and start App Check only once it is ready', async () => {
    const getVoiceAI = await loadClient();

    const pending = getVoiceAI();
    await settle();

    expect(recaptchaScripts()).toHaveLength(1);
    expect(mocks.initializeAppCheck).not.toHaveBeenCalled();

    scriptLoads();
    await expect(pending).resolves.toBe(mocks.ai);
    expect(mocks.initializeAppCheck).toHaveBeenCalledTimes(1);
  });

  it('should initialise App Check with reCAPTCHA Enterprise and auto refresh', async () => {
    const getVoiceAI = await readyClient();

    await getVoiceAI();

    expect(mocks.initializeAppCheck).toHaveBeenCalledTimes(1);
    expect(mocks.initializeAppCheck).toHaveBeenCalledWith(mocks.app, {
      provider: expect.any(mocks.ReCaptchaEnterpriseProvider),
      isTokenAutoRefreshEnabled: true,
    });
    const [, options] = mocks.initializeAppCheck.mock.calls[0];
    expect(options.provider.siteKey).toBe(SITE_KEY);
  });

  it('should not add a script when reCAPTCHA Enterprise is already on the page', async () => {
    const getVoiceAI = await readyClient();

    await getVoiceAI();

    expect(recaptchaScripts()).toHaveLength(0);
  });

  it('should request limited-use App Check tokens', async () => {
    const getVoiceAI = await readyClient();

    const ai = await getVoiceAI();

    expect(ai).toBe(mocks.ai);
    expect(mocks.getAI).toHaveBeenCalledWith(mocks.app, {
      backend: expect.any(mocks.GoogleAIBackend),
      useLimitedUseAppCheckTokens: true,
    });
  });

  it('should initialise App Check before creating the AI service', async () => {
    const getVoiceAI = await readyClient();

    await getVoiceAI();

    // The AI service reads App Check once, when it is created: the other order sends no token.
    expect(mocks.initializeAppCheck.mock.invocationCallOrder[0])
      .toBeLessThan(mocks.getAI.mock.invocationCallOrder[0]);
  });

  it('should initialise only once, sharing one load between the warm-up and the real call', async () => {
    const getVoiceAI = await loadClient();

    const warmUp = getVoiceAI();
    const real = getVoiceAI();
    await settle();
    scriptLoads();

    expect(await real).toBe(await warmUp);
    expect(await getVoiceAI()).toBe(mocks.ai);
    expect(recaptchaScripts()).toHaveLength(1);
    expect(mocks.initializeAppCheck).toHaveBeenCalledTimes(1);
    expect(mocks.getAI).toHaveBeenCalledTimes(1);
  });

  it('should leave App Check off when the script fails to load, and load it again on the next call', async () => {
    const getVoiceAI = await loadClient();

    const first = getVoiceAI();
    await settle();
    recaptchaScripts()[0].dispatchEvent(new Event('error'));

    await expect(first).rejects.toThrow(/reCAPTCHA/);
    expect(mocks.initializeAppCheck).not.toHaveBeenCalled();
    expect(mocks.getAI).not.toHaveBeenCalled();
    expect(recaptchaScripts()).toHaveLength(0);

    // Not memoised: Retry starts over.
    const second = getVoiceAI();
    await settle();
    expect(recaptchaScripts()).toHaveLength(1);
    scriptLoads();
    await expect(second).resolves.toBe(mocks.ai);
    expect(mocks.initializeAppCheck).toHaveBeenCalledTimes(1);
  });

  it('should give up after 10 s when reCAPTCHA never becomes ready, then try again', async () => {
    vi.useFakeTimers();
    const getVoiceAI = await loadClient();

    const first = getVoiceAI();
    const outcome = first.then(() => 'resolved', (err: unknown) => err);
    await vi.advanceTimersByTimeAsync(0);
    scriptLoads({ loaded: false });
    await vi.advanceTimersByTimeAsync(9_999);
    expect(mocks.initializeAppCheck).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(await outcome).toBeInstanceOf(Error);
    expect(mocks.initializeAppCheck).not.toHaveBeenCalled();

    // The main library did load in the end: the next call only waits for it to be ready.
    defineRecaptcha({ loaded: true });
    await expect(getVoiceAI()).resolves.toBe(mocks.ai);
    expect(recaptchaScripts()).toHaveLength(0);
    expect(mocks.initializeAppCheck).toHaveBeenCalledTimes(1);
  });

  it('should add a fresh loader on the next call when only the loader stub was left, not wait on it again', async () => {
    vi.useFakeTimers();
    const getVoiceAI = await loadClient();

    const first = getVoiceAI().then(() => 'resolved', (err: unknown) => err);
    await vi.advanceTimersByTimeAsync(0);
    scriptLoads({ loaded: false }); // the main library never comes
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await first).toBeInstanceOf(Error);
    expect(recaptchaScripts()).toHaveLength(0);

    // Retry: the stub is still on the page, but render and execute are not.
    const second = getVoiceAI();
    await vi.advanceTimersByTimeAsync(0);
    expect(recaptchaScripts()).toHaveLength(1);
    scriptLoads();
    await expect(second).resolves.toBe(mocks.ai);
    expect(mocks.initializeAppCheck).toHaveBeenCalledTimes(1);
  });

  it('should load the script when the page holds only the loader stub', async () => {
    defineRecaptcha({ loaded: false });
    const getVoiceAI = await loadClient();

    const pending = getVoiceAI();
    await settle();

    expect(recaptchaScripts()).toHaveLength(1);
    expect(mocks.initializeAppCheck).not.toHaveBeenCalled();
    scriptLoads();
    await expect(pending).resolves.toBe(mocks.ai);
  });

  it('should give up after 10 s when the script never answers', async () => {
    vi.useFakeTimers();
    const getVoiceAI = await loadClient();

    const outcome = getVoiceAI().then(() => 'resolved', (err: unknown) => err);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(await outcome).toBeInstanceOf(Error);
    expect(mocks.initializeAppCheck).not.toHaveBeenCalled();
  });

  it('should not set a debug token outside development', async () => {
    vi.stubEnv('DEV', false);
    vi.stubEnv('VITE_APPCHECK_DEBUG_TOKEN', 'debug-token-from-env');
    const getVoiceAI = await readyClient();

    await getVoiceAI();

    expect(self.FIREBASE_APPCHECK_DEBUG_TOKEN).toBeUndefined();
  });

  it('should set the configured debug token in development, before App Check starts', async () => {
    vi.stubEnv('DEV', true);
    vi.stubEnv('VITE_APPCHECK_DEBUG_TOKEN', 'debug-token-from-env');
    let tokenWhenAppCheckStarted: unknown;
    mocks.initializeAppCheck.mockImplementationOnce(() => {
      tokenWhenAppCheckStarted = self.FIREBASE_APPCHECK_DEBUG_TOKEN;
    });
    const getVoiceAI = await readyClient();

    await getVoiceAI();

    expect(tokenWhenAppCheckStarted).toBe('debug-token-from-env');
  });

  it('should let App Check generate a debug token in development when none is configured', async () => {
    vi.stubEnv('DEV', true);
    const getVoiceAI = await readyClient();

    await getVoiceAI();

    expect(self.FIREBASE_APPCHECK_DEBUG_TOKEN).toBe(true);
  });

  it('should refuse to start without a site key, loading nothing', async () => {
    vi.stubEnv('VITE_RECAPTCHA_ENTERPRISE_SITE_KEY', '');
    const getVoiceAI = await loadClient();

    await expect(getVoiceAI()).rejects.toThrow('Missing VITE_RECAPTCHA_ENTERPRISE_SITE_KEY');
    expect(recaptchaScripts()).toHaveLength(0);
    expect(mocks.initializeAppCheck).not.toHaveBeenCalled();
    expect(mocks.getAI).not.toHaveBeenCalled();
  });
});
