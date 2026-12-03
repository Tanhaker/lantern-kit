import { PHOTO_MAX_BYTES, photoByteLength } from '@lantern-kit/core';

export type PhotoEncoder = (file: Blob, maxDimension: number, quality: number) => Promise<string>;

export type CompressResult =
  | { ok: true; dataUrl: string }
  | { ok: false; error: 'photo-too-large' | 'photo-encode-failed' };

/** Fixed, decreasing (maxDimension, quality) steps; at most 8 encoder calls. */
const STEPS: ReadonlyArray<readonly [number, number]> = [
  [1600, 0.8],
  [1200, 0.75],
  [1000, 0.7],
  [800, 0.65],
  [640, 0.6],
  [512, 0.55],
  [384, 0.5],
  [256, 0.4],
];

export async function compressPhoto(file: Blob, encoder: PhotoEncoder): Promise<CompressResult> {
  let sawOversized = false;
  for (const [maxDimension, quality] of STEPS) {
    let out: string;
    try {
      out = await encoder(file, maxDimension, quality);
    } catch {
      continue;
    }
    const bytes = typeof out === 'string' ? photoByteLength(out) : null;
    if (bytes === null) continue;
    if (bytes <= PHOTO_MAX_BYTES) return { ok: true, dataUrl: out };
    sawOversized = true;
  }
  return { ok: false, error: sawOversized ? 'photo-too-large' : 'photo-encode-failed' };
}
