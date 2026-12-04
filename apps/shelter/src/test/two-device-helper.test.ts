/**
 * Tests for the app-local Two_Device_Helper. Fictional data only.
 */

import * as Y from 'yjs';
import { afterEach, describe, expect, it } from 'vitest';
import type { RecordData } from '@lantern-kit/core';

import { guestSchema } from '../lantern.schema.js';
import { createTwoDevices, type TwoDevices } from './two-device-helper.js';

const open: TwoDevices[] = [];

async function devices(seed = 7): Promise<TwoDevices> {
  const d = await createTwoDevices({
    schema: guestSchema,
    displayNames: ['Moira Boglarka', 'Caspar Spectre'],
    seed,
  });
  open.push(d);
  return d;
}

afterEach(async () => {
  await Promise.all(open.splice(0).map((d) => d.close()));
});

function create(d: TwoDevices, side: 'a' | 'b', fullName: string): RecordData {
  const r = d[side].create('guests', { fullName, status: 'checked-in' });
  if ('kind' in r) throw new Error('create rejected');
  return r;
}

function names(d: TwoDevices, side: 'a' | 'b'): string[] {
  return d[side]
    .list('guests')
    .map((r) => String(r.values.fullName))
    .sort();
}

describe('createTwoDevices', () => {
  it('keeps devices diverged while apart', async () => {
    const d = await devices();
    create(d, 'a', 'Wren Hollow');
    create(d, 'b', 'Odette Thistledown');
    expect(names(d, 'a')).toEqual(['Wren Hollow']);
    expect(names(d, 'b')).toEqual(['Odette Thistledown']);
  });

  it('converges after exchange()', async () => {
    const d = await devices();
    create(d, 'a', 'Wren Hollow');
    create(d, 'b', 'Odette Thistledown');
    d.exchange();
    expect(names(d, 'a')).toEqual(['Odette Thistledown', 'Wren Hollow']);
    expect(names(d, 'b')).toEqual(names(d, 'a'));
    expect(Array.from(Y.encodeStateVector(d.a.doc))).toEqual(
      Array.from(Y.encodeStateVector(d.b.doc)),
    );
  });

  it('merges concurrent edits to different fields of one record', async () => {
    const d = await devices();
    const rec = create(d, 'a', 'Wren Hollow');
    d.exchange();
    d.a.update('guests', rec.id, { bed: 'B-12' });
    d.b.update('guests', rec.id, { notes: 'Needs a quiet corner.' });
    d.exchange();
    for (const side of ['a', 'b'] as const) {
      const got = d[side].get('guests', rec.id);
      expect(got?.values.bed).toBe('B-12');
      expect(got?.values.notes).toBe('Needs a quiet corner.');
    }
  });

  it('repeated exchange() changes nothing', async () => {
    const d = await devices();
    create(d, 'a', 'Wren Hollow');
    create(d, 'b', 'Odette Thistledown');
    d.exchange();
    const before = Array.from(Y.encodeStateVector(d.a.doc));
    const snapshot = JSON.stringify(d.a.list('guests'));
    d.exchange();
    d.exchange();
    expect(Array.from(Y.encodeStateVector(d.a.doc))).toEqual(before);
    expect(JSON.stringify(d.a.list('guests'))).toBe(snapshot);
    expect(names(d, 'b')).toEqual(names(d, 'a'));
  });

  it('does not count delivered updates as local changes', async () => {
    const d = await devices();
    create(d, 'a', 'Wren Hollow');
    d.exchange();
    // b's outbox only holds local edits; nothing should bounce back to a.
    const before = Array.from(Y.encodeStateVector(d.a.doc));
    d.exchange();
    expect(Array.from(Y.encodeStateVector(d.a.doc))).toEqual(before);
  });

  it('close() releases both stores and is safe to repeat', async () => {
    const d = await devices();
    create(d, 'a', 'Wren Hollow');
    await d.close();
    await expect(d.close()).resolves.toBeUndefined();
  });
});
