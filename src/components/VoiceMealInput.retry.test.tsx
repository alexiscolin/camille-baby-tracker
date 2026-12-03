import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { installFakeMedia, uninstallFakeMedia, type FakeMedia } from '../../tests/voice-test-doubles';
import { VOICE_ERROR_MESSAGES } from '../utils/voice-meal-errors';
import { VoiceMealInput } from './VoiceMealInput';

// The real hooks, a fake microphone, no model: Retry must reach the microphone again.
vi.mock('../services/voice-meal-ai', () => ({ analyseMeal: vi.fn(), prepareVoiceMeal: vi.fn() }));
vi.mock('../services/firebase', () => {
  throw new Error('VoiceMealInput must not import services/firebase');
});

const CONTEXT = { existingFoodIds: [], capacity: 12, allowSlotTime: true, formDay: '2026-12-03', formTime: '12:00' };

let media: FakeMedia;

describe('VoiceMealInput — Retry after a microphone error', () => {
  beforeEach(() => { media = installFakeMedia(); });
  afterEach(() => { uninstallFakeMedia(); });

  it('should open the microphone again on Retry when it was busy', async () => {
    const user = userEvent.setup();
    // Another app (a call) holds the microphone: the browser refuses to start the source.
    media.getUserMedia.mockRejectedValueOnce(new DOMException('Could not start audio source', 'NotReadableError'));
    render(<VoiceMealInput foods={[]} disabled={false} context={CONTEXT} onDraft={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: 'Dictate' }));
    expect(await screen.findByText(VOICE_ERROR_MESSAGES.unavailable, { ignore: '[role="status"]' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Retry' }));

    expect(media.getUserMedia).toHaveBeenCalledTimes(2);
    expect(await screen.findByRole('button', { name: 'Stop' })).toBeInTheDocument();
  });
});
