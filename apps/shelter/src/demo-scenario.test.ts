/**
 * Demo scenario (Req 14): the "Wren Hollow" story, scripted end to end on two
 * devices that are offline (Airplane_Mode on) the whole time. Fictional data only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SyncClient, type FetchLike, type LocalStore } from '@lantern-kit/core';
import { SYNCED_LABEL, statusLabel } from '@lantern-kit/ui';

import { guestSchema } from './lantern.schema.js';
import { createTwoDevices, type TwoDevices } from './test/two-device-helper.js';

function fail(result: unknown): never {
  throw new Error(`unexpected failure: ${JSON.stringify(result)}`);
}

function bedOf(store: LocalStore, id: string): unknown {
  const rec = store.get('guests', id);
  if (rec === null) throw new Error('record missing');
  return (rec.values as Record<string, unknown>).bed;
}

describe('demo scenario: Wren Hollow', () => {
  let dev: TwoDevices | null = null;

  afterEach(async () => {
    await dev?.close();
    dev = null;
  });

  it('merges offline edits, flags the conflict, restores, and never touches the network', async () => {
    dev = await createTwoDevices({
      schema: guestSchema,
      displayNames: ['Caspar Spectre', 'Mirabel Thorn'],
      seed: 20311031,
    });
    const { a, b } = dev;

    const fetchA = vi.fn<FetchLike>(() => Promise.reject(new Error('no network')));
    const fetchB = vi.fn<FetchLike>(() => Promise.reject(new Error('no network')));
    const mk = (store: LocalStore, fetchImpl: FetchLike): SyncClient =>
      new SyncClient({
        store,
        space: 'SHELTER-TWO-DEVICES',
        serverUrl: 'http://localhost:8787',
        fetchImpl,
        storage: null,
        eventTarget: null,
        isOnline: () => true,
      });
    const clientA = mk(a, fetchA);
    const clientB = mk(b, fetchB);
    clientA.setAirplaneMode(true);
    clientB.setAirplaneMode(true);
    clientA.start();
    clientB.start();

    try {
      // Create on A, then share with B.
      const created = a.create('guests', {
        fullName: 'Wren Hollow',
        householdSize: 4,
        status: 'checked-in',
      });
      if ('kind' in created) fail(created);
      const id = created.id;
      dev.exchange();
      expect(b.get('guests', id)).not.toBeNull();

      const pendingBBefore = clientB.pendingCount;

      // Offline edits: A sets the bed; B adds a need, then sets another bed.
      const ra = a.update('guests', id, { bed: 'B-12' });
      if ('kind' in ra) fail(ra);
      const rb1 = b.update('guests', id, { needs: ['insulin'] });
      if ('kind' in rb1) fail(rb1);
      const rb2 = b.update('guests', id, { bed: 'B-14' });
      if ('kind' in rb2) fail(rb2);

      // B shows two pending changes, honestly.
      expect(clientB.pendingCount - pendingBBefore).toBe(2);
      expect(clientB.pendingCount).toBe(2);
      const label = statusLabel(clientB.status, clientB.pendingCount);
      expect(label.text).toContain('2');
      expect(label.text).not.toBe(SYNCED_LABEL);
      expect(label.state).not.toBe('synced');

      dev.exchange();

      // Both devices converge.
      expect(bedOf(b, id)).toEqual(bedOf(a, id));
      const valuesA = a.get('guests', id)!.values as Record<string, unknown>;
      const valuesB = b.get('guests', id)!.values as Record<string, unknown>;
      expect(valuesA.needs).toContain('insulin');
      expect(valuesB.needs).toContain('insulin');
      expect(valuesA.householdSize).toBe(4);
      expect(valuesB.householdSize).toBe(4);

      for (const store of [a, b]) {
        const bedValues = store
          .getHistory('guests', id)
          .filter((e) => e.field === 'bed')
          .map((e) => e.newValue);
        expect(bedValues).toContain('B-12');
        expect(bedValues).toContain('B-14');
        expect(store.getMergedFields('guests', id)).toContain('bed');
      }

      // Restore the "B-12" entry on A as a new edit.
      const historyA = a.getHistory('guests', id);
      const index = historyA.findIndex(
        (e) => e.field === 'bed' && e.newValue === 'B-12',
      );
      expect(index).toBeGreaterThanOrEqual(0);
      const restored = a.restoreEntry('guests', id, index);
      if ('kind' in restored) fail(restored);
      dev.exchange();

      expect(bedOf(a, id)).toBe('B-12');
      expect(bedOf(b, id)).toBe('B-12');
      expect(a.getMergedFields('guests', id)).not.toContain('bed');
      expect(b.getMergedFields('guests', id)).not.toContain('bed');

      // Nothing ever left the device.
      expect(fetchA).not.toHaveBeenCalled();
      expect(fetchB).not.toHaveBeenCalled();
    } finally {
      clientA.stop();
      clientB.stop();
    }
  });
});
