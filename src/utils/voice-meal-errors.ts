import type { VoiceErrorKind } from '../types/voice-meal';

// Pure and structural on purpose: must not import `firebase/ai` (lazy-loaded elsewhere).

const GEMINI_AUDIO_MIMES: readonly string[] = [
  'audio/aac',
  'audio/flac',
  'audio/mp3',
  'audio/m4a',
  'audio/mpeg',
  'audio/mpga',
  'audio/mp4',
  'audio/opus',
  'audio/pcm',
  'audio/wav',
  'audio/webm',
];

/** Strips parameters and case; returns null unless Gemini accepts the type. */
export function normalizeAudioMime(type: string): string | null {
  const base = type.split(';')[0].trim().toLowerCase();
  return GEMINI_AUDIO_MIMES.includes(base) ? base : null;
}

/** Thrown when the response guard rejects the model's answer. */
export class BadResponseError extends Error {
  constructor(message = 'Model response rejected by guard') {
    super(message);
    this.name = 'BadResponseError';
  }
}

/**
 * Thrown when the voice service chunk cannot be loaded. After a deploy the service worker drops
 * the old chunks mid-session and Hosting answers the old name with index.html, so the import
 * fails every time until the app is reopened.
 */
export class OutdatedAppError extends Error {
  constructor(cause?: unknown) {
    super('The voice service could not be loaded', { cause });
    this.name = 'OutdatedAppError';
  }
}

/** A picked photo the browser could not decode or re-encode. `photo` counts from 1, as the tray shows it. */
export class PhotoUnreadableError extends Error {
  readonly photo: number;
  constructor(photo: number, cause?: unknown) {
    super(`Photo ${photo} could not be read`, { cause });
    this.name = 'PhotoUnreadableError';
    this.photo = photo;
  }
}

export const VOICE_ERROR_MESSAGES: Record<VoiceErrorKind, string> = {
  'mic-denied': 'Microphone blocked. Allow it in Settings, or use Describe.',
  'mic-unsupported': 'No microphone here. Use Describe instead.',
  interrupted: 'Recording stopped. Try again.',
  offline: 'No connection. Try again.',
  // Online, but the request got no answer: a weak or captive connection, the SDK's 30 s timeout, or
  // App Check failing for a moment (backing off for seconds, reCAPTCHA).
  connection: 'No connection or too slow. Try again.',
  // 429 is also the per-minute rate limit, not only the monthly cap: Retry stays.
  limit: 'Too many requests or AI limit reached. Try again in a minute.',
  // App Check refused (a 403 or 404 blocks it for a day) or a 401 sign-in rejection: Retry cannot
  // fix either. No reload button: a reload would lose the form.
  auth: "Dictation couldn't verify this app. Add foods by hand, or reopen the app.",
  unavailable: 'Dictation is unavailable right now.',
  'bad-response': "Couldn't analyse. Try again, or add foods by hand.",
  outdated: 'The app was updated. Close and reopen it to dictate.',
  // The AI SDK needs AbortSignal.any (Safari and iOS 17.4); the app itself runs on older iPhones.
  'browser-unsupported': 'Dictation needs iOS 17.4 or later. Add foods by hand.',
};

/** The same errors after photos: the voice wording, without « dictation » where it says it. */
export const PHOTO_ERROR_MESSAGES: Record<VoiceErrorKind, string> = {
  ...VOICE_ERROR_MESSAGES,
  auth: "Photos couldn't verify this app. Add foods by hand, or reopen the app.",
  unavailable: 'Photo reading is unavailable right now.',
  outdated: 'The app was updated. Close and reopen it to use photos.',
  'browser-unsupported': 'Photos need iOS 17.4 or later. Add foods by hand.',
};

const MIC_DENIED = ['NotAllowedError', 'SecurityError'];
const MIC_UNSUPPORTED = ['NotFoundError', 'NotSupportedError', 'OverconstrainedError'];

