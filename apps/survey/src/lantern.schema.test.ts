/**
 * Example tests for the Observation_Schema (Req 2.10-2.14, 11.1-11.3).
 * Fictional data only.
 */

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import {
  LocalStore,
  PHOTO_MAX_BYTES,
  parseSchema,
  photoByteLength,
  type FieldSpec,
  type RecordValues,
  type SchemaSpec,
} from '@lantern-kit/core';

import { observationSchema } from './lantern.schema.js';

const stores: LocalStore[] = [];
let counter = 0;

async function openStore(): Promise<LocalStore> {
  (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange = IDBKeyRange;
  const store = new LocalStore({
    space: `SURVEY-SCHEMA-${counter++}`,
    schema: observationSchema,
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

// Tiny fictional payload; "AAAA" decodes to three zero bytes.
const smallJpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';
// 52 000 groups of 4 characters decode to 156 000 bytes, above the 153 600 cap.
const oversizeJpeg = `data:image/jpeg;base64,${'A'.repeat(4 * 52_000)}`;

const completeObservation: RecordValues = {
  title: 'Fictional heron near Lantern Marsh',
  category: 'wildlife',
  notes: 'Fictional observation for tests.',
  location: { lat: 12.5, lng: -45.25 },
  photo: smallJpeg,
  observedOn: '2031-10-31',
  count: 3,
};

function observationFields(): FieldSpec[] {
  const parsed = parseSchema(observationSchema);
  if ('kind' in parsed) throw new Error('observationSchema rejected by parseSchema');
  const c = parsed.collections.find((x) => x.name === 'observations');
  if (!c) throw new Error('no observations collection');
  return c.fields;
}

describe('observationSchema shape', () => {
  it('is accepted by parseSchema', () => {
    const parsed = parseSchema(observationSchema);
    expect('kind' in parsed).toBe(false);
    expect((parsed as SchemaSpec).collections).toHaveLength(1);
  });

  it('has the seven fields with the stated types, flags, labels, and options', () => {
    expect(
      observationFields().map((f) => [f.name, f.type, f.required, f.label, f.options]),
    ).toEqual([
      ['title', 'text', true, 'Title', undefined],
      ['category', 'select', true, 'Category', ['wildlife', 'plant', 'water', 'damage', 'other']],
      ['notes', 'longtext', false, 'Notes', undefined],
      ['location', 'geo', false, 'Location', undefined],
      ['photo', 'photo', false, 'Photo', undefined],
      ['observedOn', 'date', false, 'Observed on', undefined],
      ['count', 'number', false, 'Count', undefined],
    ]);
  });

  it('declares title first', () => {
    expect(observationFields()[0]?.name).toBe('title');
  });
});

describe('observationSchema writes through a real LocalStore', () => {
  it('uses test photos with the expected sizes', () => {
    expect(photoByteLength(smallJpeg)).toBeLessThan(PHOTO_MAX_BYTES);
    expect(photoByteLength(oversizeJpeg)).toBeGreaterThan(PHOTO_MAX_BYTES);
  });

  it('accepts a complete observation', async () => {
    const store = await openStore();
    const result = store.create('observations', completeObservation);
    expect(result).not.toHaveProperty('kind', 'SchemaWriteError');
    expect(store.list('observations')).toHaveLength(1);
  });

  const base = { title: 'Fictional heron', category: 'wildlife' };
  const rejections: Array<[string, RecordValues, string, string]> = [
    ['a missing title', { category: 'plant' }, 'title', 'required'],
    ['an empty title', { title: '', category: 'plant' }, 'title', 'required'],
    ['a missing category', { title: 'Fictional heron' }, 'category', 'required'],
    [
      'a category outside the options',
      { title: 'Fictional heron', category: 'volcano' },
      'category',
      'select-option-unknown',
    ],
    [
      'a photo that is not a JPEG data URL',
      { ...base, photo: 'data:image/png;base64,AAAA' },
      'photo',
      'invalid-photo',
    ],
    [
      'a photo over 150 KB decoded',
      { ...base, photo: oversizeJpeg },
      'photo',
      'invalid-photo',
    ],
    [
      'a latitude out of range',
      { ...base, location: { lat: 91, lng: 0 } },
      'location',
      'invalid-geo',
    ],
    [
      'a longitude out of range',
      { ...base, location: { lat: 0, lng: -181 } },
      'location',
      'invalid-geo',
    ],
  ];

  it.each(rejections)('rejects %s', async (_label, values, field, constraint) => {
    const store = await openStore();
    const result = store.create('observations', values);
    expect(result).toMatchObject({ kind: 'SchemaWriteError', field, constraint });
    expect(store.list('observations')).toHaveLength(0);
  });
});
