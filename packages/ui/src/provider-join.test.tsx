/**
 * Provider integration: the default join fallback (Req 3.2, 3.3, 12.8).
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SpaceManager } from '@lantern-kit/core';

import { LanternProvider, useLantern, type LanternContextValue } from './provider.js';
import { SPACE_CODE, freshIndexedDb, memoryStorage, schema } from './test/env.js';

let captured: LanternContextValue | null = null;

function Probe(): JSX.Element {
  captured = useLantern();
  return <p>Whispering Fen Shelter ready</p>;
}

beforeEach(() => {
  freshIndexedDb();
  captured = null;
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('no network'))));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('LanternProvider default joinFallback', () => {
  it('renders JoinSpace with no space, then children after joining; updatedBy is the display name', async () => {
    const manager = new SpaceManager({ storage: memoryStorage() });
    render(
      <LanternProvider schema={schema} serverUrl="http://sync.invalid" spaceManager={manager}>
        <Probe />
      </LanternProvider>,
    );
    expect(screen.queryByText(/ready/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Join with a code' }));
    fireEvent.change(screen.getByLabelText('Space code'), { target: { value: SPACE_CODE } });
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Mirabel Wisp' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join space' }));

    expect(await screen.findByText('Whispering Fen Shelter ready')).toBeInTheDocument();
    const rec = captured!.store.create('guests', { guestName: 'Orla Mist' });
    expect('kind' in rec).toBe(false);
    if ('kind' in rec) return;
    expect(rec.updatedBy).toBe('Mirabel Wisp');
  });
});
