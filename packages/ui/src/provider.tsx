/**
 * LanternProvider and useLantern (design §3.1).
 *
 * Owns exactly one LocalStore and one SyncClient per current space. The
 * lifecycle lives in a single effect keyed on the space code and is safe
 * under React StrictMode: cleanup stops sync and closes the store, records
 * the close promise, and the next open for the same code waits for it so
 * one IndexedDB database is never opened twice at once.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  LocalStore,
  SpaceManager,
  SyncClient,
  parseSchema,
  type SchemaSpec,
  type SpaceInfo,
} from '@lantern-kit/core';

import { JoinSpace } from './JoinSpace.js';

export interface LanternContextValue {
  store: LocalStore;
  sync: SyncClient;
  space: SpaceInfo;
}

export interface JoinFallbackProps {
  /** Call after a space was joined so the provider re-reads the current space. */
  onJoined: () => void;
}

export interface LanternProviderProps {
  /** Raw schema; parsed by LocalStore itself. */
  schema: unknown;
  serverUrl: string;
  /** Defaults to `new SpaceManager()`. */
  spaceManager?: SpaceManager;
  /** Rendered when no space is current. A function receives `onJoined`. */
  joinFallback?: ReactNode | ((props: JoinFallbackProps) => ReactNode);
  initialAirplaneMode?: boolean;
  /** Longest wait for the on-device store to open before showing an error. Default 10 s. */
  openTimeoutMs?: number;
  /** Sets `--lk-accent` on the provider's wrapper element. */
  accent?: string;
  children: ReactNode;
}

interface InternalContext {
  value: LanternContextValue;
  schema: SchemaSpec;
}

const LanternContext = createContext<InternalContext | null>(null);

/** Close promises of torn-down stores, keyed by space code. */
const pendingCloses = new Map<string, Promise<void>>();

type State =
  | { kind: 'opening' }
  | { kind: 'schema-error'; message: string }
  | { kind: 'ready-error'; message: string }
  | { kind: 'ready'; ctx: InternalContext };

/** Default bound on opening the on-device store (blocked or failing IndexedDB). */
export const OPEN_TIMEOUT_MS = 10_000;

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function LanternProvider(props: LanternProviderProps): JSX.Element {
  const { schema, serverUrl, joinFallback, initialAirplaneMode, accent, children } = props;
  const openTimeoutMs = props.openTimeoutMs ?? OPEN_TIMEOUT_MS;

  const defaultManager = useRef<SpaceManager | null>(null);
  if (props.spaceManager === undefined && defaultManager.current === null) {
    defaultManager.current = new SpaceManager();
  }
  const spaceManager = (props.spaceManager ?? defaultManager.current) as SpaceManager;

  const [space, setSpace] = useState<SpaceInfo | null>(() => spaceManager.current());
  const [state, setState] = useState<State>({ kind: 'opening' });

  const onJoined = useCallback(() => {
    setSpace(spaceManager.current());
  }, [spaceManager]);

  const code = space?.code ?? null;
  const displayName = space?.displayName ?? '';

  useEffect(() => {
    if (code === null) return undefined;
    let cancelled = false;
    let opened: { store: LocalStore; sync: SyncClient } | null = null;
    setState({ kind: 'opening' });

    void (async () => {
      // Never open the same IndexedDB database twice: wait for a previous close.
      await pendingCloses.get(code)?.catch(() => {});
      if (cancelled) return;

      let store: LocalStore;
      try {
        store = new LocalStore({ space: code, schema, displayName });
      } catch (e) {
        if (!cancelled) setState({ kind: 'schema-error', message: messageOf(e) });
        return;
      }
      const sync = new SyncClient({ store, space: code, serverUrl });
      opened = { store, sync };

      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          store.ready(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () =>
                reject(
                  new Error(
                    'This is taking too long. Close other tabs of this app, then reload. Your saved data is not deleted.',
                  ),
                ),
              openTimeoutMs,
            );
          }),
        ]);
      } catch (e) {
        if (!cancelled) setState({ kind: 'ready-error', message: messageOf(e) });
        return;
      } finally {
        clearTimeout(timer);
      }      if (cancelled) return; // cleanup closes this store

      const parsed = parseSchema(schema);
      if ('kind' in parsed) {
        setState({ kind: 'schema-error', message: parsed.message });
        return;
      }
      if (initialAirplaneMode === true) sync.setAirplaneMode(true);
      sync.start();
      setState({
        kind: 'ready',
        ctx: {
          value: { store, sync, space: { code, displayName, joinedAt: 0 } },
          schema: parsed,
        },
      });
    })();

    return () => {
      cancelled = true;
      if (opened !== null) {
        opened.sync.stop();
        const closing = opened.store.close();
        pendingCloses.set(code, closing);
        void closing
          .catch(() => {})
          .finally(() => {
            if (pendingCloses.get(code) === closing) pendingCloses.delete(code);
          });
      }
    };
    // Keyed on the space code only (design §3.1).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  const style =
    accent === undefined ? undefined : ({ '--lk-accent': accent } as CSSProperties);

  // The real SpaceInfo (with joinedAt) for consumers.
  const ctx = useMemo<InternalContext | null>(() => {
    if (state.kind !== 'ready' || space === null) return null;
    if (state.ctx.value.space.code !== space.code) return null; // stale, space changed
    return {
      value: { ...state.ctx.value, space },
      schema: state.ctx.schema,
    };
  }, [state, space]);

  let body: ReactNode;
  if (space === null) {
    body =
      typeof joinFallback === 'function' ? (
        joinFallback({ onJoined })
      ) : joinFallback !== undefined ? (
        joinFallback
      ) : (
        <JoinSpace spaceManager={spaceManager} onJoined={onJoined} />
      );
  } else if (state.kind === 'schema-error') {
    body = <div role="alert">Schema error: {state.message}</div>;
  } else if (state.kind === 'ready-error') {
    body = <div role="alert">Could not open local data: {state.message}</div>;
  } else if (ctx === null) {
    body = <div role="status">Opening local data…</div>;
  } else {
    body = <LanternContext.Provider value={ctx}>{children}</LanternContext.Provider>;
  }

  return <div style={style}>{body}</div>;
}

function useInternal(): InternalContext {
  const ctx = useContext(LanternContext);
  if (ctx === null) {
    throw new Error('useLantern must be used inside <LanternProvider> once it is ready.');
  }
  return ctx;
}

export function useLantern(): LanternContextValue {
  return useInternal().value;
}

/** Internal: the parsed schema, for hooks that need field types. */
export function useLanternSchema(): SchemaSpec {
  return useInternal().schema;
}
