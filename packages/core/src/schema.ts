/**
 * @lantern-kit/core — schema parsing and record validation.
 *
 * Covers Req 1.3–1.13:
 * - `parseSchema` validates a developer-supplied schema definition and
 *   returns a `SchemaError` naming the offending collection / field /
 *   constraint when anything is invalid (Req 1.3).
 * - `conforms` is the pure oracle (Req 1.4–1.13): given a collection spec
 *   and candidate field values, it decides acceptance and names the first
 *   failing field + constraint.
 * - `validateRecord` is the store-facing wrapper used before a Yjs
 *   transaction; validation is pure, so a rejected write can never have
 *   mutated the document (Req 1.5).
 */

import type {
  CollectionSpec,
  FieldSpec,
  FieldType,
  RecordValues,
  SchemaError,
  SchemaSpec,
  ValidationResult,
} from './types.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** The nine field types a schema may declare (Req 1.2). */
const FIELD_TYPES: ReadonlySet<string> = new Set<FieldType>([
  'text',
  'longtext',
  'number',
  'select',
  'multiselect',
  'boolean',
  'date',
  'geo',
  'photo',
]);

/** Maximum decoded size of a photo payload: 150 KB (Req 1.13). */
export const PHOTO_MAX_BYTES = 150 * 1024;

/** JPEG data URL shape (Req 1.13). */
const PHOTO_DATA_URL_RE = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/;

/**
 * Validation options.
 *
 * `partial: true` models an update, where fields absent from `values` keep
 * their stored values and are not required to be present; a required field
 * that IS explicitly provided must still be non-empty.
 */
export interface ValidateOptions {
  partial?: boolean;
}

// ---------------------------------------------------------------------------
// parseSchema (Req 1.3)
// ---------------------------------------------------------------------------

function schemaError(
  constraint: string,
  message: string,
  collection?: string,
  field?: string,
): SchemaError {
  const e: SchemaError = { kind: 'SchemaError', constraint, message };
  if (collection !== undefined) e.collection = collection;
  if (field !== undefined) e.field = field;
  return e;
}

/**
 * Parses and validates a raw (e.g. JSON-loaded) schema definition.
 * Returns a `SchemaSpec` on success, or a `SchemaError` naming the
 * invalid collection, field, and constraint on failure (Req 1.3).
 *
 * On success the returned spec is a plain, deep-copied structure so the
 * caller cannot accidentally share mutable state with the input.
 */
export function parseSchema(input: unknown): SchemaError | SchemaSpec {
  if (typeof input !== 'object' || input === null) {
    return schemaError(
      'schema-not-object',
      'Schema must be an object with a "collections" array.',
    );
  }
  const raw = input as { collections?: unknown };
  if (!Array.isArray(raw.collections)) {
    return schemaError(
      'collections-not-array',
      'Schema field "collections" must be an array of collection definitions.',
    );
  }

  const collections: CollectionSpec[] = [];

  for (const rawCollection of raw.collections) {
    if (typeof rawCollection !== 'object' || rawCollection === null) {
      return schemaError(
        'collection-not-object',
        'Every collection must be an object.',
      );
    }
    const c = rawCollection as { name?: unknown; fields?: unknown };
    const cname =
      typeof c.name === 'string' && c.name.length > 0 ? c.name : undefined;
    if (cname === undefined) {
      return schemaError(
        'collection-name-empty',
        'Collection name must be a non-empty string.',
      );
    }
    if (!Array.isArray(c.fields) || c.fields.length === 0) {
      return schemaError(
        'collection-fields-empty',
        `Collection "${cname}" must declare a non-empty "fields" array.`,
        cname,
      );
    }

    const seenNames = new Set<string>();
    const fields: FieldSpec[] = [];

    for (const rawField of c.fields) {
      if (typeof rawField !== 'object' || rawField === null) {
        return schemaError(
          'field-not-object',
          `Every field in collection "${cname}" must be an object.`,
          cname,
        );
      }
      const f = rawField as {
        name?: unknown;
        type?: unknown;
        label?: unknown;
        required?: unknown;
        options?: unknown;
      };

      const fname =
        typeof f.name === 'string' && f.name.length > 0 ? f.name : undefined;
      if (fname === undefined) {
        return schemaError(
          'field-name-empty',
          `Field name in collection "${cname}" must be a non-empty string.`,
          cname,
        );
      }
      if (seenNames.has(fname)) {
        return schemaError(
          'field-name-duplicate',
          `Duplicate field name "${fname}" in collection "${cname}".`,
          cname,
          fname,
        );
      }
      if (typeof f.type !== 'string' || !FIELD_TYPES.has(f.type)) {
        return schemaError(
          'field-type-invalid',
          `Field "${fname}" in collection "${cname}" has invalid type ` +
            `${JSON.stringify(f.type)}. Allowed: text, longtext, number, ` +
            `select, multiselect, boolean, date, geo, photo.`,
          cname,
          fname,
        );
      }
      const type = f.type as FieldType;
      if (typeof f.label !== 'string' || f.label.length === 0) {
        return schemaError(
          'field-label-empty',
          `Field "${fname}" in collection "${cname}" must have a non-empty label.`,
          cname,
          fname,
        );
      }
      if (typeof f.required !== 'boolean') {
        return schemaError(
          'field-required-not-boolean',
          `Field "${fname}" in collection "${cname}" must set "required" to a boolean.`,
          cname,
          fname,
        );
      }

      const field: FieldSpec = {
        name: fname,
        type,
        label: f.label,
        required: f.required,
      };

      if (type === 'select' || type === 'multiselect') {
        if (
          !Array.isArray(f.options) ||
          f.options.length === 0 ||
          f.options.some((o) => typeof o !== 'string' || o.length === 0)
        ) {
          return schemaError(
            'select-needs-options',
            `Field "${fname}" in collection "${cname}" (${type}) must declare ` +
              `"options" as an array with at least one non-empty string.`,
            cname,
            fname,
          );
        }
        field.options = [...(f.options as string[])];
      }

      seenNames.add(fname);
      fields.push(field);
    }

    collections.push({ name: cname, fields });
  }

  return { collections };
}

