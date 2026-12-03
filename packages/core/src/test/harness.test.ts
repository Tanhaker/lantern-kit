/**
 * Example-based unit tests for the multi-replica harness (task 8).
 *
 * Three behaviors the harness promises, proven directly:
 *  1. two replicas exchanging updates converge;
 *  2. duplicate delivery of the same update is a no-op (Idempotence,
 *     Req 4.12 / design Property 7);
 *  3. partition-then-heal converges (a subset of replicas isolated for a
 *     delivery round, later healed).
 *
 * All fixture data is fictional (Req 7.4).
 */

import * as Y from 'yjs';
import { describe, expect, it } from 'vitest';

import {
  HARNESS_COLLECTION,
  TestHarness,
} from './harness.js';

/** Stable JSON of everything a replica can see (records + history + revs). */
function replicaFingerprint(h: TestHarness, i: number): string {
  const store = h.stores[i]!;
  const records = store
    .list(HARNESS_COLLECTION, { includeDeleted: true })
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const payload = records.map((r) => ({
    record: r,
    history: store.getHistory(HARNESS_COLLECTION, r.id),
    revs: h.revsOf(i, r.id),
  }));
  return JSON.stringify(payload);
}

describe('harness: two replicas exchanging updates converge', () => {
  it('converges after create on one, update on the other', async () => {
    const h = await TestHarness.open({ replicas: 2, seed: 11 });

    const created = h.applyOp(0, {
      kind: 'create',
      values: { guestName: 'Percival Wisp', cotLabel: 'fen' },
    });
    expect(created.edits).toHaveLength(2);
    h.deliver(); // 0 -> 1

    // Replica 1 now knows the record and edits it.
    const live = h.liveRecordIds(1);
    expect(live).toHaveLength(1);
    h.applyOp(1, {
      kind: 'update',
      idx: 0,
      field: 'notes',
      value: 'checked in at Whispering Fen Shelter',
    });
    h.deliver(); // 1 -> 0

    h.heal();
    expect(h.convergenceDiffs()).toEqual([]);

    const id = created.recordId!;
    expect(h.stores[0]!.get(HARNESS_COLLECTION, id)?.values.notes).toBe(
      'checked in at Whispering Fen Shelter',
    );
    expect(h.stores[1]!.get(HARNESS_COLLECTION, id)?.values.cotLabel).toBe(
      'fen',
    );

    await h.close();
  });
});

describe('harness: duplicate delivery is a no-op', () => {
  it('applying the same update twice equals applying it once', async () => {
    const h = await TestHarness.open({ replicas: 2, seed: 22 });

    h.applyOp(0, {
      kind: 'create',
      values: { guestName: 'Odette Thistledown', cotLabel: 'hollow' },
    });
    h.applyOp(0, {
      kind: 'update',
      idx: 0,
      field: 'arrivalDelay',
      value: 42,
    });
    const updates = h.takeOutbox(0);
    expect(updates.length).toBeGreaterThan(0);

    // Deliver once.
    for (const u of updates) {
      Y.applyUpdate(h.stores[1]!.doc, u, 'remote');
    }
    const once = replicaFingerprint(h, 1);

    // Deliver the exact same updates again (twice, for good measure).
    for (let pass = 0; pass < 2; pass++) {
      for (const u of updates) {
        Y.applyUpdate(h.stores[1]!.doc, u, 'remote');
      }
    }
    const twice = replicaFingerprint(h, 1);

    expect(twice).toBe(once);

    // And the receiving replica equals the sender's content.
    expect(replicaFingerprint(h, 1)).toBe(replicaFingerprint(h, 0));

    await h.close();
  });
});

