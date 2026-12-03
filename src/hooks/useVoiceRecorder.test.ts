import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useVoiceRecorder } from './useVoiceRecorder';
import {
  FakeRecorder, FakeTrack, installFakeMedia, uninstallFakeMedia, type FakeMedia,
} from '../../tests/voice-test-doubles';

let media: FakeMedia;

const setup = (maxMs?: number) => {
  const onRecorded = vi.fn();
  const hook = renderHook(() => useVoiceRecorder(onRecorded, maxMs));
  return { onRecorded, ...hook };
};

const startRecording = async (hook: ReturnType<typeof setup>) => {
  await act(async () => { hook.result.current.start(); });
};

describe('useVoiceRecorder', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    media = installFakeMedia();
  });

  afterEach(() => {
    vi.useRealTimers();
    uninstallFakeMedia();
  });

  it('should record and hand back the blob with its mime type', async () => {
    const hook = setup();
    expect(hook.result.current.status).toBe('idle');

    await startRecording(hook);
    expect(hook.result.current.status).toBe('recording');

    act(() => hook.result.current.stop());

    expect(hook.result.current.status).toBe('idle');
    expect(hook.onRecorded).toHaveBeenCalledTimes(1);
    const audio = hook.onRecorded.mock.calls[0][0] as { blob: Blob; mimeType: string };
    expect(audio.mimeType).toBe('audio/webm;codecs=opus');
    expect(audio.blob.size).toBeGreaterThan(0);
  });

  it('should fall back to the blob type when the recorder reports none', async () => {
    const hook = setup();
    await startRecording(hook);
    const recorder = FakeRecorder.last();
    recorder.mimeType = '';
    recorder.data = [new Blob(['audio'], { type: 'audio/mp4' })];

    act(() => hook.result.current.stop());

    expect(hook.onRecorded.mock.calls[0][0]).toMatchObject({ mimeType: 'audio/mp4' });
  });

  it('should report mic-unsupported for a type the model cannot take', async () => {
    const hook = setup();
    await startRecording(hook);
    FakeRecorder.last().mimeType = 'audio/x-unknown';

    act(() => hook.result.current.stop());

    expect(hook.onRecorded).not.toHaveBeenCalled();
    expect(hook.result.current.error).toBe('mic-unsupported');
    expect(hook.result.current.status).toBe('idle');
    expect(media.tracks.every((t) => t.stopped)).toBe(true);
  });

  it('should report interrupted for an empty recording', async () => {
    const hook = setup();
    await startRecording(hook);
    FakeRecorder.last().data = [];

    act(() => hook.result.current.stop());

    expect(hook.onRecorded).not.toHaveBeenCalled();
    expect(hook.result.current.error).toBe('interrupted');
    expect(media.tracks.every((t) => t.stopped)).toBe(true);
  });

  it('should auto-stop at 60 seconds', async () => {
    const hook = setup();
    await startRecording(hook);

    act(() => { vi.advanceTimersByTime(59_999); });
    expect(hook.result.current.status).toBe('recording');
    expect(hook.onRecorded).not.toHaveBeenCalled();

    act(() => { vi.advanceTimersByTime(1); });
    expect(hook.result.current.status).toBe('idle');
    expect(hook.onRecorded).toHaveBeenCalledTimes(1);
  });

  it('should auto-stop at a custom limit', async () => {
    const hook = setup(5_000);
    await startRecording(hook);

    act(() => { vi.advanceTimersByTime(5_000); });

    expect(hook.onRecorded).toHaveBeenCalledTimes(1);
  });

  it('should count elapsed time every 250 ms while recording', async () => {
    const hook = setup();
    await startRecording(hook);
    expect(hook.result.current.elapsedMs).toBe(0);

    act(() => { vi.advanceTimersByTime(250); });
    expect(hook.result.current.elapsedMs).toBe(250);

    act(() => { vi.advanceTimersByTime(750); });
    expect(hook.result.current.elapsedMs).toBe(1_000);
  });

  it('should reset the elapsed time when the next recording starts', async () => {
    const hook = setup();
    await startRecording(hook);
    act(() => { vi.advanceTimersByTime(2_000); });
    act(() => hook.result.current.stop());
    expect(hook.result.current.elapsedMs).toBe(2_000);
    media.getUserMedia.mockImplementationOnce(() => new Promise(() => {}));

    act(() => hook.result.current.start());

    expect(hook.result.current.status).toBe('starting');
    expect(hook.result.current.elapsedMs).toBe(0);
  });

  it.each([
    ['cancel', (hook: ReturnType<typeof setup>) => act(() => hook.result.current.cancel())],
    ['a track that ends', () => act(() => media.tracks[0].end())],
    ['a recorder error', () => act(() => FakeRecorder.last().fail())],
    ['unmount', (hook: ReturnType<typeof setup>) => hook.unmount()],
  ])('should leave no timer running after %s', async (_name, end) => {
    const hook = setup();
    await startRecording(hook);
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    end(hook);

    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ['stop', (hook: ReturnType<typeof setup>) => act(() => hook.result.current.stop())],
    ['cancel', (hook: ReturnType<typeof setup>) => act(() => hook.result.current.cancel())],
    ['a track that ends', () => act(() => media.tracks[0].end())],
    ['unmount', (hook: ReturnType<typeof setup>) => hook.unmount()],
  ])('should stop listening to page visibility after %s', async (_name, end) => {
    const add = vi.spyOn(document, 'addEventListener');
    const remove = vi.spyOn(document, 'removeEventListener');
    const hook = setup();
    await startRecording(hook);
    const added = add.mock.calls.filter(([type]) => type === 'visibilitychange').map(([, listener]) => listener);
    expect(added).toHaveLength(1);

    end(hook);

    const removed = remove.mock.calls.filter(([type]) => type === 'visibilitychange').map(([, listener]) => listener);
    expect(removed).toContain(added[0]);
    add.mockRestore();
    remove.mockRestore();
  });

  it('should release the microphone when unmounted while the permission prompt is open', async () => {
    let grant: (stream: unknown) => void = () => {};
    media.getUserMedia.mockImplementationOnce(() => new Promise((resolve) => { grant = resolve; }));
    const hook = setup();
    act(() => hook.result.current.start());

    hook.unmount();
    const late = new FakeTrack();
    await act(async () => { grant({ getTracks: () => [late] }); });
    act(() => { vi.advanceTimersByTime(60_000); });

    expect(late.stopped).toBe(true);
    expect(FakeRecorder.instances).toHaveLength(0);
    expect(hook.onRecorded).not.toHaveBeenCalled();
  });

  it('should ignore a permission refusal that arrives after Cancel', async () => {
    let deny: (err: unknown) => void = () => {};
    media.getUserMedia.mockImplementationOnce(() => new Promise((_resolve, reject) => { deny = reject; }));
    const hook = setup();
    act(() => hook.result.current.start());

    act(() => hook.result.current.cancel());
    await act(async () => { deny(Object.assign(new Error('no'), { name: 'NotAllowedError' })); });

    expect(hook.result.current.error).toBeNull();
    expect(hook.result.current.status).toBe('idle');
  });

  it('should stop every track on stop, cancel, error and unmount', async () => {
    // stop
    let hook = setup();
    await startRecording(hook);
    act(() => hook.result.current.stop());
    expect(media.tracks[0].stopped).toBe(true);

    // cancel: nothing is handed back
    hook = setup();
    await startRecording(hook);
    act(() => hook.result.current.cancel());
    expect(media.tracks[1].stopped).toBe(true);
    expect(hook.result.current.status).toBe('idle');
    expect(hook.onRecorded).not.toHaveBeenCalled();

    // recorder error
    hook = setup();
    await startRecording(hook);
    act(() => FakeRecorder.last().fail());
    expect(media.tracks[2].stopped).toBe(true);

    // unmount while recording
    hook = setup();
    await startRecording(hook);
    hook.unmount();
    expect(media.tracks[3].stopped).toBe(true);
    expect(FakeRecorder.last().state).toBe('inactive');
    expect(hook.onRecorded).not.toHaveBeenCalled();
  });

  it('should report mic-denied when permission is refused', async () => {
    media.getUserMedia.mockRejectedValueOnce(Object.assign(new Error('no'), { name: 'NotAllowedError' }));
    const hook = setup();

    await startRecording(hook);

    expect(hook.result.current.error).toBe('mic-denied');
    expect(hook.result.current.status).toBe('idle');
    expect(FakeRecorder.instances).toHaveLength(0);
  });

  it('should report mic-unsupported when MediaRecorder is missing', async () => {
    vi.stubGlobal('MediaRecorder', undefined);
    const hook = setup();

    await startRecording(hook);

    expect(hook.result.current.error).toBe('mic-unsupported');
    expect(media.getUserMedia).not.toHaveBeenCalled();
  });

  it('should report interrupted when the track ends while recording', async () => {
    const hook = setup();
    await startRecording(hook);

    act(() => media.tracks[0].end());

    expect(hook.result.current.error).toBe('interrupted');
    expect(hook.result.current.status).toBe('idle');
    expect(media.tracks[0].stopped).toBe(true);
    expect(hook.onRecorded).not.toHaveBeenCalled();

    // the timers are gone: no auto-stop later
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(hook.onRecorded).not.toHaveBeenCalled();
  });

  it('should report interrupted on a recorder error event', async () => {
    const hook = setup();
    await startRecording(hook);

    act(() => FakeRecorder.last().fail());

    expect(hook.result.current.error).toBe('interrupted');
    expect(hook.result.current.status).toBe('idle');
  });

  it('should ignore a second start while starting or recording', async () => {
    const hook = setup();

    await act(async () => {
      hook.result.current.start();
      hook.result.current.start();
    });
    await startRecording(hook);

    expect(media.getUserMedia).toHaveBeenCalledTimes(1);
    expect(FakeRecorder.instances).toHaveLength(1);
  });

  it('should release the microphone when cancelled while the permission prompt is open', async () => {
    let grant: (stream: unknown) => void = () => {};
    media.getUserMedia.mockImplementationOnce(() => new Promise((resolve) => { grant = resolve; }));
    const hook = setup();

    act(() => hook.result.current.start());
    expect(hook.result.current.status).toBe('starting');
    act(() => hook.result.current.cancel());
    const late = new FakeTrack();
    await act(async () => { grant({ getTracks: () => [late] }); });

    expect(late.stopped).toBe(true);
    expect(hook.result.current.status).toBe('idle');
    expect(FakeRecorder.instances).toHaveLength(0);
  });

  it('should clear a previous error on the next start', async () => {
    media.getUserMedia.mockRejectedValueOnce(Object.assign(new Error('no'), { name: 'NotAllowedError' }));
    const hook = setup();
    await startRecording(hook);
    expect(hook.result.current.error).toBe('mic-denied');

    await startRecording(hook);

    expect(hook.result.current.error).toBeNull();
    expect(hook.result.current.status).toBe('recording');
  });

  it('should report interrupted when the capture track is muted', async () => {
    const hook = setup();
    await startRecording(hook);

    act(() => media.tracks[0].mute());

    expect(hook.result.current.error).toBe('interrupted');
    expect(hook.result.current.status).toBe('idle');
    expect(media.tracks[0].stopped).toBe(true);
    expect(media.tracks[0].listenerCount()).toBe(0);
    expect(hook.onRecorded).not.toHaveBeenCalled();
  });

  describe('when the page is hidden', () => {
    const hide = () => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    afterEach(() => { Reflect.deleteProperty(document, 'visibilityState'); });

    it('should report interrupted and discard the audio while recording', async () => {
      const hook = setup();
      await startRecording(hook);

      act(() => hide());

      expect(hook.result.current.error).toBe('interrupted');
      expect(hook.result.current.status).toBe('idle');
      expect(media.tracks[0].stopped).toBe(true);
      expect(hook.onRecorded).not.toHaveBeenCalled();
    });

    it('should report interrupted while starting and release the late stream', async () => {
      let grant: (stream: unknown) => void = () => {};
      media.getUserMedia.mockImplementationOnce(() => new Promise((resolve) => { grant = resolve; }));
      const hook = setup();
      act(() => hook.result.current.start());

      act(() => hide());
      const late = new FakeTrack();
      await act(async () => { grant({ getTracks: () => [late] }); });

      expect(hook.result.current.error).toBe('interrupted');
      expect(hook.result.current.status).toBe('idle');
      expect(late.stopped).toBe(true);
      expect(FakeRecorder.instances).toHaveLength(0);
    });

    it('should keep interrupted when a permission refusal arrives after the page was hidden', async () => {
      let deny: (err: unknown) => void = () => {};
      media.getUserMedia.mockImplementationOnce(() => new Promise((_resolve, reject) => { deny = reject; }));
      const hook = setup();
      act(() => hook.result.current.start());

      act(() => hide());
      await act(async () => { deny(Object.assign(new Error('no'), { name: 'NotAllowedError' })); });

      expect(hook.result.current.error).toBe('interrupted');
    });

    it('should stop listening once the recording is over', async () => {
      const hook = setup();
      await startRecording(hook);
      act(() => hook.result.current.stop());

      act(() => hide());

      expect(hook.result.current.error).toBeNull();
    });
  });

  it('should pick the first supported recording type up front', async () => {
    FakeRecorder.supported = ['audio/mp4', 'audio/aac'];
    const hook = setup();

    await startRecording(hook);

    expect(FakeRecorder.last().options).toEqual({ mimeType: 'audio/mp4', audioBitsPerSecond: 32_000 });
  });

  it('should let the browser choose when isTypeSupported is missing', async () => {
    FakeRecorder.isTypeSupported = undefined;
    const hook = setup();

    await startRecording(hook);

    expect(hook.result.current.status).toBe('recording');
    // Gemini downsamples speech to 16 kb/s: a higher bitrate only makes the upload slower.
    expect(FakeRecorder.last().options).toEqual({ audioBitsPerSecond: 32_000 });
  });

  it('should report mic-unsupported before recording when no type is supported', async () => {
    FakeRecorder.supported = [];
    const hook = setup();

    await startRecording(hook);

    expect(hook.result.current.error).toBe('mic-unsupported');
    expect(hook.result.current.status).toBe('idle');
    expect(FakeRecorder.instances).toHaveLength(0);
    expect(media.getUserMedia).not.toHaveBeenCalled();
  });

  it('should end as interrupted when the recorder never confirms the stop', async () => {
    FakeRecorder.silentStop = true;
    const hook = setup();
    await startRecording(hook);

    act(() => hook.result.current.stop());
    expect(hook.result.current.status).toBe('recording');
    act(() => { vi.advanceTimersByTime(2_999); });
    expect(hook.result.current.status).toBe('recording');
    act(() => { vi.advanceTimersByTime(1); });

    expect(hook.result.current.status).toBe('idle');
    expect(hook.result.current.error).toBe('interrupted');
    expect(media.tracks[0].stopped).toBe(true);
    expect(hook.onRecorded).not.toHaveBeenCalled();
  });

  it('should stop the elapsed and limit timers at stop()', async () => {
    FakeRecorder.silentStop = true;
    const hook = setup();
    await startRecording(hook);
    act(() => { vi.advanceTimersByTime(1_000); });

    act(() => hook.result.current.stop());
    act(() => { vi.advanceTimersByTime(2_000); });

    expect(hook.result.current.elapsedMs).toBe(1_000);
  });

  it('should not fire the stop fallback after a normal stop', async () => {
    const hook = setup();
    await startRecording(hook);
    act(() => hook.result.current.stop());

    act(() => { vi.advanceTimersByTime(10_000); });

    expect(hook.result.current.error).toBeNull();
    expect(hook.onRecorded).toHaveBeenCalledTimes(1);
  });

  it('should cancel the start when stop is called while the permission prompt is open', async () => {
    let grant: (stream: unknown) => void = () => {};
    media.getUserMedia.mockImplementationOnce(() => new Promise((resolve) => { grant = resolve; }));
    const hook = setup();
    act(() => hook.result.current.start());

    act(() => hook.result.current.stop());
    const late = new FakeTrack();
    await act(async () => { grant({ getTracks: () => [late] }); });

    expect(late.stopped).toBe(true);
    expect(hook.result.current.status).toBe('idle');
    expect(hook.result.current.error).toBeNull();
    expect(FakeRecorder.instances).toHaveLength(0);
    expect(hook.onRecorded).not.toHaveBeenCalled();
  });

  it.each([
    ['the MediaRecorder constructor', () => { FakeRecorder.throwOnConstruct = true; }],
    ['MediaRecorder.start()', () => { FakeRecorder.throwOnStart = true; }],
  ])('should report an error and release the microphone when %s throws', async (_name, arrange) => {
    arrange();
    const hook = setup();

    await startRecording(hook);

    expect(hook.result.current.error).toBe('mic-unsupported');
    expect(hook.result.current.status).toBe('idle');
    expect(media.tracks.every((t) => t.stopped)).toBe(true);
    expect(media.tracks[0].listenerCount()).toBe(0);
  });
});
