import { RecordList } from '@lantern-kit/ui';

import type { ScreenProps } from '../App.js';
import { routeToHash } from '../route.js';

export function GuestListScreen({ headingRef }: ScreenProps): JSX.Element {
  return (
    <section>
      <h2 ref={headingRef} tabIndex={-1}>
        Guests
      </h2>
      <details className="lk-guide" open>
        <summary>What is this, and how do I try it?</summary>
        <p>
          A check-in desk for disaster shelters that <strong>keeps working with no internet</strong>.
          Every guest is saved on this device first, then shared with the other volunteers in the
          same space when a connection comes back. Two volunteers can edit the same guest
          offline and neither edit is lost.
        </p>
        <p>
          <span className="lk-guide__n">1</span>Tap <strong>New check-in</strong> and add a guest.
        </p>
        <p>
          <span className="lk-guide__n">2</span>Switch <strong>Airplane mode</strong> on above (or
          turn off your phone&apos;s internet). The lantern says Offline.
        </p>
        <p>
          <span className="lk-guide__n">3</span>Open the guest and change the bed. It saves at once;
          the lantern counts the change waiting to sync.
        </p>
        <p>
          <span className="lk-guide__n">4</span>Reload the page while still offline. The app and your
          data are still there.
        </p>
        <p>
          <span className="lk-guide__n">5</span>Go back online. The lantern says All changes synced,
          and the guest&apos;s History keeps every edit, with Restore.
        </p>
      </details>
      <button
        type="button"
        className="lk-button lk-button--primary"
        onClick={() => {
          window.location.hash = routeToHash({ kind: 'check-in' });
        }}
      >
        New check-in
      </button>
      <RecordList
        collection="guests"
        onSelect={(record) => {
          window.location.hash = routeToHash({ kind: 'guest', id: record.id });
        }}
      />
    </section>
  );
}
