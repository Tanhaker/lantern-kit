/**
 * Example-based unit tests for SyncClient (design §3.5) with Vitest fake
 * timers and a deterministic in-memory mock server.
 * Covers Req 4.6-4.9, 4.14, 5.2-5.6, 5.7-5.10, 6.5.
 */

import 'fake-indexeddb/auto';

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import * as Y from 'yjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fromBase64, toBase64 } from './codec.js';
import { LocalStore } from './store.js';
import {
  SyncClient,
  type FetchLike,
  type SyncStorage,
} from './sync-client.js';

// ---------------------------------------------------------------------------
// Fixtures (fictional only)
// ---------------------------------------------------------------------------

const SPACE = 'LANTERNFEN42ABCD';
const SERVER = 'http://sync.example.test';

const schema = {
  collections: [
    {
      name: 'shelterGuests',
      fields: [
        { name: 'guestName', type: 'text', label: 'Guest name', required: true },
      ],
    },
  ],
};

interface RecordedCall {
  url: string;
  at: number;
  body: { update?: string; stateVector: string };
}

type Mode =
  | { kind: 'ok' }
  | { kind: 'reject' }
  | { kind: 'http'; status: number };

/** Deterministic mock of the sync endpoint backed by a real Y.Doc. */
class MockServer {
  readonly doc = new Y.Doc();
  readonly calls: RecordedCall[] = [];
  mode: Mode = { kind: 'ok' };
  /** When set, responses wait for `release()`. */
  private gate: Promise<void> | null = null;
  private open: (() => void) | null = null;

  hold(): void {
    this.gate = new Promise<void>((resolve) => {
      this.open = resolve;
    });
  }

  release(): void {
    this.open?.();
    this.gate = null;
    this.open = null;
  }

  readonly fetchImpl: FetchLike = async (url, init) => {
    const body = JSON.parse(init.body) as RecordedCall['body'];
    this.calls.push({ url, at: Date.now(), body });
    if (this.gate !== null) await this.gate;
    if (this.mode.kind === 'reject') throw new TypeError('network down');
    if (this.mode.kind === 'http') {
      const status = this.mode.status;
      return {
        ok: false,
        status,
        json: async () => ({ error: 'boom' }),
      };
    }
    if (body.update !== undefined) {
      Y.applyUpdate(this.doc, fromBase64(body.update));
    }
    const diff = Y.encodeStateAsUpdate(this.doc, fromBase64(body.stateVector));
    const sv = Y.encodeStateVector(this.doc);
    return {
      ok: true,
      status: 200,
      json: async () => ({ update: toBase64(diff), stateVector: toBase64(sv) }),
    };
  };
}

function memoryStorage(): SyncStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      data.set(k, v);
    },
  };
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

let store: LocalStore;
let server: MockServer;
let storage: ReturnType<typeof memoryStorage>;
let client: SyncClient;
let online = true;
let n = 0;

