/**
 * Property-based tests for validation-acceptance.
 *
 * **Property 1: Validation-acceptance** — for generated schemas and
 * candidate records, the store-facing validator accepts the record
 * exactly when the `conforms` oracle accepts it, and every rejection
 * names the failing field and the violated constraint.
 *
 * The store-facing entry point is `validateRecord` (design §3.1: the
 * wrapper the LocalStore calls before its Yjs transaction). `LocalStore`
 * itself arrives in a later task and routes every write through this
 * same wrapper, so acceptance parity with the oracle is proven here.
 *
 * **Validates: Requirements 1.4–1.14**
 *
 * Generators build a collection containing one field of each of the nine
 * field types (random names, labels, required flags, and select option
 * lists — Req 1.2), then produce either a fully conforming record or a
 * conforming record with exactly one injected constraint violation
 * (wrong type, NaN/±Infinity, unknown select option, unparseable date,
 * out-of-range geo, over-size or non-JPEG photo, empty/absent required
 * field, or an unknown field key).
 */

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  PHOTO_MAX_BYTES,
  conforms,
  photoByteLength,
  validateRecord,
} from './schema.js';
import type {
  CollectionSpec,
  FieldSpec,
  FieldType,
  RecordValues,
} from './types.js';

// ---------------------------------------------------------------------------
// Fixed pools (all fictional — Req 7.4 / product rule)
// ---------------------------------------------------------------------------

/** Nine distinct, generated field names. */
const NAME_POOL: readonly string[] = [
  'ghostLight',
  'fenMist',
  'emberGlow',
  'pumpkinRing',
  'mothWing',
  'owlHollow',
  'waxDrip',
  'lanternHue',
  'tallowSmoke',
] as const;

/** Select options pool. */
const OPT_POOL: readonly string[] = ['cot', 'mat', 'bunk', 'crib', 'sofa'] as const;

/** A choice guaranteed absent from OPT_POOL (for option-membership violations). */
const UNKNOWN_OPTION = 'zeppelin';

/** A field key guaranteed absent from NAME_POOL (for unknown-field violations). */
const PHANTOM_KEY = 'phantomLantern';

/** The nine field types, in the fixed order used to assemble the collection. */
const TYPES: readonly FieldType[] = [
  'text',
  'longtext',
  'number',
  'select',
  'multiselect',
  'boolean',
  'date',
  'geo',
  'photo',
] as const;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** Safe indexed access with a fallback (noUncheckedIndexedAccess). */
function at<T>(arr: readonly T[], i: number, fallback: T): T {
  return arr[i] ?? fallback;
}

/** Build a JPEG data URL whose decoded payload is exactly `bytes` bytes. */
function jpegDataUrl(bytes: number): string {
  const groups = Math.ceil(bytes / 3);
  const pad = groups * 3 - bytes; // 0, 1, or 2
  const body = 'A'.repeat(groups * 4 - pad) + '='.repeat(pad);
  return `data:image/jpeg;base64,${body}`;
}

type Mode =
  | 'required-empty'
  | 'required-absent'
  | 'type-mismatch'
  | 'semantic'
  | 'unknown-field';

/** A generated schema: collection, per-index names, required flags, options. */
interface GenSchema {
  collection: CollectionSpec;
  names: string[];
  required: boolean[];
  opts: string[];
}

/** A complete test case. */
interface Case {
  schema: GenSchema;
  /** Candidate record handed to both validators (pre-trust-boundary). */
  record: Record<string, unknown>;
  /** Expected acceptance (true) / rejection (false). */
  expectOk: boolean;
  /** For rejected records: the field and constraint the violation must name. */
  expectedField?: string;
  expectedConstraint?: string;
}

// ---------------------------------------------------------------------------
// Schema generator
// ---------------------------------------------------------------------------

