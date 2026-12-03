import * as Y from 'yjs';
import { fromBase64, toBase64 } from './codec.js';
import type { SyncStore } from './sync-store.js';

export type SyncResult =
  | { code: 200; update: string; stateVector: string }
  | { code: 400 | 500; error: string };

const SPACE_RE = /^[A-Z2-7]{10,}$/;
const BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
/** Compact a space once it holds more than this many stored blobs. */
export const COMPACTION_THRESHOLD = 200;
/** A Yjs update with no structs and an empty delete set. */
const EMPTY_UPDATE = new Uint8Array([0, 0]);

function decodeBase64(value: unknown): Uint8Array | null {
  if (typeof value !== 'string' || !BASE64_RE.test(value)) return null;
  return fromBase64(value);
}

function isEmptyUpdate(u: Uint8Array): boolean {
  return u.length === 2 && u[0] === 0 && u[1] === 0;
}

/**
 * Pure sync handler. Treats updates as opaque bytes: only Yjs binary utilities
 * (mergeUpdates, diffUpdate, encodeStateVectorFromUpdate) are used.
 */
export function handleSync(store: SyncStore): (space: string, body: unknown) => Promise<SyncResult> {
  return async (space, body) => {
    if (typeof space !== 'string' || !SPACE_RE.test(space)) {
      return { code: 400, error: 'Invalid space code' };
    }
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      return { code: 400, error: 'Malformed body' };
    }
    const raw = body as { update?: unknown; stateVector?: unknown };
    const clientSV = decodeBase64(raw.stateVector);
    if (clientSV === null) return { code: 400, error: 'Invalid stateVector' };

    let update: Uint8Array | null = null;
    if (raw.update !== undefined) {
      update = decodeBase64(raw.update);
      if (update === null) return { code: 400, error: 'Invalid update' };
      try {
        Y.encodeStateVectorFromUpdate(update); // structural check only
      } catch {
        return { code: 400, error: 'Invalid update' };
      }
    }

    try {
      let blobs: Uint8Array[];
      if (update !== null && !isEmptyUpdate(update)) {
        await store.append(space, [update]);
        blobs = await store.readAll(space);
        if (blobs.length > COMPACTION_THRESHOLD) {
          await store.compact(space);
          blobs = await store.readAll(space);
        }
      } else {
        blobs = await store.readAll(space);
      }
      const merged = Y.mergeUpdates(blobs.length > 0 ? blobs : [EMPTY_UPDATE]);
      return {
        code: 200,
        update: toBase64(Y.diffUpdate(merged, clientSV)),
        stateVector: toBase64(Y.encodeStateVectorFromUpdate(merged)),
      };
    } catch {
      return { code: 500, error: 'Internal error' };
    }
  };
}
