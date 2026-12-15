import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { PhotoAnalysis, VoiceMealResponse } from '../types/voice-meal';
import { VoiceMealInput } from './VoiceMealInput';

const voiceService = vi.hoisted(() => ({ analyseMeal: vi.fn(), prepareVoiceMeal: vi.fn() }));
const photoService = vi.hoisted(() => ({ analysePhotos: vi.fn(), preparePhotoMeal: vi.fn() }));
const prep = vi.hoisted(() => ({ preparePhoto: vi.fn() }));
vi.mock('../services/voice-meal-ai', () => voiceService);
vi.mock('../services/photo-meal-ai', () => photoService);
vi.mock('../utils/photo-prep', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/photo-prep')>()),
  preparePhoto: prep.preparePhoto,
}));
vi.mock('../services/firebase', () => { throw new Error('no firebase'); });

const RESPONSE: VoiceMealResponse = {
  transcript: 'x', mealSlot: null, time: null, daysAgo: null, weekday: null, dayOfMonth: null, month: null,
  dayVague: false, multipleMeals: false, mentionsReaction: false, labelAllergens: [],
  items: [{ heard: 'にんじん', foodId: 'carrot', newFoodName: 'Carrot', alternatives: [], quantity: null, unit: null, acceptance: null, foodUnit: null, pieceName: null }],
};
const ANALYSIS: PhotoAnalysis = { response: RESPONSE, usage: null };
const context = { existingFoodIds: [], capacity: 12, allowSlotTime: true, formDay: '2026-12-05', formTime: '12:00' };
const images = (n: number) => Array.from({ length: n }, (_, i) => new File([`img${i}`], `p${i + 1}.jpg`, { type: 'image/jpeg' }));
const fileInput = () => document.querySelector('input[type="file"]') as HTMLInputElement;
const pick = (files: File[]) => fireEvent.change(fileInput(), { target: { files } });
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
const flush = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });

function setup(disabled = false) {
  const onDraft = vi.fn();
  const onPanelChange = vi.fn();
  const onBusyChange = vi.fn();
  const el = (d: boolean) => (
    <StrictMode>
      <VoiceMealInput foods={[]} disabled={d} context={context} onDraft={onDraft} onPanelChange={onPanelChange} onBusyChange={onBusyChange} />
    </StrictMode>
  );
  const view = render(el(disabled));
  return { onDraft, onPanelChange, onBusyChange, setDisabled: (d: boolean) => view.rerender(el(d)) };
}

