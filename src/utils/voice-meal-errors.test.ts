import { describe, it, expect } from 'vitest';
import { normalizeAudioMime, classifyVoiceError, isSchemaTooLarge, BadResponseError, OutdatedAppError, VOICE_ERROR_MESSAGES } from './voice-meal-errors';

const named = (name: string) => Object.assign(new Error(name), { name });

/*
 * The shapes @firebase/ai 2.13.0 really throws from makeRequest (dist/esm/index.esm.js): an AIError
 * is a FirebaseError named 'FirebaseError', with a bare code and the message "AI: … (AI/<code>)".
 * voice-meal-ai.test.ts checks the same cases on the SDK's own AIError class.
 */
const URL = 'https://firebasevertexai.googleapis.com/v1beta/projects/p/models/gemini-3.5-flash-lite:generateContent';
const aiError = (code: string, message: string, customErrorData?: object) =>
  Object.assign(new Error(`AI: ${message} (AI/${code})`), { name: 'FirebaseError', code, customErrorData });
/** A response that is not ok: code 'fetch-error' with its status (line 1746). */
const httpError = (status: number, statusText = '') =>
  aiError('fetch-error', `Error fetching from ${URL}: [${status} ${statusText}] message`, { status, statusText });
/** Anything that failed before a response, App Check included, rewrapped with code 'error' and no status (lines 1754-1760). */
const beforeResponse = (cause: string) => aiError('error', `Error fetching from ${URL}: ${cause}`);
/** App Check's own message (ERRORS in @firebase/app-check 0.11), as makeRequest wraps it. */
const appCheck = (code: string, text: string) => beforeResponse(`AppCheck: ${text} (appCheck/${code}).`);
/** The token exchange answered `status`: the first failure, then every call until the backoff ends. */
const appCheckBackoff = (status: number, after: string) => [
  appCheck('initial-throttle', `${status} error. Attempts allowed again after ${after}`),
  appCheck('throttled', `Requests throttled due to previous ${status} error. Attempts allowed again after ${after}`),
];
/** The SDK's own 30 s request timeout, rethrown as is (lines 1696 and 1757). */
const sdkTimeout = () => new DOMException('Timeout has expired.', 'AbortError');

describe('normalizeAudioMime', () => {
  it('should strip parameters', () => {
    expect(normalizeAudioMime('audio/webm;codecs=opus')).toBe('audio/webm');
  });
  it('should lower-case and trim', () => {
    expect(normalizeAudioMime('AUDIO/MP4')).toBe('audio/mp4');
    expect(normalizeAudioMime(' audio/webm ; codecs=opus')).toBe('audio/webm');
  });
  it('should reject non-audio and unsupported types', () => {
    expect(normalizeAudioMime('video/mp4')).toBeNull();
    expect(normalizeAudioMime('audio/ogg')).toBeNull();
    expect(normalizeAudioMime('')).toBeNull();
  });
  it.each(['aac', 'flac', 'mp3', 'm4a', 'mpeg', 'mpga', 'mp4', 'opus', 'pcm', 'wav', 'webm'])('should accept audio/%s', (s) => {
    expect(normalizeAudioMime(`audio/${s}`)).toBe(`audio/${s}`);
  });
});

