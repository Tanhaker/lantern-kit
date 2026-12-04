# Implementation Plan: Shelter Check-in

## Overview

Build `apps/shelter` (`@lantern-kit/app-shelter`), the Shelter Check-in demo app, on top of `@lantern-kit/core` and `@lantern-kit/ui`. The order is: workspace and root wiring, the Guest_Schema and its tests, the app-local Two_Device_Helper, the app shell with providers, hash navigation and focus management, the three screens, sync/proxy/airplane behavior, the PWA configuration with the icon script and README note, example tests, the required property tests S1 and S2, the demo-scenario test, and the build smoke test in its own file. The final checkpoint follows. The last two tasks are optional: the additive `RecordList` row-extension prop in `packages/ui` (its own task), then the "Possible match" badge with its pure helper.

Implementation is TypeScript strict throughout. The app adds no code to Core or UI, except the optional additive `RecordList` prop in task 13. Tests use Vitest, `@testing-library/react`, jsdom, `fake-indexeddb`, and a mocked `fetch`, colocated with the code, using clearly fictional data only (for example "Wren Hollow"). Property tests live in `*.prop.test.ts` files, run with fast-check at `numRuns >= 200` and a fixed seed, and are required.

## Tasks

- [x] 1. Create the `apps/shelter` workspace and wire it into the repo root
  - Create `apps/shelter/package.json`: name `@lantern-kit/app-shelter`, private, `type: module`, scripts `dev` (`vite`), `build` (`vite build`), `preview` (`vite preview`), `typecheck` (`tsc --noEmit`); runtime dependencies `@lantern-kit/core`, `@lantern-kit/ui`, `react`, `react-dom`; devDependencies limited to `vite`, `@vitejs/plugin-react`, `vite-plugin-pwa`, `typescript`, `vitest`, `jsdom`, `@testing-library/react`, `@testing-library/user-event`, `@testing-library/jest-dom`, `fast-check`, `fake-indexeddb`, `yjs`, `@types/react`, `@types/react-dom`, matching versions already used by `packages/ui`
  - Add `"apps/*"` to the `workspaces` array in the root `package.json`, append `&& npm run typecheck -w @lantern-kit/app-shelter` to the root `typecheck` script, and run `npm install` so workspace links resolve
  - Add `apps/shelter/tsconfig.json` extending `tsconfig.base.json` (same shape as `packages/ui/tsconfig.json`: Bundler resolution, DOM libs, `jsx: react-jsx`)
  - Add `apps/shelter/vitest.config.ts` (`name: 'shelter'`, `environment: 'jsdom'`, `include: ['src/**/*.test.{ts,tsx}']`, `setupFiles: ['./src/test/setup.ts']`) and `src/test/setup.ts` loading `@testing-library/jest-dom/vitest`; add `'apps/shelter/vitest.config.ts'` to `projects` in the root `vitest.config.ts`
  - Add a minimal `apps/shelter/vite.config.ts` (React plugin only for now), `index.html` mounting `#root`, a barrel-free `src/main.tsx` placeholder importing `@lantern-kit/ui/theme.css`, and a smoke test `src/smoke.test.ts` confirming the workspace runs under `npm test`
  - Add an import-direction test `src/import-direction.test.ts`: non-test sources import Core and UI by package name only, import no other `apps/*` workspace, and define no colour literals outside the PWA configuration
  - Covers: Req 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, 1.11

- [x] 2. Implement the Guest_Schema
  - [x] 2.1 Create `src/lantern.schema.ts`
    - Export `guestSchema` as a single `guests` collection with the seven fields in this order: `fullName` (required text, "Full name"), `householdSize` (optional number, "Household size"), `bed` (optional text, "Bed"), `needs` (optional multiselect, "Needs", options `insulin`, `wheelchair`, `infant formula`, `oxygen`, `pet`, `dietary`), `arrivedOn` (optional date, "Arrived on"), `status` (required select, "Status", options `checked-in`, `moved`, `departed`), `notes` (optional longtext, "Notes")
    - No `photo` and no `geo` field; `fullName` is declared first
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 2.10_

  - [x] 2.2 Write schema example tests `src/lantern.schema.test.ts`
    - `parseSchema` accepts `guestSchema`; the seven fields have the stated types, required flags, labels, and options; no `photo` or `geo` field; `fullName` is first
    - With a real `LocalStore` over `fake-indexeddb`: `create` accepts a complete guest and rejects a missing `fullName`, an empty `fullName`, a missing `status`, a `status` outside the Status_Options, and a `needs` entry outside the Need_Options, naming the field and the constraint (`required` or `select-option-unknown`)
    - _Requirements: 2.11, 2.12, 2.13, 11.2, 11.3_

