/**
 * Hook tests (Req 3.7-3.13). Real LocalStore over fake-indexeddb.
 */
import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  LocalStore,
  SyncClient,
  parseSchema,
  updateRecord,
  type RecordData,
} from '@lantern-kit/core';

import { useHistory, useRecord, useRecords, useSyncStatus } from './hooks.js';
import { LanternProvider, useLantern } from './provider.js';
import { freshIndexedDb, joinedManager, schema } from './test/env.js';

beforeEach(() => {
  freshIndexedDb();
  localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('no network'))));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function wrapperFor(airplane = true) {
  const manager = joinedManager();
  return function Wrapper({ children }: { children: ReactNode }): JSX.Element {
    return (
      <LanternProvider
        schema={schema}
        serverUrl="http://sync.invalid"
        spaceManager={manager}
        initialAirplaneMode={airplane}
      >
        {children}
      </LanternProvider>
    );
  };
}

async function ready<T>(result: { current: T | null }): Promise<T> {
  await waitFor(() => expect(result.current).not.toBeNull());
  return result.current as T;
}

function created(r: unknown): RecordData {
  if (typeof r === 'object' && r !== null && 'kind' in r) throw new Error('create rejected');
  return r as RecordData;
}

describe('useRecords', () => {
  it('re-renders on store change and filters case-insensitively over searchable types', async () => {
    const { result, rerender } = renderHook(
      ({ search }: { search: string }) => ({
        l: useLantern(),
        recs: useRecords('guests', { search }),
      }),
      { wrapper: wrapperFor(), initialProps: { search: '' } },
    );
    const first = await ready(result);
    expect(first.recs).toEqual([]);

    act(() => {
      first.l.store.create('guests', {
        guestName: 'Caspar Spectre',
        notes: 'Needs a Quiet corner',
        cot: 'hollow',
        needs: ['lamp'],
        age: 4242,
        where: { lat: 12.5, lng: 99.5 },
      });
      first.l.store.create('guests', { guestName: 'Orla Mist' });
    });
    expect(result.current!.recs).toHaveLength(2);

    const match = (search: string): string[] => {
      rerender({ search });
      return result.current!.recs.map((r) => String(r.values.guestName));
    };
    expect(match('CASPAR')).toEqual(['Caspar Spectre']);
    expect(match('quiet CORNER')).toEqual(['Caspar Spectre']); // longtext, case-insensitive
    expect(match('HOLLOW')).toEqual(['Caspar Spectre']); // select
    expect(match('lamp')).toEqual(['Caspar Spectre']); // multiselect
    expect(match('4242')).toEqual(['Caspar Spectre']); // number
    expect(match('12.5')).toEqual([]); // geo never searched
    expect(match('zzz')).toEqual([]);
    expect(match('')).toHaveLength(2);
  });

  it('never matches photo values', async () => {
    const photoSchema = {
      collections: [
        {
          name: 'pics',
          fields: [
            { name: 'title', type: 'text', label: 'Title', required: false },
            { name: 'pic', type: 'photo', label: 'Picture', required: false },
          ],
        },
      ],
    };
    const manager = joinedManager();
    const { result } = renderHook(
      () => ({ l: useLantern(), recs: useRecords('pics', { search: 'base64' }) }),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <LanternProvider schema={photoSchema} serverUrl="http://sync.invalid" spaceManager={manager}>
            {children}
          </LanternProvider>
        ),
      },
    );
    const r = await ready(result);
    act(() => {
      r.l.store.create('pics', { title: 'Lantern', pic: 'data:image/jpeg;base64,AAAA' });
    });
    expect(result.current!.recs).toEqual([]);
  });

  it('keeps the same array identity across unrelated re-renders', async () => {
    const { result, rerender } = renderHook(() => useRecords('guests'), { wrapper: wrapperFor() });
    await ready(result);
    const before = result.current;
    rerender();
    expect(result.current).toBe(before);
  });
});

describe('useRecord with a known id', () => {
  function useBoth(id: string | null) {
    const l = useLantern();
    return { l, rec: useRecord('guests', id ?? 'none') };
  }

  it('is null for an absent id', async () => {
    const { result } = renderHook(() => useRecord('guests', 'no-such-id'), {
      wrapper: wrapperFor(),
    });
    await waitFor(() => expect(result.current).toBeNull());
  });

  it('shows the record, updates, then null after delete', async () => {
    const { result, rerender } = renderHook(({ id }: { id: string | null }) => useBoth(id), {
      wrapper: wrapperFor(),
      initialProps: { id: null as string | null },
    });
    const { l } = await ready(result);
    const made = created(l.store.create('guests', { guestName: 'Orla Mist' }));
    rerender({ id: made.id });
    expect(result.current!.rec?.values.guestName).toBe('Orla Mist');

    act(() => {
      l.store.update('guests', made.id, { guestName: 'Orla Fen' });
    });
    expect(result.current!.rec?.values.guestName).toBe('Orla Fen');

    act(() => {
      l.store.delete('guests', made.id);
    });
    expect(result.current!.rec).toBeNull();
  });
});

