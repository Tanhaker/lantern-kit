import { RecordList } from '@lantern-kit/ui';

import type { ScreenProps } from '../App.js';
import { routeToHash } from '../route.js';

export function ObservationListScreen({ headingRef }: ScreenProps): JSX.Element {
  return (
    <section>
      <h2 ref={headingRef} tabIndex={-1}>
        Observations
      </h2>
      <details className="lk-guide" open>
        <summary>What is this, and how do I try it?</summary>
        <p>
          A field survey app that <strong>keeps working with no internet</strong>: record what you
          see, where (GPS) and a photo. Everything is saved on this device first and shared with
          your team in the same space when a connection comes back. It runs on the same Lantern
          Kit skeleton as the Shelter app.
        </p>
        <p>
          <span className="lk-guide__n">1</span>Switch <strong>Airplane mode</strong> on above (or
          turn off your phone&apos;s internet).
        </p>
        <p>
          <span className="lk-guide__n">2</span>Tap <strong>New observation</strong>, add a title,
          your location and a photo, and save. The lantern counts it as waiting to sync.
        </p>
        <p>
          <span className="lk-guide__n">3</span>Reload the page while still offline. The app and
          your observation are still there.
        </p>
        <p>
          <span className="lk-guide__n">4</span>Go back online. The lantern says All changes
          synced, and every edit is kept in the observation&apos;s History.
        </p>
      </details>
      <button
        type="button"
        className="lk-button lk-button--primary"
        onClick={() => {
          window.location.hash = routeToHash({ kind: 'new' });
        }}
      >
        New observation
      </button>
      <RecordList
        collection="observations"
        onSelect={(record) => {
          window.location.hash = routeToHash({ kind: 'observation', id: record.id });
        }}
      />
    </section>
  );
}
