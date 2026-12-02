import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

describe('core workspace smoke', () => {
  it('Yjs loads and documents accept updates', () => {
    const doc = new Y.Doc();
    doc.getMap('collections').set('smoke', 'lantern');
    const update = Y.encodeStateAsUpdate(doc);
    const doc2 = new Y.Doc();
    Y.applyUpdate(doc2, update);
    expect(doc2.getMap('collections').get('smoke')).toBe('lantern');
  });

  it('barrel resolves', async () => {
    const core = await import('./index.js');
    expect(core.CORE_VERSION).toBe('0.1.0');
  });
});
