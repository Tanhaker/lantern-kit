/**
 * Property-based tests for sync: convergence, idempotence, pending
 * accounting, and airplane-mode zero-requests. fast-check, >= 200 runs,
 * fixed seeds. Fictional fixtures only.
 *
 * **Property 6: Convergence** — for any generated operation sequences on N
 * replicas and any delivery order (reordering, duplication,
 * partition-then-heal), once all updates are exchanged all replicas hold
 * identical document state and identical derived merged flags.
 *
 * **Validates: Requirements 4.11**
 *
 * **Property 7: Idempotence** — applying any update U to any state D twice
 * equals applying it once; duplicate deliveries converge to the same state
 * as single deliveries.
 *
 * **Validates: Requirements 4.12**
 *
 * **Property 9: Pending-accounting** — with a deterministic mock server,
 * after a successful sync cycle with no new local writes `pendingCount` is 0
 * and status is `synced`; edits made during flight stay pending (only the
 * start snapshot is subtracted); status is never `synced` while
 * `pendingCount > 0`; `pendingCount` equals local non-`remote` transactions
 * not yet covered by an acknowledged push.
 *
 * **Validates: Requirements 4.14, 5.1, 5.2, 5.3, 5.6**
 *
 * **Property 10: Airplane-mode zero-requests** — for any interleaving of
 * local operations and airplane toggles, while enabled the fetch wrapper
 * performs zero network calls and all local operations complete.
 *
 * **Validates: Requirements 5.7, 5.8, 5.10**
 *
 * **Property 4: Sync change notification honesty (Core-P1)** — for any
 * sequence of local edits and airplane toggles, the last Sync_Snapshot an
 * `onChange` subscriber received equals the client's current status,
 * pendingCount, and airplaneMode, and `onStatusChange` fires exactly when
 * `status` changes.
 *
 * **Validates: Requirements 14.2, 14.4, 14.6**
 */

import 'fake-indexeddb/auto';

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import fc from 'fast-check';
import * as Y from 'yjs';
import { describe, expect, it, vi } from 'vitest';

import { fromBase64, toBase64 } from './codec.js';
import { LocalStore } from './store.js';
import {
  SyncClient,
  type FetchLike,
  type SyncStorage,
} from './sync-client.js';
import { harnessProgramArb, TestHarness } from './test/harness.js';

// ---------------------------------------------------------------------------
// Property 6: Convergence
// ---------------------------------------------------------------------------

describe('Property 6: convergence (sync.prop.test.ts)', () => {
  it(
    'all replicas hold identical state and merged flags after reordered, duplicated, partitioned delivery heals',
    async () => {
      await fc.assert(
        fc.asyncProperty(harnessProgramArb, async (program) => {
          const h = await TestHarness.open({
            replicas: program.numReplicas,
            seed: program.deliverySeed,
          });
          try {
            for (const round of program.rounds) {
              for (const step of round.steps) {
                h.applyOp(step.replica % program.numReplicas, step.op);
              }
              h.deliver({ isolated: round.isolated });
            }
            h.heal();

            // Records, history, revision counters, state vectors, and the
            // derived mergedFields are all compared by the harness.
            expect(h.convergenceDiffs()).toEqual([]);
          } finally {
            await h.close();
          }
        }),
        { seed: 18006, numRuns: 200 },
      );
    },
    180_000,
  );
});

// ---------------------------------------------------------------------------
// Property 7: Idempotence
// ---------------------------------------------------------------------------

