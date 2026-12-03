import { useCallback, useEffect, useRef, useState } from 'react';
import { FOOD_SEED } from '../data/food-seed';
import type { Food } from '../types/food';
import type { DraftContext, VoiceDraft, VoiceErrorKind, VoiceInput } from '../types/voice-meal';
import { buildCatalog, formatCatalogLines } from '../utils/voice-meal-catalog';
import { toVoiceDraft } from '../utils/voice-meal-draft';
import { classifyVoiceError } from '../utils/voice-meal-errors';
import { useOnlineStatus } from './useOnlineStatus';
import { useVoiceRecorder } from './useVoiceRecorder';

type VoicePhase = 'idle' | 'recording' | 'analysing' | 'done' | 'error';
type OwnState = { phase: 'idle' | 'analysing' | 'done' } | { phase: 'error'; error: VoiceErrorKind };

interface Args {
  foods: Food[];
  context: Omit<DraftContext, 'catalog' | 'now'>;
  onDraft: (draft: VoiceDraft) => void;
}

/** Record or type a meal, analyse it, and hand a draft up. One request at a time; late answers are dropped. */
export function useVoiceMeal({ foods, context, onDraft }: Args) {
  const online = useOnlineStatus();
  const [own, setOwn] = useState<OwnState>({ phase: 'idle' });
  const [lastDraft, setLastDraft] = useState<VoiceDraft | null>(null);

  // Latest values for async callbacks, so a new identity never re-triggers anything.
  const latest = useRef({ foods, context, onDraft, online, recording: false });

  const lastInput = useRef<VoiceInput | null>(null); // kept for retry
  const token = useRef(0); // a result is applied only while its token is the current one
  const busy = useRef(false); // synchronous "a request is in flight" guard

  const run = useCallback(async (input: VoiceInput) => {
    const mine = ++token.current;
    busy.current = true;
    lastInput.current = input;
    setOwn({ phase: 'analysing' });
    try {
      const { analyseMeal } = await import('../services/voice-meal-ai');
      const { foods: currentFoods, context: currentContext } = latest.current;
      const catalog = buildCatalog(currentFoods, FOOD_SEED);
      const res = await analyseMeal(input, formatCatalogLines(catalog));
      if (mine !== token.current) return;
      const draft = toVoiceDraft(res, { ...currentContext, catalog, now: new Date() });
      busy.current = false;
      lastInput.current = null;
      setLastDraft(draft);
      setOwn({ phase: 'done' });
      latest.current.onDraft(draft);
    } catch (err) {
      if (mine !== token.current) return;
      busy.current = false;
      setOwn({ phase: 'error', error: classifyVoiceError(err, latest.current.online) });
    }
  }, []);

  const recorder = useVoiceRecorder(
    (audio) => { void run({ kind: 'audio', blob: audio.blob, mimeType: audio.mimeType }); },
  );

  const { start: startRecorder, cancel: cancelRecorder } = recorder;
  const recording = recorder.status !== 'idle';
  useEffect(() => { latest.current = { foods, context, onDraft, online, recording }; });

  useEffect(() => () => { token.current++; busy.current = false; }, []);

  const goOffline = useCallback(() => setOwn({ phase: 'error', error: 'offline' }), []);
  const isBusy = () => busy.current || latest.current.recording;

  const startRecording = useCallback(() => {
    if (isBusy()) return;
    if (!latest.current.online) return goOffline();
    setOwn({ phase: 'idle' });
    // Load the AI chunk and App Check token while the parent speaks; failures surface on the real call.
    import('../services/voice-meal-ai').then((m) => m.prepareVoiceMeal()).catch(() => {});
    startRecorder();
  }, [goOffline, startRecorder]);

  const analyseText = useCallback((text: string) => {
    if (isBusy()) return;
    if (!latest.current.online) return goOffline();
    cancelRecorder(); // clears a stale microphone error
    void run({ kind: 'text', text });
  }, [goOffline, cancelRecorder, run]);

  const retry = useCallback(() => {
    const input = lastInput.current;
    if (!input || isBusy()) return;
    if (!latest.current.online) return goOffline();
    void run(input);
  }, [goOffline, run]);

  const cancel = useCallback(() => {
    token.current++;
    busy.current = false;
    lastInput.current = null;
    cancelRecorder();
    setOwn({ phase: 'idle' });
  }, [cancelRecorder]);

  let phase: VoicePhase = own.phase;
  let error: VoiceErrorKind | null = own.phase === 'error' ? own.error : null;
  if (recording) {
    phase = 'recording';
    error = null;
  } else if (recorder.error) {
    phase = 'error';
    error = recorder.error;
  }

  return {
    phase, error, elapsedMs: recorder.elapsedMs, lastDraft,
    startRecording, stopRecording: recorder.stop, cancel, analyseText, retry,
  };
}
