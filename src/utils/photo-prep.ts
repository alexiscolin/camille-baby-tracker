import { PhotoUnreadableError } from './voice-meal-errors';

/** Photos one analysis takes: enough for three products front and back. */
export const MAX_PHOTOS = 6;
/** Longest side sent: an ingredient list photographed whole stays legible. */
export const PHOTO_MAX_SIDE = 1600;
export const PHOTO_JPEG_QUALITY = 0.85;

/** The size to draw at: the longest side brought down to `maxSide`, never up, ratio kept. */
export function fitWithin(width: number, height: number, maxSide = PHOTO_MAX_SIDE): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Decoded by an <img>, which orients the photo from its metadata as the parent saw it. */
function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image decode failed'));
    img.src = url;
  });
}

function toJpeg(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', PHOTO_JPEG_QUALITY));
}

/**
 * One picked photo as sent: JPEG, longest side at most PHOTO_MAX_SIDE. A canvas export carries
 * no metadata, so the location a phone writes into its photos never leaves the device. HEIC
 * comes out as JPEG where the browser can decode it (AI Logic takes PNG, JPEG and WebP only).
 * Rejects with PhotoUnreadableError(photo) on any failure.
 */
export async function preparePhoto(file: Blob, photo: number): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    if (!img.naturalWidth || !img.naturalHeight) throw new Error('Image has no size');
    const size = fitWithin(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No 2D canvas');
    // A 4032 px photo shrinks 2.5×: the default (low) smoothing blurs small label text into noise.
    context.imageSmoothingQuality = 'high';
    context.drawImage(img, 0, 0, size.width, size.height);
    const jpeg = await toJpeg(canvas);
    if (!jpeg) throw new Error('JPEG encoding failed');
    return jpeg;
  } catch (err) {
    throw new PhotoUnreadableError(photo, err);
  } finally {
    URL.revokeObjectURL(url);
  }
}
