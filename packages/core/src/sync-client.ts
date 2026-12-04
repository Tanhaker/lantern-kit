/**
 * @lantern-kit/core — SyncClient (design §3.5).
 *
 * Background push/pull of Yjs updates to `POST {serverUrl}/api/sync/{space}`.
 * Nothing here is ever awaited by a user action: local writes complete
 * against the LocalStore alone (Req 2.3, 5.10), and every failure is folded
 * into `status` instead of being thrown (Req 4.9).
 *
 * - Push within 5 s of a local change (throttled); pull every 15 s and on
 *   window focus (Req 4.6, 4.7).
 * - Pending accounting uses an in-flight snapshot: a successful push
 *   subtracts only the count taken at push start (Req 4.14, 5.2, 5.3, 5.6).
 * - Failures back off 2 s, 4 s, 8 s ... capped at 60 s, reset on success
 *   (Req 4.8). `navigator.onLine === false` forces `offline` (Req 5.4).
 * - Every request goes through `gatedFetch`, the single choke point for the
 *   airplane-mode switch (Req 5.7-5.10). The flag never touches LocalStore.
 */

import * as Y from 'yjs';

import { fromBase64, toBase64 } from './codec.js';
import { nextStatus } from './status.js';
import type { LocalStore } from './store.js';
import { AirplaneModeError, type SyncStatus } from './types.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const PUSH_THROTTLE_MS = 5_000;
export const PULL_INTERVAL_MS = 15_000;
export const BACKOFF_INITIAL_MS = 2_000;
export const BACKOFF_MAX_MS = 60_000;

/** Byte length of an update that contains no changes. */
const EMPTY_UPDATE_LENGTH = Y.encodeStateAsUpdate(new Y.Doc()).length;

// ---------------------------------------------------------------------------
// Injectable environment
// ---------------------------------------------------------------------------

