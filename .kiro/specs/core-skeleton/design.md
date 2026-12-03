# Design Document: Lantern Kit Core Skeleton

## Overview

This design covers the offline-first data layer in `packages/core` and the stateless sync server in `server`. UI (`packages/ui`) and the demo apps are out of scope. The core delivers:

- Schema-defined records with validation, no hand-written validation code.
- A local-first store: one Yjs document per space, persisted to IndexedDB via `y-indexeddb`, with tombstone soft deletes and a per-field edit history that never loses an edit.
- A background sync client pushing/pulling Yjs updates over a stateless HTTP endpoint, with honest sync status (synced / pending / syncing / offline / error), exponential backoff, and an airplane-mode switch that guarantees zero network requests.
- Code-based shared spaces (base32, ≥10 chars, join is local-only, no accounts).
- A property-based test suite (fast-check) proving convergence, no-data-loss, idempotence, validation acceptance, persistence round-trip, and honest status accounting.

All design decisions below follow the architecture the user has already chosen; alternatives are not considered.

### Design decisions and rationale

| Decision | Rationale |
|---|---|
| One Y.Doc per space | A space is the unit of sharing; scoping sync traffic to `:space` falls out naturally, and a space's data can be loaded/discarded independently. |
| `fields` and `history` nested inside the record's Y.Map | Yjs merges nested structures per-key, so concurrent edits to different fields of one record merge cleanly; history is an append-only Y.Array colocated with the record so tombstoning a record cannot orphan its history. |
| Per-field revision counter + `baseRev` on history entries | Gives a deterministic, replica-independent way to detect concurrent same-field edits (two entries, same `baseRev`, different values) without interpreting Yjs internals. |
| Merged flag derived at read time, not stored | Deriving from history keeps pulls free of local writes (so `pendingCount` stays honest) and lets the flag clear after someone edits or restores the field. |
| `pendingCount` counted from transaction origins | Local transactions (origin ≠ `"remote"`) are the only ones a user caused; remote-apply transactions must never count as pending. This makes honest status a bookkeeping rule, not a guess. |
| Server exposes `handleSync(store, space, body)` as a pure function behind a `SyncStore` interface | Makes the server logic fully property-testable with an in-memory store and lets the same code run behind a thin HTTP entry locally or as a serverless function. |
| Injectable fetch wrapper | Airplane mode becomes one boolean check in a single choke point; zero network requests while on is provable by counting calls through the wrapper. |

## Architecture

```mermaid
flowchart LR
  subgraph Device["Device (browser)"]
    App["App code (out of scope)"]
    CoreAPI["core: LocalStore / SpaceManager"]
    Yjs["Y.Doc (one per space)"]
    IDB["IndexedDB (y-indexeddb)"]
    SC["core: SyncClient"]
    FWrap["fetch wrapper (airplane gate)"]
    App --> CoreAPI
    CoreAPI --> Yjs
    Yjs -- "every change" --> IDB
    Yjs -- "origin != remote" --> SC
    SC <--> FWrap
  end
  FWrap -- "POST /api/sync/:space" --> HTTP["server: HTTP entry (8787 / serverless)"]
  HTTP --> HS["handleSync(store, space, body)"]
  HS --> MemStore["InMemorySyncStore (tests)"]
  HS --> PGStore["PostgresSyncStore"]
  PGStore --> PG[("Postgres: updates table (bytea, append-only)")]
```

Dependency direction (enforced by workspace layout, `core` imports nothing from `ui`/apps):

`apps/* → @lantern-kit/ui → @lantern-kit/core → external deps (yjs, y-indexeddb, lib0)`

`server` depends only on `yjs` (binary utilities), its HTTP runtime, and `pg`. It never imports `@lantern-kit/core`.

### Modules in `packages/core/src`

