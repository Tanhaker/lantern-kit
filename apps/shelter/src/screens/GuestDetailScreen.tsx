import { RecordHistory, SchemaForm, useRecord } from '@lantern-kit/ui';

import type { ScreenProps } from '../App.js';
import { routeToHash } from '../route.js';

export interface GuestDetailScreenProps extends ScreenProps {
  id: string;
}

export function GuestDetailScreen({ headingRef, id }: GuestDetailScreenProps): JSX.Element {
  const record = useRecord('guests', id);
  const goToList = (): void => {
    window.location.hash = routeToHash({ kind: 'list' });
  };
  const name = record?.values['fullName'];
  const title =
    record !== null && typeof name === 'string' && name !== ''
      ? `Guest details: ${name}`
      : 'Guest details';

  return (
    <section>
      <h2 ref={headingRef} tabIndex={-1}>
        {title}
      </h2>
      <button type="button" className="lk-button" onClick={goToList}>
        Back to guest list
      </button>
      {record === null ? (
        <p>This guest is not on this device yet</p>
      ) : (
        <>
          <SchemaForm collection="guests" recordId={id} />
          <h3>History</h3>
          <RecordHistory collection="guests" id={id} />
        </>
      )}
    </section>
  );
}
