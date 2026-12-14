import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { FOOD_SEED } from '../data/food-seed';
import type { DraftContext, VoiceDraft, VoiceMealResponse, VoiceQuestion } from '../types/voice-meal';
import { buildCatalog, formatCatalogLines } from '../utils/voice-meal-catalog';
import { toVoiceDraft } from '../utils/voice-meal-draft';
import { BadResponseError } from '../utils/voice-meal-errors';
import { FakeRecorder, FakeTrack, installFakeMedia, uninstallFakeMedia, type FakeMedia } from '../../tests/voice-test-doubles';
import { useVoiceMeal } from './useVoiceMeal';

const service = vi.hoisted(() => ({ analyseMeal: vi.fn(), prepareVoiceMeal: vi.fn() }));
vi.mock('../services/voice-meal-ai', () => service);
// The hook runs without a Firebase project: only the lazily loaded service talks to Firebase.
vi.mock('../services/firebase', () => {
  throw new Error('useVoiceMeal must not import services/firebase');
});

const NOW = new Date(2026, 11, 3, 12, 0, 0);
const CONTEXT: Omit<DraftContext, 'catalog' | 'now' | 'saidAt'> = {
  existingFoodIds: [], capacity: 12, allowSlotTime: true, formDay: '2026-12-03', formTime: '12:00',
};
const CATALOG = buildCatalog([], FOOD_SEED);
const CATALOG_LINES = formatCatalogLines(CATALOG);

const response = (heard: string): VoiceMealResponse => ({
  transcript: heard, mealSlot: 'lunch', time: null, daysAgo: null, weekday: null, dayOfMonth: null, month: null,
  dayVague: false, multipleMeals: false, mentionsReaction: false,
  items: [{
    heard, foodId: 'okayu-10x', newFoodName: null, alternatives: [],
    quantity: 2, unit: 'tsp', acceptance: null, foodUnit: null, pieceName: null,
  }],
});
const draftOf = (res: VoiceMealResponse): VoiceDraft => toVoiceDraft(res, { ...CONTEXT, catalog: CATALOG, now: NOW, saidAt: NOW });

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

let media: FakeMedia;

const setup = () => {
  const onDraft = vi.fn();
  const hook = renderHook((props: { onDraft: (d: VoiceDraft) => void; context?: typeof CONTEXT }) =>
    useVoiceMeal({ foods: [], context: props.context ?? CONTEXT, onDraft: props.onDraft }), { initialProps: { onDraft } as { onDraft: (d: VoiceDraft) => void; context?: typeof CONTEXT } });
  return { onDraft, ...hook };
};
type Setup = ReturnType<typeof setup>;

const flush = () => act(async () => { await Promise.resolve(); });
const record = async (hook: Setup) => {
  await act(async () => { hook.result.current.startRecording(); });
  await act(async () => { hook.result.current.stopRecording(); });
};
const text = (hook: Setup, value = 'du okayu') => act(async () => { hook.result.current.analyseText(value); });

