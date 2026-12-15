import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { useVoiceMeal } from '../hooks/useVoiceMeal';
import type { VoiceDraft, VoiceErrorKind } from '../types/voice-meal';
import { VOICE_ERROR_MESSAGES } from '../utils/voice-meal-errors';
import styles from './VoiceMealInput.module.css';
import stylesheet from './VoiceMealInput.module.css?raw';

type VoiceState = ReturnType<typeof useVoiceMeal>;
type VoiceArgs = Parameters<typeof useVoiceMeal>[0];

const mockUseVoiceMeal = vi.fn<(args: VoiceArgs) => VoiceState>();
vi.mock('../hooks/useVoiceMeal', () => ({
  useVoiceMeal: (args: VoiceArgs) => mockUseVoiceMeal(args),
}));

const mockUseOnlineStatus = vi.fn<() => boolean>();
vi.mock('../hooks/useOnlineStatus', () => ({
  useOnlineStatus: () => mockUseOnlineStatus(),
}));

import { VoiceMealInput, type VoicePanel } from './VoiceMealInput';

function voiceState(over: Partial<VoiceState> = {}): VoiceState {
  return {
    phase: 'idle',
    error: null,
    canResend: false,
    unreadablePhoto: null,
    elapsedMs: 0,
    lastDraft: null,
    prepare: vi.fn(),
    startRecording: vi.fn(),
    stopRecording: vi.fn(),
    cancel: vi.fn(),
    analyseText: vi.fn(),
    analysePhotos: vi.fn(),
    checkBrowser: vi.fn(() => true),
    retry: vi.fn(),
    ...over,
  };
}

const context = { existingFoodIds: [], capacity: 12, allowSlotTime: true, formDay: '2026-12-03', formTime: '12:00' };

function draft(over: Partial<VoiceDraft> = {}): VoiceDraft {
  return { transcript: '', ready: [], questions: [], hints: [], ...over };
}

type InputProps = {
  disabled?: boolean;
  onDraft?: (d: VoiceDraft) => void;
  onBusyChange?: (busy: boolean) => void;
  onPanelChange?: (panel: VoicePanel, previous: VoicePanel) => void;
};

function renderInput(state: VoiceState, props: InputProps = {}) {
  mockUseVoiceMeal.mockReturnValue(state);
  const onDraft = props.onDraft ?? vi.fn();
  const input = (current: InputProps) => (
    <VoiceMealInput
      foods={[]}
      disabled={current.disabled ?? false}
      context={context}
      onDraft={onDraft}
      onBusyChange={current.onBusyChange}
      onPanelChange={current.onPanelChange}
    />
  );
  const view = render(input(props));
  const rerenderWith = (next: VoiceState, nextProps: InputProps = props) => {
    mockUseVoiceMeal.mockReturnValue(next);
    view.rerender(input(nextProps));
  };
  return { ...view, rerenderWith };
}

const dictate = () => screen.getByRole('button', { name: 'Dictate' });
/** Visible copy only: the screen-reader live region repeats some of it. */
const visibleText = (text: string | RegExp) => screen.getByText(text, { ignore: '[role="status"], script, style' });

