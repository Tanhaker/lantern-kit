# Implementation Plan: Lantern Kit Core Skeleton

## Overview

Build the offline-first data layer in `packages/core` (schema, Yjs/IndexedDB local store, history, sync client, status, spaces) and the stateless sync server in `server` (in-memory + Postgres stores, pure `handleSync`, HTTP entry). UI and demo apps are out of scope. Implementation is TypeScript strict throughout; correctness is proven by fast-check property tests (≥200 runs, fixed seed) colocated with the code, plus example-based unit tests for timing, status transitions, and HTTP wiring.

Tasks build incrementally: workspace scaffolding, then schema, then the local store/history, then the multi-replica test harness, then the server (in-memory, then Postgres + HTTP), then the sync client/status/airplane gate, then spaces, ending in a full verification checkpoint. Each property-test task sits immediately after the code it tests.

## Tasks

- [x] 1. Set up npm workspaces, packages, and TypeScript/Vitest tooling
  - Create root `package.json` with npm workspaces for `packages/core` and `server` (only these two; `packages/ui` and `apps/*` are out of scope)
  - Create `packages/core/package.json` (name `@lantern-kit/core`, exports `src/index.ts`) with runtime deps `yjs`, `y-indexeddb`, `lib0` and dev deps `typescript`, `vitest`, `fast-check`, `fake-indexeddb`
  - Create `server/package.json` with deps `yjs`, `pg` and dev deps `typescript`, `vitest`, `fast-check`, `@types/node`, `@types/pg`
  - Add a shared strict `tsconfig.json` per workspace (root base config: `strict: true`, `noUncheckedIndexedAccess: true`, ES2022, NodeNext or bundler resolution as fits each workspace)
  - Add a root `package.json` `test` script running `vitest --run` across workspaces (`npm test` at repo root runs all tests — Req 7.1)
  - Add a smoke `*.test.ts` in each workspace proving Vitest picks it up via `npm test` at root
  - Verify the TypeScript strict compile passes with zero errors
  - Covers: Req 7.1, 7.7

- [x] 2. Define shared types (`packages/core/src/types.ts`)
  - Create `FieldType`, `FieldSpec`, `CollectionSpec`, `SchemaSpec`, `FieldValue`, `RecordData`, `RecordValues`, `HistoryEntry`, `SyncStatus`, `SpaceInfo`, `SchemaError`, `SchemaWriteError`, `NotFoundError`, `AirplaneModeError`, `ValidationResult` exactly as specified in design §3.1–§3.5
  - No runtime code in this module; one primary export (the barrel re-exports it)
  - Covers: Req 1.1, 1.2, 5.1

- [x] 3. Implement schema parsing and validation (`packages/core/src/schema.ts`)
  - Implement `parseSchema(input: unknown): SchemaError | SchemaSpec` validating: non-empty unique field names, non-empty labels, types restricted to the nine field types, `options` present with ≥1 entry for select/multiselect (startup failure names the offending collection/field/constraint — Req 1.3)
  - Implement `conforms(collection, record)` oracle: text/longtext string; number finite (reject NaN, ±Infinity — Req 1.10); select value ∈ options (Req 1.6); multiselect array with every entry ∈ options (Req 1.7); boolean (Req 1.9); date parseable and non-NaN (Req 1.11); geo `{lat,lng}` with finite lat ∈ [−90,90] and lng ∈ [−180,180] when present (Req 1.12); photo JPEG data URL `data:image/jpeg;base64,...` with decoded payload ≤ 150 KB when present (Req 1.13); required fields present and non-empty at creation (empty string, null, undefined, empty multiselect array all fail — Req 1.8)
  - Implement `validateRecord` as the store-facing wrapper returning a descriptive per-field `{ field, constraint }` error (Req 1.5)
  - Validation of a write happens before the Yjs transaction; a rejected write leaves the document unchanged
  - Write example-based unit tests `schema.test.ts`: each field type's accept and reject cases, including geo boundary values (±90 / ±180), photo size boundary, duplicate field names, missing select options
  - Covers: Req 1.3–1.13

