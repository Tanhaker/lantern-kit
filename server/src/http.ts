import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createPool, migrate, type Pool } from './db.js';
import { handleSync } from './handle-sync.js';
import { PostgresSyncStore, type SyncStore } from './sync-store.js';

export const DEFAULT_PORT = 8787;
const MAX_BODY_BYTES = 10 * 1024 * 1024;
const SYNC_ROUTE = /^\/api\/sync\/([^/]+)$/;

const CORS_HEADERS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
  'access-control-max-age': '86400',
};

function send(res: http.ServerResponse, code: number, payload?: unknown): void {
  const body = payload === undefined ? '' : JSON.stringify(payload);
  res.writeHead(code, {
    ...CORS_HEADERS,
    ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
  });
  res.end(body);
}

/** Read the request body; resolves null when it exceeds the size cap. */
function readBody(req: http.IncomingMessage): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) tooLarge = true;
      else chunks.push(chunk);
    });
    req.on('end', () => resolve(tooLarge ? null : Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/**
 * Node request handler over any SyncStore. Holds no per-request or session
 * state, so any instance can serve any space.
 */
export function createRequestHandler(
  store: SyncStore,
): (req: http.IncomingMessage, res: http.ServerResponse) => Promise<void> {
  const sync = handleSync(store);
  return async (req, res) => {
    try {
      const path = (req.url ?? '').split('?')[0] ?? '';
      const match = SYNC_ROUTE.exec(path);
      if (!match) return send(res, 404, { error: 'Not found' });
      if (req.method === 'OPTIONS') return send(res, 204);
      if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });

      let space: string;
      try {
        space = decodeURIComponent(match[1]!);
      } catch {
        return send(res, 400, { error: 'Invalid space code' });
      }

      const text = await readBody(req);
      if (text === null) return send(res, 400, { error: 'Malformed body' });
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        return send(res, 400, { error: 'Malformed body' });
      }

      const result = await sync(space, body);
      return send(res, result.code, result.code === 200 ? { update: result.update, stateVector: result.stateVector } : { error: result.error });
    } catch {
      if (!res.headersSent) send(res, 500, { error: 'Internal error' });
      else res.end();
    }
  };
}

/** Create (but do not start) the local HTTP server over the given store. */
export function createHttpServer(store: SyncStore): http.Server {
  const handler = createRequestHandler(store);
  return http.createServer((req, res) => {
    void handler(req, res);
  });
}

// --- Serverless adapter -----------------------------------------------------
// The pool is a connection cache, not session state: every request is served
// from Postgres alone, so any instance can serve any space.
let pooled: { pool: Pool; ready: Promise<void> } | undefined;

function getPooledStore(): { store: SyncStore; ready: Promise<void> } {
  if (!pooled) {
    const url = process.env['DATABASE_URL'];
    if (!url) throw new Error('DATABASE_URL is not set');
    const pool = createPool(url);
    pooled = { pool, ready: migrate(pool) };
  }
  return { store: new PostgresSyncStore(pooled.pool), ready: pooled.ready };
}

/** Serverless-style handler `(req, res)` exporting the same closure over Postgres. */
export async function serverlessHandler(
  req: http.IncomingMessage,
  res: http.ServerResponse,
): Promise<void> {
  let target: { store: SyncStore; ready: Promise<void> };
  try {
    target = getPooledStore();
    await target.ready;
  } catch {
    pooled = undefined;
    return send(res, 500, { error: 'Internal error' });
  }
  await createRequestHandler(target.store)(req, res);
}

export default serverlessHandler;

/** Start the local server on Postgres. Only called when run as a script. */
export async function main(): Promise<http.Server> {
  const url = process.env['DATABASE_URL'];
  if (!url) throw new Error('DATABASE_URL is required');
  const pool = createPool(url);
  await migrate(pool);
  const port = Number(process.env['PORT'] ?? DEFAULT_PORT);
  const server = createHttpServer(new PostgresSyncStore(pool));
  server.listen(port);
  return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}
