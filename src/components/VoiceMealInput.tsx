import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ChangeEvent, ReactNode } from 'react';
import { format, isValid } from 'date-fns';
import { Camera, CircleAlert, Info, LoaderCircle, Mic, PenLine, RotateCcw, Square } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { useVoiceMeal } from '../hooks/useVoiceMeal';
import type { Food } from '../types/food';
import { MAX_VOICE_TEXT_LENGTH } from '../types/voice-meal';
import type { DraftContext, MealErrorKind, VoiceDraft, VoiceHint } from '../types/voice-meal';
import { PHOTO_ERROR_MESSAGES, VOICE_ERROR_MESSAGES } from '../utils/voice-meal-errors';
import { allergenLabel } from '../utils/allergens';
import { MAX_PHOTOS } from '../utils/photo-prep';
import { PhotoTray, type StagedPhoto } from './PhotoTray';
import styles from './VoiceMealInput.module.css';

const HINT_MESSAGES: Record<Exclude<VoiceHint, 'day-changed' | 'label-allergens'>, string> = {
  reaction: 'You mentioned a reaction — use "Log a reaction" below.',
  'multiple-meals': 'One meal per dictation — only this one was filled.',
  'day-unclear': 'Day not clear — set the date above.',
  'time-rejected': 'Time not applied — check it above.',
  duplicate: 'Already in this meal — skipped.',
  overflow: '12 foods max — the rest was skipped.',
  full: '12 foods max — this meal is full, nothing was added.',
  empty: 'No food recognised. Try again, or add foods by hand.',
};

/** Retry cannot fix these; their message already says what to do instead. */
const NO_RETRY: readonly MealErrorKind[] = ['mic-unsupported', 'auth', 'outdated', 'browser-unsupported', 'photo-unreadable'];

const OFFLINE_REASON = 'Needs a connection';

/** A second tap on Dictate or Retry lands on the panel that just opened: Cancel ignores it. */
const CANCEL_GUARD_MS = 400;

type FocusTarget = 'dictate' | 'photo' | 'stop' | 'panel' | 'textarea' | 'describe';
/**
 * What shows under the toolbar: the recording, the wait (the microphone starting or the analysis),
 * the text box, an error, the photos' tray, or what a draft said. Null: nothing.
 */
export type VoicePanel = 'recording' | 'waiting' | 'describe' | 'error' | 'tray' | 'result' | null;
/** What the last analysis was fed: it words the result line, the errors and the busy report. */
type InputKind = 'voice' | 'photo';
type Phase = ReturnType<typeof useVoiceMeal>['phase'];

const isBusy = (phase: Phase) => phase === 'starting' || phase === 'recording' || phase === 'analysing';

/** `photo` counts from 1, as the tray shows the photos. */
function errorMessage(error: MealErrorKind, photo: number | null, kind: InputKind): string {
  if (error !== 'photo-unreadable') return (kind === 'photo' ? PHOTO_ERROR_MESSAGES : VOICE_ERROR_MESSAGES)[error];
  return photo === null ? "Couldn't read a photo. Remove it or pick another." : `Couldn't read photo ${photo}. Remove it or pick another.`;
}

function questionsToAnswer(count: number): string {
  if (count === 0) return '';
  return count === 1 ? '1 question to answer' : `${count} questions to answer`;
}

