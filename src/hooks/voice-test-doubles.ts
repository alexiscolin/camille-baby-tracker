// Test-only doubles: jsdom has no MediaRecorder or getUserMedia.
import { vi } from 'vitest';

export class FakeTrack {
  stopped = false;
  private endedListeners = new Set<() => void>();
  stop() { this.stopped = true; }
  addEventListener(type: string, listener: () => void) { if (type === 'ended') this.endedListeners.add(listener); }
  removeEventListener(type: string, listener: () => void) { if (type === 'ended') this.endedListeners.delete(listener); }
  /** Simulates the system taking the microphone away (call, backgrounding). */
  end() { this.endedListeners.forEach((l) => l()); }
}

export class FakeRecorder {
  static instances: FakeRecorder[] = [];
  static last(): FakeRecorder { return FakeRecorder.instances[FakeRecorder.instances.length - 1]; }

  mimeType = 'audio/webm;codecs=opus';
  state: 'inactive' | 'recording' = 'inactive';
  data: Blob[] = [new Blob(['audio'])];
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;

  stream: unknown;
  constructor(stream: unknown) { this.stream = stream; FakeRecorder.instances.push(this); }
  start() { this.state = 'recording'; }
  stop() {
    if (this.state === 'inactive') return;
    this.state = 'inactive';
    this.data.forEach((data) => this.ondataavailable?.({ data }));
    this.onstop?.();
  }
  /** Simulates a MediaRecorder `error` event. */
  fail() { this.onerror?.(); }
}

export interface FakeMedia {
  tracks: FakeTrack[];
  getUserMedia: ReturnType<typeof vi.fn>;
}

/** Installs fake MediaRecorder and getUserMedia; call `vi.unstubAllGlobals()` to undo. */
export function installFakeMedia(): FakeMedia {
  FakeRecorder.instances = [];
  const tracks: FakeTrack[] = [];
  const getUserMedia = vi.fn(async () => {
    const track = new FakeTrack();
    tracks.push(track);
    return { getTracks: () => [track] };
  });
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
  return { tracks, getUserMedia };
}
