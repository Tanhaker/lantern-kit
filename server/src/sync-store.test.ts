import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { fromBase64, toBase64 } from './codec.js';
import { InMemorySyncStore } from './sync-store.js';

const SPACE = 'LANTERNFENSPACE22';

function makeUpdate(key: string, value: string): Uint8Array {
  const doc = new Y.Doc();
  doc.getMap('collection:guests').set(key, value);
  return Y.encodeStateAsUpdate(doc);
}

describe('codec', () => {
  it('round-trips bytes', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 255]);
    expect(Array.from(fromBase64(toBase64(bytes)))).toEqual(Array.from(bytes));
  });

  it('round-trips empty input', () => {
    expect(fromBase64(toBase64(new Uint8Array())).length).toBe(0);
  });

  it('round-trips a subarray view without leaking surrounding bytes', () => {
    const view = new Uint8Array([9, 9, 1, 2, 3, 9]).subarray(2, 5);
    expect(Array.from(fromBase64(toBase64(view)))).toEqual([1, 2, 3]);
  });
});

describe('InMemorySyncStore', () => {
  it('readAll on an unknown space is empty', async () => {
    expect(await new InMemorySyncStore().readAll(SPACE)).toEqual([]);
  });

  it('append preserves insertion order across calls', async () => {
    const store = new InMemorySyncStore();
    const a = makeUpdate('a', 'Caspar Spectre');
    const b = makeUpdate('b', 'Moira Boglarka');
    const c = makeUpdate('c', 'Whispering Fen Shelter');
    await store.append(SPACE, [a, b]);
    await store.append(SPACE, [c]);
    const all = await store.readAll(SPACE);
    expect(all.map((x) => Array.from(x))).toEqual([a, b, c].map((x) => Array.from(x)));
  });

  it('keeps spaces separate', async () => {
    const store = new InMemorySyncStore();
    await store.append(SPACE, [makeUpdate('a', 'x')]);
    expect(await store.readAll('OTHERSPACE2222')).toEqual([]);
    expect((await store.readAll(SPACE)).length).toBe(1);
  });

  it('compact replaces all rows with one blob equal to Y.mergeUpdates of the originals', async () => {
    const store = new InMemorySyncStore();
    const blobs = [
      makeUpdate('a', 'Caspar Spectre'),
      makeUpdate('b', 'Moira Boglarka'),
      makeUpdate('c', 'Whispering Fen Shelter'),
    ];
    await store.append(SPACE, blobs);
    await store.compact(SPACE);
    const after = await store.readAll(SPACE);
    expect(after.length).toBe(1);
    expect(Array.from(after[0]!)).toEqual(Array.from(Y.mergeUpdates(blobs)));
  });

  it('compact on an empty space is a no-op', async () => {
    const store = new InMemorySyncStore();
    await store.compact(SPACE);
    expect(await store.readAll(SPACE)).toEqual([]);
  });
});
