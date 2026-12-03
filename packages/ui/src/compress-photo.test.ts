import { describe, expect, it } from 'vitest';
import { PHOTO_MAX_BYTES } from '@lantern-kit/core';
import { compressPhoto, type PhotoEncoder } from './compress-photo.js';

const urlOfBytes = (n: number): string => {
  // 3 bytes per 4 base64 chars; n multiple of 3 gives exact length.
  return `data:image/jpeg;base64,${'A'.repeat((n / 3) * 4)}`;
};
const small = urlOfBytes(300);
const big = urlOfBytes(PHOTO_MAX_BYTES + 3);
const blob = new Blob(['x']);

function counting(fn: (call: number) => string | Promise<string>) {
  const calls: Array<[number, number]> = [];
  const enc: PhotoEncoder = async (_f, d, q) => {
    calls.push([d, q]);
    return fn(calls.length);
  };
  return { enc, calls };
}

describe('compressPhoto', () => {
  it('succeeds on the first step when it fits', async () => {
    const { enc, calls } = counting(() => small);
    expect(await compressPhoto(blob, enc)).toEqual({ ok: true, dataUrl: small });
    expect(calls).toEqual([[1600, 0.8]]);
  });

  it('uses a later step when earlier ones are oversized', async () => {
    const { enc, calls } = counting((n) => (n < 4 ? big : small));
    expect(await compressPhoto(blob, enc)).toEqual({ ok: true, dataUrl: small });
    expect(calls).toHaveLength(4);
  });

  it('returns photo-too-large when every step is oversized, with 8 calls', async () => {
    const { enc, calls } = counting(() => big);
    expect(await compressPhoto(blob, enc)).toEqual({ ok: false, error: 'photo-too-large' });
    expect(calls).toHaveLength(8);
    for (let i = 1; i < 8; i++) {
      expect(calls[i]![0]).toBeLessThan(calls[i - 1]![0]);
      expect(calls[i]![1]).toBeLessThan(calls[i - 1]![1]);
    }
  });

  it('returns photo-encode-failed when the encoder always throws', async () => {
    const { enc, calls } = counting(() => {
      throw new Error('boom');
    });
    expect(await compressPhoto(blob, enc)).toEqual({ ok: false, error: 'photo-encode-failed' });
    expect(calls).toHaveLength(8);
  });

  it('returns photo-encode-failed for malformed output', async () => {
    const { enc } = counting(() => 'not a data url');
    expect(await compressPhoto(blob, enc)).toEqual({ ok: false, error: 'photo-encode-failed' });
  });

  it('continues past one failing step to a fitting step', async () => {
    const { enc, calls } = counting((n) => {
      if (n === 1) throw new Error('boom');
      return small;
    });
    expect(await compressPhoto(blob, enc)).toEqual({ ok: true, dataUrl: small });
    expect(calls).toHaveLength(2);
  });
});
