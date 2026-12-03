/**
 * RecordHistory tests (Req 11.1-11.9, 16.2-16.6, 13.4, 13.11). Real LocalStore
 * over fake-indexeddb; a second LocalStore plays the remote device. Fictional data.
 */
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { LocalStore, type RecordData } from '@lantern-kit/core';

import { RecordHistory, type RecordHistoryProps } from './RecordHistory.js';
import { LanternProvider, useLantern, type LanternContextValue } from './provider.js';
import { freshIndexedDb, joinedManager } from './test/env.js';

const historySchema = {
  collections: [
    {
      name: 'visits',
      fields: [
        { name: 'visitor', type: 'text', label: 'Visitor', required: true },
        {
          name: 'cot',
          type: 'select',
          label: 'Cot',
          required: false,
          options: ['fen', 'hollow', 'ridge'],
        },
        {
          name: 'needs',
          type: 'multiselect',
          label: 'Needs',
          required: false,
          options: ['blanket', 'lamp', 'tea'],
        },
        { name: 'where', type: 'geo', label: 'Where', required: false },
        { name: 'snapshot', type: 'photo', label: 'Snapshot', required: false },
      ],
    },
  ],
};

const PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

let ctx: LanternContextValue | null = null;
let remote: LocalStore | null = null;

function Grab(): null {
  ctx = useLantern();
  return null;
}

/** Mounts the provider and a RecordHistory for `idOf(store)`, evaluated once ready. */
function Probe(props: { make: (store: LocalStore) => string } & Omit<RecordHistoryProps, 'id'>): JSX.Element {
  const { store } = useLantern();
  const [id] = useState(() => props.make(store));
  return <RecordHistory collection={props.collection} id={id} restoreWhich={props.restoreWhich} />;
}

function created(r: RecordData | { kind: string }): RecordData {
  if ('kind' in r) throw new Error(`write rejected: ${r.kind}`);
  return r;
}

async function mount(
  make: (store: LocalStore) => string,
  restoreWhich?: 'newValue' | 'oldValue',
): Promise<void> {
  render(
    <LanternProvider
      schema={historySchema}
      serverUrl="http://sync.invalid"
      spaceManager={joinedManager('Caspar Spectre')}
      initialAirplaneMode
    >
      <Grab />
      <Probe collection="visits" make={make} restoreWhich={restoreWhich} />
    </LanternProvider>,
  );
  await waitFor(() => expect(ctx).not.toBeNull());
}

/** A record whose cot went fen -> hollow -> ridge. */
function threeEdits(store: LocalStore): string {
  const rec = created(store.create('visits', { visitor: 'Orla Mist', cot: 'fen' }));
  created(store.update('visits', rec.id, { cot: 'hollow' }));
  created(store.update('visits', rec.id, { cot: 'ridge' }));
  return rec.id;
}

beforeEach(() => {
  freshIndexedDb();
  localStorage.clear();
  ctx = null;
  remote = null;
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('no network'))));
});

afterEach(async () => {
  cleanup();
  if (remote !== null) await remote.close();
  vi.unstubAllGlobals();
});

function cotEntries(): HTMLElement[] {
  return screen.getAllByRole('listitem').filter((li) => within(li).queryByText('Cot') !== null);
}

