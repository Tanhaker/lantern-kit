import { describe, expect, it, vi } from 'vitest';
import {
  SPACES_KEY,
  SpaceManager,
  getLastServerStateVector,
  setLastServerStateVector,
  type SpaceStorage,
} from './spaces.js';
import type { SpaceCodeError, SpaceInfo } from './types.js';

function mockStorage(): SpaceStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

const GOOD = 'ABCDEFGHJK234567';

describe('SpaceManager', () => {
  it('join persists and survives a simulated relaunch', () => {
    const storage = mockStorage();
    const a = new SpaceManager({ storage, now: () => 1234 });
    const res = a.join(GOOD, '  Caspar Spectre ');
    expect(res).toEqual({ code: GOOD, displayName: 'Caspar Spectre', joinedAt: 1234 });

    const b = new SpaceManager({ storage });
    expect(b.current()).toEqual(res);
    expect(b.list()).toEqual([res]);
    expect(storage.data.has(SPACES_KEY)).toBe(true);
  });

  it('rejects invalid codes and empty names without persisting', () => {
    const storage = mockStorage();
    const m = new SpaceManager({ storage });
    for (const code of ['SHORT2', 'abcdefghij234567', 'ABCDEFGHI1', 'ABCDEFGHIJ8', 'ABCDEFGHIJ 2', '']) {
      const r = m.join(code, 'Moira Boglarka') as SpaceCodeError;
      expect(r.kind).toBe('SpaceCodeError');
      expect(r.field).toBe('code');
    }
    for (const name of ['', '   ']) {
      const r = m.join(GOOD, name) as SpaceCodeError;
      expect(r.kind).toBe('SpaceCodeError');
      expect(r.field).toBe('displayName');
    }
    expect(m.list()).toEqual([]);
    expect(m.current()).toBeNull();
  });

  it('accepts the minimum 10-char code', () => {
    const m = new SpaceManager({ storage: mockStorage() });
    expect((m.join('ABCDEFGHIJ', 'Name') as SpaceInfo).code).toBe('ABCDEFGHIJ');
  });

  it('leave removes the space; rejoining replaces rather than duplicates', () => {
    const m = new SpaceManager({ storage: mockStorage() });
    m.join(GOOD, 'One');
    m.join('ZZZZZZZZZZ', 'Two');
    m.join(GOOD, 'Three');
    expect(m.list().map((s) => s.displayName)).toEqual(['Two', 'Three']);
    expect(m.current()?.code).toBe(GOOD);
    m.leave(GOOD);
    expect(m.current()?.code).toBe('ZZZZZZZZZZ');
  });

  it('makes no network calls', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    try {
      const m = new SpaceManager({ storage: mockStorage() });
      m.join(m.generateCode(), 'Name');
      m.current();
      m.list();
      m.leave(GOOD);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('generates valid, 16-char, distinct codes', () => {
    const m = new SpaceManager({ storage: mockStorage() });
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const c = m.generateCode();
      expect(c).toMatch(/^[A-Z2-7]{16}$/);
      seen.add(c);
    }
    expect(seen.size).toBe(200);
  });

  it('tolerates corrupt stored data', () => {
    const storage = mockStorage();
    storage.setItem(SPACES_KEY, '{not json');
    expect(new SpaceManager({ storage }).list()).toEqual([]);
  });

  it('state vector helpers round-trip using the sync client key', () => {
    const storage = mockStorage();
    expect(getLastServerStateVector(storage, GOOD)).toBeNull();
    setLastServerStateVector(storage, GOOD, new Uint8Array([1, 2, 3]));
    expect(storage.data.has(`lantern.sync.sv.${GOOD}`)).toBe(true);
    expect(Array.from(getLastServerStateVector(storage, GOOD) ?? [])).toEqual([1, 2, 3]);
  });
});