function formatElapsed(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** `day` is a calendar date: read as local midnight (a date-time form), never as UTC. */
function hintText(hint: VoiceHint, draft: VoiceDraft | null): string | null {
  if (hint === 'label-allergens') {
    const labels = (draft?.labelAllergens ?? []).map((a) => allergenLabel(a).toLowerCase());
    return labels.length > 0 ? `Label also lists: ${labels.join(', ')} — not added as foods.` : null;
  }
  if (hint !== 'day-changed') return HINT_MESSAGES[hint];
  const day = draft?.day;
  const date = day ? new Date(`${day}T00:00:00`) : null;
  return date && isValid(date) ? `Date set to ${format(date, 'EEE d MMM')} — check it above.` : null;
}

interface VoiceMealInputProps {
  foods: Food[];
  /**
   * True while the food catalog loads (every food would look never-eaten and turn into a question)
   * and while the meal saves (a dictation landing then would be lost when the form closes).
   */
  disabled: boolean;
  context: Omit<DraftContext, 'catalog' | 'now' | 'saidAt'>;
  onDraft: (draft: VoiceDraft) => void;
  /**
   * True while recording or analysing, false once that ends or the control unmounts. `kind` is
   * 'photo' when photos are being analysed, absent for a dictation or typed text.
   */
  onBusyChange?: (busy: boolean, kind?: 'photo') => void;
  /**
   * What shows under the toolbar changed (never as the form opens), with the panel it replaced: the
   * Foods field and the meal below moved, under a finger that may have been on that panel's Cancel,
   * Stop, Analyse or Retry. Told before the browser paints.
   */
  onPanelChange?: (panel: VoicePanel, previous: VoicePanel) => void;
}

/**
 * Describe, photograph or dictate a meal. Renders the toolbar and the state panel as siblings, so the
 * toolbar takes the Foods row while the panel wraps under it at full width.
 */
export function VoiceMealInput({ foods, disabled, context, onDraft, onBusyChange, onPanelChange }: VoiceMealInputProps) {
  const online = useOnlineStatus();
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState('');
  const [photos, setPhotos] = useState<StagedPhoto[]>([]);
  const [lastKind, setLastKind] = useState<InputKind>('voice');
  const lastAction = useRef<'record' | 'text' | 'photo'>('record');

  const voice = useVoiceMeal({
    foods,
    context,
    onDraft: (draft) => {
      if (lastAction.current === 'text') setText('');
      if (lastAction.current === 'photo') setPhotos([]);
      onDraft(draft);
    },
  });
  const { phase, error, lastDraft } = voice;

  const textId = useId();
  const dictateRef = useRef<HTMLButtonElement>(null);
  const photoRef = useRef<HTMLButtonElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const describeRef = useRef<HTMLButtonElement>(null);
  const stopRef = useRef<HTMLButtonElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const focusNext = useRef<FocusTarget | null>(null);
  const previousPhase = useRef(phase);
  const phaseChangedAt = useRef(-Infinity);
  /**
   * The photos being analysed were sent as they were picked, never shown: Cancel drops them. Sent
   * again from the tray (after an error), Cancel gives them back to it.
   */
  const sentAsPicked = useRef(false);

  const busy = isBusy(phase);
  const unavailable = disabled || !online;

  // Latest callback in a ref, so a new identity each render never reports a spurious false/true.
  const onBusyChangeRef = useRef(onBusyChange);
  useEffect(() => { onBusyChangeRef.current = onBusyChange; });
  useEffect(() => {
    if (!busy) return;
    const report = (value: boolean) => {
      if (lastKind === 'photo') onBusyChangeRef.current?.(value, 'photo');
      else onBusyChangeRef.current?.(value);
    };
    report(true);
    return () => report(false);
  }, [busy, lastKind]);

  // The button that had focus often disappears (Stop, Cancel) or turns disabled (Dictate):
  // move focus to where the next step is instead of letting it fall back to the page.
  useEffect(() => {
    if (previousPhase.current !== phase) phaseChangedAt.current = Date.now();
    const wasBusy = isBusy(previousPhase.current);
    previousPhase.current = phase;
    const wanted = focusNext.current;
    // Stop only appears once the microphone runs: the request waits through 'starting'.
    focusNext.current = wanted === 'stop' && phase === 'starting' ? 'stop' : null;
    const active = document.activeElement;
    // Without an action of ours, only step in when the recording or analysis ended on its own.
    const lost = wasBusy && (!active || active === document.body);
    if (!wanted && !lost) return;
    const order: FocusTarget[] = wanted ? [wanted, 'panel', 'dictate'] : ['panel', 'dictate'];
    const elements: Record<FocusTarget, HTMLElement | null> = {
      dictate: dictateRef.current,
      photo: photoRef.current,
      stop: stopRef.current,
      panel: panelRef.current,
      textarea: textareaRef.current,
      describe: describeRef.current,
    };
    for (const target of order) {
      const el = elements[target];
      el?.focus({ preventScroll: true }); // every target sits in this control, next to the last tap
      if (el && document.activeElement === el) return;
    }
  }, [phase, typing, photos.length]);

  function record() {
    lastAction.current = 'record';
    setLastKind('voice');
    focusNext.current = 'stop';
    setTyping(false);
    voice.startRecording();
  }

  function analyse() {
    lastAction.current = 'text';
    setLastKind('voice');
    focusNext.current = 'panel';
    setTyping(false);
    voice.analyseText(text.trim());
  }

  function cancel() {
    if (Date.now() - phaseChangedAt.current < CANCEL_GUARD_MS) return;
    const drop = lastAction.current === 'photo' && sentAsPicked.current;
    if (drop) setPhotos([]);
    // Photos kept come back in the tray; dropped, the next step is another pick.
    focusNext.current = drop ? 'photo' : photos.length > 0 ? 'panel' : 'dictate';
    voice.cancel();
  }

  function retry() {
    sentAsPicked.current = false; // a photo Retry is the tray's
    if (lastAction.current === 'text') return text.trim() ? analyse() : openText();
    if (lastAction.current === 'photo' && !voice.canResend) return analysePhotos(photos);
    // Nothing kept to re-send (the microphone failed before anything was recorded): record again.
    if (!voice.canResend) return record();
    setLastKind(lastAction.current === 'photo' ? 'photo' : 'voice');
    focusNext.current = 'panel';
    voice.retry();
  }

  function openText() {
    focusNext.current = 'textarea';
    setTyping(true);
    voice.prepare(); // load the AI chunk, reCAPTCHA and App Check while the parent types
  }

  function closeText() {
    focusNext.current = 'describe';
    setTyping(false);
  }

  /**
   * The system picker: Take Photo, Photo Library (screenshots included) or Choose File on iPhone.
   * Backing out of it changes nothing: the form only changes once photos are picked.
   */
  function openPicker() {
    if (!voice.checkBrowser()) {
      setLastKind('photo'); // an iPhone before 17.4 is told now, not after six photos
      return;
    }
    voice.prepare('photo'); // load the AI chunk, reCAPTCHA and App Check while the parent picks
    fileRef.current?.click();
  }

  /** A changed batch is a new one: an earlier error about the old batch no longer applies. */
  function changePhotos(next: StagedPhoto[]) {
    if (phase === 'error') voice.cancel();
    setPhotos(next);
  }

  /**
   * A pick is sent at once, Cancel at hand while it is analysed: asking « add more? » first cost a tap
   * on every photo meal, for a rare yes. The tray is for after an error, to retry, remove or add:
   * photos picked while it is open join it and wait for its Analyse. So does a pick past six, which
   * the tray shows cut to six rather than sending part of it unsaid, and a pick made as the form became
   * unavailable (the picker was open): its Analyse waits for the form, as Photo did.
   */
  function onPicked(e: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = ''; // the same photo can be picked again after its removal
    if (picked.length === 0) return;
    setTyping(false);
    focusNext.current = 'panel';
    const all = [...photos, ...picked.map((file) => ({ id: crypto.randomUUID(), file }))];
    const kept = all.slice(0, MAX_PHOTOS);
    changePhotos(kept);
    if (photos.length === 0 && all.length <= MAX_PHOTOS && !unavailable) analysePhotos(kept, true);
  }

  function analysePhotos(batch: StagedPhoto[], asPicked = false) {
    lastAction.current = 'photo';
    setLastKind('photo');
    focusNext.current = 'panel';
    sentAsPicked.current = asPicked;
    voice.analysePhotos(batch.map((p) => p.file));
  }

  function cancelPhotos() {
    focusNext.current = 'photo';
    changePhotos([]);
  }

  function removePhoto(id: string) {
    const next = photos.filter((p) => p.id !== id);
    if (next.length === 0) focusNext.current = 'photo'; // the tray goes with its last photo
    changePhotos(next);
  }

  const hints = (lastDraft?.hints ?? [])
    .map((hint) => ({ hint, text: hintText(hint, lastDraft) }))
    .filter((h): h is { hint: VoiceHint; text: string } => h.text !== null);
  // A dictation is said back, so a misheard word shows before Save. What photos read is already
  // on screen as the rows, lines and questions it became: said again, it is only noise.
  const heard = lastKind === 'photo'
    ? 'Photos read.'
    : lastDraft?.transcript ? `Heard: « ${lastDraft.transcript} »` : '';
  const shownTranscript = lastKind === 'photo' ? '' : lastDraft?.transcript ?? '';
  const message = phase === 'error' && error ? errorMessage(error, voice.unreadablePhoto, lastKind) : '';
  // One input at a time: while photos wait, they own the panel, errors about them included, so
  // Cancel and Remove stay at hand; Dictate and Describe wait for the tray to empty.
  const staged = photos.length > 0;
  const cancelBtn = <button type="button" className={styles.ghostBtn} onClick={cancel}>Cancel</button>;

  // Busy panels open where Dictate or Retry was tapped (right side): Cancel goes on the left,
  // Stop or the status text on the right, so a second tap never discards anything.
  let panel: ReactNode = null;
  let shown: VoicePanel = null;
  let announcement = '';
  if (phase === 'recording') {
    shown = 'recording';
    announcement = 'Recording';
    panel = (
      <div className={styles.recording}>
        {cancelBtn}
        <span className={styles.recDot} aria-hidden="true" />
        <span className={styles.recTime}>{`Recording ${formatElapsed(voice.elapsedMs)}`}</span>
        <button ref={stopRef} type="button" className={styles.solidBtn} onClick={voice.stopRecording}>
          <Square size={12} fill="currentColor" aria-hidden="true" />
          Stop
        </button>
      </div>
    );
  } else if (phase === 'starting' || phase === 'analysing') {
    // 'starting': the permission prompt is open or the microphone warms up; nothing is captured yet.
    const status = phase === 'starting' ? 'Starting mic…' : 'Analysing…';
    shown = 'waiting';
    announcement = status;
    panel = (
      <div className={styles.waiting}>
        {cancelBtn}
        <span className={styles.status}>
          <LoaderCircle size={16} className={styles.spinner} aria-hidden="true" />
          <span>{status}</span>
        </span>
      </div>
    );
  } else {
    if (message) announcement = message;
    if (phase === 'done') {
      const questions = questionsToAnswer(lastDraft?.questions.length ?? 0);
      announcement = [heard, ...hints.map((h) => h.text), questions].filter(Boolean).join(' ');
    }

    if (typing) {
      shown = 'describe';
      panel = (
        <div className={styles.textBox}>
          <label className={styles.textLabel} htmlFor={textId}>Describe the meal</label>
          <textarea
            ref={textareaRef}
            id={textId}
            className={styles.textarea}
            rows={3}
            maxLength={MAX_VOICE_TEXT_LENGTH}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className={styles.textActions}>
            <button type="button" className={styles.ghostBtn} onClick={closeText}>Cancel</button>
            <button
              type="button"
              className={styles.solidBtn}
              disabled={unavailable || !text.trim()}
              onClick={analyse}
            >
              Analyse
            </button>
          </div>
        </div>
      );
    } else if (phase === 'error' && error && !staged) {
      shown = 'error';
      panel = (
        <div className={styles.error}>
          <p className={styles.errorText}>
            <CircleAlert size={16} className={styles.errorIcon} aria-hidden="true" />
            {message}
          </p>
          {!NO_RETRY.includes(error) && (
            <button type="button" className={styles.softBtn} disabled={unavailable} onClick={retry}>
              <RotateCcw size={14} aria-hidden="true" />
              Retry
            </button>
          )}
        </div>
      );
    } else if (staged) {
      const failed = phase === 'error' && error !== null;
      shown = 'tray';
      panel = (
        <PhotoTray
          photos={photos}
          max={MAX_PHOTOS}
          disabled={unavailable}
          error={failed ? message : undefined}
          onRetry={failed && voice.canResend && !NO_RETRY.includes(error) ? retry : undefined}
          blocked={failed && NO_RETRY.includes(error)}
          onAdd={openPicker}
          onRemove={removePhoto}
          onCancel={cancelPhotos}
          onAnalyse={() => analysePhotos(photos)}
        />
      );
    } else if (phase === 'done' && (shownTranscript || hints.length > 0)) {
      shown = 'result';
      panel = (
        <div className={styles.result}>
          {shownTranscript && (
            <p className={styles.heard}>
              <span className={styles.heardLabel}>Heard:</span> « {shownTranscript} »
            </p>
          )}
          {hints.length > 0 && (
            <ul className={styles.hints} role="list">
              {hints.map(({ hint, text: message }) => (
                <li key={hint} className={styles.hint}>
                  <Info size={16} className={styles.hintIcon} aria-hidden="true" />
                  {message}
                </li>
              ))}
            </ul>
          )}
        </div>
      );
    }
  }

  // In the commit that drew it, before the browser paints and takes the next tap: a hold set any later
  // lets a tap through onto what moved under the finger.
  const drawnPanel = useRef(shown);
  useLayoutEffect(() => {
    const previous = drawnPanel.current;
    if (previous === shown) return;
    drawnPanel.current = shown;
    onPanelChange?.(shown, previous);
  });

  return (
    <>
      <div className={styles.toolbar}>
        {/* Short labels: the three pills fit one row at 342 px. Never hidden while it cannot be used,
            only disabled: Photo and Dictate would slide over to where it was, under a second tap, or
            change lines where a larger text size wraps them. */}
        {!online ? (
          <span className={styles.offline}>{OFFLINE_REASON}</span>
        ) : (
          <button
            ref={describeRef}
            type="button"
            className={styles.describeBtn}
            disabled={disabled || busy || staged || typing}
            onClick={openText}
          >
            <PenLine size={16} aria-hidden="true" />
            Describe
          </button>
        )}
        <button
          ref={photoRef}
          type="button"
          className={styles.photoBtn}
          disabled={unavailable || busy || photos.length >= MAX_PHOTOS}
          title={online ? undefined : OFFLINE_REASON}
          onClick={openPicker}
        >
          <Camera size={16} aria-hidden="true" />
          Photo
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={onPicked}
        />
        <button
          ref={dictateRef}
          type="button"
          className={styles.dictateBtn}
          disabled={unavailable || busy || staged}
          title={online ? undefined : OFFLINE_REASON}
          onClick={record}
        >
          <Mic size={16} aria-hidden="true" />
          Dictate
        </button>
      </div>

      {panel && (
        <div ref={panelRef} className={styles.panel} tabIndex={-1}>
          {panel}
        </div>
      )}

      <p className="sr-only" role="status">{announcement}</p>
    </>
  );
}