describe('RecordHistory', () => {
  it('renders entries newest first with label, values, by and at', async () => {
    await mount(threeEdits);
    const items = cotEntries();
    const cotValues = items.map((li) => li.textContent ?? '');
    const idxRidge = cotValues.findIndex((t) => t.includes('to ridge'));
    const idxHollow = cotValues.findIndex((t) => t.includes('to hollow'));
    expect(idxRidge).toBeGreaterThanOrEqual(0);
    expect(idxRidge).toBeLessThan(idxHollow);
    expect(items[idxRidge]!).toHaveTextContent('From hollow to ridge');
    expect(items[idxRidge]!).toHaveTextContent(/By Caspar Spectre at \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC/);
  });

  it('shows an empty state when there is no history', async () => {
    await mount(() => 'missing-id');
    expect(screen.getByText(/No changes recorded yet/)).toBeInTheDocument();
  });

  it('restores an older entry, writes the value, adds a timeline entry and announces Restored', async () => {
    await mount(threeEdits);
    const id = ctx!.store.list('visits')[0]!.id;
    const before = ctx!.store.getHistory('visits', id).length;
    const target = cotEntries().find((li) => li.textContent?.includes('From fen to hollow'))!;

    fireEvent.click(within(target).getByRole('button', { name: 'Restore' }));

    expect(ctx!.store.get('visits', id)!.values['cot']).toBe('hollow');
    const after = ctx!.store.getHistory('visits', id);
    expect(after.length).toBe(before + 1);
    expect(after[after.length - 1]).toMatchObject({ field: 'cot', oldValue: 'ridge', newValue: 'hollow' });
    expect(cotEntries()).toHaveLength(before + 1 - 1); // visitor create entry is not a cot entry
    const live = screen.getByText('Restored');
    expect(live).toHaveAttribute('aria-live', 'polite');
  });

  it('restores the old value when restoreWhich is "oldValue"', async () => {
    await mount(threeEdits, 'oldValue');
    const id = ctx!.store.list('visits')[0]!.id;
    const target = cotEntries().find((li) => li.textContent?.includes('From hollow to ridge'))!;
    fireEvent.click(within(target).getByRole('button', { name: 'Restore' }));
    expect(ctx!.store.get('visits', id)!.values['cot']).toBe('hollow');
  });

  it('shows an error alert when store.restoreEntry returns HistoryIndexError', async () => {
    await mount(threeEdits);
    const spy = vi.spyOn(ctx!.store, 'restoreEntry').mockReturnValue({
      kind: 'HistoryIndexError',
      index: 99,
      length: 3,
      message: 'index 99 is out of range',
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Restore' })[0]!);
    expect(spy).toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(/history entry was not found/);
    expect(screen.queryByText('Restored')).toBeNull();
  });

  it('passes the index in getHistory order, not display order', async () => {
    await mount(threeEdits);
    const spy = vi.spyOn(ctx!.store, 'restoreEntry');
    const id = ctx!.store.list('visits')[0]!.id;
    const count = ctx!.store.getHistory('visits', id).length;
    // Newest entry is displayed first and has the last index.
    fireEvent.click(screen.getAllByRole('button', { name: 'Restore' })[0]!);
    expect(spy).toHaveBeenCalledWith('visits', id, count - 1, { which: 'newValue' });
  });

  it('flags merged fields with a badge and a summary after concurrent edits', async () => {
    await mount(threeEdits);
    const id = ctx!.store.list('visits')[0]!.id;
    remote = new LocalStore({ space: 'REMOTEFEN234567AB', schema: historySchema, displayName: 'Orla Mist' });
    await remote.ready();
    Y.applyUpdate(remote.doc, Y.encodeStateAsUpdate(ctx!.store.doc));
    act(() => {
      ctx!.store.update('visits', id, { cot: 'fen' });
    });
    remote.update('visits', id, { cot: 'hollow' });
    const fromRemote = Y.encodeStateAsUpdate(remote.doc, Y.encodeStateVector(ctx!.store.doc));
    act(() => {
      Y.applyUpdate(ctx!.store.doc, fromRemote);
    });

    expect(screen.getByText('Merged fields: Cot')).toBeInTheDocument();
    expect(screen.getAllByText('merged').length).toBeGreaterThan(0);
    for (const li of cotEntries()) expect(within(li).getByText('merged')).toBeInTheDocument();
  });

  it('formats geo with 5 decimals and joins multiselect values', async () => {
    await mount((store) => {
      const rec = created(
        store.create('visits', { visitor: 'Orla Mist', where: { lat: 1.5, lng: -2.25 }, needs: ['lamp', 'tea'] }),
      );
      return rec.id;
    });
    expect(screen.getByText('1.50000, -2.25000')).toBeInTheDocument();
    expect(screen.getByText('lamp, tea')).toBeInTheDocument();
  });

  it('renders photo values as images with alt text and no raw data URL text', async () => {
    await mount((store) => created(store.create('visits', { visitor: 'Orla Mist', snapshot: PHOTO })).id);
    const img = screen.getByRole('img', { name: /Snapshot/ });
    expect(img).toHaveAttribute('src', PHOTO);
    expect(document.body.textContent).not.toContain('data:image');
    expect(document.body.textContent).not.toContain('/9j/');
  });
});
