/**
 * @lantern-kit/core — LocalStore (design §3.3).
 *
 * One LocalStore owns one `Y.Doc` per space and binds `y-indexeddb`
 * persistence to a database named after the space code, so every local
 * write is persisted on-device before anything else happens (Req 2.1,
 * 2.2). All public write methods are synchronous local transactions with
 * zero network access (Req 2.3, 2.4) — the SyncClient (later task) is the
 * only thing allowed to talk to the network, through the exposed `doc`.
 *
 * The constructor runs `parseSchema` on the supplied definition so an
 * invalid schema fails at startup, naming the offending collection /
 * field / constraint (Req 1.3).
 *
 * Persistence with y-indexeddb is asynchronous: `ready()` resolves once
 * the persisted state has been loaded back into the doc; local reads and
 * writes themselves stay synchronous on the in-memory doc.
 */

import * as Y from 'yjs';
import { IndexeddbPersistence } from 'y-indexeddb';

import { getHistory } from './history.js';
import {
  createRecord,
  deleteRecord,
  getCollectionMap,
  getRecordData,
  getRecordMap,
  mergedFields,
  restoreEntry as restoreRecordEntry,
  updateRecord,
  type HistoryIndexError,
  type WriteContext,
} from './records.js';
import { parseSchema } from './schema.js';
import type {
  CollectionSpec,
  HistoryEntry,
  NotFoundError,
  RecordData,
  RecordValues,
  SchemaSpec,
  SchemaWriteError,
} from './types.js';

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

/**
 * Structural subset of the platform `IDBFactory` that the persistence
 * layer (`lib0/indexeddb`) uses. Injected by tests as a fresh
 * `fake-indexeddb` factory; in a browser the ambient `indexedDB` is used.
 */
export interface IndexedDbFactoryLike {
  /** Opens (creating if needed) the named database. */
  open(name: string, version?: number): unknown;
  /** Deletes the named database. */
  deleteDatabase(name: string): unknown;
}

/** Constructor options (design §3.3). */
export interface LocalStoreOptions {
  /** Space code; the IndexedDB name derives from it (`lantern-<space>`). */
  space: string;
  /**
   * Raw schema definition (same shape `parseSchema` accepts). Validated
   * at construction; an invalid schema throws naming the offending
   * collection / field / constraint (Req 1.3).
   */
  schema: unknown;
  /** Display name used for createdBy/updatedBy and history `by`. */
  displayName: string;
  /** Optional IDB factory override (tests: fake-indexeddb). */
  indexedDbFactory?: IndexedDbFactoryLike;
}

// ---------------------------------------------------------------------------
// LocalStore
// ---------------------------------------------------------------------------

export class LocalStore {
  /** The one Y.Doc for this space; exposed for the SyncClient. */
  readonly doc = new Y.Doc();
  readonly space: string;
  readonly displayName: string;

  private readonly schema: SchemaSpec;
  private readonly persistence: IndexeddbPersistence;

  constructor(opts: LocalStoreOptions) {
    if (typeof opts.space !== 'string' || opts.space.length === 0) {
      throw new Error('LocalStore: "space" must be a non-empty string.');
    }
    if (typeof opts.displayName !== 'string' || opts.displayName.length === 0) {
      throw new Error('LocalStore: "displayName" must be a non-empty string.');
    }

    const parsed = parseSchema(opts.schema);
    if ('kind' in parsed) {
      const where = [
        parsed.collection,
        parsed.field,
      ]
        .filter((p) => p !== undefined)
        .join('/');
      throw new Error(
        `LocalStore: invalid schema (${where ? `${where}: ` : ''}` +
          `${parsed.constraint}) — ${parsed.message}`,
      );
    }
    this.schema = parsed;
    this.space = opts.space;
    this.displayName = opts.displayName;

    // y-indexeddb reaches IndexedDB through the ambient global (via
    // lib0), so an injected factory is installed there before the
    // persistence is bound. The factory is opaque to us: no record
    // content ever passes through this path.
    if (opts.indexedDbFactory !== undefined) {
      (globalThis as { indexedDB?: unknown }).indexedDB =
        opts.indexedDbFactory;
    }

    this.persistence = new IndexeddbPersistence(
      `lantern-${opts.space}`,
      this.doc,
    );
  }

  /** Resolves once the persisted Yjs state has been loaded into the doc. */
  async ready(): Promise<void> {
    // y-indexeddb's `whenSynced` never settles when `indexedDB.open` fails, so
    // race it against the open promise, which does reject. Rejecting here lets
    // the UI tell the user instead of waiting forever.
    const opened = (this.persistence as unknown as { _db?: Promise<unknown> })._db;
    if (opened === undefined) {
      await this.persistence.whenSynced;
      return;
    }
    await Promise.race([
      this.persistence.whenSynced,
      opened.then(() => new Promise<never>(() => {})),
    ]);
  }

