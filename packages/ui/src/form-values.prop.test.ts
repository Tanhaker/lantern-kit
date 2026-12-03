import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { FieldSpec, FieldValue } from '@lantern-kit/core';
import { fromFormInput, toFormInput } from './form-values.js';

const OPTIONS = ['alpha', 'beta', 'gamma'];

const dateArb = fc
  .date({ min: new Date('1970-01-01T00:00:00Z'), max: new Date('2999-12-31T00:00:00Z'), noInvalidDate: true })
  .map((d) => d.toISOString().slice(0, 10));

// `+ 0` normalises -0 to 0 (String(-0) is "0", so -0 cannot round-trip).
const finite = fc.double({ noNaN: true, noDefaultInfinity: true }).map((n) => n + 0);

const caseArb: fc.Arbitrary<{ field: FieldSpec; value: FieldValue }> = fc.oneof(
  fc.string().map((value) => ({ field: spec('text'), value })),
  fc.string().map((value) => ({ field: spec('longtext'), value })),
  finite.map((value) => ({ field: spec('number'), value })),
  fc.constantFrom(...OPTIONS).map((value) => ({ field: spec('select'), value })),
  fc.subarray(OPTIONS).map((value) => ({ field: spec('multiselect'), value })),
  fc.boolean().map((value) => ({ field: spec('boolean'), value })),
  dateArb.map((value) => ({ field: spec('date'), value })),
  fc
    .record({ lat: finite, lng: finite })
    .map((value) => ({ field: spec('geo'), value })),
  fc.string({ minLength: 1 }).map((value) => ({ field: spec('photo'), value: `data:image/jpeg;base64,${value}` })),
);

function spec(type: FieldSpec['type']): FieldSpec {
  return {
    name: 'f',
    type,
    label: 'F',
    required: false,
    ...(type === 'select' || type === 'multiselect' ? { options: OPTIONS } : {}),
  };
}

describe('form value properties', () => {
  // Feature: ui-library, Property P-UI2: Form value round-trip
  it('P-UI2: fromFormInput(toFormInput(v)) equals v', () => {
    // **Validates: Requirements 6.1, 6.2, 6.8**
    fc.assert(
      fc.property(caseArb, ({ field, value }) => {
        const back = fromFormInput(field, toFormInput(field, value));
        if (field.type === 'number') {
          expect(back === value).toBe(true);
        } else {
          expect(back).toEqual(value);
        }
      }),
      { numRuns: 300, seed: 424242 },
    );
  });
});
