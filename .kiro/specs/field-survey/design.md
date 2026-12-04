# Design Document: Field Survey

## Overview

This design covers `apps/survey` (`@lantern-kit/app-survey`): the thin React app that proves `@lantern-kit/core` and `@lantern-kit/ui` with an offline field-survey workflow. It copies `apps/shelter` file for file and changes only the domain parts: a domain schema (`observations`, one collection, seven fields), a hash-based three-route shell, a different title and PWA manifest, and an app-local two-device test helper. Every data, sync, status, and merge behaviour comes from Core (`LocalStore`, `SyncClient`, `SpaceManager`) and the UI_Library (`LanternProvider`, `JoinSpace`, `SyncGhost`, `OfflineToggle`, `RecordList`, `SchemaForm` with `GeoField` and `PhotoField`, `RecordHistory`). Nothing changes in Core, the UI_Library, or the server.

Every action completes on the device. The app never awaits a network response to finish a user-visible action (Req 8), shows only the five honest sync states through `SyncGhost` (Req 9), and ships the airplane-mode toggle through `OfflineToggle` unchanged. Correctness is proven by Vitest example tests (Req 11) and exactly one fast-check property, F1 (Req 12), built on an app-local two-device helper copied from the shelter's.

### Design decisions and rationale

| Decision | Rationale |
|---|---|
| Copy the shelter structure, names, and wiring rather than extract shared code | Steering: anything only one app needs stays in that app, and the task is to mirror shelter. Duplicated glue (route parsing, focus effect, two-device helper) is small and avoids a Core or UI change. |
| Routes `#/`, `#/new`, `#/observation/<id>`; route kinds `list`, `new`, `observation` | Same three flat routes as shelter with domain names. `location.hash` plus `hashchange` needs no router dependency. |
| Title "Lantern Survey" (fixed), then "Space <code>" and "Volunteer: <displayName>" | `SpaceInfo.displayName` is the volunteer's own name, as in shelter. The space code is shown in monospace, grouped in fours by a copy of shelter's `groupSpaceCode` in `route.ts`, so a volunteer can read it aloud to a teammate. |
| Root component takes `getPosition` and `encoder` props and forwards them to `SchemaForm` | `SchemaForm` already accepts `getPosition` and `encoder` and passes them to `GeoField` and `PhotoField`. Exposing them on the app root lets the create-flow test inject a fictional position and a fake photo encoder with no jsdom canvas or geolocation. Production passes nothing, so the defaults (`navigator.geolocation`, canvas encoder) apply. |
| Exactly one property test, F1 | Required by the task. Navigation, schema, and airplane behaviour are example tests. F1 merges convergence, no-lost-observation, and photo validity into one programme because all three assert on the same exchanged state. |
| Photo validity is checked with Core `photoByteLength` and `PHOTO_MAX_BYTES` | These are exported from Core's `schema.ts` and are exactly what `LocalStore` validation applies to `photo` fields, so F1 asserts the same rule the store enforces. |
| `pwa-manifest.ts` and `scripts/make-icons.mjs` sit at the app root as in shelter | Matches the shelter layout (`apps/shelter/pwa-manifest.ts`, `apps/shelter/scripts/`), so `vite.config.ts` and the build smoke test import them the same way. |

### Assumptions about Core and UI (no changes made)

