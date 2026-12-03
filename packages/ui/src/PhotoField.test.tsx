/** PhotoField tests (Req 9.1, 9.2, 9.8, 9.10). Injected encoder; no canvas. */
import { useState } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PHOTO_MAX_BYTES } from '@lantern-kit/core';
import { afterEach, describe, expect, it } from 'vitest';

import type { PhotoEncoder } from './compress-photo.js';
import { PhotoField } from './PhotoField.js';

const b64 = (bytes: number): string => 'A'.repeat(Math.ceil(bytes / 3) * 4);
const small = `data:image/jpeg;base64,${b64(1000)}`;
const old = `data:image/jpeg;base64,${b64(300)}`;
const huge = `data:image/jpeg;base64,${b64(PHOTO_MAX_BYTES * 2)}`;

function Harness(props: { encoder: PhotoEncoder; initial?: string }): JSX.Element {
  const [value, setValue] = useState(props.initial ?? '');
  return <PhotoField label="Lantern photo" value={value} onChange={setValue} encoder={props.encoder} />;
}

const file = new File(['x'], 'lantern.jpg', { type: 'image/jpeg' });

afterEach(cleanup);

describe('PhotoField', () => {
  it('has a labelled image input offering the camera', () => {
    render(<Harness encoder={async () => small} />);
    const input = screen.getByLabelText('Lantern photo');
    expect(input).toHaveAttribute('type', 'file');
    expect(input).toHaveAttribute('accept', 'image/*');
    expect(input).toHaveAttribute('capture', 'environment');
  });

  it('shows a preview with alt text built from the label', async () => {
    render(<Harness encoder={async () => small} />);
    await userEvent.setup().upload(screen.getByLabelText('Lantern photo'), file);
    const img = await screen.findByRole('img', { name: 'Photo for Lantern photo' });
    expect(img).toHaveAttribute('src', small);
  });

  it('shows an alert for photo-too-large and keeps the old value', async () => {
    render(<Harness encoder={async () => huge} initial={old} />);
    await userEvent.setup().upload(screen.getByLabelText('Lantern photo'), file);
    expect(await screen.findByRole('alert')).toHaveTextContent(/too large/i);
    expect(screen.getByRole('img')).toHaveAttribute('src', old);
  });

  it('shows an alert for photo-encode-failed and keeps the old value', async () => {
    const encoder: PhotoEncoder = async () => {
      throw new Error('bad image');
    };
    render(<Harness encoder={encoder} initial={old} />);
    await userEvent.setup().upload(screen.getByLabelText('Lantern photo'), file);
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be read/i);
    expect(screen.getByRole('img')).toHaveAttribute('src', old);
  });

  it('removes the photo with "Remove photo"', async () => {
    render(<Harness encoder={async () => small} initial={old} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Remove photo' }));
    await waitFor(() => expect(screen.queryByRole('img')).toBeNull());
    expect(screen.queryByRole('button', { name: 'Remove photo' })).toBeNull();
  });

  it('has no Remove photo button while empty', () => {
    render(<Harness encoder={async () => small} />);
    expect(screen.queryByRole('button', { name: 'Remove photo' })).toBeNull();
  });
});
