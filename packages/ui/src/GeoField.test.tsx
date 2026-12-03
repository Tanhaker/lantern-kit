/** GeoField tests (Req 8.1-8.5). Injected getPosition; no network. */
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GeoField, type GetPosition } from './GeoField.js';

function Harness(props: { getPosition?: GetPosition }): JSX.Element {
  const [value, setValue] = useState({ lat: '', lng: '' });
  return <GeoField label="Where" value={value} onChange={setValue} {...props} />;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('GeoField', () => {
  it('always shows the button and both labelled inputs', () => {
    render(<Harness getPosition={() => undefined} />);
    expect(screen.getByRole('button', { name: 'Use my location' })).toBeVisible();
    expect(screen.getByLabelText('Latitude')).toBeVisible();
    expect(screen.getByLabelText('Longitude')).toBeVisible();
  });

  it('fills both inputs on success', () => {
    const getPosition: GetPosition = (ok) =>
      ok({ coords: { latitude: 12.5, longitude: -45.25 } });
    render(<Harness getPosition={getPosition} />);
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));
    expect(screen.getByLabelText('Latitude')).toHaveValue(12.5);
    expect(screen.getByLabelText('Longitude')).toHaveValue(-45.25);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows "Finding location" while pending and stays editable', () => {
    let resolve: (() => void) | undefined;
    const getPosition: GetPosition = (ok) => {
      resolve = () => ok({ coords: { latitude: 1, longitude: 2 } });
    };
    render(<Harness getPosition={getPosition} />);
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));
    expect(screen.getByText('Finding location')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Latitude'), { target: { value: '7' } });
    expect(screen.getByLabelText('Latitude')).toHaveValue(7);
    resolve?.();
    return waitFor(() => expect(screen.queryByText('Finding location')).toBeNull());
  });

  it('shows an alert on rejection and keeps manual inputs editable', () => {
    const getPosition: GetPosition = (_ok, fail) => fail(new Error('denied'));
    render(<Harness getPosition={getPosition} />);
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/unavailable/i);
    expect(screen.getByRole('alert')).toHaveTextContent(/type/i);
    fireEvent.change(screen.getByLabelText('Longitude'), { target: { value: '3.5' } });
    expect(screen.getByLabelText('Longitude')).toHaveValue(3.5);
  });

  it('treats a rejected promise as unavailable', async () => {
    render(<Harness getPosition={() => Promise.reject(new Error('timeout'))} />);
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/unavailable/i);
  });

  it('shows the alert when navigator.geolocation is missing', () => {
    vi.stubGlobal('navigator', {});
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/unavailable/i);
    fireEvent.change(screen.getByLabelText('Latitude'), { target: { value: '9' } });
    expect(screen.getByLabelText('Latitude')).toHaveValue(9);
  });
});
