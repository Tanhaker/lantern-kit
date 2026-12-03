import { describe, expect, it } from 'vitest';
import type { FieldSpec } from '@lantern-kit/core';
import { buildValues, fromFormInput, toFormInput } from './form-values.js';

const f = (type: FieldSpec['type'], name = type as string): FieldSpec => ({
  name,
  type,
  label: name,
  required: false,
  ...(type === 'select' || type === 'multiselect' ? { options: ['a', 'b'] } : {}),
});

describe('toFormInput', () => {
  it('converts each field type', () => {
    expect(toFormInput(f('text'), 'Hi')).toBe('Hi');
    expect(toFormInput(f('number'), 4.5)).toBe('4.5');
    expect(toFormInput(f('select'), 'a')).toBe('a');
    expect(toFormInput(f('multiselect'), ['a', 'b'])).toEqual(['a', 'b']);
    expect(toFormInput(f('boolean'), true)).toBe(true);
    expect(toFormInput(f('date'), '2024-05-06T10:11:12.345Z')).toBe('2024-05-06');
    expect(toFormInput(f('geo'), { lat: 1.5, lng: -2 })).toEqual({ lat: '1.5', lng: '-2' });
    expect(toFormInput(f('photo'), 'data:x')).toBe('data:x');
  });

  it('maps null to empty inputs', () => {
    expect(toFormInput(f('text'), null)).toBe('');
    expect(toFormInput(f('date'), null)).toBe('');
    expect(toFormInput(f('multiselect'), null)).toEqual([]);
    expect(toFormInput(f('boolean'), null)).toBe(false);
    expect(toFormInput(f('geo'), null)).toEqual({ lat: '', lng: '' });
  });
});

describe('fromFormInput', () => {
  it('maps empty strings to null for number, select, date, photo', () => {
    for (const t of ['number', 'select', 'date', 'photo'] as const) {
      expect(fromFormInput(f(t), '')).toBeNull();
    }
  });

  it('keeps empty text as a string', () => {
    expect(fromFormInput(f('text'), '')).toBe('');
  });

  it('parses numbers and returns raw non-finite strings', () => {
    expect(fromFormInput(f('number'), '12.5')).toBe(12.5);
    expect(fromFormInput(f('number'), 'abc')).toBe('abc');
    expect(fromFormInput(f('number'), 'Infinity')).toBe('Infinity');
  });

  it('handles geo', () => {
    expect(fromFormInput(f('geo'), { lat: '', lng: '' })).toBeNull();
    expect(fromFormInput(f('geo'), { lat: '1', lng: '2' })).toEqual({ lat: 1, lng: 2 });
    const bad = fromFormInput(f('geo'), { lat: '1', lng: '' }) as { lat: number; lng: number };
    expect(bad.lat).toBe(1);
    expect(bad.lng).toBeNaN();
    const bad2 = fromFormInput(f('geo'), { lat: 'x', lng: '2' }) as { lat: number; lng: number };
    expect(bad2.lat).toBeNaN();
    expect(bad2.lng).toBe(2);
  });
});

describe('buildValues', () => {
  const fields = [f('text', 'name'), f('number', 'age'), f('date', 'seen')];

  it('create mode omits null results', () => {
    const v = buildValues(fields, { name: 'Ada', age: '', seen: '' }, null);
    expect(v).toEqual({ name: 'Ada' });
  });

  it('update mode includes only changed fields', () => {
    const initial = { name: 'Ada', age: '3', seen: '2024-01-01' };
    const v = buildValues(fields, { ...initial, age: '' }, initial);
    expect(v).toEqual({ age: null });
  });

  it('never rewrites an untouched stored datetime', () => {
    const stored = '2024-01-01T08:30:00.123Z';
    const initial = { name: 'Ada', age: '', seen: toFormInput(f('date'), stored) as string };
    const v = buildValues(fields, { ...initial, name: 'Bo' }, initial);
    expect(v).toEqual({ name: 'Bo' });
    expect('seen' in v).toBe(false);
  });
});