describe('harness: partition-then-heal converges', () => {
  it('isolating a replica for a round, then healing, converges all three', async () => {
    const h = await TestHarness.open({ replicas: 3, seed: 33 });

    // Round 1: everyone learns the record.
    const created = h.applyOp(0, {
      kind: 'create',
      values: { guestName: 'Bramble Nightshade', cotLabel: 'ridge' },
    });
    h.deliver();
    h.captureHistory();
    expect(h.liveRecordIds(1)).toHaveLength(1);
    expect(h.liveRecordIds(2)).toHaveLength(1);

    // Round 2: replicas 1 and 2 edit concurrently; replica 0 is isolated
    // from the round's deliveries and edits on its own.
    h.applyOp(1, {
      kind: 'update',
      idx: 0,
      field: 'notes',
      value: 'waiting on the Ridge-of-Lanterns shuttle',
    });
    h.applyOp(2, {
      kind: 'update',
      idx: 0,
      field: 'arrivalDelay',
      value: 15,
    });
    h.applyOp(0, {
      kind: 'update',
      idx: 0,
      field: 'cotLabel',
      value: 'fen',
    });
    h.deliver({ isolated: [0] }); // partition: 0 sends nothing, receives nothing
    h.captureHistory();

    // Heal: everything still queued (including 0's outbox) is delivered.
    h.heal();
    h.captureHistory();

    expect(h.convergenceDiffs()).toEqual([]);
    expect(h.historyGrowOnlyViolations()).toEqual([]);

    // The concurrent edits to different fields all survived the merge.
    const id = created.recordId!;
    const merged = h.stores[0]!.get(HARNESS_COLLECTION, id);
    expect(merged?.values.notes).toBe(
      'waiting on the Ridge-of-Lanterns shuttle',
    );
    expect(merged?.values.arrivalDelay).toBe(15);
    expect(merged?.values.cotLabel).toBe('fen');

    // Tombstoned records keep full history after a partition + heal.
    h.applyOp(2, { kind: 'delete', idx: 0 });
    h.heal();
    h.captureHistory();
    expect(h.convergenceDiffs()).toEqual([]);
    expect(h.historyGrowOnlyViolations()).toEqual([]);
    for (let i = 0; i < 3; i++) {
      expect(h.stores[i]!.get(HARNESS_COLLECTION, id)).toBeNull();
      expect(
        h.stores[i]!.getHistory(HARNESS_COLLECTION, id).length,
      ).toBeGreaterThan(0);
    }

    await h.close();
  });
});

// ---------------------------------------------------------------------------
// Regression: concurrent first-record creation (the layout bug)
// ---------------------------------------------------------------------------

describe('harness: concurrent first record in the same collection', () => {
  it('keeps BOTH records on BOTH replicas when each replica creates the first record before any sync', async () => {
    const h = await TestHarness.open({ replicas: 2, seed: 44 });

    // Minimal counterexample: replica 0 and replica 1 each create their
    // FIRST record of the collection concurrently (no delivery in
    // between), then sync. The old nested-collections layout lost one
    // replica's record to Yjs map conflict resolution; root-level
    // collection maps merge, so both must survive.
    const a = h.applyOp(0, {
      kind: 'create',
      values: { guestName: 'Percival Wisp', cotLabel: 'fen' },
    });
    const b = h.applyOp(1, {
      kind: 'create',
      values: { guestName: 'Odette Thistledown', cotLabel: 'ridge' },
    });
    expect(a.recordId).not.toBeNull();
    expect(b.recordId).not.toBeNull();
    expect(a.recordId).not.toBe(b.recordId);

    h.heal();
    h.captureHistory();

    // Both records exist on both replicas.
    for (let i = 0; i < 2; i++) {
      const live = h.liveRecordIds(i).sort();
      expect(live).toEqual([a.recordId, b.recordId].sort());
      const va = h.stores[i]!.get(HARNESS_COLLECTION, a.recordId!)?.values;
      const vb = h.stores[i]!.get(HARNESS_COLLECTION, b.recordId!)?.values;
      expect(va?.guestName).toBe('Percival Wisp');
      expect(va?.cotLabel).toBe('fen');
      expect(vb?.guestName).toBe('Odette Thistledown');
      expect(vb?.cotLabel).toBe('ridge');
    }

    expect(h.convergenceDiffs()).toEqual([]);
    expect(h.historyGrowOnlyViolations()).toEqual([]);

    await h.close();
  });
});
