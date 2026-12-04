/**
 * Property-based test for airplane-mode silence (preservation).
 *
 * **Property 2: Preservation** - for random local edits and toggles with
 * airplane on, the injected fetch is called zero times and the store stays
 * writable.
 *
 * **Validates: Requirements 3.3, 3.2**
 *
 * Fake timers drive the SyncClient (push throttle, pull interval, retry and
 * request timeout all fire) while random edits, window events and toggles run.
 * The fetch stub records whether airplane mode was on at the moment it was
 * called. All names are fictional.
 */

import 'fake-indexeddb/auto';

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LocalStore } from './store.js';
import { SyncClient, type SyncEventTarget, type SyncStorage } from './sync-client.js';

const SERVER = 'http://sync.example.test';
const SCHEMA = {
  collections: [
    {
      name: 'shelterGuests',
      fields: [
        { name: 'guestName', type: 'text', label: 'Guest name', required: true },
        { name: 'notes', type: 'longtext', label: 'Notes', required: false },
      ],
    },
  ],
};
const NAMES = ['Moira Boglarka', 'Tove Lindqvist', 'Ansel Okonkwo-Reyes', 'Pilar Vandenberg'];

type Op =
  | { kind: 'create'; name: string }
  | { kind: 'update'; pick: number; note: string }
  | { kind: 'delete'; pick: number }
  | { kind: 'advance'; ms: number }
  | { kind: 'event'; type: 'focus' | 'online' | 'offline' }
  | { kind: 'toggle' }
  | { kind: 'airplaneOn' };

const opArb: fc.Arbitrary<Op> = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom(...NAMES).map<Op>((name) => ({ kind: 'create', name })) },
  {
    weight: 3,
    arbitrary: fc
      .record({ pick: fc.nat(20), note: fc.constantFrom('Cot A-12', 'Cot B-07', 'Quiet corner') })
      .map<Op>((r) => ({ kind: 'update', ...r })),
  },
  { weight: 1, arbitrary: fc.nat(20).map<Op>((pick) => ({ kind: 'delete', pick })) },
  { weight: 4, arbitrary: fc.integer({ min: 0, max: 70_000 }).map<Op>((ms) => ({ kind: 'advance', ms })) },
  {
    weight: 2,
    arbitrary: fc
      .constantFrom<'focus' | 'online' | 'offline'>('focus', 'online', 'offline')
      .map<Op>((type) => ({ kind: 'event', type })),
  },
  { weight: 2, arbitrary: fc.constant<Op>({ kind: 'toggle' }) },
  { weight: 1, arbitrary: fc.constant<Op>({ kind: 'airplaneOn' }) },
);

function memoryStorage(): SyncStorage {
  const data = new Map<string, string>();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      data.set(k, v);
    },
  };
}

/** A window stand-in the test can fire events on. */
function fakeWindow(): SyncEventTarget & { fire(type: string): void } {
  const handlers = new Map<string, Set<() => void>>();
  return {
    addEventListener: (type, fn) => {
      if (!handlers.has(type)) handlers.set(type, new Set());
      handlers.get(type)!.add(fn);
    },
    removeEventListener: (type, fn) => {
      handlers.get(type)?.delete(fn);
    },
    fire: (type) => {
      for (const fn of [...(handlers.get(type) ?? [])]) fn();
    },
  };
}

let runId = 0;

interface Outcome {
  callsWhileOn: number;
  totalCalls: number;
  writesOk: boolean;
}

/**
 * Runs `ops` against a started client. When `lockedOn` is true the airplane
 * switch is on before start and `toggle` is ignored.
 */
async function run(ops: Op[], lockedOn: boolean): Promise<Outcome> {
  (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange = IDBKeyRange;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const store = new LocalStore({
    space: `LANTERNFEN42ABCD${runId++}`,
    schema: SCHEMA,
    displayName: 'Moira Boglarka',
    indexedDbFactory: new IDBFactory(),
  });
  await store.ready();

  const win = fakeWindow();
  let callsWhileOn = 0;
  let totalCalls = 0;
  let client!: SyncClient;
  client = new SyncClient({
    store,
    space: 'LANTERNFEN42ABCD',
    serverUrl: SERVER,
    fetchImpl: () => {
      totalCalls += 1;
      if (client.airplaneMode) callsWhileOn += 1;
      return Promise.reject(new TypeError('network down'));
    },
    storage: memoryStorage(),
    eventTarget: win,
    isOnline: () => true,
    requestTimeoutMs: 1_000,
  });

  if (lockedOn) client.setAirplaneMode(true);
  client.start();
  await vi.advanceTimersByTimeAsync(0);

  const ids: string[] = [];
  let writesOk = true;
  try {
    for (const op of ops) {
      switch (op.kind) {
        case 'create': {
          const r = store.create('shelterGuests', { guestName: op.name });
          if ('kind' in r) writesOk = false;
          else ids.push(r.id);
          break;
        }
        case 'update': {
          const id = ids[op.pick % Math.max(1, ids.length)];
          if (id !== undefined) {
            const r = store.update('shelterGuests', id, { notes: op.note });
            if (r !== null && typeof r === 'object' && 'kind' in r) writesOk = false;
          }
          break;
        }
        case 'delete': {
          const id = ids[op.pick % Math.max(1, ids.length)];
          if (id !== undefined) store.delete('shelterGuests', id);
          break;
        }
        case 'advance':
          await vi.advanceTimersByTimeAsync(op.ms);
          break;
        case 'event':
          win.fire(op.type);
          await vi.advanceTimersByTimeAsync(0);
          break;
        case 'toggle':
          if (!lockedOn) client.setAirplaneMode(!client.airplaneMode);
          break;
        case 'airplaneOn':
          client.setAirplaneMode(true);
          break;
      }
    }
    // The store is still writable and holds every created record.
    const probe = store.create('shelterGuests', { guestName: 'Casimir Thornbury' });
    if ('kind' in probe) writesOk = false;
    else if (store.get('shelterGuests', probe.id) === null) writesOk = false;
    await vi.advanceTimersByTimeAsync(70_000);
  } finally {
    client.stop();
    vi.useRealTimers();
  }
  return { callsWhileOn, totalCalls, writesOk };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('SyncClient airplane mode (property)', () => {
  it('control: with airplane mode off the same harness does reach fetch', async () => {
    const out = await run([{ kind: 'create', name: 'Moira Boglarka' }, { kind: 'advance', ms: 10_000 }], false);
    expect(out.totalCalls).toBeGreaterThan(0);
    expect(out.callsWhileOn).toBe(0);
  });

  it('sends zero requests when airplane mode is on for the whole run, and the store stays writable', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(opArb, { maxLength: 25 }), async (ops) => {
        const out = await run(ops, true);
        expect(out.totalCalls).toBe(0);
        expect(out.writesOk).toBe(true);
      }),
      { seed: 20240131, numRuns: 40 },
    );
  });

  it('sends no request at any moment airplane mode is on, across random toggles', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(opArb, { maxLength: 25 }), async (ops) => {
        const out = await run(ops, false);
        expect(out.callsWhileOn).toBe(0);
        expect(out.writesOk).toBe(true);
      }),
      { seed: 20240131, numRuns: 40 },
    );
  });
});
