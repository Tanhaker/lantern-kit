/**
 * Property-based tests for concurrent edits, driven by the multi-replica
 * harness delivery scheduler (reordering, duplication, partition-then-heal).
 *
 * **Property 4: Concurrent-different-fields** — two replicas concurrently
 * edit different fields of one record; after exchange both new values
 * survive in the merged record on every replica.
 *
 * **Validates: Requirements 3.8**
 *
 * **Property 5: Concurrent-same-field (derived merged flag)** — two replicas
 * concurrently edit the same field; after exchange every replica resolves to
 * the same winning value; the derived merged flag is computed identically on
 * every replica from history alone; the losing value is retained as a
 * History_Entry on every replica; and the flag clears on every replica after
 * any later edit or restore to that field.
 *
 * **Validates: Requirements 3.3, 3.4, 3.5, 3.9**
 *
 * Covers Req 7.3 (property-based tests for merge behavior). All fixture data
 * is fictional.
 */

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { fieldValuesEqual } from './history.js';
import {
  HARNESS_COLLECTION,
  TestHarness,
  type HarnessUpdateField,
} from './test/harness.js';
import type { FieldValue, HistoryEntry } from './types.js';

// ---------------------------------------------------------------------------
// Fictional value pools
// ---------------------------------------------------------------------------

const FIELDS: readonly HarnessUpdateField[] = [
  'cotLabel',
  'notes',
  'arrivalDelay',
] as const;

const COT_POOL = ['fen', 'hollow', 'ridge'] as const;
const NOTE_POOL = [
  'checked in at Whispering Fen Shelter',
  'arrived with a paper lantern',
  'asked about the fen ferry',
  'keeps a candle by the cot',
  'transferred from Gloaming Hollow Depot',
  'waiting on the Ridge-of-Lanterns shuttle',
] as const;
const GUEST_POOL = [
  'Percival Wisp',
  'Odette Thistledown',
  'Caspar Spectre',
  'Moira Boglarka',
] as const;

/** Two distinct valid values for each updatable field. */
const distinctPairArb: Record<
  HarnessUpdateField,
  fc.Arbitrary<[string | number, string | number]>
> = {
  cotLabel: fc.uniqueArray(fc.constantFrom(...COT_POOL), {
    minLength: 2,
    maxLength: 2,
  }) as fc.Arbitrary<[string, string]>,
  notes: fc.uniqueArray(fc.constantFrom(...NOTE_POOL), {
    minLength: 2,
    maxLength: 2,
  }) as fc.Arbitrary<[string, string]>,
  arrivalDelay: fc.uniqueArray(fc.integer({ min: -120, max: 600 }), {
    minLength: 2,
    maxLength: 2,
  }) as fc.Arbitrary<[number, number]>,
};

const anyValueArb: Record<HarnessUpdateField, fc.Arbitrary<string | number>> = {
  cotLabel: fc.constantFrom(...COT_POOL),
  notes: fc.constantFrom(...NOTE_POOL),
  arrivalDelay: fc.integer({ min: -120, max: 600 }),
};

// ---------------------------------------------------------------------------
// Scenario generators
// ---------------------------------------------------------------------------

const baseArb = fc.record({
  numReplicas: fc.constantFrom(2, 3, 4),
  deliverySeed: fc.integer({ min: 0, max: 2 ** 31 - 1 }),
  guest: fc.constantFrom(...GUEST_POOL),
  /** Optional initial values; may or may not include the contested fields. */
  initCot: fc.option(fc.constantFrom(...COT_POOL), { nil: undefined }),
  initNote: fc.option(fc.constantFrom(...NOTE_POOL), { nil: undefined }),
  initDelay: fc.option(fc.integer({ min: -120, max: 600 }), { nil: undefined }),
  /** Which replica slot edits first / second (distinct, mod numReplicas). */
  slotA: fc.nat(3),
  slotOffset: fc.integer({ min: 1, max: 3 }),
  partitionSeed: fc.array(fc.array(fc.nat(3), { maxLength: 3 }), {
    minLength: 0,
    maxLength: 3,
  }),
});

