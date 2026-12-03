# Design Document: Lantern Kit UI Library

## Overview

This design covers `packages/ui` (`@lantern-kit/ui`): the React component library both demo apps build on. It wires one `LocalStore`, one `SyncClient`, and one `SpaceManager` from `@lantern-kit/core` into React through a single provider and four hooks, renders six components (SchemaForm, RecordList, RecordHistory, SyncGhost, OfflineToggle, JoinSpace) against a plain-CSS Halloween lantern theme, and adds two small, additive exports to Core (`SyncClient.onChange`, `photoByteLength`) that this spec needs but Core does not yet have. The demo apps and the server are out of scope.

Everything the library does completes fully offline: components read and write through `LocalStore` directly, never awaiting the network, `SyncClient`, or a server response (Req 3.13, 7.8, 9.… , 11.9, 12.9). The sync indicator is honest by construction: `statusLabel` is a pure function that can never report `synced` while `pendingCount > 0` (Req 4.2, 4.11 — P-UI1).

### Design decisions and rationale

| Decision | Rationale |
|---|---|
| `SyncClient.onChange` as a new, additive method, `onStatusChange` untouched | `useSyncStatus` needs `pendingCount` and `airplaneMode` changes that don't change `status`, which `onStatusChange` was never designed to report (Req 3.11, 14.4). Adding a second listener set beside the existing one changes no call site of `onStatusChange`. |
| `photoByteLength` extracted from the existing private `base64ByteLength` + regex check, not reimplemented | `compressPhoto` must measure exactly the same way Core validates, or a photo the UI accepts could still be rejected by `store.create`/`store.update` (Req 9.5, 15.5). Extracting the existing logic verbatim is the only way to guarantee identical behavior; a parallel implementation would drift. |
| Pure helpers (`statusLabel`, `toFormInput`/`fromFormInput`/`buildValues`, `formatValue`, `compressPhoto`) separated from their components | Every one of the three required correctness properties (P-UI1, P-UI2, P-UI3) needs a function with no DOM, no React, and no Core object to call from fast-check. Keeping components as thin wrappers around these functions is what makes the properties provable at all. |
| Hooks built on `useSyncExternalStore` | `LocalStore.subscribe` and `SyncClient.onChange` are already external-store subscriptions (Req 3.10, 3.11); `useSyncExternalStore` is the React-18-native primitive for exactly this, and avoids the stale-closure and tearing bugs a hand-rolled `useEffect` + `useState` pair is prone to. |
| One `LanternProvider`, created once per joined space, torn down on unmount | Req 3.1–3.4 require exactly one `LocalStore` and one `SyncClient` per current space, started on mount and stopped/closed on unmount — the same single-owner lifecycle `LocalStore`/`SyncClient` already assume in `packages/core`. |
| Plain CSS custom properties (`--lk-*`) in one `theme.css`, no CSS framework | Req 1.6, 2.1, 2.3: the product steering commits to a small dependency set, and Design_Tokens need to be named, enumerable constants (`tokens.ts`) a contrast test can check against the stylesheet. |
| `compressPhoto` iterates a fixed step table (not a search) | Req 9.3, 9.4: "at most 8 times" and "decreasing max dimension and decreasing quality" are easiest to prove bounded when the step sequence is a fixed, finite list consumed in order, not an open-ended loop. |

## Architecture

```mermaid
flowchart TB
  subgraph UI["@lantern-kit/ui"]
    Provider["LanternProvider"]
    Hooks["useRecords / useRecord / useHistory / useSyncStatus"]
    Pure["pure modules: status-label, form-values, format-value, compress-photo, contrast"]
    Comp["SchemaForm, RecordList, RecordHistory, SyncGhost, OfflineToggle, JoinSpace"]
    Theme["theme.css + tokens.ts"]
    Provider --> Hooks
    Comp --> Hooks
    Comp --> Pure
    Comp --> Theme
  end
  subgraph Core["@lantern-kit/core"]
    LS["LocalStore"]
    SC["SyncClient"]
    SM["SpaceManager"]
  end
  Provider -- "owns, start/stop/close" --> LS
  Provider -- "owns, start/stop/close" --> SC
  Provider -- "reads current(), calls join()" --> SM
  Hooks -- "subscribe(collection, cb)" --> LS
  Hooks -- "onChange(cb)" --> SC
  Comp -- "create/update/delete/restoreEntry" --> LS
  Comp -- "setAirplaneMode" --> SC
  Comp -- "generateCode/join" --> SM
```

Dependency direction (Req 1.4, 1.5; matches steering): `apps/* → @lantern-kit/ui → @lantern-kit/core → external deps`. `packages/ui` imports `@lantern-kit/core` only by package name; `packages/core` never imports from `packages/ui`.

### Core additions (each its own unit; no existing behavior changes)

**`SyncClient.onChange(cb): () => void`** (Req 14) — added to `sync-client.ts` beside the existing `onStatusChange`.

