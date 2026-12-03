import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SpaceManager, type SpaceStorage } from './spaces.js';
import type { SpaceCodeError, SpaceInfo } from './types.js';

const SPEC_PATTERN = /^[A-Z2-7]{10,}$/;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.split('');
const RUNS = { numRuns: 300, seed: 1101 };

function mockStorage(): SpaceStorage {
  const data = new Map<string, string>();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

const validCodeArb = fc
  .array(fc.constantFrom(...BASE32), { minLength: 10, maxLength: 40 })
  .map((a) => a.join(''));

/** Valid codes, near-misses (short, lowercase, digits 0/1/8/9, punctuation, whitespace) and arbitrary strings. */
const candidateArb = fc.oneof(
  validCodeArb,
  fc.array(fc.constantFrom(...BASE32), { minLength: 0, maxLength: 9 }).map((a) => a.join('')),
  fc.tuple(validCodeArb, fc.nat(), fc.constantFrom('a', '0', '1', '8', '9', ' ', '-', '=', '\n', 'é'))
    .map(([c, i, ch]) => c.slice(0, i % c.length) + ch + c.slice(i % c.length)),
  fc.string({ maxLength: 30 }),
  fc.stringMatching(/^[A-Za-z0-9]{0,20}$/),
);

describe('SpaceManager property tests', () => {
  /**
   * Property 11: Space-code validity (join half; handleSync half lives in server).
   * **Validates: Requirements 6.1, 6.2, 6.6, 6.7**
   */
  it('Property 11: join accepts exactly codes matching /^[A-Z2-7]{10,}$/', () => {
    fc.assert(
      fc.property(candidateArb, (code) => {
        const m = new SpaceManager({ storage: mockStorage(), now: () => 1 });
        const res = m.join(code, 'Winnie Wisp');
        if (SPEC_PATTERN.test(code)) {
          expect((res as SpaceInfo).code).toBe(code);
          expect(m.current()?.code).toBe(code);
        } else {
          expect((res as SpaceCodeError).kind).toBe('SpaceCodeError');
          expect((res as SpaceCodeError).field).toBe('code');
          expect(m.list()).toEqual([]);
        }
      }),
      RUNS,
    );
  });

  /**
   * Property 11: generated codes are valid, 16 chars, and unique across calls.
   * **Validates: Requirements 6.1, 6.2, 6.6, 6.7**
   */
  it('Property 11: generateCode yields valid, 16-char, unique codes', () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 50 }), (n) => {
        const m = new SpaceManager({ storage: mockStorage() });
        const seen = new Set<string>();
        for (let i = 0; i < n; i++) {
          const code = m.generateCode();
          expect(code).toHaveLength(16);
          expect(SPEC_PATTERN.test(code)).toBe(true);
          expect((m.join(code, 'Odile Ember') as SpaceInfo).code).toBe(code);
          seen.add(code);
        }
        expect(seen.size).toBe(n);
      }),
      RUNS,
    );
  });
});