| Module | Responsibility | Primary export |
|---|---|---|
| `types.ts` | All shared types: `FieldSpec`, `CollectionSpec`, `SchemaSpec`, `RecordData`, `HistoryEntry`, `SyncStatus`, `SpaceInfo` | types (no runtime) |
| `schema.ts` | Schema parsing + validation; `conforms(collection, recordValue): boolean` oracle | `parseSchema`, `validateRecord` |
| `records.ts` | Create/update/delete operations on the Y.Doc; metadata assignment; id generation; derived merged-field computation | `createRecord`, `updateRecord`, `deleteRecord`, `restoreEntry`, `mergedFields` |
| `history.ts` | History append, per-field revision counters, history reads | `appendHistory`, `getHistory` |
| `store.ts` | `LocalStore`: owns the Y.Doc per space, y-indexeddb binding, reactive subscriptions (observe-based), routes writes through validation | `LocalStore` class |
| `spaces.ts` | Space code generation (Web Crypto), local join, persistence of code + display name | `SpaceManager` |
| `sync-client.ts` | Push/pull loop, `lastServerStateVector`, pending counting, backoff, airplane gate | `SyncClient` class |
| `status.ts` | Sync status state machine (pure transition function) | `nextStatus`, types |
| `codec.ts` | base64 ↔ Uint8Array | `toBase64`, `fromBase64` |
| `index.ts` | Barrel | — |

`server/src` layout:

| Module | Responsibility |
|---|---|
| `sync-store.ts` | `SyncStore` interface, `InMemorySyncStore`, `PostgresSyncStore` |
| `handle-sync.ts` | Pure `handleSync(store, space, body)` |
| `http.ts` | Thin HTTP entry (Node `http` locally on port 8787; adapter for serverless), CORS, space-code check |
| `db.ts` | Postgres connection + migrations (single `updates` table) |

## Components and Interfaces

### 3.1 Schema (`schema.ts`)

```ts
export type FieldType =
  | 'text' | 'longtext' | 'number' | 'select' | 'multiselect'
  | 'boolean' | 'date' | 'geo' | 'photo';

export interface FieldSpec {
  name: string;              // non-empty, unique within collection
  type: FieldType;
  label: string;             // human-readable, non-empty
  required: boolean;
  options?: string[];        // required for select/multiselect, >= 1 entry
}

export interface CollectionSpec { name: string; fields: FieldSpec[] }
export interface SchemaSpec   { collections: CollectionSpec[] }

/** Parses and validates. Throws SchemaError naming the offending
 *  collection / field / constraint (Requirement 1.3). */
export function parseSchema(input: unknown): SchemaError | SchemaSpec;

/** Oracle used by both the store and the PBT suite (Requirement 1.14). */
export function conforms(collection: CollectionSpec,
                         record: RecordData): { ok: true } | { ok: false; field: string; constraint: string };

/** Store-facing wrapper; returns a descriptive per-field error (Req 1.5–1.13). */
export function validateRecord(collection: CollectionSpec,
                               record: RecordData): ValidationResult;
```

Validation rules (all enforced in `conforms`, generated as edge cases in the PBT suite):

- `text`/`longtext`: string.
- `number`: finite number (reject NaN, ±Infinity).
- `select`: value ∈ `options`.
- `multiselect`: array, every entry ∈ `options`.
- `boolean`: boolean.
- `date`: valid date (ISO string parseable by `Date`, non-NaN).
- `geo`: `{ lat: number, lng: number }` with −90 ≤ lat ≤ 90, −180 ≤ lng ≤ 180, both finite. Absent is allowed unless required.
- `photo`: JPEG data URL (`data:image/jpeg;base64,...`), decoded payload ≤ 150 KB. Absent allowed unless required.
- `required`: present and non-empty at creation (empty string, `null`, `undefined`, empty array for multiselect all fail).

### 3.2 Data model on the Y.Doc (`types.ts`, `store.ts`, `history.ts`)

One `Y.Doc` per space. Top level — each collection is its own **root-level** Yjs type (no shared parent map):

```
doc.getMap(`collection:${collectionName}`): Y.Map<recordId, RecordMap>   // one root type per collection
RecordMap = Y.Map {
  id: string
  createdAt: number          // epoch ms
  createdBy: string          // display name
  updatedAt: number
  updatedBy: string
  deleted: boolean            // tombstone
  fields: Y.Map<fieldName, FieldValue>
  history: Y.Array<HistoryEntry>
  revs: Y.Map<fieldName, number>   // per-field revision counters
}
```

