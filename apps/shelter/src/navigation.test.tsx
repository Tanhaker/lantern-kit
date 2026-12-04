/**
 * Navigation tests (Req 4.3-4.8, 4.10, 7.5, 7.6, 11.6, 11.7).
 * Real LocalStore over fake-indexeddb; fictional data only.
 */
import 'fake-indexeddb/auto';

import { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { LocalStore, SpaceManager, type SpaceStorage } from '@lantern-kit/core';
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

async function mount(hash: string): Promise<void> {
  window.location.hash = hash;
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
}

/** Set the hash and fire hashchange synchronously, as a navigation would. */
function go(hash: string): void {
  act(() => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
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

describe('navigation', () => {
  it('renders the list screen for #/', async () => {
    await mount('#/');
    expect(screen.getByRole('heading', { level: 2, name: 'Guests' })).toBeInTheDocument();
  });

  it('renders the check-in screen for #/check-in', async () => {
    await mount('#/check-in');
    expect(screen.getByRole('heading', { level: 2, name: 'New check-in' })).toBeInTheDocument();
  });

  it('renders the guest detail screen for #/guest/<id>', async () => {
    await mount('#/guest/abc');
    expect(screen.getByRole('heading', { level: 2, name: 'Guest details' })).toBeInTheDocument();
  });

  it('shows the list for an unknown route', async () => {
    await mount('#/nowhere/at/all');
    expect(screen.getByRole('heading', { level: 2, name: 'Guests' })).toBeInTheDocument();
  });

  it('switches screens on hashchange and focuses the new heading each time', async () => {
    await mount('#/');
    go('#/check-in');
    const checkIn = await screen.findByRole('heading', { level: 2, name: 'New check-in' });
    expect(checkIn).toHaveFocus();

    go('#/guest/abc');
    const detail = await screen.findByRole('heading', { level: 2, name: 'Guest details' });
    expect(detail).toHaveFocus();

    go('#/');
    const list = await screen.findByRole('heading', { level: 2, name: 'Guests' });
    expect(list).toHaveFocus();
  });

  it('returns to the previous screen on browser Back', async () => {
    await mount('#/');
    act(() => {
      window.location.hash = '#/check-in';
    });
    await screen.findByRole('heading', { level: 2, name: 'New check-in' });

    act(() => {
      window.history.back();
    });
    const list = await screen.findByRole('heading', { level: 2, name: 'Guests' });
    await vi.waitFor(() => expect(list).toHaveFocus());
    expect(window.location.hash).not.toBe('#/check-in');
  });

  it('sets #/ from the "Back to guest list" button on check-in and detail screens', async () => {
    await mount('#/check-in');
    fireEvent.click(screen.getByRole('button', { name: 'Back to guest list' }));
    expect(window.location.hash).toBe('#/');
    await screen.findByRole('heading', { level: 2, name: 'Guests' });

    go('#/guest/abc');
    await screen.findByRole('heading', { level: 2, name: 'Guest details' });
    fireEvent.click(screen.getByRole('button', { name: 'Back to guest list' }));
    expect(window.location.hash).toBe('#/');
  });

  it('shows "not on this device yet" for an unknown id and replaces it when the guest arrives', async () => {
    await mount('#/');
    const remote = new LocalStore({
      space: 'REMOTEFEN234567AB',
      schema: guestSchema,
      displayName: 'Orla Mist',
    });
    await remote.ready();
    try {
      const rec = remote.create('guests', { fullName: 'Wren Hollow', status: 'checked-in' });
      if ('kind' in rec) throw new Error(rec.message);

      go(`#/guest/${encodeURIComponent(rec.id)}`);
      await screen.findByRole('heading', { level: 2, name: 'Guest details' });
      expect(screen.getByText('This guest is not on this device yet')).toBeInTheDocument();
      expect(screen.queryByRole('textbox', { name: /full name/i })).toBeNull();

      const update = Y.encodeStateAsUpdate(remote.doc, Y.encodeStateVector(ctx!.store.doc));
      act(() => {
        Y.applyUpdate(ctx!.store.doc, update, 'remote');
      });

      expect(
        await screen.findByRole('heading', { level: 2, name: 'Guest details: Wren Hollow' }),
      ).toBeInTheDocument();
      expect(screen.queryByText('This guest is not on this device yet')).toBeNull();
    } finally {
      await remote.close();
    }
  });
});
