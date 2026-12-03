/**
 * Property-based tests for persistence round-trip and no-lost-edits.
 *
 * **Property 2: Persistence round-trip** — for any sequence of generated
 * local operations (creates, updates, deletes, restores, and rejected
 * writes), saving the Y.Doc to IndexedDB (fake-indexeddb in Node) and
 * reloading via a fresh LocalStore yields a document equal to the
 * in-memory one: records, field values, history, and tombstones all
 * survive; metadata (createdAt/By, updatedAt/By) is correct; all
 * generated record ids are pairwise distinct.
 *
 * **Validates: Requirements 2.1, 2.2, 2.5, 2.6, 2.7, 2.8, 2.9, 7.5**
 *
 * **Property 3: No-lost-edits** — for any operations across replicas
 * under the adversarial delivery scheduler, after convergence every edit
 * appears in the merged history, history arrays only ever grow, and
 * tombstoned records retain full history.
 *
 * **Validates: Requirements 3.1, 3.2, 3.6, 3.7**
 *
 * Property 3 is executed with the multi-replica harness from task 8
 * (`packages/core/src/test/harness.ts`): per-replica operation rounds
 * under the adversarial delivery scheduler (reordering, duplication,
 * partition-then-heal), then the no-lost-edits assertions below.
 */

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import fc from 'fast-check';
import * as Y from 'yjs';
import { describe, expect, it } from 'vitest';

import { fieldValuesEqual } from './history.js';
import { LocalStore, type IndexedDbFactoryLike } from './store.js';
import {
  HARNESS_COLLECTION,
  TestHarness,
  harnessProgramArb,
  type ExpectedEdit,
} from './test/harness.js';
import type {
  HistoryEntry,
  RecordData,
  RecordValues,
  SchemaWriteError,
} from './types.js';

// ---------------------------------------------------------------------------
// Fixtures (all fictional — Req 7.4 / product rule)
// ---------------------------------------------------------------------------

const COLLECTION = 'shelterGuests';
const DISPLAY_NAME = 'Moira Boglarka';

const schema = {
  collections: [
    {
      name: COLLECTION,
      fields: [
        { name: 'guestName', type: 'text', label: 'Guest name', required: true },
        {
          name: 'cotLabel',
          type: 'select',
          label: 'Cot',
          required: false,
          options: ['fen', 'hollow', 'ridge'],
        },
        { name: 'notes', type: 'longtext', label: 'Notes', required: false },
        {
          name: 'arrivalDelay',
          type: 'number',
          label: 'Arrival delay (min)',
          required: false,
        },
      ],
    },
  ],
} as const;

/** Fictional guest names. */
const NAME_POOL: readonly string[] = [
  'Percival Wisp',
  'Tilda Gloam',
  'Rowan Ember',
  'Caspar Spectre',
  'Odette Thistledown',
  'Bramble Nightshade',
] as const;

/** Fictional note snippets. */
const NOTE_POOL: readonly string[] = [
  'prefers the far corner',
  'arrived with a paper lantern',
  'asked about the fen ferry',
  'keeps a candle by the cot',
] as const;

const COT_OPTIONS = ['fen', 'hollow', 'ridge'] as const;

/** A select value guaranteed invalid (unknown option). */
const UNKNOWN_COT = 'zeppelin';

// ---------------------------------------------------------------------------
// Test-infrastructure helpers
// ---------------------------------------------------------------------------

function newFactory(): IndexedDbFactoryLike {
  (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange = IDBKeyRange;
  return new IDBFactory();
}

async function openStore(factory: IndexedDbFactoryLike): Promise<LocalStore> {
  const store = new LocalStore({
    space: 'SHELTER-42',
    schema,
    displayName: DISPLAY_NAME,
    indexedDbFactory: factory,
  });
  await store.ready();
  return store;
}

/** Lets queued IndexedDB writes settle before a close/relaunch. */
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 30));
}

function isWriteError(r: unknown): r is SchemaWriteError {
  return (
    typeof r === 'object' &&
    r !== null &&
    (r as { kind?: string }).kind === 'SchemaWriteError'
  );
}

// ---------------------------------------------------------------------------
// Operation generator (Property 2)
// ---------------------------------------------------------------------------