- [x] 4. Write property test for validation-acceptance (`packages/core/src/schema.prop.test.ts`)
  - **Property 1: Validation-acceptance** — for generated schemas and candidate records, the Local_Store accepts the record exactly when `conforms` accepts it, and every rejection names the failing field and constraint
  - fast-check, ≥200 runs, fixed seed; generators build schemas from the nine field types and records that conform or violate exactly one constraint
  - **Validates: Requirements 1.4–1.14**

- [x] 5. Implement record operations and history (`packages/core/src/records.ts`, `packages/core/src/history.ts`)
  - `createRecord` / `updateRecord` / `deleteRecord` operating on the Y.Doc structure from design §3.2: each collection is its own root-level type `doc.getMap(\`collection:${name}\`)` → per-record Y.Map with `id`, `createdAt`, `createdBy`, `updatedAt`, `updatedBy`, `deleted` tombstone, nested `fields` Y.Map, `history` Y.Array, `revs` Y.Map of per-field revision counters (root-level same-named types merge across replicas, avoiding the concurrent-nested-map loss found by Property 3)
  - Write path: validate → single `doc.transact()` → field writes → bump `revs[field]` → append `HistoryEntry` (old value, new value, `by`, `at`, `baseRev` = pre-increment revision) → set metadata (updatedAt/updatedBy on update; createdAt/createdBy on create — Req 2.7, 2.8)
  - `deleteRecord` sets `deleted: true` only; record data and history retained (Req 2.5)
  - Ids from `crypto.randomUUID()` (Req 2.9)
  - `restoreEntry` reads `newValue` (default) or `oldValue` from the chosen history entry and applies it through the normal update path: new history entry, revision bumped, metadata updated, old entries never mutated; the revision bump clears any derived merged flag on that field (Req 3.6)
  - `mergedFields(recordMap)` pure derivation: a field is merged exactly when two history entries share the same `baseRev` with different `newValue`s and no later entry for that field has a higher `baseRev`; never mutates the document
  - `getHistory`, `appendHistory` helpers in `history.ts`
  - Write example-based unit tests `records.test.ts` / `history.test.ts`: metadata assignment, tombstone retention, restore-either-value, merged-flag derivation and clearing after a later edit
  - Covers: Req 2.5, 2.6, 2.7, 2.8, 2.9, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6

- [x] 6. Implement LocalStore with y-indexeddb persistence (`packages/core/src/store.ts`)
  - `LocalStore` class per design §3.3: constructor takes `space`, `schema`, `displayName`, injectable `indexedDbFactory`; owns one `Y.Doc` per space; binds `y-indexeddb` with a database name derived from the space code; observer flushes on every transaction (Req 2.1, 2.2)
  - Public API: `create`, `update`, `delete`, `restoreEntry`, `get` (tombstoned → null), `list` with `includeDeleted` option, `getHistory` (works for tombstoned), `getMergedFields`, `subscribe` (observe-based, per collection), exposed `doc` for the SyncClient
  - All writes are synchronous-local transactions with zero network access (Req 2.3, 2.4); rejected writes are atomic (nothing applied)
  - `get`/`list` return plain `RecordData` with `mergedFields` derived at read time
  - On construction, re-opening the same IndexedDB database restores Yjs state byte-identically (persistence round-trip)
  - Write example-based unit tests `store.test.ts` with `fake-indexeddb`: offline create/update/delete complete, tombstoned record returns null from `get` but full history from `getHistory`, subscription fires on change, relaunch round-trip restores records, history, and tombstones
  - Covers: Req 2.1–2.6, 3.2

