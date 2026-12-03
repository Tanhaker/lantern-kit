# Requirements Document

## Introduction

This spec defines `packages/ui` (`@lantern-kit/ui`): the React component library from which both Lantern Kit demo apps (Shelter Check-in and Field Survey) are built. It provides a provider that wires one `LocalStore`, one `SyncClient`, and one `SpaceManager` from `@lantern-kit/core` into React; hooks that subscribe to records and history through `LocalStore.subscribe` and to sync status through the new `SyncClient.onChange`; six components (SchemaForm, RecordList, RecordHistory, SyncGhost, OfflineToggle, JoinSpace); and a Halloween lantern theme made of plain CSS custom properties. The library depends only on `@lantern-kit/core` and React 18 (peer) and holds no domain schemas. It needs two small additive Core exports (`SyncClient.onChange` and `photoByteLength`), each added in its own task with tests and without changing existing Core behavior. Every flow completes fully offline: components write to the `LocalStore` and never wait on the network. Three UI correctness properties (status-label honesty, form value round-trip, photo budget) are proven with fast-check, alongside property tests for the two small Core additions (Requirements 14 and 15); every component also has example-based tests. The demo apps and the server are out of scope.

## Glossary

- **UI_Library**: The `packages/ui` workspace, published as `@lantern-kit/ui`.
- **Core**: The `@lantern-kit/core` package. The UI_Library imports it by package name only.
- **LanternProvider**: The React provider that owns one LocalStore, one SyncClient, and one SpaceManager and exposes them through context.
- **LocalStore**, **SyncClient**, **SpaceManager**: The Core classes of the same names.
- **Hooks**: `useRecords`, `useRecord`, `useHistory`, and `useSyncStatus`. The first three subscribe through `LocalStore.subscribe`; `useSyncStatus` subscribes through `SyncClient.onChange`.
- **Sync_Snapshot**: The object `{ status, pendingCount, airplaneMode }` that `SyncClient.onChange` passes to its callback.
- **SpaceInfo**: The Core record of the current space, including its `displayName`.
- **SchemaForm**: The component that renders a `CollectionSpec` as an editable form.
- **RecordList**: The component that renders a searchable list of the records of one collection.
- **RecordHistory**: The component that renders the `HistoryEntry` timeline of one record.
- **SyncGhost**: The lantern-shaped sync status indicator.
- **OfflineToggle**: The airplane-mode switch.
- **JoinSpace**: The component that creates or joins a space.
- **Status_Label**: The result of the pure `statusLabel(status, pendingCount)` function: a state key (one of synced, pending, syncing, offline, error) and the visible text for that key.
- **Synced_Label**: The visible text that `statusLabel` returns for the synced state.
- **Form_Input**: The string-based editing representation of one `FieldValue`, produced by `toFormInput` and consumed by `fromFormInput`. A date Form_Input is a `YYYY-MM-DD` string.
- **Value_Display**: The result of the pure `formatValue(field, value)` function: the human-readable rendering of one `FieldValue` for RecordList and RecordHistory.
- **Photo_Encoder**: An injectable function that renders an image at a given maximum dimension and JPEG quality and returns a JPEG data URL.
- **Photo_Budget**: The maximum decoded photo size, `PHOTO_MAX_BYTES` from Core (150 KB), measured with the Photo_Size_Measure.
- **Photo_Size_Measure**: The Core function `photoByteLength(dataUrl): number | null` added by this spec. It returns the decoded base64 byte count of a `data:image/jpeg;base64` URL, using the same regex and malformed-input handling as Core photo validation, and returns null for any string that Core photo validation rejects as malformed.
- **Contrast_Pairs**: The explicit list of intended foreground and background Design_Token pairs, exported from `src/tokens.ts`.
- **Merged_Badge**: A text badge, not colour alone, shown on records and history entries whose fields were merged from concurrent edits.
- **Design_Token**: A CSS custom property declared in `src/theme.css`, named with the `--lk-` prefix.
- **Touch_Target**: Any interactive element: button, link, input, select, checkbox, or switch.
- **PBT_Suite**: Property-based tests with fast-check, in files named `*.prop.test.ts`.
- **Airplane_Mode**: The Core switch (`SyncClient.setAirplaneMode`) that stops all network requests.

