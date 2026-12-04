/**
 * Property-based test for the sync request timeout.
 *
 * **Property 1: Expected Behavior** - a request that never answers leaves
 * `syncing`, the status goes to `offline`, `inFlight` is cleared, a retry is
 * scheduled, and no pending change is lost.
 *
 * **Validates: Requirements 2.4, 3.1**
 *
 * Fake timers drive the SyncClient; the fetch stub returns a promise that
 * never settles. All names are fictional.
 */

import 'fake-indexeddb/auto';

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LocalStore } from './store.js';
import { BACKOFF_INITIAL_MS, SyncClient, type SyncStorage } from './sync-client.js';

const SCHEMA = {
  collections: [
    {
      name: 'shelterGuests',
      fields: [{ name: 'guestName', type: 'text', label: 'Guest name', required: true }],
    },
  ],
};
const NAMES = ['Moira Boglarka', 'Tove Lindqvist', 'Ansel Okonkwo-Reyes', 'Pilar Vandenberg'];

function memoryStorage(): SyncStorage {
  const data = new Map<string, string>();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      data.set(k, v);
    },
  };
}

let runId = 0;

afterEach(() => {
  vi.useRealTimers();
});

describe('SyncClient request timeout (property)', () => {
  it('abandons a hung request, goes offline, retries, and keeps every pending change', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 100, max: 20_000 }),
        fc.array(fc.constantFrom(...NAMES), { minLength: 1, maxLength: 5 }),
        fc.array(fc.constantFrom(...NAMES), { maxLength: 3 }),
        async (timeoutMs, before, during) => {
          (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange = IDBKeyRange;
          vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
          const store = new LocalStore({
            space: `LANTERNFEN42TIME${runId++}`,
            schema: SCHEMA,
            displayName: 'Moira Boglarka',
            indexedDbFactory: new IDBFactory(),
          });
          await store.ready();

          let calls = 0;
          const client = new SyncClient({
            store,
            space: 'LANTERNFEN42TIME',
            serverUrl: 'http://sync.example.test',
            fetchImpl: () => {
              calls += 1;
              return new Promise(() => {}); // hangs forever
            },
            storage: memoryStorage(),
            eventTarget: null,
            isOnline: () => true,
            requestTimeoutMs: timeoutMs,
          });

          try {
            for (const name of before) store.create('shelterGuests', { guestName: name });
            const pendingBefore = client.pendingCount;
            expect(pendingBefore).toBe(before.length);

            client.start();
            await vi.advanceTimersByTimeAsync(0);
            expect(calls).toBe(1);
            expect(client.status.state).toBe('syncing');

            // Writes while the request hangs are never blocked or dropped.
            for (const name of during) store.create('shelterGuests', { guestName: name });
            const pendingHung = client.pendingCount;
            expect(pendingHung).toBe(before.length + during.length);

            await vi.advanceTimersByTimeAsync(timeoutMs - 1);
            expect(client.status.state).not.toBe('offline');

            await vi.advanceTimersByTimeAsync(1);
            expect(client.status.state).toBe('offline');
            expect((client as unknown as { inFlight: boolean }).inFlight).toBe(false);
            expect(client.pendingCount).toBe(pendingHung);
            expect(store.list('shelterGuests').length).toBe(before.length + during.length);

            // A retry is scheduled: after the first backoff a new request starts.
            await vi.advanceTimersByTimeAsync(BACKOFF_INITIAL_MS);
            expect(calls).toBe(2);
            expect(client.pendingCount).toBe(pendingHung);
          } finally {
            client.stop();
            vi.useRealTimers();
          }
        },
      ),
      { seed: 20240131, numRuns: 25 },
    );
  });
});
