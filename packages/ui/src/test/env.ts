/**
 * Test environment helpers: a fresh fake-indexeddb universe, an in-memory
 * Storage for SpaceManager, and a fictional schema. All data is fictional.
 */
import 'fake-indexeddb/auto';

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { SpaceManager, type SpaceStorage } from '@lantern-kit/core';

export const SPACE_CODE = 'WHISPERFEN234567A';

export const schema = {
  collections: [
    {
      name: 'guests',
      fields: [
        { name: 'guestName', type: 'text', label: 'Guest name', required: true },
        { name: 'notes', type: 'longtext', label: 'Notes', required: false },
        {
          name: 'cot',
          type: 'select',
          label: 'Cot',
          required: false,
          options: ['fen', 'hollow', 'ridge'],
        },
        {
          name: 'needs',
          type: 'multiselect',
          label: 'Needs',
          required: false,
          options: ['blanket', 'lamp', 'tea'],
        },
        { name: 'age', type: 'number', label: 'Age', required: false },
        { name: 'checkedIn', type: 'boolean', label: 'Checked in', required: false },
        { name: 'where', type: 'geo', label: 'Where', required: false },
      ],
    },
  ],
};

/** Replace the ambient IndexedDB with a brand-new, empty one. */
export function freshIndexedDb(): void {
  (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange = IDBKeyRange;
  (globalThis as { indexedDB?: unknown }).indexedDB = new IDBFactory();
}

export function memoryStorage(): SpaceStorage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

export function joinedManager(
  displayName = 'Caspar Spectre',
  code = SPACE_CODE,
): SpaceManager {
  const m = new SpaceManager({ storage: memoryStorage() });
  const r = m.join(code, displayName);
  if ('kind' in r) throw new Error(`join failed: ${r.message}`);
  return m;
}

/** Lets queued IndexedDB writes settle. */
export function flush(ms = 50): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