## Requirements

### Requirement 1: Workspace and Tooling

**User Story:** As a developer, I want `packages/ui` set up as a small workspace with the same tooling as the rest of the repo, so that I can run its tests with the root `npm test` and depend on it from the apps.

#### Acceptance Criteria

1. THE UI_Library SHALL be an npm workspace named `@lantern-kit/ui`, listed in the root `package.json` `workspaces` array.
2. THE UI_Library SHALL declare `react` and `react-dom` at version `^18.0.0` as peer dependencies.
3. THE UI_Library SHALL declare `@lantern-kit/core` as its only runtime dependency.
4. THE UI_Library SHALL import Core by the package name `@lantern-kit/core` and SHALL NOT import from any `apps/*` workspace.
5. THE Core SHALL NOT import from the UI_Library.
6. THE UI_Library SHALL style components with plain CSS files and SHALL NOT depend on a CSS framework.
7. THE UI_Library SHALL run its tests with Vitest, `@testing-library/react`, and a jsdom environment configured for the `packages/ui` Vitest project only.
8. WHEN `npm test` runs at the repository root, THE Vitest root configuration SHALL run the `packages/ui` project alongside the existing projects.
9. THE UI_Library SHALL compile under TypeScript strict mode with no `any` at trust boundaries without a justifying comment.
10. THE UI_Library SHALL export every component, hook, and pure helper through a single `src/index.ts` barrel.
11. IF a Core export is missing that the UI_Library needs, THEN THE UI_Library SHALL add that export to Core in its own task together with tests, and SHALL change no existing Core behavior.

### Requirement 2: Theme and Accessibility Baseline

**User Story:** As a responder working in a dim shelter or in glare with gloves on, I want big, high-contrast, keyboard-usable controls in a Halloween lantern theme, so that I can use the app under stress.

#### Acceptance Criteria

1. THE UI_Library SHALL declare its colours, spacing, type scale, focus ring, and motion values as Design_Tokens in `src/theme.css`, with a dark background and an amber accent.
2. THE UI_Library SHALL provide a minimum Touch_Target size of 48 px in both width and height for every Touch_Target.
3. THE UI_Library SHALL declare the Contrast_Pairs in `src/tokens.ts`, and every declared pair SHALL be defined in `src/theme.css` with a WCAG contrast ratio of at least 4.5:1 for normal text and at least 3:1 for large text and UI component boundaries.
4. WHEN a Touch_Target receives keyboard focus, THE UI_Library SHALL display a focus ring with a width of at least 3 px and a contrast ratio of at least 3:1 against the adjacent background.
5. THE UI_Library SHALL provide a visible text label associated with every input through a `label` element or an `aria-label`.
6. THE UI_Library SHALL make every component operable with the keyboard alone, using native elements (`button`, `input`, `select`, `textarea`) and no pointer-only handlers.
7. WHERE an app sets the `--lk-accent` Design_Token on an ancestor element or through the LanternProvider `accent` prop, THE UI_Library SHALL render all accent-coloured elements with that colour.
8. WHILE the user agent reports `prefers-reduced-motion: reduce`, THE UI_Library SHALL disable all CSS animations and transitions.
9. THE UI_Library SHALL convey every state (error, merged, selected, offline) with text or an icon in addition to colour.

### Requirement 3: Provider and Data Hooks

**User Story:** As a developer, I want one provider and four hooks that keep React state in step with the local store and sync client, so that screens update when data changes and never wait on the network.

#### Acceptance Criteria

