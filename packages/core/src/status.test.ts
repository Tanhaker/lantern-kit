import { describe, expect, it } from 'vitest';
import { nextStatus } from './status.js';
import type { SyncStatus } from './types.js';

const synced: SyncStatus = { state: 'synced' };
const pending = (count: number): SyncStatus => ({ state: 'pending', count });
const syncing: SyncStatus = { state: 'syncing' };
const offline: SyncStatus = { state: 'offline' };
const error: SyncStatus = { state: 'error', reason: 'HTTP 500' };

describe('nextStatus', () => {
  it('synced --LOCAL_CHANGE--> pending(count)', () => {
    expect(nextStatus(synced, { type: 'LOCAL_CHANGE', pendingCount: 1 })).toEqual(pending(1));
  });

  it('pending --LOCAL_CHANGE--> pending with updated count', () => {
    expect(nextStatus(pending(1), { type: 'LOCAL_CHANGE', pendingCount: 3 })).toEqual(pending(3));
  });

  it('LOCAL_CHANGE during syncing/offline/error keeps the state', () => {
    for (const s of [syncing, offline, error]) {
      expect(nextStatus(s, { type: 'LOCAL_CHANGE', pendingCount: 2 })).toEqual(s);
    }
  });

  it('pending --PUSH_START/PULL_START--> syncing', () => {
    expect(nextStatus(pending(2), { type: 'PUSH_START' })).toEqual(syncing);
    expect(nextStatus(pending(2), { type: 'PULL_START' })).toEqual(syncing);
  });

  it('synced, offline and error --PULL_START/PUSH_START--> syncing (retry)', () => {
    for (const s of [synced, offline, error]) {
      expect(nextStatus(s, { type: 'PULL_START' })).toEqual(syncing);
      expect(nextStatus(s, { type: 'PUSH_START' })).toEqual(syncing);
    }
  });

  it('syncing --SUCCESS--> synced when nothing is pending', () => {
    expect(nextStatus(syncing, { type: 'SUCCESS', pendingCount: 0 })).toEqual(synced);
  });

  it('syncing --SUCCESS--> pending(count) when edits arrived in flight', () => {
    expect(nextStatus(syncing, { type: 'SUCCESS', pendingCount: 2 })).toEqual(pending(2));
  });

  it('syncing --NO_RESPONSE--> offline', () => {
    expect(nextStatus(syncing, { type: 'NO_RESPONSE' })).toEqual(offline);
  });

  it('syncing --HTTP_ERROR--> error(reason)', () => {
    expect(nextStatus(syncing, { type: 'HTTP_ERROR', reason: 'HTTP 503' })).toEqual({
      state: 'error',
      reason: 'HTTP 503',
    });
  });

  it('offline/error --SUCCESS--> syncing', () => {
    expect(nextStatus(offline, { type: 'SUCCESS', pendingCount: 0 })).toEqual(syncing);
    expect(nextStatus(error, { type: 'SUCCESS', pendingCount: 4 })).toEqual(syncing);
  });

  it('AIRPLANE_ON from every state --> offline', () => {
    for (const s of [synced, pending(3), syncing, offline, error]) {
      expect(nextStatus(s, { type: 'AIRPLANE_ON' })).toEqual(offline);
    }
  });

  it('AIRPLANE_ON does not fold pendingCount into the status', () => {
    expect(nextStatus(pending(5), { type: 'AIRPLANE_ON' })).toEqual({ state: 'offline' });
  });

  it('AIRPLANE_OFF resumes as pending when changes are waiting', () => {
    expect(nextStatus(offline, { type: 'AIRPLANE_OFF', pendingCount: 3 })).toEqual(pending(3));
  });

  it('AIRPLANE_OFF with nothing pending stays offline until retry starts', () => {
    expect(nextStatus(offline, { type: 'AIRPLANE_OFF', pendingCount: 0 })).toEqual(offline);
    expect(nextStatus(offline, { type: 'PULL_START' })).toEqual(syncing);
  });

  it('never yields synced while pendingCount > 0', () => {
    const states = [synced, pending(1), syncing, offline, error];
    for (const s of states) {
      for (const n of [1, 5]) {
        for (const ev of [
          { type: 'LOCAL_CHANGE', pendingCount: n },
          { type: 'SUCCESS', pendingCount: n },
          { type: 'AIRPLANE_OFF', pendingCount: n },
        ] as const) {
          expect(nextStatus(s, ev).state).not.toBe('synced');
        }
      }
    }
  });

  it('full offline cycle: edit, airplane on, airplane off, push, success', () => {
    let s = nextStatus(synced, { type: 'LOCAL_CHANGE', pendingCount: 1 });
    s = nextStatus(s, { type: 'AIRPLANE_ON' });
    expect(s).toEqual(offline);
    s = nextStatus(s, { type: 'AIRPLANE_OFF', pendingCount: 1 });
    expect(s).toEqual(pending(1));
    s = nextStatus(s, { type: 'PUSH_START' });
    s = nextStatus(s, { type: 'SUCCESS', pendingCount: 0 });
    expect(s).toEqual(synced);
  });
});
