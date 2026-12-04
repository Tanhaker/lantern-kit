/**
 * Navigation tests (Req 4.3-4.8, 4.10, 11.7).
 * Real LocalStore over fake-indexeddb; fictional data only.
 */
import 'fake-indexeddb/auto';

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SpaceManager, type SpaceStorage } from '@lantern-kit/core';
import { LanternProvider } from '@lantern-kit/ui';

import { SurveyShellAndRoutes } from './App.js';
import { observationSchema } from './lantern.schema.js';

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

async function mount(hash: string): Promise<void> {
  window.location.hash = hash;
  render(
    <LanternProvider
      schema={observationSchema}
      serverUrl=""
      spaceManager={joinedManager()}
      initialAirplaneMode
    >
      <SurveyShellAndRoutes />
    </LanternProvider>,
  );
  await screen.findByRole('heading', { level: 2 });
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
    expect(screen.getByRole('heading', { level: 2, name: 'Observations' })).toBeInTheDocument();
  });

  it('renders the new observation screen for #/new', async () => {
    await mount('#/new');
    expect(
      screen.getByRole('heading', { level: 2, name: 'New observation' }),
    ).toBeInTheDocument();
  });

  it('renders the observation detail screen for #/observation/<id>', async () => {
    await mount('#/observation/abc');
    expect(
      screen.getByRole('heading', { level: 2, name: 'Observation details' }),
    ).toBeInTheDocument();
  });

  it('shows the list for an unknown route', async () => {
    await mount('#/nowhere/at/all');
    expect(screen.getByRole('heading', { level: 2, name: 'Observations' })).toBeInTheDocument();
  });

  it('switches screens on hashchange and focuses the new heading each time', async () => {
    await mount('#/');
    go('#/new');
    const created = await screen.findByRole('heading', { level: 2, name: 'New observation' });
    expect(created).toHaveFocus();

    go('#/observation/abc');
    const detail = await screen.findByRole('heading', { level: 2, name: 'Observation details' });
    expect(detail).toHaveFocus();

    go('#/');
    const list = await screen.findByRole('heading', { level: 2, name: 'Observations' });
    expect(list).toHaveFocus();
  });

  it('returns to the previous screen on browser Back', async () => {
    await mount('#/');
    act(() => {
      window.location.hash = '#/new';
    });
    await screen.findByRole('heading', { level: 2, name: 'New observation' });

    act(() => {
      window.history.back();
    });
    const list = await screen.findByRole('heading', { level: 2, name: 'Observations' });
    await vi.waitFor(() => expect(list).toHaveFocus());
    expect(window.location.hash).not.toBe('#/new');
  });

  it('sets #/ from the "Back to observations" button on the new and detail screens', async () => {
    await mount('#/new');
    fireEvent.click(screen.getByRole('button', { name: 'Back to observations' }));
    expect(window.location.hash).toBe('#/');
    await screen.findByRole('heading', { level: 2, name: 'Observations' });

    go('#/observation/abc');
    await screen.findByRole('heading', { level: 2, name: 'Observation details' });
    fireEvent.click(screen.getByRole('button', { name: 'Back to observations' }));
    expect(window.location.hash).toBe('#/');
  });
});
