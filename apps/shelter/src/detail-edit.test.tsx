/**
 * Guest detail edit test (Req 7.2, 11.5): changing only `bed` and saving adds
 * exactly one history entry, for `bed`, and leaves every other field untouched.
 * Real LocalStore over fake-indexeddb. Fictional data only.
 */
import 'fake-indexeddb/auto';

import { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SpaceManager, type SpaceStorage } from '@lantern-kit/core';
import { LanternProvider, useLantern, type LanternContextValue } from '@lantern-kit/ui';

import { ShelterShellAndRoutes } from './App.js';
import { guestSchema } from './lantern.schema.js';

const CODE = 'WHISPERFEN234567A';

function memoryStorage(): SpaceStorage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

function joinedManager(): SpaceManager {
  const m = new SpaceManager({ storage: memoryStorage() });
  const r = m.join(CODE, 'Caspar Spectre');
  if ('kind' in r) throw new Error(`join failed: ${r.message}`);
  return m;
}

let ctx: LanternContextValue | null = null;

function Grab(): null {
  const l = useLantern();
  useEffect(() => {
    ctx = l;
  }, [l]);
  return null;
}

beforeEach(() => {
  (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange = IDBKeyRange;
  (globalThis as { indexedDB?: unknown }).indexedDB = new IDBFactory();
  window.location.hash = '';
  ctx = null;
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('no network'))));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = '';
});

describe('Guest detail edit', () => {
  it('records exactly one history entry, for bed, when only bed changes', async () => {
    render(
      <LanternProvider
        schema={guestSchema}
        serverUrl=""
        spaceManager={joinedManager()}
        initialAirplaneMode
      >
        <Grab />
        <ShelterShellAndRoutes />
      </LanternProvider>,
    );
    await screen.findByRole('heading', { level: 2 });
    await vi.waitFor(() => expect(ctx).not.toBeNull());

    let id = '';
    act(() => {
      const rec = ctx!.store.create('guests', {
        fullName: 'Wren Hollow',
        householdSize: 4,
        bed: 'B-10',
        needs: ['insulin'],
        arrivedOn: '2031-10-31',
        status: 'checked-in',
        notes: 'Prefers the quiet corner',
      });
      if ('kind' in rec) throw new Error(rec.message);
      id = rec.id;
    });
    const before = ctx!.store.getHistory('guests', id).length;
    const nonBedBefore = ctx!.store
      .getHistory('guests', id)
      .filter((e) => e.field !== 'bed').length;
    const valuesBefore = { ...ctx!.store.get('guests', id)!.values };

    act(() => {
      window.location.hash = `#/guest/${encodeURIComponent(id)}`;
    });
    await screen.findByRole('heading', { level: 2, name: 'Guest details: Wren Hollow' });

    fireEvent.change(screen.getByLabelText(/Bed/), { target: { value: 'B-12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    const history = ctx!.store.getHistory('guests', id);
    expect(history.length).toBe(before + 1);
    const added = history.filter((e) => e.field === 'bed' && e.newValue === 'B-12');
    expect(added).toHaveLength(1);
    // No new entry for any other field: non-bed entries are unchanged in number.
    expect(history.filter((e) => e.field !== 'bed')).toHaveLength(nonBedBefore);

    const after = ctx!.store.get('guests', id)!.values;
    expect(after['bed']).toBe('B-12');
    for (const [field, value] of Object.entries(valuesBefore)) {
      if (field === 'bed') continue;
      expect(after[field]).toEqual(value);
    }
  });
});
