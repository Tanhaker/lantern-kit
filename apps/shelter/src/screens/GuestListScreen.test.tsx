/**
 * GuestListScreen tests (Req 5.1-5.6, 4.11). Real LocalStore over
 * fake-indexeddb; a second LocalStore plays another device. Fictional data only.
 */
import 'fake-indexeddb/auto';

import { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { LocalStore, SpaceManager, type SpaceStorage } from '@lantern-kit/core';
import { LanternProvider, useLantern, type LanternContextValue } from '@lantern-kit/ui';

import { ShelterShellAndRoutes } from '../App.js';
import { guestSchema } from '../lantern.schema.js';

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
let remote: LocalStore | null = null;

function Grab(): null {
  const l = useLantern();
  useEffect(() => {
    ctx = l;
  }, [l]);
  return null;
}

async function mount(): Promise<void> {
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
  await screen.findByLabelText('Search');
}

function add(values: Record<string, string | string[]>): { id: string } {
  let id = '';
  act(() => {
    const rec = ctx!.store.create('guests', values);
    if ('kind' in rec) throw new Error(rec.message);
    id = rec.id;
  });
  return { id };
}

beforeEach(() => {
  (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange = IDBKeyRange;
  (globalThis as { indexedDB?: unknown }).indexedDB = new IDBFactory();
  window.location.hash = '';
  ctx = null;
  remote = null;
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('no network'))));
});

afterEach(async () => {
  cleanup();
  if (remote !== null) await remote.close();
  vi.unstubAllGlobals();
  window.location.hash = '';
});

describe('GuestListScreen', () => {
  it('renders the focusable heading and the New check-in button', async () => {
    await mount();
    const heading = screen.getByRole('heading', { level: 2, name: 'Guests' });
    expect(heading).toHaveAttribute('tabindex', '-1');
    fireEvent.click(screen.getByRole('button', { name: 'New check-in' }));
    expect(window.location.hash).toBe('#/check-in');
  });

  it('navigates to the guest detail route when a row is selected', async () => {
    await mount();
    const { id } = add({ fullName: 'Wren Hollow', status: 'checked-in' });
    fireEvent.click(screen.getByRole('button', { name: /Wren Hollow/ }));
    expect(window.location.hash).toBe(`#/guest/${encodeURIComponent(id)}`);
  });

  it('searches fullName, bed, needs and notes case-insensitively', async () => {
    await mount();
    add({ fullName: 'Wren Hollow', status: 'checked-in', bed: 'B-12' });
    add({ fullName: 'Orla Mist', status: 'checked-in', needs: ['insulin'] });
    add({ fullName: 'Bram Lantern', status: 'checked-in', notes: 'Prefers the quiet corner' });
    const search = screen.getByLabelText('Search');
    const visible = (): string[] =>
      ['Wren Hollow', 'Orla Mist', 'Bram Lantern'].filter(
        (n) => screen.queryByRole('button', { name: new RegExp(n) }) !== null,
      );

    fireEvent.change(search, { target: { value: 'wREN' } });
    expect(visible()).toEqual(['Wren Hollow']);
    fireEvent.change(search, { target: { value: 'b-12' } });
    expect(visible()).toEqual(['Wren Hollow']);
    fireEvent.change(search, { target: { value: 'INSULIN' } });
    expect(visible()).toEqual(['Orla Mist']);
    fireEvent.change(search, { target: { value: 'QUIET CORNER' } });
    expect(visible()).toEqual(['Bram Lantern']);
  });

  it('shows the merged badge for a guest with merged fields', async () => {
    await mount();
    const { id } = add({ fullName: 'Wren Hollow', status: 'checked-in', bed: 'B-10' });
    expect(screen.queryByText('merged')).toBeNull();

    remote = new LocalStore({ space: 'REMOTEFEN234567AB', schema: guestSchema, displayName: 'Orla Mist' });
    await remote.ready();
    Y.applyUpdate(remote.doc, Y.encodeStateAsUpdate(ctx!.store.doc));
    act(() => {
      ctx!.store.update('guests', id, { bed: 'B-12' });
    });
    remote.update('guests', id, { bed: 'B-14' });
    const fromRemote = Y.encodeStateAsUpdate(remote.doc, Y.encodeStateVector(ctx!.store.doc));
    act(() => {
      Y.applyUpdate(ctx!.store.doc, fromRemote);
    });

    expect(screen.getByText('merged')).toBeInTheDocument();
  });

  it('shows a guest created through a second store without a reload', async () => {
    await mount();
    remote = new LocalStore({ space: 'REMOTEFEN234567AB', schema: guestSchema, displayName: 'Orla Mist' });
    await remote.ready();
    const rec = remote.create('guests', { fullName: 'Caspar Ember', status: 'checked-in' });
    if ('kind' in rec) throw new Error(rec.message);
    expect(screen.queryByRole('button', { name: /Caspar Ember/ })).toBeNull();

    const update = Y.encodeStateAsUpdate(remote.doc, Y.encodeStateVector(ctx!.store.doc));
    act(() => {
      Y.applyUpdate(ctx!.store.doc, update, 'remote');
    });
    expect(screen.getByRole('button', { name: /Caspar Ember/ })).toBeInTheDocument();
  });
});
