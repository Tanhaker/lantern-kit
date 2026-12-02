# Structure

## Repository layout

```
lantern-kit/
├── .kiro/steering/          # These steering files
├── packages/
│   ├── core/                # Offline-first data layer (Yjs, y-indexeddb, sync client)
│   └── ui/                  # Accessible lantern-themed component library
├── server/                  # Stateless sync server, Postgres persistence
├── apps/
│   ├── shelter/             # Shelter Check-in demo app
│   └── survey/              # Field Survey demo app
└── package.json              # npm workspaces root
```

## Workspace responsibilities

- **`packages/core`** — Yjs document definitions, local persistence, sync engine, offline queue. Knows nothing about React or any app.
- **`packages/ui`** — React component library, design tokens, theme, accessibility primitives. Its data-aware components (forms, lists, history, sync-status) read and write through `core`'s reactive document APIs, so `ui` depends on `core`. It holds no domain schemas.
- **`server`** — HTTP endpoints for update relay and fetch, Postgres storage. No business logic, no domain schemas.
- **`apps/shelter`** — Shelter Check-in: domain schema, screens, PWA manifest.
- **`apps/survey`** — Field Survey: same shape as shelter; differences stay in the app, not in shared code.

## Dependency direction

`apps/*` → `packages/ui` → `packages/core` → (external deps only). Never the reverse. `ui` may use `core`'s document, sync, and connection-state APIs; `core` must never import from `ui`. Shared logic goes down into a package; domain logic stays in the app.

## Naming and file conventions

- Workspaces import each other by package name (`@lantern-kit/core`, `@lantern-kit/ui`).
- One primary export per module; prefer a `src/` tree inside each workspace with an `index.ts` barrel.
- Tests live next to the code they test (`*.test.ts`); property-based tests are named `*.prop.test.ts`.
- Demo data seeds and generators live in the app that uses them and are clearly fictional.

## Where new work goes

- Cross-app data behavior → `packages/core`.
- Visual or interaction pattern used by two apps → `packages/ui`.
- Server transport concerns → `server`.
- Anything only one app needs → that app.
