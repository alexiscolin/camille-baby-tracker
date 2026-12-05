import { describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useVoiceMeal } from './useVoiceMeal';

// After a deploy the old photo chunk is gone: its import rejects every time until the app reopens.
vi.mock('../services/photo-meal-ai', () => {
  throw new TypeError('Failed to fetch dynamically imported module: /assets/photo-meal-ai-old.js');
});
vi.mock('../utils/photo-prep', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/photo-prep')>()),
  preparePhoto: async () => new Blob(['jpeg'], { type: 'image/jpeg' }),
}));
vi.mock('../services/firebase', () => {
  throw new Error('useVoiceMeal must not import services/firebase');
});

const CONTEXT = { existingFoodIds: [], capacity: 12, allowSlotTime: true, formDay: '2026-12-05', formTime: '12:00' };

describe('useVoiceMeal when the photo service cannot be loaded', () => {
  it('should report outdated, a kind with no Retry', async () => {
    const onDraft = vi.fn();
    const hook = renderHook(() => useVoiceMeal({ foods: [], context: CONTEXT, onDraft }));

    await act(async () => { hook.result.current.analysePhotos([new File(['x'], 'a.jpg', { type: 'image/jpeg' })]); });

    expect(hook.result.current.phase).toBe('error');
    expect(hook.result.current.error).toBe('outdated');
    expect(onDraft).not.toHaveBeenCalled();
  });
});