1. THE LanternProvider SHALL accept a raw `schema`, a `serverUrl`, and an optional `SpaceManager`, and SHALL create exactly one LocalStore and one SyncClient for the current space.
2. WHEN the SpaceManager has no current space, THE LanternProvider SHALL render a join fallback (JoinSpace by default) in place of its children.
3. WHEN a space is joined, THE LanternProvider SHALL create the LocalStore and SyncClient for that space and render its children.
4. WHEN the LanternProvider mounts with a current space, THE LanternProvider SHALL start the SyncClient, and WHEN it unmounts, THE LanternProvider SHALL stop the SyncClient and close the LocalStore.
5. WHERE the LanternProvider `initialAirplaneMode` prop is true, THE LanternProvider SHALL enable Airplane_Mode before starting the SyncClient.
6. WHEN the Core schema is invalid, THE LanternProvider SHALL render an error message that names the invalid collection, field, or constraint instead of its children.
7. THE `useRecords(collection, { search? })` hook SHALL return the non-deleted records of the collection, filtered case-insensitively by the `search` text across each record's text, longtext, select, multiselect, and number values, and SHALL NOT search photo data URLs or geo values.
8. THE `useRecord(collection, id)` hook SHALL return the record, or null when the record is absent or deleted.
9. THE `useHistory(collection, id)` hook SHALL return the `HistoryEntry` list of the record and the record's merged field names.
10. WHEN the LocalStore reports a change to the collection through `subscribe`, THE `useRecords`, `useRecord`, and `useHistory` hooks SHALL re-read their data and re-render.
11. THE `useSyncStatus()` hook SHALL return `{ status, pendingCount, airplaneMode }`, SHALL subscribe through `SyncClient.onChange` and SHALL NOT subscribe through `SyncClient.onStatusChange`, and SHALL update on every Sync_Snapshot, including a `pendingCount` change or Airplane_Mode toggle that leaves `status` unchanged.
12. WHEN a component using a hook unmounts, THE hook SHALL call every unsubscribe function it received from Core, from `subscribe` or `onChange` as applicable.
13. THE Hooks SHALL read only from the LocalStore and SyncClient and SHALL make no network request.
14. THE LanternProvider SHALL pass the `displayName` of the current SpaceInfo to the LocalStore as its `displayName` option, so that `createdBy`, `updatedBy`, and the history `by` values show the volunteer's name.
15. WHEN a record is created through the SchemaForm after the user joined with a display name, THE LocalStore SHALL store the record with an `updatedBy` equal to that display name.

### Requirement 4: Sync Status Display (SyncGhost)

**User Story:** As a responder, I want a lantern indicator that tells the truth about sync, so that I know whether my edits are saved and shared.

#### Acceptance Criteria

1. THE `statusLabel(status, pendingCount)` function SHALL return a Status_Label whose state key is exactly one of synced, pending, syncing, offline, or error.
2. IF `pendingCount` is greater than 0, THEN THE `statusLabel` function SHALL return a text other than the Synced_Label and a state key other than synced.
3. WHEN the state key is pending, THE `statusLabel` function SHALL include `pendingCount` in the text.
4. WHEN the status state is offline, syncing, or error and `pendingCount` is greater than 0, THE `statusLabel` function SHALL keep that state key and SHALL append the `pendingCount` to the text.
5. WHEN the status state is error, THE `statusLabel` function SHALL include the error reason in the text.
6. THE SyncGhost SHALL display the Status_Label text at all times as visible text.
7. THE SyncGhost SHALL wrap its status text in an element with `aria-live="polite"`.
8. WHILE Airplane_Mode is on, THE SyncGhost SHALL display text stating that airplane mode is on in addition to the Status_Label text.
9. WHILE the state key is not error, THE SyncGhost SHALL apply a gentle float animation to the lantern graphic.
10. THE SyncGhost SHALL give each of the five state keys a distinct lantern graphic shape or text marker, so that the state is identifiable without colour.
11. THE PBT_Suite SHALL verify, for all SyncStatus values and all `pendingCount` values, that `statusLabel` never returns the Synced_Label when `pendingCount` is greater than 0 and always returns one of the five state keys (P-UI1, status-label honesty).

### Requirement 5: Airplane-Mode Toggle (OfflineToggle)

**User Story:** As a demo presenter or tester, I want a large, clearly labelled airplane-mode switch, so that I can prove the app works with no network.

#### Acceptance Criteria