/** Opens a harness, creates one record on replica 0 and shares it. */
async function setup(b: {
  numReplicas: number;
  deliverySeed: number;
  guest: string;
  initCot: string | undefined;
  initNote: string | undefined;
  initDelay: number | undefined;
}): Promise<{ h: TestHarness; recordId: string }> {
  const h = await TestHarness.open({
    replicas: b.numReplicas,
    seed: b.deliverySeed,
  });
  const values: Record<string, FieldValue> = { guestName: b.guest };
  if (b.initCot !== undefined) values.cotLabel = b.initCot;
  if (b.initNote !== undefined) values.notes = b.initNote;
  if (b.initDelay !== undefined) values.arrivalDelay = b.initDelay;
  const created = h.applyOp(0, { kind: 'create', values });
  if (created.recordId === null) throw new Error('create produced no record');
  h.deliver();
  h.heal();
  return { h, recordId: created.recordId };
}

/** Partition rounds (clamped to replica count) then a full heal. */
function exchange(
  h: TestHarness,
  partitions: readonly (readonly number[])[],
): void {
  for (const iso of partitions) {
    h.deliver({ isolated: iso.map((i) => i % h.numReplicas) });
  }
  h.deliver();
  h.heal();
}

function slots(
  numReplicas: number,
  a: number,
  offset: number,
): [number, number] {
  const first = a % numReplicas;
  const second = (first + (offset % (numReplicas - 1)) + 1) % numReplicas;
  return [first, second];
}

/**
 * Independent oracle for the derived merged flag, computed from history
 * alone (design Property 5): two entries share a `baseRev` with different
 * `newValue`s and no later entry for that field has a higher `baseRev`.
 */
