/**
 * PhotoField: file input with camera hint, automatic compression to the photo
 * budget, preview, and "Remove photo" (Req 9.1, 9.2, 9.8-9.10).
 * Makes no network request.
 */
import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react';

import { compressPhoto, type PhotoEncoder } from './compress-photo.js';

export interface PhotoFieldProps {
  label: string;
  /** Current photo data URL, or '' when none. */
  value: string;
  onChange: (value: string) => void;
  required?: boolean | undefined;
  /** Injectable for tests; defaults to a canvas encoder (`toDataURL('image/jpeg', q)`). */
  encoder?: PhotoEncoder | undefined;
  describedBy?: string | undefined;
  invalid?: boolean | undefined;
}

const MESSAGES = {
  'photo-too-large':
    'This photo is too large to save, even after shrinking it. Please choose a different photo.',
  'photo-encode-failed':
    'This photo could not be read. Please try again or choose a different photo.',
} as const;

function loadImage(file: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; release: () => void }> {
  if (typeof createImageBitmap === 'function') {
    return createImageBitmap(file).then((bmp) => ({
      source: bmp,
      width: bmp.width,
      height: bmp.height,
      release: () => bmp.close(),
    }));
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () =>
      resolve({
        source: img,
        width: img.naturalWidth,
        height: img.naturalHeight,
        release: () => URL.revokeObjectURL(url),
      });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('image could not be decoded'));
    };
    img.src = url;
  });
}

/** Default encoder: scale to fit `maxDimension`, then `toDataURL('image/jpeg', quality)`. */
export const canvasEncoder: PhotoEncoder = async (file, maxDimension, quality) => {
  const image = await loadImage(file);
  try {
    const scale = Math.min(1, maxDimension / Math.max(image.width, image.height, 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const ctx = canvas.getContext('2d');
    if (ctx === null) throw new Error('canvas is unavailable');
    ctx.drawImage(image.source, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', quality);
  } finally {
    image.release();
  }
};

export function PhotoField(props: PhotoFieldProps): JSX.Element {
  const { label, value, onChange, required, encoder, describedBy, invalid } = props;
  const id = useId();
  const [error, setError] = useState<keyof typeof MESSAGES | null>(null);
  const mounted = useRef(true);
  const latest = useRef(onChange);
  latest.current = onChange;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const onFile = (e: ChangeEvent<HTMLInputElement>): void => {
    const input = e.target;
    const file = input.files?.[0];
    if (file === undefined) return;
    void compressPhoto(file, encoder ?? canvasEncoder).then((result) => {
      if (!mounted.current) return;
      if (result.ok) {
        setError(null);
        latest.current(result.dataUrl);
      } else {
        setError(result.error); // previous value is left untouched
      }
    });
    // Allow choosing the same file again later.
    input.value = '';
  };

  const errorId = `${id}-photo-error`;
  const describedIds = [error !== null ? errorId : null, describedBy ?? null]
    .filter((x): x is string => x !== null)
    .join(' ');

  return (
    <div className="lk-photo">
      <label htmlFor={`${id}-file`} className="lk-field__label">
        {label}
        {required === true ? <span className="lk-field__required"> required</span> : null}
      </label>
      <input
        id={`${id}-file`}
        className="lk-input"
        type="file"
        accept="image/*"
        capture="environment"
        aria-required={required === true ? true : undefined}
        aria-invalid={invalid === true || error !== null ? true : undefined}
        aria-describedby={describedIds === '' ? undefined : describedIds}
        onChange={onFile}
      />
      {error !== null ? (
        <p id={errorId} role="alert" className="lk-field__error">
          {MESSAGES[error]}
        </p>
      ) : null}
      {value !== '' ? (
        <div className="lk-photo__preview">
          <img className="lk-photo__img" src={value} alt={`Photo for ${label}`} />
          <button
            type="button"
            className="lk-button"
            onClick={() => {
              setError(null);
              onChange('');
            }}
          >
            Remove photo
          </button>
        </div>
      ) : null}
    </div>
  );
}
