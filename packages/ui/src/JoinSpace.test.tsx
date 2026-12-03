/**
 * JoinSpace tests (Req 12.1-12.9). Real SpaceManager over in-memory storage,
 * injected clipboard, fictional data.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SpaceManager, type SpaceInfo } from '@lantern-kit/core';

import { JoinSpace } from './JoinSpace.js';
import { memoryStorage } from './test/env.js';

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(() => Promise.reject(new TypeError('no network')));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function setup(clipboard?: (t: string) => Promise<void>) {
  const manager = new SpaceManager({ storage: memoryStorage() });
  const onJoined = vi.fn<(s: SpaceInfo) => void>();
  render(<JoinSpace spaceManager={manager} onJoined={onJoined} clipboard={clipboard} />);
  return { manager, onJoined };
}

function createdCode(): string {
  fireEvent.click(screen.getByRole('button', { name: 'Create a new space' }));
  return (screen.getByLabelText('Your new space code') as HTMLInputElement).value;
}

describe('JoinSpace', () => {
  it('offers both actions', () => {
    setup();
    expect(screen.getByRole('button', { name: 'Create a new space' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Join with a code' })).toBeInTheDocument();
  });

  it('create shows a valid 16-character code and a labelled display name', () => {
    setup();
    const code = createdCode();
    expect(code).toMatch(/^[A-Z2-7]{16}$/);
    expect(screen.getByLabelText('Display name')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy code' })).toBeInTheDocument();
  });

  it('copy success shows "Copied" and writes the code', async () => {
    const clipboard = vi.fn(() => Promise.resolve());
    setup(clipboard);
    const code = createdCode();
    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));
    expect(await screen.findByText('Copied')).toBeInTheDocument();
    expect(clipboard).toHaveBeenCalledWith(code);
  });

  it('copy failure shows the manual-copy alert and keeps the code selectable', async () => {
    setup(() => Promise.reject(new Error('denied')));
    const code = createdCode();
    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/copy it manually/i);
    expect((screen.getByLabelText('Your new space code') as HTMLInputElement).value).toBe(code);
    expect(screen.queryByText('Copied')).toBeNull();
  });

  it('create then submit joins the generated code with the display name', () => {
    const { manager, onJoined } = setup();
    const code = createdCode();
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Caspar Spectre' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start this space' }));
    expect(onJoined).toHaveBeenCalledTimes(1);
    expect(manager.current()).toMatchObject({ code, displayName: 'Caspar Spectre' });
  });

  it('join trims and upper-cases the code, then calls onJoined', () => {
    const { manager, onJoined } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Join with a code' }));
    fireEvent.change(screen.getByLabelText('Space code'), {
      target: { value: '  whisperfen234567a  ' },
    });
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Mirabel Wisp' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join space' }));
    expect(onJoined).toHaveBeenCalledTimes(1);
    expect(onJoined.mock.calls[0]?.[0]).toMatchObject({
      code: 'WHISPERFEN234567A',
      displayName: 'Mirabel Wisp',
    });
    expect(manager.current()?.code).toBe('WHISPERFEN234567A');
  });

  it('shows a code error next to the code input with aria-describedby', () => {
    const { onJoined } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Join with a code' }));
    fireEvent.change(screen.getByLabelText('Space code'), { target: { value: 'short' } });
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Mirabel Wisp' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join space' }));
    const input = screen.getByLabelText('Space code');
    const errId = input.getAttribute('aria-describedby');
    expect(errId).toBeTruthy();
    expect(document.getElementById(errId as string)).toHaveTextContent(/at least 10 characters/);
    expect(screen.getByLabelText('Display name')).not.toHaveAttribute('aria-describedby');
    expect(onJoined).not.toHaveBeenCalled();
  });

  it('shows a display-name error next to the display name input', () => {
    const { onJoined } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Join with a code' }));
    fireEvent.change(screen.getByLabelText('Space code'), {
      target: { value: 'WHISPERFEN234567A' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Join space' }));
    const input = screen.getByLabelText('Display name');
    const errId = input.getAttribute('aria-describedby');
    expect(errId).toBeTruthy();
    expect(document.getElementById(errId as string)).toHaveTextContent(/must not be empty/);
    expect(screen.getByLabelText('Space code')).not.toHaveAttribute('aria-describedby');
    expect(onJoined).not.toHaveBeenCalled();
  });

  it('makes no network request', async () => {
    setup(() => Promise.resolve());
    createdCode();
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Caspar Spectre' } });
    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));
    await waitFor(() => expect(screen.getByText('Copied')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Start this space' }));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
