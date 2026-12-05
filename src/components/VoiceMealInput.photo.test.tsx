import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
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

type InputProps = { disabled?: boolean; onDraft?: (d: VoiceDraft) => void; onBusyChange?: (busy: boolean) => void };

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

describe('VoiceMealInput with photos', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseOnlineStatus.mockReturnValue(true);
  });

  it('should name the photo that cannot be read', () => {
    renderInput(voiceState({ phase: 'error', error: 'photo-unreadable', unreadablePhoto: 2 }));
    expect(visibleText("Couldn't read photo 2. Remove it or pick another.")).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent("Couldn't read photo 2. Remove it or pick another.");
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });
});
