/**
 * F1: two offline devices converge with valid photos.
 * Two devices create and edit observations (including photo replacement)
 * without exchanging anything; after one exchange both hold the same ids and
 * identical values, every created observation appears exactly once, and every
 * photo is valid. Fictional data only.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  PHOTO_MAX_BYTES,
  photoByteLength,
  type RecordValues,
} from '@lantern-kit/core';

import { observationSchema } from './lantern.schema.js';
import { createTwoDevices } from './test/two-device-helper.js';

const COLLECTION = 'observations';
const CATEGORIES = ['wildlife', 'plant', 'water', 'damage', 'other'] as const;
const TITLES = [
  'Heron near the old weir',
  'Moss on the lantern post',
  'Cracked footbridge rail',
  'Fox tracks by the orchard',
];

function toBase64(bytes: number[]): string {
  return btoa(String.fromCharCode(...bytes));
}

const photoArb: fc.Arbitrary<string> = fc
  .array(fc.integer({ min: 0, max: 255 }), { minLength: 1, maxLength: 64 })
  .map((bytes) => `data:image/jpeg;base64,${toBase64(bytes)}`);

const geoArb = fc.record({
  lat: fc.double({ min: -90, max: 90, noNaN: true, noDefaultInfinity: true }),
  lng: fc.double({ min: -180, max: 180, noNaN: true, noDefaultInfinity: true }),
});

const dateArb = fc
  .integer({ min: 0, max: 3650 })
  .map((d) => new Date(Date.UTC(2031, 0, 1) + d * 86_400_000).toISOString());

const countArb = fc.integer({ min: 0, max: 50 });
const titleArb = fc.constantFrom(...TITLES);
const categoryArb = fc.constantFrom(...CATEGORIES);

const createValuesArb: fc.Arbitrary<RecordValues> = fc
  .record(
    {
      title: titleArb,
      category: categoryArb,
      location: geoArb,
      photo: photoArb,
      observedOn: dateArb,
      count: countArb,
    },
    { requiredKeys: ['title', 'category'] },
  )
  .map((v) => v as unknown as RecordValues);

const editArb: fc.Arbitrary<RecordValues> = fc.oneof(
  titleArb.map((title) => ({ title })),
  categoryArb.map((category) => ({ category })),
  fc.constantFrom('', 'Seen at dusk', 'Water level low').map((notes) => ({ notes })),
  geoArb.map((location) => ({ location })),
  photoArb.map((photo) => ({ photo })),
  dateArb.map((observedOn) => ({ observedOn })),
  countArb.map((count) => ({ count })),
) as fc.Arbitrary<RecordValues>;

type Step =
  | { device: 0 | 1; kind: 'create'; values: RecordValues }
  | { device: 0 | 1; kind: 'edit'; pick: number; values: RecordValues };

const stepArb: fc.Arbitrary<Step> = fc.oneof(
  fc.record({
    device: fc.constantFrom<0 | 1>(0, 1),
    kind: fc.constant('create' as const),
    values: createValuesArb,
  }),
  fc.record({
    device: fc.constantFrom<0 | 1>(0, 1),
    kind: fc.constant('edit' as const),
    pick: fc.nat({ max: 1000 }),
    values: editArb,
  }),
);

describe('F1: two offline devices converge with valid photos', () => {
  // Feature: field-survey, Property 1: Two offline devices converge with valid photos
  // **Validates: Requirements 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7, 11.11**
  it('converges to identical observations with valid photos', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(createValuesArb, { maxLength: 3 }),
        fc.array(stepArb, { minLength: 1, maxLength: 12 }),
        fc.integer({ min: 0, max: 0x7fffffff }),
        async (seedValues, steps, seed) => {
          const dev = await createTwoDevices({
            schema: observationSchema,
            displayNames: ['Caspar Spectre', 'Mirabel Thorn'],
            seed,
          });
          try {
            const stores = [dev.a, dev.b] as const;
            const expectedIds = new Set<string>();

            for (const values of seedValues) {
              const r = dev.a.create(COLLECTION, values);
              if ('kind' in r) throw new Error(`seed create failed: ${r.kind}`);
              expectedIds.add(r.id);
            }
            if (seedValues.length > 0) dev.exchange();

            for (const step of steps) {
              const store = stores[step.device];
              if (step.kind === 'create') {
                const r = store.create(COLLECTION, step.values);
                if ('kind' in r) throw new Error(`create failed: ${r.kind}`);
                expectedIds.add(r.id);
              } else {
                const held = store.list(COLLECTION);
                if (held.length === 0) continue;
                const target = held[step.pick % held.length]!;
                const r = store.update(COLLECTION, target.id, step.values);
                if ('kind' in r) throw new Error(`edit failed: ${r.kind}`);
              }
            }

            dev.exchange();

            const listA = dev.a.list(COLLECTION);
            const listB = dev.b.list(COLLECTION);
            const idsA = listA.map((r) => r.id).sort();
            const idsB = listB.map((r) => r.id).sort();

            // Same ids, each exactly once, covering every created observation.
            expect(new Set(idsA).size).toBe(idsA.length);
            expect(new Set(idsB).size).toBe(idsB.length);
            expect(idsA).toEqual(idsB);
            expect(idsA).toEqual([...expectedIds].sort());

            for (const ra of listA) {
              const rb = dev.b.get(COLLECTION, ra.id)!;
              const va = ra.values as Record<string, unknown>;
              const vb = rb.values as Record<string, unknown>;
              for (const field of observationSchema.collections[0]!.fields) {
                expect(vb[field.name]).toEqual(va[field.name]);
              }
              for (const v of [va, vb]) {
                const photo = v['photo'];
                if (photo !== undefined && photo !== null) {
                  const bytes = photoByteLength(photo as string);
                  expect(bytes).not.toBeNull();
                  expect(bytes!).toBeLessThanOrEqual(PHOTO_MAX_BYTES);
                }
              }
            }
          } finally {
            await dev.close();
          }
        },
      ),
      { numRuns: 200, seed: 20311031 },
    );
  }, 120_000);
});
