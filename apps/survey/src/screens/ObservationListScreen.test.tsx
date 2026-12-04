/**
 * ObservationListScreen tests (Req 5.1-5.6, 4.11). Real LocalStore over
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

import { SurveyShellAndRoutes } from '../App.js';
import { observationSchema } from '../lantern.schema.js';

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
  const r = m.join(CODE, 'Sedge Volunteer');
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
      schema={observationSchema}
      serverUrl=""
      spaceManager={joinedManager()}
      initialAirplaneMode
    >
      <Grab />
      <SurveyShellAndRoutes />
    </LanternProvider>,
  );
  await screen.findByLabelText('Search');
}

function add(values: Record<string, string | number>): { id: string } {
  let id = '';
  act(() => {
    const rec = ctx!.store.create('observations', values);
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

describe('ObservationListScreen', () => {
  it('renders the focusable heading and the New observation button', async () => {
    await mount();
    const heading = screen.getByRole('heading', { level: 2, name: 'Observations' });
    expect(heading).toHaveAttribute('tabindex', '-1');
    fireEvent.click(screen.getByRole('button', { name: 'New observation' }));
    expect(window.location.hash).toBe('#/new');
  });

  it('navigates to the observation detail route when a row is selected', async () => {
    await mount();
    const { id } = add({ title: 'Heron at the reeds', category: 'wildlife' });
    fireEvent.click(screen.getByRole('button', { name: /Heron at the reeds/ }));
    expect(window.location.hash).toBe(`#/observation/${encodeURIComponent(id)}`);
  });

  it('searches title, category, notes and count case-insensitively', async () => {
    await mount();
    add({ title: 'Heron at the reeds', category: 'wildlife' });
    add({ title: 'Fallen cedar', category: 'damage', count: 4242 });
    add({ title: 'Clear spring', category: 'water', notes: 'Cold and quiet pool' });
    const search = screen.getByLabelText('Search');
    const names = ['Heron at the reeds', 'Fallen cedar', 'Clear spring'];
    const visible = (): string[] =>
      names.filter((n) => screen.queryByRole('button', { name: new RegExp(n) }) !== null);

    fireEvent.change(search, { target: { value: 'hERON' } });
    expect(visible()).toEqual(['Heron at the reeds']);
    fireEvent.change(search, { target: { value: 'DAMAGE' } });
    expect(visible()).toEqual(['Fallen cedar']);
    fireEvent.change(search, { target: { value: 'QUIET POOL' } });
    expect(visible()).toEqual(['Clear spring']);
    fireEvent.change(search, { target: { value: '4242' } });
    expect(visible()).toEqual(['Fallen cedar']);
  });

  it('shows the merged badge for an observation with merged fields', async () => {
    await mount();
    const { id } = add({ title: 'Heron at the reeds', category: 'wildlife', notes: 'Two birds' });
    expect(screen.queryByText('merged')).toBeNull();

    remote = new LocalStore({ space: 'REMOTEFEN234567AB', schema: observationSchema, displayName: 'Orla Mist' });
    await remote.ready();
    Y.applyUpdate(remote.doc, Y.encodeStateAsUpdate(ctx!.store.doc));
    act(() => {
      ctx!.store.update('observations', id, { notes: 'Three birds' });
    });
    remote.update('observations', id, { notes: 'Four birds' });
    const fromRemote = Y.encodeStateAsUpdate(remote.doc, Y.encodeStateVector(ctx!.store.doc));
    act(() => {
      Y.applyUpdate(ctx!.store.doc, fromRemote);
    });

    expect(screen.getByText('merged')).toBeInTheDocument();
  });

  it('shows an observation created through a second store without a reload', async () => {
    await mount();
    remote = new LocalStore({ space: 'REMOTEFEN234567AB', schema: observationSchema, displayName: 'Orla Mist' });
    await remote.ready();
    const rec = remote.create('observations', { title: 'Moss ledge', category: 'plant' });
    if ('kind' in rec) throw new Error(rec.message);
    expect(screen.queryByRole('button', { name: /Moss ledge/ })).toBeNull();

    const update = Y.encodeStateAsUpdate(remote.doc, Y.encodeStateVector(ctx!.store.doc));
    act(() => {
      Y.applyUpdate(ctx!.store.doc, update, 'remote');
    });
    expect(screen.getByRole('button', { name: /Moss ledge/ })).toBeInTheDocument();
  });
});