1. `SchemaForm` accepts optional `getPosition` and `encoder` props and renders `GeoField` for `geo` fields and `PhotoField` for `photo` fields. Confirmed in `packages/ui/src/SchemaForm.tsx`.
2. `SchemaForm` has no `initialValues` prop, so a new observation always starts empty (same as shelter, accepted).
3. `RecordList` renders whatever `ValueView` shows for each field. The app does not add photo thumbnails or map previews to the list. If `ValueView` shows less than a thumbnail for photo values, that is accepted; the full photo is visible in the detail form's `PhotoField` preview.
4. `GeoField` produces string inputs and `SchemaForm`'s form-value conversion turns two valid numeric strings into a Geo_Value. How a half-filled location (only one of latitude or longitude) is reported is decided by UI form-values and Core validation (`invalid-geo`); the app adds no code for it.
5. `PhotoField` calls the encoder up to eight times with decreasing size and quality (`compressPhoto`), and shows its own error without changing the value when no result fits 150 KB. The app relies on this and adds no size handling.
6. `LanternProvider` has no `fetch` injection, so tests stub the global `fetch`, as in shelter.
7. Core's validation function for single field values is not exported. Tests check validity through `LocalStore.create`/`update` rejections and, for F1, through `photoByteLength` and `PHOTO_MAX_BYTES`.
8. Each photo is up to 150 KB of base64 in the Yjs document and in every sync payload. Large surveys grow the document; compaction is a server concern and out of scope here.

## Architecture

```mermaid
flowchart TB
  subgraph SurveyApp["apps/survey"]
    Main["main.tsx"]
    App["App.tsx (root: LanternProvider + Hash_Route state)"]
    Shell["AppShell.tsx (header: title, space code, Volunteer line, SyncGhost, OfflineToggle)"]
    Nav["route.ts (pure: parseHashRoute / routeToHash / groupSpaceCode)"]
    Screens["ObservationListScreen / NewObservationScreen / ObservationDetailScreen"]
    Schema["lantern.schema.ts (Observation_Schema)"]
    Helper["test/two-device-helper.ts (test-only)"]
    Main --> App
    App --> Shell
    App --> Screens
    App --> Nav
    Screens --> Schema
  end
  subgraph UI["@lantern-kit/ui"]
    Provider["LanternProvider"]
    Comp["JoinSpace, SyncGhost, OfflineToggle, RecordList, SchemaForm (GeoField, PhotoField), RecordHistory"]
  end
  subgraph Core["@lantern-kit/core"]
    LS["LocalStore"]
    SC["SyncClient"]
    SM["SpaceManager"]
    PV["photoByteLength, PHOTO_MAX_BYTES"]
  end
  App -- "schema=Observation_Schema" --> Provider
  Shell --> Comp
  Screens --> Comp
  Provider --> LS
  Provider --> SC
  Provider --> SM
  Comp --> LS
  Comp --> SC
  Helper -- "test only" --> LS

  subgraph Dev["npm run dev / preview"]
    Vite["Vite dev server"]
    Proxy["/api/* proxy"]
  end
  Vite --> Proxy
  Proxy -- "http://localhost:8787" --> Server["server (unchanged)"]
  SC -- "POST /api/sync/:space" --> Proxy
```

Dependency direction (steering): `apps/survey → @lantern-kit/ui → @lantern-kit/core → external deps`. The Survey_App imports Core and the UI_Library by package name only (Req 1.3), and nothing imports the Survey_App back.

### File layout, `apps/survey`