- A second `Set<(s: Sync_Snapshot) => void>` (`changeListeners`), independent of `listeners` (the `onStatusChange` set). `onStatusChange`'s dispatch in `setStatus` is untouched — same `changed` comparison, same call sites, same callback list.
- `onChange` fires after every point where `status`, `pending`, or `airplane` can change value, by wrapping the three private mutation sites in one `emitChange()` call that snapshots `{ status: this.currentStatus, pendingCount: this.pending, airplaneMode: this.airplane }` and skips the call when the new snapshot is shallow-equal (by value) to the last one emitted:
  - **`setStatus(event)`** — already called on every status transition (`LOCAL_CHANGE`, `PUSH_START`/`PULL_START`, `SUCCESS`, `NO_RESPONSE`, `HTTP_ERROR`, `AIRPLANE_ON`, `AIRPLANE_OFF`). `emitChange()` is called unconditionally at the end of `setStatus`, after `this.currentStatus` is assigned — this covers every `status` change and every `pendingCount` change that rides along with a status event (e.g. `LOCAL_CHANGE` while already `pending`, or the `pending = Math.max(0, pending - inFlightCount)` subtraction right before the `SUCCESS` call in `cycle()`).
  - **`onTransaction` (local store write)** — `this.pending += 1` happens before `setStatus({ type: 'LOCAL_CHANGE', ... })`, so it is already covered by the `setStatus` call in the same method; no separate emit needed.
  - **`setAirplaneMode(on)`** — `this.airplane = on` is assigned before the early-return branches that call `setStatus({ type: 'AIRPLANE_ON' })` / `setStatus({ type: 'AIRPLANE_OFF', ... })`, which already emit. No case in `setAirplaneMode` changes `airplane` without also calling `setStatus`, so no extra call site is needed there either.
  - This means a single `emitChange()` call inlined at the end of `setStatus` is sufficient and is the only new call site touching existing control flow; it does not change what `setStatus` returns or how `onStatusChange` listeners are notified.
- Dedup rule: `emitChange()` compares the new snapshot to the last snapshot *it* emitted (not to the last `onStatusChange` dispatch), so a `setStatus` call that leaves `status`/`pendingCount`/`airplaneMode` all unchanged (e.g. a redundant `LOCAL_CHANGE` while already `pending` with the same count — not reachable in practice since `pending` always increments first, but kept as a safety net) does not notify `onChange` subscribers, per Req 14.2 ("WHEN ... changes").
- `onChange(cb)` adds `cb` to `changeListeners` and returns `() => changeListeners.delete(cb)`, mirroring `onStatusChange`'s unsubscribe shape exactly (Req 14.3).
- Listener exceptions are swallowed the same way `onStatusChange` already swallows them (Req 4.9's existing guarantee extends unchanged to the new listener set).

**`photoByteLength(dataUrl): number | null`** (Req 15) — added to `schema.ts` and exported from the Core barrel (`index.ts` already re-exports `schema.js` with `export *`, so no barrel edit beyond adding the one new named export to `schema.ts`).

```ts
export function photoByteLength(dataUrl: string): number | null {
  const m = PHOTO_DATA_URL_RE.exec(dataUrl);
  if (m === null) return null;
  return base64ByteLength(m[1] ?? '');
}
```

`isPhotoValue` is refactored to call `photoByteLength` and compare against `PHOTO_MAX_BYTES`, so there is exactly one implementation of "how many bytes does this data URL decode to" in Core (Req 15.4):

```ts
function isPhotoValue(v: unknown): boolean {
  if (typeof v !== 'string') return false;
  const bytes = photoByteLength(v);
  return bytes !== null && bytes <= PHOTO_MAX_BYTES;
}
```

This is a pure extraction — same regex, same `base64ByteLength`, same null/number semantics — so `conforms`/`validateRecord` behavior is identical for every input (Req 15.4; proved by Core-P2 below, not just asserted).

## Components and Interfaces

### Module layout, `packages/ui/src`

| Module | Responsibility | Primary export |
|---|---|---|
| `theme.css` | Design_Tokens (`--lk-*` custom properties): colour, spacing, type scale, focus ring, motion, `prefers-reduced-motion` override | — |
| `tokens.ts` | `Contrast_Pairs` list and token name constants | `CONTRAST_PAIRS`, token name constants |
| `status-label.ts` | Pure: `statusLabel(status, pendingCount)` | `statusLabel` |
| `form-values.ts` | Pure: `toFormInput`, `fromFormInput`, `buildValues` | `toFormInput`, `fromFormInput`, `buildValues` |
| `format-value.ts` | Pure: `formatValue(field, value)` | `formatValue` |
| `compress-photo.ts` | Pure (injectable encoder): `compressPhoto` | `compressPhoto`, `PhotoEncoder` type |
| `contrast.ts` | Pure: relative luminance + contrast ratio from two `#rrggbb` hex strings (throws on any other format) | `contrastRatio` |
| `provider.tsx` | `LanternProvider`, `LanternContext` | `LanternProvider`, `useLantern` |
| `hooks.ts` | `useRecords`, `useRecord`, `useHistory`, `useSyncStatus` | the four hooks |
| `SchemaForm.tsx` | Req 7 | `SchemaForm` |
| `GeoField.tsx` | Req 8 (used by `SchemaForm`, also exported) | `GeoField` |
| `PhotoField.tsx` | Req 9 (used by `SchemaForm`, also exported) | `PhotoField` |
| `RecordList.tsx` | Req 10 | `RecordList` |
| `RecordHistory.tsx` | Req 11 | `RecordHistory` |
| `SyncGhost.tsx` | Req 4 | `SyncGhost` |
| `OfflineToggle.tsx` | Req 5 | `OfflineToggle` |
| `JoinSpace.tsx` | Req 12 | `JoinSpace` |
| `index.ts` | Barrel (Req 1.10) | re-exports everything above |

`vitest.config.ts` (new, `packages/ui`):

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'ui',
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['./src/test/setup.ts'], // @testing-library/jest-dom matchers
  },
});
```

Root `vitest.config.ts` gains one line in `projects` (Req 1.8):

```ts
projects: [
  'packages/core/vitest.config.ts',
  'packages/ui/vitest.config.ts',
  'server/vitest.config.ts',
  'tests/e2e/vitest.config.ts',
],
```

`packages/ui/package.json` (new): `name: "@lantern-kit/ui"`, `dependencies: { "@lantern-kit/core": "*" }` only, `peerDependencies: { react: "^18.0.0", "react-dom": "^18.0.0" }`, `devDependencies` adding `@testing-library/react`, `@testing-library/jest-dom`, `jsdom`, `fake-indexeddb`, `fast-check` (already used elsewhere in the repo, so no new dependency class — Req 1.2, 1.3, 1.7).

### 3.1 `LanternProvider` (`provider.tsx`)

```ts
export interface LanternProviderProps {
  schema: unknown;                 // raw schema, parsed by LocalStore itself
  serverUrl: string;
  spaceManager?: SpaceManager;      // defaults to `new SpaceManager()`
  joinFallback?: React.ReactNode;   // defaults to <JoinSpace />
  initialAirplaneMode?: boolean;
  accent?: string;                  // sets --lk-accent on the provider's wrapper element
  children: React.ReactNode;
}