- [x] 3. Implement the app-local Two_Device_Helper (`src/test/two-device-helper.ts`)
  - Export `createTwoDevices({ schema, displayNames, seed })` returning `{ a, b, exchange(), close() }`, modeled on `packages/core/src/test/harness.ts` but fixed at two replicas and without partitions
  - Each replica is a `LocalStore` over its own `fake-indexeddb` `IDBFactory`, with its own `displayName`; capture each store's emitted Yjs updates in an outbox
  - `exchange()` delivers every undelivered update from each side to the other with origin `'remote'`, in a seeded order (`mulberry32`) and with seeded duplicate deliveries
  - Keep the helper unexported from any package barrel and add nothing to Core
  - Write `src/test/two-device-helper.test.ts`: two devices diverge while apart, converge after `exchange()`, repeated `exchange()` changes nothing, `close()` releases both stores
  - Covers: Req 12.2, 12.4, 13.2, 13.3, 14.1 (Two_Device_Helper definition in the Glossary)

- [x] 4. Build the app shell, providers, navigation, and focus management
  - [x] 4.1 Create `src/route.ts` and its tests
    - Export `Route`, `parseHashRoute(hash)`, `routeToHash(route)`, and `groupSpaceCode(code)`; empty, `#`, `#/`, and unknown hashes parse to the list route; `#/check-in` and `#/guest/<id>` (URI-decoded) parse to their routes
    - Write `src/route.test.ts` for each route, an unknown route, an id needing URI encoding, and `groupSpaceCode` on a 16-character code and a 15-character code (short final group, no trailing space)
    - Write `src/route.prop.test.ts` (fast-check, `numRuns >= 200`, fixed seed): for all routes, `parseHashRoute(routeToHash(route))` equals the route
    - _Requirements: 4.2, 4.3, 4.4, 4.5, 4.6, 3.6_

  - [x] 4.2 Create `src/App.tsx`, `src/AppShell.tsx`, and complete `src/main.tsx`
    - `ShelterApp` accepts `serverUrl` (default `''`), `spaceManager`, and `initialAirplaneMode`, and renders `LanternProvider` with `guestSchema` and no `joinFallback`, so JoinSpace shows before a space exists and no shell or screen is mounted
    - Inside the provider, `ShelterShellAndRoutes` holds the hash in state, listens to `hashchange`, parses it with `parseHashRoute`, renders `AppShell` (a `header` with `h1` "Lantern Shelter", "Space " plus the Grouped_Space_Code in monospace, "Volunteer: " plus the `displayName`, `SyncGhost`, `OfflineToggle`) and the current screen in `main`
    - Move focus to the Screen_Heading (`tabIndex={-1}`) whenever the route changes, skipping the first render so a deep link does not steal focus; screens receive a `headingRef` prop
    - Render temporary list-route placeholders only for screens not built yet; each later screen task replaces its placeholder
    - `main.tsx` mounts `ShelterApp`, imports `@lantern-kit/ui/theme.css`, and sets `document.title` to "Lantern Shelter"
    - Write `src/App.test.tsx` with an injected `SpaceManager`: JoinSpace only (no header, no `main`) with no space; header, `h1`, grouped code, and volunteer line with a space; `SyncGhost` and `OfflineToggle` present; `updatedBy` equals the `displayName`; header and `main` landmarks; deep link does not move focus on first render
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 4.1, 4.7, 4.8, 4.9, 4.12, 4.13_

