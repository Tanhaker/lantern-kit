# Implementation Plan: Lantern Kit UI Library

## Overview

Build `packages/ui` (`@lantern-kit/ui`), the React component library for both demo apps, on top of `@lantern-kit/core`. Two small additive Core exports come first, each in its own task with tests: `SyncClient.onChange` (Sync_Snapshot) and `photoByteLength`. Then the workspace and theme, the pure modules with their property tests, the provider and hooks, and finally the components. Implementation is TypeScript strict throughout. Correctness is proven with fast-check property tests (`numRuns >= 200`, fixed seed, files named `*.prop.test.ts`) and example-based Vitest + `@testing-library/react` tests, all colocated with the code and using clearly fictional data only.

Component tests run against a real `LocalStore` with `fake-indexeddb` and a mock fetch, and inject geolocation, clipboard, and Photo_Encoder dependencies. No existing Core behavior changes. Each task keeps the `src/index.ts` barrel in step with the modules it adds.

## Tasks

- [ ] 1. Add `SyncClient.onChange` to Core (`packages/core/src/sync-client.ts`)
  - Add a `Sync_Snapshot` type `{ status, pendingCount, airplaneMode }` and export it, with `onChange`, from the Core barrel (`packages/core/src/index.ts`)
  - Add a second listener set `changeListeners` beside the existing `onStatusChange` set; `onChange(cb)` returns an unsubscribe function with the same shape as `onStatusChange`
  - Add one `emitChange()` call at the end of `setStatus`, after `currentStatus` is assigned; it snapshots `{ status, pendingCount, airplaneMode }` and skips the call when the snapshot equals the last one it emitted
  - Leave `onStatusChange` dispatch, its `changed` comparison, and every existing call site untouched; swallow `onChange` listener exceptions the same way `onStatusChange` does
  - Write example-based tests in `sync-client.test.ts` (existing fake timers and mock fetch): status change fires `onChange`; `pendingCount` change while status stays offline fires `onChange` and not `onStatusChange`; airplane toggle while already offline fires `onChange`; unsubscribe stops further calls; existing `onStatusChange` tests still pass unchanged
  - Write **Core-P1** in `packages/core/src/sync.prop.test.ts`, reusing the existing mock-fetch and mock-timer harness: for all sequences of local edits and airplane toggles, the last `Sync_Snapshot` received by an `onChange` subscriber equals the client's current `status`, `pendingCount`, and `airplaneMode`, and `onStatusChange` fires exactly when `status` changes (fast-check, `numRuns >= 200`, fixed seed)
  - Covers: Req 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 1.11
  - **Property 4: Sync change notification honesty (Core-P1)**
  - **Validates: Requirements 14.2, 14.4, 14.6**

- [ ] 2. Add `photoByteLength` to Core (`packages/core/src/schema.ts`)
  - Add `export function photoByteLength(dataUrl: string): number | null` using the existing `PHOTO_DATA_URL_RE` and `base64ByteLength`; return null when the regex does not match or the base64 part is malformed
  - Refactor `isPhotoValue` to call `photoByteLength` and compare against `PHOTO_MAX_BYTES`; same regex, same helper, identical behavior for every input
  - Confirm the Core barrel re-exports the new name (the barrel already re-exports `schema.js`; add a barrel line only if it does not)
  - Write example-based tests in `schema.test.ts`: valid JPEG data URL returns its decoded byte count, wrong MIME type returns null, malformed base64 returns null, boundary at exactly `PHOTO_MAX_BYTES` and one byte over; existing photo tests still pass unchanged
  - Write **Core-P2** in `packages/core/src/schema.prop.test.ts`: for all strings (arbitrary, plus generated near-valid data URLs around the size limit), `photoByteLength(s)` is a non-null number at most `PHOTO_MAX_BYTES` exactly when `conforms` accepts `s` as a photo value (fast-check, `numRuns >= 200`, fixed seed)
  - Covers: Req 15.1, 15.2, 15.3, 15.4, 15.6, 1.11
  - **Property 5: Photo size measure agrees with validation (Core-P2)**
  - **Validates: Requirements 15.2, 15.3, 15.4, 15.6**

