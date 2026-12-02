# Tech

## Stack

- **Language:** TypeScript throughout.
- **Monorepo:** npm workspaces.
- **Workspaces:** `packages/core`, `packages/ui`, `server`, `apps/shelter`, `apps/survey`.
- **Sync / data model:** Yjs for conflict-free replicated data types (CRDTs); `y-indexeddb` for on-device local storage.
- **Frontend:** Vite + React, built as installable PWAs (service worker, offline caching).
- **Sync server:** small, stateless Node server persisting Yjs updates to Postgres. The server relays and stores updates; it holds no authoritative state and no session assumptions.
- **Testing:** Vitest plus fast-check for property-based tests (especially sync and merge behavior: convergence, no data loss, idempotent merges).
- **Licence:** MIT.

## Architecture

- `packages/core` holds the offline-first data layer: Yjs document setup, IndexedDB persistence, sync client, and connection-state handling. Apps depend on it; it depends on no app code.
- `packages/ui` holds the accessible component library: big, high-contrast components with the lantern theme baked in as design tokens. Its data-aware components (forms, lists, history, sync-status) read and write through `core`, so it depends on `core`.
- `server` is stateless: any request can be served by any instance. All durable state lives in Postgres as opaque Yjs update blobs. The server may use Yjs binary utilities (`mergeUpdates`, `diffUpdate`, `encodeStateVectorFromUpdate`) to merge stored updates into a compacted blob and return only the bytes a client is missing, but it must never read, interpret, or change record contents: Yjs updates remain opaque at the value level.
- `apps/shelter` and `apps/survey` are thin: routes, screens, and domain schema on top of `core` and `ui`. New demo apps should follow the same shape.

## Hard constraints

- TypeScript strict mode; no `any` at trust boundaries without a justifying comment.
- The client never requires the server to be reachable to complete a user action.
- Yjs updates are opaque at the value level: the server may use Yjs binary utilities (`mergeUpdates`, `diffUpdate`, `encodeStateVectorFromUpdate`) to compact stored updates and send a client only what its state vector says it is missing, but it must never read or change record contents.
- Every data layer change that touches merge or persistence must be covered by a property-based test.
- No real user data anywhere: seeds, fixtures, and mock generators use clearly fictional data.

## Tooling conventions

- `npm test` at the repo root runs Vitest across workspaces.
- Keep the dependency set small; adding a dependency needs a stronger reason than "convenient".
- Prefer platform APIs (IndexedDB, Cache API, Web Cryptography) over wrappers when they suffice.
