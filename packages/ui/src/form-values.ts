import type { FieldSpec, FieldValue, RecordValues } from '@lantern-kit/core';

export type FormInput = string | string[] | boolean | { lat: string; lng: string };

export function toFormInput(field: FieldSpec, value: FieldValue | null): FormInput {
  switch (field.type) {
    case 'date':
      return typeof value === 'string' ? value.slice(0, 10) : '';
    case 'multiselect':
      return Array.isArray(value) ? [...value] : [];
    case 'boolean':
      return Boolean(value);
    case 'geo': {
      const g = value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null;
      return { lat: g ? String(g.lat) : '', lng: g ? String(g.lng) : '' };
    }
    default:
      return value === null || value === undefined ? '' : String(value);
  }
}

export function fromFormInput(field: FieldSpec, input: FormInput): FieldValue | null | string {
  switch (field.type) {
    case 'number': {
      const s = String(input);
      if (s === '') return null;
      const n = Number(s);
      return s.trim() !== '' && Number.isFinite(n) ? n : s;
    }
    case 'select':
    case 'date':
    case 'photo':
      return input === '' ? null : (input as string);
    case 'multiselect':
      return Array.isArray(input) ? [...input] : [];
    case 'boolean':
      return Boolean(input);
    case 'geo': {
      const g = input as { lat: string; lng: string };
      if (g.lat === '' && g.lng === '') return null;
      const conv = (s: string): number => (s.trim() === '' ? NaN : Number(s));
      return { lat: conv(g.lat), lng: conv(g.lng) };
    }
    default:
      return input as string;
  }
}

export function buildValues(
  fields: FieldSpec[],
  current: Record<string, FormInput>,
  initial: Record<string, FormInput> | null,
): RecordValues {
  const out: RecordValues = {};
  for (const field of fields) {
    const cur = current[field.name];
    if (cur === undefined) continue;
    if (initial === null) {
      const v = fromFormInput(field, cur);
      if (v !== null) out[field.name] = v;
    } else if (JSON.stringify(cur) !== JSON.stringify(initial[field.name])) {
      out[field.name] = fromFormInput(field, cur);
    }
  }
  return out;
}