describe('useHistory', () => {
  it('re-renders with new entries after an edit', async () => {
    let id = '';
    const { result } = renderHook(
      () => ({ l: useLantern(), h: useHistory('guests', id) }),
      { wrapper: wrapperFor() },
    );
    const { l } = await ready(result);
    expect(result.current!.h).toEqual({ entries: [], mergedFields: [] });
    id = created(l.store.create('guests', { guestName: 'Orla Mist' })).id;
    act(() => {
      l.store.update('guests', id, { guestName: 'Orla Fen' });
    });
    await waitFor(() => expect(result.current!.h.entries.length).toBeGreaterThan(0));
    const last = result.current!.h.entries.at(-1)!;
    expect(last.field).toBe('guestName');
    expect(last.newValue).toBe('Orla Fen');
    expect(last.by).toBe('Caspar Spectre');
    expect(result.current!.h.mergedFields).toEqual([]);
  });
});

describe('useHistory merged names', () => {
  it('reports fields edited concurrently on two devices', async () => {
    let id = '';
    const { result } = renderHook(
      () => ({ l: useLantern(), h: useHistory('guests', id) }),
      { wrapper: wrapperFor() },
    );
    const { l } = await ready(result);
    id = created(l.store.create('guests', { guestName: 'Orla Mist' })).id;

    // A second device starts from the same state and edits the same field.
    const other = new Y.Doc();
    Y.applyUpdate(other, Y.encodeStateAsUpdate(l.store.doc));
    const parsed = parseSchema(schema);
    if ('kind' in parsed) throw new Error('bad fixture');
    updateRecord(other, parsed.collections[0]!, id, { guestName: 'Orla Fen' }, { by: 'Other Device' });

    act(() => {
      l.store.update('guests', id, { guestName: 'Orla Marsh' });
    });
    act(() => {
      Y.applyUpdate(l.store.doc, Y.encodeStateAsUpdate(other), 'remote');
    });
    await waitFor(() => expect(result.current!.h.mergedFields).toEqual(['guestName']));
    expect(result.current!.h.entries.length).toBeGreaterThanOrEqual(2);
  });
});

describe('useSyncStatus', () => {
  it('updates on pendingCount changes and airplane toggles that leave status unchanged', async () => {
    const { result } = renderHook(
      () => ({ l: useLantern(), s: useSyncStatus() }),
      { wrapper: wrapperFor(true) },
    );
    const { l } = await ready(result);
    expect(result.current!.s).toEqual({ status: { state: 'offline' }, pendingCount: 0, airplaneMode: true });

    act(() => {
      l.store.create('guests', { guestName: 'Orla Mist' });
    });
    expect(result.current!.s.status).toEqual({ state: 'offline' });
    expect(result.current!.s.pendingCount).toBe(1);

    act(() => {
      l.store.create('guests', { guestName: 'Caspar Spectre' });
    });
    expect(result.current!.s.status).toEqual({ state: 'offline' });
    expect(result.current!.s.pendingCount).toBe(2);

    act(() => {
      l.sync.setAirplaneMode(false);
    });
    expect(result.current!.s.airplaneMode).toBe(false);
  });
});

describe('subscriptions', () => {
  it('unsubscribes every hook on unmount and never uses onStatusChange', async () => {
    const unsubs: Array<ReturnType<typeof vi.fn>> = [];
    const origSub = LocalStore.prototype.subscribe;
    vi.spyOn(LocalStore.prototype, 'subscribe').mockImplementation(function (
      this: LocalStore,
      collection: string,
      cb: () => void,
    ) {
      const un = vi.fn(origSub.call(this, collection, cb));
      unsubs.push(un);
      return un;
    });
    const origChange = SyncClient.prototype.onChange;
    const changeUnsubs: Array<ReturnType<typeof vi.fn>> = [];
    vi.spyOn(SyncClient.prototype, 'onChange').mockImplementation(function (
      this: SyncClient,
      cb: Parameters<SyncClient['onChange']>[0],
    ) {
      const un = vi.fn(origChange.call(this, cb));
      changeUnsubs.push(un);
      return un;
    });
    const onStatusChange = vi.spyOn(SyncClient.prototype, 'onStatusChange');

    const { result, unmount } = renderHook(
      () => ({
        a: useRecords('guests'),
        b: useRecord('guests', 'x'),
        c: useHistory('guests', 'x'),
        d: useSyncStatus(),
      }),
      { wrapper: wrapperFor() },
    );
    await ready(result);
    expect(unsubs.length).toBeGreaterThanOrEqual(3);
    expect(changeUnsubs.length).toBeGreaterThanOrEqual(1);
    unsubs.forEach((u) => expect(u).not.toHaveBeenCalled());

    unmount();
    unsubs.forEach((u) => expect(u).toHaveBeenCalled());
    changeUnsubs.forEach((u) => expect(u).toHaveBeenCalled());
    expect(onStatusChange).not.toHaveBeenCalled();
  });
});
