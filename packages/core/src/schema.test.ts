/**
 * Example-based unit tests for schema parsing and record validation.
 * Covers Req 1.3–1.13. (Property-based coverage lives in schema.prop.test.ts.)
 */

import { describe, expect, it } from 'vitest';

import {
  PHOTO_MAX_BYTES,
  conforms,
  parseSchema,
  photoByteLength,
  validateRecord,
} from './schema.js';
import type {
  CollectionSpec,
  FieldSpec,
  RecordValues,
  SchemaError,
  SchemaSpec,
} from './types.js';

/** Narrows a parse result to SchemaError, failing the test otherwise. */
function err(result: SchemaError | SchemaSpec): SchemaError {
  if ('collections' in result) {
    throw new Error(`expected SchemaError but parsing succeeded: ${JSON.stringify(result)}`);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Build a JPEG data URL whose decoded payload is exactly `bytes` bytes. */
function jpegDataUrl(bytes: number): string {
  const groups = Math.ceil(bytes / 3);
  const pad = groups * 3 - bytes; // 0, 1, or 2
  const body = 'A'.repeat(groups * 4 - pad) + '='.repeat(pad);
  return `data:image/jpeg;base64,${body}`;
}

function field(
  name: string,
  type: FieldSpec['type'],
  extra: Partial<FieldSpec> = {},
): FieldSpec {
  const f: FieldSpec = { name, type, label: name, required: false, ...extra };
  return f;
}

function collection(name: string, fields: FieldSpec[]): CollectionSpec {
  return { name, fields };
}

/** A collection with one field of each of the nine types, all optional. */
function allTypesCollection(options: string[] = ['alpha', 'beta', 'gamma']) {
  return collection('kiosk', [
    field('name', 'text'),
    field('notes', 'longtext'),
    field('count', 'number'),
    field('color', 'select', { options }),
    field('tags', 'multiselect', { options }),
    field('active', 'boolean'),
    field('seenOn', 'date'),
    field('spot', 'geo'),
    field('snapshot', 'photo'),
  ]);
}

// ---------------------------------------------------------------------------
// parseSchema (Req 1.3)
// ---------------------------------------------------------------------------

describe('parseSchema', () => {
  it('accepts a valid schema and copies it', () => {
    const result = parseSchema({
      collections: [
        {
          name: 'visitors',
          fields: [
            { name: 'fullName', type: 'text', label: 'Full name', required: true },
            {
              name: 'bedType',
              type: 'select',
              label: 'Bed type',
              required: false,
              options: ['cot', 'mat', 'bunk'],
            },
          ],
        },
      ],
    });
    expect(result).toEqual({
      collections: [
        {
          name: 'visitors',
          fields: [
            { name: 'fullName', type: 'text', label: 'Full name', required: true },
            {
              name: 'bedType',
              type: 'select',
              label: 'Bed type',
              required: false,
              options: ['cot', 'mat', 'bunk'],
            },
          ],
        },
      ],
    });
  });

  it('rejects non-object input', () => {
    const result = parseSchema('nope');
    expect('kind' in result).toBe(true);
  });

  it('rejects a missing collections array', () => {
    const result = parseSchema({});
    expect(err(result).constraint).toBe('collections-not-array');
  });

  it('rejects duplicate field names, naming collection and field', () => {
    const result = parseSchema({
      collections: [
        {
          name: 'visitors',
          fields: [
            { name: 'fullName', type: 'text', label: 'Name', required: true },
            { name: 'fullName', type: 'text', label: 'Name again', required: false },
          ],
        },
      ],
    });
    expect(err(result).collection).toBe('visitors');
    expect(err(result).field).toBe('fullName');
    expect(err(result).constraint).toBe('field-name-duplicate');
  });

  it('rejects an empty field name', () => {
    const result = parseSchema({
      collections: [
        {
          name: 'visitors',
          fields: [{ name: '', type: 'text', label: 'Name', required: false }],
        },
      ],
    });
    expect(err(result).constraint).toBe('field-name-empty');
  });

  it('rejects an empty label, naming collection and field', () => {
    const result = parseSchema({
      collections: [
        {
          name: 'visitors',
          fields: [{ name: 'fullName', type: 'text', label: '', required: false }],
        },
      ],
    });
    expect(err(result).collection).toBe('visitors');
    expect(err(result).field).toBe('fullName');
    expect(err(result).constraint).toBe('field-label-empty');
  });

  it('rejects a type outside the nine field types', () => {
    const result = parseSchema({
      collections: [
        {
          name: 'visitors',
          fields: [
            { name: 'mood', type: 'color', label: 'Mood', required: false },
          ],
        },
      ],
    });
    expect(err(result).constraint).toBe('field-type-invalid');
    expect(err(result).field).toBe('mood');
  });

  it('rejects a select field without options', () => {
    const result = parseSchema({
      collections: [
        {
          name: 'visitors',
          fields: [
            { name: 'bedType', type: 'select', label: 'Bed', required: false },
          ],
        },
      ],
    });
    expect(err(result).collection).toBe('visitors');
    expect(err(result).field).toBe('bedType');
    expect(err(result).constraint).toBe('select-needs-options');
  });

  it('rejects a multiselect field with an empty options array', () => {
    const result = parseSchema({
      collections: [
        {
          name: 'visitors',
          fields: [
            {
              name: 'tags',
              type: 'multiselect',
              label: 'Tags',
              required: false,
              options: [],
            },
          ],
        },
      ],
    });
    expect(err(result).constraint).toBe('select-needs-options');
  });

  it('rejects a collection with no fields', () => {
    const result = parseSchema({
      collections: [{ name: 'visitors', fields: [] }],
    });
    expect(err(result).constraint).toBe('collection-fields-empty');
  });

  it('rejects a collection with an empty name', () => {
    const result = parseSchema({
      collections: [{ name: '', fields: [] }],
    });
    expect(err(result).constraint).toBe('collection-name-empty');
  });
});

// ---------------------------------------------------------------------------
// text / longtext
// ---------------------------------------------------------------------------

describe('text and longtext validation', () => {
  it('accepts strings', () => {
    const c = allTypesCollection();
    const ok: RecordValues = { name: 'Caspar Spectre', notes: 'Arrived at dusk' };
    expect(conforms(c, ok)).toEqual({ ok: true });
  });

  it('rejects non-strings', () => {
    const c = allTypesCollection();
    expect(conforms(c, { name: 7 })).toEqual({
      ok: false,
      field: 'name',
      constraint: 'type-mismatch',
    });
    expect(conforms(c, { notes: ['x'] })).toEqual({
      ok: false,
      field: 'notes',
      constraint: 'type-mismatch',
    });
  });

  it('rejects an empty required text field at creation (Req 1.8)', () => {
    const c = collection('kiosk', [field('name', 'text', { required: true })]);
    expect(conforms(c, { name: '' })).toEqual({
      ok: false,
      field: 'name',
      constraint: 'required',
    });
    expect(conforms(c, { name: null })).toEqual({
      ok: false,
      field: 'name',
      constraint: 'required',
    });
    expect(conforms(c, {})).toEqual({
      ok: false,
      field: 'name',
      constraint: 'required',
    });
  });

  it('allows an empty optional text field', () => {
    const c = collection('kiosk', [field('name', 'text')]);
    expect(conforms(c, { name: '' })).toEqual({ ok: true });
  });
});

// ---------------------------------------------------------------------------
// number
// ---------------------------------------------------------------------------

describe('number validation (Req 1.10)', () => {
  const c = allTypesCollection();

  it('accepts finite numbers including 0 and negatives', () => {
    for (const count of [0, -3.5, 42, 1e308]) {
      expect(conforms(c, { count })).toEqual({ ok: true });
    }
  });

  it('rejects NaN and ±Infinity', () => {
    for (const count of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(conforms(c, { count })).toEqual({
        ok: false,
        field: 'count',
        constraint: 'type-mismatch',
      });
    }
  });

  it('rejects non-numbers', () => {
    expect(conforms(c, { count: '5' })).toEqual({
      ok: false,
      field: 'count',
      constraint: 'type-mismatch',
    });
  });
});

// ---------------------------------------------------------------------------
// select
// ---------------------------------------------------------------------------

describe('select validation (Req 1.6)', () => {
  const c = allTypesCollection(['cot', 'mat', 'bunk']);

  it('accepts a value among the options', () => {
    expect(conforms(c, { color: 'cot' })).toEqual({ ok: true });
    expect(conforms(c, { color: 'bunk' })).toEqual({ ok: true });
  });

  it('rejects a value not among the options', () => {
    expect(conforms(c, { color: 'hammock' })).toEqual({
      ok: false,
      field: 'color',
      constraint: 'select-option-unknown',
    });
  });

  it('rejects non-string values', () => {
    expect(conforms(c, { color: 3 })).toEqual({
      ok: false,
      field: 'color',
      constraint: 'select-option-unknown',
    });
  });
});

// ---------------------------------------------------------------------------
// multiselect
// ---------------------------------------------------------------------------

describe('multiselect validation (Req 1.7)', () => {
  const c = allTypesCollection(['cot', 'mat', 'bunk']);

  it('accepts arrays whose entries are all among the options', () => {
    expect(conforms(c, { tags: ['cot', 'mat'] })).toEqual({ ok: true });
    expect(conforms(c, { tags: [] })).toEqual({ ok: true });
  });

  it('rejects arrays containing an unknown entry', () => {
    expect(conforms(c, { tags: ['cot', 'hammock'] })).toEqual({
      ok: false,
      field: 'tags',
      constraint: 'select-option-unknown',
    });
  });

  it('rejects non-array values', () => {
    expect(conforms(c, { tags: 'cot' })).toEqual({
      ok: false,
      field: 'tags',
      constraint: 'type-mismatch',
    });
  });

  it('rejects an empty multiselect array for a required field (Req 1.8)', () => {
    const req = collection('kiosk', [
      field('tags', 'multiselect', { required: true, options: ['cot', 'mat'] }),
    ]);
    expect(conforms(req, { tags: [] })).toEqual({
      ok: false,
      field: 'tags',
      constraint: 'required',
    });
    expect(conforms(req, { tags: ['mat'] })).toEqual({ ok: true });
  });
});

// ---------------------------------------------------------------------------
// boolean
// ---------------------------------------------------------------------------

describe('boolean validation (Req 1.9)', () => {
  const c = allTypesCollection();

  it('accepts true and false', () => {
    expect(conforms(c, { active: true })).toEqual({ ok: true });
    expect(conforms(c, { active: false })).toEqual({ ok: true });
  });

  it('rejects truthy and falsy non-booleans', () => {
    for (const active of [1, 0, 'true']) {
      expect(conforms(c, { active })).toEqual({
        ok: false,
        field: 'active',
        constraint: 'type-mismatch',
      });
    }
  });

  it('accepts null as "cleared" on an optional field', () => {
    expect(conforms(c, { active: null })).toEqual({ ok: true });
  });
});

// ---------------------------------------------------------------------------
// date
// ---------------------------------------------------------------------------

describe('date validation (Req 1.11)', () => {
  const c = allTypesCollection();

  it('accepts parseable ISO dates', () => {
    expect(conforms(c, { seenOn: '2025-10-31' })).toEqual({ ok: true });
    expect(conforms(c, { seenOn: '2025-10-31T18:45:00Z' })).toEqual({ ok: true });
  });

  it('rejects unparseable date strings', () => {
    expect(conforms(c, { seenOn: 'not-a-date' })).toEqual({
      ok: false,
      field: 'seenOn',
      constraint: 'invalid-date',
    });
    expect(conforms(c, { seenOn: '' })).toEqual({
      ok: false,
      field: 'seenOn',
      constraint: 'invalid-date',
    });
  });

  it('rejects non-strings', () => {
    expect(conforms(c, { seenOn: 1761919900000 })).toEqual({
      ok: false,
      field: 'seenOn',
      constraint: 'invalid-date',
    });
  });
});

// ---------------------------------------------------------------------------
// geo
// ---------------------------------------------------------------------------

describe('geo validation (Req 1.12)', () => {
  const c = allTypesCollection();

  it('accepts in-range coordinates', () => {
    expect(conforms(c, { spot: { lat: 0, lng: 0 } })).toEqual({ ok: true });
    expect(conforms(c, { spot: { lat: 51.5, lng: -0.12 } })).toEqual({ ok: true });
  });

  it('accepts boundary values lat ±90 and lng ±180', () => {
    expect(conforms(c, { spot: { lat: 90, lng: 180 } })).toEqual({ ok: true });
    expect(conforms(c, { spot: { lat: -90, lng: -180 } })).toEqual({ ok: true });
  });

  it('rejects just outside the boundary', () => {
    expect(conforms(c, { spot: { lat: 90.0001, lng: 0 } })).toEqual({
      ok: false,
      field: 'spot',
      constraint: 'invalid-geo',
    });
    expect(conforms(c, { spot: { lat: 0, lng: -180.0001 } })).toEqual({
      ok: false,
      field: 'spot',
      constraint: 'invalid-geo',
    });
  });

  it('rejects non-finite and missing coordinates', () => {
    expect(conforms(c, { spot: { lat: Number.NaN, lng: 0 } })).toEqual({
      ok: false,
      field: 'spot',
      constraint: 'invalid-geo',
    });
    // Deliberately malformed geo (missing lng) — cast is the test's point.
    const badGeo = { spot: { lat: 0 } } as unknown as RecordValues;
    expect(conforms(c, badGeo)).toEqual({
      ok: false,
      field: 'spot',
      constraint: 'invalid-geo',
    });
    expect(conforms(c, { spot: '0,0' })).toEqual({
      ok: false,
      field: 'spot',
      constraint: 'invalid-geo',
    });
  });

  it('accepts an absent optional geo field', () => {
    expect(conforms(c, {})).toEqual({ ok: true });
  });

  it('rejects a missing required geo field at creation (Req 1.8)', () => {
    const req = collection('kiosk', [field('spot', 'geo', { required: true })]);
    expect(conforms(req, {})).toEqual({
      ok: false,
      field: 'spot',
      constraint: 'required',
    });
    expect(conforms(req, { spot: { lat: 1, lng: 1 } })).toEqual({ ok: true });
  });
});

// ---------------------------------------------------------------------------
// photo
// ---------------------------------------------------------------------------

describe('photo validation (Req 1.13)', () => {
  const c = allTypesCollection();

  it('accepts a small JPEG data URL', () => {
    expect(conforms(c, { snapshot: jpegDataUrl(3) })).toEqual({ ok: true });
  });

  it('accepts a payload of exactly 150 KB', () => {
    expect(PHOTO_MAX_BYTES).toBe(150 * 1024);
    expect(conforms(c, { snapshot: jpegDataUrl(PHOTO_MAX_BYTES) })).toEqual({
      ok: true,
    });
  });

  it('rejects a payload one byte over 150 KB', () => {
    expect(conforms(c, { snapshot: jpegDataUrl(PHOTO_MAX_BYTES + 1) })).toEqual({
      ok: false,
      field: 'snapshot',
      constraint: 'invalid-photo',
    });
  });

  it('rejects non-JPEG data URLs and non-strings', () => {
    expect(conforms(c, { snapshot: 'data:image/png;base64,AAAA' })).toEqual({
      ok: false,
      field: 'snapshot',
      constraint: 'invalid-photo',
    });
    expect(conforms(c, { snapshot: 'https://example.test/pic.jpg' })).toEqual({
      ok: false,
      field: 'snapshot',
      constraint: 'invalid-photo',
    });
    expect(conforms(c, { snapshot: 42 })).toEqual({
      ok: false,
      field: 'snapshot',
      constraint: 'invalid-photo',
    });
  });

  it('rejects malformed base64 payloads', () => {
    expect(conforms(c, { snapshot: 'data:image/jpeg;base64,!!' })).toEqual({
      ok: false,
      field: 'snapshot',
      constraint: 'invalid-photo',
    });
  });

  it('photoByteLength returns the decoded byte count of a JPEG data URL', () => {
    expect(photoByteLength(jpegDataUrl(3))).toBe(3);
    expect(photoByteLength(jpegDataUrl(1000))).toBe(1000);
    expect(photoByteLength(jpegDataUrl(1001))).toBe(1001);
  });

  it('photoByteLength returns null for a wrong MIME type', () => {
    expect(photoByteLength('data:image/png;base64,AAAA')).toBeNull();
  });

  it('photoByteLength returns null for malformed base64', () => {
    expect(photoByteLength('data:image/jpeg;base64,!!')).toBeNull();
    expect(photoByteLength('data:image/jpeg;base64,AAA')).toBeNull();
  });

  it('photoByteLength measures the boundary without applying the cap', () => {
    expect(photoByteLength(jpegDataUrl(PHOTO_MAX_BYTES))).toBe(PHOTO_MAX_BYTES);
    expect(photoByteLength(jpegDataUrl(PHOTO_MAX_BYTES + 1))).toBe(PHOTO_MAX_BYTES + 1);
  });

  it('rejects a missing required photo field at creation (Req 1.8)', () => {
    const req = collection('kiosk', [field('snapshot', 'photo', { required: true })]);
    expect(conforms(req, {})).toEqual({
      ok: false,
      field: 'snapshot',
      constraint: 'required',
    });
    expect(conforms(req, { snapshot: jpegDataUrl(12) })).toEqual({ ok: true });
  });
});

// ---------------------------------------------------------------------------
// validateRecord (store-facing wrapper, Req 1.5)
// ---------------------------------------------------------------------------

describe('validateRecord', () => {
  const c = allTypesCollection();

  it('behaves like conforms for full records', () => {
    const values: RecordValues = { name: 'Moira Boglarka', count: 3 };
    expect(validateRecord(c, values)).toEqual(conforms(c, values));
  });

  it('returns a descriptive per-field error', () => {
    const result = validateRecord(c, { count: 'many' });
    expect(result).toEqual({
      ok: false,
      field: 'count',
      constraint: 'type-mismatch',
    });
  });

  it('rejects unknown fields', () => {
    const result = validateRecord(c, { favouriteColour: 'amber' });
    expect(result).toEqual({
      ok: false,
      field: 'favouriteColour',
      constraint: 'unknown-field',
    });
  });

  it('in partial (update) mode, absent required fields are allowed', () => {
    const req = collection('kiosk', [
      field('name', 'text', { required: true }),
      field('count', 'number'),
    ]);
    expect(validateRecord(req, { count: 2 }, { partial: true })).toEqual({
      ok: true,
    });
  });

  it('in partial mode, explicitly clearing a required field still fails', () => {
    const req = collection('kiosk', [
      field('name', 'text', { required: true }),
    ]);
    expect(validateRecord(req, { name: '' }, { partial: true })).toEqual({
      ok: false,
      field: 'name',
      constraint: 'required',
    });
    expect(validateRecord(req, { name: null }, { partial: true })).toEqual({
      ok: false,
      field: 'name',
      constraint: 'required',
    });
  });

  it('validates provided values in partial mode', () => {
    expect(
      validateRecord(c, { color: 'hammock' }, { partial: true }),
    ).toEqual({
      ok: false,
      field: 'color',
      constraint: 'select-option-unknown',
    });
  });

  it('is pure: validating never mutates the input values', () => {
    const values: RecordValues = { count: Number.POSITIVE_INFINITY };
    const before = JSON.stringify(values);
    validateRecord(c, values);
    expect(JSON.stringify(values)).toBe(before);
  });
});

// ---------------------------------------------------------------------------
// full-record integration
// ---------------------------------------------------------------------------

describe('full record conformance across all nine types', () => {
  const c = allTypesCollection();

  it('accepts a record using every field type', () => {
    const ok: RecordValues = {
      name: 'Caspar Spectre',
      notes: 'Checked in at the Whispering Fen Shelter',
      count: 4,
      color: 'alpha',
      tags: ['alpha', 'beta'],
      active: true,
      seenOn: '2025-10-31',
      spot: { lat: -33.9, lng: 151.2 },
      snapshot: jpegDataUrl(1024),
    };
    expect(conforms(c, ok)).toEqual({ ok: true });
  });

  it('reports the first failing field when several are wrong', () => {
    const bad: RecordValues = { color: 'nope', count: 'x' };
    const result = conforms(c, bad);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(typeof result.field).toBe('string');
      expect(typeof result.constraint).toBe('string');
    }
  });
});