- [x] 7. Write property tests for persistence round-trip and no-lost-edits (`packages/core/src/store.prop.test.ts`)
  - **Property 2: Persistence round-trip** — for any sequence of generated local operations, saving the Y.Doc to IndexedDB (fake-indexeddb in Node) and reloading yields a document equal to the in-memory one (records, fields, history, tombstones); metadata `createdAt/By/updatedAt/By` correct; all generated record ids pairwise distinct
  - **Validates: Requirements 2.1, 2.2, 2.5, 2.6, 2.7, 2.8, 2.9, 7.5**
  - **Property 3: No-lost-edits** — for any operations across replicas under the adversarial delivery scheduler, after convergence every edit appears in the merged history, history arrays only ever grow, tombstoned records retain full history
  - **Validates: Requirements 3.1, 3.2, 3.6, 3.7**
  - Place in `store.prop.test.ts` (Property 3 needs the harness from task 8; write the harness-dependent part after task 8 completes, keeping the property definition in this file)
  - Covers: Req 7.3 (part), 7.5, 7.6

- [x] 8. Build the multi-replica test harness (`packages/core/src/test/harness.ts`)
  - N in-memory `LocalStore` replicas sharing one logical space (fake-indexeddb with per-replica databases)
  - Operation generator (`fc.record` of random ops): `create`, `update(recordId, field, value)`, `delete`, `restoreEntry(entryIndex, { which })`, with fictional fixtures only (names like "Caspar Spectre", "Moira Boglarka"; locations like "Whispering Fen Shelter" — Req 7.4)
  - Delivery scheduler: collects Yjs updates from each replica, delivers to the others in random order, with random duplication (same update applied twice) and random partitions (subset of replicas isolated, later healed)
  - Convergence check helper: after all deliveries, compare full document state (records, fields, history, revision counters) across replicas
  - Complete the Property 3 (no-lost-edits) test in `store.prop.test.ts` using this harness
  - Write example-based unit tests `harness.test.ts`: two replicas exchanging updates converge; duplicate delivery is a no-op; partition-then-heal converges
  - Covers: Req 7.3, 7.4, 4.11 (test infrastructure)

- [x] 9. Write property tests for concurrent edits (`packages/core/src/history.prop.test.ts`)
  - **Property 4: Concurrent-different-fields** — two replicas concurrently edit different fields of one record; after exchange both new values survive in the merged record
  - **Validates: Requirements 3.8**
  - **Property 5: Concurrent-same-field** — two replicas concurrently edit the same field; after exchange every replica resolves to the same winning value; the derived merged flag is computed identically on every replica from history alone; the losing value is retained as a History_Entry on every replica; the flag clears on every replica after any later edit or restore to that field
  - **Validates: Requirements 3.3, 3.4, 3.5, 3.9**
  - Use the harness delivery scheduler with reordering, duplication, and partition-then-heal
  - Covers: Req 3.3, 3.4, 3.5, 3.8, 3.9, 7.3

- [x] 10. Checkpoint — harness and store verified
  - Run `npm test`; all tests must pass before continuing.
  - Ask the user if questions arise.

- [x] 11. Implement server codec, SyncStore interface, and in-memory store (`server/src/sync-store.ts`, shared codec)
  - `SyncStore` interface: `append(space, blobs)`, `readAll(space)` in insertion order, `compact(space)` — per design §3.6
  - `InMemorySyncStore` implementing it (used in tests only)
  - base64 ↔ Uint8Array helpers in `server/src/codec.ts` (or re-export a shared implementation) — used by both server and core wire formats
  - Write example-based unit tests `sync-store.test.ts` for the in-memory store: append preserves order, readAll returns all blobs, compact replaces all rows with one merged blob
  - Covers: Req 4.1, 4.10

