import { describe, expect, it } from 'vitest';
import { groupSpaceCode, parseHashRoute, routeToHash } from './route';

describe('parseHashRoute', () => {
  it('parses empty, "#" and "#/" to the list route', () => {
    for (const h of ['', '#', '#/']) expect(parseHashRoute(h)).toEqual({ kind: 'list' });
  });

  it('parses the new route', () => {
    expect(parseHashRoute('#/new')).toEqual({ kind: 'new' });
  });

  it('parses an observation route', () => {
    expect(parseHashRoute('#/observation/abc-123')).toEqual({ kind: 'observation', id: 'abc-123' });
  });

  it('falls back to the list route for unknown hashes', () => {
    expect(parseHashRoute('#/nowhere')).toEqual({ kind: 'list' });
    expect(parseHashRoute('#/observation/')).toEqual({ kind: 'list' });
  });

  it('decodes ids that needed URI encoding', () => {
    const id = 'obs/one #2?';
    const hash = routeToHash({ kind: 'observation', id });
    expect(hash).toBe('#/observation/obs%2Fone%20%232%3F');
    expect(parseHashRoute(hash)).toEqual({ kind: 'observation', id });
  });

  it('falls back to the list route on malformed percent-encoding', () => {
    expect(parseHashRoute('#/observation/%E0%A4%A')).toEqual({ kind: 'list' });
  });
});

describe('routeToHash', () => {
  it('serialises each route', () => {
    expect(routeToHash({ kind: 'list' })).toBe('#/');
    expect(routeToHash({ kind: 'new' })).toBe('#/new');
    expect(routeToHash({ kind: 'observation', id: 'o1' })).toBe('#/observation/o1');
  });
});

describe('groupSpaceCode', () => {
  it('groups a 16-character code in fours', () => {
    expect(groupSpaceCode('ABCDEFGHIJKLMNOP')).toBe('ABCD EFGH IJKL MNOP');
  });

  it('keeps a short final group without a trailing space', () => {
    expect(groupSpaceCode('ABCDEFGHIJKLMNO')).toBe('ABCD EFGH IJKL MNO');
  });
});
