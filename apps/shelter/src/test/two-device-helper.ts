/**
 * Two_Device_Helper: two `LocalStore` replicas, each over its own
 * fake-indexeddb `IDBFactory`, exchanging Yjs updates in memory.
 * Modeled on packages/core/src/test/harness.ts, fixed at two replicas and
 * without partitions. App-local test infrastructure: not exported from
 * any package barrel and adds nothing to Core.
 */

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import * as Y from 'yjs';
import { LocalStore, type SchemaSpec } from '@lantern-kit/core';

export interface TwoDevicesOptions {
  schema: SchemaSpec;
  /** Display name for replica `a` and replica `b`. */
  displayNames: readonly [string, string];
  /** Seed for delivery order and duplicate deliveries. */
  seed: number;
}

export interface TwoDevices {
  a: LocalStore;
  b: LocalStore;
  /**
   * Delivers every undelivered update from each side to the other with
   * origin 'remote', in seeded order, with seeded duplicate deliveries.
   */
  exchange(): void;
  /** Closes both stores. Safe to call more than once. */
  close(): Promise<void>;
}

/** mulberry32: small seeded PRNG. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Delivery {
  from: 0 | 1;
  update: Uint8Array;
}

export async function createTwoDevices(
  opts: TwoDevicesOptions,
): Promise<TwoDevices> {
  (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange = IDBKeyRange;
  const rng = mulberry32(opts.seed);

  const make = (displayName: string): LocalStore =>
    new LocalStore({
      space: 'SHELTER-TWO-DEVICES',
      schema: opts.schema,
      displayName,
      indexedDbFactory: new IDBFactory(),
    });

  const stores: [LocalStore, LocalStore] = [
    make(opts.displayNames[0]),
    make(opts.displayNames[1]),
  ];
  const outboxes: [Uint8Array[], Uint8Array[]] = [[], []];

  stores.forEach((store, i) => {
    store.doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin === 'remote') return;
      outboxes[i as 0 | 1].push(update);
    });
  });

  await Promise.all(stores.map((s) => s.ready()));

  let closed = false;

  return {
    a: stores[0],
    b: stores[1],
    exchange(): void {
      const pool: Delivery[] = [];
      for (const from of [0, 1] as const) {
        const box = outboxes[from];
        while (box.length > 0) pool.push({ from, update: box.shift()! });
      }
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = pool[i]!;
        pool[i] = pool[j]!;
        pool[j] = tmp;
      }
      for (const { from, update } of pool) {
        const target = stores[from === 0 ? 1 : 0];
        Y.applyUpdate(target.doc, update, 'remote');
        if (rng() < 0.3) Y.applyUpdate(target.doc, update, 'remote');
      }
    },
    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      await Promise.all(stores.map((s) => s.close()));
    },
  };
}