- [x] 12. Implement pure `handleSync` (`server/src/handle-sync.ts`)
  - Signature per design: `handleSync(store: SyncStore): (space, body) => Promise<{ code: 200; update; stateVector } | { code: 400 | 500; error }>`
  - Validate `space` against `/^[A-Z2-7]{10,}$/` → 400 otherwise, before any store access (Req 6.6, 6.7)
  - Parse body `{ update?: string, stateVector: string }` base64 → 400 on malformed shape/base64; missing `update` is a valid pull-only request, not an error
  - Pull-only (or no-change update) path: skip append and compaction check, read all blobs → merge → diff → respond
  - Push path: `store.append`, run compaction check, then read all → `Y.mergeUpdates(...)` → `Y.diffUpdate(merged, clientSV)` → respond with the diff and `Y.encodeStateVectorFromUpdate(merged)` (Req 4.2)
  - Use only `mergeUpdates`, `diffUpdate`, `encodeStateVectorFromUpdate` from Yjs; never decode or interpret record contents (Req 4.3, 4.4)
  - Write example-based unit tests `handle-sync.test.ts`: 200 push, 200 pull-only with no store write, 400 invalid space (short / non-base32), 400 malformed body, 400 invalid base64, valid 16-char code processes normally
  - Covers: Req 4.1, 4.2, 4.3, 4.4, 6.6, 6.7

- [x] 13. Write property test for server round-trip (`server/src/handle-sync.prop.test.ts`)
  - **Property 8: Server round-trip** — for any set of client updates pushed to `handleSync` (in-memory store) in any order with arbitrary duplicates, the merged result of the server's returned diffs applied to a fresh replica equals `Y.mergeUpdates` applied to the same updates directly; the returned state vector is consistent with the merged update
  - **Validates: Requirements 4.1, 4.2, 4.10, 4.13**
  - Covers: Req 4.13, 7.3

- [x] 14. Implement Postgres SyncStore with crash-safe compaction (`server/src/db.ts`, `server/src/sync-store.ts`)
  - Migration creating the single `updates` table (`id BIGSERIAL PK`, `space TEXT NOT NULL`, `data BYTEA NOT NULL`, `created_at TIMESTAMPTZ`) plus `updates_space_idx ON (space, id)`
  - `append`: single `INSERT` with `unnest`-style multi-row insert per request
  - `readAll`: `SELECT data ... ORDER BY id`
  - `compact`: one transaction — SELECT all rows remembering `maxIdRead`, `Y.mergeUpdates` in memory, DELETE only `id <= maxIdRead`, INSERT the merged blob; a row appended concurrently has `id > maxIdRead` and survives (Req 4.10)
  - Compaction triggered opportunistically on append when a space exceeds 200 rows; nothing compacted away before the merged blob is durably inserted
  - Write example-based integration tests `postgres-store.test.ts` against a test Postgres database (or transaction-rollback): append/readAll order, compaction over the 200-row threshold, compaction running while a new row is appended (the new row survives)
  - The integration tests must skip automatically when `DATABASE_URL` is not set: wrap the suite in `describe.skipIf(!process.env.DATABASE_URL)` so `npm test` passes on machines with no Postgres configured
  - Covers: Req 4.1, 4.5, 4.10

- [x] 15. Implement the HTTP entry (`server/src/http.ts`)
  - Thin Node `http` server on port 8787 routing `POST /api/sync/:space` to the `handleSync` closure over the Postgres store; permissive CORS for app origins
  - Serverless-capable adapter exporting the same closure as a request handler (pooled Postgres connection per invocation); no in-memory session state, any instance serves any space (Req 4.5)
  - No domain imports: `server` never imports `@lantern-kit/core`
  - Write example-based tests `http.test.ts` (local entry via fetch against an ephemeral port or supertest): 200 happy path push, 200 pull-only (body without `update`, no store write observed), 400 invalid space, 400 malformed body, 400 invalid base64, CORS headers present
  - Covers: Req 4.5, 6.5, 6.6, 6.7

- [x] 16. Implement the sync status state machine (`packages/core/src/status.ts`)
  - Pure `nextStatus(current, event)` over the five states (synced, pending, syncing, offline, error) and events (LOCAL_CHANGE, PUSH_START, PULL_START, SUCCESS, NO_RESPONSE, HTTP_ERROR, AIRPLANE_ON, AIRPLANE_OFF), exactly per the transition table in design §3.5
  - `AIRPLANE_ON` from any state → offline, pendingCount kept separately readable; `AIRPLANE_OFF` → retry within 5 s, resume as pending if changes exist
  - Write example-based unit tests `status.test.ts`: every edge in the table, including synced-never-while-pending and airplane transitions
  - Covers: Req 5.1, 5.6, 5.8, 5.9

