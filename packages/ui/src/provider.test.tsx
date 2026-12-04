/**
 * LanternProvider tests (Req 3.1-3.6, 3.14, 13.3). Real LocalStore over
 * fake-indexeddb, mock fetch, fictional data.
 */
import { StrictMode, useEffect } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalStore, SyncClient, parseSchema, SpaceManager } from '@lantern-kit/core';

import { LanternProvider, useLantern, type LanternContextValue } from './provider.js';
import { useRecords } from './hooks.js';
import { SPACE_CODE, flush, freshIndexedDb, joinedManager, memoryStorage, schema } from './test/env.js';

let fetchMock: ReturnType<typeof vi.fn>;
let captured: LanternContextValue | null = null;

function Probe(): JSX.Element {
  const l = useLantern();
  useEffect(() => {
    captured = l;
  }, [l]);
  return <p>Whispering Fen Shelter ready</p>;
}

beforeEach(() => {
  freshIndexedDb();
  localStorage.clear();
  captured = null;
  fetchMock = vi.fn(() => Promise.reject(new TypeError('no network')));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderProvider(
  manager: SpaceManager,
  extra: Partial<Parameters<typeof LanternProvider>[0]> = {},
) {
  return render(
    <LanternProvider schema={schema} serverUrl="http://sync.invalid" spaceManager={manager} {...extra}>
      <Probe />
    </LanternProvider>,
  );
}

describe('LanternProvider', () => {
  it('shows the readiness status, then children', async () => {
    renderProvider(joinedManager());
    expect(screen.getByRole('status')).toHaveTextContent('Opening local data…');
    expect(screen.queryByText(/ready/)).toBeNull();
    expect(await screen.findByText('Whispering Fen Shelter ready')).toBeInTheDocument();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('renders joinFallback when no space is current, and children after join', async () => {
    const manager = new SpaceManager({ storage: memoryStorage() });
    renderProvider(manager, {
      joinFallback: ({ onJoined }) => (
        <button
          onClick={() => {
            manager.join(SPACE_CODE, 'Caspar Spectre');
            onJoined();
          }}
        >
          Join now
        </button>
      ),
    });
    expect(screen.queryByText(/ready/)).toBeNull();
    act(() => screen.getByText('Join now').click());
    expect(await screen.findByText('Whispering Fen Shelter ready')).toBeInTheDocument();
    expect(screen.queryByText('Join now')).toBeNull();
  });

  it('turns airplane mode on before the first start, with zero fetches', async () => {
    const calls: string[] = [];
    const origSet = SyncClient.prototype.setAirplaneMode;
    const origStart = SyncClient.prototype.start;
    vi.spyOn(SyncClient.prototype, 'setAirplaneMode').mockImplementation(function (this: SyncClient, on: boolean) {
      calls.push(`airplane:${on}`);
      origSet.call(this, on);
    });
    vi.spyOn(SyncClient.prototype, 'start').mockImplementation(function (this: SyncClient) {
      calls.push(`start:airplane=${this.airplaneMode}`);
      origStart.call(this);
    });
    renderProvider(joinedManager(), { initialAirplaneMode: true });
    await screen.findByText('Whispering Fen Shelter ready');
    expect(calls).toEqual(['airplane:true', 'start:airplane=true']);
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(0);
    expect(captured?.sync.airplaneMode).toBe(true);
  });

  it('names the collection, field, and constraint on a schema error, without children', async () => {
    const bad = {
      collections: [
        { name: 'guests', fields: [{ name: 'cot', type: 'select', label: 'Cot', required: false }] },
      ],
    };
    const parsed = parseSchema(bad);
    if (!('kind' in parsed)) throw new Error('fixture must be invalid');
    renderProvider(joinedManager(), { schema: bad });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('guests');
    expect(alert).toHaveTextContent('cot');
    expect(alert).toHaveTextContent(parsed.constraint);
    expect(screen.queryByText(/ready/)).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows an error element when ready() rejects, without children', async () => {
    vi.spyOn(LocalStore.prototype, 'ready').mockRejectedValue(new Error('disk is full'));
    renderProvider(joinedManager());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('disk is full');
    expect(screen.queryByText(/ready/)).toBeNull();
  });

  it('shows a plain-language error when the store never opens (bounded wait)', async () => {
    vi.spyOn(LocalStore.prototype, 'ready').mockReturnValue(new Promise<void>(() => {}));
    renderProvider(joinedManager(), { openTimeoutMs: 50 });
    expect(screen.getByRole('status')).toHaveTextContent('Opening local data');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Could not open local data/);
    expect(alert).toHaveTextContent(/taking too long/);
    expect(screen.queryByText(/ready/)).toBeNull();
  });
  it('passes the display name through so updatedBy equals it', async () => {
    renderProvider(joinedManager('Caspar Spectre'));
    await screen.findByText('Whispering Fen Shelter ready');
    const rec = captured!.store.create('guests', { guestName: 'Orla Mist' });
    expect('kind' in rec).toBe(false);
    if ('kind' in rec) return;
    expect(rec.updatedBy).toBe('Caspar Spectre');
    expect(rec.createdBy).toBe('Caspar Spectre');
  });

  it('stops sync and closes the store on unmount', async () => {
    const stop = vi.spyOn(SyncClient.prototype, 'stop');
    const close = vi.spyOn(LocalStore.prototype, 'close');
    const view = renderProvider(joinedManager());
    await screen.findByText('Whispering Fen Shelter ready');
    expect(stop).not.toHaveBeenCalled();
    view.unmount();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(stop.mock.invocationCallOrder[0]!).toBeLessThan(close.mock.invocationCallOrder[0]!);
  });

  it('sets --lk-accent on the wrapper element', async () => {
    const view = renderProvider(joinedManager(), { accent: '#ffb000' });
    await screen.findByText('Whispering Fen Shelter ready');
    expect((view.container.firstElementChild as HTMLElement).style.getPropertyValue('--lk-accent')).toBe('#ffb000');
  });

  it('opens a second store for the same space only after the first close settles', async () => {
    const events: string[] = [];
    const seen = new WeakSet<LocalStore>();
    const origReady = LocalStore.prototype.ready;
    const origClose = LocalStore.prototype.close;
    vi.spyOn(LocalStore.prototype, 'ready').mockImplementation(function (this: LocalStore) {
      if (!seen.has(this)) {
        seen.add(this);
        events.push('open');
      }
      return origReady.call(this);
    });
    vi.spyOn(LocalStore.prototype, 'close').mockImplementation(async function (this: LocalStore) {
      events.push('close:start');
      await flush(20);
      await origClose.call(this);
      events.push('close:end');
    });
    const manager = joinedManager();
    const first = renderProvider(manager);
    await screen.findByText('Whispering Fen Shelter ready');
    first.unmount();
    renderProvider(manager);
    await screen.findByText('Whispering Fen Shelter ready');
    expect(events).toEqual(['open', 'close:start', 'close:end', 'open']);
  });
});

describe('LanternProvider under StrictMode', () => {
  it('keeps one live store, starts sync once on it, and keeps earlier records', async () => {
    const manager = joinedManager();
    const first = renderProvider(manager);
    await screen.findByText('Whispering Fen Shelter ready');
    captured!.store.create('guests', { guestName: 'Orla Mist' });
    await flush(100);
    first.unmount();
    await flush(100);
    cleanup();

    const events: string[] = [];
    const seen = new WeakSet<LocalStore>();
    const origReady = LocalStore.prototype.ready;
    const origClose = LocalStore.prototype.close;
    vi.spyOn(LocalStore.prototype, 'ready').mockImplementation(function (this: LocalStore) {
      if (!seen.has(this)) {
        seen.add(this);
        events.push('open');
      }
      return origReady.call(this);
    });
    vi.spyOn(LocalStore.prototype, 'close').mockImplementation(async function (this: LocalStore) {
      events.push('close:start');
      await origClose.call(this);
      events.push('close:end');
    });
    const origStart = SyncClient.prototype.start;
    const started: SyncClient[] = [];
    vi.spyOn(SyncClient.prototype, 'start').mockImplementation(function (this: SyncClient) {
      started.push(this);
      events.push('start');
      origStart.call(this);
    });

    function Names(): JSX.Element {
      const recs = useRecords('guests');
      return <ul>{recs.map((r) => <li key={r.id}>{String(r.values.guestName)}</li>)}</ul>;
    }
    render(
      <StrictMode>
        <LanternProvider schema={schema} serverUrl="http://sync.invalid" spaceManager={manager}>
          <Probe />
          <Names />
        </LanternProvider>
      </StrictMode>,
    );
    expect(await screen.findByText('Whispering Fen Shelter ready')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('Orla Mist')).toBeInTheDocument());

    expect(events.filter((e) => e === 'start')).toHaveLength(1);
    // Any open that was cancelled is closed; exactly one store stays live.
    const opens = events.filter((e) => e === 'open').length;
    const closes = events.filter((e) => e === 'close:start').length;
    expect(opens - closes).toBe(1);
    // A second open never begins while an earlier close is still in progress.
    let closing = 0;
    for (const e of events) {
      if (e === 'close:start') closing += 1;
      if (e === 'close:end') closing -= 1;
      if (e === 'open') expect(closing).toBe(0);
    }
    expect(started[0]).toBe(captured!.sync);
  });
});