- [x] 5. Build the three screens
  - [x] 5.1 Create `src/screens/GuestListScreen.tsx` and wire it into `App.tsx`
    - `h2` "Guests" with `tabIndex={-1}` and the `headingRef`, a "New check-in" `lk-button` that sets the hash to `#/check-in`, and `RecordList collection="guests"` whose `onSelect` sets the hash to `#/guest/<id>`
    - Write `src/screens/GuestListScreen.test.tsx`: heading and button render; selecting a row navigates; search filters by `fullName`, `bed`, `needs`, and `notes` case-insensitively; a guest with merged fields shows the "merged" badge; a guest created through a second store handle appears without a reload
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 4.11_

  - [x] 5.2 Create `src/screens/CheckInScreen.tsx` and wire it into `App.tsx`
    - `h2` "New check-in" (focusable), a "Back to guest list" button that sets the hash to `#/`, and `SchemaForm collection="guests"` in create mode whose `onSaved` sets the hash to `#/`
    - Write `src/screens/CheckInScreen.test.tsx`: one labelled control per Guest_Field with "required" on Full name and Status; empty submit shows field errors and keeps entered values and the screen; valid submit lands on the list with the new guest and focus on the "Guests" heading
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.6, 4.10_

  - [x] 5.3 Create `src/screens/GuestDetailScreen.tsx` and wire it into `App.tsx`
    - `h2` "Guest details: <fullName>" (focusable), "Back to guest list" button, `SchemaForm` with `recordId`, and `RecordHistory`; when `useRecord` returns null, render "This guest is not on this device yet" with the back button and no form; offer no delete control
    - Write `src/screens/GuestDetailScreen.test.tsx`: heading text with the guest name; unknown id shows the message and no form; the form and history replace the message when the guest arrives through a second store; a remote update to an unedited field shows without a reload and keeps a field the volunteer edited; Restore writes a new edit and the form shows the restored value; merged field labels and the "merged" badge show in the history; no delete control exists
    - _Requirements: 7.1, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 4.10_

- [x] 6. Configure sync, the dev proxy, and network independence
  - [x] 6.1 Add the `/api` proxy and the README
    - In `apps/shelter/vite.config.ts` add `server.proxy` and `preview.proxy` for `/api` to `http://localhost:8787`; keep `serverUrl` defaulting to `''` in `ShelterApp`
    - Create `apps/shelter/README.md` with the commands to run the server and the app (`dev`, `build`, `preview`, `typecheck`, `test`), and a short note that production deployment is separate and later, as a function at `/api/sync/[space]` wrapping the existing server handler
    - _Requirements: 8.1, 8.2, 8.3, 8.8_

  - [x] 6.2 Write the static no-direct-network test `src/no-direct-network.test.ts`
    - Scan the non-test source files of `apps/shelter/src` for `fetch(`, `XMLHttpRequest`, `WebSocket`, and `sendBeacon` call expressions (same specifier-scanning technique as `packages/ui/src/import-direction.test.ts`, matching call expressions); fail on any match; include a self-check that the scanner finds a planted violation in an in-memory string
    - Confirm no loading spinner, blocking dialog, or network-dependent disabled control exists in the screens by asserting no element with `role="progressbar"` or `role="dialog"` renders on any screen during a never-resolving `fetch`
    - _Requirements: 8.4, 8.5, 8.7, 11.10_