const schemaArb: fc.Arbitrary<GenSchema> = fc
  .record({
    names: fc.uniqueArray(fc.constantFrom(...NAME_POOL), {
      minLength: 9,
      maxLength: 9,
    }),
    required: fc.array(fc.boolean(), { minLength: 9, maxLength: 9 }),
    opts: fc.uniqueArray(fc.constantFrom(...OPT_POOL), {
      minLength: 1,
      maxLength: 4,
    }),
  })
  .map(({ names, required, opts }) => {
    const fields: FieldSpec[] = TYPES.map((type, i) => {
      const name = at(names, i, `fallback${i}`);
      const spec: FieldSpec = {
        name,
        type,
        label: `${name} label`,
        required: at(required, i, false),
      };
      if (type === 'select' || type === 'multiselect') {
        spec.options = [...opts];
      }
      return spec;
    });
    return {
      collection: { name: 'lanternKiosk', fields },
      names,
      required,
      opts,
    };
  });

// ---------------------------------------------------------------------------
// Conforming-value generators (per field type)
// ---------------------------------------------------------------------------

function validValueGen(
  type: FieldType,
  required: boolean,
  opts: string[],
): fc.Arbitrary<unknown> {
  switch (type) {
    case 'text':
      return fc.string({ minLength: 1, maxLength: 24 });
    case 'longtext':
      return fc.string({ minLength: 1, maxLength: 200 });
    case 'number':
      return fc.oneof(
        fc.integer({ min: -100_000, max: 100_000 }),
        fc.double({ min: -1000, max: 1000, noNaN: true }),
      );
    case 'select':
      return fc.nat(opts.length - 1).map((i) => at(opts, i, 'cot'));
    case 'multiselect': {
      const entry = fc.nat(opts.length - 1).map((i) => at(opts, i, 'cot'));
      // Required multiselect must be non-empty (Req 1.8); optional may be [].
      return fc.array(entry, {
        minLength: required ? 1 : 0,
        maxLength: 3,
      });
    }
    case 'boolean':
      return fc.boolean();
    case 'date':
      return fc
        .date({ noInvalidDate: true })
        .map((d) => d.toISOString());
    case 'geo':
      return fc.record({
        lat: fc.double({ min: -90, max: 90, noNaN: true }),
        lng: fc.double({ min: -180, max: 180, noNaN: true }),
      });
    case 'photo':
      // 1..2048 decoded bytes, always ≤ 150 KB (Req 1.13).
      return fc.nat(2047).map((n) => jpegDataUrl(n + 1));
  }
}

// ---------------------------------------------------------------------------
// Valid case generator: a fully conforming record for the generated schema
// ---------------------------------------------------------------------------

const validCaseArb: fc.Arbitrary<{ schema: GenSchema; record: Record<string, unknown> }> =
  schemaArb.chain((schema) => {
    const gens: Record<string, fc.Arbitrary<unknown>> = {};
    TYPES.forEach((type, i) => {
      const name = at(schema.names, i, `fallback${i}`);
      const required = at(schema.required, i, false);
      let gen = validValueGen(type, required, schema.opts);
      if (!required) {
        // Optional fields are sometimes absent from the record entirely.
        gen = fc.option(gen, { nil: undefined });
      }
      gens[name] = gen;
    });
    return fc.record(gens).map((raw) => {
      const record: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(raw)) {
        if (v !== undefined) record[k] = v;
      }
      return { schema, record };
    });
  });

// ---------------------------------------------------------------------------
// Invalid case generator: valid record + exactly one injected violation
// ---------------------------------------------------------------------------

/** Wrongly-typed value per field type (Req 1.4–1.10 type checks). */
function wrongTypedValue(type: FieldType): unknown {
  switch (type) {
    case 'text':
      return 123;
    case 'longtext':
      return true;
    case 'number':
      return 'not-a-number';
    case 'select':
      return 42;
    case 'multiselect':
      return 'cot';
    case 'boolean':
      return 1;
    case 'date':
      return 1735689600000; // number, not a string
    case 'geo':
      return '0,0';
    case 'photo':
      return 42;
  }
}

/** Constraint the `type-mismatch` injection must produce, per field type. */
function wrongTypedConstraint(type: FieldType): string {
  switch (type) {
    case 'text':
    case 'longtext':
    case 'number':
    case 'multiselect':
    case 'boolean':
      return 'type-mismatch';
    case 'select':
      return 'select-option-unknown';
    case 'date':
      return 'invalid-date';
    case 'geo':
      return 'invalid-geo';
    case 'photo':
      return 'invalid-photo';
  }
}

