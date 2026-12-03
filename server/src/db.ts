import pg from 'pg';

export type Pool = pg.Pool;

/** Idempotent migration: the single `updates` table plus its lookup index. */
export const MIGRATION_SQL = `
CREATE TABLE IF NOT EXISTS updates (
  id         BIGSERIAL PRIMARY KEY,
  space      TEXT        NOT NULL,
  data       BYTEA       NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS updates_space_idx ON updates (space, id);
`;

/** Create a pooled Postgres connection from a connection string. */
export function createPool(connectionString: string, max = 5): Pool {
  return new pg.Pool({ connectionString, max });
}

/** Apply the migration. Safe to call on every start. */
export async function migrate(pool: Pool): Promise<void> {
  await pool.query(MIGRATION_SQL);
}
