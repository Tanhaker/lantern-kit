import { RecordList } from '@lantern-kit/ui';

import type { ScreenProps } from '../App.js';
import { routeToHash } from '../route.js';

export function ObservationListScreen({ headingRef }: ScreenProps): JSX.Element {
  return (
    <section>
      <h2 ref={headingRef} tabIndex={-1}>
        Observations
      </h2>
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