- [x] 7. Add the PWA configuration, the icon script, and the README note
  - [x] 7.1 Create `scripts/make-icons.mjs` and its test
    - Node script using only built-in modules: draw a flat lantern glyph (token colours read from `@lantern-kit/ui/theme.css`) into RGBA buffers at 192×192, 512×512, and a 512×512 maskable variant with safe-zone padding; encode each as PNG by hand (signature, `IHDR`, one `IDAT` via `node:zlib` `deflateSync`, `IEND`, with a self-contained CRC-32); write `public/icons/icon-192.png`, `icon-512.png`, and `icon-512-maskable.png`, one file at a time, exiting non-zero on failure
    - Export the encoder functions so the test can import them; write `scripts/make-icons.test.ts` (included by the shelter vitest project) asserting the PNG signature, the `IHDR` width and height, a valid CRC for every chunk, and that the script adds no dependency to `package.json`
    - Add `predev` and `prebuild` scripts in `apps/shelter/package.json` running the icon script, and run it once so `public/icons/` exists
    - _Requirements: 10.3, 10.4_

  - [x] 7.2 Configure `vite-plugin-pwa` in `vite.config.ts`
    - Add `readLkBg()` extracting `--lk-bg` from `@lantern-kit/ui/theme.css` with the regex `/--lk-bg\s*:\s*([^;]+);/`; export the manifest object from a small `pwa-manifest.ts` module so the config test can import it
    - Manifest: `name` "Lantern Shelter", `short_name` "Lantern", `description` non-empty, `display` `standalone`, `start_url` and `scope` `/`, `theme_color` and `background_color` from `readLkBg()`, the 192, 512, and 512 maskable icons
    - Workbox: `registerType: 'autoUpdate'`, `navigateFallback: 'index.html'`, `navigateFallbackDenylist: [/^\/api\//]`, no runtime caching for `/api/`; add no update-polling code to the app
    - _Requirements: 10.1, 10.2, 10.3, 10.5, 10.6, 10.7, 10.9_

  - [x] 7.3 Write the PWA configuration test and add the offline-reload note
    - Write `src/pwa-manifest.test.ts`: `name`, `short_name` (at most 12 characters), `display`, `start_url`, `scope`, `description`; `theme_color` and `background_color` equal the `--lk-bg` value read from `theme.css`; the three icons with the right sizes and the `maskable` purpose; the Workbox configuration denies `/api/` navigations and has no `/api/` runtime cache
    - Add a "Working offline" section to `apps/shelter/README.md`: the app and saved guests reopen with no network after the first load; offline reload is checked by hand in a browser (not automated); Airplane_Mode covers SyncClient requests only and is not persisted across reloads
    - _Requirements: 10.1, 10.2, 10.3, 10.6, 10.7, 10.8, 11.11_

- [x] 8. Write the example-based flow tests
  - [x] 8.1 Write `src/check-in-flow.test.tsx`
    - With an injected `SpaceManager` and a `fetch` that never resolves, check in "Caspar Spectre" through the Check_In_Screen and find the guest in the list; the list shows the guest with no `fetch` call completing
    - _Requirements: 6.5, 8.5, 11.1, 11.4_

  - [x] 8.2 Write `src/detail-edit.test.tsx`
    - Create a guest, open the Guest_Detail_Screen, change only the `bed` field, save, and assert the history gains exactly one entry for `bed` and no entry for any unchanged field, and that unchanged fields keep their stored values
    - _Requirements: 7.2, 11.5_

  - [x] 8.3 Write `src/airplane-and-sync.test.tsx`
    - Airplane on (`initialAirplaneMode`): a full flow of check-in, edit, restore, and search makes zero `fetch` calls, and the `SyncGhost` shows the airplane-mode text
    - Airplane off with a `fetch` rejecting with `TypeError`: check-in and edit still complete, and the `SyncGhost` shows a state other than synced; after a local change the pending state shows a count of at least 1
    - Toggle the `OfflineToggle` on: no further `fetch` calls; toggle off: syncing resumes and the pending count shows until the push succeeds; a default root records a request path `/api/sync/<space code>`; the app starts with airplane mode off by default
    - _Requirements: 8.1, 8.6, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 11.8, 11.9, 11.12_

  - [x] 8.4 Write `src/navigation.test.tsx`
    - Each route renders its screen; an unknown route shows the list; `hashchange` switches screens; the browser Back button returns to the previous screen; focus lands on the Screen_Heading after each screen change; the "Back to guest list" buttons set `#/`; the guest detail screen shows "not on this device yet" for an unknown id and replaces it when that guest later appears in the store
    - _Requirements: 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.10, 7.5, 7.6, 11.6, 11.7_