type CreateOp = {
  kind: 'create';
  values: RecordValues;
};
type UpdateOp = {
  kind: 'update';
  idx: number;
  field: 'cotLabel' | 'notes' | 'arrivalDelay';
  value: string | number;
};
type BadUpdateOp = { kind: 'badUpdate'; idx: number };
type DeleteOp = { kind: 'delete'; idx: number };
type RestoreOp = {
  kind: 'restore';
  idx: number;
  entry: number;
  which: 'newValue' | 'oldValue';
};

type Op = CreateOp | UpdateOp | BadUpdateOp | DeleteOp | RestoreOp;

const createOpArb: fc.Arbitrary<CreateOp> = fc
  .record({
    name: fc.constantFrom(...NAME_POOL),
    cot: fc.option(fc.constantFrom(...COT_OPTIONS), { nil: undefined }),
    note: fc.option(fc.constantFrom(...NOTE_POOL), { nil: undefined }),
    delay: fc.option(
      fc.double({ min: -120, max: 600, noNaN: true }),
      { nil: undefined },
    ),
  })
  .map(({ name, cot, note, delay }) => {
    const values: RecordValues = { guestName: name };
    if (cot !== undefined) values.cotLabel = cot;
    if (note !== undefined) values.notes = note;
    if (delay !== undefined) values.arrivalDelay = delay;
    return { kind: 'create' as const, values };
  });

const updateOpArb: fc.Arbitrary<UpdateOp> = fc.oneof(
  fc
    .record({
      idx: fc.nat(15),
      value: fc.constantFrom(...COT_OPTIONS),
    })
    .map(({ idx, value }): UpdateOp => ({
      kind: 'update',
      idx,
      field: 'cotLabel',
      value,
    })),
  fc
    .record({
      idx: fc.nat(15),
      value: fc.constantFrom(...NOTE_POOL),
    })
    .map(({ idx, value }): UpdateOp => ({
      kind: 'update',
      idx,
      field: 'notes',
      value,
    })),
  fc
    .record({
      idx: fc.nat(15),
      value: fc.double({ min: -120, max: 600, noNaN: true }),
    })
    .map(({ idx, value }): UpdateOp => ({
      kind: 'update',
      idx,
      field: 'arrivalDelay',
      value,
    })),
);

const opArb: fc.Arbitrary<Op> = fc.oneof(
  createOpArb,
  updateOpArb,
  fc
    .record({ idx: fc.nat(15) })
    .map(({ idx }): BadUpdateOp => ({ kind: 'badUpdate', idx })),
  fc
    .record({ idx: fc.nat(15) })
    .map(({ idx }): DeleteOp => ({ kind: 'delete', idx })),
  fc
    .record({
      idx: fc.nat(15),
      entry: fc.nat(9),
      which: fc.constantFrom<'newValue' | 'oldValue'>(
        'newValue',
        'oldValue',
      ),
    })
    .map(({ idx, entry, which }): RestoreOp => ({
      kind: 'restore',
      idx,
      entry,
      which,
    })),
);

const opSequenceArb: fc.Arbitrary<Op[]> = fc.array(opArb, {
  minLength: 0,
  maxLength: 12,
});

// ---------------------------------------------------------------------------
// Snapshot + comparison helpers
// ---------------------------------------------------------------------------

interface Snapshot {
  records: RecordData[]; // sorted by id
  history: Map<string, HistoryEntry[]>;
  stateVector: number[];
}

function snapshot(store: LocalStore): Snapshot {
  const records = store
    .list(COLLECTION, { includeDeleted: true })
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const history = new Map<string, HistoryEntry[]>();
  for (const rec of records) {
    history.set(rec.id, store.getHistory(COLLECTION, rec.id));
  }
  return {
    records,
    history,
    stateVector: Array.from(Y.encodeStateVector(store.doc)),
  };
}

/** Full state comparison of the relaunched store against the snapshot. */
function compareReloaded(reloaded: Snapshot, before: Snapshot): void {
  // Records: metadata, field values, tombstones, derived merged fields.
  expect(reloaded.records).toEqual(before.records);

  // Per-record history: append order and full entry content.
  expect(reloaded.history.size).toBe(before.history.size);
  for (const [id, entries] of before.history) {
    expect(reloaded.history.get(id)).toEqual(entries);
  }

  // The Yjs state vector round-trips (same logical doc state).
  expect(reloaded.stateVector).toEqual(before.stateVector);
}