describe('useVoiceMeal', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    media = installFakeMedia();
    service.analyseMeal.mockReset();
    service.prepareVoiceMeal.mockReset();
    service.analyseMeal.mockResolvedValue(response('okayu'));
  });

  afterEach(() => {
    vi.useRealTimers();
    uninstallFakeMedia();
    vi.restoreAllMocks();
  });

  // Its words were typed with « Type instead », never heard: its questions say so, as a photo's say
  // where they were read. Dictated, they were heard.
  it('should record a typed description\'s questions as typed, a dictated one\'s as heard', async () => {
    const yolk: VoiceMealResponse = {
      ...response('卵黄'),
      items: [{ ...response('卵黄').items[0], foodId: 'egg-yolk', quantity: null, unit: null }],
    };
    service.analyseMeal.mockResolvedValue(yolk);
    const typed = setup();
    await text(typed, '卵黄');
    expect(typed.onDraft.mock.calls[0][0].questions.map((q: VoiceQuestion) => [q.heard, q.heardIn])).toEqual([['卵黄', 'typed']]);
    const said = setup();
    await record(said);
    expect(said.onDraft.mock.calls[0][0].questions.map((q: VoiceQuestion) => [q.heard, q.heardIn])).toEqual([['卵黄', 'voice']]);
  });

  it('should analyse audio and pass the draft up', async () => {
    const hook = setup();

    await act(async () => { hook.result.current.startRecording(); });
    expect(hook.result.current.phase).toBe('recording');
    await act(async () => { hook.result.current.stopRecording(); });

    expect(service.analyseMeal).toHaveBeenCalledTimes(1);
    expect(service.analyseMeal).toHaveBeenCalledWith(
      { kind: 'audio', blob: expect.any(Blob), mimeType: 'audio/webm;codecs=opus' }, CATALOG_LINES,
    );
    expect(hook.onDraft).toHaveBeenCalledTimes(1);
    expect(hook.onDraft).toHaveBeenCalledWith(draftOf(response('okayu')));
    expect(hook.result.current.phase).toBe('done');
    expect(hook.result.current.lastDraft).toEqual(draftOf(response('okayu')));
    expect(media.tracks.every((t) => t.stopped)).toBe(true);
  });

  // A spoken amount beats an invented one: dictation keeps its amount cards.
  it('should never size a dictated food at her stage', async () => {
    const said = response('des carottes');
    said.items = [{ ...said.items[0], foodId: 'carrot', quantity: null, unit: null }];
    service.analyseMeal.mockResolvedValue(said);
    const hook = setup();
    hook.rerender({ onDraft: hook.onDraft, context: { ...CONTEXT, stage: 2 } });
    await text(hook, 'des carottes');
    const draft: VoiceDraft = hook.onDraft.mock.calls[0][0];
    expect(draft.ready).toEqual([]);
    expect(draft.questions).toEqual([expect.objectContaining({ amountOpen: true, food: expect.objectContaining({ foodId: 'carrot' }) })]);
  });

  it('should analyse typed text', async () => {
    const hook = setup();

    await text(hook, 'du okayu');

    expect(service.analyseMeal).toHaveBeenCalledWith({ kind: 'text', text: 'du okayu' }, CATALOG_LINES);
    expect(hook.onDraft).toHaveBeenCalledTimes(1);
    expect(hook.result.current.phase).toBe('done');
    expect(media.getUserMedia).not.toHaveBeenCalled();
  });

  it('should be in the analysing phase while the service works', async () => {
    const pending = deferred<VoiceMealResponse>();
    service.analyseMeal.mockReturnValueOnce(pending.promise);
    const hook = setup();

    await text(hook);

    expect(hook.result.current.phase).toBe('analysing');
  });

  it('should warm the service up once when recording starts, and never surface its failure', async () => {
    service.prepareVoiceMeal.mockImplementation(() => { throw new Error('app check down'); });
    const hook = setup();

    await act(async () => { hook.result.current.startRecording(); });

    expect(service.prepareVoiceMeal).toHaveBeenCalledTimes(1);
    expect(hook.result.current.phase).toBe('recording');
    expect(hook.result.current.error).toBeNull();
  });

  it('should discard a result that arrives after cancel', async () => {
    const pending = deferred<VoiceMealResponse>();
    service.analyseMeal.mockReturnValueOnce(pending.promise);
    const hook = setup();
    await text(hook);

    act(() => hook.result.current.cancel());
    expect(hook.result.current.phase).toBe('idle');
    await act(async () => { pending.resolve(response('okayu')); });

    expect(hook.onDraft).not.toHaveBeenCalled();
    expect(hook.result.current.phase).toBe('idle');
    expect(hook.result.current.lastDraft).toBeNull();
  });

  it('should discard an error that arrives after cancel', async () => {
    const pending = deferred<VoiceMealResponse>();
    service.analyseMeal.mockReturnValueOnce(pending.promise);
    const hook = setup();
    await text(hook);

    act(() => hook.result.current.cancel());
    await act(async () => { pending.reject(new BadResponseError()); });

    expect(hook.result.current.phase).toBe('idle');
    expect(hook.result.current.error).toBeNull();
  });

  it('should discard a result that arrives after unmount', async () => {
    const pending = deferred<VoiceMealResponse>();
    service.analyseMeal.mockReturnValueOnce(pending.promise);
    const hook = setup();
    await text(hook);

    hook.unmount();
    await act(async () => { pending.resolve(response('okayu')); });

    expect(hook.onDraft).not.toHaveBeenCalled();
  });

  it('should only apply the newest request when an older one is cancelled and answers late', async () => {
    const first = deferred<VoiceMealResponse>();
    const second = deferred<VoiceMealResponse>();
    service.analyseMeal.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const hook = setup();

    await text(hook, 'first');
    act(() => hook.result.current.cancel());
    await text(hook, 'second');
    await act(async () => { first.resolve(response('first')); });
    expect(hook.onDraft).not.toHaveBeenCalled();
    expect(hook.result.current.phase).toBe('analysing');

    await act(async () => { second.resolve(response('second')); });

    expect(hook.onDraft).toHaveBeenCalledTimes(1);
    expect(hook.onDraft).toHaveBeenCalledWith(draftOf(response('second')));
  });

  it('should keep one request in flight', async () => {
    const pending = deferred<VoiceMealResponse>();
    service.analyseMeal.mockReturnValueOnce(pending.promise);
    const hook = setup();

    await act(async () => {
      hook.result.current.analyseText('one');
      hook.result.current.analyseText('two');
    });
    await text(hook, 'three');
    await act(async () => { hook.result.current.startRecording(); });
    await act(async () => { hook.result.current.retry(); });
    await act(async () => { pending.resolve(response('one')); });

    expect(service.analyseMeal).toHaveBeenCalledTimes(1);
    expect(service.analyseMeal).toHaveBeenCalledWith({ kind: 'text', text: 'one' }, CATALOG_LINES);
    expect(media.getUserMedia).not.toHaveBeenCalled();
    expect(hook.onDraft).toHaveBeenCalledTimes(1);
  });

  it('should ignore a text request while recording', async () => {
    const hook = setup();
    await act(async () => { hook.result.current.startRecording(); });

    await text(hook);

    expect(service.analyseMeal).not.toHaveBeenCalled();
    expect(hook.result.current.phase).toBe('recording');
  });

  it('should retry with the same recording, then forget it after a draft', async () => {
    service.analyseMeal.mockRejectedValueOnce(Object.assign(new Error('slow down'), { customErrorData: { status: 503 } }));
    const hook = setup();
    await record(hook);
    expect(hook.result.current.phase).toBe('error');
    expect(hook.result.current.error).toBe('unavailable');

    await act(async () => { hook.result.current.retry(); });

    expect(service.analyseMeal).toHaveBeenCalledTimes(2);
    expect(service.analyseMeal.mock.calls[1][0]).toBe(service.analyseMeal.mock.calls[0][0]);
    expect(hook.result.current.phase).toBe('done');
    expect(hook.onDraft).toHaveBeenCalledTimes(1);

    await act(async () => { hook.result.current.retry(); });
    expect(service.analyseMeal).toHaveBeenCalledTimes(2);
  });

  it('should retry typed text', async () => {
    service.analyseMeal.mockRejectedValueOnce(new BadResponseError());
    const hook = setup();
    await text(hook, 'du okayu');
    expect(hook.result.current.error).toBe('bad-response');

    await act(async () => { hook.result.current.retry(); });

    expect(service.analyseMeal).toHaveBeenLastCalledWith({ kind: 'text', text: 'du okayu' }, CATALOG_LINES);
    expect(hook.result.current.phase).toBe('done');
  });

  it('should not retry after cancel', async () => {
    service.analyseMeal.mockRejectedValueOnce(new BadResponseError());
    const hook = setup();
    await text(hook);

    act(() => hook.result.current.cancel());
    await act(async () => { hook.result.current.retry(); });

    expect(service.analyseMeal).toHaveBeenCalledTimes(1);
    expect(hook.result.current.phase).toBe('idle');
  });

  it('should map a 429 to limit', async () => {
    service.analyseMeal.mockRejectedValueOnce(Object.assign(new Error('quota'), { customErrorData: { status: 429 } }));
    const hook = setup();

    await text(hook);

    expect(hook.result.current.phase).toBe('error');
    expect(hook.result.current.error).toBe('limit');
    expect(hook.onDraft).not.toHaveBeenCalled();
  });

  it('should go to offline without calling the service when offline', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const hook = setup();

    await act(async () => { hook.result.current.startRecording(); });
    expect(hook.result.current.phase).toBe('error');
    expect(hook.result.current.error).toBe('offline');

    await text(hook);
    expect(hook.result.current.error).toBe('offline');

    expect(media.getUserMedia).not.toHaveBeenCalled();
    expect(service.prepareVoiceMeal).not.toHaveBeenCalled();
    expect(service.analyseMeal).not.toHaveBeenCalled();
  });

  it('should keep the input and fail offline on retry, then succeed once back online', async () => {
    service.analyseMeal.mockRejectedValueOnce(new BadResponseError());
    const hook = setup();
    await text(hook, 'du okayu');
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await act(async () => { window.dispatchEvent(new Event('offline')); });

    await act(async () => { hook.result.current.retry(); });
    expect(hook.result.current.error).toBe('offline');
    expect(service.analyseMeal).toHaveBeenCalledTimes(1);

    online.mockReturnValue(true);
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await act(async () => { hook.result.current.retry(); });

    expect(hook.result.current.phase).toBe('done');
  });

  it('should discard the audio when cancelled while recording', async () => {
    const hook = setup();
    await act(async () => { hook.result.current.startRecording(); });

    act(() => hook.result.current.cancel());
    await flush();

    expect(hook.result.current.phase).toBe('idle');
    expect(media.tracks.every((t) => t.stopped)).toBe(true);
    expect(service.analyseMeal).not.toHaveBeenCalled();
    expect(hook.onDraft).not.toHaveBeenCalled();
  });

  it('should surface an interrupted recording as an error', async () => {
    const hook = setup();
    await act(async () => { hook.result.current.startRecording(); });

    act(() => media.tracks[0].end());

    expect(hook.result.current.phase).toBe('error');
    expect(hook.result.current.error).toBe('interrupted');
    expect(service.analyseMeal).not.toHaveBeenCalled();
  });

  it('should surface a refused microphone as an error', async () => {
    media.getUserMedia.mockRejectedValueOnce(Object.assign(new Error('no'), { name: 'NotAllowedError' }));
    const hook = setup();

    await act(async () => { hook.result.current.startRecording(); });

    expect(hook.result.current.phase).toBe('error');
    expect(hook.result.current.error).toBe('mic-denied');
  });

  it('should let typed text work after a microphone error', async () => {
    media.getUserMedia.mockRejectedValueOnce(Object.assign(new Error('no'), { name: 'NotAllowedError' }));
    const hook = setup();
    await act(async () => { hook.result.current.startRecording(); });

    await text(hook);

    expect(hook.result.current.phase).toBe('done');
    expect(hook.result.current.error).toBeNull();
  });

  it('should expose the elapsed recording time', async () => {
    const hook = setup();
    await act(async () => { hook.result.current.startRecording(); });

    act(() => { vi.advanceTimersByTime(2_000); });

    expect(hook.result.current.elapsedMs).toBe(2_000);
  });

  it('should call the latest onDraft once, without re-triggering on a new callback identity', async () => {
    const pending = deferred<VoiceMealResponse>();
    service.analyseMeal.mockReturnValueOnce(pending.promise);
    const hook = setup();
    const later = vi.fn();
    await text(hook);

    hook.rerender({ onDraft: later });
    await act(async () => { pending.resolve(response('okayu')); });
    hook.rerender({ onDraft: vi.fn() });

    expect(hook.onDraft).not.toHaveBeenCalled();
    expect(later).toHaveBeenCalledTimes(1);
  });

  it('should record again after a draft', async () => {
    const hook = setup();
    await text(hook);
    expect(hook.result.current.phase).toBe('done');

    await act(async () => { hook.result.current.startRecording(); });

    expect(hook.result.current.phase).toBe('recording');
    expect(FakeRecorder.instances).toHaveLength(1);
  });

  it('should not re-send an old input after a new recording replaced it', async () => {
    service.analyseMeal.mockRejectedValueOnce(new BadResponseError());
    const hook = setup();
    await text(hook, 'A');
    expect(hook.result.current.error).toBe('bad-response');
    await act(async () => { hook.result.current.startRecording(); });
    act(() => media.tracks[0].end());
    expect(hook.result.current.error).toBe('interrupted');

    await act(async () => { hook.result.current.retry(); });

    expect(service.analyseMeal).toHaveBeenCalledTimes(1);
    expect(hook.onDraft).not.toHaveBeenCalled();
    expect(hook.result.current.error).toBe('interrupted');
  });

  it('should show the running request, not a stale recorder error', async () => {
    const pending = deferred<VoiceMealResponse>();
    service.analyseMeal.mockReturnValueOnce(pending.promise);
    const hook = setup();
    await act(async () => { hook.result.current.startRecording(); });
    act(() => media.tracks[0].end());
    expect(hook.result.current.phase).toBe('error');

    await text(hook);
    expect(hook.result.current.phase).toBe('analysing');
    await act(async () => { pending.resolve(response('okayu')); });

    expect(hook.result.current.phase).toBe('done');
    expect(hook.result.current.error).toBeNull();
  });

  it('should read offline over an earlier recorder error', async () => {
    const hook = setup();
    await act(async () => { hook.result.current.startRecording(); });
    act(() => media.tracks[0].end());
    expect(hook.result.current.error).toBe('interrupted');

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await act(async () => { window.dispatchEvent(new Event('offline')); });
    await text(hook);

    expect(hook.result.current.phase).toBe('error');
    expect(hook.result.current.error).toBe('offline');
  });

  it('should count rows edited during the analysis for duplicates', async () => {
    const pending = deferred<VoiceMealResponse>();
    service.analyseMeal.mockReturnValueOnce(pending.promise);
    const hook = setup();
    await text(hook);

    hook.rerender({ onDraft: hook.onDraft, context: { ...CONTEXT, existingFoodIds: ['okayu-10x'] } });
    await act(async () => { pending.resolve(response('okayu')); });

    const expected = toVoiceDraft(response('okayu'), {
      ...CONTEXT, existingFoodIds: ['okayu-10x'], catalog: CATALOG, now: NOW, saidAt: NOW,
    });
    expect(expected.hints).toContain('duplicate');
    expect(hook.onDraft).toHaveBeenCalledWith(expected);
  });

  it('should clear the last draft when a new request or recording starts, and on cancel', async () => {
    const hook = setup();
    await text(hook);
    expect(hook.result.current.lastDraft).not.toBeNull();

    await act(async () => { hook.result.current.startRecording(); });
    expect(hook.result.current.lastDraft).toBeNull();
    act(() => hook.result.current.cancel());

    await text(hook);
    expect(hook.result.current.lastDraft).not.toBeNull();
    const pending = deferred<VoiceMealResponse>();
    service.analyseMeal.mockReturnValueOnce(pending.promise);
    await text(hook, 'again');
    expect(hook.result.current.lastDraft).toBeNull();

    await act(async () => { pending.resolve(response('okayu')); });
    expect(hook.result.current.lastDraft).not.toBeNull();
    act(() => hook.result.current.cancel());
    expect(hook.result.current.lastDraft).toBeNull();
  });

  it('should send one request on a double Retry in the same tick', async () => {
    service.analyseMeal.mockRejectedValueOnce(new BadResponseError());
    const hook = setup();
    await text(hook);
    const pending = deferred<VoiceMealResponse>();
    service.analyseMeal.mockReturnValueOnce(pending.promise);

    await act(async () => {
      hook.result.current.retry();
      hook.result.current.retry();
    });
    await act(async () => { pending.resolve(response('okayu')); });

    expect(service.analyseMeal).toHaveBeenCalledTimes(2);
    expect(hook.onDraft).toHaveBeenCalledTimes(1);
  });

  it('should be starting while the microphone opens, and recording only once the recorder runs', async () => {
    let grant: (stream: unknown) => void = () => {};
    media.getUserMedia.mockImplementationOnce(() => new Promise((resolve) => { grant = resolve; }));
    const hook = setup();

    await act(async () => { hook.result.current.startRecording(); });
    expect(hook.result.current.phase).toBe('starting');

    const track = new FakeTrack();
    await act(async () => { grant({ getTracks: () => [track] }); });
    expect(hook.result.current.phase).toBe('recording');
  });

  it('should warm the service up on prepare, but not offline', async () => {
    const hook = setup();

    await act(async () => { hook.result.current.prepare(); });
    expect(service.prepareVoiceMeal).toHaveBeenCalledTimes(1);

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await act(async () => { window.dispatchEvent(new Event('offline')); });
    await act(async () => { hook.result.current.prepare(); });
    expect(service.prepareVoiceMeal).toHaveBeenCalledTimes(1);
  });

  it('should say whether Retry can re-send something', async () => {
    service.analyseMeal.mockRejectedValueOnce(new BadResponseError());
    const hook = setup();
    await text(hook);
    expect(hook.result.current.error).toBe('bad-response');
    expect(hook.result.current.canResend).toBe(true);

    // Mic busy (another app, a call): nothing was recorded, so there is nothing to re-send.
    media.getUserMedia.mockRejectedValueOnce(new DOMException('Could not start audio source', 'NotReadableError'));
    await act(async () => { hook.result.current.startRecording(); });
    expect(hook.result.current.error).toBe('unavailable');
    expect(hook.result.current.canResend).toBe(false);
  });

  it('should show a failed typed analysis after a microphone error, not the stale microphone error', async () => {
    media.getUserMedia.mockRejectedValueOnce(Object.assign(new Error('no'), { name: 'NotAllowedError' }));
    service.analyseMeal.mockRejectedValueOnce(new BadResponseError());
    const hook = setup();
    await act(async () => { hook.result.current.startRecording(); });
    expect(hook.result.current.error).toBe('mic-denied');

    await text(hook);

    expect(hook.result.current.phase).toBe('error');
    expect(hook.result.current.error).toBe('bad-response');
  });

  it('should read a connection lost during the analysis as offline', async () => {
    const pending = deferred<VoiceMealResponse>();
    service.analyseMeal.mockReturnValueOnce(pending.promise);
    const hook = setup();
    await text(hook);

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await act(async () => { window.dispatchEvent(new Event('offline')); });
    await act(async () => { pending.reject(Object.assign(new Error('Error fetching'), { code: 'error' })); });

    expect(hook.result.current.error).toBe('offline');
  });

  it('should read a failed request as offline when the browser is already offline, before the offline event', async () => {
    const pending = deferred<VoiceMealResponse>();
    service.analyseMeal.mockReturnValueOnce(pending.promise);
    const hook = setup();
    await text(hook);

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await act(async () => { pending.reject(Object.assign(new Error('Error fetching'), { code: 'error' })); });

    expect(hook.result.current.error).toBe('offline');
  });

  it('should build the draft with the time of the answer, not of the request', async () => {
    vi.setSystemTime(new Date(2026, 11, 3, 10, 0));
    const pending = deferred<VoiceMealResponse>();
    service.analyseMeal.mockReturnValueOnce(pending.promise);
    const hook = setup();
    await text(hook);

    vi.setSystemTime(new Date(2026, 11, 3, 11, 30));
    await act(async () => { pending.resolve({ ...response('okayu'), mealSlot: null, time: '11:00' }); });

    const draft = hook.onDraft.mock.calls[0][0] as VoiceDraft;
    expect(draft.time).toBe('11:00');
    expect(draft.hints).not.toContain('time-rejected');
  });

  describe('a relative day said just before midnight and answered after it', () => {
    const lastNight = (): VoiceMealResponse => ({ ...response('okayu'), mealSlot: 'dinner', daysAgo: 1 });
    const BEFORE_MIDNIGHT = new Date(2026, 11, 3, 23, 59, 58);
    const AFTER_MIDNIGHT = new Date(2026, 11, 4, 0, 0, 4);
    const dayOf = (hook: Setup, call = 0) => (hook.onDraft.mock.calls[call][0] as VoiceDraft).day;

    it('should read typed « hier soir » from when Analyse was tapped', async () => {
      vi.setSystemTime(BEFORE_MIDNIGHT);
      const pending = deferred<VoiceMealResponse>();
      service.analyseMeal.mockReturnValueOnce(pending.promise);
      const hook = setup();
      await text(hook, 'hier soir okayu');

      vi.setSystemTime(AFTER_MIDNIGHT);
      await act(async () => { pending.resolve(lastNight()); });

      expect(dayOf(hook)).toBe('2026-12-02');
    });

    it('should read a recording from when it stopped', async () => {
      const pending = deferred<VoiceMealResponse>();
      service.analyseMeal.mockReturnValueOnce(pending.promise);
      const hook = setup();
      vi.setSystemTime(BEFORE_MIDNIGHT);
      await record(hook);

      vi.setSystemTime(AFTER_MIDNIGHT);
      await act(async () => { pending.resolve(lastNight()); });

      expect(dayOf(hook)).toBe('2026-12-02');
    });

    it('should keep the instant the recording stopped for a Retry after midnight', async () => {
      service.analyseMeal.mockRejectedValueOnce(new BadResponseError());
      const hook = setup();
      vi.setSystemTime(BEFORE_MIDNIGHT);
      await record(hook);
      expect(hook.result.current.error).toBe('bad-response');

      vi.setSystemTime(AFTER_MIDNIGHT);
      service.analyseMeal.mockResolvedValueOnce(lastNight());
      await act(async () => { hook.result.current.retry(); });

      expect(dayOf(hook)).toBe('2026-12-02');
    });
  });

  it('should reject a said time later than the answer time', async () => {
    vi.setSystemTime(new Date(2026, 11, 3, 10, 0));
    service.analyseMeal.mockResolvedValueOnce({ ...response('okayu'), mealSlot: null, time: '11:00' });
    const hook = setup();

    await text(hook);

    expect((hook.onDraft.mock.calls[0][0] as VoiceDraft).hints).toContain('time-rejected');
  });

  it('should go back to idle, not to an old error, when a new recording is stopped while starting', async () => {
    service.analyseMeal.mockRejectedValueOnce(new BadResponseError());
    const hook = setup();
    await text(hook);
    expect(hook.result.current.error).toBe('bad-response');
    media.getUserMedia.mockImplementationOnce(() => new Promise(() => {}));

    await act(async () => { hook.result.current.startRecording(); });
    await act(async () => { hook.result.current.stopRecording(); });

    expect(hook.result.current.phase).toBe('idle');
    expect(hook.result.current.error).toBeNull();
  });

  it('should neither record nor send anything when unmounted while the microphone opens', async () => {
    let grant: (stream: unknown) => void = () => {};
    media.getUserMedia.mockImplementationOnce(() => new Promise((resolve) => { grant = resolve; }));
    const hook = setup();
    await act(async () => { hook.result.current.startRecording(); });

    hook.unmount();
    const late = new FakeTrack();
    await act(async () => { grant({ getTracks: () => [late] }); });
    await act(async () => { vi.advanceTimersByTime(60_000); });

    expect(late.stopped).toBe(true);
    expect(FakeRecorder.instances).toHaveLength(0);
    expect(service.analyseMeal).not.toHaveBeenCalled();
  });

  describe('without AbortSignal.any (iOS before 17.4)', () => {
    // The AI SDK calls AbortSignal.any on every request: without it, every dictation would fail.
    let any: PropertyDescriptor | undefined;
    beforeEach(() => {
      any = Object.getOwnPropertyDescriptor(AbortSignal, 'any');
      Reflect.deleteProperty(AbortSignal, 'any');
    });
    afterEach(() => {
      if (any) Object.defineProperty(AbortSignal, 'any', any);
    });

    it('should say dictation needs a newer iOS, without opening the microphone or starting App Check', async () => {
      const hook = setup();

      await act(async () => { hook.result.current.startRecording(); });
      await flush();

      expect(hook.result.current.phase).toBe('error');
      expect(hook.result.current.error).toBe('browser-unsupported');
      expect(hook.result.current.canResend).toBe(false);
      expect(media.getUserMedia).not.toHaveBeenCalled();
      expect(service.prepareVoiceMeal).not.toHaveBeenCalled();
    });

    it('should refuse typed text the same way, without calling the model', async () => {
      const hook = setup();

      await text(hook);
      await flush();

      expect(hook.result.current.error).toBe('browser-unsupported');
      expect(service.analyseMeal).not.toHaveBeenCalled();
      expect(service.prepareVoiceMeal).not.toHaveBeenCalled();
    });

    it('should not warm the service up when the text box opens', async () => {
      const hook = setup();

      await act(async () => { hook.result.current.prepare(); });
      await flush();

      expect(service.prepareVoiceMeal).not.toHaveBeenCalled();
    });
  });

  it('should surface a recorder that cannot be created or started as an error', async () => {
    FakeRecorder.throwOnStart = true;
    const hook = setup();

    await act(async () => { hook.result.current.startRecording(); });

    expect(hook.result.current.phase).toBe('error');
    expect(media.tracks.every((t) => t.stopped)).toBe(true);
  });
});
