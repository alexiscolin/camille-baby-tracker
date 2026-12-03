import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { installFakeMedia, uninstallFakeMedia } from '../../tests/voice-test-doubles';
import { useVoiceMeal } from './useVoiceMeal';

// After a deploy the service worker drops the old chunks and Hosting answers their names with
// index.html: the voice service import rejects with a bare TypeError, every time.
vi.mock('../services/voice-meal-ai', () => {
  throw new TypeError('Failed to fetch dynamically imported module: /assets/voice-meal-ai-old.js');
});
vi.mock('../services/firebase', () => {
  throw new Error('useVoiceMeal must not import services/firebase');
});

const CONTEXT = { existingFoodIds: [], capacity: 12, allowSlotTime: true, formDay: '2026-12-03', formTime: '12:00' };

describe('useVoiceMeal when the voice service cannot be loaded', () => {
  beforeEach(() => { installFakeMedia(); });
  afterEach(() => { uninstallFakeMedia(); });

  it('should report outdated, a kind with no Retry, instead of unavailable', async () => {
    const onDraft = vi.fn();
    const hook = renderHook(() => useVoiceMeal({ foods: [], context: CONTEXT, onDraft }));

    await act(async () => { hook.result.current.analyseText('du okayu'); });

    expect(hook.result.current.phase).toBe('error');
    expect(hook.result.current.error).toBe('outdated');
    expect(onDraft).not.toHaveBeenCalled();
  });

  it('should keep a failed warm-up silent', async () => {
    const hook = renderHook(() => useVoiceMeal({ foods: [], context: CONTEXT, onDraft: vi.fn() }));

    await act(async () => { hook.result.current.prepare(); });
    await act(async () => { hook.result.current.startRecording(); });

    expect(hook.result.current.error).toBeNull();
  });
});
