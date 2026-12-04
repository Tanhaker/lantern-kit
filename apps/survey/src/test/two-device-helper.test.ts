/**
 * Tests for the app-local Two_Device_Helper. Fictional data only.
 */

import * as Y from 'yjs';
import { afterEach, describe, expect, it } from 'vitest';
import type { RecordData } from '@lantern-kit/core';

import { observationSchema } from '../lantern.schema.js';
import { createTwoDevices, type TwoDevices } from './two-device-helper.js';

const open: TwoDevices[] = [];

async function devices(seed = 7): Promise<TwoDevices> {
  const d = await createTwoDevices({
    schema: observationSchema,
    displayNames: ['Moira Boglarka', 'Caspar Spectre'],
    seed,
  });
  open.push(d);
  return d;
}

afterEach(async () => {
  await Promise.all(open.splice(0).map((d) => d.close()));
});

function create(d: TwoDevices, side: 'a' | 'b', title: string): RecordData {
  const r = d[side].create('observations', { title, category: 'plant' });
  if ('kind' in r) throw new Error('create rejected');
  return r;
}

function titles(d: TwoDevices, side: 'a' | 'b'): string[] {
  return d[side]
    .list('observations')
    .map((r) => String(r.values.title))
    .sort();
}

function sv(d: TwoDevices, side: 'a' | 'b'): number[] {
  return Array.from(Y.encodeStateVector(d[side].doc));
}

describe('createTwoDevices', () => {
  it('keeps devices diverged while apart', async () => {
    const d = await devices();
    create(d, 'a', 'Fern Glade');
    create(d, 'b', 'Mossy Creek');
    expect(titles(d, 'a')).toEqual(['Fern Glade']);
    expect(titles(d, 'b')).toEqual(['Mossy Creek']);
  });

  it('converges after exchange()', async () => {
    const d = await devices();
    create(d, 'a', 'Fern Glade');
    create(d, 'b', 'Mossy Creek');
    d.exchange();
    expect(titles(d, 'a')).toEqual(['Fern Glade', 'Mossy Creek']);
    expect(titles(d, 'b')).toEqual(titles(d, 'a'));
    expect(sv(d, 'a')).toEqual(sv(d, 'b'));
  });

  it('repeated exchange() changes nothing', async () => {
    const d = await devices();
    create(d, 'a', 'Fern Glade');
    create(d, 'b', 'Mossy Creek');
    d.exchange();
    const before = sv(d, 'a');
    const snapshot = JSON.stringify(d.a.list('observations'));
    d.exchange();
    d.exchange();
    expect(sv(d, 'a')).toEqual(before);
    expect(JSON.stringify(d.a.list('observations'))).toBe(snapshot);
    expect(titles(d, 'b')).toEqual(titles(d, 'a'));
  });

  it('close() is safe to call twice', async () => {
    const d = await devices();
    create(d, 'a', 'Fern Glade');
    await d.close();
    await expect(d.close()).resolves.toBeUndefined();
  });
});