export function LanternProvider(props: LanternProviderProps): JSX.Element;
export function useLantern(): { store: LocalStore; sync: SyncClient; space: SpaceInfo };
```

Lifecycle (Req 3.1–3.6, 3.14):

1. On mount (and whenever `spaceManager.current()` changes to a different `code`), the provider reads `spaceManager.current()`.
2. **No current space** → render `joinFallback`, passing it an `onJoined` callback that re-reads `spaceManager.current()` and triggers step 3 (Req 3.2, 12.8).
3. **Current space present** → construct exactly one `LocalStore({ space: code, schema, displayName: spaceInfo.displayName })` (Req 3.14) and one `SyncClient({ store, space: code, serverUrl })`. Construction is wrapped: if `LocalStore` throws (invalid schema per its own constructor contract), the provider catches it and renders an error element naming the invalid collection/field/constraint in place of `children` (Req 3.6), instead of letting the error propagate past the component tree.
4. **Readiness.** `LocalStore.ready(): Promise<void>` resolves once y-indexeddb `whenSynced` has loaded persisted data. Until it resolves, the provider renders `<div role="status">Opening local data…</div>` (a small status element) instead of `children`, and neither `sync.start()` nor any child hook runs against the store. If `ready()` rejects, the provider renders an error element (see Error Handling) instead of `children`.
5. Once `ready()` has resolved (and the effect has not been cancelled): if `initialAirplaneMode` is `true`, call `sync.setAirplaneMode(true)` **before** `sync.start()` (Req 3.5), then call `sync.start()` unconditionally — `SyncClient.start()` already no-ops network activity while airplane mode is on, so starting it is safe and keeps `useSyncStatus` reactive to a later toggle off.
6. Context value `{ store, sync, space: spaceInfo }` is provided to `children` via `LanternContext`, only in the `ready` state.
7. **Teardown.** On effect cleanup (unmount, or before re-creating for a different space): set `cancelled = true`, call `sync.stop()`, then call `store.close()` (`Promise<void>`; it destroys the y-indexeddb persistence asynchronously, then the doc) and record the returned promise in a module-level `pendingCloses: Map<spaceCode, Promise<void>>`. The cleanup itself stays synchronous because React cannot await it; the stored promise is what makes the next open safe. The map entry is removed when its promise settles (only if the entry is still that same promise).

**StrictMode-safe lifecycle.** In development, React StrictMode runs effects mount → unmount → mount. The effect is written as:

```ts
useEffect(() => {
  let cancelled = false;
  let opened: { store: LocalStore; sync: SyncClient } | null = null;
  setState({ kind: 'opening' });
  (async () => {
    // Never open the same IndexedDB database twice: wait for any previous close.
    await pendingCloses.get(code)?.catch(() => {});
    if (cancelled) return;
    let store: LocalStore;
    try { store = new LocalStore({ space: code, schema, displayName }); }
    catch (e) { if (!cancelled) setState({ kind: 'schema-error', error: e }); return; }
    const sync = new SyncClient({ store, space: code, serverUrl });
    opened = { store, sync };
    try { await store.ready(); }
    catch (e) { if (!cancelled) setState({ kind: 'ready-error', error: e }); return; }
    if (cancelled) return;                 // teardown below closes the store
    if (initialAirplaneMode) sync.setAirplaneMode(true);
    sync.start();
    setState({ kind: 'ready', store, sync });
  })();
  return () => {
    cancelled = true;
    if (opened) {
      opened.sync.stop();
      const closing = opened.store.close();
      pendingCloses.set(code, closing);
      void closing.catch(() => {}).finally(() => {
        if (pendingCloses.get(code) === closing) pendingCloses.delete(code);
      });
    }
  };
}, [code]);
```

Sequence for the StrictMode double-mount of one space:

```mermaid
sequenceDiagram
  participant R as React (StrictMode)
  participant P as LanternProvider effect
  participant S as LocalStore
  R->>P: mount #1
  P->>S: new LocalStore(code)
  P->>S: ready() (pending)
  R->>P: cleanup #1 (cancelled1 = true)
  P->>S: sync.stop(), close() → pendingCloses[code]
  R->>P: mount #2
  P->>P: await pendingCloses[code]
  S-->>P: close() settled (database released)
  P->>S: new LocalStore(code) (second instance)
  P->>S: ready() resolves
  P->>P: sync.start(), setState(ready)
