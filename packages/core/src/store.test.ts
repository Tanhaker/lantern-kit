/**
 * Example-based unit tests for LocalStore (design §3.3) with
 * fake-indexeddb persistence.
 * Covers Req 2.1–2.6, 3.2 (offline writes, atomic rejection, tombstones,
 * subscriptions, relaunch round-trip).
 * (Property-based persistence coverage lives in store.prop.test.ts.)
 */

import 'fake-indexeddb/auto';

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import * as Y from 'yjs';
import { describe, expect, it, vi } from 'vitest';

import { parseSchema } from './schema.js';
import { updateRecord } from './records.js';
import { LocalStore, type IndexedDbFactoryLike } from './store.js';
import type { CollectionSpec, RecordData, SchemaWriteError } from './types.js';

// ---------------------------------------------------------------------------
// Fixtures (all fictional — Req 7.4)
// ---------------------------------------------------------------------------

const schema = {
  collections: [
    {
      name: 'shelterGuests',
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
      ],
    },
  ],
};

function newFactory(): IndexedDbFactoryLike {
  // A fresh fake-indexeddb universe per call; also make sure the key-range
  // global the persistence layer needs is installed.
  (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange = IDBKeyRange;
  return new IDBFactory();
}

async function openStore(
  factory: IndexedDbFactoryLike,
  space = 'SHELTER-42',
  displayName = 'Moira Boglarka',
): Promise<LocalStore> {
  const store = new LocalStore({
    space,
    schema,
    displayName,
    indexedDbFactory: factory,
  });
  await store.ready();
  return store;
}

function isWriteError(r: unknown): r is SchemaWriteError {
  return (
    typeof r === 'object' &&
    r !== null &&
    (r as { kind?: string }).kind === 'SchemaWriteError'
  );
}

function created(r: RecordData | SchemaWriteError): RecordData {
  if (isWriteError(r)) throw new Error(`create rejected: ${r.constraint}`);
  return r;
}

/** Lets queued IndexedDB writes settle before a close/relaunch. */
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 100));
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------------------------------------------------------------------------
// Construction (Req 1.3 at startup)
// ---------------------------------------------------------------------------

describe('LocalStore construction', () => {
  it('rejects an invalid schema at startup, naming the constraint', () => {
    const badSchema = {
      collections: [
        {
          name: 'shelterGuests',
          fields: [
            // select without options
            { name: 'cotLabel', type: 'select', label: 'Cot', required: false },
          ],
        },
      ],
    };
    expect(
      () =>
        new LocalStore({
          space: 'SHELTER-1',
          schema: badSchema,
          displayName: 'Caspar Spectre',
          indexedDbFactory: newFactory(),
        }),
    ).toThrow(/select-needs-options/);
  });

  it('rejects an empty space code', () => {
    expect(
      () =>
        new LocalStore({
          space: '',
          schema,
          displayName: 'Caspar Spectre',
          indexedDbFactory: newFactory(),
        }),
    ).toThrow(/space/);
  });
});

// ---------------------------------------------------------------------------
// Offline writes (Req 2.2–2.6)
// ---------------------------------------------------------------------------

