import { useCallback, useEffect, useRef, useState } from 'react';
import { FOOD_SEED } from '../data/food-seed';
import type { Food } from '../types/food';
import type { DraftContext, VoiceDraft, VoiceErrorKind, VoiceInput } from '../types/voice-meal';
import { buildCatalog, formatCatalogLines } from '../utils/voice-meal-catalog';
import { toVoiceDraft } from '../utils/voice-meal-draft';
import { classifyVoiceError, OutdatedAppError } from '../utils/voice-meal-errors';
import { useOnlineStatus } from './useOnlineStatus';
import { useVoiceRecorder } from './useVoiceRecorder';

type VoicePhase = 'idle' | 'starting' | 'recording' | 'analysing' | 'done' | 'error';
/** `canResend`: the failed input is still kept, so Retry can send it again. */
type OwnState =
  | { phase: 'idle' | 'analysing' | 'done' }
  | { phase: 'error'; error: VoiceErrorKind; canResend: boolean };

interface Args {
  foods: Food[];
  context: Omit<DraftContext, 'catalog' | 'now' | 'saidAt'>;
  onDraft: (draft: VoiceDraft) => void;
}

/**
 * The AI SDK calls AbortSignal.any on every request, which iOS only has from 17.4. Checked before
 * anything starts, so an older iPhone never loads reCAPTCHA or App Check for nothing.
 */
const canCallModel = () => typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function';

/** The lazily loaded service. A rejected import is a stale build after a deploy: Retry cannot fix it. */
const loadService = () => import('../services/voice-meal-ai').catch((err: unknown) => {
  throw new OutdatedAppError(err);
});

/** Record or type a meal, analyse it, and hand a draft up. One request at a time; late answers are dropped. */
export function useVoiceMeal({ foods, context, onDraft }: Args) {
  const online = useOnlineStatus();
  const [own, setOwn] = useState<OwnState>({ phase: 'idle' });
  const [lastDraft, setLastDraft] = useState<VoiceDraft | null>(null);

  // Latest values for async callbacks, so a new identity never re-triggers anything.
  const latest = useRef({ foods, context, onDraft, online, recording: false, cancelRecorder: () => {} });

  // Kept for retry, with when its words were complete: a relative day counts from then.
  const lastInput = useRef<{ input: VoiceInput; saidAt: Date } | null>(null);
  const token = useRef(0); // a result is applied only while its token is the current one
  const busy = useRef(false); // synchronous "a request is in flight" guard

  /** `saidAt` defaults to now: typed text is complete when Analyse is tapped. */
  const run = useCallback(async (input: VoiceInput, saidAt = new Date()) => {
    const mine = ++token.current;
    busy.current = true;
    lastInput.current = { input, saidAt };
    latest.current.cancelRecorder(); // a stale microphone error must not mask this request
    setLastDraft(null);
    setOwn({ phase: 'analysing' });
    try {
      const { analyseMeal } = await loadService();
      const catalog = buildCatalog(latest.current.foods, FOOD_SEED);
      const res = await analyseMeal(input, formatCatalogLines(catalog));
      if (mine !== token.current) return;
      // The form may have changed during the analysis: read its context now, keep the catalog as sent.
      const draft = toVoiceDraft(res, { ...latest.current.context, catalog, now: new Date(), saidAt });
      busy.current = false;
      lastInput.current = null;
      setLastDraft(draft);
      setOwn({ phase: 'done' });
      latest.current.onDraft(draft);
    } catch (err) {
      if (mine !== token.current) return;
      busy.current = false;
      // The browser may know the connection is gone before the `offline` event reaches React.
      const stillOnline = latest.current.online && navigator.onLine;
      setOwn({ phase: 'error', error: classifyVoiceError(err, stillOnline), canResend: true });
    }
  }, []);

  // Called once the recording stopped: its words are complete now.
  const recorder = useVoiceRecorder(
    (audio) => { void run({ kind: 'audio', blob: audio.blob, mimeType: audio.mimeType }, new Date()); },
  );

  const { start: startRecorder, cancel: cancelRecorder } = recorder;
  const recording = recorder.status !== 'idle';
  useEffect(() => { latest.current = { foods, context, onDraft, online, recording, cancelRecorder }; });

  useEffect(() => () => { token.current++; busy.current = false; }, []);

  const goOffline = useCallback(() => {
    cancelRecorder(); // the offline error replaces any earlier microphone error
    setOwn({ phase: 'error', error: 'offline', canResend: lastInput.current !== null });
  }, [cancelRecorder]);
  const refuseBrowser = useCallback(() => {
    setOwn({ phase: 'error', error: 'browser-unsupported', canResend: false });
  }, []);
  const isBusy = () => busy.current || latest.current.recording;

  /** Loads the AI chunk, reCAPTCHA and App Check ahead of the request; failures surface on the real call. */
  const prepare = useCallback(() => {
    if (!latest.current.online || !canCallModel()) return;
    loadService().then((m) => m.prepareVoiceMeal()).catch(() => {});
  }, []);

  const startRecording = useCallback(() => {
    if (isBusy()) return;
    if (!canCallModel()) return refuseBrowser();
    if (!latest.current.online) return goOffline();
    lastInput.current = null; // a new recording replaces the old input
    setLastDraft(null);
    setOwn({ phase: 'idle' });
    prepare(); // while the parent speaks
    startRecorder();
  }, [goOffline, prepare, refuseBrowser, startRecorder]);

  const analyseText = useCallback((text: string) => {
    if (isBusy()) return;
    if (!canCallModel()) return refuseBrowser();
    if (!latest.current.online) return goOffline();
    void run({ kind: 'text', text });
  }, [goOffline, refuseBrowser, run]);

  const retry = useCallback(() => {
    const last = lastInput.current;
    if (!last || isBusy()) return;
    if (!canCallModel()) return refuseBrowser();
    if (!latest.current.online) return goOffline();
    void run(last.input, last.saidAt);
  }, [goOffline, refuseBrowser, run]);

  const cancel = useCallback(() => {
    token.current++;
    busy.current = false;
    lastInput.current = null;
    cancelRecorder();
    setLastDraft(null);
    setOwn({ phase: 'idle' });
  }, [cancelRecorder]);

  let phase: VoicePhase = own.phase;
  let error: VoiceErrorKind | null = own.phase === 'error' ? own.error : null;
  let canResend = own.phase === 'error' && own.canResend;
  if (recording) {
    // 'starting' while the permission prompt is open or the microphone warms up: nothing is captured yet.
    phase = recorder.status === 'starting' ? 'starting' : 'recording';
    error = null;
    canResend = false;
  } else if (recorder.error && (own.phase === 'idle' || own.phase === 'error')) {
    // A recorder error comes after startRecording cleared the input: nothing to re-send.
    phase = 'error';
    error = recorder.error;
  }

  return {
    phase, error, canResend, elapsedMs: recorder.elapsedMs, lastDraft,
    prepare, startRecording, stopRecording: recorder.stop, cancel, analyseText, retry,
  };
}