describe('VoiceMealInput', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseOnlineStatus.mockReturnValue(true);
  });

  it('should disable Dictate offline and while the catalog loads', async () => {
    const user = userEvent.setup();
    const state = voiceState();
    const { unmount } = renderInput(state);
    expect(dictate()).toBeEnabled();
    expect(dictate()).not.toHaveAttribute('title');
    await user.click(dictate());
    expect(state.startRecording).toHaveBeenCalledTimes(1);
    unmount();

    mockUseOnlineStatus.mockReturnValue(false);
    const offline = renderInput(voiceState());
    expect(dictate()).toBeDisabled();
    expect(dictate()).toHaveAttribute('title', 'Needs a connection');
    expect(screen.getByText('Needs a connection')).toBeInTheDocument();
    // Typed text goes through the same request: no way to start it offline.
    expect(screen.queryByRole('button', { name: 'Describe' })).not.toBeInTheDocument();
    offline.unmount();

    mockUseOnlineStatus.mockReturnValue(true);
    const loading = renderInput(voiceState(), { disabled: true });
    expect(dictate()).toBeDisabled();
    // A catalog still loading would turn every food into a question, typed or spoken.
    expect(screen.getByRole('button', { name: 'Describe' })).toBeDisabled();
    loading.unmount();

    // The box was already open when the catalog started loading again.
    const { rerenderWith } = renderInput(voiceState());
    await user.click(screen.getByRole('button', { name: 'Describe' }));
    await user.type(screen.getByLabelText('Describe the meal'), 'okayu');
    rerenderWith(voiceState(), { disabled: true });
    expect(screen.getByRole('button', { name: 'Analyse' })).toBeDisabled();
  });

  it('should show the recording time with Stop and Cancel', async () => {
    const user = userEvent.setup();
    const state = voiceState({ phase: 'recording', elapsedMs: 7_400 });
    renderInput(state);

    expect(screen.getByText('Recording 0:07')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Recording');
    // The ticking time stays out of the live region: one announcement, not one per second.
    expect(screen.getByRole('status')).not.toHaveTextContent('0:07');

    await user.click(screen.getByRole('button', { name: 'Stop' }));
    expect(state.stopRecording).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(state.cancel).toHaveBeenCalledTimes(1);
  });

  it('should format a full minute of recording', () => {
    renderInput(voiceState({ phase: 'recording', elapsedMs: 60_000 }));
    expect(screen.getByText('Recording 1:00')).toBeInTheDocument();
  });

  it('should show Heard and the hints after a draft', () => {
    const lastDraft = draft({
      transcript: 'ce midi trois cuillères de bouillie',
      day: '2026-12-02',
      hints: ['reaction', 'multiple-meals', 'day-unclear', 'day-changed', 'time-rejected', 'duplicate', 'overflow', 'full', 'empty'],
    });
    renderInput(voiceState({ phase: 'done', lastDraft }));

    expect(visibleText(/« ce midi trois cuillères de bouillie »/))
      .toHaveTextContent('Heard: « ce midi trois cuillères de bouillie »');
    for (const text of [
      'You mentioned a reaction — use "Log a reaction" below.',
      'One meal per dictation — only this one was filled.',
      'Day not clear — set the date above.',
      // Parsed as a local date: new Date('2026-12-02') would be UTC and show Tue 1 Dec west of Greenwich.
      'Date set to Wed 2 Dec — check it above.',
      'Time not applied — check it above.',
      'Already in this meal — skipped.',
      '12 foods max — the rest was skipped.',
      '12 foods max — this meal is full, nothing was added.',
      'No food recognised. Try again, or add foods by hand.',
    ]) {
      expect(visibleText(text)).toBeInTheDocument();
    }
    expect(screen.getByRole('status')).toHaveTextContent('Heard: « ce midi trois cuillères de bouillie »');
    expect(screen.getByRole('status')).toHaveTextContent('Already in this meal — skipped.');
    expect(dictate()).toBeEnabled();
  });

  it('should skip the date hint when the draft carries no usable day', () => {
    renderInput(voiceState({ phase: 'done', lastDraft: draft({ transcript: 'riz', hints: ['day-changed'] }) }));
    expect(screen.queryByText(/Date set to/)).not.toBeInTheDocument();
  });

  it('should not show an empty Heard line', () => {
    renderInput(voiceState({ phase: 'done', lastDraft: draft({ hints: ['empty'] }) }));
    expect(screen.queryByText(/Heard/)).not.toBeInTheDocument();
    expect(visibleText('No food recognised. Try again, or add foods by hand.')).toBeInTheDocument();
  });

  it('should show the error message for each error kind and keep Retry', () => {
    const noRetry: VoiceErrorKind[] = ['mic-unsupported', 'auth', 'outdated', 'browser-unsupported'];
    for (const kind of Object.keys(VOICE_ERROR_MESSAGES) as VoiceErrorKind[]) {
      const { unmount } = renderInput(voiceState({ phase: 'error', error: kind }));
      const message = VOICE_ERROR_MESSAGES[kind];
      expect(visibleText(message)).toBeInTheDocument();
      expect(screen.getByRole('status')).toHaveTextContent(message);
      const retry = screen.queryByRole('button', { name: 'Retry' });
      if (noRetry.includes(kind)) expect(retry, kind).not.toBeInTheDocument();
      else expect(retry, kind).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Describe' })).toBeInTheDocument();
      expect(dictate()).toBeEnabled();
      unmount();
    }
  });

  it('should disable Retry offline and while the catalog loads', () => {
    mockUseOnlineStatus.mockReturnValue(false);
    const offline = renderInput(voiceState({ phase: 'error', error: 'offline' }));
    expect(screen.getByRole('button', { name: 'Retry' })).toBeDisabled();
    offline.unmount();

    mockUseOnlineStatus.mockReturnValue(true);
    renderInput(voiceState({ phase: 'error', error: 'unavailable' }), { disabled: true });
    expect(screen.getByRole('button', { name: 'Retry' })).toBeDisabled();
  });

  it('should record again on Retry when no recording is kept', async () => {
    // A microphone error (busy, refused, taken away) comes before anything was recorded.
    const user = userEvent.setup();
    for (const error of ['unavailable', 'interrupted', 'mic-denied'] as const) {
      const state = voiceState({ phase: 'error', error, canResend: false });
      const { unmount } = renderInput(state);
      await user.click(screen.getByRole('button', { name: 'Retry' }));
      expect(state.startRecording, error).toHaveBeenCalledTimes(1);
      expect(state.retry, error).not.toHaveBeenCalled();
      unmount();
    }
  });

  it('should re-send the recording on Retry after a failed analysis', async () => {
    const user = userEvent.setup();
    for (const error of ['unavailable', 'limit'] as const) {
      const state = voiceState({ phase: 'error', error, canResend: true });
      const { unmount } = renderInput(state);
      await user.click(screen.getByRole('button', { name: 'Retry' }));
      expect(state.retry, error).toHaveBeenCalledTimes(1);
      expect(state.startRecording, error).not.toHaveBeenCalled();
      unmount();
    }
  });

  // Three ways to the same draft, one look: Describe was an underlined word that read as a caption.
  it('should offer Describe as a third pill, styled as Photo and Dictate', () => {
    renderInput(voiceState());
    const describe = screen.getByRole('button', { name: 'Describe' });
    expect(describe).toHaveTextContent(/^Describe$/);
    expect(describe).toHaveClass(styles.describeBtn);
    // Every rule that draws Photo draws Describe, hover and disabled included (in a media query too).
    const selectorLists = stylesheet.replace(/\/\*[\s\S]*?\*\//g, '').split('}').map((rule) => (rule.split('{').at(-2) ?? '').split(',').map((one) => one.trim()));
    const photo = /\.photoBtn\b/;
    const drawingPhoto = selectorLists.filter((list) => list.some((one) => photo.test(one)));
    expect(drawingPhoto.length).toBeGreaterThan(0);
    for (const list of drawingPhoto) {
      for (const one of list.filter((sel) => photo.test(sel))) expect(list).toContain(one.replace(photo, '.describeBtn'));
    }
  });

  // Hidden, it would let Photo and Dictate slide over to where it was, under a second tap; wrapped at
  // a larger text size, they would change lines.
  it('should keep Describe in its place, disabled, while it cannot be used', async () => {
    const user = userEvent.setup();
    const toolbar = () => screen.getByRole('button', { name: 'Describe' }).parentElement!;
    const { rerenderWith } = renderInput(voiceState());
    const names = () => [...toolbar().querySelectorAll('button')].map((b) => b.textContent);
    expect(names()).toEqual(['Describe', 'Photo', 'Dictate']);

    await user.click(screen.getByRole('button', { name: 'Describe' }));
    expect(screen.getByRole('button', { name: 'Describe' })).toBeDisabled();
    expect(names()).toEqual(['Describe', 'Photo', 'Dictate']);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Describe' })).toBeEnabled();

    for (const phase of ['starting', 'recording', 'analysing'] as const) {
      rerenderWith(voiceState({ phase }));
      expect(screen.getByRole('button', { name: 'Describe' }), phase).toBeDisabled();
      expect(names(), phase).toEqual(['Describe', 'Photo', 'Dictate']);
    }
  });

  it('should analyse typed text from Describe', async () => {
    const user = userEvent.setup();
    const state = voiceState();
    renderInput(state);

    await user.click(screen.getByRole('button', { name: 'Describe' }));
    // The AI chunk, reCAPTCHA and App Check load while the parent types.
    expect(state.prepare).toHaveBeenCalledTimes(1);
    const box = screen.getByLabelText('Describe the meal');
    expect(box).toHaveAttribute('maxLength', '1000');
    expect(box).toHaveFocus();
    const analyse = screen.getByRole('button', { name: 'Analyse' });
    expect(analyse).toBeDisabled();
    await user.type(box, '   ');
    expect(analyse).toBeDisabled();

    await user.clear(box);
    await user.type(box, ' okayu and a little carrot ');
    expect(analyse).toBeEnabled();
    await user.click(analyse);
    expect(state.analyseText).toHaveBeenCalledWith('okayu and a little carrot');
  });

  it('should close the text box on Cancel and keep the text for later', async () => {
    const user = userEvent.setup();
    renderInput(voiceState());
    await user.click(screen.getByRole('button', { name: 'Describe' }));
    await user.type(screen.getByLabelText('Describe the meal'), 'okayu');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Describe the meal')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Describe' }));
    expect(screen.getByLabelText('Describe the meal')).toHaveValue('okayu');
  });

  it('should re-analyse the typed text on Retry after a typed attempt', async () => {
    const user = userEvent.setup();
    const state = voiceState();
    const { rerenderWith } = renderInput(state);
    await user.click(screen.getByRole('button', { name: 'Describe' }));
    await user.type(screen.getByLabelText('Describe the meal'), 'okayu');
    await user.click(screen.getByRole('button', { name: 'Analyse' }));

    const failed = voiceState({ phase: 'error', error: 'bad-response' });
    rerenderWith(failed);
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(failed.analyseText).toHaveBeenCalledWith('okayu');
    expect(failed.retry).not.toHaveBeenCalled();
    expect(failed.startRecording).not.toHaveBeenCalled();

    // Describe reopens the box with the text, to fix it before trying again.
    await user.click(screen.getByRole('button', { name: 'Describe' }));
    expect(screen.getByLabelText('Describe the meal')).toHaveValue('okayu');
  });

  it('should reopen the text box on Retry when the typed text was emptied', async () => {
    const user = userEvent.setup();
    const { rerenderWith } = renderInput(voiceState());
    await user.click(screen.getByRole('button', { name: 'Describe' }));
    await user.type(screen.getByLabelText('Describe the meal'), 'okayu');
    await user.click(screen.getByRole('button', { name: 'Analyse' }));

    const failed = voiceState({ phase: 'error', error: 'bad-response' });
    rerenderWith(failed);
    await user.click(screen.getByRole('button', { name: 'Describe' }));
    await user.clear(screen.getByLabelText('Describe the meal'));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(failed.analyseText).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Describe the meal')).toHaveFocus();
  });

  it('should not take focus when the form opens', () => {
    renderInput(voiceState());
    expect(document.activeElement).toBe(document.body);
  });

  it('should clear the typed text once it gives a draft', async () => {
    const user = userEvent.setup();
    const onDraft = vi.fn();
    const { rerenderWith } = renderInput(voiceState(), { onDraft });
    await user.click(screen.getByRole('button', { name: 'Describe' }));
    await user.type(screen.getByLabelText('Describe the meal'), 'okayu');
    await user.click(screen.getByRole('button', { name: 'Analyse' }));

    const result = draft({ transcript: 'okayu' });
    const { onDraft: hookOnDraft } = mockUseVoiceMeal.mock.lastCall![0];
    hookOnDraft(result);
    expect(onDraft).toHaveBeenCalledWith(result);

    rerenderWith(voiceState({ phase: 'done', lastDraft: result }));
    await user.click(screen.getByRole('button', { name: 'Describe' }));
    expect(screen.getByLabelText('Describe the meal')).toHaveValue('');
  });

  it('should disable Dictate while recording or analysing', async () => {
    const user = userEvent.setup();
    const { unmount } = renderInput(voiceState({ phase: 'recording', elapsedMs: 1_000 }));
    expect(dictate()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Describe' })).toBeDisabled();
    unmount();

    const state = voiceState({ phase: 'analysing' });
    renderInput(state);
    expect(dictate()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Describe' })).toBeDisabled();
    expect(visibleText('Analysing…')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Analysing…');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(state.cancel).toHaveBeenCalledTimes(1);
  });

  it('should report when a dictation starts and stops being busy', () => {
    const onBusyChange = vi.fn();
    const { rerenderWith, unmount } = renderInput(voiceState(), { onBusyChange });
    expect(onBusyChange).not.toHaveBeenCalled();

    rerenderWith(voiceState({ phase: 'starting' }));
    rerenderWith(voiceState({ phase: 'recording' }));
    rerenderWith(voiceState({ phase: 'analysing' }));
    expect(onBusyChange.mock.calls).toEqual([[true]]);

    rerenderWith(voiceState({ phase: 'done', lastDraft: draft({ transcript: 'riz' }) }));
    expect(onBusyChange.mock.calls).toEqual([[true], [false]]);

    // Closed mid-analysis: the form must not stay blocked on a dictation that no longer exists.
    rerenderWith(voiceState({ phase: 'analysing' }));
    unmount();
    expect(onBusyChange.mock.calls).toEqual([[true], [false], [true], [false]]);
  });

  // A new panel under the toolbar moves the Foods field and the meal below it, under the finger that
  // was on Cancel, Stop or Retry: the form holds its taps from there (see MealFields).
  it('should report what shows under the toolbar, and what it replaced, each time it changes, never as the form opens', () => {
    const onPanelChange = vi.fn();
    const { rerenderWith } = renderInput(voiceState(), { onPanelChange });
    expect(onPanelChange).not.toHaveBeenCalled();

    rerenderWith(voiceState({ phase: 'starting' }));
    rerenderWith(voiceState({ phase: 'recording', elapsedMs: 1_000 }));
    rerenderWith(voiceState({ phase: 'recording', elapsedMs: 2_000 })); // the time ticks: the same panel
    rerenderWith(voiceState({ phase: 'analysing' }));
    rerenderWith(voiceState({ phase: 'done', lastDraft: draft({ transcript: 'riz' }) }));
    rerenderWith(voiceState({ phase: 'error', error: 'connection', canResend: true }));
    rerenderWith(voiceState());
    expect(onPanelChange.mock.calls).toEqual([
      ['waiting', null], ['recording', 'waiting'], ['waiting', 'recording'], ['result', 'waiting'], ['error', 'result'], [null, 'error'],
    ]);
  });

  it('should report the text box opening and closing', async () => {
    const user = userEvent.setup();
    const onPanelChange = vi.fn();
    renderInput(voiceState(), { onPanelChange });
    await user.click(screen.getByRole('button', { name: 'Describe' }));
    expect(onPanelChange).toHaveBeenLastCalledWith('describe', null);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onPanelChange).toHaveBeenLastCalledWith(null, 'describe');
  });

  it('should move focus to Stop when recording starts and keep it after Stop', async () => {
    const user = userEvent.setup();
    const { rerenderWith, container } = renderInput(voiceState());
    await user.click(dictate());

    rerenderWith(voiceState({ phase: 'recording' }));
    expect(screen.getByRole('button', { name: 'Stop' })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'Stop' }));
    rerenderWith(voiceState({ phase: 'analysing' }));
    expect(document.activeElement).not.toBe(document.body);
    expect(container).toContainElement(document.activeElement as HTMLElement);

    rerenderWith(voiceState({ phase: 'done', lastDraft: draft({ transcript: 'okayu' }) }));
    expect(container).toContainElement(document.activeElement as HTMLElement);
  });

  it('should move focus to Stop only once the microphone runs', async () => {
    const user = userEvent.setup();
    const { rerenderWith, container } = renderInput(voiceState());
    await user.click(dictate());

    rerenderWith(voiceState({ phase: 'starting' }));
    expect(container).toContainElement(document.activeElement as HTMLElement);
    expect(screen.getByRole('button', { name: 'Cancel' })).not.toHaveFocus();

    rerenderWith(voiceState({ phase: 'recording' }));
    expect(screen.getByRole('button', { name: 'Stop' })).toHaveFocus();
  });

  it('should show Starting mic… with no dot or timer while the microphone opens', () => {
    const { container } = renderInput(voiceState({ phase: 'starting', elapsedMs: 0 }));

    expect(visibleText('Starting mic…')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Starting mic…');
    // Nothing is captured yet: no "Recording", no timer, no red dot.
    expect(screen.queryByText(/Recording/)).not.toBeInTheDocument();
    expect(screen.queryByText(/0:00/)).not.toBeInTheDocument();
    expect(container.querySelector('.recDot')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Stop' })).not.toBeInTheDocument();
    expect(dictate()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Describe' })).toBeDisabled();
  });

  it('should keep Cancel away from the spot where Dictate or Retry was tapped', () => {
    // Dictate and Retry sit on the right; the busy panel opens in their place, so a second tap
    // must land on Stop or on the status text, never on Cancel.
    const cases = [
      { phase: 'starting', right: 'Starting mic…' },
      { phase: 'recording', right: 'Stop' },
      { phase: 'analysing', right: 'Analysing…' },
    ] as const;
    for (const { phase, right } of cases) {
      const { unmount } = renderInput(voiceState({ phase }));
      const cancel = screen.getByRole('button', { name: 'Cancel' });
      const row = cancel.parentElement!;
      expect(row.firstElementChild, phase).toBe(cancel);
      expect(row.lastElementChild, phase).toHaveTextContent(right);
      unmount();
    }
  });

  it('should ignore Cancel for 400 ms after the phase changes', () => {
    vi.useFakeTimers();
    try {
      const { rerenderWith } = renderInput(voiceState());
      const recording = voiceState({ phase: 'recording' });
      rerenderWith(recording);
      const cancel = () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

      cancel(); // the second tap of a double tap on Dictate
      vi.advanceTimersByTime(399);
      cancel();
      expect(recording.cancel).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      cancel();
      expect(recording.cancel).toHaveBeenCalledTimes(1);

      // Every phase change starts the guard again: Stop, then a tap where Stop was.
      const analysing = voiceState({ phase: 'analysing' });
      rerenderWith(analysing);
      cancel();
      expect(analysing.cancel).not.toHaveBeenCalled();
      vi.advanceTimersByTime(400);
      cancel();
      expect(analysing.cancel).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('should announce how many questions a draft added', () => {
    const question = (id: string) => ({
      id, heard: 'carotte', amountOpen: true, food: { foodId: 'carrot', name: 'Carrot', label: 'Carrot' },
    });
    const { rerenderWith } = renderInput(voiceState({
      phase: 'done', lastDraft: draft({ transcript: 'carotte', questions: [question('q1')] }),
    }));
    expect(screen.getByRole('status')).toHaveTextContent('Heard: « carotte » 1 question to answer');

    rerenderWith(voiceState({
      phase: 'done', lastDraft: draft({ transcript: 'carotte', questions: [question('q1'), question('q2')] }),
    }));
    expect(screen.getByRole('status')).toHaveTextContent('2 questions to answer');

    rerenderWith(voiceState({ phase: 'done', lastDraft: draft({ transcript: 'carotte' }) }));
    expect(screen.getByRole('status')).not.toHaveTextContent(/to answer/);
  });

  it('should return focus to Dictate after Cancel', async () => {
    const user = userEvent.setup();
    const { rerenderWith } = renderInput(voiceState({ phase: 'recording' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    rerenderWith(voiceState());
    expect(dictate()).toHaveFocus();
  });

  it('should keep focus in the control when the recording stops by itself', () => {
    const { rerenderWith, container } = renderInput(voiceState({ phase: 'recording' }));
    screen.getByRole('button', { name: 'Stop' }).focus(); // a keyboard user parked on Stop
    rerenderWith(voiceState({ phase: 'analysing' })); // 60 s limit reached
    expect(container).toContainElement(document.activeElement as HTMLElement);
  });
});