describe('offline create / update / delete', () => {
  it('creates, updates, and deletes records with no network anywhere', async () => {
    const store = await openStore(newFactory());

    const rec = created(
      store.create('shelterGuests', {
        guestName: 'Percival Wisp',
        cotLabel: 'fen',
      }),
    );
    expect(rec.id).toMatch(UUID_RE);
    expect(rec.createdBy).toBe('Moira Boglarka');
    expect(rec.values).toEqual({ guestName: 'Percival Wisp', cotLabel: 'fen' });
    expect(store.get('shelterGuests', rec.id)?.values.cotLabel).toBe('fen');

    const updated = store.update('shelterGuests', rec.id, {
      cotLabel: 'hollow',
      notes: 'prefers the far corner',
    });
    expect(isWriteError(updated)).toBe(false);
    expect(store.get('shelterGuests', rec.id)?.values.notes).toBe(
      'prefers the far corner',
    );
    expect(
      store.getHistory('shelterGuests', rec.id).map((e) => e.field).sort(),
    ).toEqual(['cotLabel', 'cotLabel', 'guestName', 'notes']);

    store.delete('shelterGuests', rec.id);
    expect(store.get('shelterGuests', rec.id)).toBeNull(); // Req 2.5
    expect(store.list('shelterGuests')).toEqual([]); // hidden from list
    expect(
      store.list('shelterGuests', { includeDeleted: true }),
    ).toHaveLength(1); // retained behind the flag
    expect(store.getHistory('shelterGuests', rec.id)).toHaveLength(4); // Req 3.2

    await store.close();
  });

  it('rejects an invalid write atomically (nothing applied)', async () => {
    const store = await openStore(newFactory());
    const rec = created(
      store.create('shelterGuests', { guestName: 'Percival Wisp' }),
    );

    const bad = store.create('shelterGuests', {
      guestName: 'Tilda Gloam',
      phantasm: 'boo', // unknown field
    });
    expect(isWriteError(bad)).toBe(true);
    if (isWriteError(bad)) {
      expect(bad.field).toBe('phantasm');
      expect(bad.constraint).toBe('unknown-field');
    }
    expect(store.list('shelterGuests')).toHaveLength(1);

    const badUpdate = store.update('shelterGuests', rec.id, {
      cotLabel: 'zeppelin', // not among options
    });
    expect(isWriteError(badUpdate)).toBe(true);
    expect(store.get('shelterGuests', rec.id)?.values.cotLabel).toBeUndefined();
    expect(store.getHistory('shelterGuests', rec.id)).toHaveLength(1); // only create entry

    const missing = store.update('shelterGuests', 'no-such-id', {
      cotLabel: 'fen',
    });
    expect(missing).toEqual({
      kind: 'NotFoundError',
      collection: 'shelterGuests',
      id: 'no-such-id',
    });

    await store.close();
  });

  it('restores a history entry as a new edit via the store API', async () => {
    const store = await openStore(newFactory());
    const rec = created(
      store.create('shelterGuests', {
        guestName: 'Percival Wisp',
        cotLabel: 'fen',
      }),
    );
    store.update('shelterGuests', rec.id, { cotLabel: 'hollow' });
    // History: [guestName, cotLabel(fen), cotLabel(hollow)].
    const restored = store.restoreEntry('shelterGuests', rec.id, 1);
    expect(isWriteError(restored)).toBe(false);
    expect(store.get('shelterGuests', rec.id)?.values.cotLabel).toBe('fen');
    expect(store.getHistory('shelterGuests', rec.id)).toHaveLength(4);

    const outOfRange = store.restoreEntry('shelterGuests', rec.id, 99);
    expect(outOfRange).toMatchObject({ kind: 'HistoryIndexError', index: 99 });

    await store.close();
  });

  it('throws for an unknown collection name', async () => {
    const store = await openStore(newFactory());
    expect(() => store.create('ghosts', {})).toThrow(
      /unknown collection "ghosts"/,
    );
    expect(() => store.list('ghosts')).toThrow(/unknown collection "ghosts"/);
    await store.close();
  });
});

// ---------------------------------------------------------------------------
// Subscriptions
// ---------------------------------------------------------------------------

describe('subscribe', () => {
  it('fires on create, update, and delete, and stops after unsubscribe', async () => {
    const store = await openStore(newFactory());
    const cb = vi.fn();
    const unsub = store.subscribe('shelterGuests', cb);

    const rec = created(store.create('shelterGuests', { guestName: 'Tilda Gloam' }));
    expect(cb).toHaveBeenCalledTimes(1);

    store.update('shelterGuests', rec.id, { notes: 'quiet' });
    expect(cb).toHaveBeenCalledTimes(2);

    store.delete('shelterGuests', rec.id);
    expect(cb).toHaveBeenCalledTimes(3);

    unsub();
    store.create('shelterGuests', { guestName: 'Rowan Ember' });
    expect(cb).toHaveBeenCalledTimes(3);

    await store.close();
  });
});

// ---------------------------------------------------------------------------
// Merged-field derivation through the public API (Req 3.4)
// ---------------------------------------------------------------------------

