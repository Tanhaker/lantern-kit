/**
 * SyncGhost tests (Req 4.6-4.10). Real LocalStore over fake-indexeddb,
 * mock fetch, fictional data.
 */
import type { ReactNode } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SyncClient, type SyncStatus } from '@lantern-kit/core';

import { SyncGhost } from './SyncGhost.js';
import { LanternProvider, useLantern, type LanternContextValue } from './provider.js';
import { freshIndexedDb, joinedManager, schema } from './test/env.js';

let ctx: LanternContextValue | null = null;

function Grab(): null {
  ctx = useLantern();
  return null;
}

function Shell({ children }: { children?: ReactNode }): JSX.Element {
  return (
    <>
      <Grab />
      <SyncGhost />
      {children}
    </>
  );
}

async function mount(airplane = true) {
  const view = render(
    <LanternProvider
      schema={schema}
      serverUrl="http://sync.invalid"
      spaceManager={joinedManager()}
      initialAirplaneMode={airplane}
    >
      <Shell />
    </LanternProvider>,
  );
  await screen.findByTestId('sync-text');
  return view;
}

beforeEach(() => {
  freshIndexedDb();
  localStorage.clear();
  ctx = null;
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('no network'))));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('SyncGhost', () => {
  it('wraps its text in aria-live="polite" and shows the offline text when the server is unreachable', async () => {
    await mount(false);
    const text = screen.getByTestId('sync-text');
    expect(text).toHaveAttribute('aria-live', 'polite');
    expect(text).toBeVisible();
    expect(text).toHaveTextContent('Offline');
  });

  it('renders distinct visible text and marker for each of the five states', async () => {
    const view = await mount(true);
    const seen = new Map<string, { text: string; marker: string }>();
    const record = (): void => {
      const root = view.container.querySelector('.lk-sync-ghost') as HTMLElement;
      seen.set(root.dataset.state!, {
        text: screen.getByTestId('sync-text').textContent ?? '',
        marker: screen.getByTestId('sync-marker').textContent ?? '',
      });
    };
    const cases: Array<[SyncStatus, number]> = [
      [{ state: 'synced' }, 0],
      [{ state: 'pending', count: 2 }, 2],
      [{ state: 'syncing' }, 0],
      [{ state: 'offline' }, 0],
      [{ state: 'error', reason: 'server said no' }, 0],
    ];
    for (const [status, count] of cases) {
      const sync = ctx!.sync;
      vi.spyOn(SyncClient.prototype, 'status', 'get').mockReturnValue(status);
      vi.spyOn(SyncClient.prototype, 'pendingCount', 'get').mockReturnValue(count);
      // Re-render with the forced snapshot by toggling a real notification.
      act(() => {
        sync.setAirplaneMode(!sync.airplaneMode);
      });
      record();
    }
    expect([...seen.keys()].sort()).toEqual(['error', 'offline', 'pending', 'synced', 'syncing']);
    const texts = new Set([...seen.values()].map((v) => v.text));
    const markers = new Set([...seen.values()].map((v) => v.marker));
    expect(texts.size).toBe(5);
    expect(markers.size).toBe(5);
  });

  it('shows the airplane text only while airplane mode is on', async () => {
    await mount(true);
    expect(screen.getByText('Airplane mode is on')).toBeVisible();
    act(() => ctx!.sync.setAirplaneMode(false));
    expect(screen.queryByText('Airplane mode is on')).toBeNull();
  });

  it('applies lk-float unless the state is error', async () => {
    await mount(true);
    const marker = screen.getByTestId('sync-marker');
    expect(marker).toHaveClass('lk-float');
    const sync = ctx!.sync;
    vi.spyOn(SyncClient.prototype, 'status', 'get').mockReturnValue({ state: 'error', reason: 'server said no' });
    act(() => sync.setAirplaneMode(false));
    expect(screen.getByTestId('sync-text')).toHaveTextContent('Sync error: server said no');
    expect(screen.getByTestId('sync-marker')).not.toHaveClass('lk-float');
  });

  it('shows the pending count', async () => {
    await mount(true);
    act(() => {
      ctx!.store.create('guests', { guestName: 'Orla Mist' });
    });
    await waitFor(() => expect(screen.getByTestId('sync-text')).toHaveTextContent('1 change'));
  });
});
