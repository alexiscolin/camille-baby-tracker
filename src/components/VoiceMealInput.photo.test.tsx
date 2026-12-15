import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { useVoiceMeal } from '../hooks/useVoiceMeal';
import type { VoiceDraft } from '../types/voice-meal';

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

import { VoiceMealInput } from './VoiceMealInput';

function voiceState(over: Partial<VoiceState> = {}): VoiceState {
  return {
    phase: 'idle', error: null, canResend: false, unreadablePhoto: null, elapsedMs: 0, lastDraft: null,
    prepare: vi.fn(), checkBrowser: vi.fn(() => true), startRecording: vi.fn(), stopRecording: vi.fn(),
    cancel: vi.fn(), analyseText: vi.fn(), analysePhotos: vi.fn(), retry: vi.fn(),
    ...over,
  };
}

const context = { existingFoodIds: [], capacity: 12, allowSlotTime: true, formDay: '2026-12-05', formTime: '12:00' };

type InputProps = { disabled?: boolean; onDraft?: (d: VoiceDraft) => void; onBusyChange?: (busy: boolean, kind?: 'photo') => void };

function renderInput(state: VoiceState, props: InputProps = {}) {
  mockUseVoiceMeal.mockReturnValue(state);
  const onDraft = props.onDraft ?? vi.fn();
  const input = (current: InputProps) => (
    <VoiceMealInput foods={[]} disabled={current.disabled ?? false} context={context} onDraft={onDraft} onBusyChange={current.onBusyChange} />
  );
  const view = render(input(props));
  const rerenderWith = (next: VoiceState, nextProps: InputProps = props) => {
    mockUseVoiceMeal.mockReturnValue(next);
    view.rerender(input(nextProps));
  };
  return { ...view, rerenderWith, onDraft };
}

/** Visible copy only: the screen-reader live region repeats some of it. */
const visibleText = (text: string | RegExp) => screen.getByText(text, { ignore: '[role="status"], script, style' });

const photoBtn = () => screen.getByRole('button', { name: 'Photo' });
const fileInput = () => document.querySelector('input[type="file"]') as HTMLInputElement;
const images = (n: number) => Array.from({ length: n }, (_, i) => new File([`img${i}`], `p${i + 1}.jpg`, { type: 'image/jpeg' }));
const pick = (files: File[]) => fireEvent.change(fileInput(), { target: { files } });

