/**
 * S1: no lost check-ins. Fictional data only.
 */

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { RecordData, RecordValues } from '@lantern-kit/core';

import { guestSchema } from './lantern.schema.js';
import { createTwoDevices, type TwoDevices } from './test/two-device-helper.js';

const NAMES = [
  'Wren Hollow',
  'Caspar Spectre',
  'Odette Thistledown',
  'Moira Boglarka',
  'Ferris Quillon',
];
const STATUSES = ['checked-in', 'moved', 'departed'] as const;
const NEEDS = ['insulin', 'wheelchair', 'infant formula', 'oxygen', 'pet', 'dietary'];

type Side = 'a' | 'b';

type Op =
  | { kind: 'checkIn'; side: Side; fullName: string; status: (typeof STATUSES)[number] }
  | { kind: 'edit'; side: Side; pick: number; values: RecordValues };

const sideArb = fc.constantFrom<Side>('a', 'b');
const nameArb = fc.constantFrom(...NAMES);
const statusArb = fc.constantFrom(...STATUSES);

const editValuesArb: fc.Arbitrary<RecordValues> = fc.oneof(
  fc.constantFrom('B-1', 'B-12', 'B-14', 'C-3').map((bed) => ({ bed })),
  fc.constantFrom('Quiet corner.', 'Arrived late.', '').map((notes) => ({ notes })),
  fc.integer({ min: 1, max: 12 }).map((householdSize) => ({ householdSize })),
  statusArb.map((status) => ({ status })),
  fc.subarray(NEEDS).map((needs) => ({ needs })),
);

const opArb: fc.Arbitrary<Op> = fc.oneof(
  fc.record({
    kind: fc.constant('checkIn' as const),
    side: sideArb,
    fullName: nameArb,
    status: statusArb,
  }),
  fc.record({
    kind: fc.constant('edit' as const),
    side: sideArb,
    pick: fc.nat(1000),
    values: editValuesArb,
  }),
);

const programmeArb = fc.record({
  seedGuests: fc.array(nameArb, { maxLength: 3 }),
  ops: fc.array(opArb, { maxLength: 20 }),
  exchangeSeed: fc.integer({ min: 0, max: 0xffffffff }),
});

function ids(d: TwoDevices, side: Side): string[] {
  return d[side]
    .list('guests')
    .map((r) => r.id)
    .sort();
}

function ok(r: RecordData | { kind: string }): RecordData {
  if ('kind' in r) throw new Error(`write rejected: ${r.kind}`);
  return r;
}

describe('S1: no lost check-ins', () => {
  // Feature: shelter-checkin, Property 1: No lost check-ins
  it('both devices keep every created guest exactly once with equal history counts', async () => {
    await fc.assert(
      fc.asyncProperty(programmeArb, async ({ seedGuests, ops, exchangeSeed }) => {
        const d = await createTwoDevices({
          schema: guestSchema,
          displayNames: ['Moira Boglarka', 'Caspar Spectre'],
          seed: exchangeSeed,
        });
        try {
          const created = new Set<string>();
          for (const fullName of seedGuests) {
            created.add(
              ok(d.a.create('guests', { fullName, status: 'checked-in' })).id,
            );
          }
          d.exchange();

          for (const op of ops) {
            const store = d[op.side];
            if (op.kind === 'checkIn') {
              const rec = ok(
                store.create('guests', { fullName: op.fullName, status: op.status }),
              );
              expect(created.has(rec.id)).toBe(false);
              created.add(rec.id);
            } else {
              const held = store.list('guests');
              if (held.length === 0) continue;
              const target = held[op.pick % held.length]!;
              ok(store.update('guests', target.id, op.values));
            }
          }

          d.exchange();

          const idsA = ids(d, 'a');
          const idsB = ids(d, 'b');
          expect(idsA).toEqual(idsB);
          expect(new Set(idsA).size).toBe(idsA.length);
          expect(idsA).toHaveLength(created.size);
          for (const id of created) {
            expect(idsA.filter((x) => x === id)).toHaveLength(1);
            expect(idsB.filter((x) => x === id)).toHaveLength(1);
            expect(d.a.getHistory('guests', id).length).toBe(
              d.b.getHistory('guests', id).length,
            );
          }
        } finally {
          await d.close();
        }
      }),
      { numRuns: 200, seed: 20240901 },
    );
  }, 60_000);
});
