import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { fromBase64, toBase64 } from './codec.js';
import { handleSync } from './handle-sync.js';
import { InMemorySyncStore } from './sync-store.js';

const SPACE = 'LANTERNFENSPACE22'; // 17 chars, valid base32
const SPACE_16 = 'LANTERNFENSPACE2'; // 16 chars

function makeUpdate(key: string, value: string): Uint8Array {
  const doc = new Y.Doc();
  doc.getMap('collection:guests').set(key, value);
  return Y.encodeStateAsUpdate(doc);
}

const emptySV = toBase64(Y.encodeStateVector(new Y.Doc()));

describe('handleSync', () => {
  it('200 push: stores the update and returns diff and state vector', async () => {
    const store = new InMemorySyncStore();
    const update = makeUpdate('a', 'fictional guest');
    const res = await handleSync(store)(SPACE, { update: toBase64(update), stateVector: emptySV });
    expect(res.code).toBe(200);
    if (res.code !== 200) return;
    const replica = new Y.Doc();
    Y.applyUpdate(replica, fromBase64(res.update));
    expect(replica.getMap('collection:guests').get('a')).toBe('fictional guest');
    expect(Array.from(fromBase64(res.stateVector))).toEqual(
      Array.from(Y.encodeStateVectorFromUpdate(update)),
    );
    expect(await store.readAll(SPACE)).toHaveLength(1);
  });

  it('200 pull-only: returns stored data without writing to the store', async () => {
    const store = new InMemorySyncStore();
    await store.append(SPACE, [makeUpdate('b', 'pulled')]);
    const res = await handleSync(store)(SPACE, { stateVector: emptySV });
    expect(res.code).toBe(200);
    if (res.code !== 200) return;
    const replica = new Y.Doc();
    Y.applyUpdate(replica, fromBase64(res.update));
    expect(replica.getMap('collection:guests').get('b')).toBe('pulled');
    expect(await store.readAll(SPACE)).toHaveLength(1);
  });

  it('empty update is treated as pull-only and is not appended', async () => {
    const store = new InMemorySyncStore();
    const empty = Y.encodeStateAsUpdate(new Y.Doc());
    const res = await handleSync(store)(SPACE, { update: toBase64(empty), stateVector: emptySV });
    expect(res.code).toBe(200);
    expect(await store.readAll(SPACE)).toHaveLength(0);
  });

  it('pull on an unknown space returns an empty diff', async () => {
    const res = await handleSync(new InMemorySyncStore())(SPACE, { stateVector: emptySV });
    expect(res.code).toBe(200);
  });

  it('only returns what the client state vector lacks', async () => {
    const store = new InMemorySyncStore();
    const update = makeUpdate('c', 'known');
    await store.append(SPACE, [update]);
    const sv = toBase64(Y.encodeStateVectorFromUpdate(update));
    const res = await handleSync(store)(SPACE, { stateVector: sv });
    expect(res.code).toBe(200);
    if (res.code !== 200) return;
    const replica = new Y.Doc();
    Y.applyUpdate(replica, fromBase64(res.update));
    expect(replica.getMap('collection:guests').size).toBe(0);
  });

  it.each(['SHORT', 'lanternfenspace22', 'LANTERN1890SPACE22', ''])(
    '400 invalid space %j without touching the store',
    async (space) => {
      const store = new InMemorySyncStore();
      let touched = false;
      const spy = {
        append: async () => void (touched = true),
        readAll: async () => ((touched = true), []),
        compact: async () => void (touched = true),
      };
      void store;
      const res = await handleSync(spy)(space, { stateVector: emptySV });
      expect(res.code).toBe(400);
      expect(touched).toBe(false);
    },
  );

  it.each([null, 'text', 42, [], {}, { stateVector: 5 }, { stateVector: emptySV, update: 7 }])(
    '400 malformed body %j',
    async (body) => {
      const res = await handleSync(new InMemorySyncStore())(SPACE, body);
      expect(res.code).toBe(400);
    },
  );

  it('400 invalid base64 in stateVector or update', async () => {
    const store = new InMemorySyncStore();
    const h = handleSync(store);
    expect((await h(SPACE, { stateVector: '***not base64***' })).code).toBe(400);
    expect((await h(SPACE, { stateVector: emptySV, update: 'abc' })).code).toBe(400);
    expect(await store.readAll(SPACE)).toHaveLength(0);
  });

  it('400 when update is base64 but not a Yjs update; nothing stored', async () => {
    const store = new InMemorySyncStore();
    const res = await handleSync(store)(SPACE, {
      update: toBase64(new Uint8Array([255, 255, 255, 255])),
      stateVector: emptySV,
    });
    expect(res.code).toBe(400);
    expect(await store.readAll(SPACE)).toHaveLength(0);
  });

  it('processes a valid 16-char code normally', async () => {
    const store = new InMemorySyncStore();
    const res = await handleSync(store)(SPACE_16, {
      update: toBase64(makeUpdate('d', 'ok')),
      stateVector: emptySV,
    });
    expect(res.code).toBe(200);
    expect(await store.readAll(SPACE_16)).toHaveLength(1);
  });

  it('compacts a space once it exceeds the threshold', async () => {
    const store = new InMemorySyncStore();
    const h = handleSync(store);
    for (let i = 0; i < 201; i++) {
      await h(SPACE, { update: toBase64(makeUpdate(`k${i}`, 'v')), stateVector: emptySV });
    }
    expect((await store.readAll(SPACE)).length).toBeLessThan(201);
    const res = await h(SPACE, { stateVector: emptySV });
    expect(res.code).toBe(200);
  });
});