describe('VoiceMealInput with photos', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseOnlineStatus.mockReturnValue(true);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:thumb');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  });

  it('should show Describe, Photo and Dictate as three short labels', () => {
    // Three pills on the Foods row at 342 px: a longer label pushed them onto two rows.
    renderInput(voiceState());
    expect(screen.getByRole('button', { name: 'Describe' })).toHaveTextContent(/^Describe$/);
    expect(photoBtn()).toHaveTextContent(/^Photo$/);
    expect(screen.getByRole('button', { name: 'Dictate' })).toHaveTextContent(/^Dictate$/);
  });

  it('should open the system picker on Photo: any image, several, camera or library', async () => {
    const user = userEvent.setup();
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    const state = voiceState();
    renderInput(state);

    await user.click(photoBtn());

    expect(fileInput()).toHaveAttribute('accept', 'image/*');
    expect(fileInput()).toHaveAttribute('multiple');
    expect(fileInput()).not.toHaveAttribute('capture');
    expect(click).toHaveBeenCalledTimes(1);
    expect(state.prepare).toHaveBeenCalledWith('photo');
  });

  it('should not open the picker when the browser cannot call the model', async () => {
    const user = userEvent.setup();
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    renderInput(voiceState({ checkBrowser: vi.fn(() => false) }));

    await user.click(photoBtn());

    expect(click).not.toHaveBeenCalled();
  });

  it('should sit next to Dictate, both disabled offline, while busy and while the form is unavailable', () => {
    const { rerenderWith, unmount } = renderInput(voiceState());
    expect(photoBtn()).toBeEnabled();
    rerenderWith(voiceState({ phase: 'analysing' }));
    expect(photoBtn()).toBeDisabled();
    rerenderWith(voiceState(), { disabled: true });
    expect(photoBtn()).toBeDisabled();
    unmount();
    mockUseOnlineStatus.mockReturnValue(false);
    renderInput(voiceState());
    expect(photoBtn()).toBeDisabled();
  });

  // Sending part of a pick unsaid would lose photos: the tray shows which six are kept.
  it('should keep six of more photos picked, in the tray, sending none', () => {
    const state = voiceState();
    renderInput(state);
    pick(images(8));
    expect(screen.getAllByRole('img')).toHaveLength(6);
    expect(screen.getByText('6 photos max')).toBeInTheDocument();
    expect(state.analysePhotos).not.toHaveBeenCalled();
  });

  // One tap saved on every photo meal: the tray asked « add more? », which is rarely the case.
  it('should send the picked photos at once, in order, Cancel at hand and no tray', () => {
    const state = voiceState();
    const { rerenderWith } = renderInput(state);
    const picked = images(2);
    pick(picked);
    expect(state.analysePhotos).toHaveBeenCalledWith(picked);

    // As the hook answers, in the same render as the pick.
    rerenderWith(voiceState({ phase: 'analysing' }));
    expect(visibleText('Analysing…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
    expect(screen.queryAllByRole('img')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /^Analyse/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add photos' })).not.toBeInTheDocument();
  });

  // Never shown, they go with the analysis: the next step is another pick.
  it('should drop photos sent as picked when their analysis is cancelled, focus on Photo', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const user = userEvent.setup();
      const { rerenderWith } = renderInput(voiceState());
      pick(images(1));
      // As the hook does: idle again in the same render as the photos dropped.
      const analysing = voiceState({ phase: 'analysing', cancel: vi.fn(() => { mockUseVoiceMeal.mockReturnValue(voiceState()); }) });
      rerenderWith(analysing);
      vi.setSystemTime(Date.now() + 1000);

      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(analysing.cancel).toHaveBeenCalledTimes(1);

      expect(screen.queryAllByRole('img')).toHaveLength(0);
      expect(screen.queryByRole('button', { name: /^Analyse/ })).not.toBeInTheDocument();
      expect(photoBtn()).toHaveFocus();
    } finally {
      vi.useRealTimers();
    }
  });

  // The picker was open as the catalog started loading again (every food would look never eaten) or
  // the meal started saving (a draft landing then is lost): nothing goes before the form is ready.
  it('should keep a pick made while the form is unavailable in the tray, unsent', () => {
    const state = voiceState();
    const { rerenderWith } = renderInput(state, { disabled: true });
    pick(images(1));
    expect(state.analysePhotos).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Analyse 1 photo' })).toBeDisabled();
    rerenderWith(voiceState(), { disabled: false });
    expect(screen.getByRole('button', { name: 'Analyse 1 photo' })).toBeEnabled();
  });

  // The tray is for after an error: what is picked there joins it, and goes on its Analyse.
  it('should add photos picked while the tray is open to it, sent on its Analyse', async () => {
    const user = userEvent.setup();
    const first = voiceState();
    const { rerenderWith } = renderInput(first);
    const [a, b] = images(2);
    pick([a]);
    const failed = voiceState({ phase: 'error', error: 'photo-unreadable', unreadablePhoto: 1 });
    rerenderWith(failed);

    pick([b]);
    expect(failed.analysePhotos).not.toHaveBeenCalled();
    // A changed batch is a new one: the error about the old one is dropped.
    expect(failed.cancel).toHaveBeenCalled();
    rerenderWith(voiceState());
    expect(screen.getAllByRole('img')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Analyse 2 photos' }));
    expect(first.analysePhotos).toHaveBeenCalledTimes(1);
    expect(mockUseVoiceMeal.mock.results.at(-1)!.value.analysePhotos).toHaveBeenCalledWith([a, b]);
  });

  it('should remove one photo, and empty the tray on Cancel', async () => {
    const user = userEvent.setup();
    const { rerenderWith } = renderInput(voiceState());
    pick(images(2));
    rerenderWith(voiceState({ phase: 'error', error: 'connection', canResend: true }));

    await user.click(screen.getByRole('button', { name: 'Remove photo 1' }));
    expect(screen.getAllByRole('img')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryAllByRole('img')).toHaveLength(0);
  });

  it('should empty the tray once the photos became a draft', async () => {
    const onDraft = vi.fn();
    renderInput(voiceState(), { onDraft });
    pick(images(1));

    const hookArgs = mockUseVoiceMeal.mock.calls.at(-1)![0];
    act(() => hookArgs.onDraft({ transcript: 'x', ready: [], questions: [], hints: [] }));

    await vi.waitFor(() => expect(screen.queryAllByRole('img')).toHaveLength(0));
    expect(onDraft).toHaveBeenCalledTimes(1);
  });

  it('should keep the tray and name the unreadable photo there', () => {
    const { rerenderWith } = renderInput(voiceState());
    pick(images(3));
    rerenderWith(voiceState({ phase: 'error', error: 'photo-unreadable', unreadablePhoto: 2 }));
    expect(screen.getAllByRole('img')).toHaveLength(3);
    expect(visibleText("Couldn't read photo 2. Remove it or pick another.")).toBeInTheDocument();
  });

  // The lines and questions under the form already say what the photos gave.
  it('should not repeat what the photos read, and show the label hint', () => {
    const { rerenderWith } = renderInput(voiceState());
    pick(images(1));
    const draft: VoiceDraft = {
      transcript: 'Pouch: うどん, にんじん', ready: [], questions: [],
      hints: ['label-allergens'], labelAllergens: ['soy', 'salmon_roe'],
    };
    // As the hook does: the draft reaches the form (which empties the tray), then the phase is done.
    act(() => mockUseVoiceMeal.mock.calls.at(-1)![0].onDraft(draft));
    rerenderWith(voiceState({ phase: 'done', lastDraft: draft }));
    expect(screen.queryByText(/Read:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Pouch: うどん/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Heard:/)).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Photos read.');
    expect(visibleText('Label also lists: soy, salmon roe — not added as foods.')).toBeInTheDocument();
  });

  it('should word the shared errors for photos', () => {
    const { rerenderWith } = renderInput(voiceState());
    pick(images(1));
    rerenderWith(voiceState({ phase: 'error', error: 'auth' }));
    expect(visibleText("Photos couldn't verify this app. Add foods by hand, or reopen the app.")).toBeInTheDocument();
    rerenderWith(voiceState({ phase: 'error', error: 'outdated' }));
    expect(visibleText('The app was updated. Close and reopen it to use photos.')).toBeInTheDocument();
    rerenderWith(voiceState({ phase: 'error', error: 'unavailable', canResend: true }));
    expect(visibleText('Photo reading is unavailable right now.')).toBeInTheDocument();
  });

  it('should retry with the photos kept by the hook', async () => {
    const user = userEvent.setup();
    const { rerenderWith } = renderInput(voiceState());
    pick(images(1));
    const state = voiceState({ phase: 'error', error: 'connection', canResend: true });
    rerenderWith(state);

    await user.click(screen.getByRole('button', { name: 'Retry' }));

    expect(state.retry).toHaveBeenCalledTimes(1);
    expect(state.analysePhotos).not.toHaveBeenCalled();
  });

  it('should report busy as a photo analysis', () => {
    const onBusyChange = vi.fn();
    const { rerenderWith } = renderInput(voiceState(), { onBusyChange });
    pick(images(1));
    rerenderWith(voiceState({ phase: 'analysing' }));
    expect(onBusyChange.mock.calls).toEqual([[true, 'photo']]);
  });

  it('should name the photo that cannot be read', () => {
    renderInput(voiceState({ phase: 'error', error: 'photo-unreadable', unreadablePhoto: 2 }));
    expect(visibleText("Couldn't read photo 2. Remove it or pick another.")).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent("Couldn't read photo 2. Remove it or pick another.");
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });

  it('should keep Dictate and Describe out of reach while photos wait in the tray', async () => {
    // One input at a time: a dictation result would land under the tray, unseen.
    const user = userEvent.setup();
    const { rerenderWith } = renderInput(voiceState());
    pick(images(1));
    rerenderWith(voiceState({ phase: 'error', error: 'connection', canResend: true }));
    expect(screen.getByRole('button', { name: 'Dictate' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Describe' })).toBeDisabled();
    expect(photoBtn()).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Dictate' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Describe' })).toBeEnabled();
  });

  // Photos are sent as soon as picked: the tray opens on an error, to retry or remove.
  it('should show a photo error in the tray, with Retry, Cancel and Remove at hand', async () => {
    const user = userEvent.setup();
    const { rerenderWith } = renderInput(voiceState());
    pick(images(2));
    const state = voiceState({ phase: 'error', error: 'connection', canResend: true });
    rerenderWith(state);

    const tray = screen.getByRole('list').parentElement!;
    expect(within(tray).getByText('No connection or too slow. Try again.')).toBeInTheDocument();
    expect(screen.getAllByRole('img')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Remove photo 1' })).toBeInTheDocument();
    await user.click(within(tray).getByRole('button', { name: 'Retry' }));
    expect(state.retry).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(state.cancel).toHaveBeenCalled();
    expect(screen.queryAllByRole('img')).toHaveLength(0);
  });

  it.each(['auth', 'outdated'] as const)('should not offer to send again after %s, which Retry cannot fix', async (error) => {
    // As the hook reports it: every request error keeps the photos (canResend), whatever its kind.
    const { rerenderWith } = renderInput(voiceState());
    pick(images(1));
    rerenderWith(voiceState({ phase: 'error', error, canResend: true }));
    expect(screen.getByRole('button', { name: 'Analyse 1 photo' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });

  it('should disable Photo once the tray holds six photos, as Add', () => {
    // Picks past six would be dropped without a word.
    const { rerenderWith } = renderInput(voiceState());
    pick(images(6));
    rerenderWith(voiceState({ phase: 'error', error: 'connection', canResend: true }));
    expect(photoBtn()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add photos' })).toBeDisabled();
  });

  it('should change nothing when the picker is cancelled', async () => {
    // The spec: opening the picker and backing out leaves the dictation's words and the text box alone.
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    const user = userEvent.setup();
    const done = voiceState({ phase: 'done', lastDraft: { transcript: 'du tofu', ready: [], questions: [], hints: [] } });
    const { rerenderWith } = renderInput(done);
    await user.click(photoBtn());
    expect(visibleText(/Heard:/)).toBeInTheDocument();

    rerenderWith(voiceState({ phase: 'error', error: 'auth' }));
    expect(visibleText("Dictation couldn't verify this app. Add foods by hand, or reopen the app.")).toBeInTheDocument();

    rerenderWith(voiceState());
    await user.click(screen.getByRole('button', { name: 'Describe' }));
    await user.click(photoBtn());
    expect(screen.getByLabelText('Describe the meal')).toBeInTheDocument();
  });

  it('should report a dictation retried after a cancelled picker as dictating', async () => {
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    const user = userEvent.setup();
    const onBusyChange = vi.fn();
    const failed = voiceState({ phase: 'error', error: 'connection', canResend: true });
    const { rerenderWith } = renderInput(failed, { onBusyChange });
    await user.click(photoBtn());
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    rerenderWith(voiceState({ phase: 'analysing' }), { onBusyChange });
    expect(onBusyChange.mock.calls).toEqual([[true]]);
  });

  it('should keep focus in the tray as photos are removed, then return it to Photo', async () => {
    const user = userEvent.setup();
    const { rerenderWith } = renderInput(voiceState());
    pick(images(3));
    rerenderWith(voiceState({ phase: 'error', error: 'connection', canResend: true }));

    await user.click(screen.getByRole('button', { name: 'Remove photo 2' }));
    expect(screen.getByRole('button', { name: 'Remove photo 2' })).toHaveFocus(); // the photo that moved up
    await user.click(screen.getByRole('button', { name: 'Remove photo 2' }));
    expect(screen.getByRole('button', { name: 'Remove photo 1' })).toHaveFocus(); // the last one went: the one before
    await user.click(screen.getByRole('button', { name: 'Remove photo 1' }));
    expect(photoBtn()).toHaveFocus();
  });

  // Sent again from the tray, they go back to it: Cancel undoes the Retry, not the whole batch.
  it('should bring the photos and focus back to the tray when their retry is cancelled', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const user = userEvent.setup();
      const { rerenderWith } = renderInput(voiceState());
      pick(images(1));
      rerenderWith(voiceState({ phase: 'error', error: 'connection', canResend: true }));
      await user.click(screen.getByRole('button', { name: 'Retry' }));
      rerenderWith(voiceState({ phase: 'analysing' }));
      vi.setSystemTime(Date.now() + 1000);

      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      rerenderWith(voiceState());

      expect(screen.getByRole('button', { name: 'Analyse 1 photo' }).closest('[tabindex="-1"]')).toHaveFocus();
    } finally {
      vi.useRealTimers();
    }
  });
});

// A pick that waits in the tray sends nothing: what was heard last stays until something is sent.
describe('VoiceMealInput, Heard while a pick waits', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseOnlineStatus.mockReturnValue(true);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:thumb');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  });
  const done = () => voiceState({ phase: 'done', lastDraft: { transcript: 'du tofu', ready: [], questions: [], hints: [] } });

  it.each([['7 photos', false, 7], ['unavailable', true, 1]] as const)('should keep Heard after a pick that waits (%s), then Cancel', async (_, disabled, n) => {
    const user = userEvent.setup();
    const state = done();
    renderInput(state, { disabled });
    const status = screen.getByRole('status');
    pick(images(n));
    expect(state.analysePhotos).not.toHaveBeenCalled();
    expect(status).toHaveTextContent('Heard: « du tofu »');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(visibleText(/Heard:/)).toBeInTheDocument();
  });

  it('should keep Heard after Describe, then Cancel', async () => {
    const user = userEvent.setup();
    renderInput(done());
    await user.click(screen.getByRole('button', { name: 'Describe' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(visibleText(/Heard:/)).toBeInTheDocument();
  });

  it('should send a pick at once even with Heard shown', () => {
    const state = done();
    renderInput(state);
    pick(images(1));
    expect(state.analysePhotos).toHaveBeenCalledTimes(1);
  });
});
