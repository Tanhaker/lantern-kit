import { describe, expect, it } from 'vitest';
import { statusLabel, SYNCED_LABEL } from './status-label.js';

describe('statusLabel', () => {
  it('maps the five states', () => {
    expect(statusLabel({ state: 'synced' }, 0)).toEqual({ state: 'synced', text: SYNCED_LABEL });
    expect(statusLabel({ state: 'pending', count: 2 }, 2).state).toBe('pending');
    expect(statusLabel({ state: 'syncing' }, 0).state).toBe('syncing');
    expect(statusLabel({ state: 'offline' }, 0).state).toBe('offline');
    expect(statusLabel({ state: 'error', reason: 'x' }, 0).state).toBe('error');
  });

  it('promotes synced with pending changes to pending', () => {
    const l = statusLabel({ state: 'synced' }, 3);
    expect(l.state).toBe('pending');
    expect(l.text).toContain('3');
    expect(l.text).not.toBe(SYNCED_LABEL);
  });

  it('includes the count in pending text', () => {
    expect(statusLabel({ state: 'pending', count: 5 }, 5).text).toContain('5');
  });

  it('appends the count for offline, syncing and error', () => {
    expect(statusLabel({ state: 'offline' }, 4).text).toContain('4');
    expect(statusLabel({ state: 'syncing' }, 4).text).toContain('4');
    expect(statusLabel({ state: 'error', reason: 'boom' }, 4).text).toContain('4');
  });

  it('includes the error reason', () => {
    expect(statusLabel({ state: 'error', reason: 'Server said no' }, 0).text).toContain('Server said no');
  });

  it('depends only on its arguments (airplane mode is not an input)', () => {
    expect(statusLabel({ state: 'offline' }, 1)).toEqual(statusLabel({ state: 'offline' }, 1));
    expect(statusLabel({ state: 'offline' }, 0).text).not.toBe(SYNCED_LABEL);
  });
});
