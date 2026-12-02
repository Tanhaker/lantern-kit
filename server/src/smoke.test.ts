import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

describe('server workspace smoke', () => {
  it('Yjs binary utilities load and merge empty updates', () => {
    const doc = new Y.Doc();
    const a = Y.encodeStateAsUpdate(doc);
    const merged = Y.mergeUpdates([a, a]);
    expect(merged.length).toBeGreaterThan(0);
    expect(Y.encodeStateVectorFromUpdate(merged).length).toBeGreaterThan(0);
  });

  it('diffUpdate against a full state vector carries no changes', () => {
    const doc = new Y.Doc();
    doc.getMap('t').set('k', 1);
    const u = Y.encodeStateAsUpdate(doc);
    const sv = Y.encodeStateVectorFromUpdate(u);
    const twin = new Y.Doc();
    Y.applyUpdate(twin, u);
    Y.applyUpdate(twin, Y.diffUpdate(u, sv));
    expect(twin.getMap('t').get('k')).toBe(1);
    expect(Array.from(Y.encodeStateVector(twin))).toEqual(
      Array.from(Y.encodeStateVector(doc)),
    );
  });
});