1. THE OfflineToggle SHALL render a native checkbox with `role="switch"`, at least 48 px tall, with the visible label "Airplane mode" and visible on/off text.
2. WHEN the user activates the OfflineToggle with a pointer or with the Space key, THE OfflineToggle SHALL call `SyncClient.setAirplaneMode` with the new value.
3. THE OfflineToggle SHALL reflect `airplaneMode` from `useSyncStatus` as its checked state.
4. WHILE Airplane_Mode is on, THE SyncClient SHALL make zero calls to the injected fetch function, including while the user creates and edits records through the UI_Library.
5. WHEN Airplane_Mode is turned off, THE OfflineToggle SHALL show the off state and THE SyncGhost SHALL resume reflecting SyncClient status changes.

### Requirement 6: Form Value Conversion

**User Story:** As a developer, I want the conversion between stored field values and form inputs to be pure and exactly reversible, so that opening and saving a record never alters its data.

#### Acceptance Criteria

1. THE `toFormInput(field, value)` function SHALL convert a `FieldValue` of the field's type into a Form_Input: a string for text, longtext, number, select, date, and photo fields; a string array for multiselect fields; a boolean for boolean fields; and an object of two strings, `lat` and `lng`, for geo fields. For a date field, THE `toFormInput` function SHALL return the first 10 characters (`YYYY-MM-DD`) of the stored ISO string.
2. THE `fromFormInput(field, input)` function SHALL convert a Form_Input into a `FieldValue`.
3. WHEN `fromFormInput` receives an empty string for a number, select, date, or photo field, THE `fromFormInput` function SHALL return null.
4. WHEN `fromFormInput` receives empty `lat` and `lng` strings for a geo field, THE `fromFormInput` function SHALL return null.
5. IF `fromFormInput` receives a number string that is not a finite number, THEN THE `fromFormInput` function SHALL return the raw string, so that Core validation reports the type error.
6. IF `fromFormInput` receives a geo input with one non-numeric or missing coordinate, THEN THE `fromFormInput` function SHALL return an object with `NaN` for that coordinate, so that Core validation reports the geo error.
7. THE `buildValues` function SHALL create a `RecordValues` object from Form_Inputs by omitting fields with a null result on create and by including only fields whose Form_Input differs from its initial Form_Input on update, so that an untouched stored datetime is never rewritten.
8. THE PBT_Suite SHALL verify, for all valid FieldSpec definitions and all non-null `FieldValue` values valid for them, that `fromFormInput(field, toFormInput(field, value))` returns a value equal to the original (P-UI2, form value round-trip). P-UI2 SHALL generate only finite numbers and only `YYYY-MM-DD` dates, and SHALL compare numbers with `===`, so that `-0` and `0` count as equal.

### Requirement 7: SchemaForm

**User Story:** As a developer, I want a form that renders any `CollectionSpec`, so that I build a data-entry screen from the schema without hand-written form code.

#### Acceptance Criteria

1. THE SchemaForm SHALL render one labelled control for each field of the `CollectionSpec`: a text input for text, a textarea for longtext, a numeric input for number, a select for select, a group of checkboxes for multiselect, a checkbox for boolean, a date input using the `YYYY-MM-DD` format for date, the geo control for geo, and the photo control for photo.
2. THE SchemaForm SHALL mark each required field with the visible text "required" and the `aria-required` attribute.
3. WHEN the user submits the SchemaForm in create mode, THE SchemaForm SHALL call `store.create` with the values from `buildValues`.
4. WHERE a `recordId` prop is provided, THE SchemaForm SHALL load the record with `useRecord`, fill the controls with `toFormInput` values, and WHEN the user submits, call `store.update` with only the changed fields.
5. IF `store.create` or `store.update` returns a `SchemaWriteError`, THEN THE SchemaForm SHALL display the error `message` in an element next to the named field, linked to the control with `aria-describedby`, and SHALL keep the user's input.
6. IF `store.update` returns a `NotFoundError`, THEN THE SchemaForm SHALL display a form-level error alert.
7. WHEN `store.create` or `store.update` returns a record, THE SchemaForm SHALL call the `onSaved` callback with that record and SHALL clear the form in create mode.
8. WHEN the user submits the SchemaForm, THE SchemaForm SHALL complete the save without awaiting the network, the SyncClient, or any server response.
9. WHEN a field error is displayed and the user edits that field, THE SchemaForm SHALL clear that field's error.
10. WHEN a save fails validation, THE SchemaForm SHALL move keyboard focus to the first field with an error.

