/**
 * @lantern-kit/core — record operations on the Y.Doc (design §3.2).
 *
 * Doc layout: each collection is its own root-level Yjs type
 * `doc.getMap(`collection:${name}`)` → per-record Y.Map `{ id, createdAt,
 * createdBy, updatedAt, updatedBy, deleted, fields: Y.Map, history:
 * Y.Array, revs: Y.Map }`.
 *
 * Collections are root-level types (NOT nested under a shared root map):
 * Yjs integrates same-named root types across replicas, so two replicas
 * concurrently creating the first record of the same collection merge
 * cleanly instead of one replica's nested collection map — and every
 * record inside it — being discarded by map conflict resolution.
 *
 * Write path (create/update): validate (pure, before the transaction, so a
 * rejection mutates nothing) → one `doc.transact()` → field writes →
 * bump `revs[field]` → append a HistoryEntry with `baseRev` = the
 * pre-increment revision → set metadata (Req 2.7, 2.8).
 *
 * Deletes are tombstones only: `deleted: true`, data and history retained
 * (Req 2.5). Ids come from `crypto.randomUUID()` (Req 2.9).
 *
 * The merged flag is never stored: `mergedFields` derives it purely from
 * the history array, so every replica computes it identically and a later
 * edit or restore (which bumps the field's revision) clears it (Req 3.6).
 */

import * as Y from 'yjs';

import {
  appendHistory,
  fieldValuesEqual,
  getHistory,
  type RecordMap,
} from './history.js';
import { conforms } from './schema.js';
import type {
  CollectionSpec,
  FieldValue,
  HistoryEntry,
  NotFoundError,
  RecordData,
  RecordValues,
  SchemaWriteError,
  ValidationResult,
} from './types.js';

// ---------------------------------------------------------------------------
// Write context
// ---------------------------------------------------------------------------

/**
 * Who is writing and when. `now` is injectable so tests (and the PBT
 * harness) get deterministic timestamps.
 */
export interface WriteContext {
  /** Display name of the editor (goes to createdBy/updatedBy/history `by`). */
  by: string;
  /** Epoch millis; defaults to `Date.now()`. */
  now?: number;
}