/** firebase/ai AIError.code is bare ('fetch-error') in @firebase/ai 2.13 (firebase ~12.14.0); accept the 'AI/' prefixed form too. */
const bareCode = (code: unknown): string | undefined =>
  typeof code === 'string' ? code.replace(/^AI\//, '') : undefined;

const httpStatus = (err: object): number | undefined => {
  const data = (err as { customErrorData?: unknown }).customErrorData;
  if (typeof data !== 'object' || data === null) return undefined;
  const status = (data as { status?: unknown }).status;
  return typeof status === 'number' ? status : undefined;
};

/** The DOMException message of the SDK's own request timeout (TIMEOUT_EXPIRED_MESSAGE in @firebase/ai 2.13). */
const SDK_TIMEOUT_MESSAGE = 'Timeout has expired.';
/** How @firebase/ai 2.13 starts the message of every request that failed, with or without a response. */
const REQUEST_FAILED = 'Error fetching from';
/**
 * The token exchange answered 403 or 404, as @firebase/app-check 0.11 words it: « 403 error. Attempts
 * allowed again after… » (initial-throttle, throttled), « HTTP status: 403. » (fetch-status-error).
 * Only those block for a day (setBackoff); any other status backs off for seconds.
 */
const APP_CHECK_REFUSED = /\b40[34] error\. Attempts allowed|HTTP status: 40[34]\./;

/** The API's own words for a response schema it cannot serve (#60). */
const SCHEMA_TOO_LARGE = /too many states/i;

/**
 * The API refused the response schema itself: a 400 whose message says « …has too many states for
 * serving » (#60). Every request with that schema fails the same way, Retry included. @firebase/ai
 * 2.13 throws it as code 'fetch-error' with the status in customErrorData and the API's message in its own.
 */
export function isSchemaTooLarge(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const message = (err as { message?: unknown }).message;
  return httpStatus(err) === 400 && typeof message === 'string' && SCHEMA_TOO_LARGE.test(message);
}

/**
 * Built from what @firebase/ai 2.13 throws (makeRequest, dist/esm/index.esm.js): an HTTP error
 * carries its status (code 'fetch-error'); anything that fails before a response, App Check
 * included, is rewrapped as code 'error' with no status, the cause kept only in the message; the
 * SDK's own timeout is rethrown as an AbortError.
 */
export function classifyVoiceError(err: unknown, online: boolean): VoiceErrorKind {
  if (!online) return 'offline';
  if (typeof err !== 'object' || err === null) return 'unavailable';

  const rawMessage = (err as { message?: unknown }).message;
  const message = typeof rawMessage === 'string' ? rawMessage : '';
  const name = (err as { name?: unknown }).name;
  if (typeof name === 'string') {
    if (MIC_DENIED.includes(name)) return 'mic-denied';
    if (MIC_UNSUPPORTED.includes(name)) return 'mic-unsupported';
    if (name === 'BadResponseError') return 'bad-response';
    if (name === 'OutdatedAppError') return 'outdated';
    // Only the SDK's timeout: a microphone can fail to start with an AbortError too.
    if (name === 'AbortError' && message === SDK_TIMEOUT_MESSAGE) return 'connection';
  }
  if (err instanceof BadResponseError) return 'bad-response';
  if (err instanceof OutdatedAppError) return 'outdated';

  // App Check refused this app: Retry cannot help for a day. Any other App Check failure (no network,
  // a backoff after a 5xx or 429, reCAPTCHA) passes in seconds: Retry can.
  if (message.includes('(appCheck/')) return APP_CHECK_REFUSED.test(message) ? 'auth' : 'connection';

  const status = httpStatus(err);
  if (status === 401) return 'auth';
  if (status === 402 || status === 429) return 'limit';
  if (status === 403) return 'unavailable';

  const code = bareCode((err as { code?: unknown }).code);
  if (code === 'parse-failed' || code === 'response-error') return 'bad-response';
  // No response at all while the browser says it is online: a weak or captive connection.
  if (code === 'error' && status === undefined && message.includes(REQUEST_FAILED)) return 'connection';
  return 'unavailable';
}
