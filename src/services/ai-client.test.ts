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

async function loadClient() {
  const { getVoiceAI } = await import('./ai-client');
  return getVoiceAI;
}

describe('getVoiceAI', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.stubEnv('VITE_RECAPTCHA_ENTERPRISE_SITE_KEY', SITE_KEY);
    vi.stubEnv('VITE_APPCHECK_DEBUG_TOKEN', '');
    self.FIREBASE_APPCHECK_DEBUG_TOKEN = undefined;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    self.FIREBASE_APPCHECK_DEBUG_TOKEN = undefined;
  });

  it('should initialise App Check with reCAPTCHA Enterprise and auto refresh', async () => {
    const getVoiceAI = await loadClient();

    getVoiceAI();

    expect(mocks.initializeAppCheck).toHaveBeenCalledTimes(1);
    expect(mocks.initializeAppCheck).toHaveBeenCalledWith(mocks.app, {
      provider: expect.any(mocks.ReCaptchaEnterpriseProvider),
      isTokenAutoRefreshEnabled: true,
    });
    const [, options] = mocks.initializeAppCheck.mock.calls[0];
    expect(options.provider.siteKey).toBe(SITE_KEY);
  });

  it('should request limited-use App Check tokens', async () => {
    const getVoiceAI = await loadClient();

    const ai = getVoiceAI();

    expect(ai).toBe(mocks.ai);
    expect(mocks.getAI).toHaveBeenCalledWith(mocks.app, {
      backend: expect.any(mocks.GoogleAIBackend),
      useLimitedUseAppCheckTokens: true,
    });
  });

  it('should initialise App Check before creating the AI service', async () => {
    const getVoiceAI = await loadClient();

    getVoiceAI();

    // The AI service reads App Check once, when it is created: the other order sends no token.
    expect(mocks.initializeAppCheck.mock.invocationCallOrder[0])
      .toBeLessThan(mocks.getAI.mock.invocationCallOrder[0]);
  });

  it('should initialise only once', async () => {
    const getVoiceAI = await loadClient();

    const first = getVoiceAI();
    const second = getVoiceAI();

    expect(second).toBe(first);
    expect(mocks.initializeAppCheck).toHaveBeenCalledTimes(1);
    expect(mocks.getAI).toHaveBeenCalledTimes(1);
  });

  it('should not set a debug token outside development', async () => {
    vi.stubEnv('DEV', false);
    vi.stubEnv('VITE_APPCHECK_DEBUG_TOKEN', 'debug-token-from-env');
    const getVoiceAI = await loadClient();

    getVoiceAI();

    expect(self.FIREBASE_APPCHECK_DEBUG_TOKEN).toBeUndefined();
  });

  it('should set the configured debug token in development, before App Check starts', async () => {
    vi.stubEnv('DEV', true);
    vi.stubEnv('VITE_APPCHECK_DEBUG_TOKEN', 'debug-token-from-env');
    let tokenWhenAppCheckStarted: unknown;
    mocks.initializeAppCheck.mockImplementationOnce(() => {
      tokenWhenAppCheckStarted = self.FIREBASE_APPCHECK_DEBUG_TOKEN;
    });
    const getVoiceAI = await loadClient();

    getVoiceAI();

    expect(tokenWhenAppCheckStarted).toBe('debug-token-from-env');
  });

  it('should let App Check generate a debug token in development when none is configured', async () => {
    vi.stubEnv('DEV', true);
    const getVoiceAI = await loadClient();

    getVoiceAI();

    expect(self.FIREBASE_APPCHECK_DEBUG_TOKEN).toBe(true);
  });

  it('should refuse to start without a site key', async () => {
    vi.stubEnv('VITE_RECAPTCHA_ENTERPRISE_SITE_KEY', '');
    const getVoiceAI = await loadClient();

    expect(() => getVoiceAI()).toThrow('Missing VITE_RECAPTCHA_ENTERPRISE_SITE_KEY');
    expect(mocks.initializeAppCheck).not.toHaveBeenCalled();
    expect(mocks.getAI).not.toHaveBeenCalled();
  });
});
