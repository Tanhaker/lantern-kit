# Implementation Plan: Field Survey

## Overview

Build `apps/survey` (`@lantern-kit/app-survey`), the Field Survey demo app, by copying the structure, tooling, PWA setup, dev proxy, hash routing, focus management, and test style of `apps/shelter`, on top of `@lantern-kit/core` and `@lantern-kit/ui`. The order is: workspace, root wiring, and PWA tooling; the Observation_Schema and its test; the app shell with routing and focus; the three screens with their tests; the airplane-mode, static network, PWA manifest, and build smoke tests; the app-local Two_Device_Helper with the single property test F1; and a final checkpoint.

Implementation is TypeScript strict throughout. The app changes nothing in Core, UI, or the server. Tests use Vitest, `@testing-library/react`, jsdom, `fake-indexeddb`, and a mocked `fetch`, sit next to the code they test, and use clearly fictional data only. F1 is the only property test (`*.prop.test.ts`, fast-check, `numRuns >= 200`, fixed seed). Maps, CSV export, QR codes, and authentication are out of scope.

## Tasks

- [ ] 1. Create the `apps/survey` workspace, PWA tooling, and root wiring
  - Create `apps/survey/package.json` by copying `apps/shelter/package.json` with name `@lantern-kit/app-survey` and a survey description: same scripts (`predev`, `dev`, `prebuild`, `build`, `preview`, `typecheck`), same dependencies and devDependencies at the same versions, no additions
  - Add `tsconfig.json` (copy of shelter's), `vitest.config.ts` (`name: 'survey'`, jsdom, `setupFiles: ['./src/test/setup.ts']`, `include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts']`), and `src/test/setup.ts` loading `@testing-library/jest-dom/vitest`
  - Append `'apps/survey/vitest.config.ts'` to `projects` in the root `vitest.config.ts` and `&& npm run typecheck -w @lantern-kit/app-survey` to the root `typecheck` script; run `npm install` so the workspace link resolves
  - Add `pwa-manifest.ts` (copy of shelter's with `name` "Lantern Survey", `short_name` "Survey", a survey `description`; `readLkBg`, `manifest`, `workbox`, `pwaOptions`), `vite.config.ts` (React plugin, `VitePWA(pwaOptions)`, `/api` proxy to `http://localhost:8787` in both `server.proxy` and `preview.proxy`), `index.html` mounting `#root`, and a placeholder `src/main.tsx` importing `@lantern-kit/ui/theme.css`
  - Add `scripts/make-icons.mjs`, `scripts/make-icons.d.mts`, and `scripts/make-icons.test.ts` copied from shelter (Node built-ins only; PNG signature, `IHDR` size, chunk CRCs, no dependency added); run the script once so `public/icons/` holds `icon-192.png`, `icon-512.png`, and `icon-512-maskable.png`
  - Add `README.md` with the run commands (`dev`, `build`, `preview`, `typecheck`, `test`), the note that production deployment is separate and later, and a "Working offline" note that offline reload is checked by hand in a browser and that Airplane_Mode covers SyncClient requests only
  - Add `src/smoke.test.ts` (workspace runs under `npm test`) and `src/import-direction.test.ts` (non-test sources import Core and UI by package name only, import no other `apps/*` workspace, and define no colour literals outside `pwa-manifest.ts`), copying shelter's tests
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, 1.11, 1.12, 8.2, 8.3, 8.8, 10.4, 10.9_

