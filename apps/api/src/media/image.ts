import sharp from 'sharp';
import { badRequest } from '../common/errors';

/** Output sizes (longest side, pixels) for product and store photos (§16.15). */
export const SIZES = { thumb: 200, medium: 600, large: 1200 } as const; // not-a-rule: image rendition sizes
const QUALITY = 78; // not-a-rule: WebP quality, tuned for weak data (§12.1)
const MIN_SIDE = 200; // not-a-rule: smallest usable photo
const MAX_PIXELS = 40_000_000; // not-a-rule: decompression-bomb guard
const ACCEPTED = new Set(['jpeg', 'png', 'webp', 'heif', 'avif']);

export interface Renditions {
  thumb: Buffer;
  medium: Buffer;
  large: Buffer;
  width: number;
  height: number;
}

/**
 * Validates and resizes an uploaded photo. The real format is read from the
 * file itself (not the declared type); EXIF data, including GPS, is dropped;
 * the result is WebP in three sizes.
 */
export async function processPhoto(input: Buffer, maxBytes: number): Promise<Renditions> {
  if (input.length === 0) throw badRequest('PHOTO_INVALID');
  if (input.length > maxBytes) throw badRequest('PHOTO_TOO_LARGE', { maxBytes });
  let meta: sharp.Metadata;
  try {
    meta = await sharp(input, { limitInputPixels: MAX_PIXELS }).metadata();
  } catch {
    throw badRequest('PHOTO_INVALID');
  }
  if (!meta.format || !ACCEPTED.has(meta.format) || !meta.width || !meta.height) throw badRequest('PHOTO_INVALID');
  if (Math.min(meta.width, meta.height) < MIN_SIDE) throw badRequest('PHOTO_TOO_SMALL', { minSide: MIN_SIDE });
  const base = () => sharp(input, { limitInputPixels: MAX_PIXELS }).rotate(); // apply EXIF orientation, then metadata is not copied
  const render = (side: number) => base().resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true }).webp({ quality: QUALITY }).toBuffer({ resolveWithObject: true });
  try {
    const [thumb, medium, large] = await Promise.all([render(SIZES.thumb), render(SIZES.medium), render(SIZES.large)]);
    return { thumb: thumb.data, medium: medium.data, large: large.data, width: large.info.width, height: large.info.height };
  } catch {
    throw badRequest('PHOTO_INVALID');
  }
}
