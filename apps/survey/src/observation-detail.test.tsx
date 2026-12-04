/**
 * Observation detail screen tests (Req 7.1-7.9, 4.10, 11.8). Real LocalStore
 * over fake-indexeddb; a second LocalStore plays another device. Fictional data only.
 */
import 'fake-indexeddb/auto';

import { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { LocalStore, SpaceManager, type SpaceStorage } from '@lantern-kit/core';
import { LanternProvider, useLantern, type LanternContextValue } from '@lantern-kit/ui';

import { SurveyShellAndRoutes } from './App.js';
import { observationSchema } from './lantern.schema.js';

const CODE = 'WHISPERFEN234567A';
const TITLE = 'Heron at the reeds';
const MISSING = 'This observation is not on this device yet';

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

let ctx: LanternContextValue | null = null;
let remote: LocalStore | null = null;

function Grab(): null {
  const l = useLantern();
  useEffect(() => {
    ctx = l;
  }, [l]);
  return null;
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
      <Grab />
      <SurveyShellAndRoutes />
    </LanternProvider>,
  );
  await screen.findByRole('heading', { level: 2 });
  await vi.waitFor(() => expect(ctx).not.toBeNull());
}

function addLocal(values: Record<string, string | number>): string {
  let id = '';
  act(() => {
    const rec = ctx!.store.create('observations', values);
    if ('kind' in rec) throw new Error(rec.message);
    id = rec.id;
  });
  return id;
}

function openDetail(id: string): void {
  act(() => {
    window.location.hash = `#/observation/${encodeURIComponent(id)}`;
  });
}

async function makeRemote(): Promise<LocalStore> {
  remote = new LocalStore({
    space: 'REMOTEFEN234567AB',
    schema: observationSchema,
    displayName: 'Orla Mist',
  });
  await remote.ready();
  return remote;
}

function pullFromRemote(r: LocalStore): void {
  const update = Y.encodeStateAsUpdate(r.doc, Y.encodeStateVector(ctx!.store.doc));
  act(() => {
    Y.applyUpdate(ctx!.store.doc, update, 'remote');
  });
}

beforeEach(() => {
  (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange = IDBKeyRange;
  (globalThis as { indexedDB?: unknown }).indexedDB = new IDBFactory();
  window.location.hash = '';
  ctx = null;
  remote = null;
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('no network'))));
});

afterEach(async () => {
  cleanup();
  if (remote !== null) await remote.close();
  vi.unstubAllGlobals();
  window.location.hash = '';
});

