/**
 * Create flow with a never-resolving fetch (Req 6.1-6.10, 4.10, 11.4, 11.5).
 * Real LocalStore over fake-indexeddb; injected position source and photo
 * encoder. Fictional data only.
 */
import 'fake-indexeddb/auto';

import { useEffect } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PHOTO_MAX_BYTES,
  SpaceManager,
  photoByteLength,
  type SpaceStorage,
} from '@lantern-kit/core';
import {
  LanternProvider,
  useLantern,
  type GetPosition,
  type LanternContextValue,
  type PhotoEncoder,
} from '@lantern-kit/ui';

import { SurveyShellAndRoutes } from './App.js';
import { observationSchema } from './lantern.schema.js';

const CODE = 'WHISPERFEN234567A';
const NAME = 'Sedge Volunteer';
const TITLE = 'Heron at the reeds';
// Tiny fictional JPEG payload.
const SMALL_JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';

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
  const r = m.join(CODE, NAME);
  if ('kind' in r) throw new Error(`join failed: ${r.message}`);
  return m;
}

let ctx: LanternContextValue | null = null;
let fetchCompleted = 0;

function Grab(): null {
  const l = useLantern();
  useEffect(() => {
    ctx = l;
  }, [l]);
  return null;
}

const okPosition: GetPosition = (onSuccess) => {
  onSuccess({ coords: { latitude: 12.5, longitude: -45.25 } });
};
const failingPosition: GetPosition = (_onSuccess, onError) => {
  onError(new Error('denied'));
};
const okEncoder: PhotoEncoder = () => Promise.resolve(SMALL_JPEG);
const failingEncoder: PhotoEncoder = () => Promise.reject(new Error('cannot encode'));

async function mount(getPosition: GetPosition, encoder: PhotoEncoder): Promise<void> {
  render(
    <LanternProvider schema={observationSchema} serverUrl="" spaceManager={joinedManager()}>
      <Grab />
      <SurveyShellAndRoutes getPosition={getPosition} encoder={encoder} />
    </LanternProvider>,
  );
  await screen.findByRole('heading', { level: 2, name: 'New observation' });
}

function fieldWrapper(name: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(`[data-field="${name}"]`);
  if (el === null) throw new Error(`no field ${name}`);
  return el;
}

beforeEach(() => {
  (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange = IDBKeyRange;
  (globalThis as { indexedDB?: unknown }).indexedDB = new IDBFactory();
  window.location.hash = '#/new';
  ctx = null;
  fetchCompleted = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      new Promise<Response>(() => {
        // never resolves or rejects
      }).finally(() => {
        fetchCompleted += 1;
      }),
    ),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = '';
});

describe('create flow', () => {
  it('renders one labelled control per field, with required marks on Title and Category', async () => {
    await mount(okPosition, okEncoder);
    expect(screen.getByRole('heading', { level: 2, name: 'New observation' })).toHaveAttribute(
      'tabindex',
      '-1',
    );
    expect(screen.getByRole('button', { name: 'Back to observations' })).toBeInTheDocument();

    const title = screen.getByLabelText(/^Title/);
    expect(title).toBeRequired();
    expect(fieldWrapper('title')).toHaveTextContent('required');
    const category = screen.getByLabelText(/^Category/);
    expect(category).toBeRequired();
    expect(fieldWrapper('category')).toHaveTextContent('required');
    expect(screen.getByLabelText(/^Notes/)).toBeInTheDocument();
    expect(screen.getByRole('group', { name: /^Location/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Use my location' })).toBeInTheDocument();
    expect(screen.getByLabelText('Latitude')).toBeInTheDocument();
    expect(screen.getByLabelText('Longitude')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Photo/)).toHaveAttribute('type', 'file');
    expect(screen.getByLabelText(/^Observed on/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Count/)).toBeInTheDocument();
    expect(fieldWrapper('notes')).not.toHaveTextContent('required');
  });

  it('saves an observation with location and photo, then returns to the list', async () => {
    await mount(okPosition, okEncoder);
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: TITLE } });
    fireEvent.change(screen.getByLabelText(/^Category/), { target: { value: 'wildlife' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));
    await waitFor(() => expect(screen.getByLabelText('Latitude')).toHaveValue(12.5));
    expect(screen.getByLabelText('Longitude')).toHaveValue(-45.25);

    const file = new File(['fictional-image-bytes'], 'heron.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByLabelText(/^Photo/), { target: { files: [file] } });
    await screen.findByRole('img', { name: /Photo for Photo/ });

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    const heading = await screen.findByRole('heading', { level: 2, name: 'Observations' });
    expect(window.location.hash).toBe('#/');
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.getByRole('button', { name: new RegExp(TITLE) })).toBeInTheDocument();

    const stored = ctx!.store.list('observations');
    expect(stored).toHaveLength(1);
    const values = stored[0]!.values;
    expect(values['title']).toBe(TITLE);
    expect(values['category']).toBe('wildlife');
    expect(values['location']).toEqual({ lat: 12.5, lng: -45.25 });
    const photo = values['photo'];
    expect(typeof photo).toBe('string');
    const bytes = photoByteLength(photo as string);
    expect(bytes).not.toBeNull();
    expect(bytes!).toBeLessThanOrEqual(PHOTO_MAX_BYTES);

    expect(fetchCompleted).toBe(0);
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows field errors next to Title and Category and keeps entered values', async () => {
    await mount(okPosition, okEncoder);
    fireEvent.change(screen.getByLabelText(/^Notes/), { target: { value: 'Two birds' } });

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const titleError = await within(fieldWrapper('title')).findByText(/\S/, {
      selector: 'p.lk-field__error',
    });
    expect(titleError).toBeInTheDocument();
    expect(screen.getByLabelText(/^Title/)).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText(/^Notes/)).toHaveValue('Two birds');

    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: TITLE } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await within(fieldWrapper('category')).findByText(/\S/, { selector: 'p.lk-field__error' });
    expect(screen.getByLabelText(/^Category/)).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText(/^Title/)).toHaveValue(TITLE);
    expect(screen.getByLabelText(/^Notes/)).toHaveValue('Two birds');
    expect(screen.getByRole('heading', { level: 2, name: 'New observation' })).toBeInTheDocument();
    expect(ctx!.store.list('observations')).toHaveLength(0);
  });

  it('shows the unavailable message when getPosition fails and keeps the inputs editable', async () => {
    await mount(failingPosition, okEncoder);
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Location is unavailable/);

    const lat = screen.getByLabelText('Latitude');
    const lng = screen.getByLabelText('Longitude');
    fireEvent.change(lat, { target: { value: '3.5' } });
    fireEvent.change(lng, { target: { value: '7.25' } });
    expect(lat).toHaveValue(3.5);
    expect(lng).toHaveValue(7.25);
  });

  it('shows the photo error and leaves the value empty when the encoder always fails', async () => {
    await mount(okPosition, failingEncoder);
    const file = new File(['fictional-image-bytes'], 'heron.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByLabelText(/^Photo/), { target: { files: [file] } });

    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be read/);
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove photo' })).toBeNull();
  });
});
