import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { format, isValid } from 'date-fns';
import { CircleAlert, Info, LoaderCircle, Mic, RotateCcw, Square } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { useVoiceMeal } from '../hooks/useVoiceMeal';
import type { Food } from '../types/food';
import { MAX_VOICE_TEXT_LENGTH } from '../types/voice-meal';
import type { DraftContext, MealErrorKind, VoiceDraft, VoiceHint } from '../types/voice-meal';
import { VOICE_ERROR_MESSAGES } from '../utils/voice-meal-errors';
import styles from './VoiceMealInput.module.css';

const HINT_MESSAGES: Record<Exclude<VoiceHint, 'day-changed' | 'label-allergens'>, string> = {
  reaction: 'You mentioned a reaction — use "Log a reaction" below.',
  'multiple-meals': 'One meal per dictation — only this one was filled.',
  'day-unclear': 'Day not clear — set the date above.',
  'time-rejected': 'Time not applied — check it above.',
  duplicate: 'Already in this meal — skipped.',
  overflow: '12 foods max — the rest was skipped.',
  empty: 'No food recognised. Try again, or add foods by hand.',
  'default-amounts': "Amounts aren't on photos — defaults set, adjust them if needed.",
};

/** Retry cannot fix these; their message already says what to do instead. */
const NO_RETRY: readonly MealErrorKind[] = ['mic-unsupported', 'auth', 'outdated', 'browser-unsupported', 'photo-unreadable'];

const OFFLINE_REASON = 'Needs a connection';

/** A second tap on Dictate or Retry lands on the panel that just opened: Cancel ignores it. */
const CANCEL_GUARD_MS = 400;

type FocusTarget = 'dictate' | 'stop' | 'panel' | 'textarea' | 'typeInstead';
type Phase = ReturnType<typeof useVoiceMeal>['phase'];

const isBusy = (phase: Phase) => phase === 'starting' || phase === 'recording' || phase === 'analysing';

/** `photo` counts from 1, as the tray shows the photos. */
function errorMessage(error: MealErrorKind, photo: number | null): string {
  if (error !== 'photo-unreadable') return VOICE_ERROR_MESSAGES[error];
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
function hintText(hint: VoiceHint, day: string | undefined): string | null {
  if (hint === 'label-allergens') return null; // photos: named in Task 6
  if (hint !== 'day-changed') return HINT_MESSAGES[hint];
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
  /** True while recording or analysing, false once that ends or the control unmounts. */
  onBusyChange?: (busy: boolean) => void;
}

/**
 * Dictate (or type) a meal. Renders the toolbar and the state panel as siblings, so the toolbar
 * can share the Foods label's row while the panel wraps under it at full width.
 */
export function VoiceMealInput({ foods, disabled, context, onDraft, onBusyChange }: VoiceMealInputProps) {
  const online = useOnlineStatus();
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState('');
  const lastAction = useRef<'record' | 'text'>('record');

  const voice = useVoiceMeal({
    foods,
    context,
    onDraft: (draft) => {
      if (lastAction.current === 'text') setText('');
      onDraft(draft);
    },
  });
  const { phase, error, lastDraft } = voice;

  const textId = useId();
  const dictateRef = useRef<HTMLButtonElement>(null);
  const typeInsteadRef = useRef<HTMLButtonElement>(null);
  const stopRef = useRef<HTMLButtonElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const focusNext = useRef<FocusTarget | null>(null);
  const previousPhase = useRef(phase);
  const phaseChangedAt = useRef(-Infinity);

  const busy = isBusy(phase);
  const unavailable = disabled || !online;

  // Latest callback in a ref, so a new identity each render never reports a spurious false/true.
  const onBusyChangeRef = useRef(onBusyChange);
  useEffect(() => { onBusyChangeRef.current = onBusyChange; });
  useEffect(() => {
    if (!busy) return;
    onBusyChangeRef.current?.(true);
    return () => onBusyChangeRef.current?.(false);
  }, [busy]);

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
      stop: stopRef.current,
      panel: panelRef.current,
      textarea: textareaRef.current,
      typeInstead: typeInsteadRef.current,
    };
    for (const target of order) {
      const el = elements[target];
      el?.focus({ preventScroll: true }); // every target sits in this control, next to the last tap
      if (el && document.activeElement === el) return;
    }
  }, [phase, typing]);

  function record() {
    lastAction.current = 'record';
    focusNext.current = 'stop';
    setTyping(false);
    voice.startRecording();
  }

  function analyse() {
    lastAction.current = 'text';
    focusNext.current = 'panel';
    setTyping(false);
    voice.analyseText(text.trim());
  }

  function cancel() {
    if (Date.now() - phaseChangedAt.current < CANCEL_GUARD_MS) return;
    focusNext.current = 'dictate';
    voice.cancel();
  }

  function retry() {
    if (lastAction.current === 'text') return text.trim() ? analyse() : openText();
    // Nothing kept to re-send (the microphone failed before anything was recorded): record again.
    if (!voice.canResend) return record();
    focusNext.current = 'panel';
    voice.retry();
  }

  function openText() {
    focusNext.current = 'textarea';
    setTyping(true);
    voice.prepare(); // load the AI chunk, reCAPTCHA and App Check while the parent types
  }

  function closeText() {
    focusNext.current = 'typeInstead';
    setTyping(false);
  }

  const hints = (lastDraft?.hints ?? [])
    .map((hint) => ({ hint, text: hintText(hint, lastDraft?.day) }))
    .filter((h): h is { hint: VoiceHint; text: string } => h.text !== null);
  const heard = lastDraft?.transcript ? `Heard: « ${lastDraft.transcript} »` : '';
  const cancelBtn = <button type="button" className={styles.ghostBtn} onClick={cancel}>Cancel</button>;

  // Busy panels open where Dictate or Retry was tapped (right side): Cancel goes on the left,
  // Stop or the status text on the right, so a second tap never discards anything.
  let panel: ReactNode = null;
  let announcement = '';
  if (phase === 'recording') {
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
    if (phase === 'error' && error) announcement = errorMessage(error, voice.unreadablePhoto);
    if (phase === 'done') {
      const questions = questionsToAnswer(lastDraft?.questions.length ?? 0);
      announcement = [heard, ...hints.map((h) => h.text), questions].filter(Boolean).join(' ');
    }

    if (typing) {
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
    } else if (phase === 'error' && error) {
      panel = (
        <div className={styles.error}>
          <p className={styles.errorText}>
            <CircleAlert size={16} className={styles.errorIcon} aria-hidden="true" />
            {errorMessage(error, voice.unreadablePhoto)}
          </p>
          {!NO_RETRY.includes(error) && (
            <button type="button" className={styles.softBtn} disabled={unavailable} onClick={retry}>
              <RotateCcw size={14} aria-hidden="true" />
              Retry
            </button>
          )}
        </div>
      );
    } else if (phase === 'done' && (heard || hints.length > 0)) {
      panel = (
        <div className={styles.result}>
          {lastDraft?.transcript && (
            <p className={styles.heard}>
              <span className={styles.heardLabel}>Heard:</span> « {lastDraft.transcript} »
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

  return (
    <>
      <div className={styles.toolbar}>
        {!online ? (
          <span className={styles.offline}>{OFFLINE_REASON}</span>
        ) : (
          !busy && !typing && (
            <button
              ref={typeInsteadRef}
              type="button"
              className={styles.linkBtn}
              disabled={disabled}
              onClick={openText}
            >
              Type instead
            </button>
          )
        )}
        <button
          ref={dictateRef}
          type="button"
          className={styles.dictateBtn}
          disabled={unavailable || busy}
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