### Requirement 8: Geo Field

**User Story:** As a field surveyor, I want to capture my location with one tap, or type it if the device cannot provide it, so that a missing GPS signal never blocks my work.

#### Acceptance Criteria

1. THE geo control SHALL render a "Use my location" button and two number inputs labelled "Latitude" and "Longitude", always visible.
2. WHEN the user activates "Use my location", THE geo control SHALL call an injectable `getPosition` function, which defaults to `navigator.geolocation.getCurrentPosition`, and WHEN it resolves, fill the Latitude and Longitude inputs.
3. IF `getPosition` rejects or `navigator.geolocation` is unavailable, THEN THE geo control SHALL display an alert stating that location is unavailable and that coordinates can be typed, and SHALL keep the manual inputs editable.
4. WHILE a position request is pending, THE geo control SHALL show the text "Finding location" and SHALL remain usable for manual entry.
5. THE geo control SHALL work with no network access.

### Requirement 9: Photo Field and Compression

**User Story:** As a field surveyor, I want to attach a photo that is automatically shrunk to fit the storage limit, so that photos never fail to save or bloat the sync.

#### Acceptance Criteria

1. THE photo control SHALL render a file input labelled with the field label that accepts images and offers the device camera.
2. WHEN the user selects an image file, THE photo control SHALL compress the image to a JPEG data URL with `compressPhoto` and show a preview with alternative text.
3. THE `compressPhoto` function SHALL call the injectable Photo_Encoder with decreasing maximum dimension and decreasing JPEG quality until the size of the data URL, measured with the Photo_Size_Measure, is at most the Photo_Budget.
4. THE `compressPhoto` function SHALL call the Photo_Encoder at most 8 times.
5. WHEN the Photo_Size_Measure of a Photo_Encoder result is a number at most the Photo_Budget, THE `compressPhoto` function SHALL return that result as the compressed photo, so that `store.create` and `store.update` accept every photo that `compressPhoto` returns.
6. IF no Photo_Encoder result fits the Photo_Budget within 8 calls, THEN THE `compressPhoto` function SHALL return an error `photo-too-large`.
7. IF the Photo_Encoder throws or returns a string for which the Photo_Size_Measure returns null, THEN THE `compressPhoto` function SHALL return an error `photo-encode-failed`.
8. IF compression returns an error, THEN THE photo control SHALL display an alert with a plain-language message and SHALL leave the previous photo value unchanged.
9. THE default Photo_Encoder SHALL use a canvas and `toDataURL('image/jpeg', quality)`.
10. THE photo control SHALL provide a "Remove photo" button WHEN a photo value is present.
11. THE PBT_Suite SHALL verify, for all image sizes and all fake encoders, that `compressPhoto` returns a data URL of at most the Photo_Budget or an error, and that every returned photo passes Core's own photo validation, and that `compressPhoto` terminates within 8 encoder calls (P-UI3, photo budget).

### Requirement 10: RecordList

**User Story:** As a volunteer, I want a big, searchable list of records, so that I can find a person or survey entry quickly.

#### Acceptance Criteria

1. THE RecordList SHALL render each record of the collection as a row at least 48 px tall that is a native button or link.
2. THE RecordList SHALL render a labelled search input that filters rows through `useRecords` search.
3. WHEN the user activates a row, THE RecordList SHALL call the `onSelect` callback with the record.
4. WHEN the collection has no records, THE RecordList SHALL render an empty state with plain-language text.
5. WHEN a non-empty search matches no records, THE RecordList SHALL render a no-results state that shows the search text and a "Clear search" button.
6. WHEN a record's `mergedFields` list is non-empty, THE RecordList SHALL show the Merged_Badge with text "merged" on that record's row.
7. THE RecordList SHALL display, for each row, a title built from the record's first non-empty text field and the `updatedBy` and `updatedAt` values.
8. WHEN the LocalStore reports a change to the collection, THE RecordList SHALL update without a page reload.

### Requirement 11: RecordHistory

**User Story:** As a responder, I want to see who changed what and when, and bring back an earlier value, so that no edit is ever silently lost.

#### Acceptance Criteria

