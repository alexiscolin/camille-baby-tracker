import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { FOOD_SEED } from '../data/food-seed';
import type { DraftContext, PhotoAnalysis, VoiceDraft, VoiceMealResponse } from '../types/voice-meal';
import { buildCatalog, formatCatalogLines } from '../utils/voice-meal-catalog';
import { PhotoUnreadableError } from '../utils/voice-meal-errors';
import { useVoiceMeal } from './useVoiceMeal';

const voiceService = vi.hoisted(() => ({ analyseMeal: vi.fn(), prepareVoiceMeal: vi.fn() }));
const photoService = vi.hoisted(() => ({ analysePhotos: vi.fn(), preparePhotoMeal: vi.fn() }));
const prep = vi.hoisted(() => ({ preparePhoto: vi.fn() }));
vi.mock('../services/voice-meal-ai', () => voiceService);
vi.mock('../services/photo-meal-ai', () => photoService);
vi.mock('../utils/photo-prep', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/photo-prep')>()),
  preparePhoto: prep.preparePhoto,
}));
vi.mock('../services/firebase', () => {
  throw new Error('useVoiceMeal must not import services/firebase');
});

const NOW = new Date(2026, 11, 5, 12, 0, 0);
const CONTEXT: Omit<DraftContext, 'catalog' | 'now' | 'saidAt'> = {
  existingFoodIds: [], capacity: 12, allowSlotTime: true, formDay: '2026-12-05', formTime: '12:00',
};
const CATALOG = buildCatalog([], FOOD_SEED);
const CATALOG_LINES = formatCatalogLines(CATALOG);

const RESPONSE: VoiceMealResponse = {
  transcript: 'にんじん', mealSlot: null, time: null, daysAgo: null, weekday: null, dayOfMonth: null, month: null,
  dayVague: false, multipleMeals: false, mentionsReaction: false, labelAllergens: [],
  items: [{ heard: 'にんじん', foodId: 'carrot', newFoodName: 'Carrot', alternatives: [], quantity: null, unit: null, acceptance: null, foodUnit: null, pieceName: null }],
};
const ANALYSIS: PhotoAnalysis = { response: RESPONSE, usage: null };

const files = (n: number) => Array.from({ length: n }, (_, i) => new File([`raw${i}`], `p${i + 1}.heic`, { type: 'image/heic' }));
const jpegOf = (file: Blob) => new Blob([`jpeg:${(file as File).name}`], { type: 'image/jpeg' });

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

const setup = () => {
  const onDraft = vi.fn();
  const hook = renderHook(() => useVoiceMeal({ foods: [], context: CONTEXT, onDraft }));
  return { onDraft, ...hook };
};
type Setup = ReturnType<typeof setup>;
const send = (hook: Setup, picked: File[]) => act(async () => { hook.result.current.analysePhotos(picked); });

