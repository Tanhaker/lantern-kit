import { RecordHistory, SchemaForm, useRecord } from '@lantern-kit/ui';

import type { DeviceInputProps, ScreenProps } from '../App.js';
import { routeToHash } from '../route.js';

export interface ObservationDetailScreenProps extends ScreenProps, DeviceInputProps {
  id: string;
}

export function ObservationDetailScreen({
  headingRef,
  id,
  getPosition,
  encoder,
}: ObservationDetailScreenProps): JSX.Element {
  const record = useRecord('observations', id);
  const goToList = (): void => {
    window.location.hash = routeToHash({ kind: 'list' });
  };
  const title = record?.values['title'];
  const heading =
    record !== null && typeof title === 'string' && title !== ''
      ? `Observation details: ${title}`
      : 'Observation details';

  return (
    <section>
      <h2 ref={headingRef} tabIndex={-1}>
        {heading}
      </h2>
      <button type="button" className="lk-button" onClick={goToList}>
        Back to observations
      </button>
      {record === null ? (
        <p>This observation is not on this device yet</p>
      ) : (
        <>
          <SchemaForm
            collection="observations"
            recordId={id}
            getPosition={getPosition}
            encoder={encoder}
          />
          <h3>History</h3>
          <RecordHistory collection="observations" id={id} />
        </>
      )}
    </section>
  );
}
