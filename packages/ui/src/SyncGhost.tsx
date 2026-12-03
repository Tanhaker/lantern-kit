/**
 * SyncGhost: the lantern-shaped sync indicator (Req 4.6-4.10). The status text
 * is always visible; each state also has its own marker shape, so state never
 * relies on colour alone.
 */
import { statusLabel, type StatusLabel } from './status-label.js';
import { useSyncStatus } from './hooks.js';

const MARKERS: Record<StatusLabel['state'], string> = {
  synced: '◉',
  pending: '◔',
  syncing: '↻',
  offline: '✕',
  error: '▲',
};

export function SyncGhost(): JSX.Element {
  const { status, pendingCount, airplaneMode } = useSyncStatus();
  const label = statusLabel(status, pendingCount);
  const float = label.state === 'error' ? '' : ' lk-float';
  return (
    <div className="lk-sync-ghost" data-state={label.state}>
      <span
        className={`lk-sync-ghost__lantern${float}`}
        data-testid="sync-marker"
        aria-hidden="true"
      >
        {MARKERS[label.state]}
      </span>
      <span className="lk-sync-ghost__text" aria-live="polite" data-testid="sync-text">
        {label.text}
      </span>
      {airplaneMode ? (
        <span className="lk-sync-ghost__airplane">Airplane mode is on</span>
      ) : null}
    </div>
  );
}
