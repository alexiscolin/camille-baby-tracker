import { useCallback, useEffect, useRef, useState } from 'react';
import type { VoiceErrorKind } from '../types/voice-meal';
import { classifyVoiceError, normalizeAudioMime } from '../utils/voice-meal-errors';

export const MAX_RECORDING_MS = 60_000;
const TICK_MS = 250;

type RecorderStatus = 'idle' | 'starting' | 'recording';

interface Session {
  stream: MediaStream;
  recorder: MediaRecorder;
  chunks: Blob[];
  startedAt: number;
  tick: ReturnType<typeof setInterval> | undefined;
  limit: ReturnType<typeof setTimeout> | undefined;
  onTrackEnded: () => void;
}

/** Releases everything a session holds. After this the session's events are ignored. */
function release(session: Session) {
  clearInterval(session.tick);
  clearTimeout(session.limit);
  const { recorder, stream } = session;
  recorder.ondataavailable = null;
  recorder.onstop = null;
  recorder.onerror = null;
  if (recorder.state !== 'inactive') {
    try { recorder.stop(); } catch { /* already stopping */ }
  }
  stream.getTracks().forEach((track) => {
    track.removeEventListener('ended', session.onTrackEnded);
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
  const attemptRef = useRef(0); // bumped by cancel/unmount so a late getUserMedia is dropped
  const onRecordedRef = useRef(onRecorded);
  useEffect(() => { onRecordedRef.current = onRecorded; });

  const setStatus = useCallback((next: RecorderStatus) => {
    statusRef.current = next;
    setStatusState(next);
  }, []);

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

  const start = useCallback(() => {
    if (statusRef.current !== 'idle') return;
    setError(null);
    setElapsedMs(0);
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setError('mic-unsupported');
      return;
    }
    setStatus('starting');
    const attempt = ++attemptRef.current;

    navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
      if (attempt !== attemptRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      let session: Session | undefined;
      try {
        const recorder = new MediaRecorder(stream);
        const current: Session = {
          stream, recorder, chunks: [], startedAt: Date.now(), tick: undefined, limit: undefined,
          onTrackEnded: () => end(current, 'interrupted'),
        };
        session = current;
        recorder.ondataavailable = (e) => { if (e.data.size > 0) current.chunks.push(e.data); };
        recorder.onstop = () => finish(current);
        recorder.onerror = () => end(current, 'interrupted');
        stream.getTracks().forEach((track) => track.addEventListener('ended', current.onTrackEnded));
        recorder.start();
        current.tick = setInterval(() => setElapsedMs(Date.now() - current.startedAt), TICK_MS);
        current.limit = setTimeout(() => { if (recorder.state !== 'inactive') recorder.stop(); }, maxMs);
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
  }, [end, finish, maxMs, setStatus]);

  const stop = useCallback(() => {
    const recorder = sessionRef.current?.recorder;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
  }, []);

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
  }, []);

  return { status, elapsedMs, error, start, stop, cancel };
}
