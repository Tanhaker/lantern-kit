/**
 * OfflineToggle: the airplane-mode switch (Req 5.1-5.3). A native checkbox, so
 * pointer and Space activation both work without custom key handlers.
 */
import { useLantern } from './provider.js';
import { useSyncStatus } from './hooks.js';

export function OfflineToggle(): JSX.Element {
  const { sync } = useLantern();
  const { airplaneMode } = useSyncStatus();
  return (
    <label className="lk-offline-toggle">
      <input
        type="checkbox"
        role="switch"
        className="lk-offline-toggle__input"
        checked={airplaneMode}
        onChange={() => sync.setAirplaneMode(!airplaneMode)}
      />
      <span className="lk-offline-toggle__label">Airplane mode</span>
      <span className="lk-offline-toggle__state">{airplaneMode ? 'On' : 'Off'}</span>
    </label>
  );
}
