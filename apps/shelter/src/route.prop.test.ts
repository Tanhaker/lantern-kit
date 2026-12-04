import fc from 'fast-check';
import { describe, it } from 'vitest';
import { parseHashRoute, routeToHash, type Route } from './route';

// **Validates: Requirements 4.2, 4.3, 4.4, 4.5, 4.6**

const routeArb: fc.Arbitrary<Route> = fc.oneof(
  fc.constant<Route>({ kind: 'list' }),
  fc.constant<Route>({ kind: 'check-in' }),
  // Unicode strings are always well-formed (no lone surrogates), so they can be URI-encoded.
  fc
    .string({ minLength: 1, unit: 'grapheme' })
    .map((id): Route => ({ kind: 'guest', id })),
);

describe('route round trip', () => {
  it('parseHashRoute(routeToHash(route)) equals route', () => {
    fc.assert(
      fc.property(routeArb, (route) => {
        const parsed = parseHashRoute(routeToHash(route));
        return JSON.stringify(parsed) === JSON.stringify(route);
      }),
      { numRuns: 300, seed: 20240611 },
    );
  });
});
