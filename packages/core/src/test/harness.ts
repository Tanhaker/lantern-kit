/**
 * @lantern-kit/core — multi-replica test harness (design §"Harness
 * (test/harness.ts)", tasks 8/9/18).
 *
 * N in-memory `LocalStore` replicas sharing one logical space. Each
 * replica owns its own fake-indexeddb database (distinct derived database
 * name per replica, one shared factory per harness instance so the
 * injected factory installed on `globalThis` never gets swapped under a
 * live persistence binding). "One logical space" is simulated by
 * exchanging Yjs updates between the replicas — exactly what the sync
 * server will do in production, minus the HTTP hop.
 *
 * Components:
 * - **Operation generator** (`fc.record`-based `harnessProgramArb`):
 *   create / update / delete / restoreEntry with fictional fixtures only
 *   (Req 7.4 — "Caspar Spectre", "Whispering Fen Shelter", ...).
 * - **Delivery scheduler** (`deliver` / `heal`): collects the Yjs updates
 *   each replica emits (origin ≠ `"remote"`), delivers them to the others
 *   in random order, with random duplication, and supports partitions
 *   (a subset of replicas isolated for a round, later healed by `heal`,
 *   which re-delivers every update ever emitted to every replica).
 * - **Convergence checker** (`convergenceDiffs`): after all deliveries,
 *   compares full document state (records, field values, history,
 *   revision counters, state vectors) across replicas and reports the
 *   sections that differ.
 * - **History grow-only capture** (`captureHistory` /
 *   `historyGrowOnlyViolations`): snapshots every history entry ever
 *   observed on each replica so the no-lost-edits property can prove
 *   history arrays only ever grow (Req 3.6, 3.7).
 *
 * Remote updates are applied with origin `'remote'` so they never count
 * as local pending changes.
 *
 * Test infrastructure only — never exported from the package barrel.
 */

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import fc from 'fast-check';
import * as Y from 'yjs';

import { getRecordMap } from '../records.js';
import { LocalStore, type IndexedDbFactoryLike } from '../store.js';
import type {
  FieldValue,
  HistoryEntry,
  RecordData,
  RecordValues,
} from '../types.js';

// ---------------------------------------------------------------------------
// Fictional fixtures (Req 7.4 / product rule)
// ---------------------------------------------------------------------------

export const HARNESS_COLLECTION = 'shelterGuests';

