/**
 * Vercel function for POST /api/sync/:space, bundled by deploy/build-vercel.mjs
 * into api/sync/[space].mjs. It is a thin Web-standard wrapper around the same
 * handleSync + PostgresSyncStore the local server uses, so no sync logic lives here.
 */
import { createPool, migrate, type Pool } from '../server/src/db.js';
import { handleSync } from '../server/src/handle-sync.js';
import { PostgresSyncStore } from '../server/src/sync-store.js';

const CORS_HEADERS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
  'access-control-max-age': '86400',
};

// A connection cache, not session state: every request is served from Postgres alone.
let pooled: { pool: Pool; ready: Promise<void> } | undefined;

function json(code: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: code,
    headers: { ...CORS_HEADERS, 'content-type': 'application/json' },
  });
}

export function OPTIONS(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function POST(request: Request): Promise<Response> {
  const segment = new URL(request.url).pathname.split('/').filter(Boolean).pop() ?? '';
  let space: string;
  try {
    space = decodeURIComponent(segment);
  } catch {
    return json(400, { error: 'Invalid space code' });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json(400, { error: 'Malformed body' });
  }

  try {
    if (!pooled) {
      const url = process.env['DATABASE_URL'];
      if (!url) throw new Error('DATABASE_URL is not set');
      const pool = createPool(url);
      pooled = { pool, ready: migrate(pool) };
    }
    await pooled.ready;
    const result = await handleSync(new PostgresSyncStore(pooled.pool))(space, body);
    return result.code === 200
      ? json(200, { update: result.update, stateVector: result.stateVector })
      : json(result.code, { error: result.error });
  } catch (err) {
    pooled = undefined;
    // Log the message only: never the request body or the connection string.
    console.error('sync failed:', err instanceof Error ? `${err.name}: ${err.message}` : 'unknown error');
    return json(500, { error: 'Internal error' });
  }
}