beforeEach(async () => {
  (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange = IDBKeyRange;
  store = new LocalStore({
    space: `${SPACE}${n++}`,
    schema,
    displayName: 'Moira Boglarka',
    indexedDbFactory: new IDBFactory(),
  });
  await store.ready();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  server = new MockServer();
  storage = memoryStorage();
  online = true;
  client = new SyncClient({
    store,
    space: SPACE,
    serverUrl: SERVER,
    fetchImpl: server.fetchImpl,
    storage,
    eventTarget: null,
    isOnline: () => online,
  });
});

afterEach(() => {
  client.stop();
  vi.useRealTimers();
});

function addGuest(name = 'Caspar Spectre'): void {
  const r = store.create('shelterGuests', { guestName: name });
  if ('kind' in r) throw new Error(`create rejected: ${r.constraint}`);
}

const tick = async (ms: number): Promise<void> => {
  await vi.advanceTimersByTimeAsync(ms);
};

async function startAndSettle(): Promise<void> {
  client.start();
  await tick(0);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('SyncClient request timeout (connected but no internet)', () => {
  it('abandons a request that never answers, shows offline with the change still queued, and retries', async () => {
    client.stop();
    let calls = 0;
    let answer = false;
    client = new SyncClient({
      store,
      space: SPACE,
      serverUrl: SERVER,
      // Hangs forever, like Wi-Fi with no upstream, until `answer` is set.
      fetchImpl: (input, init) => {
        calls++;
        return answer ? server.fetchImpl(input, init) : new Promise(() => {});
      },
      storage,
      eventTarget: null,
      isOnline: () => true,
      requestTimeoutMs: 1000,
    });
    await startAndSettle();
    // The first pull hangs.
    expect(client.status).toEqual({ state: 'syncing' });
    await tick(1000);
    expect(client.status).toEqual({ state: 'offline' });

    // Saving still works and stays queued while the network is dead.
    addGuest();
    expect(client.pendingCount).toBe(1);
    // Every retry over the dead connection stays "offline", never "syncing".
    for (let t = 0; t < 30; t++) {
      await tick(1000);
      expect(client.status).toEqual({ state: 'offline' });
    }
    expect(client.pendingCount).toBe(1);
    const before = calls;
    expect(before).toBeGreaterThan(1); // retries kept running

    // The connection really comes back: the next retry delivers the change.
    answer = true;
    await tick(60_000);
    expect(calls).toBeGreaterThan(before);
    expect(client.pendingCount).toBe(0);
    expect(client.status).toEqual({ state: 'synced' });
  });
});

describe('SyncClient push/pull scheduling', () => {
  it('sends to POST {serverUrl}/api/sync/{space} only', async () => {
    await startAndSettle();
    addGuest();
    await tick(5000);
    expect(server.calls.length).toBeGreaterThan(1);
    for (const c of server.calls) expect(c.url).toBe(`${SERVER}/api/sync/${SPACE}`);
  });

  it('pushes a local change within 5 s and ends synced', async () => {
    await startAndSettle();
    expect(server.calls).toHaveLength(1);
    addGuest();
    expect(client.pendingCount).toBe(1);
    expect(client.status).toEqual({ state: 'pending', count: 1 });
    await tick(5000);
    expect(server.calls).toHaveLength(2);
    expect(server.calls[1]?.body.update).toBeTypeOf('string');
    expect(client.pendingCount).toBe(0);
    expect(client.status).toEqual({ state: 'synced' });
    expect(server.doc.getMap('collection:shelterGuests').size).toBe(1);
  });

  it('throttles pushes to one per 5 s', async () => {
    await startAndSettle();
    addGuest('Caspar Spectre');
    await tick(0);
    const afterFirst = server.calls.length;
    addGuest('Hollis Marrow');
    await tick(4000);
    expect(server.calls).toHaveLength(afterFirst);
    await tick(1000);
    expect(server.calls).toHaveLength(afterFirst + 1);
    expect(client.pendingCount).toBe(0);
  });

  it('pulls every 15 s with a pull-only body when nothing is pending', async () => {
    await startAndSettle();
    expect(server.calls).toHaveLength(1);
    await tick(15000);
    expect(server.calls).toHaveLength(2);
    await tick(15000);
    expect(server.calls).toHaveLength(3);
    for (const c of server.calls) {
      expect('update' in c.body).toBe(false);
      expect(c.body.stateVector).toBeTypeOf('string');
    }
  });

  it('pulls on focus', async () => {
    const listeners = new Map<string, () => void>();
    client.stop();
    client = new SyncClient({
      store,
      space: SPACE,
      serverUrl: SERVER,
      fetchImpl: server.fetchImpl,
      storage,
      isOnline: () => online,
      eventTarget: {
        addEventListener: (t, l) => listeners.set(t, l),
        removeEventListener: (t) => listeners.delete(t),
      },
    });
    await startAndSettle();
    expect(server.calls).toHaveLength(1);
    listeners.get('focus')?.();
    await tick(0);
    expect(server.calls).toHaveLength(2);
  });

  it('shows offline as soon as the device reports it lost the connection, then recovers on online', async () => {
    const listeners = new Map<string, () => void>();
    client.stop();
    client = new SyncClient({
      store,
      space: SPACE,
      serverUrl: SERVER,
      fetchImpl: server.fetchImpl,
      storage,
      isOnline: () => online,
      eventTarget: {
        addEventListener: (t, l) => listeners.set(t, l),
        removeEventListener: (t) => listeners.delete(t),
      },
    });
    await startAndSettle();
    expect(client.status).toEqual({ state: 'synced' });

    // No waiting for the next 15 s pull: the status changes on the event itself.
    online = false;
    listeners.get('offline')?.();
    expect(client.status).toEqual({ state: 'offline' });
    const callsWhileOffline = server.calls.length;
    await tick(30000);
    expect(server.calls).toHaveLength(callsWhileOffline);
    expect(client.status).toEqual({ state: 'offline' });

    online = true;
    listeners.get('online')?.();
    await tick(0);
    expect(client.status).toEqual({ state: 'synced' });

    client.stop();
    expect(listeners.has('offline')).toBe(false);
  });

  it('applies remote updates without counting them as pending and persists the server state vector', async () => {
    const other = new Y.Doc();
    other.getMap('collection:shelterGuests').set('x', new Y.Map());
    Y.applyUpdate(server.doc, Y.encodeStateAsUpdate(other));
    await startAndSettle();
    expect(store.doc.getMap('collection:shelterGuests').has('x')).toBe(true);
    expect(client.pendingCount).toBe(0);
    expect(client.status).toEqual({ state: 'synced' });
    expect(storage.data.size).toBe(1);
  });
});

describe('SyncClient failures and backoff', () => {
  it('backs off 2,4,8,16,32,60,60 s and resets on success', async () => {
    server.mode = { kind: 'reject' };
    await startAndSettle();
    expect(server.calls).toHaveLength(1);
    expect(client.status).toEqual({ state: 'offline' });

    for (const gap of [2000, 4000, 8000, 16000, 32000, 60000, 60000]) {
      const before = server.calls.length;
      await tick(gap - 1);
      expect(server.calls).toHaveLength(before);
      await tick(1);
      expect(server.calls).toHaveLength(before + 1);
    }

    server.mode = { kind: 'ok' };
    await tick(60000);
    expect(client.status).toEqual({ state: 'synced' });

    // Backoff restarts at 2 s after the success.
    server.mode = { kind: 'reject' };
    await tick(15000);
    const before = server.calls.length;
    await tick(2000);
    expect(server.calls).toHaveLength(before + 1);
  });

  it('reports offline when there is no response, then recovers', async () => {
    server.mode = { kind: 'reject' };
    await startAndSettle();
    expect(client.status).toEqual({ state: 'offline' });
    server.mode = { kind: 'ok' };
    await tick(2000);
    expect(client.status).toEqual({ state: 'synced' });
  });

  it.each([400, 503])('reports error for HTTP %i', async (code) => {
    server.mode = { kind: 'http', status: code };
    await startAndSettle();
    const s = client.status;
    expect(s.state).toBe('error');
    if (s.state === 'error') expect(s.reason).toContain(`HTTP ${code}`);
  });

  it('keeps local writes pending and never throws while the server fails', async () => {
    server.mode = { kind: 'http', status: 500 };
    await startAndSettle();
    expect(() => addGuest()).not.toThrow();
    expect(client.pendingCount).toBe(1);
    expect(client.status.state).toBe('error');
    server.mode = { kind: 'ok' };
    await tick(2000);
    expect(client.status).toEqual({ state: 'synced' });
    expect(client.pendingCount).toBe(0);
  });

  it('forces offline without fetching when navigator.onLine is false', async () => {
    online = false;
    await startAndSettle();
    expect(server.calls).toHaveLength(0);
    expect(client.status).toEqual({ state: 'offline' });
    online = true;
    await tick(2000);
    expect(server.calls).toHaveLength(1);
    expect(client.status).toEqual({ state: 'synced' });
  });
});

describe('SyncClient in-flight accounting', () => {
  it('keeps edits made during a push pending', async () => {
    await startAndSettle();
    addGuest('Caspar Spectre');
    server.hold();
    await tick(0);
    expect(client.status).toEqual({ state: 'syncing' });

    addGuest('Hollis Marrow');
    expect(client.pendingCount).toBe(2);
    server.release();
    await tick(0);

    expect(client.pendingCount).toBe(1);
    expect(client.status).toEqual({ state: 'pending', count: 1 });

    await tick(5000);
    expect(client.pendingCount).toBe(0);
    expect(client.status).toEqual({ state: 'synced' });
    expect(server.doc.getMap('collection:shelterGuests').size).toBe(2);
  });
});

describe('SyncClient airplane mode', () => {
  it('makes zero requests while on, shows offline, and keeps local writes working', async () => {
    await startAndSettle();
    const baseline = server.calls.length;
    client.setAirplaneMode(true);
    expect(client.status).toEqual({ state: 'offline' });

    addGuest('Caspar Spectre');
    addGuest('Hollis Marrow');
    await tick(120000);

    expect(server.calls).toHaveLength(baseline);
    expect(client.status).toEqual({ state: 'offline' });
    expect(client.pendingCount).toBe(2);
    expect(store.list('shelterGuests')).toHaveLength(2);
  });

  it('starting while airplane mode is on sends nothing', async () => {
    client.setAirplaneMode(true);
    await startAndSettle();
    await tick(60000);
    expect(server.calls).toHaveLength(0);
  });

  it('resumes within 5 s of turning off and syncs the offline edits', async () => {
    await startAndSettle();
    client.setAirplaneMode(true);
    addGuest();
    await tick(30000);
    const baseline = server.calls.length;

    client.setAirplaneMode(false);
    expect(client.status).toEqual({ state: 'pending', count: 1 });
    await tick(5000);

    expect(server.calls.length).toBeGreaterThan(baseline);
    expect(client.pendingCount).toBe(0);
    expect(client.status).toEqual({ state: 'synced' });
    expect(server.doc.getMap('collection:shelterGuests').size).toBe(1);
  });

  it('never reports error for the gate rejection of a request already started', async () => {
    await startAndSettle();
    addGuest();
    server.hold();
    await tick(5000);
    client.setAirplaneMode(true);
    server.release();
    await tick(0);
    expect(client.status).toEqual({ state: 'offline' });
  });
});

describe('SyncClient.onChange (Req 14)', () => {
  it('fires with a full snapshot when the status changes', async () => {
    const seen: Array<{ state: string; pendingCount: number; airplaneMode: boolean }> = [];
    client.onChange((s) =>
      seen.push({
        state: s.status.state,
        pendingCount: s.pendingCount,
        airplaneMode: s.airplaneMode,
      }),
    );
    await startAndSettle();
    addGuest();
    expect(seen.at(-1)).toEqual({ state: 'pending', pendingCount: 1, airplaneMode: false });
    await tick(5000);
    expect(seen.at(-1)).toEqual({ state: 'synced', pendingCount: 0, airplaneMode: false });
  });

  it('fires on a pendingCount change while status stays offline, without onStatusChange', async () => {
    client.setAirplaneMode(true);
    await startAndSettle();
    expect(client.status).toEqual({ state: 'offline' });

    const statusCalls = vi.fn();
    const changes: number[] = [];
    client.onStatusChange(statusCalls);
    client.onChange((s) => changes.push(s.pendingCount));

    addGuest('Caspar Spectre');
    addGuest('Tilda Gloam');

    expect(client.status).toEqual({ state: 'offline' });
    expect(statusCalls).not.toHaveBeenCalled();
    expect(changes).toEqual([1, 2]);
  });

  it('fires when airplane mode is toggled while the status is already offline', async () => {
    online = false;
    await startAndSettle();
    expect(client.status).toEqual({ state: 'offline' });

    const changes: boolean[] = [];
    client.onChange((s) => changes.push(s.airplaneMode));
    client.setAirplaneMode(true);
    client.setAirplaneMode(false);
    expect(changes[0]).toBe(true);
    expect(changes.at(-1)).toBe(false);
  });

  it('does not repeat an identical snapshot', async () => {
    const cb = vi.fn();
    client.onChange(cb);
    await startAndSettle();
    const before = cb.mock.calls.length;
    client.setAirplaneMode(false); // no-op: already off
    expect(cb.mock.calls.length).toBe(before);
  });

  it('stops calling after unsubscribe and survives a throwing listener', async () => {
    const cb = vi.fn();
    const off = client.onChange(cb);
    client.onChange(() => {
      throw new Error('listener failure');
    });
    client.setAirplaneMode(true);
    expect(cb).toHaveBeenCalledTimes(1);
    off();
    client.setAirplaneMode(false);
    expect(cb).toHaveBeenCalledTimes(1);
  });
});