1. THE RecordHistory SHALL render the `HistoryEntry` list of a record as a timeline, newest entry first, with the field label, old value, new value, `by`, and `at` for each entry.
2. WHEN a field is in the merged field names of the record, THE RecordHistory SHALL show the Merged_Badge on that field's entries and a summary naming the merged fields.
3. THE RecordHistory SHALL render a "Restore" button for each entry.
4. WHEN the user activates "Restore" on an entry, THE RecordHistory SHALL call `store.restoreEntry` with the collection, record id, the entry's index in the `getHistory` order, and `{ which: 'newValue' }` by default.
5. WHERE a `restoreWhich` prop is `'oldValue'`, THE RecordHistory SHALL call `store.restoreEntry` with `{ which: 'oldValue' }`.
6. WHEN `store.restoreEntry` returns a record, THE RecordHistory SHALL show the new entry in the timeline and announce "Restored" in an `aria-live="polite"` element.
7. IF `store.restoreEntry` returns a `SchemaWriteError`, `NotFoundError`, or `HistoryIndexError`, THEN THE RecordHistory SHALL display an error alert that names the failure.
8. WHEN the history is empty, THE RecordHistory SHALL render an empty state with plain-language text.
9. THE RecordHistory SHALL complete a restore without awaiting the network.

### Requirement 12: JoinSpace

**User Story:** As a volunteer, I want to create a space and share its code, or join one with a code and my name, so that my team syncs without accounts.

#### Acceptance Criteria

1. THE JoinSpace SHALL offer a "Create a new space" action and a "Join with a code" action.
2. WHEN the user activates "Create a new space", THE JoinSpace SHALL call `SpaceManager.generateCode` and show the code in large monospace text with a "Copy code" button.
3. WHEN the user activates "Copy code", THE JoinSpace SHALL write the code through an injectable clipboard function, which defaults to `navigator.clipboard.writeText`, and show the text "Copied".
4. IF the clipboard write fails or is unavailable, THEN THE JoinSpace SHALL show an alert telling the user to select and copy the code manually, and SHALL keep the code selectable.
5. THE JoinSpace SHALL render a labelled "Display name" input and, in the join mode, a labelled "Space code" input.
6. WHEN the user submits the JoinSpace, THE JoinSpace SHALL call `SpaceManager.join(code, displayName)`, with the code trimmed and upper-cased.
7. IF `SpaceManager.join` returns a `SpaceCodeError`, THEN THE JoinSpace SHALL display its `message` next to the input named by its `field`, linked with `aria-describedby`.
8. WHEN `SpaceManager.join` returns a `SpaceInfo`, THE JoinSpace SHALL call the `onJoined` callback with it and notify the LanternProvider so that it renders its children.
9. THE JoinSpace SHALL complete without any network request.

### Requirement 13: Testing and Data Hygiene

**User Story:** As a maintainer, I want the three correctness properties proven by property-based tests and every component exercised by example tests with fictional data, so that the UI library is trustworthy.

#### Acceptance Criteria

1. THE UI_Library SHALL ship Vitest tests colocated with the code they test, named `*.test.ts` or `*.test.tsx`, and property tests named `*.prop.test.ts`.
2. THE PBT_Suite SHALL run each property with fast-check using `numRuns` of at least 200 and a fixed `seed`.
3. THE UI_Library SHALL ship at least one example-based test for each of SchemaForm, RecordList, RecordHistory, SyncGhost, OfflineToggle, JoinSpace, and each hook.
4. THE UI_Library SHALL include a component test that restores a value from RecordHistory and verifies the new value in the store.
5. THE UI_Library SHALL include a component test that enables Airplane_Mode through the OfflineToggle, creates and edits records, and verifies the mock fetch call count is 0.
6. THE UI_Library SHALL include a test that verifies every pair in the Contrast_Pairs exists in `src/theme.css` and meets the contrast thresholds in Requirement 2, and SHALL test only those pairs, not every combination of Design_Tokens.
7. THE UI_Library SHALL use fixtures and generators with clearly fictional data only: no real names, locations, or identifiers.
8. THE UI_Library SHALL run component tests against a real `LocalStore` with `fake-indexeddb` and a mock fetch, and SHALL inject geolocation, clipboard, and Photo_Encoder dependencies rather than relying on jsdom APIs it lacks.
9. THE UI_Library SHALL include a component test that, with Airplane_Mode on, makes 2 edits through the store or SchemaForm and verifies that the SyncGhost shows a pending count of 2 without any status change event.
10. THE UI_Library SHALL include a component test that creates a record through the SchemaForm after joining with a display name and verifies that the record's `updatedBy` equals that display name.
11. THE UI_Library SHALL include example tests of `formatValue`, and component tests verifying that RecordList and RecordHistory render no raw photo data URL as text, as specified in Requirement 16.

