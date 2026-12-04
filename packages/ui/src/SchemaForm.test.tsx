/**
 * SchemaForm tests (Req 7.1-7.10, 3.15, 13.10). Real LocalStore over
 * fake-indexeddb; a second LocalStore plays the remote device. Fictional data.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { LocalStore, type RecordData } from '@lantern-kit/core';

import { SchemaForm, type SchemaFormProps } from './SchemaForm.js';
import { LanternProvider, useLantern, type LanternContextValue } from './provider.js';
import { freshIndexedDb, joinedManager } from './test/env.js';

const formSchema = {
  collections: [
    {
      name: 'visits',
      fields: [
        { name: 'visitor', type: 'text', label: 'Visitor', required: true },
        { name: 'notes', type: 'longtext', label: 'Notes', required: false },
        { name: 'lamps', type: 'number', label: 'Lamps', required: false },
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
        { name: 'checkedIn', type: 'boolean', label: 'Checked in', required: false },
        { name: 'visitDate', type: 'date', label: 'Visit date', required: false },
        { name: 'where', type: 'geo', label: 'Where', required: false },
        { name: 'snapshot', type: 'photo', label: 'Snapshot', required: false },
        { name: 'ward', type: 'select', label: 'Ward', required: true, options: ['north', 'south'] },
      ],
    },
  ],
};

let ctx: LanternContextValue | null = null;
let remote: LocalStore | null = null;

function Grab(): null {
  ctx = useLantern();
  return null;
}

async function mount(props: SchemaFormProps, displayName = 'Caspar Spectre') {
  render(
    <LanternProvider
      schema={formSchema}
      serverUrl="http://sync.invalid"
      spaceManager={joinedManager(displayName)}
      initialAirplaneMode
    >
      <Grab />
      <SchemaForm {...props} />
    </LanternProvider>,
  );
  await screen.findByRole('button', { name: 'Save' });
}

async function openRemote(): Promise<LocalStore> {
  remote = new LocalStore({
    space: 'REMOTEFEN234567AB',
    schema: formSchema,
    displayName: 'Orla Mist',
  });
  await remote.ready();
  return remote;
}

/** Sends everything the local store lacks from the remote device. */
function pull(): void {
  const update = Y.encodeStateAsUpdate(remote!.doc, Y.encodeStateVector(ctx!.store.doc));
  act(() => {
    Y.applyUpdate(ctx!.store.doc, update);
  });
}

function created(r: RecordData | { kind: string }): RecordData {
  if ('kind' in r) throw new Error(`write rejected: ${r.kind}`);
  return r;
}

const visitor = (): HTMLInputElement => screen.getByLabelText(/^Visitor/);
const lamps = (): HTMLInputElement => screen.getByLabelText(/^Lamps/);
const save = (): HTMLElement => screen.getByRole('button', { name: 'Save' });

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

describe('SchemaForm rendering', () => {
  it('renders one labelled control per field type', async () => {
    await mount({ collection: 'visits' });
    expect(visitor()).toHaveAttribute('type', 'text');
    expect(screen.getByLabelText(/^Notes/).tagName).toBe('TEXTAREA');
    expect(lamps()).toHaveAttribute('type', 'number');
    expect(screen.getByLabelText(/^Cot/).tagName).toBe('SELECT');
    const needs = screen.getByRole('group', { name: /^Needs/ });
    expect(within(needs).getAllByRole('checkbox')).toHaveLength(3);
    expect(screen.getByRole('checkbox', { name: /^Checked in/ })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Visit date/)).toHaveAttribute('type', 'date');
    const where = screen.getByRole('group', { name: /^Where/ });
    expect(within(where).getByRole('button', { name: 'Use my location' })).toBeInTheDocument();
    expect(within(where).getByLabelText('Latitude')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Snapshot/)).toHaveAttribute('type', 'file');
  });

  it('marks required fields with visible text and aria-required', async () => {
    await mount({ collection: 'visits' });
    expect(screen.getAllByText('required')).toHaveLength(2);
    expect(visitor()).toHaveAttribute('aria-required', 'true');
    expect(screen.getByLabelText(/^Ward/)).toHaveAttribute('aria-required', 'true');
    expect(lamps()).not.toHaveAttribute('aria-required');
  });
});