// ---------------------------------------------------------------------------
// Property 2: persistence round-trip
// ---------------------------------------------------------------------------

describe('Property 2: persistence round-trip (store.prop.test.ts)', () => {
  it(
    'for any generated local operation sequence, reloading from IndexedDB equals the in-memory document, with correct metadata and unique ids',
    async () => {
      await fc.assert(
        fc.asyncProperty(opSequenceArb, async (ops) => {
          const factory = newFactory();
          const store = await openStore(factory);

          const createdIds: string[] = [];
          const liveIds: string[] = [];
          /** id -> [Date.now() before create, Date.now() after create]. */
          const createWindow = new Map<string, [number, number]>();

          const pickLive = (idx: number): string | null =>
            liveIds.length === 0
              ? null
              // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- length > 0 checked above
              : liveIds[idx % liveIds.length]!;

          for (const op of ops) {
            switch (op.kind) {
              case 'create': {
                const t0 = Date.now();
                const r = store.create(COLLECTION, op.values);
                const t1 = Date.now();
                if (isWriteError(r)) {
                  // Generator only produces conforming records.
                  throw new Error(`create rejected: ${r.constraint}`);
                }
                createdIds.push(r.id);
                liveIds.push(r.id);
                createWindow.set(r.id, [t0, t1]);
                break;
              }
              case 'update': {
                const id = pickLive(op.idx);
                if (id === null) break;
                const r = store.update(COLLECTION, id, {
                  [op.field]: op.value,
                });
                expect(isWriteError(r)).toBe(false);
                break;
              }
              case 'badUpdate': {
                const id = pickLive(op.idx);
                if (id === null) break;
                const before =
                  store.get(COLLECTION, id)?.values.cotLabel ?? null;
                const r = store.update(COLLECTION, id, {
                  cotLabel: UNKNOWN_COT,
                });
                // Rejected write is atomic: nothing applied (Req 2.6).
                expect(isWriteError(r)).toBe(true);
                const after = store.get(COLLECTION, id)?.values.cotLabel ?? null;
                expect(after).toBe(before);
                break;
              }
              case 'delete': {
                const id = pickLive(op.idx);
                if (id === null) break;
                store.delete(COLLECTION, id);
                const i = liveIds.indexOf(id);
                if (i !== -1) liveIds.splice(i, 1);
                // Req 2.5: hidden from get, retained behind includeDeleted.
                expect(store.get(COLLECTION, id)).toBeNull();
                break;
              }
              case 'restore': {
                const id = pickLive(op.idx);
                if (id === null) break;
                const historyLength = store.getHistory(COLLECTION, id).length;
                if (historyLength === 0) break;
                const r = store.restoreEntry(
                  COLLECTION,
                  id,
                  op.entry % historyLength,
                  { which: op.which },
                );
                // Restoring a required field's (null) oldValue is honestly
                // rejected; every other restore is a new logged edit.
                if (!isWriteError(r)) {
                  const grown = store.getHistory(COLLECTION, id).length;
                  expect(grown).toBeGreaterThan(historyLength);
                }
                break;
              }
            }
          }

          // --- In-memory invariants (before reload) ---

          // All generated record ids pairwise distinct (Req 2.9).
          expect(new Set(createdIds).size).toBe(createdIds.length);

          const all = store.list(COLLECTION, { includeDeleted: true });
          for (const rec of all) {
            const win = createWindow.get(rec.id);
            expect(win).toBeDefined();
            if (win !== undefined) {
              const [t0, t1] = win;
              // Req 2.8: createdAt/createdBy assigned at create.
              expect(rec.createdAt).toBeGreaterThanOrEqual(t0);
              expect(rec.createdAt).toBeLessThanOrEqual(t1);
              expect(rec.createdBy).toBe(DISPLAY_NAME);
              // Req 2.7: updatedAt/updatedBy set on every write.
              expect(rec.updatedBy).toBe(DISPLAY_NAME);
              expect(rec.updatedAt).toBeGreaterThanOrEqual(rec.createdAt);
            }
            // Req 3.1: every history entry is fully populated.
            for (const e of store.getHistory(COLLECTION, rec.id)) {
              expect(e.by).toBe(DISPLAY_NAME);
              expect(e.at).toBeGreaterThanOrEqual(rec.createdAt);
              expect(typeof e.baseRev).toBe('number');
            }
            // Tombstoned records keep data + history (Req 2.5, 3.2).
            if (rec.deleted) {
              expect(store.get(COLLECTION, rec.id)).toBeNull();
              expect(store.getHistory(COLLECTION, rec.id).length).toBeGreaterThan(
                0,
              );
            }
          }

          // --- Round-trip (Req 2.1, 2.2, 7.5) ---

          const before = snapshot(store);
          await flush();
          await store.close();

          const relaunched = await openStore(factory);
          const after = snapshot(relaunched);
          compareReloaded(after, before);
          await relaunched.close();
        }),
        // Fixed seed for reproducibility; >= 200 runs.
        { seed: 12346, numRuns: 200 },
      );
    },
    180_000, // ms — 200 runs each with an async IndexedDB round-trip
  );
});

