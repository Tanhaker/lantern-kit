/**
 * Airplane mode and sync-status behaviour of the shelter app
 * (Req 8.1, 8.6, 9.1-9.7, 11.8, 11.9, 11.12).
 *
 * Components cannot take a fetch, so the global `fetch` is stubbed. Real
 * LocalStore over fake-indexeddb. Fictional data only.
 */
import 'fake-indexeddb/auto';

import { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { SpaceManager, type SpaceStorage } from '@lantern-kit/core';
import { LanternProvider, useLantern, type LanternContextValue } from '@lantern-kit/ui';

import { ShelterApp, ShelterShellAndRoutes } from './App.js';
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

function b64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

/** A well-formed server reply for an empty server. */
function okResponse(): { ok: boolean; status: number; json(): Promise<unknown> } {
  const empty = new Y.Doc();
  return {
    ok: true,
    status: 200,
    json: () =>
      Promise.resolve({
        update: b64(Y.encodeStateAsUpdate(empty)),
        stateVector: b64(Y.encodeStateVector(empty)),
      }),
  };
}

function stubFetch(
  impl: (...args: unknown[]) => Promise<unknown>,
): ReturnType<typeof vi.fn> {
  const fn = vi.fn(impl);
  vi.stubGlobal('fetch', fn);
  return fn;
}

async function mountWithCtx(initialAirplaneMode: boolean): Promise<void> {
  window.location.hash = '#/';
  render(
    <LanternProvider
      schema={guestSchema}
      serverUrl=""
      spaceManager={joinedManager()}
      initialAirplaneMode={initialAirplaneMode}
    >
      <Grab />
      <ShelterShellAndRoutes />
    </LanternProvider>,
  );
  await screen.findByRole('heading', { level: 2, name: 'Guests' });
  await vi.waitFor(() => expect(ctx).not.toBeNull());
}

/** Check in, edit, restore and search, all through the UI. */
async function runFlow(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'New check-in' }));
  await screen.findByRole('heading', { level: 2, name: 'New check-in' });
  fireEvent.change(screen.getByLabelText(/Full name/), { target: { value: 'Wren Hollow' } });
  fireEvent.change(screen.getByLabelText(/Bed/), { target: { value: 'B-12' } });
  fireEvent.change(screen.getByLabelText(/Status/), { target: { value: 'checked-in' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));

  fireEvent.click(await screen.findByRole('button', { name: /Wren Hollow/ }));
  await screen.findByRole('heading', { level: 2, name: 'Guest details: Wren Hollow' });
  fireEvent.change(screen.getByLabelText(/Bed/), { target: { value: 'B-14' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));

  const id = ctx!.store.list('guests')[0]!.id;
  await waitFor(() => expect(screen.getByLabelText(/Bed/)).toHaveValue('B-14'));
  const entries = ctx!.store.getHistory('guests', id);
  const index = entries.findIndex((e) => e.field === 'bed' && e.newValue === 'B-12');
  expect(index).toBeGreaterThanOrEqual(0);
  const buttons = screen.getAllByRole('button', { name: 'Restore' });
  fireEvent.click(buttons[entries.length - 1 - index]!);
  expect(screen.getByLabelText(/Bed/)).toHaveValue('B-12');

  fireEvent.click(screen.getByRole('button', { name: 'Back to guest list' }));
  await screen.findByRole('heading', { level: 2, name: 'Guests' });
  fireEvent.change(screen.getByLabelText(/Search/), { target: { value: 'hollow' } });
  expect(screen.getByRole('button', { name: /Wren Hollow/ })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText(/Search/), { target: { value: 'zzz-none' } });
  expect(screen.getByText(/No records match/)).toBeInTheDocument();
}

function syncText(): string {
  return screen.getByTestId('sync-text').textContent ?? '';
}

function syncState(): string | null {
  return screen.getByTestId('sync-text').closest('.lk-sync-ghost')!.getAttribute('data-state');
}

function pendingCountShown(): number {
  const m = /(\d+) changes?/.exec(syncText());
  return m === null ? 0 : Number(m[1]);
}

beforeEach(() => {
  (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange = IDBKeyRange;
  (globalThis as { indexedDB?: unknown }).indexedDB = new IDBFactory();
  window.location.hash = '';
  ctx = null;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = '';
});

describe('airplane mode on', () => {
  it('makes zero fetch calls through check-in, edit, restore and search, and says so', async () => {
    const fetchMock = stubFetch(() => Promise.resolve(okResponse()));
    await mountWithCtx(true);
    expect(screen.getByText('Airplane mode is on')).toBeInTheDocument();

    await runFlow();

    expect(screen.getByText('Airplane mode is on')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('airplane mode off with a failing network', () => {
  it('still completes check-in and edit, and never claims synced', async () => {
    const fetchMock = stubFetch(() => Promise.reject(new TypeError('no network')));
    await mountWithCtx(false);

    await runFlow();

    expect(fetchMock).toHaveBeenCalled();
    await waitFor(() => expect(syncState()).not.toBe('synced'));
    expect(syncText()).not.toBe('All changes synced');
    expect(ctx!.store.list('guests')).toHaveLength(1);
  });

  it('shows a pending count of at least 1 after a local change', async () => {
    stubFetch(() => Promise.reject(new TypeError('no network')));
    await mountWithCtx(false);
    await waitFor(() => expect(syncState()).not.toBe('synced'));

    act(() => {
      const rec = ctx!.store.create('guests', { fullName: 'Ada Ember', status: 'checked-in' });
      if ('kind' in rec) throw new Error(rec.message);
    });

    await waitFor(() => expect(pendingCountShown()).toBeGreaterThanOrEqual(1));
    expect(syncState()).not.toBe('synced');
  });
});

describe('OfflineToggle', () => {
  it('stops requests when switched on and resumes syncing when switched off', async () => {
    let release: (() => void) | null = null;
    let blockNext = false;
    const fetchMock = stubFetch(() => {
      if (!blockNext) return Promise.reject(new TypeError('no network'));
      return new Promise((resolve) => {
        release = () => resolve(okResponse());
      });
    });
    await mountWithCtx(false);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const toggle = screen.getByRole('switch', { name: /Airplane mode/ });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(toggle).toBeChecked();
    expect(screen.getByText('Airplane mode is on')).toBeInTheDocument();

    const callsWhenOn = fetchMock.mock.calls.length;
    act(() => {
      const rec = ctx!.store.create('guests', { fullName: 'Ada Ember', status: 'checked-in' });
      if ('kind' in rec) throw new Error(rec.message);
    });
    await new Promise((r) => setTimeout(r, 100));
    expect(fetchMock.mock.calls.length).toBe(callsWhenOn);

    blockNext = true;
    fireEvent.click(toggle);
    expect(toggle).not.toBeChecked();

    await vi.waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(callsWhenOn));
    await waitFor(() => expect(pendingCountShown()).toBeGreaterThanOrEqual(1));
    expect(syncState()).not.toBe('synced');

    act(() => {
      release?.();
    });
    await waitFor(() => expect(syncText()).toBe('All changes synced'));
    expect(syncState()).toBe('synced');
  });
});

describe('default root', () => {
  it('starts with airplane mode off and requests /api/sync/<space code>', async () => {
    const fetchMock = stubFetch(() => Promise.reject(new TypeError('no network')));
    window.location.hash = '#/';
    render(<ShelterApp spaceManager={joinedManager()} />);
    await screen.findByRole('heading', { level: 2, name: 'Guests' });

    expect(screen.getByRole('switch', { name: /Airplane mode/ })).not.toBeChecked();
    expect(screen.queryByText('Airplane mode is on')).toBeNull();

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0]![0]).toBe(`/api/sync/${CODE}`);
  });
});
