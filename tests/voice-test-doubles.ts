// Test-only doubles: jsdom has no MediaRecorder or getUserMedia.
import { vi } from 'vitest';

type TrackEvent = 'ended' | 'mute';

export class FakeTrack {
  stopped = false;
  private listeners: Record<TrackEvent, Set<() => void>> = { ended: new Set(), mute: new Set() };
  stop() { this.stopped = true; }
  addEventListener(type: TrackEvent, listener: () => void) { this.listeners[type].add(listener); }
  removeEventListener(type: TrackEvent, listener: () => void) { this.listeners[type].delete(listener); }
  listenerCount() { return this.listeners.ended.size + this.listeners.mute.size; }
  /** Simulates the system taking the microphone away (call, backgrounding). */
  end() { this.listeners.ended.forEach((l) => l()); }
  /** Simulates the capture track being muted by the system (e.g. an incoming call). */
  mute() { this.listeners.mute.forEach((l) => l()); }
}

const ALL_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/aac'];

export class FakeRecorder {
  static instances: FakeRecorder[] = [];
  static supported: string[] = ALL_TYPES;
  static throwOnConstruct = false;
  static throwOnStart = false;
  /** When true, stop() never fires the `stop` event (a stuck recorder). */
  static silentStop = false;
  static isTypeSupported: ((type: string) => boolean) | undefined =
    (type) => FakeRecorder.supported.includes(type);
  static last(): FakeRecorder { return FakeRecorder.instances[FakeRecorder.instances.length - 1]; }

  mimeType: string;
  state: 'inactive' | 'recording' = 'inactive';
  data: Blob[] = [new Blob(['audio'])];
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  stream: unknown;
  options: { mimeType?: string; audioBitsPerSecond?: number } | undefined;

  constructor(stream: unknown, options?: { mimeType?: string; audioBitsPerSecond?: number }) {
    if (FakeRecorder.throwOnConstruct) throw new Error('cannot construct');
    this.stream = stream;
    this.options = options;
    this.mimeType = options?.mimeType ?? 'audio/webm;codecs=opus';
    FakeRecorder.instances.push(this);
  }
  start() {
    if (FakeRecorder.throwOnStart) throw new Error('cannot start');
    this.state = 'recording';
  }
  stop() {
    if (this.state === 'inactive') return;
    this.state = 'inactive';
    if (FakeRecorder.silentStop) return;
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

/** Installs fake MediaRecorder and getUserMedia. Call `uninstallFakeMedia()` in afterEach. */
export function installFakeMedia(): FakeMedia {
  FakeRecorder.instances = [];
  FakeRecorder.supported = ALL_TYPES;
  FakeRecorder.throwOnConstruct = false;
  FakeRecorder.throwOnStart = false;
  FakeRecorder.silentStop = false;
  FakeRecorder.isTypeSupported = (type) => FakeRecorder.supported.includes(type);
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

export function uninstallFakeMedia() {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'mediaDevices');
}
