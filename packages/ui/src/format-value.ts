import type { FieldSpec, FieldValue } from '@lantern-kit/core';

export type FormattedValue = string | { kind: 'photo'; alt: string };

/** Pure display formatter (Req 16). Never returns a photo data URL as text. */
export function formatValue(field: FieldSpec, value: FieldValue | null | undefined): FormattedValue {
  if (value === null || value === undefined) return 'empty';
  switch (field.type) {
    case 'photo':
      return { kind: 'photo', alt: `Photo for ${field.label}` };
    case 'geo': {
      if (typeof value === 'object' && !Array.isArray(value)) {
        return `${value.lat.toFixed(5)}, ${value.lng.toFixed(5)}`;
      }
      return String(value);
    }
    case 'multiselect':
      return Array.isArray(value) ? value.join(', ') : String(value);
    default:
      return String(value);
  }
}
