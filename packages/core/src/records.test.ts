/**
 * Example-based unit tests for record operations (create / update /
 * delete / restore) and the derived merged flag.
 * Covers Req 2.5, 2.6, 2.7, 2.8, 2.9, 3.1, 3.3, 3.4, 3.5, 3.6.
 * (Property-based coverage lives in store/history prop tasks.)
 */

import * as Y from 'yjs';
import { describe, expect, it } from 'vitest';

import { getHistory, type RecordMap } from './history.js';
import {
  createRecord,
  deleteRecord,
  getRecordData,
  getRecordMap,
  restoreEntry,
  updateRecord,
  type WriteContext,
} from './records.js';
import type {
  CollectionSpec,
  HistoryEntry,
  RecordData,
  SchemaWriteError,
} from './types.js';

// ---------------------------------------------------------------------------
// Fixtures (all fictional — Req 7.4)
// ---------------------------------------------------------------------------

const spec: CollectionSpec = {
  name: 'shelterGuests',
  fields: [
    { name: 'guestName', type: 'text', label: 'Guest name', required: true },
    {
      name: 'cotLabel',
      type: 'select',
      label: 'Cot',
      required: false,
      options: ['fen', 'hollow', 'ridge'],
    },
    { name: 'notes', type: 'longtext', label: 'Notes', required: false },
    { name: 'lanternsOut', type: 'boolean', label: 'Lights out', required: false },
  ],
};

const EDITOR_A: WriteContext = { by: 'Moira Boglarka', now: 1_000 };
const EDITOR_B: WriteContext = { by: 'Caspar Spectre', now: 2_000 };

interface Ctx {
  doc: Y.Doc;
  id: string;
}

function setup(values: Record<string, unknown> = {}): Ctx {
  const doc = new Y.Doc();
  const result = createRecord(
    doc,
    spec,
    { guestName: 'Percival Wisp', cotLabel: 'fen', ...values },
    EDITOR_A,
  );
  if ('kind' in result) {
    throw new Error(`createRecord failed: ${JSON.stringify(result)}`);
  }
  return { doc, id: result.id };
}

function isWriteError(
  r: unknown,
): r is SchemaWriteError {
  return (
    typeof r === 'object' && r !== null && (r as { kind?: string }).kind === 'SchemaWriteError'
  );
}

function recordOf(doc: Y.Doc, id: string): RecordMap {
  const rec = getRecordMap(doc, spec.name, id);
  if (rec === null) throw new Error('record missing');
  return rec;
}