- [x] 17. Implement the sync client with airplane-mode gated fetch (`packages/core/src/sync-client.ts`)
  - `SyncClient` per design §3.5: injectable `fetchImpl`, injectable timers; push within 5 s of a local change (throttled), pull every 15 s and on `window.focus` (Req 4.6, 4.7)
  - Push: `Y.encodeStateAsUpdate(doc, lastServerStateVector)`; body omits `update` when `pendingCount === 0` (pull-only request)
  - Apply: `Y.applyUpdate(doc, update, 'remote')` so remote transactions never count as pending; persist `lastServerStateVector` to localStorage alongside the space
  - Pending accounting with in-flight snapshot: snapshot `pendingCount` at push start (`inFlightCount`), subtract only that on success; local writes during flight stay pending; `synced` only when `pendingCount === 0` and nothing in flight (Req 4.14, 5.2, 5.3, 5.6)
  - Exponential backoff 2 s → 4 s → 8 s → … capped at 60 s, reset on success (Req 4.8); all errors captured into status, never thrown to the UI (Req 4.9); `navigator.onLine === false` forces offline (Req 5.4)
  - `gatedFetch` wrapper: single choke point; `AirplaneModeError` rejection while the flag is on, swallowed into status (shown as `offline`, never `error`); push/pull loops suspended; `setAirplaneMode(false)` resumes within 5 s (Req 5.7–5.10); `LocalStore` untouched by the flag — all user actions complete
  - All traffic scoped to `POST {serverUrl}/api/sync/{spaceCode}` (Req 6.5)
  - Write example-based unit tests `sync-client.test.ts` with Vitest fake timers and a deterministic mock fetch: push within 5 s, pull every 15 s, backoff sequence and 60 s cap, status transitions on no-response/4xx/5xx, pull-only body when pending is 0, airplane-on → fetch counter 0 and status offline, airplane-off → resume within 5 s, edits during flight remain pending
  - Covers: Req 4.6, 4.7, 4.8, 4.9, 5.1–5.10, 6.5

- [x] 18. Write property tests for convergence, idempotence, pending-accounting, and airplane zero-requests (`packages/core/src/sync.prop.test.ts`)
  - **Property 6: Convergence** — for any generated operation sequences on N replicas and any delivery order (reordering, duplication, partition-then-heal), once all updates are exchanged all replicas hold identical document state; derived merged flags identical everywhere
  - **Validates: Requirements 4.11**
  - **Property 7: Idempotence** — applying any update U to any state D twice equals applying it once; duplicate deliveries converge to the same state as single deliveries
  - **Validates: Requirements 4.12**
  - **Property 9: Pending-accounting** — with a deterministic mock server, after a successful sync cycle with no new local writes `pendingCount` is 0 and status is `synced`; in-flight edits survive as pending (only the start snapshot is subtracted); status is never `synced` while `pendingCount > 0`; `pendingCount` equals local non-`remote`-origin transactions not yet covered by an acknowledged push
  - **Validates: Requirements 4.14, 5.1, 5.2, 5.3, 5.6**
  - **Property 10: Airplane-mode zero-requests** — for any interleaving of local operations and airplane toggles, while enabled the fetch wrapper performs zero network calls (mock fetch counts invocations) and all local operations complete
  - **Validates: Requirements 5.7, 5.8, 5.10**
  - Covers: Req 4.11, 4.12, 4.14, 5.1–5.3, 5.6–5.8, 5.10, 7.3

- [x] 19. Checkpoint — sync client verified
  - Run `npm test`; all tests must pass before continuing.
  - Ask the user if questions arise.

