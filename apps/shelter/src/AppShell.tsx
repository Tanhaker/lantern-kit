import { OfflineToggle, SyncGhost, useLantern } from '@lantern-kit/ui';

import { groupSpaceCode } from './route.js';

/** Header landmark shown above every screen: title, space code, volunteer, sync status, airplane toggle. */
export function AppShell(): JSX.Element {
  const { space } = useLantern();
  return (
    <header>
      <h1>Lantern Shelter</h1>
      <p>
        Space{' '}
        <span style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' }}>
          {groupSpaceCode(space.code)}
        </span>
      </p>
      <p>Volunteer: {space.displayName}</p>
      <SyncGhost />
      <OfflineToggle />
    </header>
  );
}