- [ ] 3. Set up the `packages/ui` workspace, theme, and contrast test
  - Create `packages/ui/package.json`: name `@lantern-kit/ui`, `dependencies: { "@lantern-kit/core": "*" }` only, `peerDependencies` `react` and `react-dom` at `^18.0.0`, `devDependencies` `typescript`, `vitest`, `jsdom`, `@testing-library/react`, `@testing-library/jest-dom`, `@testing-library/user-event` (only if needed), `@types/react`, `@types/react-dom`, `react`, `react-dom`, `fast-check`, `fake-indexeddb`
  - Add `packages/ui` to the root `package.json` `workspaces` array and run `npm install` so the workspace links resolve
  - Add a `"typecheck": "tsc --noEmit"` script to `packages/ui/package.json` (npm runs workspace scripts from `packages/ui`, so this checks `packages/ui/tsconfig.json`, matching `core` and `server`), and append `&& npm run typecheck -w @lantern-kit/ui` to the root `package.json` `typecheck` script so the task 11 typecheck covers the UI package
  - Add `packages/ui/tsconfig.json` extending `tsconfig.base.json` (strict, `jsx: react-jsx`, DOM lib)
  - Add `packages/ui/vitest.config.ts` (`name: 'ui'`, `environment: 'jsdom'`, `include: ['src/**/*.test.{ts,tsx}']`, `setupFiles: ['./src/test/setup.ts']`) and `src/test/setup.ts` loading the `@testing-library/jest-dom` matchers; jsdom applies to this project only
  - Add `'packages/ui/vitest.config.ts'` to `projects` in the root `vitest.config.ts`
  - Create the `src/index.ts` barrel (initially exporting the theme token constants and `contrastRatio`; later tasks add their modules)
  - Write `src/theme.css` with `--lk-*` Design_Tokens: dark background, amber `--lk-accent`, spacing, type scale, `--lk-touch-min: 48px`, focus ring (at least 3 px), motion values, and a `prefers-reduced-motion: reduce` block disabling all animations and transitions
  - Write `src/tokens.ts` exporting token-name constants and `CONTRAST_PAIRS` (the explicit intended foreground/background pairs, each with its threshold: 4.5 normal text, 3 large text and UI boundaries, including the focus ring against its adjacent background)
  - Write `src/contrast.ts` with `contrastRatio(fgHex, bgHex)` (WCAG relative luminance; throws on anything other than `#rrggbb`)
  - Write `src/contrast.test.ts` that reads `theme.css` text, parses each declared `--lk-*` hex value, asserts every pair in `CONTRAST_PAIRS` exists in the CSS and meets its threshold, and tests only those pairs; add a small example test of `contrastRatio` (black/white is 21) and the throw on a non-hex value
  - Add a smoke test that the barrel imports, and add an import-direction check (a test scanning `packages/ui/src` and `packages/core/src` sources: UI imports Core only by package name, never `apps/*`, and Core never imports `@lantern-kit/ui`)
  - Covers: Req 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, 2.1, 2.2, 2.3, 2.4, 2.8, 13.6

