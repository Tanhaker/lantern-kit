import { SchemaForm } from '@lantern-kit/ui';

import type { DeviceInputProps, ScreenProps } from '../App.js';
import { routeToHash } from '../route.js';

export function NewObservationScreen({
  headingRef,
  getPosition,
  encoder,
}: ScreenProps & DeviceInputProps): JSX.Element {
  const goToList = (): void => {
    window.location.hash = routeToHash({ kind: 'list' });
  };
  return (
    <section>
      <h2 ref={headingRef} tabIndex={-1}>
        New observation
      </h2>
      <button type="button" className="lk-button" onClick={goToList}>
        Back to observations
      </button>
      <SchemaForm
        collection="observations"
        getPosition={getPosition}
        encoder={encoder}
        onSaved={goToList}
      />
    </section>
  );
}