- [ ] 2. Implement the Observation_Schema
  - [ ] 2.1 Create `src/lantern.schema.ts`
    - Export `observationSchema` (`satisfies SchemaSpec`) with one `observations` collection and the seven fields in this order: `title` (required text, "Title"), `category` (required select, "Category", options `wildlife`, `plant`, `water`, `damage`, `other`), `notes` (optional longtext, "Notes"), `location` (optional geo, "Location"), `photo` (optional photo, "Photo"), `observedOn` (optional date, "Observed on"), `count` (optional number, "Count")
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9_

  - [ ] 2.2 Write the schema test `src/lantern.schema.test.ts`
    - `parseSchema` accepts `observationSchema`; the seven fields have the stated types, labels, required flags, and options; `title` is first
    - With a real `LocalStore` over `fake-indexeddb` (copy the setup from shelter's schema test): `create` accepts a complete observation (fictional title, valid Geo_Value, small valid JPEG data URL) and rejects a missing `title`, an empty `title`, a missing `category`, a `category` outside the Category_Options, a `photo` that is not a JPEG data URL or exceeds 150 KB decoded, and a `location` outside the valid ranges, naming the field and the constraint (`required`, `select-option-unknown`, `invalid-photo`, `invalid-geo`)
    - _Requirements: 2.10, 2.11, 2.12, 2.13, 2.14, 11.1, 11.2, 11.3_

- [ ] 3. Build the app shell, routing, and focus management
  - [ ] 3.1 Create `src/route.ts` and `src/route.test.ts`
    - Export `Route` (`list`, `new`, `observation` with `id`), `parseHashRoute`, `routeToHash`, and `groupSpaceCode`, copied from shelter's `route.ts` with the route names `#/`, `#/new`, `#/observation/<id>`; empty, `#`, `#/`, and unknown hashes parse to the list route; the id is URI-decoded
    - Example tests: each route, an unknown route, an id needing URI encoding, and `groupSpaceCode` on a 16-character code and a 15-character code (short final group, no trailing space)
    - _Requirements: 3.6, 4.2, 4.3, 4.4, 4.5, 4.6_

  - [ ] 3.2 Create `src/App.tsx`, `src/AppShell.tsx`, and complete `src/main.tsx`; test the shell and navigation
    - `SurveyApp` accepts `serverUrl` (default `''`), `spaceManager`, `initialAirplaneMode`, `getPosition`, and `encoder`; it renders `LanternProvider` with `observationSchema` and no `joinFallback`, then `SurveyShellAndRoutes` (hash state, `hashchange` listener, route-key focus effect that skips mount, `AppShell`, and the current screen inside `main`), copying shelter's `App.tsx`
    - `AppShell`: `header` with `h1` "Lantern Survey", "Space " plus the grouped code in monospace, "Volunteer: " plus the `displayName`, `SyncGhost`, and `OfflineToggle`; `main.tsx` mounts `SurveyApp`, imports the theme, and sets `document.title` to "Lantern Survey"
    - Until task 4 adds the screens, render the list route only as a placeholder for each screen not yet built; each screen subtask in task 4 replaces its placeholder
    - Write `src/App.test.tsx` with an injected `SpaceManager`: only JoinSpace (no header, no `main`) when no space exists; header, `h1`, grouped code, and "Volunteer: <name>" with a space; `SyncGhost` and `OfflineToggle` present; `updatedBy` equals the `displayName`; header and `main` landmarks; a deep link does not move focus on first render
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 4.1, 4.7, 4.8, 4.9, 4.12, 4.13_

- [ ] 4. Build the three screens
  - [ ] 4.1 Create `src/screens/ObservationListScreen.tsx` and wire it into `App.tsx`
    - `h2` "Observations" (`tabIndex={-1}`, `headingRef`), a "New observation" `lk-button` that sets `#/new`, and `RecordList collection="observations"` whose `onSelect` sets `#/observation/<id>`
    - Write `src/screens/ObservationListScreen.test.tsx`: heading and button render; selecting a row navigates; search filters by `title`, `category`, `notes`, and `count` case-insensitively; an observation with merged fields shows the "merged" badge; an observation created through a second store handle appears without a reload
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 4.11_

  - [ ] 4.2 Create `src/screens/NewObservationScreen.tsx`, wire it into `App.tsx`, and write the create-flow test
    - `h2` "New observation" (focusable), a "Back to observations" button that sets `#/`, and `SchemaForm collection="observations"` in create mode with `getPosition` and `encoder` forwarded from the root and `onSaved` setting `#/`
    - Write `src/create-flow.test.tsx` (injected `SpaceManager`, `getPosition` returning a fictional position, a fake photo encoder returning a small fictional JPEG data URL, a `fetch` that never resolves): one labelled control per field with "required" on Title and Category, a GeoField and a PhotoField; fill Title and Category, press "Use my location", choose a fictional image file, save; the observation is in the list; the stored record holds the injected Geo_Value and a Photo_Value passing `photoByteLength` and `PHOTO_MAX_BYTES`; focus is on the "Observations" heading; an empty submit shows field errors next to Title and Category and keeps entered values; a failing `getPosition` shows the unavailable message and leaves the inputs editable; an encoder that always fails shows the photo error and leaves the value empty
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.10, 4.10, 11.4, 11.5_

  - [ ] 4.3 Create `src/screens/ObservationDetailScreen.tsx`, wire it into `App.tsx`, and test it
    - `h2` "Observation details: <title>" (focusable), "Back to observations" button, `SchemaForm` with `recordId`, `getPosition`, and `encoder`, and `RecordHistory`; when `useRecord` returns null, render "This observation is not on this device yet" with the back button and no form; offer no delete control
    - Write `src/observation-detail.test.tsx`: heading text with the title; editing only `notes` adds exactly one history entry for `notes` and none for unchanged fields; unknown id shows the message and no form and the form and history replace it when the observation arrives through a second store; a remote update to an unedited field shows without a reload and keeps a field the volunteer edited; Restore writes a new edit and the form shows the restored value; the "merged" badge and merged field labels show in the history; no delete control exists
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 4.10, 11.8_

- [ ] 5. Write the navigation, airplane-mode, network, and PWA tests
  - [ ] 5.1 Write `src/navigation.test.tsx` and `src/airplane-mode.test.tsx`
    - Navigation: each route renders its screen; an unknown route shows the list; `hashchange` switches screens; the browser Back button returns to the previous screen; focus lands on the Screen_Heading after each change; both "Back to observations" buttons set `#/`
    - Airplane mode: with `initialAirplaneMode` and a stubbed `fetch`, a full flow of create (injected position and fake encoder), edit, restore, and search makes zero `fetch` calls and the `SyncGhost` shows the airplane-mode text; with airplane off and a `fetch` rejecting with `TypeError`, create and edit still complete and the `SyncGhost` shows a state other than synced, with a pending count of at least 1 after a local change; toggling `OfflineToggle` on stops further `fetch` calls and off resumes syncing with the pending count shown until the push succeeds; the default root records the request path `/api/sync/<space code>`; the app starts with airplane mode off by default
    - _Requirements: 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.10, 8.1, 8.5, 8.6, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 11.6, 11.7_

  - [ ] 5.2 Write `src/no-direct-network.test.ts`
    - Scan the non-test source files of `apps/survey/src` for `fetch(`, `XMLHttpRequest`, `WebSocket`, and `sendBeacon` call expressions using the technique of shelter's `no-direct-network.test.ts`; fail on any match; include a self-check that the scanner finds a planted violation in an in-memory string
    - Assert no element with `role="progressbar"` or `role="dialog"` renders on any screen during a never-resolving `fetch`
    - _Requirements: 8.4, 8.7, 11.9_

  - [ ] 5.3 Write `src/pwa-manifest.test.ts` and `src/build-smoke.test.ts` (own file)
    - `pwa-manifest.test.ts`: `name` "Lantern Survey", `short_name` at most 12 characters, `display`, `start_url`, `scope`, `description`; `theme_color` and `background_color` equal the `--lk-bg` value read from `theme.css`; the three icons with the right sizes and the `maskable` purpose; Workbox denies `/api/` navigations and has no `/api/` runtime cache
    - `build-smoke.test.ts` (`// @vitest-environment node`, timeout 120 000 ms): copy shelter's test, building into a directory under `os.tmpdir()` through the Vite JS API, asserting the manifest and `sw.js` exist, the precache list holds `index.html`, every emitted `.js` and `.css` file, the manifest, and the three icons, and the manifest meets Req 10 criteria 1 to 3; remove the directory afterwards and assert it is gone
    - _Requirements: 10.1, 10.2, 10.3, 10.5, 10.6, 10.7, 10.10, 11.10_

- [ ] 6. Add the Two_Device_Helper and the single property test F1
  - [ ] 6.1 Create `src/test/two-device-helper.ts` and its test
    - Copy shelter's helper: `createTwoDevices({ schema, displayNames, seed })` returning `{ a, b, exchange(), close() }`, each replica a `LocalStore` over its own `fake-indexeddb` `IDBFactory` with space name `SURVEY-TWO-DEVICES`, outboxes filled from `doc.on('update')` (skipping origin `'remote'`), `exchange()` with a `mulberry32` shuffle and seeded duplicate deliveries applied with origin `'remote'`; not exported from any barrel
    - Write `src/test/two-device-helper.test.ts`: devices diverge while apart, converge after `exchange()`, a repeated `exchange()` changes nothing, `close()` is safe to call twice
    - _Requirements: 12.2, 12.5, 11.1_

  - [ ] 6.2 Write `src/f1-offline-convergence.prop.test.ts`
    - **Property 1: Two offline devices converge with valid photos (F1)**
    - Generate programmes with fast-check: each creation uses a fictional `title`, a valid `category`, and optionally a Geo_Value in range, a Photo_Value built as `data:image/jpeg;base64,` plus the base64 of a small generated byte array, an ISO `observedOn`, and a small integer `count`; each edit changes a generated Observation_Field (including replacing `photo` with a different generated Photo_Value) of an observation the acting device holds; programmes start empty or from the same seed observations; the devices exchange nothing while the programme runs
    - After one `exchange()` with a generated seed, assert both devices hold the same set of ids with identical values for every Observation_Field, every created observation appears exactly once on both, and every present `photo` value has `photoByteLength` not `null` and at most `PHOTO_MAX_BYTES`
    - `numRuns >= 200`, fixed seed, tagged `// Feature: field-survey, Property 1: Two offline devices converge with valid photos`; this is the only property test in the app
    - **Validates: Requirements 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7, 11.11**

- [ ] 7. Final checkpoint - Ensure all tests pass
  - Run `npm test` at the repository root; all tests across core, ui, server, shelter, and survey must pass
  - Run the root TypeScript typecheck across all workspaces with zero errors, and no `any` at trust boundaries without a justifying comment
  - Confirm `f1-offline-convergence.prop.test.ts` is the only `*.prop.test.ts` file in `apps/survey`, with `numRuns >= 200` and a fixed seed, that no file under `packages/` or `server/` changed, and that the build smoke test leaves no temporary directory behind
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- F1 is the only property test and is required, not optional; there is no route round-trip property in this app.
- The app changes nothing in Core, UI, or the server; the Two_Device_Helper stays app-local and unexported.
- Copy shelter's files and patterns rather than inventing new ones; differences stay in names, routes, schema, and manifest text.
- The build smoke test (task 5.3) is in its own file with its own 120 s timeout, builds into a temporary directory, and removes it afterwards.
- All fixtures and generators use clearly fictional data; no real names, places, coordinates of real sites, or identifiers.
- Components never await the network; tests stub the global `fetch` because `LanternProvider` has no fetch injection.
- Development servers are run manually, never as part of the test suite.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "3.1"] },
    { "id": 2, "tasks": ["2.2", "3.2"] },
    { "id": 3, "tasks": ["4.1"] },
    { "id": 4, "tasks": ["4.2"] },
    { "id": 5, "tasks": ["4.3"] },
    { "id": 6, "tasks": ["5.1", "5.2", "5.3", "6.1"] },
    { "id": 7, "tasks": ["6.2"] },
    { "id": 8, "tasks": ["7"] }
  ]
}
```