- [x] 9. Write the required property tests S1 and S2
  - [x] 9.1 Write `src/s1-no-lost-checkins.prop.test.ts`
    - **Property 1: No lost check-ins (S1)**
    - Generate programmes of check-ins (fictional `fullName`, valid `status`, including equal names on both devices) and edits of a Guest_Field of a guest the acting device holds, applied to two devices that exchange nothing while the programme runs; programmes start empty or from the same seed guests
    - After one `exchange()` with generated order and duplicates, assert both devices hold the same set of guest ids, every created guest appears exactly once on both, and no guest has a different number of history entries on the two devices
    - fast-check, `numRuns >= 200`, fixed seed, tagged `// Feature: shelter-checkin, Property 1: No lost check-ins`; required
    - **Validates: Requirements 12.1, 12.2, 12.3, 12.4, 12.5, 12.6**

  - [x] 9.2 Write `src/s2-concurrent-edits.prop.test.ts`
    - **Property 2: Concurrent edits keep history and converge (S2)**
    - Create one guest on both devices through an initial `exchange()`, then apply one generated edit per device with equal, disjoint, or overlapping field sets, each field set to a value valid for it; after a second `exchange()` assert identical values for every Guest_Field on both devices; every written value is the `newValue` of a history entry on both devices; a field written with different values is in `getMergedFields` on both; a field written with equal values shows that value (no merged-field assertion); a field written by only one edit holds that value on both and is not merged
    - fast-check, `numRuns >= 200`, fixed seed, tagged `// Feature: shelter-checkin, Property 2: Concurrent edits keep history and converge`; required
    - **Validates: Requirements 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7**

- [x] 10. Write the demo-scenario test `src/demo-scenario.test.ts`
  - Use the Two_Device_Helper to create Device A and Device B for one logical space, each with a `SyncClient` whose mocked `fetch` records calls and whose Airplane_Mode is on
  - Create "Wren Hollow" (`householdSize` 4, `status` `checked-in`) on A, `exchange()`; offline, set `bed` to "B-12" on A, and on B add `needs` entry `insulin` then set `bed` to "B-14" in two separate `update` calls
  - Assert B's Pending_Count is 2 and its Status_Label text contains 2 and is not the synced label; after `exchange()` assert both devices show the same `bed`, `needs` includes `insulin`, `householdSize` is still 4, both histories hold `bed` entries with `newValue` "B-12" and "B-14", and `bed` is in the merged fields on both
  - Restore the "B-12" entry on one device, `exchange()`, assert "B-12" is the current `bed` on both and `bed` is no longer merged; assert the mocked `fetch` of both clients recorded zero calls
  - Use fictional data only
  - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7, 14.8, 14.9, 14.10_

- [x] 11. Write the build smoke test `src/build-smoke.test.ts` (own file)
  - Run a Vite build through the Vite JS API (`build()`), or `node:child_process` with `vite build --outDir`, into a directory under `os.tmpdir()`; give the test a 120 000 ms timeout; remove the directory in `afterAll`/`finally` with `fs.rm(dir, { recursive: true, force: true })` and assert it is gone
  - Assert the generated manifest and service worker files exist; the precache list in the emitted `sw.js` contains `index.html`, every emitted `.js` and `.css` file, the manifest, and the icon files; the manifest satisfies Req 10 criteria 1 to 3 (name, short name, display, start URL, scope, description, `--lk-bg` colours, the three icons)
  - Keep this test in its own file so the default timeout of every other test file stays untouched
  - _Requirements: 10.5, 10.10_

- [ ] 12. Final checkpoint — full test run and strict typecheck
  - Run `npm test` at the repository root; all tests across core, ui, server, and shelter must pass
  - Run the root TypeScript typecheck across all workspaces; zero errors, and no `any` at trust boundaries without a justifying comment
  - Confirm S1 and S2 exist as `*.prop.test.ts` files with `numRuns >= 200` and a fixed seed, that the existing Core, UI, and server suites still pass unchanged, and that the build smoke test leaves no temporary directory behind
  - Ask the user if questions arise.

