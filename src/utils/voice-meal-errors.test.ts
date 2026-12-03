import { describe, it, expect } from 'vitest';
import { normalizeAudioMime, classifyVoiceError, BadResponseError, OutdatedAppError, VOICE_ERROR_MESSAGES } from './voice-meal-errors';

const named = (name: string) => Object.assign(new Error(name), { name });
const aiError = (code: string, status?: number) =>
  Object.assign(new Error('ai'), { code, customErrorData: status === undefined ? undefined : { status } });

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
    expect(classifyVoiceError(aiError('fetch-error', 429), false)).toBe('offline');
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
    expect(classifyVoiceError(aiError('fetch-error', 401), true)).toBe('auth');
  });
  it.each([402, 429])('should map %i to limit', (s) => {
    expect(classifyVoiceError(aiError('fetch-error', s), true)).toBe('limit');
  });
  it('should map 403 to unavailable', () => {
    expect(classifyVoiceError(aiError('fetch-error', 403), true)).toBe('unavailable');
    expect(classifyVoiceError(aiError('api-not-enabled', 403), true)).toBe('unavailable');
  });
  it.each(['parse-failed', 'response-error', 'AI/parse-failed', 'AI/response-error'])('should map code %s to bad-response', (c) => {
    expect(classifyVoiceError(aiError(c), true)).toBe('bad-response');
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
  it('should map fetch-error without status to offline, prefixed or not', () => {
    expect(classifyVoiceError(aiError('fetch-error'), true)).toBe('offline');
    expect(classifyVoiceError(aiError('AI/fetch-error'), true)).toBe('offline');
  });
  it('should map a fetch-error with another status to unavailable', () => {
    expect(classifyVoiceError(aiError('fetch-error', 500), true)).toBe('unavailable');
  });
  it('should map unknown values to unavailable', () => {
    expect(classifyVoiceError(new Error('boom'), true)).toBe('unavailable');
    expect(classifyVoiceError('nope', true)).toBe('unavailable');
    expect(classifyVoiceError(null, true)).toBe('unavailable');
  });
});

describe('VOICE_ERROR_MESSAGES', () => {
  it('should have the exact copy', () => {
    expect(VOICE_ERROR_MESSAGES).toEqual({
      'mic-denied': 'Microphone blocked. Allow it in Settings, or type instead.',
      'mic-unsupported': 'No microphone here. Type instead.',
      interrupted: 'Recording stopped. Try again.',
      offline: 'No connection. Try again.',
      limit: 'Too many requests or AI limit reached. Try again in a minute.',
      auth: "Dictation couldn't verify this app. Add foods by hand, or reopen the app.",
      unavailable: 'Dictation is unavailable right now.',
      'bad-response': "Couldn't analyse. Try again, or add foods by hand.",
      outdated: 'The app was updated. Close and reopen it to dictate.',
    });
  });
});
