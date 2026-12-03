/**
 * GeoField: "Use my location" plus two always-visible, always-editable number
 * inputs (Req 8). Location is a convenience; typing coordinates always works.
 * Makes no network request.
 */
import { useEffect, useId, useRef, useState } from 'react';

export interface GeoPositionLike {
  coords: { latitude: number; longitude: number };
}

/**
 * Callback-style position source, matching `navigator.geolocation.getCurrentPosition`.
 * A returned promise is also honoured: resolve fills the inputs, reject shows the alert.
 */
export type GetPosition = (
  onSuccess: (position: GeoPositionLike) => void,
  onError: (error: unknown) => void,
) => void | PromiseLike<GeoPositionLike>;

export interface GeoFieldProps {
  label: string;
  value: { lat: string; lng: string };
  onChange: (value: { lat: string; lng: string }) => void;
  required?: boolean | undefined;
  /** Injectable for tests; defaults to `navigator.geolocation.getCurrentPosition`. */
  getPosition?: GetPosition | undefined;
  /** Id of an element describing this field (for example an error message). */
  describedBy?: string | undefined;
  invalid?: boolean | undefined;
}

function defaultGetPosition(): GetPosition | null {
  if (typeof navigator === 'undefined' || !navigator.geolocation) return null;
  const geo = navigator.geolocation;
  return (ok, fail) => {
    geo.getCurrentPosition(ok, fail);
  };
}

type Phase = 'idle' | 'pending' | 'unavailable';

export function GeoField(props: GeoFieldProps): JSX.Element {
  const { label, value, onChange, required, getPosition, describedBy, invalid } = props;
  const id = useId();
  const [phase, setPhase] = useState<Phase>('idle');
  const request = useRef(0);
  const mounted = useRef(true);
  const latest = useRef({ onChange });
  latest.current = { onChange };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const useMyLocation = (): void => {
    const source = getPosition ?? defaultGetPosition();
    if (source === null) {
      setPhase('unavailable');
      return;
    }
    const token = ++request.current;
    const succeed = (pos: GeoPositionLike): void => {
      if (!mounted.current || token !== request.current) return;
      setPhase('idle');
      latest.current.onChange({
        lat: String(pos.coords.latitude),
        lng: String(pos.coords.longitude),
      });
    };
    const fail = (): void => {
      if (!mounted.current || token !== request.current) return;
      setPhase('unavailable');
    };
    setPhase('pending');
    try {
      const returned = source(succeed, fail);
      if (returned !== undefined && typeof returned.then === 'function') {
        returned.then(succeed, fail);
      }
    } catch {
      fail();
    }
  };

  return (
    <fieldset
      className="lk-geo"
      aria-describedby={describedBy}
    >
      <legend className="lk-field__label">
        {label}
        {required === true ? <span className="lk-field__required"> required</span> : null}
      </legend>
      <button type="button" className="lk-button" onClick={useMyLocation}>
        Use my location
      </button>
      {phase === 'pending' ? (
        <p role="status" className="lk-geo__status">
          Finding location
        </p>
      ) : null}
      {phase === 'unavailable' ? (
        <p role="alert" className="lk-field__error">
          Location is unavailable on this device right now. You can type the latitude and
          longitude instead.
        </p>
      ) : null}
      <div className="lk-geo__inputs">
        <label htmlFor={`${id}-lat`} className="lk-field__sublabel">
          Latitude
        </label>
        <input
          id={`${id}-lat`}
          className="lk-input"
          type="number"
          step="any"
          inputMode="decimal"
          value={value.lat}
          aria-required={required === true ? true : undefined}
          aria-invalid={invalid === true ? true : undefined}
          aria-describedby={describedBy}
          onChange={(e) => onChange({ lat: e.target.value, lng: value.lng })}
        />
        <label htmlFor={`${id}-lng`} className="lk-field__sublabel">
          Longitude
        </label>
        <input
          id={`${id}-lng`}
          className="lk-input"
          type="number"
          step="any"
          inputMode="decimal"
          value={value.lng}
          aria-required={required === true ? true : undefined}
          aria-invalid={invalid === true ? true : undefined}
          aria-describedby={describedBy}
          onChange={(e) => onChange({ lat: value.lat, lng: e.target.value })}
        />
      </div>
    </fieldset>
  );
}