- [ ] 13. Add the additive `RecordList` row-extension prop in `packages/ui` (optional)
  - [ ]* 13.1 Add an optional `rowBadges?: (record: RecordData) => ReactNode` prop to `packages/ui/src/RecordList.tsx`
    - When the prop is omitted, rendering is byte-for-byte identical to today; when given, render the returned node in each row beside the existing "merged" badge, as text that conveys its meaning without colour alone
    - Export the updated props type from the `packages/ui` barrel
    - _Requirements: 15.8_

  - [ ]* 13.2 Write tests for the new prop in `packages/ui/src/RecordList.test.tsx`
    - With the prop omitted, the existing `RecordList` tests pass unchanged; with the prop, the callback runs once per row with that row's record, its output renders in the right row only, it appears alongside the "merged" badge when both apply, and a callback returning `null` renders nothing extra
    - _Requirements: 15.8_

- [ ] 14. Add the "Possible match" badge and pure helper (optional)
  - [ ]* 14.1 Create `src/possible-match.ts` and its example tests
    - `normaliseName(fullName)` trims, collapses whitespace runs to one space, and lower-cases; `possibleMatchIds(guests)` returns the ids of guests sharing a Normalised_Name with at least one other guest and ignores guests whose Normalised_Name is empty
    - Write `src/possible-match.test.ts` with examples for "Wren Hollow" and " wren   HOLLOW " (a match), distinct names (empty set), and empty names (ignored)
    - _Requirements: 15.1, 15.2, 15.7_

  - [ ]* 14.2 Write `src/possible-match.prop.test.ts`
    - **Property 3: Name normalisation is idempotent and case- and whitespace-insensitive**
    - **Property 4: `possibleMatchIds` returns exactly the guests sharing a Normalised_Name**
    - For all generated names, `normaliseName` is idempotent and unchanged by case changes and by extra whitespace; for all generated guest lists, `possibleMatchIds` returns exactly the ids of guests that share a Normalised_Name with another guest (fast-check, `numRuns >= 200`, fixed seed)
    - **Validates: Requirements 15.2, 15.6**

  - [ ]* 14.3 Wire the badge into `GuestListScreen` and test it
    - Pass `rowBadges` to `RecordList`, showing the text "Possible match" for every guest in `possibleMatchIds(useRecords('guests'))` and nothing on other rows; the guest data is never merged, hidden, or deleted
    - Add example tests to `GuestListScreen.test.tsx`: the pair "Wren Hollow" and " wren   HOLLOW " both show the badge; a unique name shows none; the badge shows together with the "merged" badge when both apply; both guests remain in the list
    - _Requirements: 15.3, 15.4, 15.5, 15.7, 15.8_

## Notes

- Property tests (S1, S2, and the route round trip) are required, not optional; every one runs with fast-check at `numRuns >= 200` and a fixed seed.
- Only tasks 13 and 14 are optional; they come last, after the final checkpoint, and the badge task depends on the `RecordList` prop task.
- The app adds no code to Core or UI except the optional additive `RecordList` prop in task 13; the Two_Device_Helper stays app-local and unexported.
- The build smoke test (task 11) is in its own file with its own 120 s timeout, builds into a temporary directory, and removes it afterwards.
- All fixtures and generators use clearly fictional data (for example "Wren Hollow", "Caspar Spectre", bed labels such as "B-12") per Req 11.1 and 14.10.
- Components never await the network; tests stub the global `fetch` because `LanternProvider` has no fetch injection.
- Development servers are run manually, never as part of the test suite.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["2.2", "3"] },
    { "id": 3, "tasks": ["4.1"] },
    { "id": 4, "tasks": ["4.2"] },
    { "id": 5, "tasks": ["5.1"] },
    { "id": 6, "tasks": ["5.2"] },
    { "id": 7, "tasks": ["5.3"] },
    { "id": 8, "tasks": ["6.1"] },
    { "id": 9, "tasks": ["6.2", "7.1"] },
    { "id": 10, "tasks": ["7.2"] },
    { "id": 11, "tasks": ["7.3"] },
    { "id": 12, "tasks": ["8.1", "8.2", "8.3", "8.4"] },
    { "id": 13, "tasks": ["9.1", "9.2", "10"] },
    { "id": 14, "tasks": ["11"] },
    { "id": 15, "tasks": ["12"] },
    { "id": 16, "tasks": ["13.1"] },
    { "id": 17, "tasks": ["13.2", "14.1"] },
    { "id": 18, "tasks": ["14.2", "14.3"] }
  ]
}
```
