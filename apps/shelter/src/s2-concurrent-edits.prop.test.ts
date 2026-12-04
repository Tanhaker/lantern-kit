/**
 * S2: concurrent edits keep history and converge.
 * Two devices edit the same guest while apart; after one exchange both hold
 * identical values, every written value is in the history, and merged fields
 * are flagged exactly where different values were written.
 * Fictional data only.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { RecordValues } from '@lantern-kit/core';

import { guestSchema } from './lantern.schema.js';
import { createTwoDevices } from './test/two-device-helper.js';

type GuestEdit = Record<string, unknown>;

const GUEST_FIELDS = [
  'fullName',
  'householdSize',
  'bed',
  'needs',
  'arrivedOn',
  'status',
  'notes',
] as const;

const INITIAL: RecordValues = {
  fullName: 'Wren Hollow',
  householdSize: 4,
  bed: 'B-10',
  needs: ['insulin'],
  arrivedOn: '2031-10-31',
  status: 'checked-in',
  notes: 'Prefers the quiet corner',
} as RecordValues;

// Small value pools per field, each value valid for its field, so equal
// values on both devices are common and overlapping fields are frequent.
const valueArbs: Record<(typeof GUEST_FIELDS)[number], fc.Arbitrary<unknown>> = {
  fullName: fc.constantFrom('Wren Hollow', 'Caspar Spectre', 'Mirabel Thorn'),
  householdSize: fc.constantFrom(1, 2, 3, 5),
  bed: fc.constantFrom('B-12', 'B-14', 'C-03'),
  needs: fc.constantFrom(
    [] as string[],
    ['insulin'],
    ['pet'],
    ['oxygen', 'dietary'],
    ['wheelchair', 'infant formula'],
  ),
  arrivedOn: fc.constantFrom('2031-10-30', '2031-10-31', '2031-11-01'),
  status: fc.constantFrom('checked-in', 'moved', 'departed'),
  notes: fc.constantFrom('', 'Needs a lower bunk', 'Arrived with a lantern'),
};

const editArb: fc.Arbitrary<GuestEdit> = fc
  .record(valueArbs, { requiredKeys: [] })
  .filter((e) => Object.keys(e).length > 0) as fc.Arbitrary<GuestEdit>;

function same(x: unknown, y: unknown): boolean {
  return JSON.stringify(x) === JSON.stringify(y);
}

describe('S2: concurrent edits keep history and converge', () => {
  // Feature: shelter-checkin, Property 2: Concurrent edits keep history and converge
  // **Validates: Requirements 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7**
  it('converges, keeps every written value in history, and flags conflicts', async () => {
    await fc.assert(
      fc.asyncProperty(
        editArb,
        editArb,
        fc.integer({ min: 0, max: 0x7fffffff }),
        async (editA, editB, seed) => {
          const dev = await createTwoDevices({
            schema: guestSchema,
            displayNames: ['Caspar Spectre', 'Mirabel Thorn'],
            seed,
          });
          try {
            const created = dev.a.create('guests', INITIAL);
            if ('kind' in created) throw new Error(created.message);
            const id = created.id;
            dev.exchange();
            expect(dev.b.get('guests', id)).not.toBeNull();

            const ra = dev.a.update('guests', id, editA as RecordValues);
            if ('kind' in ra) throw new Error(`edit A failed: ${ra.kind}`);
            const rb = dev.b.update('guests', id, editB as RecordValues);
            if ('kind' in rb) throw new Error(`edit B failed: ${rb.kind}`);
            dev.exchange();

            const va = dev.a.get('guests', id)!.values as Record<string, unknown>;
            const vb = dev.b.get('guests', id)!.values as Record<string, unknown>;
            const mergedA = dev.a.getMergedFields('guests', id);
            const mergedB = dev.b.getMergedFields('guests', id);
            const histA = dev.a.getHistory('guests', id);
            const histB = dev.b.getHistory('guests', id);

            for (const field of GUEST_FIELDS) {
              // Identical values on both devices.
              expect(vb[field]).toEqual(va[field]);

              const inA = field in editA;
              const inB = field in editB;
              const written = [
                ...(inA ? [editA[field]] : []),
                ...(inB ? [editB[field]] : []),
              ];

              // Every written value is a newValue in the history on both.
              for (const value of written) {
                for (const hist of [histA, histB]) {
                  expect(
                    hist.some((e) => e.field === field && same(e.newValue, value)),
                  ).toBe(true);
                }
              }

              if (inA && inB) {
                if (!same(editA[field], editB[field])) {
                  expect(mergedA).toContain(field);
                  expect(mergedB).toContain(field);
                  // The shown value is one of the two written values.
                  expect(written.some((w) => same(w, va[field]))).toBe(true);
                } else {
                  expect(va[field]).toEqual(editA[field]);
                }
              } else if (inA || inB) {
                const only = inA ? editA[field] : editB[field];
                expect(va[field]).toEqual(only);
                expect(vb[field]).toEqual(only);
                expect(mergedA).not.toContain(field);
                expect(mergedB).not.toContain(field);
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