/** Timer functions; injectable so tests can drive time deterministically. */
export interface SyncTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** Minimal Storage subset (localStorage). */
export interface SyncStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Minimal EventTarget subset (window). */
export interface SyncEventTarget {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export type FetchLike = (
  input: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export interface SyncClientOptions {
  store: LocalStore;
  space: string;
  /** e.g. http://localhost:8787 */
  serverUrl: string;
  /** Injectable fetch; defaults to the platform `fetch`. Always gated. */
  fetchImpl?: FetchLike;
  timers?: SyncTimers;
  /** Defaults to `localStorage` when present. */
  storage?: SyncStorage | null;
  /** Receives `focus` and `online` events; defaults to `window` when present. */
  eventTarget?: SyncEventTarget | null;
  /** Defaults to `navigator.onLine !== false`. */
  isOnline?: () => boolean;
  /**
   * A sync request that has not answered after this long is abandoned and
   * treated like no connection. Defaults to REQUEST_TIMEOUT_MS.
   */
  requestTimeoutMs?: number;
}

/**
 * Wi-Fi with no internet, a captive portal or a very weak signal can leave a
 * request hanging while the browser still reports "online". Without a bound
 * the status would sit on "syncing" forever and no retry would ever run.
 */
export const REQUEST_TIMEOUT_MS = 12_000;

/** The request did not answer within `requestTimeoutMs`. */
class RequestTimeoutError extends Error {}

/**
 * Wraps `fetchImpl` so no request leaves while airplane mode is on.
 * The only place a network call is made.
 */
export function gatedFetch(
  fetchImpl: FetchLike,
  isAirplane: () => boolean,
): FetchLike {
  return (input, init) => {
    if (isAirplane()) return Promise.reject(new AirplaneModeError());
    return fetchImpl(input, init);
  };
}

/** Everything a sync indicator shows, delivered together by `onChange`. */
export interface SyncSnapshot {
  status: SyncStatus;
  pendingCount: number;
  airplaneMode: boolean;
}

function snapshotsEqual(a: SyncSnapshot, b: SyncSnapshot): boolean {
  if (a.pendingCount !== b.pendingCount || a.airplaneMode !== b.airplaneMode) {
    return false;
  }
  const x = a.status;
  const y = b.status;
  if (x.state !== y.state) return false;
  if (x.state === 'pending' && y.state === 'pending') return x.count === y.count;
  if (x.state === 'error' && y.state === 'error') return x.reason === y.reason;
  return true;
}

/** Server answered with a non-2xx status or a malformed body. */
class ServerError extends Error {}

// ---------------------------------------------------------------------------
// Ambient lookups (this package compiles without DOM / Node typings)
// ---------------------------------------------------------------------------

interface Ambient {
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
  fetch?: FetchLike;
  localStorage?: SyncStorage;
  window?: SyncEventTarget;
  navigator?: { onLine?: boolean };
}

function ambient(): Ambient {
  return globalThis as unknown as Ambient;
}

const defaultTimers: SyncTimers = {
  setTimeout: (fn, ms) => {
    const f = ambient().setTimeout;
    if (f === undefined) throw new Error('SyncClient: no setTimeout available.');
    return f(fn, ms);
  },
  clearTimeout: (handle) => {
    ambient().clearTimeout?.(handle);
  },
};

// ---------------------------------------------------------------------------
// SyncClient
// ---------------------------------------------------------------------------

export class SyncClient {
  private readonly store: LocalStore;
  private readonly url: string;
  private readonly fetchGated: FetchLike;
  private readonly timers: SyncTimers;
  private readonly storage: SyncStorage | null;
  private readonly eventTarget: SyncEventTarget | null;
  private readonly isOnline: () => boolean;
  private readonly svKey: string;
  private readonly requestTimeoutMs: number;

  private running = false;
  private airplane = false;
  private inFlight = false;
  private inFlightCount = 0;
  private pending = 0;
  private lastServerStateVector: Uint8Array | null = null;
  private currentStatus: SyncStatus = { state: 'synced' };
  private nextBackoffMs = BACKOFF_INITIAL_MS;
  private lastPushStartedAt = Number.NEGATIVE_INFINITY;

  private pushTimer: unknown = null;
  private pullTimer: unknown = null;
  private retryTimer: unknown = null;
  private readonly listeners = new Set<(s: SyncStatus) => void>();
  private readonly changeListeners = new Set<(s: SyncSnapshot) => void>();
  private lastEmitted: SyncSnapshot | null = null;

  constructor(opts: SyncClientOptions) {
    this.store = opts.store;
    this.url = `${opts.serverUrl.replace(/\/+$/, '')}/api/sync/${encodeURIComponent(opts.space)}`;
    const raw = opts.fetchImpl ?? ((input, init) => {
      const f = ambient().fetch;
      if (f === undefined) return Promise.reject(new Error('fetch is unavailable'));
      return f(input, init);
    });
    this.fetchGated = gatedFetch(raw, () => this.airplane);
    this.timers = opts.timers ?? defaultTimers;
    this.storage =
      opts.storage !== undefined ? opts.storage : (ambient().localStorage ?? null);
    this.eventTarget =
      opts.eventTarget !== undefined ? opts.eventTarget : (ambient().window ?? null);
    this.isOnline =
      opts.isOnline ?? (() => ambient().navigator?.onLine !== false);
    this.svKey = `lantern.sync.sv.${opts.space}`;
    this.requestTimeoutMs = opts.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;

    this.lastServerStateVector = this.loadStateVector();

    // Count only transactions a user caused: local, and not applied by us.
    this.store.doc.on('afterTransaction', this.onTransaction);
  }

  // -- Public API -----------------------------------------------------------

  get status(): SyncStatus {
    return this.currentStatus;
  }

  get pendingCount(): number {
    return this.pending;
  }

  get airplaneMode(): boolean {
    return this.airplane;
  }

  /** Subscribe to status changes. Returns an unsubscribe function. */
  onStatusChange(cb: (s: SyncStatus) => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  /**
   * Subscribe to any change in status, pendingCount, or airplaneMode.
   * Returns an unsubscribe function.
   */
  onChange(cb: (s: SyncSnapshot) => void): () => void {
    this.changeListeners.add(cb);
    return () => {
      this.changeListeners.delete(cb);
    };
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.eventTarget?.addEventListener('focus', this.onFocus);
    this.eventTarget?.addEventListener('online', this.onOnline);
    this.eventTarget?.addEventListener('offline', this.onOffline);
    if (this.airplane) return;
    void this.begin();
  }

  stop(): void {
    this.running = false;
    this.clearAllTimers();
    this.eventTarget?.removeEventListener('focus', this.onFocus);
    this.eventTarget?.removeEventListener('online', this.onOnline);
    this.eventTarget?.removeEventListener('offline', this.onOffline);
  }

  setAirplaneMode(on: boolean): void {
    if (on === this.airplane) return;
    this.airplane = on;
    if (on) {
      this.clearAllTimers();
      this.setStatus({ type: 'AIRPLANE_ON' });
      return;
    }
    this.nextBackoffMs = BACKOFF_INITIAL_MS;
    this.setStatus({ type: 'AIRPLANE_OFF', pendingCount: this.pending });
    if (this.running) this.pushTimer = this.timers.setTimeout(this.fireCycle, 0);
  }

  // -- Internals: events ----------------------------------------------------

  private readonly onTransaction = (tr: Y.Transaction): void => {
    if (!tr.local || tr.origin === 'remote') return;
    if (tr.changed.size === 0 && tr.deleteSet.clients.size === 0) return;
    this.pending += 1;
    this.setStatus({ type: 'LOCAL_CHANGE', pendingCount: this.pending });
    this.schedulePush();
  };

  private readonly onFocus = (): void => {
    if (!this.running || this.airplane || this.retryTimer !== null) return;
    this.clearTimer('pull');
    void this.cycle();
  };

  private readonly onOnline = (): void => {
    if (!this.running || this.airplane) return;
    this.clearTimer('retry');
    this.nextBackoffMs = BACKOFF_INITIAL_MS;
    void this.cycle();
  };

  /**
   * The device lost its connection. Say so at once instead of showing the
   * last "synced" state until the next pull (up to PULL_INTERVAL_MS later);
   * this is the same transition a cycle makes when `isOnline()` is false.
   */
  private readonly onOffline = (): void => {
    if (!this.running || this.airplane) return;
    this.setStatus({ type: 'NO_RESPONSE' });
    this.scheduleRetry();
  };

  private readonly fireCycle = (): void => {
    this.pushTimer = null;
    void this.cycle();
  };

  // -- Internals: status ----------------------------------------------------

  private setStatus(
    event: Parameters<typeof nextStatus>[1],
  ): void {
    const next = nextStatus(this.currentStatus, event);
    const a = this.currentStatus;
    const changed =
      a.state !== next.state ||
      (a.state === 'pending' && next.state === 'pending' && a.count !== next.count) ||
      (a.state === 'error' && next.state === 'error' && a.reason !== next.reason);
    this.currentStatus = next;
    if (changed) {
      for (const cb of [...this.listeners]) {
        try {
          cb(next);
        } catch {
          // A listener failure must never break sync (Req 4.9).
        }
      }
    }
    this.emitChange();
  }

  /** Notify `onChange` subscribers unless the snapshot equals the last one emitted. */
  private emitChange(): void {
    const snap: SyncSnapshot = {
      status: this.currentStatus,
      pendingCount: this.pending,
      airplaneMode: this.airplane,
    };
    const last = this.lastEmitted;
    if (last !== null && snapshotsEqual(last, snap)) return;
    this.lastEmitted = snap;
    for (const cb of [...this.changeListeners]) {
      try {
        cb(snap);
      } catch {
        // A listener failure must never break sync (Req 4.9).
      }
    }
  }

  // -- Internals: timers ----------------------------------------------------

  private clearTimer(which: 'push' | 'pull' | 'retry'): void {
    if (which === 'push' && this.pushTimer !== null) {
      this.timers.clearTimeout(this.pushTimer);
      this.pushTimer = null;
    } else if (which === 'pull' && this.pullTimer !== null) {
      this.timers.clearTimeout(this.pullTimer);
      this.pullTimer = null;
    } else if (which === 'retry' && this.retryTimer !== null) {
      this.timers.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private clearAllTimers(): void {
    this.clearTimer('push');
    this.clearTimer('pull');
    this.clearTimer('retry');
  }

  /** Throttled: at most one push start per PUSH_THROTTLE_MS. */
  private schedulePush(): void {
    if (
      !this.running ||
      this.airplane ||
      this.inFlight ||
      this.pushTimer !== null ||
      this.retryTimer !== null
    ) {
      return;
    }
    const wait = Math.max(0, this.lastPushStartedAt + PUSH_THROTTLE_MS - Date.now());
    this.pushTimer = this.timers.setTimeout(this.fireCycle, wait);
  }

  private schedulePull(): void {
    this.clearTimer('pull');
    this.pullTimer = this.timers.setTimeout(() => {
      this.pullTimer = null;
      void this.cycle();
    }, PULL_INTERVAL_MS);
  }

  private scheduleRetry(): void {
    this.clearTimer('push');
    this.clearTimer('pull');
    this.clearTimer('retry');
    const delay = this.nextBackoffMs;
    this.nextBackoffMs = Math.min(delay * 2, BACKOFF_MAX_MS);
    this.retryTimer = this.timers.setTimeout(() => {
      this.retryTimer = null;
      void this.cycle();
    }, delay);
  }

  // -- Internals: persistence of lastServerStateVector ----------------------

  private loadStateVector(): Uint8Array | null {
    try {
      const raw = this.storage?.getItem(this.svKey) ?? null;
      return raw === null ? null : fromBase64(raw);
    } catch {
      return null;
    }
  }

  private saveStateVector(sv: Uint8Array): void {
    try {
      this.storage?.setItem(this.svKey, toBase64(sv));
    } catch {
      // Storage full or unavailable: next start re-downloads; no data lost.
    }
  }

  // -- Internals: the sync cycle --------------------------------------------

  /** Startup: find edits made before a restart, then run the first cycle. */
  private async begin(): Promise<void> {
    try {
      await this.store.ready();
    } catch {
      // Persistence trouble must not stop sync.
    }
    if (!this.running) return;
    if (this.pending === 0) {
      const diff = Y.encodeStateAsUpdate(
        this.store.doc,
        this.lastServerStateVector ?? undefined,
      );
      if (diff.length > EMPTY_UPDATE_LENGTH) {
        this.pending = 1;
        this.setStatus({ type: 'LOCAL_CHANGE', pendingCount: this.pending });
      }
    }
    await this.cycle();
  }

  /**
   * Runs one request, rejecting with RequestTimeoutError if it has not settled
   * within `requestTimeoutMs`. A late answer from an abandoned request is
   * ignored; its content is pushed or pulled again by the next cycle.
   */
  private withTimeout<T>(run: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const timer = this.timers.setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new RequestTimeoutError('Sync request timed out'));
      }, this.requestTimeoutMs);
      run().then(
        (value) => {
          if (settled) return;
          settled = true;
          this.timers.clearTimeout(timer);
          resolve(value);
        },
        (err: unknown) => {
          if (settled) return;
          settled = true;
          this.timers.clearTimeout(timer);
          reject(err);
        },
      );
    });
  }