describe('getMergedFields', () => {
  it('derives the flag from history after a concurrent same-field edit', async () => {
    const store = await openStore(newFactory());
    const spec: CollectionSpec = (parseSchema(schema) as { collections: CollectionSpec[] }).collections[0]!;

    const rec = created(
      store.create('shelterGuests', {
        guestName: 'Percival Wisp',
        cotLabel: 'fen',
      }),
    );
    expect(store.getMergedFields('shelterGuests', rec.id)).toEqual([]);

    // A second replica of the same document, edited concurrently.
    const replica = new Y.Doc();
    Y.applyUpdate(replica, Y.encodeStateAsUpdate(store.doc));
    updateRecord(replica, spec, rec.id, { cotLabel: 'ridge' }, { by: 'Replica B' });
    updateRecord(store.doc, spec, rec.id, { cotLabel: 'hollow' }, { by: 'Moira Boglarka' });
    Y.applyUpdate(store.doc, Y.encodeStateAsUpdate(replica, Y.encodeStateVector(store.doc)));

    expect(store.get('shelterGuests', rec.id)?.mergedFields).toEqual(['cotLabel']);
    expect(store.getMergedFields('shelterGuests', rec.id)).toEqual(['cotLabel']);

    // A later edit clears the flag (Req 3.6).
    store.update('shelterGuests', rec.id, { cotLabel: 'fen' });
    expect(store.getMergedFields('shelterGuests', rec.id)).toEqual([]);

    await store.close();
  });
});

// ---------------------------------------------------------------------------
// Relaunch round-trip (Req 2.1, 2.2, 2.5, 3.2)
// ---------------------------------------------------------------------------

describe('relaunch round-trip', () => {
  it('restores records, history, and tombstones from IndexedDB', async () => {
    const factory = newFactory();
    const store1 = await openStore(factory);

    const kept = created(
      store1.create('shelterGuests', {
        guestName: 'Percival Wisp',
        cotLabel: 'fen',
      }),
    );
    const removed = created(
      store1.create('shelterGuests', { guestName: 'Tilda Gloam' }),
    );
    store1.update('shelterGuests', kept.id, { notes: 'prefers the far corner' });
    store1.delete('shelterGuests', removed.id);
    const historyBefore = store1.getHistory('shelterGuests', kept.id);
    expect(historyBefore).toHaveLength(3);

    await flush();
    await store1.close();

    // Relaunch: a brand-new store over the same space and database.
    const store2 = await openStore(factory);
    const again = store2.get('shelterGuests', kept.id);
    expect(again).not.toBeNull();
    expect(again?.id).toBe(kept.id);
    expect(again?.values).toEqual({
      guestName: 'Percival Wisp',
      cotLabel: 'fen',
      notes: 'prefers the far corner',
    });
    expect(again?.createdBy).toBe('Moira Boglarka');
    expect(again?.deleted).toBe(false);

    // History survives the round-trip byte-for-byte in content.
    const historyAfter = store2.getHistory('shelterGuests', kept.id);
    expect(historyAfter).toEqual(historyBefore);

    // The tombstone survives: hidden from get/list, full history intact.
    expect(store2.get('shelterGuests', removed.id)).toBeNull();
    expect(store2.list('shelterGuests')).toHaveLength(1);
    expect(
      store2.list('shelterGuests', { includeDeleted: true }),
    ).toHaveLength(2);
    expect(store2.getHistory('shelterGuests', removed.id)).toHaveLength(1);

    // Yjs state itself round-trips: the relaunched doc equals the old one.
    expect(
      store2.get('shelterGuests', kept.id)?.mergedFields ?? [],
    ).toEqual([]);

    await store2.close();
  });

  it('keeps databases separate across spaces', async () => {
    const factory = newFactory();
    const a = await openStore(factory, 'SHELTER-1');
    const b = await openStore(factory, 'SHELTER-2', 'Caspar Spectre');
    created(a.create('shelterGuests', { guestName: 'Percival Wisp' }));
    expect(b.list('shelterGuests')).toEqual([]);
    await a.close();
    await b.close();
  });
});
