import { useCallback, useEffect, useRef, useState } from 'react';
import type { VoiceErrorKind } from '../types/voice-meal';
import { classifyVoiceError, normalizeAudioMime } from '../utils/voice-meal-errors';

export const MAX_RECORDING_MS = 60_000;
const TICK_MS = 250;
/** How long to wait for the recorder's `stop` event before giving up on the recording. */
const STOP_GRACE_MS = 3_000;
/** Preferred recording types, best first; the first one this browser supports is used. */
const RECORDING_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/aac'];
/**
 * Gemini downsamples speech to 16 kb/s and bills audio by duration, so a higher bitrate only makes
 * the upload larger. Browsers that ignore the hint are unaffected.
 */
const AUDIO_BITS_PER_SECOND = 32_000;

type RecorderStatus = 'idle' | 'starting' | 'recording';
type RecorderOptions = { mimeType?: string; audioBitsPerSecond: number };

/** No mimeType when the browser should choose; null when none of the preferred types is supported. */
function pickRecordingOptions(): RecorderOptions | null {
  if (typeof MediaRecorder.isTypeSupported !== 'function') return { audioBitsPerSecond: AUDIO_BITS_PER_SECOND };
  const mimeType = RECORDING_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
  return mimeType ? { mimeType, audioBitsPerSecond: AUDIO_BITS_PER_SECOND } : null;
}

interface Session {
  stream: MediaStream;
  recorder: MediaRecorder;
  chunks: Blob[];
  startedAt: number;
  tick: ReturnType<typeof setInterval> | undefined;
  limit: ReturnType<typeof setTimeout> | undefined;
  grace: ReturnType<typeof setTimeout> | undefined;
  onTrackLost: () => void;
}

const TRACK_EVENTS = ['ended', 'mute'] as const;

/** Releases everything a session holds. After this the session's events are ignored. */
function release(session: Session) {
  clearInterval(session.tick);
  clearTimeout(session.limit);
  clearTimeout(session.grace);
  const { recorder, stream } = session;
  recorder.ondataavailable = null;
  recorder.onstop = null;
  recorder.onerror = null;
  if (recorder.state !== 'inactive') {
    try { recorder.stop(); } catch { /* already stopping */ }
  }
  stream.getTracks().forEach((track) => {
    TRACK_EVENTS.forEach((type) => track.removeEventListener(type, session.onTrackLost));
    track.stop();
  });
}