  /**
   * Closes the IndexedDB connection and destroys the doc. Call before
   * "relaunching" the same space in tests, or when the space is left.
   */
  async close(): Promise<void> {
    const closing = this.persistence.destroy();
    this.doc.destroy();
    await closing;
  }

  // ---------------------------------------------------------------------------
  // Writes — synchronous, local-only (Req 2.3, 2.4)
  // ---------------------------------------------------------------------------

  private specFor(collection: string): CollectionSpec {
    const spec = this.schema.collections.find((c) => c.name === collection);
    if (spec === undefined) {
      throw new Error(
        `LocalStore: unknown collection "${collection}" (not in schema).`,
      );
    }
    return spec;
  }

  private ctx(): WriteContext {
    return { by: this.displayName };
  }

  create(collection: string, values: RecordValues): RecordData | SchemaWriteError {
    const result = createRecord(
      this.doc,
      this.specFor(collection),
      values,
      this.ctx(),
    );
    return result;
  }

  update(
    collection: string,
    id: string,
    values: RecordValues,
  ): RecordData | SchemaWriteError | NotFoundError {
    return updateRecord(this.doc, this.specFor(collection), id, values, this.ctx());
  }

  /** Tombstones the record; data and history are retained (Req 2.5). */
  delete(collection: string, id: string): void {
    deleteRecord(this.doc, collection, id, this.ctx());
  }

  /**
   * Restores a value from a history entry as a brand-new edit through the
   * normal update path (Req 3.6).
   */
  restoreEntry(
    collection: string,
    id: string,
    historyIndex: number,
    opts?: { which?: 'newValue' | 'oldValue' },
  ): RecordData | SchemaWriteError | NotFoundError | HistoryIndexError {
    return restoreRecordEntry(
      this.doc,
      this.specFor(collection),
      id,
      historyIndex,
      this.ctx(),
      opts,
    );
  }

  // ---------------------------------------------------------------------------
  // Reads — plain RecordData, mergedFields derived at read time
  // ---------------------------------------------------------------------------

  /** The record, or null when absent or tombstoned (Req 2.5). */
  get(collection: string, id: string): RecordData | null {
    const data = getRecordData(this.doc, collection, id);
    if (data === null || data.deleted) return null;
    return data;
  }

  /**
   * All records of the collection, tombstoned ones hidden unless
   * `includeDeleted` is set. Ordered by createdAt, then id, so every
   * caller sees a stable order.
   */
  list(
    collection: string,
    opts?: { includeDeleted?: boolean },
  ): RecordData[] {
    // Validates the collection name against the schema.
    this.specFor(collection);
    const out: RecordData[] = [];
    const coll = getCollectionMap(this.doc, collection);
    for (const id of coll.keys()) {
      const data = getRecordData(this.doc, collection, id);
      if (data === null) continue;
      if (data.deleted && opts?.includeDeleted !== true) continue;
      out.push(data);
    }
    out.sort((a, b) =>
      a.createdAt !== b.createdAt
        ? a.createdAt - b.createdAt
        : a.id < b.id
          ? -1
          : 1,
    );
    return out;
  }

  /** Full history, append order; works for tombstoned records (Req 3.2). */
  getHistory(collection: string, id: string): HistoryEntry[] {
    const rec = getRecordMap(this.doc, collection, id);
    if (rec === null) return [];
    return getHistory(rec);
  }

  /** Read-time derived merged fields (Req 3.4). */
  getMergedFields(collection: string, id: string): string[] {
    const rec = getRecordMap(this.doc, collection, id);
    if (rec === null) return [];
    return mergedFields(rec);
  }

  // ---------------------------------------------------------------------------
  // Reactivity
  // ---------------------------------------------------------------------------

  /**
   * Observes the collection for any change (create, update, delete,
   * restore — including changes applied by sync). Returns an unobserve
   * function.
   */
  subscribe(collection: string, cb: () => void): () => void {
    // The collection's own root-level map. `doc.getMap(name)` always
    // returns the same type instance, so this observes the collection
    // from before its first record through everything after — including
    // changes applied by remote sync, which land in the same instance.
    const coll = getCollectionMap(this.doc, collection) as Y.Map<unknown>;
    // A single logical write can surface as more than one deep-event
    // batch; coalesce by transaction so subscribers see one call per
    // write.
    let notifiedTr: Y.Transaction | null = null;
    const handler: Parameters<Y.Map<unknown>['observeDeep']>[0] = (
      _events,
      tr,
    ) => {
      if (tr === notifiedTr) return;
      notifiedTr = tr;
      cb();
    };
    coll.observeDeep(handler);
    return () => {
      coll.unobserveDeep(handler);
    };
  }
}