### Requirement 14: Core Sync Change Notification

**User Story:** As a developer, I want the sync client to notify me of every change to status, pending count, or airplane mode, so that the sync indicator never shows stale information.

#### Acceptance Criteria

1. THE Core SHALL provide `SyncClient.onChange(cb)`, added in its own task, and exported from the Core barrel.
2. WHEN the `status`, the `pendingCount`, or the `airplaneMode` of the SyncClient changes, THE `onChange` callback SHALL be called with a Sync_Snapshot of the new values.
3. THE `onChange` function SHALL return an unsubscribe function, and WHEN the unsubscribe function is called, THE SyncClient SHALL stop calling that callback.
4. THE addition of `onChange` SHALL change no existing Core behavior, and `SyncClient.onStatusChange` SHALL fire exactly as before, only when the status changes.
5. THE Core test suite SHALL include example tests of `onChange` for a status change, a `pendingCount` change while the status stays offline, an Airplane_Mode toggle while the status is already offline, and unsubscribe.
6. THE PBT_Suite SHALL verify, for all sequences of local edits and Airplane_Mode toggles, that the last Sync_Snapshot received by an `onChange` subscriber equals the SyncClient's current `status`, `pendingCount`, and `airplaneMode`.

### Requirement 15: Core Photo Size Export

**User Story:** As a developer, I want the photo size measured the same way in the UI and in Core, so that a photo the UI accepts is never rejected on save.

#### Acceptance Criteria

1. THE Core SHALL export `photoByteLength(dataUrl): number | null` (the Photo_Size_Measure) from the Core barrel, added in its own task with tests and without changing existing Core behavior.
2. WHEN `dataUrl` matches the regex `/^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/` and its base64 part is well formed, THE `photoByteLength` function SHALL return the decoded byte count of the base64 part.
3. IF `dataUrl` does not match the regex or its base64 part is malformed, THEN THE `photoByteLength` function SHALL return null.
4. WHERE Core refactors its private `base64ByteLength` helper to use `photoByteLength`, THE Core SHALL keep photo validation results identical for every input.
5. THE UI_Library `compressPhoto` function SHALL measure every Photo_Encoder result with `photoByteLength`.
6. THE PBT_Suite SHALL verify, for all strings, that `photoByteLength(s)` returns a non-null number at most the Photo_Budget exactly when Core photo validation accepts `s` as a photo.

### Requirement 16: Value Display

**User Story:** As a volunteer, I want values shown in readable form in lists and history, so that I never see raw data URLs or machine formats.

#### Acceptance Criteria

1. THE `formatValue(field, value)` function SHALL return the Value_Display of a `FieldValue` as a pure function with no side effects.
2. WHEN the value belongs to a photo field, THE RecordList and RecordHistory SHALL show a small thumbnail image with alternative text that includes the field label, and SHALL NOT print the data URL as text.
3. WHEN the value belongs to a geo field, THE `formatValue` function SHALL return the text "lat, lng" with each coordinate rounded to 5 decimal places.
4. WHEN the value belongs to a multiselect field, THE `formatValue` function SHALL return the selected options as a comma-separated list.
5. WHEN a long text value exceeds 80 characters, THE RecordList and RecordHistory SHALL show the first 80 characters followed by an ellipsis, and SHALL make the full value available through a `title` attribute or a keyboard-accessible "Show full text" control.
6. THE RecordHistory SHALL apply the Value_Display to both the old value and the new value of every entry.
7. THE RecordList SHALL apply the Value_Display to every field value shown in a row.
8. WHEN the value is null or absent, THE `formatValue` function SHALL return the text "empty".