/** Order-independent JSON of a doc's contents. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value).sort()) {
      out[k] = canonical((value as Record<string, unknown>)[k]);
    }
    return out;
  }
  return value;
}

function snapshot(doc: Y.Doc): { sv: number[]; json: string } {
  const json: Record<string, unknown> = {};
  for (const [name, type] of doc.share) {
    json[name] = (type as unknown as { toJSON(): unknown }).toJSON();
  }
  return {
    sv: Array.from(Y.encodeStateVector(doc)),
    json: JSON.stringify(canonical(json)),
  };
}

describe('Property 7: idempotence (sync.prop.test.ts)', () => {
  it(
    'applying an update twice equals once, and duplicate deliveries equal single deliveries',
    async () => {
      const arb = fc.record({
        program: harnessProgramArb,
        /** Prefix of the update list already applied to the base state D. */
        basePrefix: fc.nat(40),
        /** Which update is U (mod list length). */
        pick: fc.nat(40),
        dupSeed: fc.array(fc.nat(40), { maxLength: 20 }),
      });

      await fc.assert(
        fc.asyncProperty(arb, async ({ program, basePrefix, pick, dupSeed }) => {
          const h = await TestHarness.open({
            replicas: program.numReplicas,
            seed: program.deliverySeed,
          });
          try {
            // Apply every op without delivering, then collect all updates.
            for (const round of program.rounds) {
              for (const step of round.steps) {
                h.applyOp(step.replica % program.numReplicas, step.op);
              }
            }
            const updates: Uint8Array[] = [];
            for (let i = 0; i < program.numReplicas; i++) {
              updates.push(...h.takeOutbox(i));
            }
            if (updates.length === 0) return;

            // (a) U applied twice to D equals U applied once to D.
            const prefix = updates.slice(0, basePrefix % updates.length);
            const u = updates[pick % updates.length]!;
            const once = new Y.Doc();
            const twice = new Y.Doc();
            for (const p of prefix) {
              Y.applyUpdate(once, p, 'remote');
              Y.applyUpdate(twice, p, 'remote');
            }
            Y.applyUpdate(once, u, 'remote');
            Y.applyUpdate(twice, u, 'remote');
            Y.applyUpdate(twice, u, 'remote');
            expect(snapshot(twice)).toEqual(snapshot(once));

            // (b) A delivery stream with duplicates converges to the same
            // state as the single-delivery stream.
            const single = new Y.Doc();
            for (const x of updates) Y.applyUpdate(single, x, 'remote');
            const dup = new Y.Doc();
            for (const x of updates) {
              Y.applyUpdate(dup, x, 'remote');
              for (const d of dupSeed) {
                if (d % 3 === 0) {
                  Y.applyUpdate(dup, updates[d % updates.length]!, 'remote');
                }
              }
            }
            expect(snapshot(dup)).toEqual(snapshot(single));
          } finally {
            await h.close();
          }
        }),
        { seed: 18007, numRuns: 200 },
      );
    },
    180_000,
  );
});

// ---------------------------------------------------------------------------
// Shared fixtures for the SyncClient properties (Properties 9 and 10)
// ---------------------------------------------------------------------------

const SPACE = 'LANTERNFEN42ABCD';
const SERVER = 'http://sync.example.test';
const COLLECTION = 'shelterGuests';

const clientSchema = {
  collections: [
    {
      name: COLLECTION,
      fields: [
        { name: 'guestName', type: 'text', label: 'Guest name', required: true },
      ],
    },
  ],
};

const NAMES = [
  'Caspar Spectre',
  'Moira Boglarka',
  'Tilda Gloam',
  'Rowan Ember',
  'Hollis Marrow',
] as const;

type Mode = 'ok' | 'reject' | 'http500';

/** Deterministic mock sync endpoint backed by a real Y.Doc. */
class MockServer {
  readonly doc = new Y.Doc();
  /** Invocation log: whether airplane mode was on when each call happened. */
  readonly calls: Array<{ hadUpdate: boolean }> = [];
  mode: Mode = 'ok';
  private gate: Promise<void> | null = null;
  private open: (() => void) | null = null;
  /** Called synchronously on every invocation, before any await. */
  onCall: (hadUpdate: boolean) => void = () => {};
  /** Called when a response with `ok: true` is handed back. */
  onAck: (hadUpdate: boolean) => void = () => {};

  hold(): void {
    if (this.gate !== null) return;
    this.gate = new Promise<void>((resolve) => {
      this.open = resolve;
    });
  }

  release(): void {
    this.open?.();
    this.gate = null;
    this.open = null;
  }

  readonly fetchImpl: FetchLike = async (_url, init) => {
    const body = JSON.parse(init.body) as {
      update?: string;
      stateVector: string;
    };
    const hadUpdate = body.update !== undefined;
    this.calls.push({ hadUpdate });
    this.onCall(hadUpdate);
    if (this.gate !== null) await this.gate;
    if (this.mode === 'reject') throw new TypeError('network down');
    if (this.mode === 'http500') {
      return { ok: false, status: 500, json: async () => ({ error: 'boom' }) };
    }
    if (body.update !== undefined) {
      Y.applyUpdate(this.doc, fromBase64(body.update));
    }
    const diff = Y.encodeStateAsUpdate(this.doc, fromBase64(body.stateVector));
    const sv = Y.encodeStateVector(this.doc);
    this.onAck(hadUpdate);
    return {
      ok: true,
      status: 200,
      json: async () => ({ update: toBase64(diff), stateVector: toBase64(sv) }),
    };
  };
}

function memoryStorage(): SyncStorage {
  const data = new Map<string, string>();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      data.set(k, v);
    },
  };
}

let runCounter = 0;

interface ClientRig {
  store: LocalStore;
  server: MockServer;
  client: SyncClient;
  /** Local (non-'remote') document transactions observed independently. */
  writes: () => number;
  /** Writes covered by the latest acknowledged push. */
  covered: () => number;
  write: (nameIdx: number) => boolean;
  teardown: () => Promise<void>;
}

