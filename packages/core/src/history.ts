/**
 * @lantern-kit/core — edit history helpers.
 *
 * History is an append-only Y.Array colocated with its record (design §3.2)
 * so tombstoning a record can never orphan its history (Req 3.2). This module
 * holds the read (`getHistory`) and append (`appendHistory`) primitives plus
 * the value-equality helper used by the derived merged-flag computation.
 *
 * `appendHistory` is called from inside the write transaction in
 * `records.ts`; it never mutates existing entries (Req 3.6: restores append,
 * they do not rewrite).
 */

import * as Y from 'yjs';

import type { FieldValue, HistoryEntry } from './types.js';

// ---------------------------------------------------------------------------
// Record map access
// ---------------------------------------------------------------------------

/**
 * The Y.Map holding one record (design §3.2): id, createdAt, createdBy,
 * updatedAt, updatedBy, deleted, plus nested `fields` / `history` / `revs`.
 * Values inside are heterogeneous by design, so the map itself is
 * `Y.Map<unknown>` and every read narrows.
 */
export type RecordMap = Y.Map<unknown>;

/** Reads (or lazily creates) the record's history Y.Array. */
function historyArray(record: RecordMap): Y.Array<unknown> {
  const existing = record.get('history');
  if (existing instanceof Y.Array) {
    return existing as Y.Array<unknown>;
  }
  const created = new Y.Array<unknown>();
  record.set('history', created);
  return created;
}

// ---------------------------------------------------------------------------
// Entry shape guard
// ---------------------------------------------------------------------------

/**
 * Minimal structural check for a stored history entry. The document is
 * internal (not a trust boundary for arbitrary user input), but entries are
 * read back through `unknown`, so the shape is verified before the cast.
 */
function isHistoryEntryLike(v: unknown): v is HistoryEntry {
  if (typeof v !== 'object' || v === null) return false;
  const e = v as Record<string, unknown>;
  return (
    typeof e.field === 'string' &&
    typeof e.by === 'string' &&
    typeof e.at === 'number' &&
    typeof e.baseRev === 'number' &&
    ('oldValue' in e || 'newValue' in e)
  );
}

// ---------------------------------------------------------------------------
// Reads / appends
// ---------------------------------------------------------------------------

/**
 * All history entries of a record, in append order (Req 3.1). Works for
 * tombstoned records (Req 3.2): the array is never removed on delete.
 */
export function getHistory(record: RecordMap): HistoryEntry[] {
  const existing = record.get('history');
  if (!(existing instanceof Y.Array)) return [];
  const out: HistoryEntry[] = [];
  for (const raw of (existing as Y.Array<unknown>).toArray()) {
    if (isHistoryEntryLike(raw)) out.push(raw);
  }
  return out;
}

/**
 * Appends one entry to the record's history. Called inside the write
 * transaction; existing entries are never touched (Req 3.6).
 */
export function appendHistory(record: RecordMap, entry: HistoryEntry): void {
  historyArray(record).push([entry as unknown]);
}

// ---------------------------------------------------------------------------
// Value equality (used by the derived merged flag)
// ---------------------------------------------------------------------------

/**
 * Structural equality for `FieldValue`s: null, primitives, multiselect
 * arrays (order-sensitive), and geo `{ lat, lng }` objects.
 */
export function fieldValuesEqual(
  a: FieldValue | null,
  b: FieldValue | null,
): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    if (a.length !== b.length) return false;
    return a.every((entry, i) => entry === b[i]);
  }
  if (typeof a === 'object' && typeof b === 'object') {
    // geo: { lat, lng } — the only object-shaped field value
    const ga = a as { lat?: unknown; lng?: unknown };
    const gb = b as { lat?: unknown; lng?: unknown };
    return ga.lat === gb.lat && ga.lng === gb.lng;
  }
  return false;
}