/** The schema every harness replica shares (fictional shelter domain). */
export const harnessSchema = {
  collections: [
    {
      name: HARNESS_COLLECTION,
      fields: [
        {
          name: 'guestName',
          type: 'text',
          label: 'Guest name',
          required: true,
        },
        {
          name: 'cotLabel',
          type: 'select',
          label: 'Cot',
          required: false,
          options: ['fen', 'hollow', 'ridge'],
        },
        {
          name: 'notes',
          type: 'longtext',
          label: 'Notes',
          required: false,
        },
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

/** Fictional volunteer display names, one per replica slot. */
export const HARNESS_DISPLAY_NAMES: readonly string[] = [
  'Moira Boglarka',
  'Caspar Spectre',
  'Tilda Gloam',
  'Rowan Ember',
] as const;

/** Fictional guest names. */
const NAME_POOL: readonly string[] = [
  'Percival Wisp',
  'Odette Thistledown',
  'Bramble Nightshade',
  'Fenwick Hollow',
  'Marigold Duskweather',
  'Silas Lantern',
] as const;

/** Fictional notes; locations are invented shelter names. */
const NOTE_POOL: readonly string[] = [
  'checked in at Whispering Fen Shelter',
  'arrived with a paper lantern',
  'asked about the fen ferry',
  'keeps a candle by the cot',
  'transferred from Gloaming Hollow Depot',
  'waiting on the Ridge-of-Lanterns shuttle',
] as const;

const COT_OPTIONS = ['fen', 'hollow', 'ridge'] as const;

// ---------------------------------------------------------------------------
// Operations (design: create, update, delete, restoreEntry)
// ---------------------------------------------------------------------------

export type HarnessUpdateField = 'cotLabel' | 'notes' | 'arrivalDelay';

export type HarnessOp =
  | { kind: 'create'; values: RecordValues }
  | {
      kind: 'update';
      idx: number;
      field: HarnessUpdateField;
      value: string | number;
    }
  | { kind: 'delete'; idx: number }
  | {
      kind: 'restore';
      idx: number;
      entry: number;
      which: 'newValue' | 'oldValue';
    };

export interface HarnessStep {
  /** Replica slot (mod numReplicas at application time). */
  replica: number;
  op: HarnessOp;
}

export interface HarnessRound {
  /** Replica slots isolated for this round's delivery (partition). */
  isolated: number[];
  steps: HarnessStep[];
}

export interface HarnessProgram {
  numReplicas: number;
  rounds: HarnessRound[];
  /** Seed for the harness delivery scheduler (order + duplication). */
  deliverySeed: number;
}

// ---------------------------------------------------------------------------
// Generators (fast-check, fictional data only — Req 7.4)
// ---------------------------------------------------------------------------

const createOpArb: fc.Arbitrary<Extract<HarnessOp, { kind: 'create' }>> =
  fc
    .record({
      name: fc.constantFrom(...NAME_POOL),
      cot: fc.option(fc.constantFrom(...COT_OPTIONS), { nil: undefined }),
      note: fc.option(fc.constantFrom(...NOTE_POOL), {
        nil: undefined,
      }),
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

const updateOpArb: fc.Arbitrary<
  Extract<HarnessOp, { kind: 'update' }>
> = fc.oneof(
  fc
    .record({
      idx: fc.nat(12),
      value: fc.constantFrom(...COT_OPTIONS),
    })
    .map(({ idx, value }) => ({
      kind: 'update' as const,
      idx,
      field: 'cotLabel' as const,
      value,
    })),
  fc
    .record({
      idx: fc.nat(12),
      value: fc.constantFrom(...NOTE_POOL),
    })
    .map(({ idx, value }) => ({
      kind: 'update' as const,
      idx,
      field: 'notes' as const,
      value,
    })),
  fc
    .record({
      idx: fc.nat(12),
      value: fc.double({ min: -120, max: 600, noNaN: true }),
    })
    .map(({ idx, value }) => ({
      kind: 'update' as const,
      idx,
      field: 'arrivalDelay' as const,
      value,
    })),
);

const deleteOpArb: fc.Arbitrary<Extract<HarnessOp, { kind: 'delete' }>> = fc
  .record({ idx: fc.nat(12) })
  .map(({ idx }) => ({ kind: 'delete' as const, idx }));

const restoreOpArb: fc.Arbitrary<Extract<HarnessOp, { kind: 'restore' }>> = fc
  .record({
    idx: fc.nat(12),
    entry: fc.nat(9),
    which: fc.constantFrom<'newValue' | 'oldValue'>('newValue', 'oldValue'),
  })
  .map(({ idx, entry, which }) => ({
    kind: 'restore' as const,
    idx,
    entry,
    which,
  }));

const opArb: fc.Arbitrary<HarnessOp> = fc.oneof(
  createOpArb,
  updateOpArb,
  updateOpArb, // updates are the interesting case; double the weight
  deleteOpArb,
  restoreOpArb,
);

const stepArb: fc.Arbitrary<HarnessStep> = fc
  .record({ replica: fc.nat(3), op: opArb })
  .map(({ replica, op }) => ({ replica, op }));

const roundArb: fc.Arbitrary<HarnessRound> = fc
  .record({
    // Isolation flags for replica slots 0..3; slots >= numReplicas are
    // filtered out when the program runs.
    iso: fc.tuple(
      fc.boolean(),
      fc.boolean(),
      fc.boolean(),
      fc.boolean(),
    ),
    steps: fc.array(stepArb, { minLength: 1, maxLength: 5 }),
  })
  .map(({ iso, steps }) => {
    const isolated = iso
      .map((flag, i) => (flag ? i : -1))
      .filter((i) => i >= 0);
    return { isolated, steps };
  });

/** A full adversarial program: replicas, rounds, partition schedule. */
export const harnessProgramArb: fc.Arbitrary<HarnessProgram> = fc
  .record({
    numReplicas: fc.constantFrom(2, 3, 4),
    rounds: fc.array(roundArb, { minLength: 1, maxLength: 4 }),
    deliverySeed: fc.integer({ min: 0, max: 2 ** 31 - 1 }),
  })
  .map(({ numReplicas, rounds, deliverySeed }) => ({
    numReplicas,
    rounds: rounds.map((r) => ({
      isolated: r.isolated.filter((i) => i < numReplicas),
      steps: r.steps,
    })),
    deliverySeed,
  }));

// ---------------------------------------------------------------------------
// Expected-edit bookkeeping (no-lost-edits property)
// ---------------------------------------------------------------------------

/** One edit performed on a replica that must survive the merge (Req 3.7). */
export interface ExpectedEdit {
  recordId: string;
  field: string;
  value: FieldValue | null;
}

export interface ApplyOpResult {
  /** Edits this op performed (create may write several fields). */
  edits: ExpectedEdit[];
  /** Id of the record the op targeted (for driver bookkeeping). */
  recordId: string | null;
}

// ---------------------------------------------------------------------------
// PRNG (seeded, reproducible)
// ---------------------------------------------------------------------------

/** mulberry32 — tiny seeded PRNG, deterministic across platforms. */
function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(arr: T[], rng: () => number): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
}

// ---------------------------------------------------------------------------
// Result guards
// ---------------------------------------------------------------------------

function isRecordData(r: unknown): r is RecordData {
  return typeof r === 'object' && r !== null && !('kind' in r);
}

// ---------------------------------------------------------------------------
// Converged-state shapes
// ---------------------------------------------------------------------------

interface ConvergedRecord {
  id: string;
  deleted: boolean;
  createdAt: number;
  createdBy: string;
  updatedAt: number;
  updatedBy: string;
  values: Array<[string, FieldValue]>;
  mergedFields: string[];
}

interface ConvergedState {
  records: ConvergedRecord[];
  history: Array<[string, HistoryEntry[]]>;
  revs: Array<[string, Array<[string, number]>]>;
  stateVector: number[];
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

export interface HarnessOptions {
  /** Number of replicas (2..4). */
  replicas: number;
  /** Seed for the delivery scheduler (order + duplication). */
  seed?: number;
  /** Display names per replica (defaults: fictional pool above). */
  displayNames?: readonly string[];
}

export class TestHarness {
  readonly stores: LocalStore[] = [];
  readonly numReplicas: number;

  /** Yjs updates emitted locally by each replica, not yet delivered. */
  private readonly outboxes: Uint8Array[][] = [];
  /**
   * Every update each replica has ever emitted (append-only). `heal`
   * re-delivers from this log, so updates exchanged while another
   * replica was partitioned still reach it after healing.
   */
  private readonly emitted: Uint8Array[][] = [];
  /** Per replica: recordId -> every history entry JSON ever observed. */
  private readonly seenHistory: Array<Map<string, Set<string>>> = [];
  private readonly rng: () => number;
  private readonly factory: IndexedDbFactoryLike;
  private closed = false;

  private constructor(opts: HarnessOptions) {
    this.numReplicas = opts.replicas;
    this.rng = makeRng(opts.seed ?? 987654321);

    (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange = IDBKeyRange;
    // One shared factory: every replica gets its own database inside it
    // (distinct derived name `lantern-HSPACE-<i>`), and no later
    // construction can swap the global factory under a live binding.
    this.factory = new IDBFactory();

    for (let i = 0; i < this.numReplicas; i++) {
      const displayName =
        opts.displayNames?.[i] ?? HARNESS_DISPLAY_NAMES[i] ?? `Replica ${i}`;
      // Per-replica database: distinct space suffix; the *logical* space
      // is shared via update exchange, not via a shared database.
      const store = new LocalStore({
        space: `HSPACE-${i + 1}`,
        schema: harnessSchema,
        displayName,
        indexedDbFactory: this.factory,
      });
      this.stores.push(store);
      this.outboxes.push([]);
      this.emitted.push([]);
      this.seenHistory.push(new Map());

      // Collect every locally-caused update (origin !== 'remote').
      store.doc.on('update', (update: Uint8Array, origin: unknown) => {
        if (origin === 'remote') return;
        this.outboxes[i]!.push(update);
        this.emitted[i]!.push(update);
      });
    }
  }

  /** Opens the harness; resolves once every replica loaded its database. */
  static async open(opts: HarnessOptions): Promise<TestHarness> {
    const h = new TestHarness(opts);
    await Promise.all(h.stores.map((s) => s.ready()));
    return h;
  }

  /** Closes every replica's persistence. Always safe to call once. */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await Promise.all(this.stores.map((s) => s.close()));
  }

  // -------------------------------------------------------------------------
  // Op application
  // -------------------------------------------------------------------------

  /** Live (non-tombstoned) record ids this replica currently sees. */
  liveRecordIds(replicaIndex: number): string[] {
    return this.stores[replicaIndex]!
      .list(HARNESS_COLLECTION)
      .map((r) => r.id);
  }

  private pickRecord(replicaIndex: number, idx: number): string | null {
    const live = this.liveRecordIds(replicaIndex);
    if (live.length === 0) return null;
    return live[idx % live.length]!;
  }

  /**
   * Applies one op to one replica. Returns the edits it performed so the
   * property driver can demand they in the merged history (Req 3.7).
   * Restore rejections (required null oldValue) are honest rejections
   * and produce no edit.
   */
  applyOp(replicaIndex: number, op: HarnessOp): ApplyOpResult {
    const store = this.stores[replicaIndex]!;

    switch (op.kind) {
      case 'create': {
        const r = store.create(HARNESS_COLLECTION, op.values);
        if (!isRecordData(r)) {
          throw new Error(
            `harness create unexpectedly rejected: ${JSON.stringify(r)}`,
          );
        }
        return {
          recordId: r.id,
          edits: Object.entries(r.values).map(([field, value]) => ({
            recordId: r.id,
            field,
            value,
          })),
        };
      }
      case 'update': {
        const id = this.pickRecord(replicaIndex, op.idx);
        if (id === null) return { edits: [], recordId: null };
        const r = store.update(HARNESS_COLLECTION, id, {
          [op.field]: op.value,
        });
        if (!isRecordData(r)) {
          throw new Error(
            `harness update unexpectedly rejected: ${JSON.stringify(r)}`,
          );
        }
        return {
          recordId: id,
          edits: [{ recordId: id, field: op.field, value: op.value }],
        };
      }
      case 'delete': {
        const id = this.pickRecord(replicaIndex, op.idx);
        if (id === null) return { edits: [], recordId: null };
        store.delete(HARNESS_COLLECTION, id);
        return { edits: [], recordId: id };
      }
      case 'restore': {
        const id = this.pickRecord(replicaIndex, op.idx);
        if (id === null) return { edits: [], recordId: null };
        const history = store.getHistory(HARNESS_COLLECTION, id);
        if (history.length === 0) return { edits: [], recordId: id };
        const index = op.entry % history.length;
        const chosen = history[index]!;
        const r = store.restoreEntry(HARNESS_COLLECTION, id, index, {
          which: op.which,
        });
        if (!isRecordData(r)) {
          // Honest rejection (restoring a required field's null oldValue).
          return { edits: [], recordId: id };
        }
        return {
          recordId: id,
          edits: [
            {
              recordId: id,
              field: chosen.field,
              value: r.values[chosen.field] ?? null,
            },
          ],
        };
      }
    }
  }

  // -------------------------------------------------------------------------
  // Delivery scheduler
  // -------------------------------------------------------------------------

  /**
   * One delivery round. Every update sitting in a non-isolated replica's
   * outbox is delivered — in random order, with random duplication — to
   * every other non-isolated replica. Isolated replicas neither send nor
   * receive; their outboxes keep their updates until `heal`.
   */
  deliver(opts: { isolated?: readonly number[] } = {}): void {
    const isolated = new Set(opts.isolated ?? []);
    const pool: Array<{ src: number; update: Uint8Array }> = [];
    for (let src = 0; src < this.numReplicas; src++) {
      if (isolated.has(src)) continue;
      const box = this.outboxes[src]!;
      while (box.length > 0) {
        pool.push({ src, update: box.shift()! });
      }
    }
    this.dispatch(pool, isolated);
  }

  /** Heals all partitions: re-delivers every update ever emitted. */
  heal(): void {
    const pool: Array<{ src: number; update: Uint8Array }> = [];
    for (let src = 0; src < this.numReplicas; src++) {
      for (const update of this.emitted[src]!) {
        pool.push({ src, update });
      }
      this.outboxes[src]!.length = 0;
    }
    this.dispatch(pool, new Set());
  }

  private dispatch(
    pool: Array<{ src: number; update: Uint8Array }>,
    isolated: Set<number>,
  ): void {
    shuffle(pool, this.rng);
    for (const { src, update } of pool) {
      for (let t = 0; t < this.numReplicas; t++) {
        if (t === src || isolated.has(t)) continue;
        this.applyRemote(t, update);
        // Random duplication: same update applied twice must be a no-op
        // (Idempotence, exercised as part of every delivery).
        if (this.rng() < 0.3) this.applyRemote(t, update);
      }
    }
  }

  /** Applies a remote update so it never counts as a local change. */
  private applyRemote(replicaIndex: number, update: Uint8Array): void {
    Y.applyUpdate(this.stores[replicaIndex]!.doc, update, 'remote');
  }

  /** The update a replica emitted most recently (unit-test convenience). */
  takeOutbox(replicaIndex: number): Uint8Array[] {
    const box = this.outboxes[replicaIndex]!;
    const out = box.slice();
    box.length = 0;
    return out;
  }

  // -------------------------------------------------------------------------
  // State extraction + convergence
  // -------------------------------------------------------------------------

  /** Every record id any replica currently knows (union, sorted). */
  allRecordIds(): string[] {
    const ids = new Set<string>();
    for (const store of this.stores) {
      for (const r of store.list(HARNESS_COLLECTION, {
        includeDeleted: true,
      })) {
        ids.add(r.id);
      }
    }
    return [...ids].sort();
  }

  /** Reads a record's raw per-field revision counters. */
  revsOf(replicaIndex: number, id: string): Array<[string, number]> {
    const doc = this.stores[replicaIndex]!.doc;
    const rec = getRecordMap(doc, HARNESS_COLLECTION, id);
    const revs = rec?.get('revs');
    if (!(revs instanceof Y.Map)) return [];
    const out: Array<[string, number]> = [];
    for (const [k, v] of revs.entries()) {
      if (typeof v === 'number') out.push([k, v]);
    }
    return out.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  }

  private stateOf(replicaIndex: number): ConvergedState {
    const store = this.stores[replicaIndex]!;
    const records: ConvergedRecord[] = store
      .list(HARNESS_COLLECTION, { includeDeleted: true })
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map((r) => ({
        id: r.id,
        deleted: r.deleted,
        createdAt: r.createdAt,
        createdBy: r.createdBy,
        updatedAt: r.updatedAt,
        updatedBy: r.updatedBy,
        values: Object.entries(r.values).sort((a, b) =>
          a[0] < b[0] ? -1 : 1,
        ) as Array<[string, FieldValue]>,
        mergedFields: [...r.mergedFields].sort(),
      }));

    const history: Array<[string, HistoryEntry[]]> = [];
    const revs: Array<[string, Array<[string, number]>]> = [];
    for (const r of records) {
      history.push([r.id, store.getHistory(HARNESS_COLLECTION, r.id)]);
      revs.push([r.id, this.revsOf(replicaIndex, r.id)]);
    }

    return {
      records,
      history,
      revs,
      stateVector: Array.from(Y.encodeStateVector(store.doc)),
    };
  }

  /**
   * After all deliveries: compares full document state — records,
   * fields, history, revision counters, state vectors — across all
   * replicas against replica 0. Returns one message per differing
   * section; empty means converged (Req 4.11).
   */
  convergenceDiffs(): string[] {
    const base = this.stateOf(0);
    const diffs: string[] = [];
    const sections: Array<keyof ConvergedState> = [
      'records',
      'history',
      'revs',
      'stateVector',
    ];
    for (let i = 1; i < this.numReplicas; i++) {
      const state = this.stateOf(i);
      for (const section of sections) {
        if (
          JSON.stringify(state[section]) !== JSON.stringify(base[section])
        ) {
          diffs.push(
            `replica ${i} differs from replica 0 in ${section}`,
          );
        }
      }
    }
    return diffs;
  }

  // -------------------------------------------------------------------------
  // History grow-only capture (Req 3.6 / 3.7)
  // -------------------------------------------------------------------------

  private static entryKey(e: HistoryEntry): string {
    return JSON.stringify(e);
  }

  /** Snapshots every history entry currently visible on every replica. */
  captureHistory(): void {
    for (let i = 0; i < this.numReplicas; i++) {
      const seen = this.seenHistory[i]!;
      for (const id of this.allRecordIds()) {
        const entries = this.stores[i]!.getHistory(HARNESS_COLLECTION, id);
        if (entries.length === 0) continue;
        let set = seen.get(id);
        if (set === undefined) {
          set = new Set();
          seen.set(id, set);
        }
        for (const e of entries) set.add(TestHarness.entryKey(e));
      }
    }
  }

  /**
   * Every history entry ever captured must still be present in that
   * replica's current history: arrays only ever grow (Req 3.6, 3.7).
   */
  historyGrowOnlyViolations(): string[] {
    const violations: string[] = [];
    for (let i = 0; i < this.numReplicas; i++) {
      const store = this.stores[i]!;
      for (const [id, keys] of this.seenHistory[i]!) {
        const current = new Set(
          store
            .getHistory(HARNESS_COLLECTION, id)
            .map(TestHarness.entryKey),
        );
        for (const key of keys) {
          if (!current.has(key)) {
            violations.push(
              `replica ${i}: history entry for ${id} disappeared: ${key}`,
            );
          }
        }
      }
    }
    return violations;
  }
}