| Path | Responsibility |
|---|---|
| `package.json` | Workspace manifest `@lantern-kit/app-survey`; scripts `predev`, `dev`, `prebuild`, `build`, `preview`, `typecheck`; same dependencies and versions as shelter (Req 1.4, 1.5). |
| `vite.config.ts` | React plugin, `VitePWA(pwaOptions)`, `/api` dev and preview proxy to `http://localhost:8787` (Req 8.2). |
| `vitest.config.ts` | Project `survey`, jsdom, `src/test/setup.ts`, `src/**/*.test.{ts,tsx}` and `scripts/**/*.test.ts` (Req 1.7). |
| `tsconfig.json` | Copy of `apps/shelter/tsconfig.json`. |
| `index.html` | Vite entry; mounts `#root`. |
| `pwa-manifest.ts` | `readLkBg`, `manifest`, `workbox`, `pwaOptions` (Req 10). Copy of shelter's with "Lantern Survey" text. |
| `scripts/make-icons.mjs` | Node-only icon generator (copy of shelter's), writes `public/icons/icon-192.png`, `icon-512.png`, `icon-512-maskable.png` (Req 10.4). |
| `scripts/make-icons.test.ts`, `scripts/make-icons.d.mts` | Icon encoder test and its type declaration, as in shelter. |
| `README.md` | Run, build, test commands; deployment note; "Working offline" note (Req 8.8). |
| `src/main.tsx` | Mounts `<SurveyApp />`, imports `@lantern-kit/ui/theme.css`, sets `document.title` (Req 3.7). |
| `src/App.tsx` | `SurveyApp` and `SurveyShellAndRoutes`: provider, Hash_Route state, Screen_Heading focus effect. |
| `src/AppShell.tsx` | `header` landmark: `h1` "Lantern Survey", space code line, Volunteer line, `SyncGhost`, `OfflineToggle`. |
| `src/route.ts` | `Route`, `parseHashRoute`, `routeToHash`, `groupSpaceCode`. |
| `src/lantern.schema.ts` | Observation_Schema. |
| `src/screens/ObservationListScreen.tsx` | Req 5. |
| `src/screens/NewObservationScreen.tsx` | Req 6. |
| `src/screens/ObservationDetailScreen.tsx` | Req 7. |
| `src/test/setup.ts` | Loads `@testing-library/jest-dom/vitest`. |
| `src/test/two-device-helper.ts` | Test-only two-replica harness (copy of shelter's, schema typed `SchemaSpec`, space name `SURVEY-TWO-DEVICES`). |
| `src/smoke.test.ts`, `src/import-direction.test.ts` | Workspace smoke and import-direction tests. |
| `src/lantern.schema.test.ts` | Req 11.2, 11.3. |
| `src/route.test.ts`, `src/navigation.test.tsx` | Req 11.7. |
| `src/create-flow.test.tsx` | Req 11.4, 11.5. |
| `src/observation-detail.test.tsx` | Req 11.8. |
| `src/airplane-mode.test.tsx` | Req 11.6. |
| `src/no-direct-network.test.ts` | Req 11.9. |
| `src/pwa-manifest.test.ts` | Req 11.10. |
| `src/f1-offline-convergence.prop.test.ts` | Property F1 (Req 12). |
| `src/build-smoke.test.ts` | Req 10.10, own file, own 120 s timeout. |

Root-level wiring edits (outside `apps/survey`): root `vitest.config.ts` gains `'apps/survey/vitest.config.ts'` in `projects`; root `package.json` `typecheck` script gains `&& npm run typecheck -w @lantern-kit/app-survey`. The `workspaces` entry `apps/*` already covers the new directory (Req 1.1).

## Components and Interfaces

### Root component (`App.tsx`)

```ts
export interface SurveyAppProps {
  serverUrl?: string;                 // default '' (same-origin /api/sync/<space>)
  spaceManager?: SpaceManager;        // forwarded to LanternProvider
  initialAirplaneMode?: boolean;      // forwarded to LanternProvider
  getPosition?: GetPosition;          // forwarded to SchemaForm (create and update)
  encoder?: PhotoEncoder;             // forwarded to SchemaForm (create and update)
}

export function SurveyApp(props: SurveyAppProps): JSX.Element;
export function SurveyShellAndRoutes(props: Pick<SurveyAppProps, 'getPosition' | 'encoder'>): JSX.Element;
```

- `SurveyApp` renders `LanternProvider` with `observationSchema`, `serverUrl={props.serverUrl ?? ''}`, and `spaceManager` and `initialAirplaneMode` only when defined (the same conditional-spread pattern as shelter's `App.tsx`, needed because of `exactOptionalPropertyTypes`). It has no `joinFallback`, so the provider default `JoinSpace` shows until a space is open. `SurveyShellAndRoutes` lives inside the provider and therefore mounts only once a space is open (Req 3.4).
- `SurveyShellAndRoutes` copies shelter's `ShelterShellAndRoutes`: hash state from `window.location.hash`, a `hashchange` listener, `parseHashRoute`, a `headingRef`, and a route-key effect that focuses the heading only when the key changed since mount (Req 4.8, 4.13). It renders `<AppShell />` and `<main>{renderScreen(...)}</main>`.
- Screens receive `headingRef`; `NewObservationScreen` and `ObservationDetailScreen` also receive `getPosition` and `encoder` and pass them to `SchemaForm`.

### Observation_Schema (`lantern.schema.ts`)

```ts
export const observationSchema = {
  collections: [
    {
      name: 'observations',
      fields: [
        { name: 'title', type: 'text', label: 'Title', required: true },
        {
          name: 'category', type: 'select', label: 'Category', required: true,
          options: ['wildlife', 'plant', 'water', 'damage', 'other'],
        },
        { name: 'notes', type: 'longtext', label: 'Notes', required: false },
        { name: 'location', type: 'geo', label: 'Location', required: false },
        { name: 'photo', type: 'photo', label: 'Photo', required: false },
        { name: 'observedOn', type: 'date', label: 'Observed on', required: false },
        { name: 'count', type: 'number', label: 'Count', required: false },
      ],
    },
  ],
} satisfies SchemaSpec;
```

`satisfies SchemaSpec` (not `as const`) matches shelter, because Core's `SchemaSpec` uses mutable arrays. `title` is first so `RecordList` picks it as the row title (Req 2.9). Core's `parseSchema` validates the object (Req 2.10); the tests call it rather than reimplementing it.

### Navigation (`route.ts`)

```ts
export type Route =
  | { kind: 'list' }
  | { kind: 'new' }
  | { kind: 'observation'; id: string };

export function parseHashRoute(hash: string): Route;   // '', '#', '#/' and unknown -> list
export function routeToHash(route: Route): string;     // '#/', '#/new', '#/observation/<encoded id>'
export function groupSpaceCode(code: string): string;  // copied from shelter
```

The code mirrors shelter's `route.ts`, with the regex `^#\/observation\/(.+)$` and `decodeURIComponent` on the id.

### Screens

**`AppShell.tsx`**: `header` with `h1` "Lantern Survey", a `p` "Space " plus the grouped space code in the monospace `lk-join__code` span, a `p` "Volunteer: <displayName>", `SyncGhost`, `OfflineToggle`. Rendered once above the route switch, so every Screen has the sync indicator and the toggle (Req 4.1).

**`ObservationListScreen.tsx`** (Req 5): `h2` "Observations" (`tabIndex={-1}`, `headingRef`), a "New observation" `lk-button lk-button--primary` setting `#/new`, and `<RecordList collection="observations" onSelect={...} />` that sets `#/observation/<id>`. Search, the "merged" badge, and live updates come from `RecordList` and `useRecords` unchanged.

**`NewObservationScreen.tsx`** (Req 6): `h2` "New observation", a "Back to observations" button, and `<SchemaForm collection="observations" getPosition={getPosition} encoder={encoder} onSaved={() => { window.location.hash = routeToHash({ kind: 'list' }); }} />`. The form renders one control per field, `GeoField` for `location` and `PhotoField` for `photo`. `onSaved` runs synchronously after `store.create`, and the shared route effect then focuses the list heading (Req 6.10).

**`ObservationDetailScreen.tsx`** (Req 7): same shape as shelter's `GuestDetailScreen`. `useRecord('observations', id)` returns `null` while the record is absent, which renders "This observation is not on this device yet" and a "Back to observations" button with no form. Otherwise it renders `h2` "Observation details: <title>", `<SchemaForm collection="observations" recordId={id} getPosition encoder />`, and `<RecordHistory collection="observations" id={id} />`. No delete control is rendered.

### Two_Device_Helper (`src/test/two-device-helper.ts`, test-only)

```ts
export interface TwoDevices {
  a: LocalStore;
  b: LocalStore;
  exchange(): void;          // seeded order, seeded duplicates, origin 'remote'
  close(): Promise<void>;
}
export async function createTwoDevices(opts: {
  schema: SchemaSpec;
  displayNames: readonly [string, string];
  seed: number;
}): Promise<TwoDevices>;
```

A copy of shelter's helper: each replica is a `LocalStore` over its own `fake-indexeddb` `IDBFactory`, updates are captured through `doc.on('update', ...)` into outboxes (skipping origin `'remote'`), and `exchange()` shuffles with `mulberry32` and re-applies about 30% of updates twice. It is not exported from any barrel and adds nothing to Core.

### PWA configuration

`pwa-manifest.ts` is shelter's file with `name: 'Lantern Survey'`, `short_name: 'Survey'`, and a survey description. `readLkBg()` extracts `--lk-bg` from `@lantern-kit/ui/theme.css` with `/--lk-bg\s*:\s*([^;]+);/`. `workbox` keeps `navigateFallback: 'index.html'`, `navigateFallbackDenylist: [/^\/api\//]`, and the shelter `globPatterns`, with no runtime cache for `/api/`. `registerType: 'autoUpdate'` means no app code polls for updates (Req 10.9). `scripts/make-icons.mjs` is shelter's script unchanged in behaviour (flat lantern glyph, hand-assembled PNG via `node:zlib`, three icons, no new dependency). `predev` and `prebuild` run it.

## Data Models

The app introduces one data model, the `observations` collection, expressed through Core's existing `FieldSpec`, `CollectionSpec`, `RecordValues`, and `RecordData` types. Persisted value shapes are Core's:

| Field | Type | Stored value |
|---|---|---|
| `title` | text, required | string |
| `category` | select, required | one of `wildlife`, `plant`, `water`, `damage`, `other` |
| `notes` | longtext | string |
| `location` | geo | `{ lat: number; lng: number }`, `lat` in -90..90, `lng` in -180..180 |
| `photo` | photo | `data:image/jpeg;base64,<base64>`, decoded size at most 150 KB |
| `observedOn` | date | string accepted by `Date.parse` |
| `count` | number | finite number |

The only app-local, non-persisted shape is `Route` (see Navigation).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system, essentially a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Reflection on redundancy: the three testable acceptance criteria (12.5 identical state, 12.6 exactly-once, 12.7 photo validity) all assert on the one exchanged state of one generated programme, so they are combined into a single property. All other criteria are example or smoke tests, and the requirements limit the app to exactly one property test.

### Property 1: Two offline devices converge with valid photos (F1)

For all programmes of observation creations and edits (including photo replacement) applied independently to two Devices sharing the Observation_Schema, where the Devices start empty or from the same seed observations and exchange nothing while the programme runs, after one Exchange with a generated delivery order and duplicate deliveries, both Devices hold the same set of Observation ids with identical values for every Observation_Field, every Observation created on either Device appears exactly once on both Devices, and every `photo` value present on either Device passes Photo_Validation (`photoByteLength(value)` is not `null` and is at most `PHOTO_MAX_BYTES`).

**Validates: Requirements 12.5, 12.6, 12.7**

## Error Handling

- **Invalid schema at startup**: not expected (the Observation_Schema is a fixed, tested literal). If it happened, `LanternProvider`'s schema-error boundary shows an alert; the app adds no code.
- **`store.create` or `store.update` rejection (`SchemaWriteError`)** (Req 6.4): `SchemaForm`'s field-error display and focus-to-first-error handle every rejection; the screens add no error code.
- **Location unavailable** (Req 6.6): `GeoField` shows its alert text and keeps the inputs editable; location is optional, so saving still works.
- **Photo too large or unreadable** (Req 6.8): `PhotoField` shows its alert and leaves the previous value; the store never receives an invalid `photo`.
- **Unknown observation id in the Hash_Route** (Req 7.5): the detail screen renders the "not on this device yet" message and a back button instead of a blank form.
- **Unknown Hash_Route** (Req 4.6): `parseHashRoute` returns `{ kind: 'list' }`.
- **Sync failures** (Req 8.6): handled entirely by `SyncClient` and `SyncGhost`. No screen awaits a `SyncClient` call, so local actions never block.
- **Icon script failure**: the script exits non-zero and leaves no partial file (it writes each file once), as in shelter.

## Testing Strategy

PBT applies to the merge layer (F1) and nowhere else in this app. Schema shape, screens, navigation, PWA configuration, and the build are fixed or UI behaviours, so they use example and smoke tests, as in shelter.

**Property test (exactly one)**

- Library: fast-check (already a dev dependency). Single file `src/f1-offline-convergence.prop.test.ts`.
- Configuration: `numRuns >= 200` and a fixed `seed`.
- Tag comment: `// Feature: field-survey, Property 1: Two offline devices converge with valid photos`.
- Generators use only fictional data: titles such as "Heron near the old weir", categories from the five options, coordinates inside the valid ranges, `count` as small integers, `observedOn` as ISO dates, and photos built as `data:image/jpeg;base64,` plus the base64 of a small generated byte array (well under 150 KB). Edits cover `title`, `category`, `notes`, `location`, `photo` (replace with a different generated Photo_Value), `observedOn`, and `count`.
- It uses `createTwoDevices` with a generated exchange seed, compares `listRecords`-style snapshots of both Devices field by field, and checks photo validity with `photoByteLength` and `PHOTO_MAX_BYTES` from `@lantern-kit/core`.

**Example tests**

| Test file | Covers |
|---|---|
| `lantern.schema.test.ts` | `parseSchema` accepts the schema; seven fields with types, labels, required flags, options; `title` first; real `LocalStore` rejects missing or empty `title`, missing `category`, unknown `category`, a non-JPEG or oversized `photo`, out-of-range `location` (Req 2, 11.2, 11.3). |
| `create-flow.test.tsx` | Injected `getPosition` and a fake photo encoder: fill the form, press "Use my location", choose a fictional image file, save, find the observation in the list with a never-resolving `fetch`; stored record holds the Geo_Value and a valid Photo_Value; focus on "Observations" heading; empty submit shows field errors and keeps values (Req 6, 11.4, 11.5). |
| `observation-detail.test.tsx` | Editing one field adds exactly one history entry for that field; unknown id shows the message and no form; the form replaces it when the record arrives; Restore writes a new edit; no delete control (Req 7, 11.8). |
| `airplane-mode.test.tsx` | `initialAirplaneMode`: create (with location and photo), edit, restore, search with zero `fetch` calls; `SyncGhost` shows the airplane text; pending count after a local change; default root posts to `/api/sync/<code>`; toggling the `OfflineToggle` (Req 9, 11.6). |
| `route.test.ts`, `navigation.test.tsx` | Each route, unknown route, `hashchange`, Back, focus on the heading, header and `main` landmarks, deep link does not steal focus (Req 4, 11.7). |
| `no-direct-network.test.ts` | Static scan for `fetch(`, `XMLHttpRequest`, `WebSocket`, `sendBeacon` in non-test sources, with a planted-violation self-check (Req 8.4, 11.9). |
| `pwa-manifest.test.ts`, `scripts/make-icons.test.ts` | Manifest fields, `--lk-bg` colours, icons; PNG structure of generated icons (Req 10.1 to 10.4, 11.10). |
| `import-direction.test.ts`, `smoke.test.ts` | Import direction and workspace smoke. |
| `build-smoke.test.ts` | Real Vite build into a temp directory, 120 s timeout, manifest and precache assertions, directory removed afterwards (Req 10.5, 10.10). |

All tests use the fictional data stated above, a stubbed global `fetch`, `fake-indexeddb`, and an injected `SpaceManager`. Dev servers are never started by tests.