describe('ObservationDetailScreen', () => {
  it('shows a focusable heading with the title and a back button', async () => {
    await mount('#/');
    const id = addLocal({ title: TITLE, category: 'wildlife' });
    openDetail(id);
    const heading = await screen.findByRole('heading', {
      level: 2,
      name: `Observation details: ${TITLE}`,
    });
    expect(heading).toHaveAttribute('tabindex', '-1');
    fireEvent.click(screen.getByRole('button', { name: 'Back to observations' }));
    expect(window.location.hash).toBe('#/');
  });

  it('records exactly one history entry, for notes, when only notes changes', async () => {
    await mount('#/');
    const id = addLocal({ title: TITLE, category: 'wildlife', notes: 'Two birds', count: 2 });
    openDetail(id);
    await screen.findByRole('heading', { level: 2, name: `Observation details: ${TITLE}` });
    const before = ctx!.store.getHistory('observations', id);
    const valuesBefore = { ...ctx!.store.get('observations', id)!.values };

    fireEvent.change(screen.getByLabelText(/^Notes/), { target: { value: 'Three birds' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    const after = ctx!.store.getHistory('observations', id);
    expect(after.length).toBe(before.length + 1);
    expect(after.filter((e) => e.field === 'notes' && e.newValue === 'Three birds')).toHaveLength(1);
    expect(after.filter((e) => e.field !== 'notes')).toHaveLength(
      before.filter((e) => e.field !== 'notes').length,
    );
    const values = ctx!.store.get('observations', id)!.values;
    expect(values['notes']).toBe('Three birds');
    for (const [field, value] of Object.entries(valuesBefore)) {
      if (field === 'notes') continue;
      expect(values[field]).toEqual(value);
    }
  });

  it('shows a message and no form for an unknown id', async () => {
    await mount('#/observation/nope');
    expect(
      screen.getByRole('heading', { level: 2, name: 'Observation details' }),
    ).toBeInTheDocument();
    expect(screen.getByText(MISSING)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to observations' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Title/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('replaces the message with the form and history when the observation arrives', async () => {
    const r = await makeRemote();
    const rec = r.create('observations', { title: TITLE, category: 'water' });
    if ('kind' in rec) throw new Error(rec.message);
    await mount(`#/observation/${encodeURIComponent(rec.id)}`);
    expect(screen.getByText(MISSING)).toBeInTheDocument();

    pullFromRemote(r);

    expect(screen.queryByText(MISSING)).toBeNull();
    expect(screen.getByLabelText(/^Title/)).toHaveValue(TITLE);
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Restore' }).length).toBeGreaterThan(0);
    expect(
      screen.getByRole('heading', { level: 2, name: `Observation details: ${TITLE}` }),
    ).toBeInTheDocument();
  });

  it('shows a remote update to an unedited field and keeps a field the volunteer edited', async () => {
    const r = await makeRemote();
    await mount('#/');
    const id = addLocal({ title: TITLE, category: 'wildlife', notes: 'Two birds' });
    Y.applyUpdate(r.doc, Y.encodeStateAsUpdate(ctx!.store.doc));
    openDetail(id);
    await screen.findByRole('heading', { level: 2, name: `Observation details: ${TITLE}` });

    fireEvent.change(screen.getByLabelText(/^Notes/), { target: { value: 'Edited here' } });
    r.update('observations', id, { count: 7, notes: 'Edited there' });
    pullFromRemote(r);

    expect(screen.getByLabelText(/^Count/)).toHaveValue(7);
    expect(screen.getByLabelText(/^Notes/)).toHaveValue('Edited here');
  });

  it('restores an earlier value as a new edit and the form shows it', async () => {
    await mount('#/');
    const id = addLocal({ title: TITLE, category: 'wildlife', notes: 'Two birds' });
    act(() => {
      ctx!.store.update('observations', id, { notes: 'Three birds' });
    });
    act(() => {
      ctx!.store.update('observations', id, { notes: 'Four birds' });
    });
    openDetail(id);
    await screen.findByRole('heading', { level: 2, name: `Observation details: ${TITLE}` });
    expect(screen.getByLabelText(/^Notes/)).toHaveValue('Four birds');
    const before = ctx!.store.getHistory('observations', id).length;

    // The list is newest first, so entry `index` has the button at `length - 1 - index`.
    const entries = ctx!.store.getHistory('observations', id);
    const index = entries.findIndex((e) => e.field === 'notes' && e.newValue === 'Three birds');
    expect(index).toBeGreaterThanOrEqual(0);
    const buttons = screen.getAllByRole('button', { name: 'Restore' });
    expect(buttons).toHaveLength(entries.length);
    fireEvent.click(buttons[entries.length - 1 - index]!);

    expect(ctx!.store.getHistory('observations', id).length).toBe(before + 1);
    expect(screen.getByLabelText(/^Notes/)).toHaveValue('Three birds');
  });

  it('shows merged field labels and the merged badge in the history', async () => {
    const r = await makeRemote();
    await mount('#/');
    const id = addLocal({ title: TITLE, category: 'wildlife', notes: 'Two birds' });
    Y.applyUpdate(r.doc, Y.encodeStateAsUpdate(ctx!.store.doc));
    act(() => {
      ctx!.store.update('observations', id, { notes: 'Edited here' });
    });
    r.update('observations', id, { notes: 'Edited there' });
    openDetail(id);
    await screen.findByRole('heading', { level: 2, name: `Observation details: ${TITLE}` });
    pullFromRemote(r);

    expect(screen.getByText('Merged fields: Notes')).toBeInTheDocument();
    expect(screen.getAllByText('merged').length).toBeGreaterThan(0);
  });

  it('offers no delete control', async () => {
    await mount('#/');
    const id = addLocal({ title: TITLE, category: 'wildlife' });
    openDetail(id);
    await screen.findByRole('heading', { level: 2, name: `Observation details: ${TITLE}` });
    expect(screen.queryByRole('button', { name: /delete|remove/i })).toBeNull();
  });
});