```

State machine: `opening` (renders "Opening local data…") → `ready` (renders children) | `schema-error` | `ready-error`. Only an effect that has not been cancelled may call `setState`, so a late `ready()` resolution or rejection from a torn-down effect never touches state; if it resolves after cancellation, the cleanup has already closed that store and `sync.start()` is never called on it.

All of this lives in one `useEffect` keyed on the space `code`, so changing spaces tears down the old `LocalStore`/`SyncClient` pair and builds a new one rather than mutating in place.

### 3.2 Hooks (`hooks.ts`)

```ts
export function useRecords(collection: string, opts?: { search?: string }): RecordData[];
export function useRecord(collection: string, id: string): RecordData | null;
export function useHistory(collection: string, id: string): { entries: HistoryEntry[]; mergedFields: string[] };
export function useSyncStatus(): { status: SyncStatus; pendingCount: number; airplaneMode: boolean };
```

All four read `{ store, sync }` from `useLantern()` and are built on `useSyncExternalStore(subscribe, getSnapshot)`:

- `useRecords`/`useRecord`/`useHistory`: `subscribe = (cb) => store.subscribe(collection, cb)` (Req 3.10, 3.12 — the returned unsubscribe from `store.subscribe` is exactly what `useSyncExternalStore` calls on cleanup). `getSnapshot` calls `store.list(collection)` / `store.get(collection, id)` / `{ entries: store.getHistory(...), mergedFields: store.getMergedFields(...) }` respectively.
  - `useRecords` applies the case-insensitive `search` filter (Req 3.7) to the snapshot *after* reading it from `store.list`, over each record's `text`/`longtext`/`select`/`multiselect`/`number` values only (stringifying multiselect arrays and numbers before matching), never touching `photo` or `geo` values.
  - Because `useSyncExternalStore` requires a referentially stable snapshot per unchanged external state, `getSnapshot` memoizes its last `(collection, search)` result and only recomputes when `store.subscribe`'s callback fires or `search`/`collection` change, so a `useRecords` call with the same arguments and no store change does not produce a new array identity on every render.
- `useSyncStatus`: `subscribe = (cb) => sync.onChange(cb)` (Req 3.11), `getSnapshot = () => ({ status: sync.status, pendingCount: sync.pendingCount, airplaneMode: sync.airplaneMode })`, memoized the same way so an unrelated re-render of the subscribing component does not fabricate a new object each time.

None of the four hooks ever calls `fetch`, `sync.start()`, or anything else that reaches the network (Req 3.13) — they are read-only views over `LocalStore`/`SyncClient` state that already exists.

### 3.3 Pure value helpers

**`status-label.ts`**

```ts
export type StatusLabel = {
  state: 'synced' | 'pending' | 'syncing' | 'offline' | 'error';
  text: string;
};

export function statusLabel(status: SyncStatus, pendingCount: number): StatusLabel;
```

Rules (Req 4.1–4.5), all folded into one function so P-UI1 can be checked against a single code path:

- `status.state` maps directly to the returned `state` key — **except** when `pendingCount > 0` and `status.state === 'synced'`, which is promoted to `state: 'pending'` so the function can never echo a stale "synced" claim handed to it (defensive: `SyncClient` itself already guarantees `pendingCount > 0 ⇒ status.state !== 'synced'`, but `statusLabel` does not trust that invariant blindly — it is a pure function of its two arguments only).
- `pending` → `text` includes `pendingCount` (Req 4.3), e.g. `"2 changes waiting to sync"`.
- `offline`/`syncing`/`error` with `pendingCount > 0` → keep that state key, append the count (Req 4.4), e.g. `"Offline — 2 changes waiting"`.
- `error` → `text` includes `status.reason` (Req 4.5).
- `synced` with `pendingCount === 0` → the one and only `text` value counted as the `Synced_Label`.

**`form-values.ts`**

```ts
export type FormInput = string | string[] | boolean | { lat: string; lng: string };

export function toFormInput(field: FieldSpec, value: FieldValue | null): FormInput;
export function fromFormInput(field: FieldSpec, input: FormInput): FieldValue | null | string;
export function buildValues(
  fields: FieldSpec[],
  current: Record<string, FormInput>,
  initial: Record<string, FormInput> | null, // null in create mode
): RecordValues;
```

- `toFormInput`: text/longtext/number/select/photo → `String(value ?? '')`; date → `(value ?? '').slice(0, 10)`; multiselect → `value ?? []`; boolean → `Boolean(value)`; geo → `{ lat: String(value?.lat ?? ''), lng: String(value?.lng ?? '') }` (Req 6.1).
- `fromFormInput`: empty string on number/select/date/photo → `null` (Req 6.3); empty `lat` and `lng` both → `null` (Req 6.4); non-finite number string → returned as the raw string unchanged, so Core's own `validateRecord` reports the type mismatch instead of the UI silently coercing it to `NaN`/`0` (Req 6.5); one coordinate present and the other missing/non-numeric → `{ lat: Number(lat), lng: Number(lng) }` with the bad side as `NaN`, letting Core's geo range/finite check reject it (Req 6.6).
- `buildValues`: create mode (`initial === null`) — maps every field through `fromFormInput`, omitting fields whose result is `null` (Req 6.7, first half). Update mode — includes only fields whose current `FormInput` is not deep-equal to its `initial` `FormInput`, so an untouched date field's millisecond-precision ISO string is never rewritten by a lossy `YYYY-MM-DD` round-trip (Req 6.7, second half).

**`format-value.ts`**

```ts
export function formatValue(field: FieldSpec, value: FieldValue | null): string | { kind: 'photo'; alt: string };
```

- `null`/absent → `"empty"` (Req 16.8).
- `photo` → not a string for display; returns `{ kind: 'photo', alt: ... }` so `RecordList`/`RecordHistory` render an `<img>` with that `alt`, never the data URL as text (Req 16.2). Components branch on `typeof result === 'string'`.
- `geo` → `"${lat.toFixed(5)}, ${lng.toFixed(5)}"` (Req 16.3).
- `multiselect` → `value.join(', ')` (Req 16.4).
- everything else → `String(value)`; the 80-character ellipsis + full-text affordance (Req 16.5) is applied by the calling component (`RecordList`/`RecordHistory`), not by `formatValue` itself, since "show the title attribute or a keyboard-accessible control" is a rendering concern, not a value-formatting one.

**`compress-photo.ts`**

```ts
export type PhotoEncoder = (file: Blob, maxDimension: number, quality: number) => Promise<string>;

export type CompressResult =
  | { ok: true; dataUrl: string }
  | { ok: false; error: 'photo-too-large' | 'photo-encode-failed' };