**Why root-level collection types.** A collection must NOT be a nested entry of a shared `collections` root map: when two replicas concurrently set the same key of that root map to two different freshly-created `Y.Map`s (each replica creating the collection's first record), Yjs map conflict resolution keeps only one nested map, silently discarding the loser and every record inside it. Yjs integrates same-named root types across replicas, so `collection:<name>` roots merge: concurrent first-record creation on two replicas converges with both records alive (the harness regression test covers exactly this).

```ts
export interface HistoryEntry {
  field: string;
  oldValue: FieldValue | null;
  newValue: FieldValue | null;
  by: string;               // display name of editor
  at: number;                // epoch ms
  baseRev: number;          // revision of `field` this edit started from
}
```

**Merged_Flag is derived, never stored.** The Y.Doc holds no `merged` state. A field is merged when, scanning its history entries, two entries share the same `baseRev` but carry different `newValue`s, and no later edit to that field has a higher `baseRev`. Deriving at read time keeps remote-update application free of local writes, so `pendingCount` stays honest (a pull never creates a local transaction that would count as pending), and the flag clears naturally once someone edits or restores the field, bumping its revision past the conflicted pair. The derivation is a pure function of the history array, so every replica computes it identically from the same converged history.

**Revision counters.** Each field of each record carries a monotonically increasing revision, stored as a plain number in the record map as `revs: Y.Map<fieldName, number>` (incremented inside the same Yjs transaction as the field write).

**Concurrent same-field detection (Merged_Flag, derived).** `mergedFields(recordMap)` is a pure read over the history array: a field is merged exactly when it has two history entries sharing the same `baseRev` with different `newValue`s and no later entry for that field with a higher `baseRev`. The *current* value of the field is whatever `fields.get(field)` resolves to — Yjs resolves concurrent Y.Map writes deterministically, so every replica sees the same winner. The derivation never mutates the document and is recomputed on every read, so it clears automatically when a later edit or restore to that field increments the revision past the conflicted pair.

**Restore.** `restoreEntry(store, collection, recordId, historyIndex, { which })` reads the chosen entry's `newValue` (default) or `oldValue` and applies it via the normal `updateRecord` path — a brand-new edit, new history entry, `revs` incremented, `updatedAt/By` set. Restoring `newValue` (default) lets the losing concurrent value be brought back; `which: 'oldValue'` restores the prior value. Old entries are never mutated (Requirement 3.6). A restore also bumps the field's revision, so any derived merged flag on that field clears.

### 3.3 LocalStore (`store.ts`)

```ts
export interface LocalStoreEvents {
  (ev: 'records', collection: string): void;   // record set changed
  (ev: 'status'): void;                          // delegated from SyncClient
}

export class LocalStore {
  constructor(opts: {
    space: string;                 // space code
    schema: SchemaSpec;
    displayName: string;           // for createdBy/updatedBy/history 'by'
    indexedDbFactory?: IDBFactory; // injected: real or fake-indexeddb
  });

  create(collection: string, values: Partial<RecordValues>):
    RecordData | SchemaWriteError;                 // Req 2.3–2.8, 1.4–1.13
  update(collection: string, id: string, values: Partial<RecordValues>):
    RecordData | SchemaWriteError | NotFoundError;
  delete(collection: string, id: string): void;     // tombstone, Req 2.5
  restoreEntry(collection: string, id: string, historyIndex: number,
    opts?: { which?: 'newValue' | 'oldValue' }): RecordData | Error;
  get(collection: string, id: string): RecordData | null;   // tombstoned -> null
  list(collection: string, opts?: { includeDeleted?: boolean }): RecordData[];
  getHistory(collection: string, id: string): HistoryEntry[]; // works for tombstoned
  getMergedFields(collection: string, id: string): string[];  // derived from history
  subscribe(collection: string, cb: () => void): () => void;  // reactive for ui
  doc: Y.Doc;                     // exposed for SyncClient
}
```

Write path (create/update): validate → open `doc.transact()` → apply field writes → bump `revs[field]` → append `HistoryEntry` (old = prior value, new = written value, `baseRev` = pre-increment revision) → set metadata → commit. y-indexeddb's observer flushes to IndexedDB on every transaction. The transaction is synchronous-local: no network is consulted, ever (Requirements 2.3, 2.4).

**Ids.** `crypto.randomUUID()` — unique across replicas (Requirement 2.9) with no coordination.

**Persistence round-trip.** y-indexeddb persists the full doc; on relaunch, `LocalStore` re-opens the same IndexedDB database name derived from the space code and Yjs state is restored byte-identically. The PBT suite verifies in Node using `fake-indexeddb` (Req 7.6).

### 3.4 Spaces (`spaces.ts`)

```ts
export class SpaceManager {
  /** Generate a space code: 16 chars of base32 (A–Z, 2–7), from Web Crypto
   *  getRandomValues (Req 6.1). */
  static generateCode(): Promise<string>;

  /** Join: validate code (base32, len >= 10) and display name (non-empty),
   *  persist { code, displayName } to localStorage key 'lantern.spaces'.
   *  Zero network (Req 6.2–6.4). */
  join(code: string, displayName: string): SpaceInfo | SpaceCodeError;

  current(): SpaceInfo | null;      // available on relaunch
  list(): SpaceInfo[];
  leave(code: string): void;
}

export interface SpaceInfo { code: string; displayName: string; joinedAt: number }
```

Base32 alphabet: `ABCDEFGHIJKLMNOPQRSTUVWXYZ234567` (RFC 4648, no padding). `isValidSpaceCode(s) = /^[A-Z2-7]{10,}$/`.

### 3.5 Sync client (`sync-client.ts`, `status.ts`)

```ts
export type SyncStatus =
  | { state: 'synced' }
  | { state: 'pending'; count: number }   // count = unsynced local changes
  | { state: 'syncing' }
  | { state: 'offline' }
  | { state: 'error'; reason: string };

export class SyncClient {
  constructor(opts: {
    store: LocalStore;
    space: string;
    serverUrl: string;                 // e.g. http://localhost:8787
    fetchImpl?: typeof fetch;          // injectable; default goes through airplane gate
    timers?: { setInterval, setTimeout, clear };  // injectable for tests
  });

  start(): void; stop(): void;
  get status(): SyncStatus;
  get pendingCount(): number;
  setAirplaneMode(on: boolean): void;  // Req 5.7–5.10
}
```

**Push.** On any doc transaction with origin ≠ `"remote"` (and at most every 5 s while changes exist and online — Req 4.6): `update = Y.encodeStateAsUpdate(doc, this.lastServerStateVector)`.

**Pull.** Every 15 s and on `window.focus` (Req 4.7). Pull is the same POST with the `update` field omitted; it is also piggybacked on every push.

**Request body.** When `pendingCount > 0`, the body carries both fields; when `pendingCount === 0`, the body omits `update` entirely (pull-only request):

```json
{ "stateVector": "<base64 of Y.encodeStateVector(doc)>" }
```

**Apply.** Response `{ update, stateVector }` → `Y.applyUpdate(doc, fromBase64(update), 'remote')` → `lastServerStateVector = fromBase64(stateVector)` (persisted to localStorage alongside the space so restarts don't re-download).

**Pending accounting with in-flight snapshot.** When a push starts, snapshot the current `pendingCount` (`inFlightCount`). On push success, subtract only `inFlightCount`; any local transactions that happened while the push was in flight remain pending for the next cycle. Status honesty (Req 5.6): `synced` is only emitted when `pendingCount === 0` and no request is in flight.

**Status state machine** (`status.ts`, pure function `nextStatus(current, event)`):

```
events: LOCAL_CHANGE | PUSH_START | PULL_START | SUCCESS | NO_RESPONSE | HTTP_ERROR | AIRPLANE_ON | AIRPLANE_OFF

synced  --LOCAL_CHANGE--> pending(count)
pending --PUSH_START/PULL_START--> syncing (count retained for rollback)
syncing --SUCCESS(ack)--> synced (if pendingCount==0) else pending(count)
syncing --NO_RESPONSE--> offline  (navigator.onLine false also forces offline)
syncing --HTTP_ERROR(4xx/5xx)--> error(reason)
offline/error --retry timer or SUCCESS--> syncing
AIRPLANE_ON from any state --> offline (pendingCount is NOT folded into the status; it stays available via SyncClient.pendingCount; no requests)
AIRPLANE_OFF --> retry within 5 s (Req 5.9); if pendingCount > 0, resume as pending until the push starts
```

The five honest states are the only statuses ever emitted; the pending count is always a separate, independently readable number, never a substitute for one of them.

**Backoff.** On failure, retry at 2 s, 4 s, 8 s, … doubling, capped at 60 s (Req 4.8). Reset on success. Errors are captured into the status object; `SyncClient` never throws to the UI (Req 4.9) — all failures land in `{ state: 'error', reason }` or `offline`.

**Airplane mode / fetch wrapper.** A single wrapper `gatedFetch` wraps `fetchImpl`:

```ts
function gatedFetch(fetchImpl: typeof fetch, isAirplane: () => boolean) {
  return (input: RequestInfo, init?: RequestInit): Promise<Response> => {
    if (isAirplane()) return Promise.reject(new AirplaneModeError());
    return fetchImpl(input, init);
  };
}
```

Every network call in `SyncClient` goes through it. While the flag is on, push/pull loops are suspended (the rejection is swallowed into status, not thrown), the reported status is `offline` (with `pendingCount` still readable separately), and `LocalStore` is untouched by the flag — all user actions complete (Req 5.10). When disabled, the retry timer fires within 5 s.

**Scoping.** All traffic goes to `POST {serverUrl}/api/sync/{spaceCode}` (Req 6.5).

### 3.6 Server

**SyncStore interface:**

```ts
export interface SyncStore {
  /** Append raw update blobs for a space. */
  append(space: string, blobs: Uint8Array[]): Promise<void>;
  /** All stored (un-compacted) blobs for a space, in insertion order. */
  readAll(space: string): Promise<Uint8Array[]>;
  /** Replace many rows with one merged blob, atomically. */
  compact(space: string): Promise<void>;
}
```

**Postgres store.** Table:

```sql
CREATE TABLE IF NOT EXISTS updates (
  id         BIGSERIAL PRIMARY KEY,
  space      TEXT        NOT NULL,
  data       BYTEA       NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS updates_space_idx ON updates (space, id);
```

- `append`: one `INSERT ... VALUES (unnest)` per request.
- `readAll`: `SELECT data FROM updates WHERE space = $1 ORDER BY id`.
- `compact`: in a single transaction: `SELECT` all rows for the space **remembering the max `id` read**, `Y.mergeUpdates(...)` in memory, `DELETE` only rows with `id <= maxIdRead`, `INSERT` the merged blob. A row concurrently appended between the read and the delete has `id > maxIdRead` and is never lost. Triggered when a space exceeds 200 rows (checked opportunistically on append). Nothing is compacted away before the merged blob is durably inserted (Req 4.10).

**handleSync (pure):**

```ts
export function handleSync(store: SyncStore): (space: string, body: unknown) =>
  Promise<{ code: 200; update: string; stateVector: string } | { code: 400 | 500; error: string }>;
```

Behavior:

1. Validate `space` against `/^[A-Z2-7]{10,}$/` → else 400 (Req 6.6). Valid code proceeds normally (Req 6.7).
2. Parse body: `{ update?: string, stateVector: string }` (base64; `update` optional) → else 400.
3. **Skip the append when `update` is missing, or decodes to an update that contains no changes** (pull-only request): do not append anything and do not run the compaction check; jump straight to step 5 (read all stored blobs) — the skip path is: skip append → read all stored blobs → merge/diff → respond.
4. `store.append(space, [fromBase64(body.update)])`; run compaction check.
5. Read all blobs, `merged = Y.mergeUpdates(...allBlobs)` — note: after compaction, readAll returns few blobs; merging is idempotent (see Idempotence property).
6. `clientDiff = Y.diffUpdate(merged, fromBase64(body.stateVector))` (only what the client's state vector says it lacks — Req 4.2).
7. `serverSV = Y.encodeStateVectorFromUpdate(merged)`; respond `{ update: toBase64(clientDiff), stateVector: toBase64(serverSV) }`.

The server uses only `mergeUpdates`, `diffUpdate`, `encodeStateVectorFromUpdate` from Yjs (Req 4.4). It never decodes or interprets record contents — updates are opaque byte blobs at the value level (Req 4.3); this is a hard architectural constraint, verified by review and by the server having no import path that can read doc contents.

**HTTP entry.** A thin adapter: locally, Node `http` server on port 8787 with permissive CORS for the app origins; the same `handleSync` closure also runs as a serverless function handler (e.g. Vercel/Netlify style `export default async (req, res) => ...`), where the Postgres connection is a pooled connection created per invocation. No in-memory session state; any instance serves any space (Req 4.5, serverless deployability). Statelessness means: no instance caches space data across requests (the `InMemorySyncStore` is used only in tests).

## Data Models

### Wire shapes

```
POST /api/sync/:space
Request (push, pendingCount > 0):
  { "update": string /*base64 Yjs update*/, "stateVector": string /*base64 SV*/ }
Request (pull-only, pendingCount == 0):
  { "stateVector": string /*base64 SV*/ }
Response 200: { "update": string /*base64 diff*/, "stateVector": string /*base64 server SV*/ }
Response 400: { "error": string }
Response 500: { "error": string }
```

### FieldValue (wire/plain form)

```ts
type FieldValue =
  | string                       // text, longtext, select (single option), date (ISO)
  | number                       // number
  | boolean
  | string[]                     // multiselect
  | { lat: number; lng: number } // geo
  | string;                      // photo: data URL
```

Plain `RecordData` (what `store.get` returns, flattened for reactive consumers):

```ts
interface RecordData {
  id: string; createdAt: number; createdBy: string;
  updatedAt: number; updatedBy: string; deleted: boolean;
  collection: string;
  values: Record<string, FieldValue>;   // schema fields
  mergedFields: string[];               // derived at read time from history
}
```

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

All properties run as fast-check property tests (min 200 runs each, fixed seed in CI), in files named `*.prop.test.ts`, using a shared multi-replica harness.

### Harness (`test/harness.ts`)

- N in-memory `LocalStore` replicas sharing one logical space (fake-indexeddb or in-memory Yjs persistence).
- Operation generator: `fc.record` of random ops — `create(collection, randomFieldValues)`, `update(recordId, field, value)`, `delete(recordId)`, `restoreEntry(recordId, entryIndex, { which })` — with fictional fixtures (names like "Caspar Spectre", "Moira Boglarka", locations "Whispering Fen Shelter").
- Delivery scheduler: collects Yjs updates from each replica, then delivers them to the others in a random order, with random duplication (an update applied twice) and random partitions (a subset of replicas isolated, later healed).

### Property 1: Validation-acceptance

For any generated schema and candidate record, the Local_Store accepts the record (create or update succeeds) exactly when the record conforms to the schema oracle, and every rejection names the failing field and constraint.

**Validates: Requirements 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, 1.11, 1.12, 1.13, 1.14**

### Property 2: Persistence round-trip (with metadata and id uniqueness)

For any sequence of generated local operations, saving the Y.Doc to IndexedDB and reloading yields a document equal to the in-memory one (all records, fields, history, tombstones), every created record carries correct `createdAt/By/updatedAt/By`, and all generated record ids are pairwise distinct.

**Validates: Requirements 2.1, 2.2, 2.5, 2.6, 2.7, 2.8, 2.9, 7.5**

### Property 3: No-lost-edits (history append-only)

For any set of operations applied across replicas under the adversarial delivery scheduler, after convergence every edit performed on any device appears in the merged history of the edited record (as an entry with the edited value), history arrays only ever grow (history arrays only ever grow — restoreEntry appends, never mutates), and tombstoned records retain their full history.

**Validates: Requirements 3.1, 3.2, 3.6, 3.7**

### Property 4: Concurrent-different-fields

For any record and any two distinct fields, when two replicas concurrently edit different fields and updates are exchanged, both new values survive in the merged record.

**Validates: Requirements 3.8**

### Property 5: Concurrent-same-field (derived merged flag)

For any record and field, when two replicas concurrently edit the same field, after exchanging updates every replica resolves to the same winning value, and the derived merged flag is computed identically on every replica from history alone (two entries with the same `baseRev` and different `newValue`s, with no later edit to that field carrying a higher `baseRev`), with no stored merged state anywhere in the document; the losing value is retained as a History_Entry on every replica; and the derived flag clears on every replica once any later edit or restore to that field occurs.

**Validates: Requirements 3.3, 3.4, 3.5, 3.9**

### Property 6: Convergence

For any generated operation sequences on N replicas and any delivery order (including reordering, duplication, and partition-then-heal), once all updates have been exchanged, all replicas hold identical document state (records, fields, history, revision counters); consequently the derived merged flags, being pure functions of history, are identical on all replicas.

**Validates: Requirements 4.11**

### Property 7: Idempotence

For any Yjs update U and any document state D, applying U to D twice yields the same state as applying it once (f(D,U) = f(f(D,U),U)); likewise delivering duplicate updates in the scheduler leaves replicas converged to the same state as delivering each once.

**Validates: Requirements 4.12**

### Property 8: Server round-trip

For any set of client updates pushed to `handleSync` (with the in-memory SyncStore) in any order, with arbitrary duplicates, the merged result of the server's returned diffs, applied to a fresh replica, equals the result of `Y.mergeUpdates` applied to the same updates directly; the server's returned state vector is consistent with the merged update.

**Validates: Requirements 4.1, 4.2, 4.10, 4.13**

### Property 9: Pending-accounting (in-flight snapshot, status honesty)

For any generated sequence of local operations and a deterministic mock server, after a successful sync cycle with no new local writes `pendingCount` is 0 and status is `synced`; edits made while a push is in flight survive as pending (the success subtracts only the snapshot of `pendingCount` taken at push start, so the in-flight edits remain counted); at every intermediate point, status is never `synced` while `pendingCount > 0`, and `pendingCount` equals the number of local (non-`remote`-origin) transactions not yet covered by an acknowledged push.

**Validates: Requirements 4.14, 5.1, 5.2, 5.3, 5.6**

### Property 10: Airplane-mode zero-requests

For any interleaving of generated local operations and airplane-mode toggles, while airplane mode is enabled the fetch wrapper performs zero network calls (mock fetch counts invocations) and all local operations complete successfully.

**Validates: Requirements 5.7, 5.8, 5.10**

### Property 11: Space-code validity

For any generated join attempt, `SpaceManager.join` accepts exactly the codes matching `/^[A-Z2-7]{10,}$/` and rejects all others; all generated codes are valid, unique across calls, and 16 chars long; `handleSync` returns HTTP 400 for exactly the invalid codes.

**Validates: Requirements 6.1, 6.2, 6.6, 6.7**

## Error Handling

### Offline vs HTTP errors (client)

- **No response / network failure / `navigator.onLine === false`** → status `offline`; retry with backoff 2s→4s→…→60s. Local actions unaffected (Req 5.4).
- **HTTP 4xx/5xx** → status `error` with `reason` exposed on the status object; backoff continues (Req 5.5). A 400 (bad space code / body) surfaces the server's error string.
- **AirplaneModeError** from the fetch gate → swallowed; loop paused; status shows `offline` while `pendingCount` remains separately available. Never shown as `error` (airplane mode is intentional, not a failure).
- The SyncClient catches everything from `fetch`/apply/persist and funnels it into status. No exception ever propagates to UI code (Req 4.9).

### Store-level

- **Schema errors at startup** (Req 1.3): `parseSchema` throws (or returns) a `SchemaError` naming the invalid collection, field, or constraint before any store is constructed; the app surfaces it at boot.
- **Validation errors on write** (Req 1.5–1.13): `{ field, constraint }` returned from `create`/`update`; nothing is written, document unchanged (rejection is atomic — validation happens before the transaction).
- **Not-found records** on update/delete/restoreEntry: typed `NotFoundError`, no mutation.
- **Duplicate update application**: Yjs updates are idempotent by construction; re-apply is a no-op (Property 7).

### Server-level

- **Invalid `:space`** (short or non-base32) → 400 before any store access (Req 6.6).
- **Malformed body** (missing/undecodable `stateVector`, undecodable base64, or wrong shape) → 400. A missing `update` is a valid pull-only request, not an error; an `update` that decodes but carries no changes is likewise skipped, not rejected.
- **Postgres failure** → 500 with a generic error string; no partial append (single statement/transaction).
- **Compaction crash-safety**: compaction is one transaction; a crash mid-compaction leaves the original rows intact (nothing compacted away before the merged blob is durably inserted).
- Server never interprets update contents, so it cannot produce domain-level errors — only transport and storage errors.

## Testing Strategy

Dual approach: property-based tests for universal behavior, example-based unit/integration tests for wiring, transitions, and edge conditions.

### Property-based tests (fast-check, `*.prop.test.ts`, ≥200 runs, fixed CI seed)

One test per property in the Correctness Properties section above, each tagged:

```
// Feature: core-skeleton, Property 1: Validation-acceptance
// Feature: core-skeleton, Property 2: Persistence round-trip
// ... etc.
```

Library: `fast-check` (already the mandated PBT tool). File layout in `packages/core/src` (colocated, Req 7.1):

- `schema.prop.test.ts` — Property 1
- `store.prop.test.ts` — Properties 2, 3
- `history.prop.test.ts` — Properties 4, 5
- `sync.prop.test.ts` — Properties 6, 7, 9, 10
- `spaces.prop.test.ts` — Property 11
- `server/handle-sync.prop.test.ts` (in `server`) — Property 8 (in-memory store)

`fake-indexeddb` provides IndexedDB in Node for Properties 2, 3, and the harness (Req 7.6).

### Unit / integration tests (example-based, `*.test.ts`)

- Status machine transitions: each event/edge from the table in §3.5, using Vitest fake timers (push within 5 s, pull every 15 s, backoff 2/4/8/…/60 cap, airplane-on → `offline` with pendingCount still readable, airplane resume within 5 s — Req 4.6–4.8, 5.8, 5.9).
- Airplane toggle: mock fetch counter stays at 0 while on; requests resume after off (complements Property 10).
- Pull-only body: client omits `update` when pendingCount is 0; server skips append on missing/empty update.
- Space join: localStorage round-trip across "relaunch", no network calls observed (Req 6.3, 6.4).
- Server HTTP (supertest or plain fetch against the local entry): 200 happy path (push), 200 pull-only (body without `update`, no store write), 400 invalid space, 400 malformed body, 400 invalid base64, append/compact cycle over the 200-row threshold, including a compaction running while a new row is appended (the new row survives) (Postgres store against a test database or transaction-rollback).
- Smoke: `npm test` at root runs all workspaces; TypeScript strict compile passes with zero `any` at trust boundaries (Req 7.7).

### Why PBT applies

The system is dominated by pure or mock-injectable logic with large input spaces: schema/record validation, CRDT merge under arbitrary delivery orders, update idempotence, server merge/diff, pending accounting. Universal quantification over generated inputs is exactly the right tool; UI rendering is out of scope for this spec.

### Dependencies (kept deliberately small)

| Package | Where | Why | Alternative rejected |
|---|---|---|---|
| `yjs` | core, server | CRDT engine, binary utilities | — |
| `y-indexeddb` | core | IndexedDB persistence | hand-rolled (steering prefers proven platform glue) |
| `lib0` | core | already a yjs transitive dep; used for base64 (`encoding.js`) and timer helpers | separate base64 lib (no new dep) |
| `fake-indexeddb` | core (dev) | IndexedDB in Node for PBT | jsdom (heavier) |
| `fast-check` | core, server (dev) | mandated PBT library | — |
| `vitest` | all (dev) | mandated test runner | — |
| `pg` | server | Postgres driver | — |
| `typescript` (dev) | all | strict compilation | — |

No UI deps, no state managers, no HTTP frameworks on the server (plain `http` adapter; a framework would need a stronger reason than convenience).

## Requirements → Modules Map

| Requirement | Module(s) |
|---|---|
| 1 Schema Definition | `schema.ts`, `types.ts` (validation in `store.ts` write path) |
| 2 Local-First Store | `store.ts`, `records.ts`, `y-indexeddb` binding |
| 3 Edit History | `history.ts`, `records.ts` (restoreEntry, derived merged fields) |
| 4 Sync | `sync-client.ts` (client), `server/handle-sync.ts`, `server/sync-store.ts`, `server/http.ts` |
| 5 Sync Status | `status.ts`, `sync-client.ts` (airplane gate, backoff) |
| 6 Spaces | `spaces.ts`, `server/http.ts` (400 check) |
| 7 Testing & Hygiene | `test/harness.ts`, all `*.prop.test.ts` / `*.test.ts`, tsconfig |

## Glossary

Inherits the glossary from requirements.md (Core, Sync_Server, Schema, Field_Type, Record, Tombstone, History_Entry, State_Vector, Yjs_Update, Sync_Status, Airplane_Mode, Space, Merged_Flag, PBT). No additional terms.
