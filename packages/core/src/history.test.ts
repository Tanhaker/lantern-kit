/**
 * Example-based unit tests for history helpers (Req 3.1, 3.2, 3.6).
 * Covers append/read round-trip, order preservation, retention under
 * tombstones, and field-value equality.
 */

import * as Y from 'yjs';
import { describe, expect, it } from 'vitest';

import {
  appendHistory,
  fieldValuesEqual,
  getHistory,
  type RecordMap,
} from './history.js';
import type { HistoryEntry } from './types.js';

// ---------------------------------------------------------------------------
// Helpers (fictional fixtures — Req 7.4)
// ---------------------------------------------------------------------------

function entry(overrides: Partial<HistoryEntry> = {}): HistoryEntry {
  return {
    field: 'cotLabel',
    oldValue: null,
    newValue: 'fen',
    by: 'Moira Boglarka',
    at: 1_000,
    baseRev: 0,
    ...overrides,
  };
}

function newRecordMap(): RecordMap {
  const doc = new Y.Doc();
  const record: RecordMap = new Y.Map<unknown>();
  const fields = new Y.Map<unknown>();
  fields.set('guestName', 'Percival Wisp');
  record.set('id', 'test-record');
  record.set('deleted', false);
  record.set('fields', fields);
  record.set('revs', new Y.Map<unknown>());
  (doc.getMap(`collection:shelterGuests`) as Y.Map<unknown>).set(
    'test-record',
    record,
  );
  return record;
}

// ---------------------------------------------------------------------------
// getHistory / appendHistory
// ---------------------------------------------------------------------------

describe('getHistory / appendHistory', () => {
  it('returns [] for a record with no history yet', () => {
    const rec = newRecordMap();
    expect(getHistory(rec)).toEqual([]);
  });

  it('round-trips an appended entry', () => {
    const rec = newRecordMap();
    const e = entry();
    appendHistory(rec, e);
    expect(getHistory(rec)).toEqual([e]);
  });

  it('preserves append order across multiple entries', () => {
    const rec = newRecordMap();
    appendHistory(rec, entry({ newValue: 'fen', baseRev: 0 }));
    appendHistory(rec, entry({ oldValue: 'fen', newValue: 'hollow', baseRev: 1 }));
    appendHistory(rec, entry({ oldValue: 'hollow', newValue: 'ridge', baseRev: 2 }));
    const out = getHistory(rec);
    expect(out.map((x) => x.newValue)).toEqual(['fen', 'hollow', 'ridge']);
    expect(out.map((x) => x.baseRev)).toEqual([0, 1, 2]);
  });

  it('reads back through a synced replica identically', () => {
    const docA = new Y.Doc();
    const rec: RecordMap = new Y.Map<unknown>();
    rec.set('history', new Y.Array<unknown>());
    (docA.getMap(`collection:shelterGuests`) as Y.Map<unknown>).set(
      'shelterGuests-record',
      rec,
    );
    appendHistory(rec, entry({ newValue: 'hollow', baseRev: 3 }));

    const docB = new Y.Doc();
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA));
    const replica = docB.getMap(`collection:shelterGuests`).get(
      'shelterGuests-record',
    ) as RecordMap;
    expect(getHistory(replica)).toEqual(getHistory(rec));
  });

  it('history survives a tombstone: deleting the record does not touch the array', () => {
    const rec = newRecordMap();
    appendHistory(rec, entry());
    const before = getHistory(rec);
    // Tombstoning is a plain flag write (records.ts); simulate the flip.
    rec.set('deleted', true);
    expect(getHistory(rec)).toEqual(before);
    expect(rec.get('deleted')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// fieldValuesEqual
// ---------------------------------------------------------------------------

describe('fieldValuesEqual', () => {
  it('treats null and null as equal, null and value as different', () => {
    expect(fieldValuesEqual(null, null)).toBe(true);
    expect(fieldValuesEqual(null, 'fen')).toBe(false);
    expect(fieldValuesEqual('fen', null)).toBe(false);
  });

  it('compares primitives by value', () => {
    expect(fieldValuesEqual('fen', 'fen')).toBe(true);
    expect(fieldValuesEqual('fen', 'hollow')).toBe(false);
    expect(fieldValuesEqual(3, 3)).toBe(true);
    expect(fieldValuesEqual(3, 4)).toBe(false);
    expect(fieldValuesEqual(true, true)).toBe(true);
    expect(fieldValuesEqual(true, false)).toBe(false);
  });

  it('compares multiselect arrays element-wise (order-sensitive)', () => {
    expect(fieldValuesEqual(['cot', 'mat'], ['cot', 'mat'])).toBe(true);
    expect(fieldValuesEqual(['cot', 'mat'], ['mat', 'cot'])).toBe(false);
    expect(fieldValuesEqual(['cot'], ['cot', 'mat'])).toBe(false);
    expect(fieldValuesEqual([], [])).toBe(true);
  });

  it('compares geo objects by lat/lng', () => {
    expect(fieldValuesEqual({ lat: 12.5, lng: -70.1 }, { lat: 12.5, lng: -70.1 })).toBe(true);
    expect(fieldValuesEqual({ lat: 12.5, lng: -70.1 }, { lat: 12.6, lng: -70.1 })).toBe(false);
    expect(fieldValuesEqual({ lat: 12.5, lng: -70.1 }, '12.5,-70.1')).toBe(false);
  });
});
