import type { SyncStatus } from '@lantern-kit/core';

export type StatusLabel = {
  state: 'synced' | 'pending' | 'syncing' | 'offline' | 'error';
  text: string;
};

/** The only text ever shown for a fully synced state. */
export const SYNCED_LABEL = 'All changes synced';

function plural(n: number): string {
  return n === 1 ? '1 change' : `${n} changes`;
}

/**
 * Pure label for the sync indicator. Never reports `synced` while
 * `pendingCount > 0`.
 */
export function statusLabel(status: SyncStatus, pendingCount: number): StatusLabel {
  const count = Number.isFinite(pendingCount) && pendingCount > 0 ? Math.floor(pendingCount) : 0;
  switch (status.state) {
    case 'synced':
      if (count > 0) return { state: 'pending', text: `${plural(count)} waiting to sync` };
      return { state: 'synced', text: SYNCED_LABEL };
    case 'pending': {
      const n = count > 0 ? count : Math.max(0, Math.floor(status.count));
      return { state: 'pending', text: `${plural(n)} waiting to sync` };
    }
    case 'syncing':
      return { state: 'syncing', text: count > 0 ? `Syncing, ${plural(count)} waiting` : 'Syncing' };
    case 'offline':
      return { state: 'offline', text: count > 0 ? `Offline, ${plural(count)} waiting` : 'Offline' };
    case 'error':
      return {
        state: 'error',
        text:
          count > 0
            ? `Sync error: ${status.reason}. ${plural(count)} waiting`
            : `Sync error: ${status.reason}`,
      };
  }
}