export function compressPhoto(file: Blob, encoder: PhotoEncoder): Promise<CompressResult>;
```

- Iterates a fixed 8-step table of `(maxDimension, quality)` pairs, decreasing both (e.g. `[1600,0.8], [1200,0.75], [1000,0.7], [800,0.65], [640,0.6], [512,0.55], [384,0.5], [256,0.4]`), calling `encoder(file, maxDimension, quality)` once per step, in order, stopping at the first step whose result's `photoByteLength` (imported from `@lantern-kit/core`) is a number `<= PHOTO_MAX_BYTES` (Req 9.3, 9.5, 15.5).
- Catches a throw from any single `encoder` call or a result whose `photoByteLength` is `null` and treats it as that step's failure, continuing to the next step rather than aborting the whole loop (Req 9.7) — only after all 8 steps are exhausted does it return `photo-encode-failed` for an all-throwing/all-malformed run, or `photo-too-large` for a run where every step produced a well-formed but oversized data URL.
- Never calls `encoder` a 9th time (Req 9.4); the loop bound is the length of the fixed step table, not a condition that could run longer under some input.

### 3.4 Components

**`SyncGhost`** — pure presentational wrapper around `useSyncStatus()` + `statusLabel`. Renders the `Status_Label.text` as visible text inside an `aria-live="polite"` element at all times (Req 4.6, 4.7); renders one of five distinct lantern glyphs/shapes keyed by `Status_Label.state` (Req 4.10); applies a `lk-float` CSS animation class unless `state === 'error'` (Req 4.9) — `lk-float` itself is disabled under `prefers-reduced-motion: reduce` in `theme.css` (Req 2.8); appends an "Airplane mode is on" text node when `airplaneMode` is true (Req 4.8).

**`OfflineToggle`** — `<input type="checkbox" role="switch">` at `--lk-touch-min` (48px) height, label text "Airplane mode" plus an on/off text node; `checked={airplaneMode}` from `useSyncStatus()`; `onChange` calls `sync.setAirplaneMode(!airplaneMode)` (native checkbox `onChange` already fires for both pointer activation and Space-key activation on a focused checkbox, satisfying Req 5.2 with no custom key handler).

**`SchemaForm`** — one labelled control per `FieldSpec`, dispatched by `field.type` to a native element or `GeoField`/`PhotoField` (Req 7.1). Internal state is a `Record<string, FormInput>` (`current`). In create mode it is seeded from `toFormInput` over all-empty values. In update mode the record may not exist at first render (for example, it is written after mount or arrives by sync), so seeding is driven by `useRecord(collection, recordId)` rather than by mount (Req 7.4):

- Refs/state: `seeded` (ref, `false` until the first non-null record is seen), `initial: Record<string, FormInput> | null` (the baseline passed to `buildValues`; `null` while unseeded), and `dirty: Set<string>` (field names the user has edited).
- When `useRecord` first returns a non-null record, set `initial = toFormInputs(record)`, set `current = initial`, and mark `seeded = true`. While `seeded` is `false` in update mode, the controls render empty and the submit button is disabled (there is nothing to update yet).
- When the record changes later (for example a remote edit arrives), compute `next = toFormInputs(newRecord)`. For every field **not** in `dirty`, set both `current[field]` and `initial[field]` to `next[field]`. For every field in `dirty`, keep the user's `current[field]` unchanged and leave `initial[field]` as it was. The user's edits are therefore never overwritten, and `buildValues(fields, current, initial)` still sends only the fields the user changed (a dirty field equals its baseline again only if the user types back the original, in which case it is dropped from `dirty`).
- A field is added to `dirty` on its first user edit and removed when the form is saved successfully (after which `initial` is reset from the saved record).

On submit: `buildValues(fields, current, initialOrNull)` → `store.create`/`store.update`, synchronously, no `await` on anything but the synchronous Core call (Req 7.8). A `SchemaWriteError` result sets `{ [error.field]: error.message }` into a `fieldErrors` state map rendered next to that field via `aria-describedby` (Req 7.5) and does not clear `current`; a `NotFoundError` result sets a form-level alert (Req 7.6). A `RecordData` result calls `onSaved(record)` and, in create mode, resets `current` to all-empty (Req 7.7). Editing a field with an active error clears that one entry from `fieldErrors` (Req 7.9). After a failed submit, a `ref` map per field is used to call `.focus()` on the first field present in `fieldErrors`, in schema field order (Req 7.10).

**`GeoField`** — "Use my location" button + two labelled number inputs, always rendered and always editable (Req 8.1, 8.4). Accepts an injectable `getPosition?: (success, error) => void` prop defaulting to `navigator.geolocation.getCurrentPosition.bind(navigator.geolocation)`; while a call is pending, renders "Finding location" text alongside the still-enabled inputs (Req 8.4); on success, fills both inputs from the returned coordinates; on rejection or when `navigator.geolocation` is undefined, renders an alert ("Location is unavailable — enter coordinates manually.") and leaves the manual inputs as the only path forward (Req 8.3). No network call anywhere in this component (Req 8.5).

**`PhotoField`** — file `<input type="file" accept="image/*" capture="environment">` (Req 9.1). On file selection, calls `compressPhoto(file, encoder)` with an injectable `encoder` prop defaulting to the canvas-based default encoder (`toDataURL('image/jpeg', quality)`, Req 9.9); on `{ ok: true }` renders an `<img>` preview with `alt` built from the field label and a "Remove photo" button (Req 9.2, 9.10); on `{ ok: false }` renders an alert with a plain-language message per `error` code and leaves the field's existing value untouched (Req 9.8).

**`RecordList`** — `useRecords(collection, { search })`; search input labelled "Search"; each record rendered as a `<button>` row ≥48px tall (Req 10.1) showing a title built from the record's first non-empty text-typed field plus `updatedBy`/`updatedAt`, each value passed through `formatValue` (Req 10.7, 16.7); row click/Enter calls `onSelect(record)` (Req 10.3); `mergedFields.length > 0` renders the `Merged_Badge` text "merged" on that row (Req 10.6); zero records → empty-state text (Req 10.4); non-empty search with zero matches → no-results text including the search string plus a "Clear search" button that resets the search input (Req 10.5). Re-renders automatically because `useRecords` is subscribed (Req 10.8).

**`RecordHistory`** — `useHistory(collection, id)`; entries rendered newest-first (`entries.slice().reverse()`), each showing field label, `formatValue(field, oldValue)`, `formatValue(field, newValue)`, `by`, `at` (Req 11.1, 16.6); a field present in `mergedFields` gets the `Merged_Badge` on its entries plus one summary line naming all merged fields (Req 11.2); each entry has a "Restore" button calling `store.restoreEntry(collection, id, originalIndexInGetHistoryOrder, { which: restoreWhich ?? 'newValue' })` (Req 11.4, 11.5 — the index passed is the entry's position in the un-reversed `getHistory` array, computed once and kept alongside the reversed render order); success re-renders (via the same `useHistory` subscription) and announces "Restored" in a dedicated `aria-live="polite"` element (Req 11.6); a `SchemaWriteError`/`NotFoundError`/`HistoryIndexError` result renders an alert naming the failure kind (Req 11.7); empty history → empty-state text (Req 11.8). No `await` on anything but the synchronous `restoreEntry` call (Req 11.9).

**`JoinSpace`** — two-mode form (create / join). "Create a new space" calls `spaceManager.generateCode()` and displays the code in monospace with a "Copy code" button (Req 12.2); "Copy code" calls an injectable `copyText?: (text: string) => Promise<void>` defaulting to `navigator.clipboard.writeText`, showing "Copied" on success or an alert plus a still-selectable code `<input readOnly>` on failure/absence (Req 12.3, 12.4). Both modes share a labelled "Display name" input; join mode adds a labelled "Space code" input (Req 12.5). Submit calls `spaceManager.join(code.trim().toUpperCase(), displayName)` (Req 12.6); a `SpaceCodeError` result displays `message` next to the input named by `field`, linked with `aria-describedby` (Req 12.7); a `SpaceInfo` result calls `onJoined(info)` (Req 12.8), which `LanternProvider` uses to re-read `spaceManager.current()` and render `children`. No network call (Req 12.9).

## Data Models

`packages/ui` introduces no new persisted data shapes — it reads and writes the existing Core types (`RecordData`, `RecordValues`, `FieldValue`, `HistoryEntry`, `SyncStatus`, `SpaceInfo`, `SchemaWriteError`, `NotFoundError`, `HistoryIndexError`, `SpaceCodeError`) unchanged. The only new shapes are the UI-local, non-persisted ones already given as types above: `Sync_Snapshot` (`{ status, pendingCount, airplaneMode }`, returned by `SyncClient.onChange` and `useSyncStatus`), `StatusLabel`, `FormInput`, `CompressResult`, and `Contrast_Pairs`:

### Theme colour tokens and Contrast_Pairs

All theme colour tokens in `theme.css` `:root` are declared as 6-digit hex values (`#rrggbb`). `rgb()`, `hsl()`, `var()` references, named colours, 3-digit `#rgb` and 8-digit `#rrggbbaa` are not allowed for colour tokens, so the contrast test can parse them without a CSS engine. The default theme is dark with an amber accent. Contrast ratios below are WCAG relative luminance ratios, computed with the sRGB linearisation `c <= 0.03928 ? c/12.92 : ((c+0.055)/1.055)^2.4`, `L = 0.2126R + 0.7152G + 0.0722B`, `ratio = (Lmax+0.05)/(Lmin+0.05)`.

