import * as Y from 'yjs';
import type { Pool } from './db.js';

export interface SyncStore {
  /** Append raw update blobs for a space. */
  append(space: string, blobs: Uint8Array[]): Promise<void>;
  /** All stored blobs for a space, in insertion order. */
  readAll(space: string): Promise<Uint8Array[]>;
  /** Replace all rows for a space with one merged blob. */
  compact(space: string): Promise<void>;
}

/** Compact a space once it holds more than this many rows. */
export const POSTGRES_COMPACTION_THRESHOLD = 200;

export interface PostgresSyncStoreOptions {
  /** Test seam: awaited inside `compact` after the read, before the delete. */
  afterCompactRead?: () => Promise<void>;
}

/** Postgres-backed store. Holds no state beyond the pool; any instance serves any space. */
export class PostgresSyncStore implements SyncStore {
  constructor(
    private readonly pool: Pool,
    private readonly options: PostgresSyncStoreOptions = {},
  ) {}

  async append(space: string, blobs: Uint8Array[]): Promise<void> {
    if (blobs.length === 0) return;
    const res = await this.pool.query<{ n: string }>(
      `WITH ins AS (
         INSERT INTO updates (space, data)
         SELECT $1, t.d FROM unnest($2::bytea[]) WITH ORDINALITY AS t(d, n) ORDER BY t.n
         RETURNING 1
       )
       SELECT (SELECT count(*) FROM updates WHERE space = $1) + (SELECT count(*) FROM ins) AS n`,
      [space, blobs.map((b) => Buffer.from(b))],
    );
    // The snapshot count above excludes the new rows, so add them explicitly.
    const count = Number(res.rows[0]?.n ?? 0);
    if (count > POSTGRES_COMPACTION_THRESHOLD) await this.compact(space);
  }

  async readAll(space: string): Promise<Uint8Array[]> {
    const res = await this.pool.query<{ data: Buffer }>(
      'SELECT data FROM updates WHERE space = $1 ORDER BY id',
      [space],
    );
    return res.rows.map((r) => new Uint8Array(r.data));
  }

  async compact(space: string): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Serialise compactions of the same space; appends are not blocked.
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [space]);
      const res = await client.query<{ id: string; data: Buffer }>(
        'SELECT id, data FROM updates WHERE space = $1 ORDER BY id',
        [space],
      );
      if (res.rows.length > 1) {
        const maxIdRead = res.rows[res.rows.length - 1]!.id;
        const merged = Y.mergeUpdates(res.rows.map((r) => new Uint8Array(r.data)));
        if (this.options.afterCompactRead) await this.options.afterCompactRead();
        // Delete only what was read; rows appended meanwhile have id > maxIdRead.
        await client.query('DELETE FROM updates WHERE space = $1 AND id <= $2', [space, maxIdRead]);
        await client.query('INSERT INTO updates (space, data) VALUES ($1, $2)', [
          space,
          Buffer.from(merged),
        ]);
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }
}

/** In-memory store. Used by tests only; never in a deployed server. */
export class InMemorySyncStore implements SyncStore {
  private readonly rows = new Map<string, Uint8Array[]>();

  async append(space: string, blobs: Uint8Array[]): Promise<void> {
    const list = this.rows.get(space) ?? [];
    for (const b of blobs) list.push(b.slice());
    this.rows.set(space, list);
  }

  async readAll(space: string): Promise<Uint8Array[]> {
    return (this.rows.get(space) ?? []).map((b) => b.slice());
  }

  async compact(space: string): Promise<void> {
    const list = this.rows.get(space);
    if (!list || list.length === 0) return;
    this.rows.set(space, [Y.mergeUpdates(list)]);
  }
}