describe('SchemaForm create mode', () => {
  it('saves through store.create, calls onSaved, and clears the form', async () => {
    const onSaved = vi.fn();
    await mount({ collection: 'visits', onSaved });
    fireEvent.change(visitor(), { target: { value: 'Orla Mist' } });
    fireEvent.change(screen.getByLabelText(/^Ward/), { target: { value: 'north' } });
    fireEvent.change(lamps(), { target: { value: '3' } });
    fireEvent.click(save());

    const rows = ctx!.store.list('visits');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.values['visitor']).toBe('Orla Mist');
    expect(rows[0]!.values['lamps']).toBe(3);
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: rows[0]!.id }));
    expect(visitor()).toHaveValue('');
    expect(lamps()).toHaveValue(null);
  });

  it('records the joined display name as updatedBy', async () => {
    await mount({ collection: 'visits' }, 'Orla Mist');
    fireEvent.change(visitor(), { target: { value: 'Caspar Spectre' } });
    fireEvent.change(screen.getByLabelText(/^Ward/), { target: { value: 'south' } });
    fireEvent.click(save());
    const rows = ctx!.store.list('visits');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.updatedBy).toBe('Orla Mist');
  });
});

describe('SchemaForm update mode', () => {
  /** Creates a record on the remote device, mounts the form on it, and pulls it in. */
  async function mountOnRemoteRecord(props: Partial<SchemaFormProps> = {}): Promise<RecordData> {
    const r = await openRemote();
    const rec = created(
      r.create('visits', {
        visitor: 'Orla Mist',
        ward: 'north',
        lamps: 1,
        visitDate: '2031-10-31T12:34:56.789Z',
      }),
    );
    await mount({ collection: 'visits', recordId: rec.id, ...props });
    pull();
    await waitFor(() => expect(visitor()).toHaveValue('Orla Mist'));
    return rec;
  }

  it('fills the controls and sends only changed fields', async () => {
    const rec = await mountOnRemoteRecord();
    expect(screen.getByLabelText(/^Visit date/)).toHaveValue('2031-10-31');

    const before = ctx!.store.getHistory('visits', rec.id).length;
    fireEvent.change(lamps(), { target: { value: '4' } });
    fireEvent.click(save());

    const after = ctx!.store.getHistory('visits', rec.id);
    expect(after.length - before).toBe(1);
    expect(after[after.length - 1]!.field).toBe('lamps');
    const stored = ctx!.store.get('visits', rec.id)!;
    expect(stored.values['lamps']).toBe(4);
    expect(stored.values['visitDate']).toBe('2031-10-31T12:34:56.789Z');
  });

  it('shows a form-level alert when the record no longer exists', async () => {
    const onSaved = vi.fn();
    const rec = await mountOnRemoteRecord({ onSaved });
    // Remove the record outright (a tombstone would still be updatable).
    act(() => {
      ctx!.store.doc.getMap('collection:visits').delete(rec.id);
    });
    fireEvent.change(lamps(), { target: { value: '9' } });
    fireEvent.click(save());
    expect(screen.getByRole('alert')).toHaveTextContent(/could not be found/i);
    expect(onSaved).not.toHaveBeenCalled();
  });
});

