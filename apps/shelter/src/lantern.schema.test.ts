/**
 * Example tests for the Guest_Schema (Req 2.11, 2.12, 2.13, 11.2, 11.3).
 * Fictional data only.
 */

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import {
  LocalStore,
  parseSchema,
  type FieldSpec,
  type RecordValues,
  type SchemaSpec,
} from '@lantern-kit/core';

import { guestSchema } from './lantern.schema.js';

const stores: LocalStore[] = [];
let counter = 0;

async function openStore(): Promise<LocalStore> {
  (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange = IDBKeyRange;
  const store = new LocalStore({
    space: `SHELTER-SCHEMA-${counter++}`,
    schema: guestSchema,
    displayName: 'Moira Boglarka',
    indexedDbFactory: new IDBFactory(),
  });
  stores.push(store);
  await store.ready();
  return store;
}

afterEach(async () => {
  await Promise.all(stores.splice(0).map((s) => s.close()));
});

const completeGuest: RecordValues = {
  fullName: 'Wren Hollow',
  householdSize: 4,
  bed: 'B-12',
  needs: ['insulin', 'pet'],
  arrivedOn: '2031-10-31',
  status: 'checked-in',
  notes: 'Fictional guest for tests.',
};

function guestFields(): FieldSpec[] {
  const parsed = parseSchema(guestSchema);
  if ('kind' in parsed) throw new Error('guestSchema rejected by parseSchema');
  const guests = parsed.collections.find((c) => c.name === 'guests');
  if (!guests) throw new Error('no guests collection');
  return guests.fields;
}

describe('guestSchema shape', () => {
  it('is accepted by parseSchema', () => {
    const parsed = parseSchema(guestSchema);
    expect('kind' in parsed).toBe(false);
    expect((parsed as SchemaSpec).collections).toHaveLength(1);
  });

  it('has the seven fields with the stated types, flags, labels, and options', () => {
    const fields = guestFields();
    expect(
      fields.map((f) => [f.name, f.type, f.required, f.label, f.options]),
    ).toEqual([
      ['fullName', 'text', true, 'Full name', undefined],
      ['householdSize', 'number', false, 'Household size', undefined],
      ['bed', 'text', false, 'Bed', undefined],
      [
        'needs',
        'multiselect',
        false,
        'Needs',
        ['insulin', 'wheelchair', 'infant formula', 'oxygen', 'pet', 'dietary'],
      ],
      ['arrivedOn', 'date', false, 'Arrived on', undefined],
      ['status', 'select', true, 'Status', ['checked-in', 'moved', 'departed']],
      ['notes', 'longtext', false, 'Notes', undefined],
    ]);
  });

  it('has no photo or geo field and declares fullName first', () => {
    const fields = guestFields();
    expect(fields).toHaveLength(7);
    expect(fields.some((f) => f.type === 'photo' || f.type === 'geo')).toBe(false);
    expect(fields.some((f) => f.name === 'photo' || f.name === 'geo')).toBe(false);
    expect(fields[0]?.name).toBe('fullName');
  });
});

describe('guestSchema writes through a real LocalStore', () => {
  it('accepts a complete guest', async () => {
    const store = await openStore();
    const result = store.create('guests', completeGuest);
    expect(result).not.toHaveProperty('kind', 'SchemaWriteError');
    expect(store.list('guests')).toHaveLength(1);
  });

  const rejections: Array<[string, RecordValues, string, string]> = [
    ['a missing fullName', { status: 'checked-in' }, 'fullName', 'required'],
    ['an empty fullName', { fullName: '', status: 'checked-in' }, 'fullName', 'required'],
    ['a missing status', { fullName: 'Wren Hollow' }, 'status', 'required'],
    [
      'a status outside the options',
      { fullName: 'Wren Hollow', status: 'vanished' },
      'status',
      'select-option-unknown',
    ],
    [
      'a needs entry outside the options',
      { fullName: 'Wren Hollow', status: 'moved', needs: ['insulin', 'jetpack'] },
      'needs',
      'select-option-unknown',
    ],
  ];

  it.each(rejections)('rejects %s', async (_label, values, field, constraint) => {
    const store = await openStore();
    const result = store.create('guests', values);
    expect(result).toMatchObject({ kind: 'SchemaWriteError', field, constraint });
    expect(store.list('guests')).toHaveLength(0);
  });
});