async function makeRig(): Promise<ClientRig> {
  (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange = IDBKeyRange;
  const store = new LocalStore({
    space: `${SPACE}${runCounter++}`,
    schema: clientSchema,
    displayName: 'Moira Boglarka',
    indexedDbFactory: new IDBFactory(),
  });
  await store.ready();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });

  let writes = 0;
  let covered = 0;
  let writesAtCall = 0;
  store.doc.on('update', (_u: Uint8Array, origin: unknown) => {
    if (origin !== 'remote') writes += 1;
  });

  const server = new MockServer();
  server.onCall = () => {
    writesAtCall = writes;
  };
  server.onAck = (hadUpdate) => {
    // A push acknowledges exactly the writes that existed when it started.
    if (hadUpdate) covered = writesAtCall;
  };

  const client = new SyncClient({
    store,
    space: SPACE,
    serverUrl: SERVER,
    fetchImpl: server.fetchImpl,
    storage: memoryStorage(),
    eventTarget: null,
    isOnline: () => true,
  });

  return {
    store,
    server,
    client,
    writes: () => writes,
    covered: () => covered,
    write: (nameIdx) => {
      const r = store.create(COLLECTION, {
        guestName: NAMES[nameIdx % NAMES.length]!,
      });
      return !('kind' in r);
    },
    teardown: async () => {
      client.stop();
      server.release();
      vi.useRealTimers();
      await store.close();
    },
  };
}

// ---------------------------------------------------------------------------
// Property 9: Pending-accounting
// ---------------------------------------------------------------------------

type PendingAction =
  | { kind: 'write'; name: number }
  | { kind: 'tick'; ms: number }
  | { kind: 'hold' }
  | { kind: 'release' }
  | { kind: 'mode'; mode: Mode };

const pendingActionArb: fc.Arbitrary<PendingAction> = fc.oneof(
  { weight: 4, arbitrary: fc.nat(4).map((name) => ({ kind: 'write' as const, name })) },
  {
    weight: 4,
    arbitrary: fc
      .constantFrom(0, 1, 500, 2000, 5000, 15000, 30000)
      .map((ms) => ({ kind: 'tick' as const, ms })),
  },
  { weight: 2, arbitrary: fc.constant({ kind: 'hold' as const }) },
  { weight: 2, arbitrary: fc.constant({ kind: 'release' as const }) },
  {
    weight: 2,
    arbitrary: fc
      .constantFrom<Mode>('ok', 'reject', 'http500')
      .map((mode) => ({ kind: 'mode' as const, mode })),
  },
);

describe('Property 9: pending-accounting (sync.prop.test.ts)', () => {
  it(
    'pendingCount equals local writes not covered by an acknowledged push, is never synced while pending, and settles to 0/synced',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.array(pendingActionArb, { minLength: 1, maxLength: 25 }),
          async (actions) => {
            const rig = await makeRig();
            try {
              const { client, server } = rig;

              const check = (): void => {
                expect(client.pendingCount).toBe(rig.writes() - rig.covered());
                if (client.status.state === 'synced') {
                  expect(client.pendingCount).toBe(0);
                }
                if (client.status.state === 'pending') {
                  expect(client.status.count).toBe(client.pendingCount);
                }
              };

              client.start();
              await vi.advanceTimersByTimeAsync(0);
              check();

              for (const a of actions) {
                switch (a.kind) {
                  case 'write':
                    expect(rig.write(a.name)).toBe(true);
                    break;
                  case 'tick':
                    await vi.advanceTimersByTimeAsync(a.ms);
                    break;
                  case 'hold':
                    server.hold();
                    break;
                  case 'release':
                    server.release();
                    await vi.advanceTimersByTimeAsync(0);
                    break;
                  case 'mode':
                    server.mode = a.mode;
                    break;
                }
                check();
              }

              // Heal the network, let any backoff and retries run out, and
              // make no new writes: everything must be acknowledged.
              server.mode = 'ok';
              server.release();
              for (let i = 0; i < 4; i++) {
                await vi.advanceTimersByTimeAsync(61_000);
              }
              expect(client.pendingCount).toBe(0);
              expect(client.status).toEqual({ state: 'synced' });
              expect(rig.covered()).toBe(rig.writes());
              expect(server.doc.getMap(`collection:${COLLECTION}`).size).toBe(
                rig.writes(),
              );
            } finally {
              await rig.teardown();
            }
          },
        ),
        { seed: 18009, numRuns: 200 },
      );
    },
    180_000,
  );
});

