import { describe, expect, it } from 'vitest';
import type { FieldSpec } from '@lantern-kit/core';
import { formatValue } from './format-value.js';

const f = (type: FieldSpec['type'], label = 'Thing'): FieldSpec => ({
  name: 'x',
  type,
  label,
  required: false,
});

describe('formatValue', () => {
  it('returns "empty" for null and undefined', () => {
    expect(formatValue(f('text'), null)).toBe('empty');
    expect(formatValue(f('photo'), undefined)).toBe('empty');
  });

  it('returns a photo object with alt and never the data URL', () => {
    const url = 'data:image/jpeg;base64,AAAA';
    const out = formatValue(f('photo', 'Lantern shot'), url);
    expect(out).toEqual({ kind: 'photo', alt: expect.stringContaining('Lantern shot') });
    expect(JSON.stringify(out)).not.toContain('base64');
  });

  it('formats geo with 5 decimals', () => {
    expect(formatValue(f('geo'), { lat: 1.5, lng: -2.123456789 })).toBe('1.50000, -2.12346');
  });

  it('joins multiselect with ", "', () => {
    expect(formatValue(f('multiselect'), ['a', 'b', 'c'])).toBe('a, b, c');
  });

  it('passes through number, date, boolean, select', () => {
    expect(formatValue(f('number'), 42)).toBe('42');
    expect(formatValue(f('date'), '2031-01-02')).toBe('2031-01-02');
    expect(formatValue(f('boolean'), false)).toBe('false');
    expect(formatValue(f('select'), 'Pumpkin')).toBe('Pumpkin');
  });
});