| Token | Hex | Use |
|---|---|---|
| `--lk-background` | `#14101a` | page background |
| `--lk-surface` | `#241c2e` | cards, rows, form panels |
| `--lk-text` | `#f5efe6` | body text |
| `--lk-text-muted` | `#c9bfd6` | secondary text |
| `--lk-accent` | `#ffb000` | amber accent, primary button fill, links |
| `--lk-on-accent` | `#1a1100` | text on accent fill (button labels) |
| `--lk-error` | `#ff8a80` | error text and borders |
| `--lk-focus-ring` | `#ffd54a` | focus outline |
| `--lk-sync-synced` | `#7be08a` | SyncGhost synced |
| `--lk-sync-pending` | `#ffc84a` | SyncGhost pending |
| `--lk-sync-syncing` | `#7cc4ff` | SyncGhost syncing |
| `--lk-sync-offline` | `#b8b0c8` | SyncGhost offline |
| `--lk-sync-error` | `#ff8a80` | SyncGhost error |

Non-colour tokens (`--lk-touch-min`, spacing, type scale, motion durations) are declared in the same `:root` block and are not subject to the hex rule or the contrast test. Every token named by a `CONTRAST_PAIRS` entry appears in the table above.

```ts
// tokens.ts
export type ContrastRole = 'normal-text' | 'large-text-or-ui';

export interface ContrastPair {
  name: string;
  fg: string;          // custom property name, e.g. '--lk-text'
  bg: string;
  role: ContrastRole;
  min: 4.5 | 3;        // normal-text → 4.5, large-text-or-ui → 3
}

export const CONTRAST_PAIRS: readonly ContrastPair[] = [
  { name: 'text-on-background',        fg: '--lk-text',        bg: '--lk-background', role: 'normal-text',      min: 4.5 }, // 16.42
  { name: 'text-on-surface',           fg: '--lk-text',        bg: '--lk-surface',    role: 'normal-text',      min: 4.5 }, // 14.35
  { name: 'muted-text-on-surface',     fg: '--lk-text-muted',  bg: '--lk-surface',    role: 'normal-text',      min: 4.5 }, //  9.30
  { name: 'accent-on-background',      fg: '--lk-accent',      bg: '--lk-background', role: 'normal-text',      min: 4.5 }, // 10.25
  { name: 'on-accent-on-accent',       fg: '--lk-on-accent',   bg: '--lk-accent',     role: 'normal-text',      min: 4.5 }, // 10.20
  { name: 'error-on-surface',          fg: '--lk-error',       bg: '--lk-surface',    role: 'normal-text',      min: 4.5 }, //  7.18
  { name: 'focus-ring-on-background',  fg: '--lk-focus-ring',  bg: '--lk-background', role: 'large-text-or-ui', min: 3 },   // 13.29
  { name: 'focus-ring-on-surface',     fg: '--lk-focus-ring',  bg: '--lk-surface',    role: 'large-text-or-ui', min: 3 },   // 11.61
  { name: 'sync-synced-on-surface',    fg: '--lk-sync-synced', bg: '--lk-surface',    role: 'normal-text',      min: 4.5 }, // 10.05
  { name: 'sync-pending-on-surface',   fg: '--lk-sync-pending',bg: '--lk-surface',    role: 'normal-text',      min: 4.5 }, // 10.63
  { name: 'sync-syncing-on-surface',   fg: '--lk-sync-syncing',bg: '--lk-surface',    role: 'normal-text',      min: 4.5 }, //  8.74
  { name: 'sync-offline-on-surface',   fg: '--lk-sync-offline',bg: '--lk-surface',    role: 'normal-text',      min: 4.5 }, //  7.87
  { name: 'sync-error-on-surface',     fg: '--lk-sync-error',  bg: '--lk-surface',    role: 'normal-text',      min: 4.5 }, //  7.18
];
```