// Every other VoiceMealInput test mocks useVoiceMeal, where a second send goes unnoticed: these run the
// real hook, under StrictMode, with only the services and the photo encoder mocked.
describe('VoiceMealInput with the real hook', () => {
  let now = 1_000_000;
  beforeEach(() => {
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:thumb');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    photoService.analysePhotos.mockReset().mockResolvedValue(ANALYSIS);
    photoService.preparePhotoMeal.mockReset();
    prep.preparePhoto.mockReset().mockImplementation(async (file: Blob) => new Blob([`jpeg:${(file as File).name}`]));
  });
  afterEach(() => vi.restoreAllMocks());

  it('should send one pick once and land one draft', async () => {
    const { onDraft, onPanelChange } = setup();
    pick(images(2));
    expect(screen.getByText('Analysing…', { ignore: '[role="status"]' })).toBeInTheDocument();
    await flush();
    expect(prep.preparePhoto).toHaveBeenCalledTimes(2);
    expect(photoService.analysePhotos).toHaveBeenCalledTimes(1);
    expect(onDraft).toHaveBeenCalledTimes(1);
    expect(screen.queryAllByRole('img')).toHaveLength(0);
    expect(onPanelChange.mock.calls).toEqual([['waiting', null], [null, 'waiting']]);
  });

  it('should drop a pick cancelled during its upload, with no draft and no tray, and focus Photo', async () => {
    const pending = deferred<PhotoAnalysis>();
    photoService.analysePhotos.mockReturnValueOnce(pending.promise);
    const { onDraft } = setup();
    pick(images(1));
    await flush();
    now += 1000;
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await act(async () => { pending.resolve(ANALYSIS); });
    await flush();
    expect(onDraft).not.toHaveBeenCalled();
    expect(screen.queryAllByRole('img')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /^Analyse/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Photo' })).toHaveFocus();
  });

  it('should ignore a Cancel inside its 400 ms guard and land the result', async () => {
    const pending = deferred<PhotoAnalysis>();
    photoService.analysePhotos.mockReturnValueOnce(pending.promise);
    const { onDraft } = setup();
    pick(images(1));
    await flush();
    now += 300;
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await act(async () => { pending.resolve(ANALYSIS); });
    await flush();
    expect(onDraft).toHaveBeenCalledTimes(1);
  });

  it('should open the tray on an error, bring it back when its retry is cancelled, and send once from it', async () => {
    const err = Object.assign(new Error('fetch failed'), { code: 'fetch-error' });
    photoService.analysePhotos.mockRejectedValueOnce(err);
    const { onDraft, onPanelChange } = setup();
    pick(images(2));
    await flush();
    expect(screen.getAllByRole('img')).toHaveLength(2);
    expect(onPanelChange.mock.calls.map((c) => c[0])).toEqual(['waiting', 'tray']);
    const pending = deferred<PhotoAnalysis>();
    photoService.analysePhotos.mockReturnValueOnce(pending.promise);
    now += 1000;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await flush();
    expect(photoService.analysePhotos).toHaveBeenCalledTimes(2);
    now += 1000;
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await act(async () => { pending.resolve(ANALYSIS); });
    await flush();
    expect(onDraft).not.toHaveBeenCalled();
    expect(screen.getAllByRole('img')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Analyse 2 photos' }));
    await flush();
    expect(photoService.analysePhotos).toHaveBeenCalledTimes(3);
    expect(prep.preparePhoto).toHaveBeenCalledTimes(4);
    expect(onDraft).toHaveBeenCalledTimes(1);
  });

  it('should keep a pick of seven in a tray of six, unsent', async () => {
    setup();
    pick(images(7));
    await flush();
    expect(prep.preparePhoto).not.toHaveBeenCalled();
    expect(screen.getAllByRole('img')).toHaveLength(6);
    expect(screen.getByText('6 photos max')).toBeInTheDocument();
  });

  it('should keep a pick made while the form is unavailable in the tray until Analyse', async () => {
    const { setDisabled, onDraft } = setup(true);
    pick(images(1));
    await flush();
    expect(prep.preparePhoto).not.toHaveBeenCalled();
    setDisabled(false);
    fireEvent.click(screen.getByRole('button', { name: 'Analyse 1 photo' }));
    await flush();
    expect(onDraft).toHaveBeenCalledTimes(1);
  });

  it('should block the tray on an unreadable photo until it is removed, then send the rest', async () => {
    prep.preparePhoto
      .mockImplementationOnce(async () => new Blob(['ok']))
      .mockImplementationOnce(async () => { const { PhotoUnreadableError } = await import('../utils/voice-meal-errors'); throw new PhotoUnreadableError(2); });
    const { onDraft } = setup();
    pick(images(2));
    await flush();
    expect(screen.getAllByRole('img')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Analyse 2 photos' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove photo 2' }));
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Analyse 1 photo' }));
    await flush();
    expect(onDraft).toHaveBeenCalledTimes(1);
  });

  it('should upload nothing when a pick is cancelled while it is prepared', async () => {
    const pending = deferred<Blob>();
    prep.preparePhoto.mockReturnValueOnce(pending.promise);
    const { onDraft } = setup();
    pick(images(2));
    await flush();
    now += 1000;
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await act(async () => { pending.resolve(new Blob(['x'])); });
    await flush();
    expect(photoService.analysePhotos).not.toHaveBeenCalled();
    expect(onDraft).not.toHaveBeenCalled();
  });
});
