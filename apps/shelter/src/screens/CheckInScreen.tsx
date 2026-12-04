import { SchemaForm } from '@lantern-kit/ui';

import type { ScreenProps } from '../App.js';
import { routeToHash } from '../route.js';

export function CheckInScreen({ headingRef }: ScreenProps): JSX.Element {
  const goToList = (): void => {
    window.location.hash = routeToHash({ kind: 'list' });
  };
  return (
    <section>
      <h2 ref={headingRef} tabIndex={-1}>
        New check-in
      </h2>
      <button type="button" className="lk-button" onClick={goToList}>
        Back to guest list
      </button>
      <SchemaForm collection="guests" onSaved={goToList} />
    </section>
  );
}