// ---------------------------------------------------------------------------
// Property 3: no-lost-edits (harness-driven)
// ---------------------------------------------------------------------------

/**
 * For any operations across replicas under the adversarial delivery
 * scheduler (reordering, duplication, partition-then-heal), after
 * convergence:
 *   - every edit made on any device appears in the merged history;
 *   - history arrays only ever grow (no entry is dropped or mutated);
 *   - tombstoned records retain their full history.
 *
 * **Validates: Requirements 3.1, 3.2, 3.6, 3.7**
 */
describe('Property 3: no-lost-edits (store.prop.test.ts)', () => {
  it(
    'after convergence under the adversarial delivery scheduler, every edit appears in the merged history, history arrays only grow, and tombstoned records retain full history',
    async () => {
      await fc.assert(
        fc.asyncProperty(harnessProgramArb, async (program) => {
          const h = await TestHarness.open({
            replicas: program.numReplicas,
            seed: program.deliverySeed,
          });
          try {
            // --- Run the program: ops per round, delivery after each round
            // (isolated replicas partitioned for that round), heal at the end.
            const expected: ExpectedEdit[] = [];
            for (const round of program.rounds) {
              for (const step of round.steps) {
                const applied = h.applyOp(
                  step.replica % program.numReplicas,
                  step.op,
                );
                expected.push(...applied.edits);
              }
              h.captureHistory();
              h.deliver({ isolated: round.isolated });
            }
            h.heal();
            h.captureHistory();

            // --- Convergence: all replicas hold identical state.
            expect(h.convergenceDiffs()).toEqual([]);

            // --- Clause 1: every edit made anywhere appears, with the
            // edited value, in the merged history on EVERY replica
            // (Req 3.1, 3.7).
            for (const edit of expected) {
              for (let i = 0; i < program.numReplicas; i++) {
                const entries = h.stores[i]!.getHistory(
                  HARNESS_COLLECTION,
                  edit.recordId,
                );
                const found = entries.some(
                  (e: HistoryEntry) =>
                    e.field === edit.field &&
                    fieldValuesEqual(e.newValue, edit.value),
                );
                if (!found) {
                  throw new Error(
                    `replica ${i} lost an edit: record ${edit.recordId} ` +
                      `field ${edit.field} value ${JSON.stringify(edit.value)}`,
                  );
                }
              }
            }

            // --- Clause 2: history arrays only ever grow (Req 3.6).
            expect(h.historyGrowOnlyViolations()).toEqual([]);

            // --- Clause 3: tombstoned records retain their full history
            // (Req 3.2), and every replica agrees on the tombstone set.
            for (let i = 0; i < program.numReplicas; i++) {
              const all = h.stores[i]!.list(HARNESS_COLLECTION, {
                includeDeleted: true,
              });
              for (const rec of all) {
                if (rec.deleted) {
                  expect(
                    h.stores[i]!.getHistory(HARNESS_COLLECTION, rec.id)
                      .length,
                  ).toBeGreaterThan(0);
                }
              }
            }
          } finally {
            await h.close();
          }
        }),
        // Fixed seed for reproducibility; >= 200 runs.
        { seed: 12347, numRuns: 200, verbose: 2 },
      );
    },
    180_000, // ms — 200 runs, each with 2-4 fake-indexeddb replicas
  );
});
