import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createPool, migrate, type Pool } from './db.js';
import { POSTGRES_COMPACTION_THRESHOLD, PostgresSyncStore } from './sync-store.js';

/** One small fictional Yjs update that sets a key. */
function makeUpdate(key: string, value: string): Uint8Array {
  const doc = new Y.Doc();
  doc.getMap('m').set(key, value);
  return Y.encodeStateAsUpdate(doc);
}

function mergedKeys(blobs: Uint8Array[]): string[] {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Y.mergeUpdates(blobs));
  return [...doc.getMap('m').keys()].sort();
}

let counter = 0;
function freshSpace(): string {
  counter += 1;
  return `TESTSPACE${Date.now().toString(36).toUpperCase()}${counter}`;
}

describe.skipIf(!process.env.DATABASE_URL)('PostgresSyncStore (integration)', () => {
  let pool: Pool;

  beforeAll(async () => {
    pool = createPool(process.env.DATABASE_URL as string);
    await migrate(pool);
  });

  afterAll(async () => {
    await pool.query("DELETE FROM updates WHERE space LIKE 'TESTSPACE%'");
    await pool.end();
  });

  it('appends in one call and reads back in insertion order', async () => {
    const store = new PostgresSyncStore(pool);
    const space = freshSpace();
    const blobs = [makeUpdate('a', '1'), makeUpdate('b', '2'), makeUpdate('c', '3')];
    await store.append(space, blobs.slice(0, 2));
    await store.append(space, blobs.slice(2));
    const out = await store.readAll(space);
    expect(out).toEqual(blobs);
  });

  it('compacts a space that exceeds the row threshold without losing data', async () => {
    const store = new PostgresSyncStore(pool);
    const space = freshSpace();
    const keys: string[] = [];
    for (let i = 0; i <= POSTGRES_COMPACTION_THRESHOLD; i++) {
      keys.push(`k${String(i).padStart(3, '0')}`);
      await store.append(space, [makeUpdate(keys[i]!, 'v')]);
    }
    const rows = await store.readAll(space);
    expect(rows.length).toBeLessThan(POSTGRES_COMPACTION_THRESHOLD);
    expect(mergedKeys(rows)).toEqual([...keys].sort());
    // ~200 sequential round trips: a hosted database needs far more than the 5s default.
  }, 120_000);

  it('keeps a row appended while compaction is running', async () => {
    const space = freshSpace();
    const writer = new PostgresSyncStore(pool);
    const late = makeUpdate('late', 'x');
    const store = new PostgresSyncStore(pool, {
      afterCompactRead: async () => {
        await writer.append(space, [late]);
      },
    });
    await writer.append(space, [makeUpdate('a', '1'), makeUpdate('b', '2'), makeUpdate('c', '3')]);
    await store.compact(space);
    const rows = await writer.readAll(space);
    expect(rows).toHaveLength(2);
    expect(mergedKeys(rows)).toEqual(['a', 'b', 'c', 'late']);
  });
});
