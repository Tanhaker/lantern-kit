/**
 * Sync status state machine (design §3.5, Req 5.1, 5.6, 5.8, 5.9).
 *
 * `nextStatus` is a pure function. Events that depend on the number of
 * unsynced local changes carry `pendingCount`, so the machine can never
 * report `synced` while changes are unsynced.
 */
import type { SyncStatus } from './types.js';

export type StatusEvent =
  | { type: 'LOCAL_CHANGE'; pendingCount: number }
  | { type: 'PUSH_START' }
  | { type: 'PULL_START' }
  | { type: 'SUCCESS'; pendingCount: number }
  | { type: 'NO_RESPONSE' }
  | { type: 'HTTP_ERROR'; reason: string }
  | { type: 'AIRPLANE_ON' }
  | { type: 'AIRPLANE_OFF'; pendingCount: number };

/** `synced` when nothing is unsynced, otherwise `pending(count)`. */
function settled(pendingCount: number): SyncStatus {
  return pendingCount > 0 ? { state: 'pending', count: pendingCount } : { state: 'synced' };
}

export function nextStatus(current: SyncStatus, event: StatusEvent): SyncStatus {
  switch (event.type) {
    case 'LOCAL_CHANGE':
      // A request in flight, or a known-bad connection, keeps its state; the
      // count stays readable separately and is applied on SUCCESS.
      if (current.state === 'synced' || current.state === 'pending') {
        return settled(event.pendingCount);
      }
      return current;

    case 'PUSH_START':
    case 'PULL_START':
      return { state: 'syncing' };

    case 'SUCCESS':
      if (current.state === 'offline' || current.state === 'error') {
        return { state: 'syncing' };
      }
      return settled(event.pendingCount);

    case 'NO_RESPONSE':
      return { state: 'offline' };

    case 'HTTP_ERROR':
      return { state: 'error', reason: event.reason };

    case 'AIRPLANE_ON':
      return { state: 'offline' };

    case 'AIRPLANE_OFF':
      // Resume as pending when changes are waiting; otherwise stay offline
      // until the retry (within 5 s) starts a request.
      if ((current.state === 'offline' || current.state === 'synced') && event.pendingCount > 0) {
        return { state: 'pending', count: event.pendingCount };
      }
      return current;
  }
}