export function useVoiceRecorder(
  onRecorded: (audio: { blob: Blob; mimeType: string }) => void,
  maxMs = MAX_RECORDING_MS,
) {
  const [status, setStatusState] = useState<RecorderStatus>('idle');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [error, setError] = useState<VoiceErrorKind | null>(null);

  const statusRef = useRef<RecorderStatus>('idle');
  const sessionRef = useRef<Session | null>(null);
  const attemptRef = useRef(0); // bumped by cancel/stop/unmount so a late getUserMedia is dropped
  const unwatchPageRef = useRef<(() => void) | null>(null);
  const onRecordedRef = useRef(onRecorded);
  useEffect(() => { onRecordedRef.current = onRecorded; });

  const unwatchPage = useCallback(() => {
    unwatchPageRef.current?.();
    unwatchPageRef.current = null;
  }, []);

  const setStatus = useCallback((next: RecorderStatus) => {
    statusRef.current = next;
    setStatusState(next);
    if (next === 'idle') unwatchPage(); // every way out of recording passes here
  }, [unwatchPage]);

  const end = useCallback((session: Session, failure: VoiceErrorKind | null) => {
    release(session);
    sessionRef.current = null;
    setStatus('idle');
    if (failure) setError(failure);
  }, [setStatus]);

  const finish = useCallback((session: Session) => {
    const { recorder, chunks } = session;
    const blob = new Blob(chunks, { type: recorder.mimeType || chunks[0]?.type });
    const mimeType = recorder.mimeType || blob.type;
    if (blob.size === 0) return end(session, 'interrupted');
    if (normalizeAudioMime(mimeType) === null) return end(session, 'mic-unsupported');
    end(session, null);
    onRecordedRef.current({ blob, mimeType });
  }, [end]);

  /** Asks the recorder to flush; the timers stop now and a stuck recorder is given up on. */
  const stopSession = useCallback((session: Session) => {
    clearInterval(session.tick);
    clearTimeout(session.limit);
    if (session.recorder.state === 'inactive' || session.grace !== undefined) return;
    session.grace = setTimeout(() => end(session, 'interrupted'), STOP_GRACE_MS);
    session.recorder.stop();
  }, [end]);

  /** The microphone was taken away (call, backgrounding): drop whatever was being captured. */
  const interrupt = useCallback(() => {
    const session = sessionRef.current;
    if (session) return end(session, 'interrupted');
    if (statusRef.current === 'starting') {
      attemptRef.current++;
      setStatus('idle');
      setError('interrupted');
    }
  }, [end, setStatus]);

  const start = useCallback(() => {
    if (statusRef.current !== 'idle') return;
    setError(null);
    setElapsedMs(0);
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setError('mic-unsupported');
      return;
    }
    const options = pickRecordingOptions();
    if (options === null) {
      setError('mic-unsupported');
      return;
    }
    setStatus('starting');
    const attempt = ++attemptRef.current;
    const onVisibility = () => { if (document.visibilityState === 'hidden') interrupt(); };
    document.addEventListener('visibilitychange', onVisibility);
    unwatchPageRef.current = () => document.removeEventListener('visibilitychange', onVisibility);

    navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
      if (attempt !== attemptRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      let session: Session | undefined;
      try {
        const recorder = new MediaRecorder(stream, options);
        const current: Session = {
          stream, recorder, chunks: [], startedAt: Date.now(),
          tick: undefined, limit: undefined, grace: undefined,
          onTrackLost: () => end(current, 'interrupted'),
        };
        session = current;
        recorder.ondataavailable = (e) => { if (e.data.size > 0) current.chunks.push(e.data); };
        recorder.onstop = () => finish(current);
        recorder.onerror = () => end(current, 'interrupted');
        stream.getTracks().forEach((track) => {
          TRACK_EVENTS.forEach((type) => track.addEventListener(type, current.onTrackLost));
        });
        recorder.start();
        current.tick = setInterval(() => setElapsedMs(Date.now() - current.startedAt), TICK_MS);
        current.limit = setTimeout(() => stopSession(current), maxMs);
        sessionRef.current = current;
        setStatus('recording');
      } catch (err) {
        if (session) release(session);
        else stream.getTracks().forEach((track) => track.stop());
        sessionRef.current = null;
        setStatus('idle');
        setError(classifyVoiceError(err, true) === 'mic-denied' ? 'mic-denied' : 'mic-unsupported');
      }
    }, (err: unknown) => {
      if (attempt !== attemptRef.current) return;
      setStatus('idle');
      setError(classifyVoiceError(err, true));
    });
  }, [end, finish, interrupt, maxMs, setStatus, stopSession]);

  const stop = useCallback(() => {
    const session = sessionRef.current;
    if (session) return stopSession(session);
    if (statusRef.current === 'starting') {
      attemptRef.current++; // the late stream is released when it arrives
      setStatus('idle');
    }
  }, [setStatus, stopSession]);

  const cancel = useCallback(() => {
    attemptRef.current++;
    const session = sessionRef.current;
    sessionRef.current = null;
    if (session) release(session);
    setStatus('idle');
    setElapsedMs(0);
    setError(null);
  }, [setStatus]);

  useEffect(() => () => {
    attemptRef.current++;
    if (sessionRef.current) release(sessionRef.current);
    sessionRef.current = null;
    unwatchPage();
  }, [unwatchPage]);

  return { status, elapsedMs, error, start, stop, cancel };
}
