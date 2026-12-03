import type { AddressInfo } from 'node:net';
import type http from 'node:http';
import * as Y from 'yjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fromBase64, toBase64 } from './codec.js';
import { createHttpServer } from './http.js';
import { InMemorySyncStore } from './sync-store.js';

const SPACE = 'ABCDEFGHJK';

class CountingStore extends InMemorySyncStore {
  appends = 0;
  override async append(space: string, blobs: Uint8Array[]): Promise<void> {
    this.appends++;
    return super.append(space, blobs);
  }
}

let server: http.Server;
let base: string;
const store = new CountingStore();

beforeAll(async () => {
  server = createHttpServer(store);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

function post(space: string, body: string): Promise<Response> {
  return fetch(`${base}/api/sync/${space}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
  });
}

const emptySV = toBase64(Y.encodeStateVector(new Y.Doc()));

describe('http entry', () => {
  it('200 on push and returns merged state', async () => {
    const doc = new Y.Doc();
    doc.getMap('m').set('name', 'Fictional Fox');
    const res = await post(
      SPACE,
      JSON.stringify({ update: toBase64(Y.encodeStateAsUpdate(doc)), stateVector: emptySV }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    const json = (await res.json()) as { update: string; stateVector: string };
    const other = new Y.Doc();
    Y.applyUpdate(other, fromBase64(json.update));
    expect(other.getMap('m').get('name')).toBe('Fictional Fox');
    expect(store.appends).toBe(1);
  });

  it('200 on pull-only without writing to the store', async () => {
    const before = store.appends;
    const res = await post(SPACE, JSON.stringify({ stateVector: emptySV }));
    expect(res.status).toBe(200);
    expect(store.appends).toBe(before);
  });

  it('400 on invalid space', async () => {
    const res = await post('short', JSON.stringify({ stateVector: emptySV }));
    expect(res.status).toBe(400);
  });

  it('400 on malformed body', async () => {
    expect((await post(SPACE, '{not json')).status).toBe(400);
    expect((await post(SPACE, '[]')).status).toBe(400);
  });

  it('400 on invalid base64', async () => {
    const res = await post(SPACE, JSON.stringify({ update: '!!!', stateVector: emptySV }));
    expect(res.status).toBe(400);
  });

  it('answers OPTIONS preflight with CORS headers', async () => {
    const res = await fetch(`${base}/api/sync/${SPACE}`, { method: 'OPTIONS' });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('access-control-allow-methods')).toContain('POST');
    expect(res.headers.get('access-control-allow-headers')).toContain('content-type');
  });
});