/** Semantically invalid (well-typed but rule-violating) value, per type. */
function semanticBadValue(type: FieldType, variant: number): unknown {
  switch (type) {
    case 'number':
      return variant === 0 ? Number.NaN : Number.POSITIVE_INFINITY;
    case 'select':
      return UNKNOWN_OPTION;
    case 'multiselect':
      return variant === 0
        ? [UNKNOWN_OPTION]
        : [at(OPT_POOL, 0, 'cot'), UNKNOWN_OPTION];
    case 'date':
      return variant === 0 ? 'not-a-date' : '';
    case 'geo':
      return variant === 0
        ? { lat: 90.5, lng: 0 } // just outside the boundary (Req 1.12)
        : { lat: 0, lng: -180.5 };
    case 'photo':
      return variant === 0
        ? 'data:image/png;base64,AAAA' // wrong mime
        : jpegDataUrl(PHOTO_MAX_BYTES + 1); // one byte over 150 KB
    default:
      // text / longtext / boolean have no semantic rule beyond type
      // and required-ness; the caller coerces the mode before we get here.
      return 'unreachable';
  }
}

function semanticConstraint(type: FieldType): string {
  switch (type) {
    case 'number':
      return 'type-mismatch'; // NaN / ±Infinity fail the finite check
    case 'select':
    case 'multiselect':
      return 'select-option-unknown';
    case 'date':
      return 'invalid-date';
    case 'geo':
      return 'invalid-geo';
    case 'photo':
      return 'invalid-photo';
    default:
      return 'type-mismatch';
  }
}

const invalidCaseArb: fc.Arbitrary<{
  schema: GenSchema;
  record: Record<string, unknown>;
  expectedField: string;
  expectedConstraint: string;
}> = validCaseArb.chain((base) =>
  fc
    .record({
      mode: fc.constantFrom<Mode>(
        'required-empty',
        'required-absent',
        'type-mismatch',
        'semantic',
        'unknown-field',
      ),
      idx: fc.nat(8),
      variant: fc.nat(1),
    })
    .map(({ mode, idx, variant }) => {
      const fieldName = at(base.schema.names, idx, `fallback${idx}`);
      const type = at(TYPES, idx, 'text');
      const required = at(base.schema.required, idx, false);

      // Coerce unavailable modes to an always-available violation so the
      // record still violates exactly one constraint.
      let m = mode;
      if ((m === 'required-empty' || m === 'required-absent') && !required) {
        m = 'type-mismatch';
      }
      if (m === 'semantic' && (type === 'text' || type === 'longtext' || type === 'boolean')) {
        m = 'type-mismatch';
      }

      const record: Record<string, unknown> = { ...base.record };
      let expectedField = fieldName;
      let expectedConstraint = '';

      switch (m) {
        case 'required-empty': {
          // Empty form per type: '' for strings, [] for multiselect, null otherwise (Req 1.8).
          if (type === 'multiselect') record[fieldName] = [];
          else if (type === 'text' || type === 'longtext') record[fieldName] = '';
          else record[fieldName] = null;
          expectedConstraint = 'required';
          break;
        }
        case 'required-absent': {
          delete record[fieldName];
          expectedConstraint = 'required';
          break;
        }
        case 'type-mismatch': {
          record[fieldName] = wrongTypedValue(type);
          expectedConstraint = wrongTypedConstraint(type);
          break;
        }
        case 'semantic': {
          record[fieldName] = semanticBadValue(type, variant);
          expectedConstraint = semanticConstraint(type);
          break;
        }
        case 'unknown-field': {
          record[PHANTOM_KEY] = 'boo';
          expectedField = PHANTOM_KEY;
          expectedConstraint = 'unknown-field';
          break;
        }
      }

      return {
        schema: base.schema,
        record,
        expectedField,
        expectedConstraint,
      };
    }),
);

// ---------------------------------------------------------------------------
// The property
// ---------------------------------------------------------------------------

const anyCaseArb: fc.Arbitrary<Case> = fc.oneof(
  validCaseArb.map((c) => ({
    schema: c.schema,
    record: c.record,
    expectOk: true,
  })),
  invalidCaseArb.map((c) => ({
    schema: c.schema,
    record: c.record,
    expectOk: false,
    expectedField: c.expectedField,
    expectedConstraint: c.expectedConstraint,
  })),
);

