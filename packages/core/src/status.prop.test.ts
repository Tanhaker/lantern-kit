/**
 * Property-based test for the sync status state machine (preservation).
 *
 * **Property 2: Preservation** - for random event sequences, the state is
 * always one of synced, pending, syncing, offline, error, and `synced` never
 * occurs while the number of unsynced changes is above zero.
 *
 * **Validates: Requirements 3.1, 3.5**
 *
 * The model keeps its own unsynced counter, the way SyncClient does: a local
 * change adds one, a successful request subtracts at most what is unsynced.
 * Every event that depends on the count carries the model's current value.
 */

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { nextStatus, type StatusEvent } from './status.js';
import type { SyncStatus } from './types.js';

type Step =
  | { kind: 'local' }
  | { kind: 'push' }
  | { kind: 'pull' }
  | { kind: 'success'; covered: number }
  | { kind: 'noResponse' }
  | { kind: 'httpError'; reason: string }
  | { kind: 'airplaneOn' }
  | { kind: 'airplaneOff' };

const STATES = ['synced', 'pending', 'syncing', 'offline', 'error'] as const;

const stepArb: fc.Arbitrary<Step> = fc.oneof(
  { weight: 4, arbitrary: fc.constant<Step>({ kind: 'local' }) },
  { weight: 2, arbitrary: fc.constant<Step>({ kind: 'push' }) },
  { weight: 2, arbitrary: fc.constant<Step>({ kind: 'pull' }) },
  { weight: 4, arbitrary: fc.nat(5).map<Step>((covered) => ({ kind: 'success', covered })) },
  { weight: 2, arbitrary: fc.constant<Step>({ kind: 'noResponse' }) },
  {
    weight: 2,
    arbitrary: fc
      .constantFrom('HTTP 500', 'HTTP 503: boom', 'Malformed sync response')
      .map<Step>((reason) => ({ kind: 'httpError', reason })),
  },
  { weight: 1, arbitrary: fc.constant<Step>({ kind: 'airplaneOn' }) },
  { weight: 2, arbitrary: fc.constant<Step>({ kind: 'airplaneOff' }) },
);

describe('status state machine (property)', () => {
  it('stays within the five states and never reports synced while changes are unsynced', () => {
    fc.assert(
      fc.property(fc.array(stepArb, { maxLength: 80 }), (steps) => {
        let status: SyncStatus = { state: 'synced' };
        let pending = 0;

        for (const step of steps) {
          let event: StatusEvent;
          switch (step.kind) {
            case 'local':
              pending += 1;
              event = { type: 'LOCAL_CHANGE', pendingCount: pending };
              break;
            case 'push':
              event = { type: 'PUSH_START' };
              break;
            case 'pull':
              event = { type: 'PULL_START' };
              break;
            case 'success':
              pending -= Math.min(pending, step.covered);
              event = { type: 'SUCCESS', pendingCount: pending };
              break;
            case 'noResponse':
              event = { type: 'NO_RESPONSE' };
              break;
            case 'httpError':
              event = { type: 'HTTP_ERROR', reason: step.reason };
              break;
            case 'airplaneOn':
              event = { type: 'AIRPLANE_ON' };
              break;
            case 'airplaneOff':
              event = { type: 'AIRPLANE_OFF', pendingCount: pending };
              break;
          }

          status = nextStatus(status, event);

          expect(STATES).toContain(status.state);
          if (status.state === 'synced') expect(pending).toBe(0);
          if (status.state === 'pending') {
            expect(status.count).toBeGreaterThan(0);
            expect(status.count).toBe(pending);
          }
        }
      }),
      { seed: 20240131, numRuns: 500 },
    );
  });

  it('a count-carrying event with unsynced changes never yields synced', () => {
    const states: SyncStatus[] = [
      { state: 'synced' },
      { state: 'pending', count: 1 },
      { state: 'syncing' },
      { state: 'offline' },
      { state: 'error', reason: 'HTTP 500' },
    ];
    fc.assert(
      fc.property(
        fc.constantFrom(...states),
        fc.integer({ min: 1, max: 1000 }),
        fc.constantFrom<'LOCAL_CHANGE' | 'SUCCESS' | 'AIRPLANE_OFF'>(
          'LOCAL_CHANGE',
          'SUCCESS',
          'AIRPLANE_OFF',
        ),
        (current, pendingCount, type) => {
          expect(nextStatus(current, { type, pendingCount }).state).not.toBe('synced');
        },
      ),
      { seed: 20240131, numRuns: 200 },
    );
  });
});