describe('classifyVoiceError', () => {
  it('should return offline first when not online', () => {
    expect(classifyVoiceError(named('NotAllowedError'), false)).toBe('offline');
    expect(classifyVoiceError(httpError(429), false)).toBe('offline');
    expect(classifyVoiceError(beforeResponse('Load failed'), false)).toBe('offline');
  });
  it.each(['NotAllowedError', 'SecurityError'])('should map %s to mic-denied', (n) => {
    expect(classifyVoiceError(named(n), true)).toBe('mic-denied');
  });
  it.each(['NotFoundError', 'NotSupportedError', 'OverconstrainedError'])('should map %s to mic-unsupported', (n) => {
    expect(classifyVoiceError(named(n), true)).toBe('mic-unsupported');
  });
  it('should accept plain objects with a name (DOMException-like)', () => {
    expect(classifyVoiceError({ name: 'NotAllowedError' }, true)).toBe('mic-denied');
  });
  it('should map 401 to auth', () => {
    expect(classifyVoiceError(httpError(401, 'Unauthorized'), true)).toBe('auth');
  });
  // App Check blocks for a day only after a 403 or 404 (setBackoff); any other status backs off for seconds.
  it.each([403, 404])('should map App Check refused with a %i, blocked for a day, to auth', (status) => {
    for (const err of appCheckBackoff(status, '01d:00m:00s')) expect(classifyVoiceError(err, true)).toBe('auth');
    // Debug builds exchange the token directly, without the throttle wrapper.
    const debug = appCheck('fetch-status-error', `Fetch server returned an HTTP error status. HTTP status: ${status}.`);
    expect(classifyVoiceError(debug, true)).toBe('auth');
  });
  it.each([429, 500, 503])('should map App Check backing off after a %i to a connection problem, with Retry', (status) => {
    for (const err of appCheckBackoff(status, '00m:02s')) expect(classifyVoiceError(err, true)).toBe('connection');
  });
  it('should map a reCAPTCHA failure to a connection problem, with Retry', () => {
    expect(classifyVoiceError(appCheck('recaptcha-error', 'ReCAPTCHA error.'), true)).toBe('connection');
  });
  it('should map App Check failing to reach the network to a connection problem', () => {
    const err = appCheck('fetch-network-error',
      'Fetch failed to connect to a network. Check Internet connection. Original error: Load failed.');
    expect(classifyVoiceError(err, true)).toBe('connection');
  });
  it.each(['Load failed', 'Failed to fetch', 'NetworkError when attempting to fetch resource.'])(
    'should map a request that got no response (%s) to a connection problem', (cause) => {
      expect(classifyVoiceError(beforeResponse(cause), true)).toBe('connection');
    });
  it('should map the SDK request timeout to a connection problem', () => {
    expect(classifyVoiceError(sdkTimeout(), true)).toBe('connection');
  });
  it('should keep another AbortError, such as a microphone that failed to start, unavailable', () => {
    expect(classifyVoiceError(new DOMException('Starting audio failed', 'AbortError'), true)).toBe('unavailable');
  });
  it.each([402, 429])('should map %i to limit', (s) => {
    expect(classifyVoiceError(httpError(s), true)).toBe('limit');
  });
  it('should map 403 to unavailable', () => {
    expect(classifyVoiceError(httpError(403, 'Forbidden'), true)).toBe('unavailable');
    expect(classifyVoiceError(aiError('api-not-enabled', 'The Firebase AI SDK requires…', { status: 403 }), true)).toBe('unavailable');
  });
  it.each(['parse-failed', 'response-error', 'AI/parse-failed', 'AI/response-error'])('should map code %s to bad-response', (c) => {
    expect(classifyVoiceError(aiError(c, 'Text not available.'), true)).toBe('bad-response');
  });
  it('should map BadResponseError to bad-response, by instance and by name', () => {
    expect(classifyVoiceError(new BadResponseError(), true)).toBe('bad-response');
    expect(classifyVoiceError(named('BadResponseError'), true)).toBe('bad-response');
  });
  it('should map a voice service that failed to load to outdated, by instance and by name', () => {
    expect(classifyVoiceError(new OutdatedAppError(new TypeError('Failed to fetch dynamically imported module')), true))
      .toBe('outdated');
    expect(classifyVoiceError(named('OutdatedAppError'), true)).toBe('outdated');
  });
  it('should still read a service that failed to load while offline as offline', () => {
    expect(classifyVoiceError(new OutdatedAppError(new TypeError('Failed to fetch')), false)).toBe('offline');
  });
  it('should map a fetch-error with another status to unavailable', () => {
    expect(classifyVoiceError(httpError(500, 'Internal Server Error'), true)).toBe('unavailable');
  });
  it('should map unknown values to unavailable', () => {
    expect(classifyVoiceError(new Error('boom'), true)).toBe('unavailable');
    // The app's own 45 s deadline stays as it was.
    expect(classifyVoiceError(new Error('Voice analysis timed out'), true)).toBe('unavailable');
    expect(classifyVoiceError(aiError('error', 'something else went wrong'), true)).toBe('unavailable');
    expect(classifyVoiceError('nope', true)).toBe('unavailable');
    expect(classifyVoiceError(null, true)).toBe('unavailable');
  });
});

// The API's answer to a response schema it cannot serve (#60): every request fails the same way.
describe('isSchemaTooLarge', () => {
  const tooManyStates = 'The specified schema produces a constraint that has too many states for serving.  Typical causes of this error are schemas with lots of text (for example, very long property or enum names), schemas with long array length limits (especially when nested), or schemas using complex value matchers (for example, integers or numbers with minimum/maximum bounds or strings with complex formats like date-time)';
  const refusal = (status: number, text: string) =>
    aiError('fetch-error', `Error fetching from ${URL}: [${status} Bad Request] ${text}`, { status, statusText: 'Bad Request' });

  it('should recognise the 400 that refuses a schema with too many states', () => {
    expect(isSchemaTooLarge(refusal(400, tooManyStates))).toBe(true);
    expect(isSchemaTooLarge(refusal(400, 'schema has TOO MANY STATES for serving'))).toBe(true);
  });

  it.each([
    ['another 400', refusal(400, 'Invalid JSON payload received.')],
    ['a 500 that says the same', refusal(500, tooManyStates)],
    ['a failure before any response', beforeResponse('too many states')],
    ['a 429', httpError(429, 'Too Many Requests')],
    ['no error object', 'too many states'],
    ['null', null],
  ])('should not take %s for it', (_name, err) => {
    expect(isSchemaTooLarge(err)).toBe(false);
  });
});

describe('VOICE_ERROR_MESSAGES', () => {
  it('should have the exact copy', () => {
    expect(VOICE_ERROR_MESSAGES).toEqual({
      'mic-denied': 'Microphone blocked. Allow it in Settings, or use Describe.',
      'mic-unsupported': 'No microphone here. Use Describe instead.',
      interrupted: 'Recording stopped. Try again.',
      offline: 'No connection. Try again.',
      connection: 'No connection or too slow. Try again.',
      limit: 'Too many requests or AI limit reached. Try again in a minute.',
      auth: "Dictation couldn't verify this app. Add foods by hand, or reopen the app.",
      unavailable: 'Dictation is unavailable right now.',
      'bad-response': "Couldn't analyse. Try again, or add foods by hand.",
      outdated: 'The app was updated. Close and reopen it to dictate.',
      'browser-unsupported': 'Dictation needs iOS 17.4 or later. Add foods by hand.',
    });
  });
});
