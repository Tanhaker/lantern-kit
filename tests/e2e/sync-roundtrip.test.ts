/**
 * Cross-workspace smoke test (Req 7.1).
 *
 * Lives at the repo root because `core` and `server` never import each other.
 * Verifies the client wire format round-trips through the real HTTP entry
 * (ephemeral port, in-memory SyncStore): replica A pushes, replica B pulls,
 * and both converge. All data is fictional.
 */

import 'fake-indexeddb/auto';

import type { AddressInfo } from 'node:net';
import type http from 'node:http';

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  LocalStore,
  SyncClient,
  type FetchLike,
  type IndexedDbFactoryLike,
  type RecordData,
} from '../../packages/core/src/index.js';
import { createHttpServer } from '../../server/src/http.js';
import { InMemorySyncStore } from '../../server/src/sync-store.js';

const SPACE = 'LANTERNFEN42ABCD';
const COLLECTION = 'shelterGuests';

const schema = {
  collections: [
    {
      name: COLLECTION,
      fields: [
        { name: 'guestName', type: 'text', label: 'Guest name', required: true },
        { name: 'notes', type: 'longtext', label: 'Notes', required: false },
      ],
    },
  ],
};

function newFactory(): IndexedDbFactoryLike {
  (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange = IDBKeyRange;
  return new IDBFactory();
}

/** Adapts the platform fetch to the SyncClient's minimal FetchLike. */
const realFetch: FetchLike = async (input, init) => {
  const res = await fetch(input, init);
  return { ok: res.ok, status: res.status, json: () => res.json() as Promise<unknown> };
};

async function waitFor(cond: () => boolean, timeoutMs = 5_000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor: timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
}

function snapshot(store: LocalStore): RecordData[] {
  return store.list(COLLECTION, { includeDeleted: true });
}

describe('client ↔ server wire format (e2e)', () => {
  let server: http.Server;
  let serverUrl: string;
  const cleanup: Array<() => void | Promise<void>> = [];

  beforeEach(async () => {
    server = createHttpServer(new InMemorySyncStore());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    serverUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    for (const fn of cleanup.splice(0).reverse()) await fn();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  async function replica(displayName: string): Promise<{ store: LocalStore; client: SyncClient }> {
    const store = new LocalStore({
      space: SPACE,
      schema,
      displayName,
      indexedDbFactory: newFactory(),
    });
    await store.ready();
    const client = new SyncClient({
      store,
      space: SPACE,
      serverUrl,
      fetchImpl: realFetch,
      storage: null,
      eventTarget: null,
      isOnline: () => true,
    });
    cleanup.push(async () => {
      client.stop();
      await store.close();
    });
    return { store, client };
  }

  it('pushes from one LocalStore replica and converges on a second', async () => {
    const a = await replica('Caspar Spectre');
    const b = await replica('Moira Boglarka');

    const made = a.store.create(COLLECTION, {
      guestName: 'Wren Hollowell',
      notes: 'Cot by the lantern',
    });
    if ('kind' in made) throw new Error(`create rejected: ${made.constraint}`);

    a.client.start();
    await waitFor(() => a.client.status.state === 'synced' && a.client.pendingCount === 0);

    b.client.start();
    await waitFor(() => b.store.get(COLLECTION, made.id) !== null);

    const pulled = b.store.get(COLLECTION, made.id);
    expect(pulled?.values['guestName']).toBe('Wren Hollowell');
    expect(snapshot(b.store)).toEqual(snapshot(a.store));
    expect(b.store.getHistory(COLLECTION, made.id)).toEqual(
      a.store.getHistory(COLLECTION, made.id),
    );
  });
});
