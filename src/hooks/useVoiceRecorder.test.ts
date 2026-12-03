import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useVoiceRecorder } from './useVoiceRecorder';
import { FakeRecorder, installFakeMedia, type FakeMedia } from './voice-test-doubles';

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
    vi.unstubAllGlobals();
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

    act(() => { vi.advanceTimersByTime(1_000); });

    expect(hook.result.current.elapsedMs).toBe(1_000);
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
    const late = new (await import('./voice-test-doubles')).FakeTrack();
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
});
