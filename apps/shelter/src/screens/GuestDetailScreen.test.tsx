/**
 * GuestDetailScreen tests (Req 7.1, 7.3-7.9, 4.10). Real LocalStore over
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

function addLocal(values: Record<string, string | string[]>): string {
  let id = '';
  act(() => {
    const rec = ctx!.store.create('guests', values);
    if ('kind' in rec) throw new Error(rec.message);
    id = rec.id;
  });
  return id;
}

async function makeRemote(): Promise<LocalStore> {
  remote = new LocalStore({ space: 'REMOTEFEN234567AB', schema: guestSchema, displayName: 'Orla Mist' });
  await remote.ready();
  return remote;
}

function pullFromRemote(r: LocalStore): void {
  const update = Y.encodeStateAsUpdate(r.doc, Y.encodeStateVector(ctx!.store.doc));
  act(() => {
    Y.applyUpdate(ctx!.store.doc, update, 'remote');
  });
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

describe('GuestDetailScreen', () => {
  it('shows a focusable heading with the guest name and a back button', async () => {
    await mount('#/');
    const id = addLocal({ fullName: 'Wren Hollow', status: 'checked-in' });
    act(() => {
      window.location.hash = `#/guest/${encodeURIComponent(id)}`;
    });
    const heading = await screen.findByRole('heading', { level: 2, name: 'Guest details: Wren Hollow' });
    expect(heading).toHaveAttribute('tabindex', '-1');
    fireEvent.click(screen.getByRole('button', { name: 'Back to guest list' }));
    expect(window.location.hash).toBe('#/');
  });

  it('shows a message and no form for an unknown id', async () => {
    await mount('#/guest/nope');
    expect(screen.getByRole('heading', { level: 2, name: 'Guest details' })).toBeInTheDocument();
    expect(screen.getByText('This guest is not on this device yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to guest list' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Full name/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('replaces the message with the form and history when the guest arrives', async () => {
    const r = await makeRemote();
    const rec = r.create('guests', { fullName: 'Caspar Ember', status: 'checked-in' });
    if ('kind' in rec) throw new Error(rec.message);
    await mount(`#/guest/${encodeURIComponent(rec.id)}`);
    expect(screen.getByText('This guest is not on this device yet')).toBeInTheDocument();

    pullFromRemote(r);

    expect(screen.queryByText('This guest is not on this device yet')).toBeNull();
    expect(screen.getByLabelText(/Full name/)).toHaveValue('Caspar Ember');
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Restore' }).length).toBeGreaterThan(0);
    expect(
      screen.getByRole('heading', { level: 2, name: 'Guest details: Caspar Ember' }),
    ).toBeInTheDocument();
  });

  it('shows a remote update to an unedited field and keeps a field the volunteer edited', async () => {
    const r = await makeRemote();
    await mount('#/');
    const id = addLocal({ fullName: 'Wren Hollow', status: 'checked-in', bed: 'B-10' });
    Y.applyUpdate(r.doc, Y.encodeStateAsUpdate(ctx!.store.doc));
    act(() => {
      window.location.hash = `#/guest/${encodeURIComponent(id)}`;
    });
    await screen.findByRole('heading', { level: 2, name: 'Guest details: Wren Hollow' });

    fireEvent.change(screen.getByLabelText(/Bed/), { target: { value: 'B-99' } });
    r.update('guests', id, { notes: 'Prefers the quiet corner', bed: 'B-14' });
    pullFromRemote(r);

    expect(screen.getByLabelText(/Notes/)).toHaveValue('Prefers the quiet corner');
    expect(screen.getByLabelText(/Bed/)).toHaveValue('B-99');
  });

  it('restores an earlier value as a new edit and the form shows it', async () => {
    await mount('#/');
    const id = addLocal({ fullName: 'Wren Hollow', status: 'checked-in', bed: 'B-10' });
    act(() => {
      ctx!.store.update('guests', id, { bed: 'B-12' });
    });
    act(() => {
      ctx!.store.update('guests', id, { bed: 'B-14' });
    });
    act(() => {
      window.location.hash = `#/guest/${encodeURIComponent(id)}`;
    });
    await screen.findByRole('heading', { level: 2, name: 'Guest details: Wren Hollow' });
    expect(screen.getByLabelText(/Bed/)).toHaveValue('B-14');
    const before = ctx!.store.getHistory('guests', id).length;

    // The list is newest first, so entry `index` has the button at `length - 1 - index`.
    const entries = ctx!.store.getHistory('guests', id);
    const index = entries.findIndex((e) => e.field === 'bed' && e.newValue === 'B-12');
    expect(index).toBeGreaterThanOrEqual(0);
    const buttons = screen.getAllByRole('button', { name: 'Restore' });
    expect(buttons).toHaveLength(entries.length);
    fireEvent.click(buttons[entries.length - 1 - index]!);

    expect(ctx!.store.getHistory('guests', id).length).toBe(before + 1);
    expect(screen.getByLabelText(/Bed/)).toHaveValue('B-12');
  });

  it('shows merged field labels and the merged badge in the history', async () => {
    const r = await makeRemote();
    await mount('#/');
    const id = addLocal({ fullName: 'Wren Hollow', status: 'checked-in', bed: 'B-10' });
    Y.applyUpdate(r.doc, Y.encodeStateAsUpdate(ctx!.store.doc));
    act(() => {
      ctx!.store.update('guests', id, { bed: 'B-12' });
    });
    r.update('guests', id, { bed: 'B-14' });
    act(() => {
      window.location.hash = `#/guest/${encodeURIComponent(id)}`;
    });
    await screen.findByRole('heading', { level: 2, name: 'Guest details: Wren Hollow' });
    pullFromRemote(r);

    expect(screen.getByText('Merged fields: Bed')).toBeInTheDocument();
    expect(screen.getAllByText('merged').length).toBeGreaterThan(0);
  });

  it('offers no delete control', async () => {
    await mount('#/');
    const id = addLocal({ fullName: 'Wren Hollow', status: 'checked-in' });
    act(() => {
      window.location.hash = `#/guest/${encodeURIComponent(id)}`;
    });
    await screen.findByRole('heading', { level: 2, name: 'Guest details: Wren Hollow' });
    expect(screen.queryByRole('button', { name: /delete|remove/i })).toBeNull();
  });
});