describe('useVoiceMeal with photos', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    voiceService.analyseMeal.mockReset();
    photoService.analysePhotos.mockReset().mockResolvedValue(ANALYSIS);
    photoService.preparePhotoMeal.mockReset();
    prep.preparePhoto.mockReset().mockImplementation(async (file: Blob) => jpegOf(file));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('should prepare every photo in order, send them, and hand up a draft that asks how much was eaten', async () => {
    const hook = setup();
    const picked = files(2);

    await send(hook, picked);

    expect(prep.preparePhoto.mock.calls).toEqual([[picked[0], 1], [picked[1], 2]]);
    expect(photoService.analysePhotos).toHaveBeenCalledWith([jpegOf(picked[0]), jpegOf(picked[1])], CATALOG_LINES, expect.any(AbortSignal));
    expect(voiceService.analyseMeal).not.toHaveBeenCalled();
    const draft: VoiceDraft = hook.onDraft.mock.calls[0][0];
    expect(draft.ready).toEqual([]);
    // Seen in the photo, never heard: said so on the question, her stage unknown too.
    expect(draft.questions).toEqual([
      expect.objectContaining({ heard: 'にんじん', heardIn: 'photo', amountOpen: true, food: expect.objectContaining({ foodId: 'carrot' }) }),
    ]);
    expect(draft.hints).toEqual([]);
    expect(hook.result.current.phase).toBe('done');
  });

  it('should size what the photos show at her stage', async () => {
    const onDraft = vi.fn();
    renderHook(() => useVoiceMeal({ foods: [], context: { ...CONTEXT, stage: 2 }, onDraft })).result.current.analysePhotos(files(1));
    await act(async () => {});
    const draft: VoiceDraft = onDraft.mock.calls[0][0];
    expect(draft.ready).toEqual([expect.objectContaining({ foodId: 'carrot', quantity: 30, unit: 'g', scale: expect.objectContaining({ estimated: true }) })]);
    expect(draft.questions).toEqual([]);
  });

  it('should be analysing while the photos are prepared', async () => {
    const pending = deferred<Blob>();
    prep.preparePhoto.mockReturnValueOnce(pending.promise);
    const hook = setup();

    await send(hook, files(1));

    expect(hook.result.current.phase).toBe('analysing');
  });

  it('should report the photo that cannot be read and send nothing', async () => {
    prep.preparePhoto
      .mockImplementationOnce(async (file: Blob) => jpegOf(file))
      .mockRejectedValueOnce(new PhotoUnreadableError(2));
    const hook = setup();

    await send(hook, files(3));

    expect(hook.result.current.phase).toBe('error');
    expect(hook.result.current.error).toBe('photo-unreadable');
    expect(hook.result.current.unreadablePhoto).toBe(2);
    expect(hook.result.current.canResend).toBe(false);
    expect(prep.preparePhoto).toHaveBeenCalledTimes(2);
    expect(photoService.analysePhotos).not.toHaveBeenCalled();
  });

  it('should send nothing and hand up nothing after Cancel during preparation', async () => {
    const pending = deferred<Blob>();
    prep.preparePhoto.mockReturnValueOnce(pending.promise);
    const hook = setup();
    const picked = files(2);
    await send(hook, picked);

    act(() => hook.result.current.cancel());
    await act(async () => { pending.resolve(jpegOf(picked[0])); });

    expect(prep.preparePhoto).toHaveBeenCalledTimes(1);
    expect(photoService.analysePhotos).not.toHaveBeenCalled();
    expect(hook.onDraft).not.toHaveBeenCalled();
    expect(hook.result.current.phase).toBe('idle');
  });

  it('should stop the upload on Cancel', async () => {
    photoService.analysePhotos.mockImplementationOnce(() => new Promise(() => {}));
    const hook = setup();
    await send(hook, files(1));
    await vi.waitFor(() => expect(photoService.analysePhotos).toHaveBeenCalled());
    const signal = photoService.analysePhotos.mock.calls[0][2] as AbortSignal;
    expect(signal.aborted).toBe(false);

    act(() => hook.result.current.cancel());

    expect(signal.aborted).toBe(true);
    expect(hook.result.current.phase).toBe('idle');
  });

  it('should stop the upload when the form closes', async () => {
    photoService.analysePhotos.mockImplementationOnce(() => new Promise(() => {}));
    const hook = setup();
    await send(hook, files(1));
    await vi.waitFor(() => expect(photoService.analysePhotos).toHaveBeenCalled());

    hook.unmount();

    expect((photoService.analysePhotos.mock.calls[0][2] as AbortSignal).aborted).toBe(true);
  });

  it('should retry with the photos already prepared', async () => {
    photoService.analysePhotos.mockRejectedValueOnce(new Error('boom'));
    const hook = setup();
    await send(hook, files(2));
    expect(hook.result.current.phase).toBe('error');
    expect(hook.result.current.canResend).toBe(true);

    await act(async () => { hook.result.current.retry(); });

    expect(prep.preparePhoto).toHaveBeenCalledTimes(2);
    expect(photoService.analysePhotos).toHaveBeenCalledTimes(2);
    // The same photos and food list; each attempt has its own abort signal.
    expect(photoService.analysePhotos.mock.calls[1].slice(0, 2)).toEqual(photoService.analysePhotos.mock.calls[0].slice(0, 2));
    expect(hook.onDraft).toHaveBeenCalledTimes(1);
  });

  it('should refuse offline without preparing anything', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await act(async () => { window.dispatchEvent(new Event('offline')); });
    const hook = setup();

    await send(hook, files(1));

    expect(hook.result.current.error).toBe('offline');
    expect(prep.preparePhoto).not.toHaveBeenCalled();
  });

  it('should refuse a browser without AbortSignal.any before the picker opens', async () => {
    const any = Object.getOwnPropertyDescriptor(AbortSignal, 'any');
    Reflect.deleteProperty(AbortSignal, 'any');
    try {
      const hook = setup();

      let allowed = true;
      act(() => { allowed = hook.result.current.checkBrowser(); });

      expect(allowed).toBe(false);
      expect(hook.result.current.error).toBe('browser-unsupported');
    } finally {
      if (any) Object.defineProperty(AbortSignal, 'any', any);
    }
  });

  it('should let a capable browser open the picker', () => {
    const hook = setup();
    let allowed = false;
    act(() => { allowed = hook.result.current.checkBrowser(); });
    expect(allowed).toBe(true);
    expect(hook.result.current.phase).toBe('idle');
  });

  it('should ignore a second batch while one is busy', async () => {
    const pending = deferred<Blob>();
    prep.preparePhoto.mockReturnValueOnce(pending.promise);
    const hook = setup();
    await send(hook, files(1));

    await send(hook, files(1));

    expect(prep.preparePhoto).toHaveBeenCalledTimes(1);
  });

  it('should warm up the photo service on prepare("photo")', async () => {
    const hook = setup();

    await act(async () => { hook.result.current.prepare('photo'); });

    await vi.waitFor(() => expect(photoService.preparePhotoMeal).toHaveBeenCalledTimes(1));
    expect(voiceService.prepareVoiceMeal).not.toHaveBeenCalled();
  });
});
