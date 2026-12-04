/**
 * Check-in flow with a fetch that never resolves (Req 6.5, 8.5, 11.1, 11.4).
 * Real LocalStore over fake-indexeddb. Fictional data only.
 */
import 'fake-indexeddb/auto';

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SpaceManager, type SpaceStorage } from '@lantern-kit/core';

import { ShelterApp } from './App.js';

const CODE = 'WHISPERFEN234567A';
const NAME = 'Caspar Spectre';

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
  const r = m.join(CODE, NAME);
  if ('kind' in r) throw new Error(`join failed: ${r.message}`);
  return m;
}

let fetchCalls = 0;
let fetchCompleted = 0;

beforeEach(() => {
  (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange = IDBKeyRange;
  (globalThis as { indexedDB?: unknown }).indexedDB = new IDBFactory();
  window.location.hash = '#/check-in';
  fetchCalls = 0;
  fetchCompleted = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(() => {
      fetchCalls += 1;
      return new Promise<Response>(() => {
        // never resolves or rejects
      }).finally(() => {
        fetchCompleted += 1;
      });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = '';
});

describe('check-in flow with a never-resolving fetch', () => {
  it('checks in a guest and lists them without any fetch completing', async () => {
    render(<ShelterApp spaceManager={joinedManager()} />);
    await screen.findByRole('heading', { level: 2, name: 'New check-in' });

    fireEvent.change(screen.getByLabelText(/Full name/), { target: { value: NAME } });
    fireEvent.change(screen.getByLabelText(/Status/), { target: { value: 'checked-in' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await screen.findByRole('heading', { level: 2, name: 'Guests' });
    expect(window.location.hash).toBe('#/');
    await waitFor(() => expect(screen.getByRole('button', { name: new RegExp(NAME) })).toBeInTheDocument());
    expect(fetchCompleted).toBe(0);
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
