/**
 * Data hooks (design §3.2), built on useSyncExternalStore over
 * LocalStore.subscribe and SyncClient.onChange. None of them touches the
 * network. Snapshots are memoized so unchanged state keeps its identity.
 */

import { useCallback, useMemo, useRef, useSyncExternalStore } from 'react';
import type {
  FieldSpec,
  HistoryEntry,
  RecordData,
  SyncStatus,
} from '@lantern-kit/core';

import { useLantern, useLanternSchema } from './provider.js';

const SEARCHABLE = new Set(['text', 'longtext', 'select', 'multiselect', 'number']);

/** Snapshot cache that recomputes only after a store notification or a key change. */
function useVersioned<T>(
  key: string,
  subscribeTo: (cb: () => void) => () => void,
  compute: () => T,
): T {
  const version = useRef(0);
  const cache = useRef<{ version: number; key: string; value: T } | null>(null);

  const subscribe = useCallback(
    (cb: () => void) => {
      const unsubscribe = subscribeTo(() => {
        version.current += 1;
        cb();
      });
      // React subscribes after commit. A change that landed between render and
      // subscribe would otherwise be missed, so force a fresh read once.
      version.current += 1;
      return unsubscribe;
    },
    [key, subscribeTo],
  );
  const getSnapshot = (): T => {
    const c = cache.current;
    if (c !== null && c.version === version.current && c.key === key) return c.value;
    const value = compute();
    cache.current = { version: version.current, key, value };
    return value;
  };
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

function searchText(field: FieldSpec, value: unknown): string | null {
  if (!SEARCHABLE.has(field.type)) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.join(' ');
  return null;
}

export function useRecords(
  collection: string,
  opts?: { search?: string },
): RecordData[] {
  const { store } = useLantern();
  const schema = useLanternSchema();
  const subscribeTo = useCallback(
    (cb: () => void) => store.subscribe(collection, cb),
    [store, collection],
  );
  const all = useVersioned(`${collection}`, subscribeTo, () => store.list(collection));
  const search = opts?.search ?? '';

  return useMemo(() => {
    const needle = search.toLowerCase();
    if (needle === '') return all;
    const fields = schema.collections.find((c) => c.name === collection)?.fields ?? [];
    return all.filter((rec) =>
      fields.some((f) => {
        const text = searchText(f, rec.values[f.name]);
        return text !== null && text.toLowerCase().includes(needle);
      }),
    );
  }, [all, search, schema, collection]);
}

export function useRecord(collection: string, id: string): RecordData | null {
  const { store } = useLantern();
  const subscribeTo = useCallback(
    (cb: () => void) => store.subscribe(collection, cb),
    [store, collection],
  );
  return useVersioned(`${collection}/${id}`, subscribeTo, () => store.get(collection, id));
}

export function useHistory(
  collection: string,
  id: string,
): { entries: HistoryEntry[]; mergedFields: string[] } {
  const { store } = useLantern();
  const subscribeTo = useCallback(
    (cb: () => void) => store.subscribe(collection, cb),
    [store, collection],
  );
  return useVersioned(`${collection}/${id}`, subscribeTo, () => ({
    entries: store.getHistory(collection, id),
    mergedFields: store.getMergedFields(collection, id),
  }));
}

export interface SyncState {
  status: SyncStatus;
  pendingCount: number;
  airplaneMode: boolean;
}

function statusEqual(a: SyncStatus, b: SyncStatus): boolean {
  if (a.state !== b.state) return false;
  if (a.state === 'pending' && b.state === 'pending') return a.count === b.count;
  if (a.state === 'error' && b.state === 'error') return a.reason === b.reason;
  return true;
}

export function useSyncStatus(): SyncState {
  const { sync } = useLantern();
  const cache = useRef<SyncState | null>(null);
  const subscribe = useCallback((cb: () => void) => sync.onChange(cb), [sync]);
  const getSnapshot = (): SyncState => {
    const c = cache.current;
    const status = sync.status;
    const pendingCount = sync.pendingCount;
    const airplaneMode = sync.airplaneMode;
    if (
      c !== null &&
      c.pendingCount === pendingCount &&
      c.airplaneMode === airplaneMode &&
      statusEqual(c.status, status)
    ) {
      return c;
    }
    cache.current = { status, pendingCount, airplaneMode };
    return cache.current;
  };
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