- [x] 20. Implement spaces (`packages/core/src/spaces.ts`)
  - `SpaceManager.generateCode()`: 16 chars of base32 (`ABCDEFGHIJKLMNOPQRSTUVWXYZ234567`) from Web Crypto `getRandomValues` (Req 6.1)
  - `join(code, displayName)`: validate `/^[A-Z2-7]{10,}$/` and non-empty display name; persist `{ code, displayName, joinedAt }` to localStorage key `lantern.spaces`; zero network (Req 6.2, 6.3)
  - `current()`, `list()`, `leave()`; space available on relaunch without re-entry (Req 6.4); no accounts, logins, or passwords anywhere
  - `lastServerStateVector` persistence key lives alongside the space entries (consumed by task 17's client)
  - Write example-based unit tests `spaces.test.ts` with a localStorage mock: join round-trip across "relaunch", rejection of invalid codes, no network calls observed, generated codes valid/16-char
  - Covers: Req 6.1–6.4

- [x] 21. Write property test for space-code validity (`packages/core/src/spaces.prop.test.ts`)
  - **Property 11: Space-code validity** — `join` accepts exactly the codes matching `/^[A-Z2-7]{10,}$/` and rejects all others; all generated codes are valid, 16 chars, unique across calls; `handleSync` (in-memory store) returns 400 for exactly the invalid codes
  - **Validates: Requirements 6.1, 6.2, 6.6, 6.7**
  - Covers: Req 6.1, 6.2, 6.6, 6.7, 7.3

- [x] 22. Final barrel exports and cross-workspace smoke
  - Add `packages/core/src/index.ts` barrel exporting types, `parseSchema`, `validateRecord`, `LocalStore`, `SpaceManager`, `SyncClient`, status helpers, codec
  - Add a cross-workspace smoke test in a root-level `tests/e2e/` folder, outside either workspace: `core` and `server` must never import each other (dependency direction `core → external`, `server → external`), so the test that exercises both lives at the repo root
  - The e2e test verifies the client wire format round-trips through the real HTTP entry with the in-memory store: push from a `LocalStore` replica, pull into a second replica, converge
  - Root `npm test` must include `tests/e2e/`: ensure the root vitest config picks up the folder, and the root `package.json` test script covers it
  - Covers: Req 7.1

- [x] 23. Final checkpoint — full test run and strict build
  - Run `npm test`; all tests must pass before continuing.
  - Run the TypeScript strict build across both workspaces; zero errors, and no `any` at trust boundaries without a justifying comment.
  - Confirm all 11 properties present as `*.prop.test.ts` with ≥200 runs and a fixed CI seed.
  - Ask the user if questions arise.

## Notes

- Property tests are required, not optional; every one runs with fast-check at ≥200 executions and a fixed seed in CI.
- Task 7 defines Property 3's file location; its harness-dependent assertions are completed after task 8 lands the harness, keeping the property definition colocated with the store.
- All fixture data is fictional (names, locations, identifiers) per the product rules and Req 7.4.
- The server never imports `@lantern-kit/core`; dependency direction `core → external` and `server → external` only.
- Development servers (`server` on 8787) are run manually, never as part of the test suite; tests use ephemeral ports or in-process adapters.
- Postgres integration tests auto-skip without `DATABASE_URL` so `npm test` needs no database.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2"] },
    { "id": 2, "tasks": ["3"] },
    { "id": 3, "tasks": ["4"] },
    { "id": 4, "tasks": ["5"] },
    { "id": 5, "tasks": ["6"] },
    { "id": 6, "tasks": ["8"] },
    { "id": 7, "tasks": ["7", "9"] },
    { "id": 8, "tasks": ["10"] },
    { "id": 9, "tasks": ["11"] },
    { "id": 10, "tasks": ["12"] },
    { "id": 11, "tasks": ["13"] },
    { "id": 12, "tasks": ["14"] },
    { "id": 13, "tasks": ["15"] },
    { "id": 14, "tasks": ["16"] },
    { "id": 15, "tasks": ["17"] },
    { "id": 16, "tasks": ["18"] },
    { "id": 17, "tasks": ["19"] },
    { "id": 18, "tasks": ["20"] },
    { "id": 19, "tasks": ["21"] },
    { "id": 20, "tasks": ["22"] },
    { "id": 21, "tasks": ["23"] }
  ]
}
```
