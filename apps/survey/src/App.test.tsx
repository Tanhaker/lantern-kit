/**
 * SurveyApp shell tests (Req 3.1-3.8, 4.1, 4.7-4.9, 4.12, 4.13).
 * Real LocalStore over fake-indexeddb; fictional data only.
 */
import 'fake-indexeddb/auto';

import { useEffect } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SpaceManager, type SpaceStorage } from '@lantern-kit/core';
import { LanternProvider, useLantern, type LanternContextValue } from '@lantern-kit/ui';

import { SurveyApp, SurveyShellAndRoutes } from './App.js';
import { observationSchema } from './lantern.schema.js';

const CODE = 'WHISPERFEN234567A';
const NAME = 'Caspar Spectre';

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

describe('SurveyApp', () => {
  it('shows only JoinSpace when no space exists', () => {
    const manager = new SpaceManager({ storage: memoryStorage() });
    const { container } = render(<SurveyApp spaceManager={manager} />);
    expect(container.querySelector('header')).toBeNull();
    expect(container.querySelector('main')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Lantern Survey' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Choose a space' })).toBeInTheDocument();
  });

  it('renders header with title, grouped code and volunteer line, plus main', async () => {
    const { container } = render(<SurveyApp spaceManager={joinedManager()} />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Lantern Survey' })).toBeInTheDocument();
    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(screen.getByRole('main')).toBeInTheDocument();
    const code = screen.getByText('WHIS PERF EN23 4567 A');
    expect(code.style.fontFamily).toContain('monospace');
    expect(container.querySelector('header')).toHaveTextContent(`Volunteer: ${NAME}`);
    expect(screen.getByRole('heading', { level: 2, name: 'Observations' })).toBeInTheDocument();
  });

  it('shows the sync status and the airplane toggle in the shell', async () => {
    const { container } = render(<SurveyApp spaceManager={joinedManager()} />);
    await screen.findByRole('heading', { level: 1 });
    const header = container.querySelector('header') as HTMLElement;
    expect(header.querySelector('[role="status"], [aria-live]')).not.toBeNull();
    expect(header.querySelector('button, input[type="checkbox"], [role="switch"]')).not.toBeNull();
  });

  it('stamps records with the volunteer display name as updatedBy', async () => {
    let ctx: LanternContextValue | null = null;
    function Probe(): null {
      const l = useLantern();
      useEffect(() => {
        ctx = l;
      }, [l]);
      return null;
    }
    render(
      <LanternProvider schema={observationSchema} serverUrl="" spaceManager={joinedManager()}>
        <Probe />
        <SurveyShellAndRoutes />
      </LanternProvider>,
    );
    await screen.findByRole('heading', { level: 1 });
    const captured = ctx as LanternContextValue | null;
    expect(captured).not.toBeNull();
    const rec = captured!.store.create('observations', { title: 'Heron by the pond', category: 'wildlife' });
    if ('kind' in rec) throw new Error(rec.message);
    expect(rec.updatedBy).toBe(NAME);
  });

  it('does not move focus on first render of a deep link, but does on route change', async () => {
    window.location.hash = '#/new';
    render(<SurveyApp spaceManager={joinedManager()} />);
    const heading = await screen.findByRole('heading', { level: 2, name: 'New observation' });
    expect(heading).toHaveAttribute('tabindex', '-1');
    expect(heading).not.toHaveFocus();

    act(() => {
      window.location.hash = '#/observation/abc';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Observation details' }),
    ).toHaveFocus();
  });
});
