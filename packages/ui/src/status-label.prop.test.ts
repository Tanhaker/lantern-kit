import fc from 'fast-check';
import { describe, it } from 'vitest';
import type { SyncStatus } from '@lantern-kit/core';
import { statusLabel, SYNCED_LABEL } from './status-label.js';

const statusArb: fc.Arbitrary<SyncStatus> = fc.oneof(
  fc.constant<SyncStatus>({ state: 'synced' }),
  fc.nat(1000).map((count): SyncStatus => ({ state: 'pending', count })),
  fc.constant<SyncStatus>({ state: 'syncing' }),
  fc.constant<SyncStatus>({ state: 'offline' }),
  fc.string({ maxLength: 30 }).map((reason): SyncStatus => ({ state: 'error', reason })),
);

describe('statusLabel properties', () => {
  // Feature: ui-library, Property P-UI1: Status-label honesty
  it('P-UI1: state is one of five and text never equals the synced label while changes are pending', () => {
    // **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.11**
    fc.assert(
      fc.property(statusArb, fc.nat(100000), (status, pendingCount) => {
        const l = statusLabel(status, pendingCount);
        if (!['synced', 'pending', 'syncing', 'offline', 'error'].includes(l.state)) return false;
        if (pendingCount > 0 && (l.text === SYNCED_LABEL || l.state === 'synced')) return false;
        return true;
      }),
      { numRuns: 300, seed: 424242 },
    );
  });
});
