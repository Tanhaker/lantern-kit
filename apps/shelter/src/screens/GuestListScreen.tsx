import { RecordList } from '@lantern-kit/ui';

import type { ScreenProps } from '../App.js';
import { routeToHash } from '../route.js';

export function GuestListScreen({ headingRef }: ScreenProps): JSX.Element {
  return (
    <section>
      <h2 ref={headingRef} tabIndex={-1}>
        Guests
      </h2>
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