function oracleMerged(history: readonly HistoryEntry[], field: string): boolean {
  const entries = history.filter((e) => e.field === field);
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const a = entries[i]!;
      const b = entries[j]!;
      if (a.baseRev === b.baseRev && !fieldValuesEqual(a.newValue, b.newValue)) {
        if (!entries.slice(j + 1).some((e) => e.baseRev > a.baseRev)) {
          return true;
        }
      }
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Property 4
// ---------------------------------------------------------------------------

describe('Property 4: concurrent-different-fields (history.prop.test.ts)', () => {
  it(
    'two replicas concurrently editing different fields both survive on every replica',
    async () => {
      const arb = fc.record({
        base: baseArb,
        fields: fc.uniqueArray(fc.constantFrom(...FIELDS), {
          minLength: 2,
          maxLength: 2,
        }),
        cot: fc.constantFrom(...COT_POOL),
        note: fc.constantFrom(...NOTE_POOL),
        delay: fc.integer({ min: -120, max: 600 }),
      });

      await fc.assert(
        fc.asyncProperty(arb, async ({ base, fields, cot, note, delay }) => {
          const { h, recordId } = await setup(base);
          try {
            const pick: Record<HarnessUpdateField, string | number> = {
              cotLabel: cot,
              notes: note,
              arrivalDelay: delay,
            };
            const [fA, fB] = fields as [HarnessUpdateField, HarnessUpdateField];
            const [rA, rB] = slots(
              base.numReplicas,
              base.slotA,
              base.slotOffset,
            );

            // Concurrent: no delivery between the two edits. Direct store
            // updates are used so the record is addressed by id.
            h.stores[rA]!.update(HARNESS_COLLECTION, recordId, {
              [fA]: pick[fA],
            });
            h.stores[rB]!.update(HARNESS_COLLECTION, recordId, {
              [fB]: pick[fB],
            });

            exchange(h, base.partitionSeed);

            expect(h.convergenceDiffs()).toEqual([]);
            for (let i = 0; i < base.numReplicas; i++) {
              const rec = h.stores[i]!.get(HARNESS_COLLECTION, recordId);
              expect(rec).not.toBeNull();
              expect(rec!.values[fA]).toEqual(pick[fA]);
              expect(rec!.values[fB]).toEqual(pick[fB]);
              // Different fields never conflict.
              expect(rec!.mergedFields).not.toContain(fA);
              expect(rec!.mergedFields).not.toContain(fB);
            }
          } finally {
            await h.close();
          }
        }),
        { seed: 20240904, numRuns: 200 },
      );
    },
    180_000,
  );
});

// ---------------------------------------------------------------------------
// Property 5
// ---------------------------------------------------------------------------

describe('Property 5: concurrent-same-field (history.prop.test.ts)', () => {
  it(
    'resolves to one winner, derives the merged flag identically from history, retains the loser, and clears the flag on a later edit or restore',
    async () => {
      const arb = fc
        .record({
          base: baseArb,
          field: fc.constantFrom(...FIELDS),
          clearSlot: fc.nat(3),
          clearKind: fc.constantFrom<'edit' | 'restore'>('edit', 'restore'),
          restoreWhich: fc.constantFrom<'newValue' | 'oldValue'>(
            'newValue',
            'oldValue',
          ),
          restorePick: fc.nat(20),
          clearPartitions: fc.array(fc.array(fc.nat(3), { maxLength: 3 }), {
            minLength: 0,
            maxLength: 2,
          }),
        })
        .chain((s) =>
          fc
            .record({
              pair: distinctPairArb[s.field],
              later: anyValueArb[s.field],
            })
            .map((v) => ({ ...s, ...v })),
        );

      await fc.assert(
        fc.asyncProperty(arb, async (s) => {
          const { base, field } = s;
          const { h, recordId } = await setup(base);
          try {
            const [vA, vB] = s.pair;
            const [rA, rB] = slots(
              base.numReplicas,
              base.slotA,
              base.slotOffset,
            );

            // Concurrent edits to the same field (no delivery in between).
            h.stores[rA]!.update(HARNESS_COLLECTION, recordId, { [field]: vA });
            h.stores[rB]!.update(HARNESS_COLLECTION, recordId, { [field]: vB });

            exchange(h, base.partitionSeed);

            // --- Convergence and a single winner (Req 3.3, 3.9).
            expect(h.convergenceDiffs()).toEqual([]);
            const winner = h.stores[0]!.get(HARNESS_COLLECTION, recordId)!
              .values[field];
            expect(winner === vA || winner === vB).toBe(true);

            for (let i = 0; i < base.numReplicas; i++) {
              const store = h.stores[i]!;
              const rec = store.get(HARNESS_COLLECTION, recordId)!;
              expect(rec.values[field]).toBe(winner);

              // --- Both values retained as history entries (Req 3.3, 3.5).
              const history = store.getHistory(HARNESS_COLLECTION, recordId);
              for (const v of [vA, vB]) {
                expect(
                  history.some(
                    (e) => e.field === field && fieldValuesEqual(e.newValue, v),
                  ),
                ).toBe(true);
              }

              // --- Merged flag derived from history alone, identical
              // everywhere (Req 3.4, 3.9).
              expect(oracleMerged(history, field)).toBe(true);
              expect(store.getMergedFields(HARNESS_COLLECTION, recordId)).toEqual(
                h.stores[0]!.getMergedFields(HARNESS_COLLECTION, recordId),
              );
              expect(rec.mergedFields).toContain(field);
              // Only the contested field is flagged.
              expect(rec.mergedFields).toEqual([field]);
            }

            // --- Later edit or restore clears the flag everywhere (Req 3.5).
            const clearer = s.clearSlot % base.numReplicas;
            const history = h.stores[clearer]!.getHistory(
              HARNESS_COLLECTION,
              recordId,
            );
            const fieldIdx = history
              .map((e, idx) => (e.field === field ? idx : -1))
              .filter((idx) => idx >= 0);

            let restored = false;
            if (s.clearKind === 'restore' && fieldIdx.length > 0) {
              const idx = fieldIdx[s.restorePick % fieldIdx.length]!;
              const r = h.stores[clearer]!.restoreEntry(
                HARNESS_COLLECTION,
                recordId,
                idx,
                { which: s.restoreWhich },
              );
              restored = !('kind' in r);
            }
            if (!restored) {
              const r = h.stores[clearer]!.update(HARNESS_COLLECTION, recordId, {
                [field]: s.later,
              });
              expect('kind' in r).toBe(false);
            }

            exchange(h, s.clearPartitions);

            expect(h.convergenceDiffs()).toEqual([]);
            for (let i = 0; i < base.numReplicas; i++) {
              const store = h.stores[i]!;
              const history = store.getHistory(HARNESS_COLLECTION, recordId);
              expect(oracleMerged(history, field)).toBe(false);
              expect(store.getMergedFields(HARNESS_COLLECTION, recordId)).toEqual(
                [],
              );
              // Losing value still retained after the flag clears (Req 3.5).
              for (const v of [vA, vB]) {
                expect(
                  history.some(
                    (e) => e.field === field && fieldValuesEqual(e.newValue, v),
                  ),
                ).toBe(true);
              }
            }
          } finally {
            await h.close();
          }
        }),
        { seed: 20240905, numRuns: 200 },
      );
    },
    180_000,
  );
});