/** Error returned by `restoreEntry` for an out-of-range history index. */
export interface HistoryIndexError {
  kind: 'HistoryIndexError';
  index: number;
  length: number;
  message: string;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function now(ctx: WriteContext): number {
  return ctx.now ?? Date.now();
}

/** The subset of Web Crypto used to make ids. Injectable for tests. */
export interface IdCrypto {
  randomUUID?: () => string;
  getRandomValues<T extends ArrayBufferView>(array: T): T;
}

/**
 * A v4 UUID. `crypto.randomUUID` exists only in secure contexts (https or
 * localhost), so on a plain-HTTP LAN address it is missing; fall back to
 * `getRandomValues`, which is available everywhere.
 */
export function newRecordId(c?: IdCrypto): string {
  const impl = c ?? (globalThis as unknown as { crypto: IdCrypto }).crypto;
  if (typeof impl.randomUUID === 'function') return impl.randomUUID();
  const b = impl.getRandomValues(new Uint8Array(16));
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function writeError(v: Exclude<ValidationResult, { ok: true }>): SchemaWriteError {
  return {
    kind: 'SchemaWriteError',
    field: v.field,
    constraint: v.constraint,
    message: `Field "${v.field}" violates constraint "${v.constraint}".`,
  };
}

function notFound(collection: string, id: string): NotFoundError {
  return { kind: 'NotFoundError', collection, id };
}

/** Strips `undefined` entries so "absent" and "explicitly undefined" agree. */
function definedValues(values: RecordValues): Record<string, FieldValue> {
  const out: Record<string, FieldValue> = {};
  for (const [k, v] of Object.entries(values)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/**
 * The collection's root-level map. Same-named root types merge across
 * replicas, so this always holds every record every replica ever created
 * for the collection. The map exists from the first `getMap` call (empty
 * until a record is inserted), never null.
 */
export function getCollectionMap(doc: Y.Doc, name: string): Y.Map<unknown> {
  return doc.getMap(`collection:${name}`) as Y.Map<unknown>;
}

/** A record's map by id, or null. Tombstoned records are still returned. */
export function getRecordMap(
  doc: Y.Doc,
  collection: string,
  id: string,
): RecordMap | null {
  const coll = getCollectionMap(doc, collection);
  const rec = coll.get(id);
  return rec instanceof Y.Map ? (rec as RecordMap) : null;
}

/** Current field values of a record (from the nested `fields` Y.Map). */
export function readFieldValues(record: RecordMap): Record<string, FieldValue> {
  const fields = record.get('fields');
  if (!(fields instanceof Y.Map)) return {};
  // Values are plain JSON-compatible field values written by the write path.
  return (fields as Y.Map<unknown>).toJSON() as Record<string, FieldValue>;
}

// ---------------------------------------------------------------------------
// Merged-flag derivation (Req 3.3, 3.4, 3.6)
// ---------------------------------------------------------------------------

/**
 * Pure derivation: a field is merged exactly when it has two history
 * entries sharing the same `baseRev` with different `newValue`s, and no
 * entry after the later one carries a higher `baseRev` (i.e. nobody has
 * edited or restored the field past the conflicted pair). Never mutates
 * the document; recomputed on every read, so it clears automatically once
 * a later edit or restore bumps the revision.
 */
export function mergedFields(record: RecordMap): string[] {
  const byField = new Map<
    string,
    Array<{ baseRev: number; newValue: FieldValue | null }>
  >();
  for (const e of getHistory(record)) {
    let list = byField.get(e.field);
    if (list === undefined) {
      list = [];
      byField.set(e.field, list);
    }
    list.push({ baseRev: e.baseRev, newValue: e.newValue });
  }

  const merged: string[] = [];
  for (const [field, entries] of byField) {
    let isMerged = false;
    for (let i = 0; i < entries.length && !isMerged; i++) {
      const first = entries[i];
      if (first === undefined) continue;
      for (let j = i + 1; j < entries.length; j++) {
        const second = entries[j];
        if (second === undefined) continue;
        if (
          first.baseRev === second.baseRev &&
          !fieldValuesEqual(first.newValue, second.newValue)
        ) {
          const conflictRev = first.baseRev;
          const superseded = entries
            .slice(j + 1)
            .some((later) => later.baseRev > conflictRev);
          if (!superseded) {
            isMerged = true;
            break;
          }
        }
      }
    }
    if (isMerged) merged.push(field);
  }
  return merged;
}

// ---------------------------------------------------------------------------
// Record read
// ---------------------------------------------------------------------------

/**
 * Flattens a record's Y.Map into a plain `RecordData` (design §3.2):
 * metadata, field values, and the read-time derived `mergedFields`.
 */
export function getRecordData(
  doc: Y.Doc,
  collection: string,
  id: string,
): RecordData | null {
  const rec = getRecordMap(doc, collection, id);
  if (rec === null) return null;
  const str = (key: string, fallback = ''): string => {
    const v = rec.get(key);
    return typeof v === 'string' ? v : fallback;
  };
  const num = (key: string): number => {
    const v = rec.get(key);
    return typeof v === 'number' ? v : 0;
  };
  return {
    id: str('id', id),
    createdAt: num('createdAt'),
    createdBy: str('createdBy'),
    updatedAt: num('updatedAt'),
    updatedBy: str('updatedBy'),
    deleted: rec.get('deleted') === true,
    collection,
    values: readFieldValues(rec),
    mergedFields: mergedFields(rec),
  };
}

// ---------------------------------------------------------------------------
// Create (Req 2.6, 2.8, 2.9; Req 3.1)
// ---------------------------------------------------------------------------

/**
 * Creates a record. Validation runs first (a rejection mutates nothing);
 * the whole write is a single local `doc.transact()` with zero network
 * access (Req 2.3, 2.4).
 */
export function createRecord(
  doc: Y.Doc,
  collection: CollectionSpec,
  values: RecordValues,
  ctx: WriteContext,
): RecordData | SchemaWriteError {
  const valid = conforms(collection, values);
  if (!valid.ok) return writeError(valid);

  const written = definedValues(values);
  const at = now(ctx);
  const id = newRecordId();

  doc.transact(() => {
    // The collection's root-level map integrates across replicas
    // (same-named root types merge), so a concurrent first-record
    // creation on another replica converges with no loss.
    const coll = getCollectionMap(doc, collection.name);
    const record: RecordMap = new Y.Map<unknown>();
    const fields = new Y.Map<unknown>();
    const history = new Y.Array<unknown>();
    const revs = new Y.Map<unknown>();

    record.set('id', id);
    record.set('createdAt', at);
    record.set('createdBy', ctx.by);
    record.set('updatedAt', at);
    record.set('updatedBy', ctx.by);
    record.set('deleted', false);
    record.set('fields', fields);
    record.set('history', history);
    record.set('revs', revs);
    coll.set(id, record);

    // Initial values: oldValue null, baseRev 0 (pre-increment), rev → 1.
    for (const [name, value] of Object.entries(written)) {
      fields.set(name, value);
      revs.set(name, 1);
      const entry: HistoryEntry = {
        field: name,
        oldValue: null,
        newValue: value,
        by: ctx.by,
        at,
        baseRev: 0,
      };
      history.push([entry as unknown]);
    }
  });

  const data = getRecordData(doc, collection.name, id);
  if (data === null) {
    // Unreachable: the record was just inserted in the transaction above.
    throw new Error(`createRecord: record ${id} missing after transaction`);
  }
  return data;
}

// ---------------------------------------------------------------------------
// Update (Req 2.6, 2.7; Req 3.1, 3.6)
// ---------------------------------------------------------------------------

/**
 * Applies a partial patch to an existing record. The patch is merged over
 * the stored values and the merged record is validated before the
 * transaction, so a rejection mutates nothing. Each written field gets
 * its revision bumped and one history entry whose `baseRev` is the
 * pre-increment revision.
 */
export function updateRecord(
  doc: Y.Doc,
  collection: CollectionSpec,
  id: string,
  values: RecordValues,
  ctx: WriteContext,
): RecordData | SchemaWriteError | NotFoundError {
  const rec = getRecordMap(doc, collection.name, id);
  if (rec === null) return notFound(collection.name, id);

  const patch = definedValues(values);
  const merged: RecordValues = { ...readFieldValues(rec), ...patch };
  const valid = conforms(collection, merged);
  if (!valid.ok) return writeError(valid);

  const at = now(ctx);
  const fields = rec.get('fields');
  const revs = rec.get('revs');
  if (!(fields instanceof Y.Map) || !(revs instanceof Y.Map)) {
    return notFound(collection.name, id);
  }
  const fieldsMap = fields as Y.Map<unknown>;
  const revsMap = revs as Y.Map<unknown>;

  doc.transact(() => {
    for (const [name, value] of Object.entries(patch)) {
      const oldValue = (fieldsMap.get(name) ?? null) as FieldValue | null;
      const baseRev =
        typeof revsMap.get(name) === 'number'
          ? (revsMap.get(name) as number)
          : 0;
      fieldsMap.set(name, value);
      revsMap.set(name, baseRev + 1);
      const entry: HistoryEntry = {
        field: name,
        oldValue,
        newValue: value,
        by: ctx.by,
        at,
        baseRev,
      };
      appendHistory(rec, entry);
    }
    rec.set('updatedAt', at);
    rec.set('updatedBy', ctx.by);
  });

  const data = getRecordData(doc, collection.name, id);
  if (data === null) {
    throw new Error(`updateRecord: record ${id} missing after transaction`);
  }
  return data;
}

// ---------------------------------------------------------------------------
// Delete — tombstone only (Req 2.5, 2.6)
// ---------------------------------------------------------------------------

/**
 * Soft-deletes a record: sets `deleted: true` and refreshes metadata.
 * Field data and the full history are retained.
 */
export function deleteRecord(
  doc: Y.Doc,
  collection: string,
  id: string,
  ctx: WriteContext,
): NotFoundError | null {
  const rec = getRecordMap(doc, collection, id);
  if (rec === null) return notFound(collection, id);

  doc.transact(() => {
    rec.set('deleted', true);
    rec.set('updatedAt', now(ctx));
    rec.set('updatedBy', ctx.by);
  });
  return null;
}

// ---------------------------------------------------------------------------
// Restore (Req 3.6)
// ---------------------------------------------------------------------------

/**
 * Restores a value from a history entry as a brand-new edit: the chosen
 * entry's `newValue` (default) or `oldValue` is applied through the normal
 * update path — new history entry appended, revision bumped, metadata
 * updated. Old entries are never mutated, and the revision bump clears
 * any derived merged flag on that field.
 */
export function restoreEntry(
  doc: Y.Doc,
  collection: CollectionSpec,
  id: string,
  historyIndex: number,
  ctx: WriteContext,
  opts?: { which?: 'newValue' | 'oldValue' },
): RecordData | SchemaWriteError | NotFoundError | HistoryIndexError {
  const rec = getRecordMap(doc, collection.name, id);
  if (rec === null) return notFound(collection.name, id);

  const entries = getHistory(rec);
  if (historyIndex < 0 || historyIndex >= entries.length) {
    return {
      kind: 'HistoryIndexError',
      index: historyIndex,
      length: entries.length,
      message: `History index ${historyIndex} out of range (0..${entries.length - 1}).`,
    };
  }
  const entry = entries[historyIndex];
  if (entry === undefined) {
    return {
      kind: 'HistoryIndexError',
      index: historyIndex,
      length: entries.length,
      message: `History entry ${historyIndex} missing.`,
    };
  }

  const which = opts?.which ?? 'newValue';
  const value = which === 'oldValue' ? entry.oldValue : entry.newValue;
  // `oldValue` may be null (field was never set before that edit);
  // restoring that onto a required field is honestly rejected below.
  const patch: RecordValues = { [entry.field]: value ?? null };

  // Applied through the normal update path: errors surface as-is.
  return updateRecord(doc, collection, id, patch, ctx);
}
