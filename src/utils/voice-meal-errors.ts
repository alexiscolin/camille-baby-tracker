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

export const VOICE_ERROR_MESSAGES: Record<VoiceErrorKind, string> = {
  'mic-denied': 'Microphone blocked. Allow it in Settings, or type instead.',
  'mic-unsupported': 'No microphone here. Type instead.',
  interrupted: 'Recording stopped. Try again.',
  offline: 'No connection. Try again.',
  limit: 'AI limit reached for this month. Add foods by hand.',
  auth: 'Sign-in expired. Reload the app.',
  unavailable: 'Dictation is unavailable right now.',
  'bad-response': "Couldn't analyse. Try again, or add foods by hand.",
};

const MIC_DENIED = ['NotAllowedError', 'SecurityError'];
const MIC_UNSUPPORTED = ['NotFoundError', 'NotSupportedError', 'OverconstrainedError'];

/** firebase/ai AIError.code is bare ('fetch-error') in 2.10; accept the 'AI/' prefixed form too. */
const bareCode = (code: unknown): string | undefined =>
  typeof code === 'string' ? code.replace(/^AI\//, '') : undefined;

const httpStatus = (err: object): number | undefined => {
  const data = (err as { customErrorData?: unknown }).customErrorData;
  if (typeof data !== 'object' || data === null) return undefined;
  const status = (data as { status?: unknown }).status;
  return typeof status === 'number' ? status : undefined;
};

export function classifyVoiceError(err: unknown, online: boolean): VoiceErrorKind {
  if (!online) return 'offline';
  if (typeof err !== 'object' || err === null) return 'unavailable';

  const name = (err as { name?: unknown }).name;
  if (typeof name === 'string') {
    if (MIC_DENIED.includes(name)) return 'mic-denied';
    if (MIC_UNSUPPORTED.includes(name)) return 'mic-unsupported';
    if (name === 'BadResponseError') return 'bad-response';
  }
  if (err instanceof BadResponseError) return 'bad-response';

  const status = httpStatus(err);
  if (status === 401) return 'auth';
  if (status === 402 || status === 429) return 'limit';
  if (status === 403) return 'unavailable';

  const code = bareCode((err as { code?: unknown }).code);
  if (code === 'parse-failed' || code === 'response-error') return 'bad-response';
  if (code === 'fetch-error' && status === undefined) return 'offline';
  return 'unavailable';
}
