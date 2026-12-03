import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { fromBase64, toBase64 } from './codec.js';
import { handleSync } from './handle-sync.js';
import { InMemorySyncStore } from './sync-store.js';

const SPACE = 'LANTERNFENSPACE22';
const emptySV = toBase64(Y.encodeStateVector(new Y.Doc()));

const NAMES = ['Caspar Spectre', 'Winnie Wisp', 'Barnaby Bonesworth', 'Odile Ember', 'Mortimer Gourd'];
const KEYS = ['k1', 'k2', 'k3', 'k4'];

const editArb = fc.record({
  key: fc.constantFrom(...KEYS),
  value: fc.constantFrom(...NAMES),
});

/** Several fictional client docs, each making a series of edits; every edit yields one update. */
const clientUpdatesArb = fc
  .array(fc.array(editArb, { minLength: 1, maxLength: 4 }), { minLength: 1, maxLength: 4 })
  .map((clients) => {
    const updates: Uint8Array[] = [];
    for (const edits of clients) {
      const doc = new Y.Doc();
      doc.on('update', (u: Uint8Array) => updates.push(u));
      for (const e of edits) doc.getMap('collection:guests').set(e.key, e.value);
    }
    return updates;
  });

/** A push order that covers every update at least once, with arbitrary extra duplicates, shuffled. */
const scenarioArb = clientUpdatesArb.chain((updates) =>
  fc
    .tuple(
      fc.shuffledSubarray(updates.map((_, i) => i), {
        minLength: updates.length,
        maxLength: updates.length,
      }),
      fc.array(fc.nat({ max: updates.length - 1 }), { maxLength: 8 }),
    )
    .chain(([base, extras]) =>
      fc.shuffledSubarray([...base, ...extras], {
        minLength: base.length + extras.length,
        maxLength: base.length + extras.length,
      }),
    )
    .map((order) => ({ updates, order })),
);

describe('handleSync property tests', () => {
  /**
   * Property 8: Server round-trip.
   * **Validates: Requirements 4.1, 4.2, 4.10, 4.13**
   */
  it('Property 8: returned diffs merge to the direct Y.mergeUpdates result', async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async ({ updates, order }) => {
        const handler = handleSync(new InMemorySyncStore());
        const replica = new Y.Doc();
        const pushed: Uint8Array[] = [];

        for (const idx of order) {
          const update = updates[idx]!;
          pushed.push(update);
          const res = await handler(SPACE, { update: toBase64(update), stateVector: emptySV });
          expect(res.code).toBe(200);
          if (res.code !== 200) return;
          Y.applyUpdate(replica, fromBase64(res.update));
          // State vector is consistent with everything pushed so far.
          expect(Array.from(fromBase64(res.stateVector))).toEqual(
            Array.from(Y.encodeStateVectorFromUpdate(Y.mergeUpdates(pushed))),
          );
        }

        const expectedMerged = Y.mergeUpdates(updates);
        const expected = new Y.Doc();
        Y.applyUpdate(expected, expectedMerged);

        expect(replica.getMap('collection:guests').toJSON()).toEqual(
          expected.getMap('collection:guests').toJSON(),
        );
        expect(Array.from(Y.encodeStateVector(replica))).toEqual(
          Array.from(Y.encodeStateVectorFromUpdate(expectedMerged)),
        );

        // A final pull returns the same state vector as the directly merged update.
        const pull = await handler(SPACE, { stateVector: emptySV });
        expect(pull.code).toBe(200);
        if (pull.code !== 200) return;
        expect(Array.from(fromBase64(pull.stateVector))).toEqual(
          Array.from(Y.encodeStateVectorFromUpdate(expectedMerged)),
        );
      }),
      { numRuns: 200, seed: 20240813 },
    );
  });
});
