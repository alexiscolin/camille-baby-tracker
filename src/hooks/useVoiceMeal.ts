import { useCallback, useEffect, useRef, useState } from 'react';
import { FOOD_SEED } from '../data/food-seed';
import type { Food } from '../types/food';
import type { DraftContext, MealErrorKind, MealInput, VoiceDraft, VoiceMealResponse } from '../types/voice-meal';
import { buildCatalog, formatCatalogLines } from '../utils/voice-meal-catalog';
import { toVoiceDraft } from '../utils/voice-meal-draft';
import { classifyVoiceError, OutdatedAppError, PhotoUnreadableError } from '../utils/voice-meal-errors';
import { preparePhoto } from '../utils/photo-prep';
import { useOnlineStatus } from './useOnlineStatus';
import { useVoiceRecorder } from './useVoiceRecorder';

type VoicePhase = 'idle' | 'starting' | 'recording' | 'analysing' | 'done' | 'error';
/** `canResend`: the failed input is still kept, so Retry can send it again. `unreadablePhoto`: counts from 1. */
type OwnState =
  | { phase: 'idle' | 'analysing' | 'done' }
  | { phase: 'error'; error: MealErrorKind; canResend: boolean; unreadablePhoto?: number };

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

/** The lazily loaded services. A rejected import is a stale build after a deploy: Retry cannot fix it. */
const loadService = () => import('../services/voice-meal-ai').catch((err: unknown) => {
  throw new OutdatedAppError(err);
});
const loadPhotoService = () => import('../services/photo-meal-ai').catch((err: unknown) => {
  throw new OutdatedAppError(err);
});

/** Audio and text go to the voice call, photos to the photo call; both answer in the voice shape. */
/** `signal` stops a photo upload; a dictation is small enough to be dropped instead. */
async function analyseInput(input: MealInput, catalogLines: () => string, signal: AbortSignal): Promise<VoiceMealResponse> {
  if (input.kind === 'images') {
    const { analysePhotos } = await loadPhotoService();
    return (await analysePhotos(input.images, catalogLines(), signal)).response;
  }
  const { analyseMeal } = await loadService();
  return analyseMeal(input, catalogLines());
}

/** Record, type or photograph a meal, analyse it, and hand a draft up. One request at a time; late answers are dropped. */
export function useVoiceMeal({ foods, context, onDraft }: Args) {
  const online = useOnlineStatus();
  const [own, setOwn] = useState<OwnState>({ phase: 'idle' });
  const [lastDraft, setLastDraft] = useState<VoiceDraft | null>(null);

  // Latest values for async callbacks, so a new identity never re-triggers anything.
  const latest = useRef({ foods, context, onDraft, online, recording: false, cancelRecorder: () => {} });

  // Kept for retry, with when its words were complete: a relative day counts from then.
  const lastInput = useRef<{ input: MealInput; saidAt: Date } | null>(null);
  const token = useRef(0); // a result is applied only while its token is the current one
  const busy = useRef(false); // synchronous "a request is in flight" guard
  const upload = useRef<AbortController | null>(null); // the request in flight, aborted by Cancel and unmount

  /** `saidAt` defaults to now: typed text is complete when Analyse is tapped. */
  const run = useCallback(async (input: MealInput, saidAt = new Date()) => {
    const mine = ++token.current;
    upload.current?.abort();
    const controller = new AbortController();
    upload.current = controller;
    busy.current = true;
    lastInput.current = { input, saidAt };
    latest.current.cancelRecorder(); // a stale microphone error must not mask this request
    setLastDraft(null);
    setOwn({ phase: 'analysing' });
    try {
      const catalog = buildCatalog(latest.current.foods, FOOD_SEED);
      const res = await analyseInput(input, () => formatCatalogLines(catalog), controller.signal);
      if (mine !== token.current) return;
      // The form may have changed during the analysis: read its context now, keep the catalog as sent.
      // Only photos are given plausible amounts: a spoken amount beats an invented one.
      // A photo's words were read, a typed description's typed, never heard: its questions say so.
      const { stage, ...context } = latest.current.context;
      const photos = input.kind === 'images';
      const typed = input.kind === 'text';
      const draft = toVoiceDraft(res, {
        ...context, ...(photos ? { fromPhotos: true } : {}), ...(typed ? { fromText: true } : {}), ...(photos && stage ? { stage } : {}),
        catalog, now: new Date(), saidAt,
      });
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

  useEffect(() => () => { token.current++; busy.current = false; upload.current?.abort(); }, []);

  const goOffline = useCallback(() => {
    cancelRecorder(); // the offline error replaces any earlier microphone error
    setOwn({ phase: 'error', error: 'offline', canResend: lastInput.current !== null });
  }, [cancelRecorder]);
  const refuseBrowser = useCallback(() => {
    setOwn({ phase: 'error', error: 'browser-unsupported', canResend: false });
  }, []);
  const isBusy = () => busy.current || latest.current.recording;

  /** Loads the AI chunk, reCAPTCHA and App Check ahead of the request; failures surface on the real call. */
  const prepare = useCallback((kind: 'voice' | 'photo' = 'voice') => {
    if (!latest.current.online || !canCallModel()) return;
    if (kind === 'photo') loadPhotoService().then((m) => m.preparePhotoMeal()).catch(() => {});
    else loadService().then((m) => m.prepareVoiceMeal()).catch(() => {});
  }, []);

  /** Before the photo picker opens: an iPhone that cannot call the model is told now, not after six photos. */
  const checkBrowser = useCallback(() => {
    if (canCallModel()) return true;
    refuseBrowser();
    return false;
  }, [refuseBrowser]);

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

  /**
   * Re-encodes each photo (JPEG, no metadata), one at a time, then sends them all. A photo the
   * browser cannot read stops the batch before anything is sent, naming that photo.
   */
  const analysePhotos = useCallback(async (files: File[]) => {
    if (isBusy() || files.length === 0) return;
    if (!canCallModel()) return refuseBrowser();
    if (!latest.current.online) return goOffline();
    const mine = ++token.current;
    busy.current = true;
    lastInput.current = null;
    latest.current.cancelRecorder();
    setLastDraft(null);
    setOwn({ phase: 'analysing' });
    const images: Blob[] = [];
    try {
      for (const [i, file] of files.entries()) {
        images.push(await preparePhoto(file, i + 1));
        if (mine !== token.current) return;
      }
    } catch (err) {
      if (mine !== token.current) return;
      busy.current = false;
      const photo = err instanceof PhotoUnreadableError ? err.photo : images.length + 1;
      setOwn({ phase: 'error', error: 'photo-unreadable', canResend: false, unreadablePhoto: photo });
      return;
    }
    void run({ kind: 'images', images });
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
    upload.current?.abort();
    busy.current = false;
    lastInput.current = null;
    cancelRecorder();
    setLastDraft(null);
    setOwn({ phase: 'idle' });
  }, [cancelRecorder]);

  let phase: VoicePhase = own.phase;
  let error: MealErrorKind | null = own.phase === 'error' ? own.error : null;
  const unreadablePhoto = own.phase === 'error' ? own.unreadablePhoto ?? null : null;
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
    phase, error, canResend, unreadablePhoto, elapsedMs: recorder.elapsedMs, lastDraft,
    prepare, checkBrowser, startRecording, stopRecording: recorder.stop, cancel, analyseText, analysePhotos, retry,
  };
}