function revsOf(rec: RecordMap): Record<string, number> {
  const revs = rec.get('revs');
  if (!(revs instanceof Y.Map)) return {};
  return (revs as Y.Map<unknown>).toJSON() as Record<string, number>;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------------------------------------------------------------------------
// Create (Req 2.6, 2.8, 2.9)
// ---------------------------------------------------------------------------

describe('createRecord', () => {
  it('assigns id, createdAt/createdBy, updatedAt/updatedBy and field values', () => {
    const doc = new Y.Doc();
    const result = createRecord(
      doc,
      spec,
      { guestName: 'Percival Wisp', cotLabel: 'fen' },
      EDITOR_A,
    );
    expect('kind' in result).toBe(false);
    const rec = result as RecordData;

    expect(rec.id).toMatch(UUID_RE); // Req 2.9
    expect(rec.createdAt).toBe(1_000); // Req 2.8
    expect(rec.createdBy).toBe('Moira Boglarka');
    expect(rec.updatedAt).toBe(1_000);
    expect(rec.updatedBy).toBe('Moira Boglarka');
    expect(rec.deleted).toBe(false);
    expect(rec.values.guestName).toBe('Percival Wisp');
    expect(rec.values.cotLabel).toBe('fen');
    expect(rec.collection).toBe('shelterGuests');
  });

  it('logs one history entry per initial field with baseRev 0 and bumps revs to 1 (Req 3.1)', () => {
    const { doc, id } = setup();
    const entries = getHistory(recordOf(doc, id));
    expect(entries).toHaveLength(2);
    expect(entries.map((e) => e.field).sort()).toEqual(['cotLabel', 'guestName']);
    for (const e of entries) {
      expect(e.oldValue).toBeNull();
      expect(e.baseRev).toBe(0);
      expect(e.by).toBe('Moira Boglarka');
      expect(e.at).toBe(1_000);
    }
    expect(revsOf(recordOf(doc, id))).toEqual({ cotLabel: 1, guestName: 1 });
  });

  it('generates pairwise-distinct ids across calls (Req 2.9)', () => {
    const ids = new Set<string>();
    for (let i = 0; i < 25; i++) {
      const { id } = setup();
      ids.add(id);
    }
    expect(ids.size).toBe(25);
  });

  it('rejects an unknown field without mutating the document', () => {
    const doc = new Y.Doc();
    const result = createRecord(
      doc,
      spec,
      { guestName: 'Percival Wisp', phantasm: 'boo' },
      EDITOR_A,
    );
    expect(isWriteError(result)).toBe(true);
    if (isWriteError(result)) {
      expect(result.field).toBe('phantasm');
      expect(result.constraint).toBe('unknown-field');
    }
    const coll = doc.getMap(`collection:${spec.name}`) as Y.Map<unknown>;
    expect(coll.size).toBe(0); // nothing written
  });

  it('rejects a missing required field (Req 1.8)', () => {
    const doc = new Y.Doc();
    const result = createRecord(doc, spec, { cotLabel: 'fen' }, EDITOR_A);
    expect(isWriteError(result)).toBe(true);
    if (isWriteError(result)) {
      expect(result.field).toBe('guestName');
      expect(result.constraint).toBe('required');
    }
  });
});

// ---------------------------------------------------------------------------
// Update (Req 2.6, 2.7, 3.1)
// ---------------------------------------------------------------------------

describe('updateRecord', () => {
  it('sets updatedAt/updatedBy and appends history with the old value and pre-increment baseRev', () => {
    const { doc, id } = setup();
    const result = updateRecord(
      doc,
      spec,
      id,
      { cotLabel: 'hollow', notes: 'prefers the far corner' },
      EDITOR_B,
    );
    expect('kind' in result).toBe(false);
    const rec = result as RecordData;

    expect(rec.updatedAt).toBe(2_000); // Req 2.7
    expect(rec.updatedBy).toBe('Caspar Spectre');
    expect(rec.createdAt).toBe(1_000); // untouched
    expect(rec.createdBy).toBe('Moira Boglarka');

    const entries = getHistory(recordOf(doc, id));
    expect(entries).toHaveLength(4);
    const cot = entries.filter((e) => e.field === 'cotLabel');
    expect(cot).toHaveLength(2);
    expect(cot[1]?.oldValue).toBe('fen');
    expect(cot[1]?.newValue).toBe('hollow');
    expect(cot[1]?.baseRev).toBe(1); // pre-increment revision
    expect(cot[1]?.by).toBe('Caspar Spectre');
    expect(revsOf(recordOf(doc, id)).cotLabel).toBe(2);
  });

  it('returns NotFoundError for an unknown record and mutates nothing', () => {
    const { doc } = setup();
    const result = updateRecord(doc, spec, 'no-such-id', { cotLabel: 'ridge' }, EDITOR_B);
    expect(result).toEqual({
      kind: 'NotFoundError',
      collection: 'shelterGuests',
      id: 'no-such-id',
    });
  });

  it('rejects an invalid patch atomically: no field, rev, or history change', () => {
    const { doc, id } = setup();
    const before = getHistory(recordOf(doc, id));
    const result = updateRecord(
      doc,
      spec,
      id,
      { cotLabel: 'zeppelin' }, // not among options (Req 1.6)
      EDITOR_B,
    );
    expect(isWriteError(result)).toBe(true);
    if (isWriteError(result)) {
      expect(result.field).toBe('cotLabel');
      expect(result.constraint).toBe('select-option-unknown');
    }
    const rec = recordOf(doc, id);
    expect(getHistory(rec)).toEqual(before);
    expect(revsOf(rec).cotLabel).toBe(1);
    expect(getRecordData(doc, spec.name, id)?.values.cotLabel).toBe('fen');
    expect(getRecordData(doc, spec.name, id)?.updatedAt).toBe(1_000);
  });
});

// ---------------------------------------------------------------------------
// Delete — tombstone only (Req 2.5, 2.6)
// ---------------------------------------------------------------------------

describe('deleteRecord', () => {
  it('tombstones the record but retains data and history', () => {
    const { doc, id } = setup();
    const entriesBefore = getHistory(recordOf(doc, id));

    const notFound = deleteRecord(doc, spec.name, id, EDITOR_B);
    expect(notFound).toBeNull();

    const rec = getRecordMap(doc, spec.name, id);
    expect(rec).not.toBeNull();
    const record = rec ?? recordOf(doc, id);
    const data = getRecordData(doc, spec.name, id);
    expect(data?.deleted).toBe(true);
    expect(data?.values.guestName).toBe('Percival Wisp'); // data retained
    expect(getHistory(record)).toEqual(entriesBefore); // history retained (Req 3.2)
    expect(data?.updatedAt).toBe(2_000);
    expect(data?.updatedBy).toBe('Caspar Spectre');
  });

  it('returns NotFoundError for an unknown record', () => {
    const doc = new Y.Doc();
    expect(deleteRecord(doc, spec.name, 'gone', EDITOR_B)).toEqual({
      kind: 'NotFoundError',
      collection: 'shelterGuests',
      id: 'gone',
    });
  });
});

// ---------------------------------------------------------------------------
// Restore (Req 3.6)
// ---------------------------------------------------------------------------

describe('restoreEntry', () => {
  function setupWithEdits(): { doc: Y.Doc; id: string } {
    const ctx = setup();
    updateRecord(ctx.doc, spec, ctx.id, { cotLabel: 'hollow' }, EDITOR_B);
    updateRecord(ctx.doc, spec, ctx.id, { cotLabel: 'ridge' }, {
      by: 'Moira Boglarka',
      now: 3_000,
    });
    return ctx;
  }

  it('restores newValue (default) as a brand-new edit and never mutates old entries', () => {
    const { doc, id } = setupWithEdits();
    const before = getHistory(recordOf(doc, id));

    const result = restoreEntry(doc, spec, id, 2, { by: 'Caspar Spectre', now: 4_000 });
    expect('kind' in result).toBe(false);
    const rec = result as RecordData;

    // Old entries untouched; a new one appended.
    const after = getHistory(recordOf(doc, id));
    expect(after.slice(0, before.length)).toEqual(before);
    expect(after).toHaveLength(before.length + 1);
    const last = after[after.length - 1];
    expect(last?.field).toBe('cotLabel');
    expect(last?.newValue).toBe('hollow'); // entry 2's newValue
    expect(last?.oldValue).toBe('ridge');
    expect(last?.baseRev).toBe(3); // pre-increment of rev 3
    expect(revsOf(recordOf(doc, id)).cotLabel).toBe(4);
    expect(rec.values.cotLabel).toBe('hollow');
    expect(rec.updatedBy).toBe('Caspar Spectre');
    expect(rec.updatedAt).toBe(4_000);
  });

  it("restores the entry's oldValue with which: 'oldValue'", () => {
    const { doc, id } = setupWithEdits();
    // Entry 1: create (newValue 'fen'); entry 2: update fen -> hollow.
    const result = restoreEntry(
      doc,
      spec,
      id,
      2,
      { by: 'Caspar Spectre', now: 4_000 },
      { which: 'oldValue' },
    );
    expect('kind' in result).toBe(false);
    expect((result as RecordData).values.cotLabel).toBe('fen');
    const after = getHistory(recordOf(doc, id));
    expect(after[after.length - 1]?.newValue).toBe('fen');
    expect(after[after.length - 1]?.oldValue).toBe('ridge');
  });

  it('rejects an out-of-range history index', () => {
    const { doc, id } = setupWithEdits();
    const result = restoreEntry(doc, spec, id, 99, EDITOR_B);
    expect(result).toMatchObject({ kind: 'HistoryIndexError', index: 99 });
  });

  it('returns NotFoundError for an unknown record', () => {
    const doc = new Y.Doc();
    const result = restoreEntry(doc, spec, 'nope', 0, EDITOR_B);
    expect(result).toMatchObject({ kind: 'NotFoundError' });
  });
});

// ---------------------------------------------------------------------------
// Derived merged flag (Req 3.3, 3.4, 3.5, 3.6)
// ---------------------------------------------------------------------------

describe('mergedFields derivation (two replicas)', () => {
  /** Exchanges everything each doc is missing with the other. */
  function sync(a: Y.Doc, b: Y.Doc): void {
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)));
  }

  it('flags a concurrent same-field edit on both replicas, keeps the loser in history, and clears after a later edit', () => {
    const docA = new Y.Doc();
    const docB = new Y.Doc();

    const createdA = createRecord(
      docA,
      spec,
      { guestName: 'Percival Wisp', cotLabel: 'fen' },
      EDITOR_A,
    );
    expect('kind' in createdA).toBe(false);
    const id = (createdA as RecordData).id;

    sync(docA, docB);
    expect(getRecordData(docB, spec.name, id)?.values.cotLabel).toBe('fen');

    // Concurrent edits to the same field, both based on revision 1.
    updateRecord(docA, spec, id, { cotLabel: 'hollow' }, { by: 'Replica A', now: 2_000 });
    updateRecord(docB, spec, id, { cotLabel: 'ridge' }, { by: 'Replica B', now: 2_000 });

    sync(docA, docB);

    for (const doc of [docA, docB]) {
      const data = getRecordData(doc, spec.name, id)!;
      // Same winner everywhere (Req 3.3).
      expect(['hollow', 'ridge']).toContain(data.values.cotLabel);
      expect(data.mergedFields).toEqual(['cotLabel']); // Req 3.4
      // Loser retained as a history entry (Req 3.5).
      const newValues = getHistory(recordOf(doc, id))
        .filter((e) => e.field === 'cotLabel')
        .map((e) => e.newValue);
      expect(newValues).toEqual(expect.arrayContaining(['fen', 'hollow', 'ridge']));
      // Two conflicted entries share baseRev 1.
      const rev1 = getHistory(recordOf(doc, id)).filter(
        (e) => e.field === 'cotLabel' && e.baseRev === 1,
      );
      expect(rev1).toHaveLength(2);
      expect(revsOf(recordOf(doc, id)).cotLabel).toBe(2);
    }
    // Both replicas pick the same winner.
    expect(
      getRecordData(docA, spec.name, id)?.values.cotLabel,
    ).toBe(getRecordData(docB, spec.name, id)?.values.cotLabel);

    // A later edit past the conflicted pair clears the flag on both (Req 3.6).
    updateRecord(docA, spec, id, { cotLabel: 'fen' }, { by: 'Replica A', now: 3_000 });
    sync(docA, docB);
    for (const doc of [docA, docB]) {
      expect(getRecordData(doc, spec.name, id)?.mergedFields).toEqual([]);
      expect(revsOf(recordOf(doc, id)).cotLabel).toBe(3);
    }
  });

  it('clears the merged flag after a restore, on both replicas (Req 3.6)', () => {
    const docA = new Y.Doc();
    const docB = new Y.Doc();
    const createdA = createRecord(
      docA,
      spec,
      { guestName: 'Percival Wisp', cotLabel: 'fen' },
      EDITOR_A,
    );
    const id = (createdA as RecordData).id;
    sync(docA, docB);

    updateRecord(docA, spec, id, { cotLabel: 'hollow' }, { by: 'Replica A', now: 2_000 });
    updateRecord(docB, spec, id, { cotLabel: 'ridge' }, { by: 'Replica B', now: 2_000 });
    sync(docA, docB);
    expect(getRecordData(docA, spec.name, id)?.mergedFields).toEqual(['cotLabel']);

    // Restore the losing value (whichever it is) via history: the first
    // conflict-free entry index holding 'hollow' or 'ridge'.
    const entries: HistoryEntry[] = getHistory(recordOf(docA, id));
    const idx = entries.findIndex(
      (e) =>
        e.field === 'cotLabel' &&
        (e.newValue === 'hollow' || e.newValue === 'ridge') &&
        e.baseRev === 1,
    );
    expect(idx).toBeGreaterThanOrEqual(0);
    const restored = restoreEntry(docA, spec, id, idx, { by: 'Replica A', now: 3_000 });
    expect('kind' in restored).toBe(false);

    sync(docA, docB);
    for (const doc of [docA, docB]) {
      expect(getRecordData(doc, spec.name, id)?.mergedFields).toEqual([]);
      expect(revsOf(recordOf(doc, id)).cotLabel).toBe(3);
    }
  });

  it('derives nothing for sequential (non-concurrent) edits', () => {
    const { doc, id } = setup();
    updateRecord(doc, spec, id, { cotLabel: 'hollow' }, EDITOR_B);
    updateRecord(doc, spec, id, { cotLabel: 'ridge' }, EDITOR_B);
    expect(getRecordData(doc, spec.name, id)?.mergedFields).toEqual([]);
  });
});