// ---------------------------------------------------------------------------
// Property 10: Airplane-mode zero-requests
// ---------------------------------------------------------------------------

type AirplaneAction =
  | { kind: 'write'; name: number }
  | { kind: 'tick'; ms: number }
  | { kind: 'airplane'; on: boolean };

const airplaneActionArb: fc.Arbitrary<AirplaneAction> = fc.oneof(
  { weight: 4, arbitrary: fc.nat(4).map((name) => ({ kind: 'write' as const, name })) },
  {
    weight: 3,
    arbitrary: fc
      .constantFrom(0, 1000, 5000, 15000, 61000)
      .map((ms) => ({ kind: 'tick' as const, ms })),
  },
  {
    weight: 3,
    arbitrary: fc.boolean().map((on) => ({ kind: 'airplane' as const, on })),
  },
);

describe('Property 10: airplane-mode zero-requests (sync.prop.test.ts)', () => {
  it(
    'no fetch call is made while airplane mode is on, and every local operation completes',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.array(airplaneActionArb, { minLength: 1, maxLength: 30 }),
          fc.boolean(),
          async (actions, startOn) => {
            const rig = await makeRig();
            try {
              const { client, server, store } = rig;

              // Every invocation must have happened with airplane mode off.
              let violations = 0;
              const inner = server.onCall;
              server.onCall = (hadUpdate) => {
                if (client.airplaneMode) violations += 1;
                inner(hadUpdate);
              };

              if (startOn) client.setAirplaneMode(true);
              client.start();
              await vi.advanceTimersByTimeAsync(0);

              let completed = 0;
              let callsAtEnable = startOn ? server.calls.length : -1;

              for (const a of actions) {
                switch (a.kind) {
                  case 'write':
                    expect(rig.write(a.name)).toBe(true);
                    completed += 1;
                    break;
                  case 'tick':
                    await vi.advanceTimersByTimeAsync(a.ms);
                    break;
                  case 'airplane':
                    if (a.on && !client.airplaneMode) {
                      client.setAirplaneMode(true);
                      callsAtEnable = server.calls.length;
                    } else if (!a.on && client.airplaneMode) {
                      client.setAirplaneMode(false);
                      callsAtEnable = -1;
                    }
                    break;
                }
                if (client.airplaneMode) {
                  expect(server.calls.length).toBe(callsAtEnable);
                  expect(client.status.state).toBe('offline');
                }
                expect(violations).toBe(0);
              }

              // Local operations all completed, regardless of airplane mode.
              expect(store.list(COLLECTION)).toHaveLength(completed);
              expect(rig.writes()).toBe(completed);
              expect(violations).toBe(0);
            } finally {
              await rig.teardown();
            }
          },
        ),
        { seed: 18010, numRuns: 200 },
      );
    },
    180_000,
  );
});

// ---------------------------------------------------------------------------
// Property 4 (Core-P1): Sync change notification honesty
// ---------------------------------------------------------------------------

describe('Property 4: sync change notification honesty (sync.prop.test.ts)', () => {
  it(
    'last onChange snapshot equals the client state and onStatusChange fires exactly on status changes',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.array(airplaneActionArb, { minLength: 1, maxLength: 30 }),
          async (actions) => {
            const rig = await makeRig();
            try {
              const { client } = rig;

              let last: {
                status: unknown;
                pendingCount: number;
                airplaneMode: boolean;
              } | null = null;
              // Every onStatusChange call must carry a status that differs
              // from the previous one, and the last one must be current.
              let reported = JSON.stringify(client.status);
              let spurious = 0;
              client.onChange((s) => {
                last = s;
              });
              client.onStatusChange((s) => {
                const now = JSON.stringify(s);
                if (now === reported) spurious += 1;
                reported = now;
              });

              const observe = (): void => {
                expect(spurious).toBe(0);
                expect(reported).toBe(JSON.stringify(client.status));
                if (last !== null) {
                  expect(last).toEqual({
                    status: client.status,
                    pendingCount: client.pendingCount,
                    airplaneMode: client.airplaneMode,
                  });
                }
              };

              client.start();
              await vi.advanceTimersByTimeAsync(0);
              observe();

              for (const a of actions) {
                switch (a.kind) {
                  case 'write':
                    expect(rig.write(a.name)).toBe(true);
                    break;
                  case 'tick':
                    await vi.advanceTimersByTimeAsync(a.ms);
                    break;
                  case 'airplane':
                    client.setAirplaneMode(a.on);
                    break;
                }
                observe();
              }
            } finally {
              await rig.teardown();
            }
          },
        ),
        { seed: 18011, numRuns: 200 },
      );
    },
    180_000,
  );
});
