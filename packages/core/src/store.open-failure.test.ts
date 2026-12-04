/**
 * LocalStore.ready() must reject (not hang) when IndexedDB cannot be opened.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LocalStore, type IndexedDbFactoryLike } from './store.js';

const SCHEMA = {
  collections: [
    {
      name: 'shelterGuests',
      fields: [{ name: 'guestName', type: 'text', label: 'Guest name', required: true }],
    },
  ],
};

const original = (globalThis as { indexedDB?: unknown }).indexedDB;

afterEach(() => {
  (globalThis as { indexedDB?: unknown }).indexedDB = original;
  vi.restoreAllMocks();
});

describe('LocalStore.ready', () => {
  it('rejects when the IndexedDB open fails', async () => {
    // lib0 assigns handlers on the request and waits for one of them to fire.
    const failing = {
      open: () => {
        const req: { onerror?: (e: unknown) => void } = {};
        setTimeout(
          () => req.onerror?.({ target: { error: new Error('open blocked by browser policy') } }),
          0,
        );
        return req;
      },
    } as unknown as IndexedDbFactoryLike;

    // y-indexeddb chains `.then` on the failed open internally and nothing can
    // handle those derived rejections; keep them from failing the test runner.
    const saved = process.listeners('unhandledRejection');
    process.removeAllListeners('unhandledRejection');
    process.on('unhandledRejection', () => {});
    try {
      const store = new LocalStore({
        space: 'LANTERNFEN42FAIL0',
        schema: SCHEMA,
        displayName: 'Moira Boglarka',
        indexedDbFactory: failing,
      });
      await expect(store.ready()).rejects.toBeDefined();
      await new Promise((r) => setTimeout(r, 20));
    } finally {
      process.removeAllListeners('unhandledRejection');
      for (const l of saved) process.on('unhandledRejection', l);
    }
  });
});
