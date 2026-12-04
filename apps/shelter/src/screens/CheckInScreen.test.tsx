/**
 * CheckInScreen tests (Req 6.1-6.4, 6.6, 4.10). Real LocalStore over
 * fake-indexeddb. Fictional data only.
 */
import 'fake-indexeddb/auto';

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SpaceManager, type SpaceStorage } from '@lantern-kit/core';
import { LanternProvider } from '@lantern-kit/ui';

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

async function mount(): Promise<void> {
  window.location.hash = '#/check-in';
  render(
    <LanternProvider
      schema={guestSchema}
      serverUrl=""
      spaceManager={joinedManager()}
      initialAirplaneMode
    >
      <ShelterShellAndRoutes />
    </LanternProvider>,
  );
  await screen.findByRole('heading', { level: 2, name: 'New check-in' });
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

describe('CheckInScreen', () => {
  it('renders a focusable heading, a back button and one labelled control per field', async () => {
    await mount();
    expect(screen.getByRole('heading', { level: 2, name: 'New check-in' })).toHaveAttribute(
      'tabindex',
      '-1',
    );
    expect(screen.getByRole('button', { name: 'Back to guest list' })).toBeInTheDocument();

    expect(screen.getByLabelText(/Full name/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Household size/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Bed/)).toBeInTheDocument();
    expect(screen.getByRole('group', { name: /Needs/ })).toBeInTheDocument();
    expect(screen.getByLabelText(/Arrived on/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Status/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Notes/)).toBeInTheDocument();

    expect(screen.getByLabelText(/Full name/).closest('.lk-field')).toHaveTextContent('required');
    expect(screen.getByLabelText(/Status/).closest('.lk-field')).toHaveTextContent('required');
    expect(screen.getByLabelText(/Bed/).closest('.lk-field')).not.toHaveTextContent('required');
  });

  it('goes back to the list from the back button', async () => {
    await mount();
    fireEvent.click(screen.getByRole('button', { name: 'Back to guest list' }));
    expect(window.location.hash).toBe('#/');
    await screen.findByRole('heading', { level: 2, name: 'Guests' });
  });

  it('shows field errors on an empty submit and keeps values and the screen', async () => {
    await mount();
    fireEvent.change(screen.getByLabelText(/Bed/), { target: { value: 'B-12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText(/fullName|full name|required/i, { selector: '.lk-field__error' })).toBeInTheDocument();
    expect(screen.getByLabelText(/Full name/)).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText(/Bed/)).toHaveValue('B-12');
    expect(window.location.hash).toBe('#/check-in');
    expect(screen.getByRole('heading', { level: 2, name: 'New check-in' })).toBeInTheDocument();
  });

  it('lands on the list with the new guest and focuses the Guests heading after a valid submit', async () => {
    await mount();
    fireEvent.change(screen.getByLabelText(/Full name/), { target: { value: 'Wren Hollow' } });
    fireEvent.change(screen.getByLabelText(/Status/), { target: { value: 'checked-in' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    const heading = await screen.findByRole('heading', { level: 2, name: 'Guests' });
    expect(window.location.hash).toBe('#/');
    expect(screen.getByRole('button', { name: /Wren Hollow/ })).toBeInTheDocument();
    await waitFor(() => expect(heading).toHaveFocus());
  });
});
