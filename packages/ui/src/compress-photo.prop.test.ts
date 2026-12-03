import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { PHOTO_MAX_BYTES, conforms, photoByteLength } from '@lantern-kit/core';
import type { CollectionSpec } from '@lantern-kit/core';
import { compressPhoto, type PhotoEncoder } from './compress-photo.js';

const collection: CollectionSpec = {
  name: 'things',
  fields: [{ name: 'pic', type: 'photo', label: 'Pic', required: true }],
};

type Outcome =
  | { kind: 'ok'; bytes: number }
  | { kind: 'big' }
  | { kind: 'malformed' }
  | { kind: 'throw' };

const outcome: fc.Arbitrary<Outcome> = fc.oneof(
  fc.integer({ min: 1, max: 100_000 }).map((k): Outcome => ({ kind: 'ok', bytes: k * 3 })),
  fc.constant<Outcome>({ kind: 'big' }),
  fc.constant<Outcome>({ kind: 'malformed' }),
  fc.constant<Outcome>({ kind: 'throw' }),
);

const render = (o: Outcome): string => {
  switch (o.kind) {
    case 'ok':
      return `data:image/jpeg;base64,${'A'.repeat((o.bytes / 3) * 4)}`;
    case 'big':
      return `data:image/jpeg;base64,${'A'.repeat(((PHOTO_MAX_BYTES + 3) / 3) * 4)}`;
    case 'malformed':
      return 'garbage';
    case 'throw':
      throw new Error('encoder failed');
  }
};

describe('compressPhoto properties', () => {
  // Feature: ui-library, Property P-UI3: Photo budget
  it('P-UI3: at most 8 calls; result fits and conforms, or is a typed error', async () => {
    // **Validates: Requirements 9.3, 9.4, 9.5, 9.7, 15.5**
    await fc.assert(
      fc.asyncProperty(fc.array(outcome, { minLength: 0, maxLength: 12 }), async (script) => {
        let calls = 0;
        const encoder: PhotoEncoder = async () => {
          const o = script[calls] ?? ({ kind: 'big' } as Outcome);
          calls += 1;
          return render(o);
        };
        const res = await compressPhoto(new Blob(['x']), encoder);
        expect(calls).toBeLessThanOrEqual(8);
        if (res.ok) {
          const bytes = photoByteLength(res.dataUrl);
          expect(bytes).not.toBeNull();
          expect(bytes!).toBeLessThanOrEqual(PHOTO_MAX_BYTES);
          expect(conforms(collection, { pic: res.dataUrl }).ok).toBe(true);
        } else {
          expect(['photo-too-large', 'photo-encode-failed']).toContain(res.error);
        }
      }),
      { numRuns: 300, seed: 424242 },
    );
  });
});
