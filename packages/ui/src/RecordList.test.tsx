/**
 * RecordList tests (Req 10.1-10.8, 16.2, 16.5, 16.7, 13.11). Real LocalStore
 * over fake-indexeddb; a second LocalStore plays the remote device. Fictional data.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { LocalStore, type RecordData } from '@lantern-kit/core';

import { RecordList } from './RecordList.js';
import { LanternProvider, useLantern, type LanternContextValue } from './provider.js';
import { freshIndexedDb, joinedManager } from './test/env.js';

const listSchema = {
  collections: [
    {
      name: 'visits',
      fields: [
        { name: 'visitor', type: 'text', label: 'Visitor', required: true },
        { name: 'notes', type: 'text', label: 'Notes', required: false },
        {
          name: 'cot',
          type: 'select',
          label: 'Cot',
          required: false,
          options: ['fen', 'hollow', 'ridge'],
        },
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

async function mount(onSelect?: (r: RecordData) => void): Promise<void> {
  render(
    <LanternProvider
      schema={listSchema}
      serverUrl="http://sync.invalid"
      spaceManager={joinedManager('Caspar Spectre')}
      initialAirplaneMode
    >
      <Grab />
      <RecordList collection="visits" onSelect={onSelect} />
    </LanternProvider>,
  );
  await screen.findByLabelText('Search');
}

function created(r: RecordData | { kind: string }): RecordData {
  if ('kind' in r) throw new Error(`write rejected: ${r.kind}`);
  return r;
}

function add(values: Record<string, string>): RecordData {
  let rec!: RecordData;
  act(() => {
    rec = created(ctx!.store.create('visits', values));
  });
  return rec;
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

describe('RecordList', () => {
  it('renders an empty state when there are no records', async () => {
    await mount();
    expect(screen.getByText(/No records yet/)).toBeInTheDocument();
  });

  it('renders each record as a native button with title and meta', async () => {
    await mount();
    add({ visitor: 'Orla Mist', cot: 'fen' });
    add({ visitor: 'Bram Lantern' });
    const rows = screen.getAllByRole('button').filter((b) => b.className.includes('lk-list__row'));
    expect(rows).toHaveLength(2);
    const row = screen.getByRole('button', { name: /Orla Mist/ });
    expect(row.tagName).toBe('BUTTON');
    expect(within(row).getByText(/Updated by Caspar Spectre at \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC/)).toBeInTheDocument();
  });

  it('uses the first non-empty text field as the title', async () => {
    await mount();
    add({ visitor: '  ', notes: 'Second field wins' });
    expect(screen.getByRole('button', { name: /Second field wins/ })).toBeInTheDocument();
  });

  it('calls onSelect with the record when a row is activated', async () => {
    const onSelect = vi.fn();
    await mount(onSelect);
    const rec = add({ visitor: 'Orla Mist' });
    fireEvent.click(screen.getByRole('button', { name: /Orla Mist/ }));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: rec.id }));
  });

  it('filters by search and shows no-results with a Clear search button', async () => {
    await mount();
    add({ visitor: 'Orla Mist' });
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'zzz' } });
    expect(screen.getByText(/No records match/)).toHaveTextContent('zzz');
    expect(screen.queryByRole('button', { name: /Orla Mist/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByLabelText('Search')).toHaveValue('');
    expect(screen.getByRole('button', { name: /Orla Mist/ })).toBeInTheDocument();
  });

  it('shows a merged badge after two concurrent edits are merged', async () => {
    await mount();
    const rec = add({ visitor: 'Orla Mist', cot: 'fen' });
    expect(screen.queryByText('merged')).toBeNull();

    remote = new LocalStore({ space: 'REMOTEFEN234567AB', schema: listSchema, displayName: 'Orla Mist' });
    await remote.ready();
    const toRemote = Y.encodeStateAsUpdate(ctx!.store.doc);
    Y.applyUpdate(remote.doc, toRemote);

    act(() => {
      ctx!.store.update('visits', rec.id, { cot: 'hollow' });
    });
    remote.update('visits', rec.id, { cot: 'ridge' });
    const fromRemote = Y.encodeStateAsUpdate(remote.doc, Y.encodeStateVector(ctx!.store.doc));
    act(() => {
      Y.applyUpdate(ctx!.store.doc, fromRemote);
    });

    expect(screen.getByText('merged')).toBeInTheDocument();
  });

  it('updates live when the store changes, without a reload', async () => {
    await mount();
    const rec = add({ visitor: 'Orla Mist' });
    expect(screen.getByRole('button', { name: /Orla Mist/ })).toBeInTheDocument();
    act(() => {
      ctx!.store.update('visits', rec.id, { visitor: 'Orla Fen' });
    });
    expect(screen.queryByRole('button', { name: /Orla Mist/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Orla Fen/ })).toBeInTheDocument();
  });

  it('renders a photo as an image and never prints the data URL', async () => {
    await mount();
    add({ visitor: 'Orla Mist', snapshot: PHOTO });
    const img = screen.getByRole('img', { name: /Snapshot/ });
    expect(img).toHaveAttribute('src', PHOTO);
    expect(document.body.textContent).not.toContain('data:image');
    expect(document.body.textContent).not.toContain('/9j/');
  });

  it('truncates long values at 80 characters and keeps the full text in title', async () => {
    await mount();
    const long = 'L'.repeat(100);
    add({ visitor: long });
    const short = screen.getByText(`${'L'.repeat(80)}…`);
    expect(short).toHaveAttribute('title', long);
    expect(document.body.textContent).not.toContain('L'.repeat(81));
  });
});