  /** One push (when pending) or pull-only request. Never throws. */
  private async cycle(): Promise<void> {
    if (!this.running || this.airplane || this.inFlight) return;
    this.clearTimer('push');

    if (!this.isOnline()) {
      this.setStatus({ type: 'NO_RESPONSE' });
      this.scheduleRetry();
      return;
    }

    const doc = this.store.doc;
    this.inFlight = true;
    this.inFlightCount = this.pending;
    const pushing = this.inFlightCount > 0;
    if (pushing) this.lastPushStartedAt = Date.now();
    // A retry while offline is a quiet probe: keep saying "offline" until a
    // request actually gets through, instead of flashing "syncing" on every
    // attempt over a dead connection.
    const startEvent = { type: pushing ? 'PUSH_START' : 'PULL_START' } as const;
    const quietProbe = this.currentStatus.state === 'offline';
    if (!quietProbe) this.setStatus(startEvent);

    let failed = false;
    try {
      const body: { update?: string; stateVector: string } = {
        stateVector: toBase64(Y.encodeStateVector(doc)),
      };
      if (pushing) {
        body.update = toBase64(
          Y.encodeStateAsUpdate(doc, this.lastServerStateVector ?? undefined),
        );
      }
      const json = await this.withTimeout(async () => {
        const res = await this.fetchGated(this.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (!res.ok) {
          let detail = '';
          try {
            const j = (await res.json()) as { error?: unknown };
            if (typeof j.error === 'string') detail = `: ${j.error}`;
          } catch {
            // Body unreadable; the status code alone is the reason.
          }
          throw new ServerError(`HTTP ${res.status}${detail}`);
        }
        return (await res.json()) as { update?: unknown; stateVector?: unknown };
      });
      if (typeof json.update !== 'string' || typeof json.stateVector !== 'string') {
        throw new ServerError('Malformed sync response');
      }
      let serverSv: Uint8Array;
      try {
        const update = fromBase64(json.update);
        serverSv = fromBase64(json.stateVector);
        Y.applyUpdate(doc, update, 'remote');
      } catch {
        throw new ServerError('Invalid sync response');
      }
      this.lastServerStateVector = serverSv;
      this.saveStateVector(serverSv);
      // Subtract only what this push covered; later local writes stay pending.
      this.pending = Math.max(0, this.pending - this.inFlightCount);
      this.nextBackoffMs = BACKOFF_INITIAL_MS;
      this.inFlight = false;
      // The quiet probe got through: it is a real sync, so record its start.
      if (quietProbe && !this.airplane) this.setStatus(startEvent);
      this.setStatus(
        this.airplane
          ? { type: 'AIRPLANE_ON' }
          : { type: 'SUCCESS', pendingCount: this.pending },
      );
    } catch (e) {
      this.inFlight = false;
      if (e instanceof AirplaneModeError || this.airplane) {
        // Intentional, never an error. Loops stay suspended until toggled off.
        this.setStatus({ type: 'AIRPLANE_ON' });
        return;
      }
      failed = true;
      if (e instanceof ServerError) {
        this.setStatus({ type: 'HTTP_ERROR', reason: e.message });
      } else {
        // fetch rejects (TypeError) when there is no response at all.
        this.setStatus({ type: 'NO_RESPONSE' });
      }
    } finally {
      this.inFlight = false;
      this.inFlightCount = 0;
    }

    if (!this.running || this.airplane) return;
    if (failed) {
      this.scheduleRetry();
      return;
    }
    this.schedulePull();
    if (this.pending > 0) this.schedulePush();
  }
}
