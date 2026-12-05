import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fitWithin, MAX_PHOTOS, PHOTO_JPEG_QUALITY, PHOTO_MAX_SIDE, preparePhoto } from './photo-prep';
import { PhotoUnreadableError } from './voice-meal-errors';

describe('fitWithin', () => {
  it('should shrink the longest side to the limit, keeping the ratio', () => {
    expect(fitWithin(4032, 3024)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(3024, 4032)).toEqual({ width: 1200, height: 1600 });
    expect(fitWithin(5000, 5000, 1000)).toEqual({ width: 1000, height: 1000 });
  });

  it('should never upscale', () => {
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
  });

  it('should keep at least one pixel on the short side', () => {
    expect(fitWithin(16000, 1).height).toBeGreaterThanOrEqual(1);
  });

  it('should use the documented limits', () => {
    expect(MAX_PHOTOS).toBe(6);
    expect(PHOTO_MAX_SIDE).toBe(1600);
    expect(PHOTO_JPEG_QUALITY).toBe(0.85);
  });
});

describe('preparePhoto', () => {
  /** What the stubbed <img> does when its src is set. */
  let imageBehaviour: { load: boolean; width: number; height: number };
  let toBlobResult: Blob | null;
  let drawn: { width: number; height: number } | null;
  let toBlobArgs: unknown[];
  /** The smoothing quality in force when the photo was drawn. */
  let smoothing: string | null;

  class FakeImage {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    naturalWidth = 0;
    naturalHeight = 0;
    set src(_url: string) {
      queueMicrotask(() => {
        if (!imageBehaviour.load) return this.onerror?.();
        this.naturalWidth = imageBehaviour.width;
        this.naturalHeight = imageBehaviour.height;
        this.onload?.();
      });
    }
  }

  beforeEach(() => {
    imageBehaviour = { load: true, width: 4032, height: 3024 };
    toBlobResult = new Blob(['jpeg'], { type: 'image/jpeg' });
    drawn = null;
    toBlobArgs = [];
    smoothing = null;
    vi.stubGlobal('Image', FakeImage);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:photo');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      const context = {
        imageSmoothingQuality: 'low',
        drawImage: () => { drawn = { width: this.width, height: this.height }; smoothing = context.imageSmoothingQuality; },
      };
      return context as unknown as CanvasRenderingContext2D;
    } as unknown as HTMLCanvasElement['getContext']);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback: BlobCallback, ...args: unknown[]) => {
      toBlobArgs = args;
      callback(toBlobResult);
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('should draw into a canvas of the fitted size and return a JPEG', async () => {
    const out = await preparePhoto(new Blob(['raw']), 1);
    expect(drawn).toEqual({ width: 1600, height: 1200 });
    expect(toBlobArgs).toEqual(['image/jpeg', 0.85]);
    expect(out.type).toBe('image/jpeg');
  });

  it('should shrink with high-quality smoothing, so small label text stays readable', async () => {
    await preparePhoto(new Blob(['raw']), 1);
    expect(smoothing).toBe('high');
  });

  it('should revoke the object URL, on success and on failure', async () => {
    await preparePhoto(new Blob(['raw']), 1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:photo');
    vi.mocked(URL.revokeObjectURL).mockClear();
    imageBehaviour.load = false;
    await expect(preparePhoto(new Blob(['raw']), 1)).rejects.toThrow(PhotoUnreadableError);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:photo');
  });

  it('should reject with the photo number when the image cannot be decoded', async () => {
    imageBehaviour.load = false;
    await expect(preparePhoto(new Blob(['raw']), 2)).rejects.toMatchObject({ name: 'PhotoUnreadableError', photo: 2 });
  });

  it('should reject when the canvas yields no JPEG', async () => {
    toBlobResult = null;
    await expect(preparePhoto(new Blob(['raw']), 3)).rejects.toMatchObject({ photo: 3 });
  });

  it('should reject an image without a size', async () => {
    imageBehaviour = { load: true, width: 0, height: 0 };
    await expect(preparePhoto(new Blob(['raw']), 4)).rejects.toMatchObject({ photo: 4 });
  });
});
