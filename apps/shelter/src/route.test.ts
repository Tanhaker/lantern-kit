import { describe, expect, it } from 'vitest';
import { groupSpaceCode, parseHashRoute, routeToHash } from './route';

describe('parseHashRoute', () => {
  it('parses empty, "#" and "#/" to the list route', () => {
    for (const h of ['', '#', '#/']) expect(parseHashRoute(h)).toEqual({ kind: 'list' });
  });

  it('parses the check-in route', () => {
    expect(parseHashRoute('#/check-in')).toEqual({ kind: 'check-in' });
  });

  it('parses a guest route', () => {
    expect(parseHashRoute('#/guest/abc-123')).toEqual({ kind: 'guest', id: 'abc-123' });
  });

  it('falls back to the list route for unknown hashes', () => {
    expect(parseHashRoute('#/nowhere')).toEqual({ kind: 'list' });
    expect(parseHashRoute('#/guest/')).toEqual({ kind: 'list' });
  });

  it('decodes ids that needed URI encoding', () => {
    const id = 'guest/one #2?';
    const hash = routeToHash({ kind: 'guest', id });
    expect(hash).toBe('#/guest/guest%2Fone%20%232%3F');
    expect(parseHashRoute(hash)).toEqual({ kind: 'guest', id });
  });

  it('falls back to the list route on malformed percent-encoding', () => {
    expect(parseHashRoute('#/guest/%E0%A4%A')).toEqual({ kind: 'list' });
  });
});

describe('routeToHash', () => {
  it('serialises each route', () => {
    expect(routeToHash({ kind: 'list' })).toBe('#/');
    expect(routeToHash({ kind: 'check-in' })).toBe('#/check-in');
    expect(routeToHash({ kind: 'guest', id: 'g1' })).toBe('#/guest/g1');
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
