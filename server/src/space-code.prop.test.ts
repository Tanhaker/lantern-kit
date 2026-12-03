import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { toBase64 } from './codec.js';
import { handleSync } from './handle-sync.js';
import { InMemorySyncStore } from './sync-store.js';

// Duplicated on purpose: server must not import from packages/core.
const SPEC_PATTERN = /^[A-Z2-7]{10,}$/;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.split('');
const emptySV = toBase64(Y.encodeStateVector(new Y.Doc()));

const validCodeArb = fc
  .array(fc.constantFrom(...BASE32), { minLength: 10, maxLength: 40 })
  .map((a) => a.join(''));

const candidateArb = fc.oneof(
  validCodeArb,
  fc.array(fc.constantFrom(...BASE32), { minLength: 0, maxLength: 9 }).map((a) => a.join('')),
  fc.tuple(validCodeArb, fc.nat(), fc.constantFrom('a', '0', '1', '8', '9', ' ', '-', '=', '\n', 'é'))
    .map(([c, i, ch]) => c.slice(0, i % c.length) + ch + c.slice(i % c.length)),
  fc.string({ maxLength: 30 }),
  fc.stringMatching(/^[A-Za-z0-9]{0,20}$/),
);

describe('handleSync space-code property tests', () => {
  /**
   * Property 11: Space-code validity (handleSync half; join/generateCode half lives in core).
   * **Validates: Requirements 6.6, 6.7, 7.3**
   */
  it('Property 11: handleSync returns 400 for exactly the invalid space codes', async () => {
    await fc.assert(
      fc.asyncProperty(candidateArb, async (code) => {
        const handler = handleSync(new InMemorySyncStore());
        const res = await handler(code, { stateVector: emptySV });
        if (SPEC_PATTERN.test(code)) {
          expect(res.code).toBe(200);
        } else {
          expect(res.code).toBe(400);
        }
      }),
      { numRuns: 300, seed: 1101 },
    );
  });
});