- [ ] 4. Implement `statusLabel` and form value conversion (pure modules)
  - `src/status-label.ts`: `statusLabel(status, pendingCount)` returning `{ state, text }` per design §3.3; `synced` with `pendingCount > 0` is promoted to `pending`; pending text includes the count; offline, syncing, and error keep their state key and append the count when `pendingCount > 0`; error text includes `status.reason`; export the Synced_Label text as a constant
  - `src/form-values.ts`: `toFormInput`, `fromFormInput`, `buildValues` per design §3.3 (date `slice(0, 10)`; empty string to null for number, select, date, photo; empty `lat` and `lng` to null; non-finite number string returned raw; one bad geo coordinate becomes `NaN`; `buildValues` omits null results on create and includes only changed fields on update)
  - Write example-based tests `status-label.test.ts` (each of the five states, pending count text, error reason, airplane-independent) and `form-values.test.ts` (each field type's conversion, empty-string cases, raw non-finite number string, geo `NaN` side, create versus update `buildValues`, untouched stored datetime never rewritten)
  - Write **P-UI1** in `status-label.prop.test.ts`: for all `SyncStatus` values and non-negative integer `pendingCount`, the state key is one of the five keys and the text differs from the Synced_Label whenever `pendingCount > 0` (fast-check, `numRuns >= 200`, fixed seed, tagged `// Feature: ui-library, Property P-UI1: Status-label honesty`)
  - Write **P-UI2** in `form-values.prop.test.ts`: for all valid `FieldSpec` definitions and non-null `FieldValue`s valid for them (finite numbers, `YYYY-MM-DD` dates only), `fromFormInput(field, toFormInput(field, value))` equals the original, comparing numbers with `===` (fast-check, `numRuns >= 200`, fixed seed, tagged `// Feature: ui-library, Property P-UI2: Form value round-trip`)
  - Export both modules from the barrel
  - Covers: Req 4.1, 4.2, 4.3, 4.4, 4.5, 4.11, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8
  - **Property 1: Status-label honesty (P-UI1)**
  - **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.11**
  - **Property 2: Form value round-trip (P-UI2)**
  - **Validates: Requirements 6.1, 6.2, 6.8**

- [ ] 5. Implement `formatValue` and `compressPhoto` (pure modules)
  - `src/format-value.ts`: `formatValue(field, value)` per design §3.3 and Req 16: `null` or absent returns "empty"; photo returns `{ kind: 'photo', alt }` and never the data URL as text; geo returns `lat.toFixed(5), lng.toFixed(5)`; multiselect joined with `, `; everything else `String(value)`; pure, no side effects
  - `src/compress-photo.ts`: `PhotoEncoder` type, `CompressResult`, and `compressPhoto(file, encoder)` iterating a fixed 8-step table of decreasing `(maxDimension, quality)`; measure each result with `photoByteLength` and `PHOTO_MAX_BYTES` imported from `@lantern-kit/core`; stop at the first result that fits; never call the encoder a ninth time; return `photo-too-large` when every step produced a well-formed oversized result and `photo-encode-failed` when the encoder threw or returned a string `photoByteLength` rejects
  - Write example-based tests `format-value.test.ts`: null shows "empty", photo returns the `{ kind: 'photo' }` object with alt text and no data URL, geo precision, multiselect join, number/date/boolean/select passthrough
  - Write example-based tests `compress-photo.test.ts`: first step fits, fits on a later step, all steps oversized gives `photo-too-large`, a throwing encoder gives `photo-encode-failed`, a malformed result gives `photo-encode-failed`, one failing step followed by a fitting step still succeeds, exactly 8 calls at most
  - Write **P-UI3** in `compress-photo.prop.test.ts`: for all image byte sizes and all fake `PhotoEncoder`s generated by fast-check (including throwing and always-oversized ones, no real canvas), `compressPhoto` calls the encoder at most 8 times and returns either a data URL with `photoByteLength` at most `PHOTO_MAX_BYTES` that also passes Core's own photo validation (`conforms`), or one of the two typed errors (fast-check, `numRuns >= 200`, fixed seed, tagged `// Feature: ui-library, Property P-UI3: Photo budget`)
  - Export both modules from the barrel
  - Covers: Req 9.3, 9.4, 9.5, 9.6, 9.7, 9.11, 15.5, 16.1, 16.2, 16.3, 16.4, 16.8, 13.11
  - **Property 3: Photo budget (P-UI3)**
  - **Validates: Requirements 9.3, 9.4, 9.5, 9.6, 9.7, 9.11**

- [ ] 6. Implement `LanternProvider` and the four hooks (`provider.tsx`, `hooks.ts`)
  - `provider.tsx`: `LanternProvider` and `useLantern` per design §3.1: reads `spaceManager.current()`; no current space renders `joinFallback` with an `onJoined` callback that re-reads the current space; with a space, builds one `LocalStore({ space, schema, displayName })` and one `SyncClient({ store, space, serverUrl })`; renders `<div role="status">Opening local data…</div>` until `store.ready()` resolves; `initialAirplaneMode` calls `setAirplaneMode(true)` before `sync.start()`; `accent` prop sets `--lk-accent` on the wrapper element
  - Implement the single `useEffect` keyed on the space code with a `cancelled` flag and the module-level `pendingCloses` map: cleanup calls `sync.stop()` then `store.close()` and records the close promise, and the next open awaits any pending close for the same code before constructing a new `LocalStore`; only a non-cancelled effect may call `setState`
  - Render an error element naming the invalid collection, field, or constraint when `LocalStore` construction throws (schema error), and an error element when `ready()` rejects; never render `children` in those states
  - `hooks.ts`: `useRecords(collection, { search? })` (case-insensitive filter over text, longtext, select, multiselect, and number values only, never photo or geo), `useRecord`, `useHistory` (entries plus merged field names) built on `useSyncExternalStore` over `store.subscribe` with memoized snapshots, and `useSyncStatus` built on `sync.onChange` (never `onStatusChange`); each hook returns the unsubscribe function it received on unmount; none touches the network
  - Write component and hook tests (real `LocalStore`, `fake-indexeddb`, mock fetch, fictional data such as "Caspar Spectre" and "Whispering Fen Shelter"): provider shows the readiness status then children; `joinFallback` shown with no current space; children render after join; `initialAirplaneMode` ordering (mock fetch count 0, airplane on before first start); schema error names the collection/field/constraint; `ready()` rejection shows the error element; `displayName` passed through so `updatedBy` equals it; sync stopped and store closed on unmount
  - Write the **StrictMode remount test**: render the provider inside `React.StrictMode` against `fake-indexeddb`, assert the second `LocalStore` opens only after the first `close()` settles (one open database at a time), `sync.start()` is called once on a live store and never on a cancelled one, children render, and a record written before the remount is still readable
  - Write hook tests: `useRecords` filter and search rules, `useRecord` null for absent and deleted, `useHistory` entries and merged names, re-render on store change, `useSyncStatus` updates on a `pendingCount` change and an airplane toggle that leave `status` unchanged, unsubscribe called on unmount for each hook (spy on `subscribe` and `onChange`), `onStatusChange` never used
  - Export `LanternProvider`, `useLantern`, and the four hooks from the barrel
  - Covers: Req 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 3.11, 3.12, 3.13, 3.14, 13.3

- [ ] 7. Implement `SyncGhost` and `OfflineToggle`
  - `SyncGhost.tsx`: reads `useSyncStatus()` and `statusLabel`; shows the label text as visible text inside an `aria-live="polite"` element; five distinct lantern shapes or text markers keyed by state; `lk-float` animation class applied unless the state is `error`; appends "Airplane mode is on" text while airplane mode is on
  - `OfflineToggle.tsx`: native `<input type="checkbox" role="switch">` at least 48 px tall, visible label "Airplane mode" and visible on/off text; `checked` from `useSyncStatus().airplaneMode`; `onChange` calls `sync.setAirplaneMode(!airplaneMode)` (pointer and Space activation both work through the native checkbox)
  - Add the SyncGhost and OfflineToggle styles to `theme.css` or a colocated plain CSS file, using only Design_Tokens, with state conveyed by text or shape in addition to colour
  - Write component tests `SyncGhost.test.tsx`: each of the five states renders distinct visible text and marker, `aria-live="polite"` present, airplane text shown only while on, float class absent in the error state, count shown for pending
  - Write component test `OfflineToggle.test.tsx`: role switch, visible label and on/off text, click and Space both toggle and call `setAirplaneMode`, checked state follows the client, turning it off resumes SyncGhost updates
  - Write the **airplane fetch-count-0 test**: enable airplane mode through the OfflineToggle, create and edit records through the store and SchemaForm-independent store calls (SchemaForm variant added in task 8), advance fake timers past push and pull intervals, and assert the mock fetch call count is 0
  - Write the **pending-count-2 test**: with airplane mode on, make 2 edits and assert SyncGhost shows a pending count of 2 with no status change event (the status stays offline and only `onChange` carries the new count)
  - Export both components from the barrel
  - Covers: Req 4.6, 4.7, 4.8, 4.9, 4.10, 5.1, 5.2, 5.3, 5.4, 5.5, 13.5, 13.9

- [ ] 8. Implement `SchemaForm`, `GeoField`, and `PhotoField`
  - `GeoField.tsx`: "Use my location" button, two labelled number inputs "Latitude" and "Longitude" always visible and editable; injectable `getPosition` prop defaulting to `navigator.geolocation.getCurrentPosition`; shows "Finding location" while pending; on success fills both inputs; on rejection or a missing `navigator.geolocation` shows an alert that location is unavailable and coordinates can be typed; no network call
  - `PhotoField.tsx`: file input labelled with the field label, `accept="image/*"`, `capture="environment"`; injectable `encoder` prop defaulting to a canvas encoder using `toDataURL('image/jpeg', quality)`; calls `compressPhoto`; on success shows an `<img>` preview with alt text built from the field label; on error shows an alert with plain-language text for `photo-too-large` or `photo-encode-failed` and leaves the previous value untouched; "Remove photo" button while a value is present
  - `SchemaForm.tsx`: one labelled control per `FieldSpec` by type (input, textarea, numeric input, select, checkbox group, checkbox, `YYYY-MM-DD` date input, `GeoField`, `PhotoField`); visible "required" text plus `aria-required` on required fields; internal `current`, `initial`, and `dirty` state; create mode calls `store.create(collection, buildValues(...))`; with `recordId`, seeds from `useRecord` on the first non-null record, so a record that arrives after mount fills the form, with the submit button disabled until then
  - Implement late-record seeding and dirty-field protection: a later remote change updates every non-dirty field's `current` and `initial`, and never overwrites a field the user has edited; `buildValues` still sends only changed fields; a field leaves `dirty` after a successful save
  - Handle results: `SchemaWriteError` shows its `message` next to the named field linked by `aria-describedby` and keeps the user's input; `NotFoundError` shows a form-level alert; a record calls `onSaved` and clears the form in create mode; editing a field clears that field's error; after a failed save, focus moves to the first errored field in schema order; saves never await the network, the SyncClient, or a server response
  - Write component tests `SchemaForm.test.tsx` (real `LocalStore`): one control per field type, required marking, create mode saves and clears, update mode sends only changed fields, `SchemaWriteError` placement and `aria-describedby`, `NotFoundError` alert, error cleared on edit, focus on first error, the **late-record seeding test** (record written after mount fills the form), the **dirty-field test** (a remote update to a different field is applied while the user's edited field keeps its text, and a remote update to the edited field does not overwrite it)
  - Write the **display-name test**: join with a display name, create a record through the SchemaForm, and assert the stored record's `updatedBy` equals that display name
  - Write `GeoField.test.tsx` (injected `getPosition`: success fills inputs, pending text, rejection alert with manual inputs still editable, missing geolocation) and `PhotoField.test.tsx` (injected encoder: preview and alt text, `photo-too-large` and `photo-encode-failed` alerts leave the old value, "Remove photo" clears it)
  - Extend the airplane fetch-count-0 test from task 7 to also create and edit records through the SchemaForm
  - Export all three components from the barrel
  - Covers: Req 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 7.10, 8.1, 8.2, 8.3, 8.4, 8.5, 9.1, 9.2, 9.8, 9.9, 9.10, 3.15, 5.4, 13.5, 13.10

- [ ] 9. Implement `RecordList` and `RecordHistory`
  - `RecordList.tsx`: `useRecords(collection, { search })`; labelled "Search" input; each record a native button row at least 48 px tall showing a title from the first non-empty text field plus `updatedBy` and `updatedAt`, with values passed through `formatValue`; activating a row calls `onSelect(record)`; empty-state text when the collection has no records; no-results state showing the search text with a "Clear search" button; "merged" Merged_Badge text when `mergedFields` is non-empty; long values truncated at 80 characters with the full text reachable through a `title` attribute or a keyboard-accessible control; photo values render as an `<img>` with alt text, never the raw data URL as text; updates on store change with no reload
  - `RecordHistory.tsx`: `useHistory(collection, id)`; entries rendered newest first with field label, `formatValue` of old and new values, `by`, and `at`; Merged_Badge on entries of merged fields plus a summary naming the merged fields; a "Restore" button per entry calling `store.restoreEntry(collection, id, indexInGetHistoryOrder, { which: restoreWhich ?? 'newValue' })` using the entry's index in the un-reversed `getHistory` order; on success shows the new entry and announces "Restored" in an `aria-live="polite"` element; on `SchemaWriteError`, `NotFoundError`, or `HistoryIndexError` shows an error alert naming the failure; empty-state text for an empty history; no network wait
  - Write component tests `RecordList.test.tsx`: rows, title and meta, `onSelect`, empty state, no-results state with Clear search, merged badge from two concurrent edits merged into one store, live update after a store write, no raw photo data URL in the rendered text, truncation affordance
  - Write component tests `RecordHistory.test.tsx`: newest-first order, merged badge and summary, the **restore test** (activate Restore on an older entry, assert the new value in the store through `store.get` and a new timeline entry), `restoreWhich="oldValue"`, "Restored" announcement, error alert for a `HistoryIndexError`, empty state, value display (geo precision, multiselect join, photo as `<img>` and no raw data URL text)
  - Export both components from the barrel
  - Covers: Req 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 11.9, 16.2, 16.5, 16.6, 16.7, 13.4, 13.11

- [ ] 10. Implement `JoinSpace` and wire it as the provider's default fallback
  - `JoinSpace.tsx`: "Create a new space" and "Join with a code" actions; create calls `SpaceManager.generateCode()` and shows the code in large monospace text with a "Copy code" button; injectable `clipboard` function defaulting to `navigator.clipboard.writeText`, shows "Copied" on success and an alert telling the user to select and copy manually (code stays selectable) when the write fails or is unavailable; labelled "Display name" input and, in join mode, a labelled "Space code" input; submit calls `SpaceManager.join(code.trim().toUpperCase(), displayName)`; a `SpaceCodeError` shows its `message` next to the input named by its `field` linked with `aria-describedby`; a `SpaceInfo` calls `onJoined` and notifies the provider; no network request
  - Make `JoinSpace` the `LanternProvider` default `joinFallback`, wiring its `onJoined` to the provider's space re-read so that children render after joining
  - Write component tests `JoinSpace.test.tsx` (real `SpaceManager` over a localStorage mock, injected clipboard): create shows a valid 16-character code, copy success shows "Copied", copy failure shows the manual-copy alert, join trims and upper-cases the code, `SpaceCodeError` placement and `aria-describedby`, success calls `onJoined`, no fetch calls
  - Write a provider integration test: with no current space the default fallback renders, joining with a code and display name renders the children and `updatedBy` uses that display name
  - Export `JoinSpace` from the barrel and confirm the barrel exports every component, hook, and pure helper
  - Covers: Req 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7, 12.8, 12.9, 3.2, 3.3, 1.10, 13.3

- [ ] 11. Final checkpoint — full test run and strict typecheck
  - Run `npm test` at the repository root; all tests across core, ui, server, and e2e must pass
  - Run the root TypeScript typecheck across all workspaces; zero errors, and no `any` at trust boundaries without a justifying comment
  - Confirm every property (P-UI1, P-UI2, P-UI3, Core-P1, Core-P2) exists as a `*.prop.test.ts` with `numRuns >= 200` and a fixed seed, and that the existing Core and server suites still pass unchanged
  - Ask the user if questions arise.

## Notes

- Property tests are required, not optional; every one runs with fast-check at `numRuns >= 200` and a fixed seed.
- The two Core additions (tasks 1 and 2) change no existing Core behavior; existing `onStatusChange` and photo validation tests must pass unchanged.
- Tasks 1 and 2 run first because later tasks import `photoByteLength` (task 5) and `SyncClient.onChange` (tasks 6 and 7).
- All fixtures and generators use clearly fictional data (names like "Caspar Spectre", places like "Whispering Fen Shelter") per Req 13.7.
- Components never await the network; component tests inject geolocation, clipboard, and Photo_Encoder rather than relying on jsdom APIs.
- Development servers are run manually, never as part of the test suite.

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
    { "id": 6, "tasks": ["7"] },
    { "id": 7, "tasks": ["8"] },
    { "id": 8, "tasks": ["9"] },
    { "id": 9, "tasks": ["10"] },
    { "id": 10, "tasks": ["11"] }
  ]
}
```
