/**
 * OfflineToggle tests (Req 5.1-5.5, 13.5, 13.9). Real LocalStore over
 * fake-indexeddb, mock fetch, fictional data.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PULL_INTERVAL_MS, PUSH_THROTTLE_MS } from '@lantern-kit/core';

import { OfflineToggle } from './OfflineToggle.js';
import { SyncGhost } from './SyncGhost.js';
import { LanternProvider, useLantern, type LanternContextValue } from './provider.js';
import { SchemaForm } from './SchemaForm.js';
import { useRecords } from './hooks.js';
import { freshIndexedDb, joinedManager, schema } from './test/env.js';

let ctx: LanternContextValue | null = null;
let fetchMock: ReturnType<typeof vi.fn>;

function Grab(): null {
  ctx = useLantern();
  return null;
}

/** Create form, plus an edit form for the first record once it exists. */
function FormsHost(): JSX.Element {
  const first = useRecords('guests')[0];
  return (
    <>
      <SchemaForm collection="guests" />
      {first !== undefined ? <SchemaForm key={first.id} collection="guests" recordId={first.id} /> : null}
    </>
  );
}

async function mount(airplane = false, withForms = false) {
  render(
    <LanternProvider
      schema={schema}
      serverUrl="http://sync.invalid"
      spaceManager={joinedManager()}
      initialAirplaneMode={airplane}
    >
      <Grab />
      <OfflineToggle />
      <SyncGhost />
      {withForms ? <FormsHost /> : null}
    </LanternProvider>,
  );
  await screen.findByRole('switch');
}

beforeEach(() => {
  freshIndexedDb();
  localStorage.clear();
  ctx = null;
  fetchMock = vi.fn(() => Promise.reject(new TypeError('no network')));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('OfflineToggle', () => {
  it('is a switch with a visible label and on/off text', async () => {
    await mount(false);
    const sw = screen.getByRole('switch', { name: /airplane mode/i });
    expect(sw).toHaveAttribute('type', 'checkbox');
    expect(sw).not.toBeChecked();
    expect(screen.getByText('Airplane mode')).toBeVisible();
    expect(screen.getByText('Off')).toBeVisible();
  });

  it('toggles on click and on Space, calling setAirplaneMode', async () => {
    await mount(true);
    const sw = screen.getByRole('switch');
    expect(sw).toBeChecked();
    expect(screen.getByText('On')).toBeVisible();
    const spy = vi.spyOn(ctx!.sync, 'setAirplaneMode');

    const user = userEvent.setup();
    await user.click(sw);
    expect(spy).toHaveBeenLastCalledWith(false);
    await waitFor(() => expect(screen.getByRole('switch')).not.toBeChecked());
    expect(screen.getByText('Off')).toBeVisible();

    sw.focus();
    await user.keyboard(' ');
    expect(spy).toHaveBeenLastCalledWith(true);
    await waitFor(() => expect(screen.getByRole('switch')).toBeChecked());
    expect(ctx!.sync.airplaneMode).toBe(true);
  });

  it('follows the client when airplane mode changes elsewhere', async () => {
    await mount(false);
    act(() => ctx!.sync.setAirplaneMode(true));
    expect(screen.getByRole('switch')).toBeChecked();
    act(() => ctx!.sync.setAirplaneMode(false));
    expect(screen.getByRole('switch')).not.toBeChecked();
  });

  it('turning it off resumes SyncGhost updates', async () => {
    await mount(true);
    expect(screen.getByText('Airplane mode is on')).toBeVisible();
    fireEvent.click(screen.getByRole('switch'));
    expect(screen.queryByText('Airplane mode is on')).toBeNull();
    act(() => {
      ctx!.store.create('guests', { guestName: 'Orla Mist' });
    });
    await waitFor(() =>
      expect(screen.getByTestId('sync-text').textContent).toMatch(/1 change|Syncing|Offline|error/),
    );
    expect(screen.getByTestId('sync-text').textContent).not.toBe('All changes synced');
  });
});

describe('airplane mode and the network', () => {
  it('makes zero fetch calls while records are created and edited', async () => {
    await mount(false, true);
    await userEvent.setup().click(screen.getByRole('switch'));
    expect(ctx!.sync.airplaneMode).toBe(true);
    fetchMock.mockClear();

    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] });
    act(() => {
      const r = ctx!.store.create('guests', { guestName: 'Caspar Spectre' });
      if ('kind' in r) throw new Error('create rejected');
      ctx!.store.update('guests', r.id, { guestName: 'Caspar S. Spectre', age: 41 });
      ctx!.store.create('guests', { guestName: 'Orla Mist' });
    });
    // Create and edit through the SchemaForm as well.
    const nameInputs = (): HTMLElement[] => screen.getAllByLabelText(/^Guest name/);
    fireEvent.change(nameInputs()[0]!, { target: { value: 'Maren Hollow' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]!);
    expect(ctx!.store.list('guests').some((g) => g.values['guestName'] === 'Maren Hollow')).toBe(true);
    const editInput = nameInputs()[1]!;
    fireEvent.change(editInput, { target: { value: 'Maren H. Hollow' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[1]!);
    expect(ctx!.store.list('guests').some((g) => g.values['guestName'] === 'Maren H. Hollow')).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PUSH_THROTTLE_MS * 2 + PULL_INTERVAL_MS * 3);
    });
    expect(fetchMock).toHaveBeenCalledTimes(0);
  });

  it('shows a pending count of 2 after 2 edits with the status staying offline', async () => {
    await mount(true);
    const statusEvents = vi.fn();
    const off = ctx!.sync.onStatusChange(statusEvents);
    const text = screen.getByTestId('sync-text');
    expect(text).toHaveTextContent('Offline');

    act(() => {
      ctx!.store.create('guests', { guestName: 'Orla Mist' });
    });
    act(() => {
      ctx!.store.create('guests', { guestName: 'Caspar Spectre' });
    });
    off();

    expect(ctx!.sync.status).toEqual({ state: 'offline' });
    expect(statusEvents).not.toHaveBeenCalled();
    expect(text).toHaveTextContent('Offline, 2 changes waiting');
  });
});