// ---------------------------------------------------------------------------
// Value-level checks (Req 1.6–1.13)
// ---------------------------------------------------------------------------

/** Decoded byte length of a base64 string, or null when malformed. */
function base64ByteLength(b64: string): number | null {
  const clean = b64.replace(/\s/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length % 4 !== 0) {
    return null;
  }
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  return (clean.length / 4) * 3 - padding;
}

function isGeoValue(v: unknown): boolean {
  if (typeof v !== 'object' || v === null) return false;
  const g = v as { lat?: unknown; lng?: unknown };
  return (
    typeof g.lat === 'number' &&
    Number.isFinite(g.lat) &&
    g.lat >= -90 &&
    g.lat <= 90 &&
    typeof g.lng === 'number' &&
    Number.isFinite(g.lng) &&
    g.lng >= -180 &&
    g.lng <= 180
  );
}

/**
 * Decoded byte length of a JPEG data URL, or null when the string is not a
 * JPEG data URL or its base64 part is malformed. Does not apply the size cap.
 */
export function photoByteLength(dataUrl: string): number | null {
  const m = PHOTO_DATA_URL_RE.exec(dataUrl);
  if (m === null) return null;
  return base64ByteLength(m[1] ?? '');
}

function isPhotoValue(v: unknown): boolean {
  if (typeof v !== 'string') return false;
  const bytes = photoByteLength(v);
  return bytes !== null && bytes <= PHOTO_MAX_BYTES;
}

/**
 * Type-level conformance for a single present value.
 * Returns the violated constraint id, or null when the value conforms.
 */
function checkFieldType(field: FieldSpec, value: unknown): string | null {
  switch (field.type) {
    case 'text':
    case 'longtext':
      return typeof value === 'string' ? null : 'type-mismatch';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
        ? null
        : 'type-mismatch';
    case 'select':
      return typeof value === 'string' && (field.options ?? []).includes(value)
        ? null
        : 'select-option-unknown';
    case 'multiselect': {
      if (!Array.isArray(value)) return 'type-mismatch';
      const options = field.options ?? [];
      const allKnown = value.every(
        (entry) => typeof entry === 'string' && options.includes(entry),
      );
      return allKnown ? null : 'select-option-unknown';
    }
    case 'boolean':
      return typeof value === 'boolean' ? null : 'type-mismatch';
    case 'date':
      return typeof value === 'string' && !Number.isNaN(Date.parse(value))
        ? null
        : 'invalid-date';
    case 'geo':
      return isGeoValue(value) ? null : 'invalid-geo';
    case 'photo':
      return isPhotoValue(value) ? null : 'invalid-photo';
  }
}

/** True when the value counts as "empty" for the required check (Req 1.8). */
function isEmptyValue(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string' && value.length === 0) return true;
  if (Array.isArray(value) && value.length === 0) return true;
  return false;
}

// ---------------------------------------------------------------------------
// conforms / validateRecord (Req 1.4–1.13)
// ---------------------------------------------------------------------------

function check(
  collection: CollectionSpec,
  values: RecordValues,
  partial: boolean,
): ValidationResult {
  const byName = new Map<string, FieldSpec>(
    collection.fields.map((f) => [f.name, f]),
  );

  // Unknown fields are rejected outright (Req 1.5: descriptive per-field error).
  const known = new Set(byName.keys());
  for (const key of Object.keys(values)) {
    if (key !== undefined && !known.has(key)) {
      return { ok: false, field: key, constraint: 'unknown-field' };
    }
  }

  for (const field of collection.fields) {
    const present = Object.prototype.hasOwnProperty.call(values, field.name);
    const value = values[field.name];

    // null / undefined mean "cleared / never set" (types.ts): they never
    // violate the field's type, only the required rule (Req 1.8).
    const absent = value === null || value === undefined;
    if (!absent) {
      const violation = checkFieldType(field, value);
      if (violation !== null) {
        return { ok: false, field: field.name, constraint: violation };
      }
      if (field.required && isEmptyValue(value)) {
        return { ok: false, field: field.name, constraint: 'required' };
      }
    }

    if (field.required && !partial && absent) {
      return { ok: false, field: field.name, constraint: 'required' };
    }
    if (field.required && partial && present && absent) {
      return { ok: false, field: field.name, constraint: 'required' };
    }
  }

  return { ok: true };
}

/**
 * Pure conformance oracle (Req 1.4–1.13). Full-record semantics, as used
 * at creation: every required field must be present and non-empty, every
 * present value must satisfy its field type.
 */
export function conforms(
  collection: CollectionSpec,
  values: RecordValues,
): ValidationResult {
  return check(collection, values, false);
}

/**
 * Store-facing wrapper (Req 1.5). Called before the Yjs transaction on
 * every write; with `partial: true` (update path) absent fields keep
 * their stored values and only provided values are validated.
 * A rejected write mutates nothing: this function is pure.
 */
export function validateRecord(
  collection: CollectionSpec,
  values: RecordValues,
  opts?: ValidateOptions,
): ValidationResult {
  return check(collection, values, opts?.partial === true);
}
