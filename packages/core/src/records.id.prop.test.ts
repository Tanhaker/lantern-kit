/**
 * Property-based test for record id generation.
 *
 * **Validates: Requirements 2.1, 2.3**
 *
 * Ids must be well-formed v4 UUIDs and unique, both with `crypto.randomUUID`
 * and on the fallback path used on non-secure origins (plain-HTTP LAN IP),
 * where `randomUUID` is missing.
 */

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { newRecordId, type IdCrypto } from './records.js';

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Web Crypto without `randomUUID`, as in an insecure context. */
const insecure: IdCrypto = {
  getRandomValues: (a) => globalThis.crypto.getRandomValues(a as never) as never,
};

describe('newRecordId (property)', () => {
  it('fallback path: valid v4 format for any random bytes', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 16, maxLength: 16 }), (bytes) => {
        const c: IdCrypto = {
          getRandomValues: (a) => {
            (a as unknown as Uint8Array).set(bytes);
            return a;
          },
        };
        expect(newRecordId(c)).toMatch(V4);
      }),
      { seed: 20240131 },
    );
  });

  it('fallback path: no collisions across many ids', () => {
    const ids = new Set<string>();
    const n = 20_000;
    for (let i = 0; i < n; i++) ids.add(newRecordId(insecure));
    expect(ids.size).toBe(n);
  });

  it('uses randomUUID when present, and the default environment gives valid ids', () => {
    expect(newRecordId({ randomUUID: () => 'fixed', getRandomValues: insecure.getRandomValues })).toBe(
      'fixed',
    );
    expect(newRecordId()).toMatch(V4);
  });
});