This list is complete for the default theme: any foreground/background combination the components render is one of these pairs. A new token used as a foreground or background in `theme.css` requires adding its pair to this list in the same change. An app that overrides `--lk-accent` (or any other token, including via the provider's `accent` prop) is responsible for the contrast of its own override; the contrast test covers the default theme only.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

All properties run as fast-check tests (`numRuns >= 200`, fixed `seed`), in files named `*.prop.test.ts`. P-UI1 through P-UI3 live in `packages/ui`; the two Core properties below extend the existing `packages/core` property suite with the two additive exports from this spec.

### Property 1: Status-label honesty (P-UI1)

For all `SyncStatus` values and all non-negative integer `pendingCount` values, `statusLabel(status, pendingCount)` returns a state key that is one of `synced`, `pending`, `syncing`, `offline`, `error`, and returns a `text` other than the Synced_Label whenever `pendingCount > 0`.

**Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.11**

### Property 2: Form value round-trip (P-UI2)

For all `FieldSpec` definitions and all non-null `FieldValue`s valid for them (finite numbers only; `YYYY-MM-DD` dates only), `fromFormInput(field, toFormInput(field, value))` equals the original value, comparing numbers with `===` so `-0` and `0` count as equal.

**Validates: Requirements 6.1, 6.2, 6.8**

### Property 3: Photo budget (P-UI3)

For all image byte sizes and all fake `PhotoEncoder` implementations (including ones that throw and ones that always exceed the budget), `compressPhoto` calls the encoder at most 8 times, and returns either a data URL whose `photoByteLength` is at most `PHOTO_MAX_BYTES` and which also passes Core's own photo validation, or one of the two typed errors.

**Validates: Requirements 9.3, 9.4, 9.5, 9.6, 9.7, 9.11**

### Property 4: Sync change notification honesty (Core-P1, in `packages/core`)

For all sequences of local edits and airplane-mode toggles applied to a `SyncClient` against a deterministic mock server, the last `Sync_Snapshot` received by an `onChange` subscriber equals the `SyncClient`'s current `status`, `pendingCount`, and `airplaneMode`, and `onStatusChange` subscribers continue to fire exactly when `status` changes, unaffected by `onChange`'s existence.

**Validates: Requirements 14.2, 14.4, 14.6**

### Property 5: Photo size measure agrees with validation (Core-P2, in `packages/core`)

For all strings, `photoByteLength(s)` returns a non-null number at most `PHOTO_MAX_BYTES` exactly when Core's own photo field validation (`conforms`/`isPhotoValue`) accepts `s` as a photo value.

**Validates: Requirements 15.2, 15.3, 15.6**

## Error Handling

- **Schema construction failure** (`LanternProvider`, Req 3.6): caught at the provider boundary; renders an error element naming the invalid collection/field/constraint instead of `children`. Never left to an uncaught exception or a blank screen.
- **Local data open failure** (`LanternProvider`): if `store.ready()` rejects, the provider (when the effect is not cancelled) renders `<div role="alert">` with a plain-language message ("Could not open local data on this device.") and the error message instead of `children`, and never calls `sync.start()`. The store that failed to become ready is still closed on teardown. A rejected previous `close()` is ignored when waiting on `pendingCloses`, so one failed close cannot block reopening the space.
- **Write rejections** (`SchemaForm`, Req 7.5–7.6): `SchemaWriteError` → inline field error, input preserved; `NotFoundError` → form-level alert. Both are returned values from `store.create`/`store.update`, never thrown, so no `try`/`catch` is needed around the write itself.
- **Restore rejections** (`RecordHistory`, Req 11.7): `SchemaWriteError`/`NotFoundError`/`HistoryIndexError` → alert naming the failure kind; the timeline is left showing the prior entries.
- **Geolocation failure** (`GeoField`, Req 8.3): rejected promise or missing `navigator.geolocation` → alert, manual inputs remain the fallback; never blocks the rest of the form.
- **Photo encode/size failure** (`PhotoField`, Req 9.8): `compressPhoto`'s typed error → alert with a plain-language message, previous photo value kept.
- **Clipboard failure** (`JoinSpace`, Req 12.4): rejected promise or missing `navigator.clipboard` → alert telling the user to copy manually; the code stays in a selectable `readOnly` input.
- **Join code / display name rejection** (`JoinSpace`, Req 12.7): `SpaceCodeError` → inline field error on the named input.
- All of the above are pure data returned by Core calls or caught at the narrowest possible boundary (one component); nothing in `packages/ui` lets an exception from a Core call propagate up past the component that made the call.

## Testing Strategy

Dual approach: property-based tests for the five pure, high-input-space functions above; example-based component tests (Vitest + `@testing-library/react` + jsdom) for every component, hook, and the theme's contrast pairs.

### Property-based tests (fast-check, `*.prop.test.ts`, `numRuns >= 200`, fixed seed)

- `packages/ui/src/status-label.prop.test.ts` — P-UI1
- `packages/ui/src/form-values.prop.test.ts` — P-UI2
- `packages/ui/src/compress-photo.prop.test.ts` — P-UI3 (fake `PhotoEncoder`s generated by fast-check, no real canvas/image decode)
- `packages/core/src/sync.prop.test.ts` — extended with Core-P1, reusing the existing mock-fetch/mock-timers harness already in that file
- `packages/core/src/schema.prop.test.ts` — extended with Core-P2

Each test tagged, e.g.:

```ts
// Feature: ui-library, Property P-UI1: Status-label honesty
```

### Example / component tests (`*.test.ts` / `*.test.tsx`)

- One test per component (`SchemaForm`, `RecordList`, `RecordHistory`, `SyncGhost`, `OfflineToggle`, `JoinSpace`) and per hook, against a real `LocalStore` backed by `fake-indexeddb` and a mock `fetchImpl` passed to a real `SyncClient` (Req 13.3, 13.8) — never a hand-mocked Core object, so the tests exercise the real subscribe/notify wiring.
- Restore-and-verify: `RecordHistory` restore click → assert the new value is visible through `store.get` (Req 13.4).
- Airplane-mode zero-requests: `OfflineToggle` on → create/edit records through `SchemaForm`/`store` → assert mock `fetchImpl` call count is 0 (Req 13.5, 5.4).
- Pending-count-without-status-change: airplane on, 2 edits → `SyncGhost`/`useSyncStatus` shows `pendingCount === 2` with no intervening `status` change (Req 13.9).
- `updatedBy` propagation: join with a fictional display name → create a record through `SchemaForm` → assert `record.updatedBy` equals that name (Req 13.10, 3.15).
- Contrast: jsdom computed style is not used (it does not resolve custom properties reliably). The test reads `src/theme.css` as text with `fs.readFileSync`, extracts the `:root { ... }` block, and parses declarations with a regex such as `/(--lk-[a-z0-9-]+)\s*:\s*([^;]+);/g`. For every token named by any `CONTRAST_PAIRS` entry the test fails if the token is missing, or if its value does not match `/^#[0-9a-fA-F]{6}$/` (6-digit hex only; `rgb()`, `hsl()`, `var()`, named colours and `#rgb` are rejected). It then asserts `contrastRatio(fg, bg) >= pair.min` for each pair (4.5 for `normal-text`, 3 for `large-text-or-ui`). Only the declared pairs are checked, not a cross-product of every token (Req 13.6, 2.3). A second small test asserts `CONTRAST_PAIRS` includes the five SyncGhost state colours on surface.
- Provider readiness: render `LanternProvider` with a `LocalStore` whose `ready()` is held on a deferred promise (via a test-injected store factory or a wrapped `fake-indexeddb`); assert the `role="status"` element with text "Opening local data…" is shown and children are not rendered; resolve and assert children appear and `sync.start()` was called after ready. A rejecting `ready()` shows a `role="alert"` and children are not rendered.
- Provider StrictMode: mount `<React.StrictMode><LanternProvider>…</LanternProvider></React.StrictMode>` against `fake-indexeddb`, wait for children, write records via `store.create`, unmount, mount again (same space code), wait for children, and assert the records written before unmount are visible through `useRecords`/`store.list`. Also assert no more than one `LocalStore` for the space code is open at a time (no IndexedDB "blocked" event) and that no React "state update on unmounted component" warning is logged.
- `SchemaForm` update mode, late record: render with `recordId` of a record that does not exist yet, then write the record with `store.create` after mount; assert the form fields fill with the record's values and submit becomes enabled.
- `SchemaForm` update mode, remote change while editing: seed a record with two fields, edit field A in the form, then apply a remote-style change to field B (a second `LocalStore` update or a Yjs update applied to the same document); assert field A still shows the user's edit, field B shows the new value, and submit sends only field A.
- `formatValue` example tests covering photo (returns a non-string, non-data-URL shape), geo rounding, multiselect join, null → "empty" (Req 13.11, 16); `RecordList`/`RecordHistory` tests asserting the rendered DOM never contains a `data:image` string as text content.
- All fixtures use clearly fictional names/places (e.g. "Riverbend Shelter", "A. Fenwick") per Req 13.7 and the repo-wide no-real-data rule.

### Why PBT applies here, and why it's bounded to five properties

`statusLabel`, `toFormInput`/`fromFormInput`, and `compressPhoto` are pure functions with large input spaces (arbitrary status/pendingCount combinations, arbitrary field-typed values, arbitrary encoder behavior) where round-trip and invariant properties are the right tool, matching the two Core additions' own pure, already-PBT-covered style. Everything else in this spec — provider lifecycle, ARIA wiring, keyboard activation, focus movement, rendered row/button structure, clipboard/geolocation fallback text — is DOM and React behavior tied to specific component structure, not a "for all inputs" claim; these are covered by `@testing-library/react` component tests instead, per the design's own PBT-applicability rule (UI rendering and interaction fall outside PBT's useful range).