describe('SchemaForm errors', () => {
  it('places a SchemaWriteError next to the field, linked, and keeps input', async () => {
    await mount({ collection: 'visits' });
    fireEvent.change(lamps(), { target: { value: '3' } });
    fireEvent.click(save());

    const input = visitor();
    const describedBy = input.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    const message = document.getElementById(describedBy!);
    expect(message).not.toBeNull();
    expect(message!.textContent?.length).toBeGreaterThan(0);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(lamps()).toHaveValue(3);
    expect(ctx!.store.list('visits')).toHaveLength(0);
  });

  it('clears a field error when that field is edited', async () => {
    await mount({ collection: 'visits' });
    fireEvent.click(save());
    expect(visitor()).toHaveAttribute('aria-describedby');
    fireEvent.change(visitor(), { target: { value: 'Orla Mist' } });
    expect(visitor()).not.toHaveAttribute('aria-describedby');
    expect(visitor()).not.toHaveAttribute('aria-invalid');
  });

  it('shows a plain-language alert and keeps the entries when the write throws', async () => {
    const onSaved = vi.fn();
    await mount({ collection: 'visits', onSaved });
    vi.spyOn(ctx!.store, 'create').mockImplementation(() => {
      throw new TypeError('crypto.randomUUID is not a function');
    });
    fireEvent.change(visitor(), { target: { value: 'Orla Mist' } });
    fireEvent.change(screen.getByLabelText(/^Ward/), { target: { value: 'north' } });
    fireEvent.click(save());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/nothing was saved/i);
    expect(alert).not.toHaveTextContent('randomUUID');
    expect(onSaved).not.toHaveBeenCalled();
    expect(visitor()).toHaveValue('Orla Mist');
  });
  it('moves focus to the errored field after a failed save', async () => {
    await mount({ collection: 'visits' });
    fireEvent.change(visitor(), { target: { value: 'Orla Mist' } });
    fireEvent.click(save());
    // visitor is fine; the required ward is the first errored field.
    expect(screen.getByLabelText(/^Ward/)).toHaveFocus();
    fireEvent.change(visitor(), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText(/^Ward/), { target: { value: 'north' } });
    fireEvent.click(save());
    expect(visitor()).toHaveFocus();
  });
});

describe('SchemaForm remote changes', () => {
  it('fills the form when the record arrives after mount and enables Save', async () => {
    const r = await openRemote();
    const rec = created(r.create('visits', { visitor: 'Orla Mist', ward: 'south', lamps: 2 }));
    await mount({ collection: 'visits', recordId: rec.id });
    expect(save()).toBeDisabled();
    expect(visitor()).toHaveValue('');

    pull();
    await waitFor(() => expect(visitor()).toHaveValue('Orla Mist'));
    expect(lamps()).toHaveValue(2);
    expect(save()).toBeEnabled();
  });

  it('applies remote edits to untouched fields and never overwrites edited ones', async () => {
    const r = await openRemote();
    const rec = created(r.create('visits', { visitor: 'Orla Mist', ward: 'south', lamps: 2 }));
    await mount({ collection: 'visits', recordId: rec.id });
    pull();
    await waitFor(() => expect(visitor()).toHaveValue('Orla Mist'));

    fireEvent.change(visitor(), { target: { value: 'Edited Locally' } });

    // Remote edit of a different field is applied.
    r.update('visits', rec.id, { lamps: 5 });
    pull();
    await waitFor(() => expect(lamps()).toHaveValue(5));
    expect(visitor()).toHaveValue('Edited Locally');

    // Remote edit of the edited field does not overwrite the user's text.
    r.update('visits', rec.id, { visitor: 'Remote Name' });
    pull();
    await waitFor(() =>
      expect(ctx!.store.get('visits', rec.id)!.values['visitor']).toBe('Remote Name'),
    );
    expect(visitor()).toHaveValue('Edited Locally');

    // Saving sends only the edited field; the remote lamps value is kept.
    fireEvent.click(save());
    const stored = ctx!.store.get('visits', rec.id)!;
    expect(stored.values['visitor']).toBe('Edited Locally');
    expect(stored.values['lamps']).toBe(5);

    // After a successful save the field is no longer dirty.
    Y.applyUpdate(r.doc, Y.encodeStateAsUpdate(ctx!.store.doc, Y.encodeStateVector(r.doc)));
    r.update('visits', rec.id, { visitor: 'Remote Again' });
    pull();
    await waitFor(() => expect(visitor()).toHaveValue('Remote Again'));
  });
});