describe('Property 1: validation-acceptance (schema.prop.test.ts)', () => {
  it(
    'store-facing validator accepts exactly when the conforms oracle accepts, and every rejection names the failing field and constraint',
    () => {
      fc.assert(
        fc.property(anyCaseArb, (testCase) => {
          const { schema, record, expectOk, expectedField, expectedConstraint } =
            testCase;

          // Deliberately out-of-domain candidate values (wrong types, NaN,
          // out-of-range geo, ...) are the whole point of this test, so the
          // generated record is cast across the trust boundary on purpose.
          const values = record as unknown as RecordValues;

          const oracle = conforms(schema.collection, values);
          const storeFacing = validateRecord(schema.collection, values);

          // Acceptance parity: both agree, and both match the expectation.
          expect(oracle.ok).toBe(expectOk);
          expect(storeFacing.ok).toBe(expectOk);

          // The wrapper is exactly the oracle in full-record (create) mode.
          expect(storeFacing).toEqual(oracle);

          if (!expectOk) {
            expect(oracle.ok).toBe(false);
            expect(storeFacing.ok).toBe(false);
            if (!oracle.ok && !storeFacing.ok) {
              // Every rejection names the failing field and constraint.
              expect(typeof oracle.field).toBe('string');
              expect(typeof oracle.constraint).toBe('string');
              expect(oracle.field).toBe(expectedField);
              expect(oracle.constraint).toBe(expectedConstraint);
              expect(storeFacing.field).toBe(expectedField);
              expect(storeFacing.constraint).toBe(expectedConstraint);
            }
          }
        }),
        // Fixed seed for reproducibility; ≥200 runs.
        { seed: 12345, numRuns: 200 },
      );
    },
  );
});

// ---------------------------------------------------------------------------
// Core-P2: photo size measure agrees with validation
// ---------------------------------------------------------------------------

describe('Property 5: Photo size measure agrees with validation (Core-P2)', () => {
  // Feature: ui-library, Property 5: Photo size measure agrees with validation (Core-P2)
  // **Validates: Requirements 15.2, 15.3, 15.4, 15.6**
  const photoCollection: CollectionSpec = {
    name: 'kiosk',
    fields: [{ name: 'snapshot', type: 'photo', label: 'snapshot', required: false }],
  };

  const b64Char = fc.constantFrom(
    ...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'.split(''),
  );

  /** Near-valid data URLs: sizes around the limit, mixed MIME, bad padding/length/chars. */
  const nearValid = fc
    .record({
      mime: fc.constantFrom('jpeg', 'jpeg', 'jpeg', 'png'),
      bytes: fc.oneof(
        fc.integer({ min: 0, max: 64 }),
        fc.integer({ min: PHOTO_MAX_BYTES - 4, max: PHOTO_MAX_BYTES + 4 }),
      ),
      mutation: fc.constantFrom('none', 'none', 'none', 'trim', 'badchar', 'extrapad', 'ws'),
    })
    .map(({ mime, bytes, mutation }) => {
      let body = jpegDataUrl(bytes).slice('data:image/jpeg;base64,'.length);
      if (mutation === 'trim') body = body.slice(0, -1);
      else if (mutation === 'badchar') body = '!' + body.slice(1);
      else if (mutation === 'extrapad') body += '=';
      else if (mutation === 'ws') body = body.slice(0, 4) + ' ' + body.slice(4);
      return `data:image/${mime};base64,${body}`;
    });

  const shortBase64 = fc
    .array(b64Char, { maxLength: 24 })
    .map((cs) => `data:image/jpeg;base64,${cs.join('')}`);

  it('photoByteLength(s) is a number <= PHOTO_MAX_BYTES exactly when conforms accepts s', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), shortBase64, nearValid), (s) => {
        const len = photoByteLength(s);
        const measured = len !== null && len <= PHOTO_MAX_BYTES;
        const accepted = conforms(photoCollection, { snapshot: s }).ok;
        expect(measured).toBe(accepted);
      }),
      { seed: 12345, numRuns: 300 },
    );
  });
});
