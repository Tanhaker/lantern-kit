# Requirements Document

## Introduction

This spec defines `apps/survey` (`@lantern-kit/app-survey`), the Field Survey demo app and the second app built on `@lantern-kit/core` and `@lantern-kit/ui`. Volunteers in remote areas record observations (wildlife, plants, water, damage, other) with a location, a photo, and notes, on phones that may have no signal for days. Observations made on separate devices merge without losing anyone's work.

The app mirrors `apps/shelter` in structure, tooling, PWA setup, dev proxy, hash routing, focus management, and test style. It contributes a domain schema (`src/lantern.schema.ts`, one collection `observations`), three small screens, a hash-based navigation state, and a PWA shell. All data, sync, status, and history behaviour comes from Core (`LocalStore`, `SyncClient`, `SpaceManager`), and all components come from the UI_Library (`LanternProvider`, `JoinSpace` through the provider default fallback, `SyncGhost`, `OfflineToggle`, `RecordList`, `SchemaForm` with `GeoField` and `PhotoField`, `RecordHistory`). This spec changes nothing in Core, the UI_Library, or the server. Where a gap affects the app, the design records it as an assumption.

Every action completes on the device. The app never waits on the network, shows only the five honest sync states, and ships the airplane-mode toggle. The server (port 8787, `POST /api/sync/:space`) is used unchanged. Correctness is proven by example-based tests (Requirement 11) and exactly one property test, F1 (Requirement 12). Maps, CSV export, QR codes, and authentication are out of scope.

## Glossary

- **Survey_App**: The `apps/survey` workspace, named `@lantern-kit/app-survey`.
- **Shelter_App**: The existing `apps/shelter` workspace, used as the pattern to copy.
- **Core**: The `@lantern-kit/core` package.
- **UI_Library**: The `@lantern-kit/ui` package.
- **LanternProvider**, **JoinSpace**, **SyncGhost**, **OfflineToggle**, **RecordList**, **SchemaForm**, **GeoField**, **PhotoField**, **RecordHistory**: The UI_Library components of the same names.
- **LocalStore**, **SyncClient**, **SpaceManager**, **SpaceInfo**: The Core classes and types of the same names.
- **Observation_Schema**: The raw schema object exported from `apps/survey/src/lantern.schema.ts`, containing the single collection `observations`.
- **Observation**: One record of the `observations` collection.
- **Observation_Field**: One of the seven fields of the Observation_Schema: `title`, `category`, `notes`, `location`, `photo`, `observedOn`, `count`.
- **Category_Option**: One of the five `category` options: `wildlife`, `plant`, `water`, `damage`, `other`.
- **Photo_Value**: A `photo` field value: a JPEG data URL of the form `data:image/jpeg;base64,<base64>` whose decoded size is at most `PHOTO_MAX_BYTES` (150 KB).
- **Photo_Validation**: The Core check that a value is a Photo_Value, made up of `photoByteLength(value)` returning a number (not `null`) that is at most `PHOTO_MAX_BYTES`.
- **Geo_Value**: A `location` field value of the form `{ lat, lng }` with finite numbers, `lat` in -90 to 90 and `lng` in -180 to 180.
- **Fake_Photo_Encoder**: A test-supplied `PhotoEncoder` that returns a fixed fictional JPEG data URL without a canvas.
- **App_Shell**: The always-visible header region of the Survey_App, containing the title, space code, volunteer line, SyncGhost, and OfflineToggle.
- **Screen**: One of the views of the Survey_App: Observation_List_Screen, New_Observation_Screen, Observation_Detail_Screen, and (before a space is joined) the JoinSpace fallback.
- **Observation_List_Screen**: The Screen that shows the RecordList of observations.
- **New_Observation_Screen**: The Screen that shows the SchemaForm in create mode.
- **Observation_Detail_Screen**: The Screen that shows the SchemaForm in update mode and the RecordHistory of one Observation.
- **Hash_Route**: The part of `location.hash` that selects a Screen: `#/` (Observation_List_Screen), `#/new` (New_Observation_Screen), `#/observation/<id>` (Observation_Detail_Screen).
- **Screen_Heading**: The `h2` element that names the current Screen and receives keyboard focus when the Screen changes.
- **Device**: One LocalStore replica of the same logical space. In tests, a Device is a LocalStore over its own fake-indexeddb database.
- **Exchange**: Delivering every Yjs update that one Device holds to another Device, in both directions, applied with origin `'remote'`, in any order and with duplicates.
- **Two_Device_Helper**: An app-local test helper in `apps/survey/src/test` that creates Devices with the Observation_Schema and performs an Exchange. It is not exported from the Survey_App and not added to Core or UI.
- **Pending_Count**: `SyncClient.pendingCount`, the number of unsynced local changes.
- **Airplane_Mode**: The Core switch `SyncClient.setAirplaneMode` that stops all SyncClient network requests.
- **App_Network_Call**: Any `fetch`, `XMLHttpRequest`, `WebSocket`, or `navigator.sendBeacon` call made by Survey_App code or by Core or UI code running inside it.
- **PWA_Manifest**: The web app manifest generated by `vite-plugin-pwa` from the Survey_App configuration.
- **Service_Worker**: The service worker generated by `vite-plugin-pwa` that precaches the App_Shell assets.
- **Fictional_Data**: Titles, notes, volunteer names, and coordinates that are invented and identify no real person or place.

## Requirements

### Requirement 1: Workspace and Tooling

**User Story:** As a developer, I want `apps/survey` set up as a small workspace that copies `apps/shelter`, so that I can run, build, typecheck, and test it from the repo root.

#### Acceptance Criteria

1. THE Survey_App SHALL be an npm workspace at `apps/survey` named `@lantern-kit/app-survey`, covered by the root `package.json` `workspaces` entry `apps/*`.
2. THE Survey_App SHALL be built with Vite, React 18, and `vite-plugin-pwa`, in TypeScript strict mode, with no `any` at trust boundaries without a justifying comment.
3. THE Survey_App SHALL declare `@lantern-kit/core`, `@lantern-kit/ui`, `react`, and `react-dom` as runtime dependencies, and SHALL import Core and the UI_Library by package name only.
4. THE Survey_App SHALL define the scripts `predev`, `dev`, `prebuild`, `build`, `preview`, and `typecheck` in its `package.json`, with the same commands as the Shelter_App.
5. THE Survey_App SHALL declare the same development dependencies, at the same versions, as the Shelter_App and SHALL add no other dependency.
6. THE root `vitest.config.ts` SHALL list `apps/survey/vitest.config.ts` as a project, so that `npm test` at the repository root runs the Survey_App tests.
7. THE Survey_App `vitest.config.ts` SHALL configure the project name `survey`, a jsdom environment, a setup file `src/test/setup.ts` that loads `@testing-library/jest-dom/vitest`, and test files matching `src/**/*.test.{ts,tsx}` and `scripts/**/*.test.ts`.
8. THE root `package.json` `typecheck` script SHALL include `npm run typecheck -w @lantern-kit/app-survey`.
9. THE Survey_App SHALL import from no other `apps/*` workspace, and neither Core nor the UI_Library SHALL import from the Survey_App.
10. THE Survey_App SHALL hold no data-layer, sync, or reusable-component code that belongs in Core or the UI_Library, and SHALL make no change to Core, the UI_Library, or the server.
11. THE Survey_App SHALL import the lantern theme through `@lantern-kit/ui/theme.css` and SHALL define no colour values of its own other than the PWA colours in Requirement 10.
12. THE Survey_App SHALL offer no map, no CSV export, no QR code, and no authentication.

### Requirement 2: Domain Schema

**User Story:** As a developer, I want the survey data described in one schema file, so that records are validated without hand-written validation code.

#### Acceptance Criteria

1. THE Observation_Schema SHALL define exactly one collection named `observations`.
2. THE Observation_Schema SHALL define `title` as a required `text` field with the label "Title".
3. THE Observation_Schema SHALL define `category` as a required `select` field with the label "Category" and the options `wildlife`, `plant`, `water`, `damage`, `other`.
4. THE Observation_Schema SHALL define `notes` as an optional `longtext` field with the label "Notes".
5. THE Observation_Schema SHALL define `location` as an optional `geo` field with the label "Location".
6. THE Observation_Schema SHALL define `photo` as an optional `photo` field with the label "Photo".
7. THE Observation_Schema SHALL define `observedOn` as an optional `date` field with the label "Observed on".
8. THE Observation_Schema SHALL define `count` as an optional `number` field with the label "Count".
9. THE Observation_Schema SHALL declare `title` before every other field, so that the RecordList shows the observation title as the row title.
10. THE Observation_Schema SHALL be accepted by Core `parseSchema`.
11. WHEN an observation value set omits `title` or `category`, or holds an empty string for either, THE LocalStore SHALL reject the create with a `SchemaWriteError` naming that field and the constraint `required`.
12. WHEN an observation value set holds a `category` that is not a Category_Option, THE LocalStore SHALL reject the write with a `SchemaWriteError` naming `category` and the constraint `select-option-unknown`.
13. WHEN an observation value set holds a `photo` that is not a Photo_Value, THE LocalStore SHALL reject the write with a `SchemaWriteError` naming `photo` and the constraint `invalid-photo`.
14. WHEN an observation value set holds a `location` that is not a Geo_Value, THE LocalStore SHALL reject the write with a `SchemaWriteError` naming `location` and the constraint `invalid-geo`.

### Requirement 3: Space Join, Provider, and Header

**User Story:** As a volunteer, I want to join my survey's space with a code and my name, so that my device shares observations with my team and records who made each edit.

#### Acceptance Criteria

1. THE Survey_App root component SHALL render a LanternProvider with the Observation_Schema as `schema` and no custom `joinFallback`, so that the provider default JoinSpace is shown when the device has no current space.
2. THE Survey_App root component SHALL accept optional props `serverUrl`, `spaceManager`, `initialAirplaneMode`, `getPosition`, and `encoder`, and SHALL pass the first three to the LanternProvider and the last two to the SchemaForm, so that tests inject a SpaceManager, Airplane_Mode, a position source, and a Fake_Photo_Encoder without changing production behaviour.
3. WHEN the device has a current space, THE Survey_App SHALL open that space from local data without any network request being awaited.
4. WHEN the device has no current space, THE Survey_App SHALL display JoinSpace and SHALL display no App_Shell and no other Screen.
5. WHEN a volunteer joins a space through JoinSpace, THE Survey_App SHALL display the Observation_List_Screen.
6. WHILE a space is open, THE Survey_App SHALL display the page `h1` "Lantern Survey" inside the App_Shell, followed by a line "Space " and the space code in a monospace font, and a line "Volunteer: " followed by the `displayName` of the current SpaceInfo.
7. THE Survey_App SHALL set the document title to "Lantern Survey".
8. WHEN a volunteer creates or edits an Observation, THE LocalStore SHALL record the SpaceInfo `displayName` as `updatedBy` and as the history `by` value.

### Requirement 4: App Shell and Navigation

**User Story:** As a volunteer working with gloves or a screen reader, I want large controls, a back button on every screen, and focus that follows the screen I open, so that I always know where I am.

#### Acceptance Criteria

1. WHILE a space is open, THE App_Shell SHALL display the SyncGhost and the OfflineToggle on every Screen.
2. THE Survey_App SHALL select the Screen from the Hash_Route using in-app code and SHALL add no router dependency.
3. WHEN the Hash_Route is `#/` or empty, THE Survey_App SHALL display the Observation_List_Screen.
4. WHEN the Hash_Route is `#/new`, THE Survey_App SHALL display the New_Observation_Screen.
5. WHEN the Hash_Route is `#/observation/<id>`, THE Survey_App SHALL display the Observation_Detail_Screen for that `<id>`.
6. IF the Hash_Route matches none of the routes above, THEN THE Survey_App SHALL display the Observation_List_Screen.
7. WHEN the `hashchange` event fires, THE Survey_App SHALL display the Screen for the new Hash_Route, so that the browser Back button returns to the previous Screen.
8. WHEN the Screen changes, THE Survey_App SHALL move keyboard focus to the Screen_Heading of the new Screen.
9. THE Survey_App SHALL render the Screen_Heading with `tabIndex={-1}` so that the Screen_Heading can receive programmatic focus without joining the tab order.
10. THE New_Observation_Screen and the Observation_Detail_Screen SHALL each display a button labelled "Back to observations" that sets the Hash_Route to `#/`.
11. THE Survey_App SHALL render navigation buttons as native `button` elements styled with the `lk-button` classes from the UI_Library theme, each at least 48 px in height and width.
12. THE Survey_App SHALL render the App_Shell as a `header` landmark and the current Screen inside a `main` landmark.
13. WHEN the Survey_App first loads with a Hash_Route that is not `#/`, THE Survey_App SHALL display that Screen without moving focus away from the document body before the first user input.

### Requirement 5: Observation List Screen

**User Story:** As a volunteer, I want to see every observation and search them, so that I can find one quickly.

#### Acceptance Criteria

1. THE Observation_List_Screen SHALL display a Screen_Heading "Observations" and a RecordList for the collection `observations`.
2. THE Observation_List_Screen SHALL display a "New observation" button that sets the Hash_Route to `#/new`.
3. WHEN the volunteer selects an observation row, THE Observation_List_Screen SHALL set the Hash_Route to `#/observation/<id>` with the id of that Observation.
4. WHEN the volunteer enters search text, THE RecordList SHALL show only Observations whose text, longtext, select, or number values contain the text, case-insensitively, including `title`, `category`, `notes`, and `count`.
5. WHEN an Observation has merged fields, THE RecordList SHALL display the "merged" badge on that Observation's row.
6. WHEN an Observation is created on this Device or arrives through an Exchange or a sync pull, THE Observation_List_Screen SHALL show that Observation without a reload.

### Requirement 6: New Observation Screen

**User Story:** As a volunteer, I want to record an observation with my location and a photo using one form that works with no signal, so that nothing waits on the network.

#### Acceptance Criteria

1. THE New_Observation_Screen SHALL display a Screen_Heading "New observation" and a SchemaForm for the collection `observations` in create mode.
2. THE New_Observation_Screen SHALL render one labelled control for each Observation_Field, with "required" shown on Title and Category, a GeoField for `location`, and a PhotoField for `photo`.
3. WHEN the volunteer saves a valid form, THE SchemaForm SHALL create the Observation in the LocalStore and THE New_Observation_Screen SHALL then display the Observation_List_Screen, including the new Observation.
4. IF the volunteer submits the form without a `title` or without a `category`, THEN THE SchemaForm SHALL display the field error next to the named field and THE New_Observation_Screen SHALL stay open with the entered values kept.
5. WHEN the volunteer selects "Use my location" and the position source returns a position, THE GeoField SHALL fill the latitude and longitude inputs, and the saved Observation SHALL hold a Geo_Value with those numbers.
6. IF the position source fails or is unavailable, THEN THE GeoField SHALL display its unavailable message and keep the latitude and longitude inputs editable, so that the volunteer can type the coordinates.
7. WHEN the volunteer chooses an image file, THE PhotoField SHALL compress the image to a Photo_Value and the saved Observation SHALL hold that Photo_Value.
8. IF the photo cannot be compressed to a Photo_Value, THEN THE PhotoField SHALL display its error message and THE SchemaForm SHALL keep the previous photo value unchanged.
9. WHEN an Observation is created, THE Survey_App SHALL make the created Observation visible in the Observation_List_Screen without awaiting any promise from the network and with no `fetch` call completing.
10. WHEN the volunteer saves an observation, THE Survey_App SHALL announce the result by moving focus to the Observation_List_Screen Screen_Heading.

### Requirement 7: Observation Detail Screen

**User Story:** As a volunteer, I want to correct an observation and see what changed and who changed it, so that no edit is silently lost.

#### Acceptance Criteria

1. THE Observation_Detail_Screen SHALL display a Screen_Heading "Observation details", a SchemaForm in update mode with the `recordId` from the Hash_Route, and a RecordHistory for the same collection and id.
2. WHEN the volunteer saves the form, THE SchemaForm SHALL write only the changed Observation_Fields to the LocalStore, and the unchanged Observation_Fields SHALL keep their stored values and add no history entry.
3. WHEN the volunteer selects "Restore" on a history entry, THE RecordHistory SHALL write the restored value as a new edit through the LocalStore, and THE Observation_Detail_Screen SHALL show the restored value in the form after the write.
4. WHEN the Observation has merged fields, THE RecordHistory SHALL list the merged field labels and show the "merged" badge on the affected history entries.
5. IF no Observation with the `<id>` of the Hash_Route exists on this Device, THEN THE Observation_Detail_Screen SHALL display the message "This observation is not on this device yet" and a "Back to observations" button, and SHALL display no form.
6. WHEN an Observation that was missing arrives on the Device through sync, THE Observation_Detail_Screen SHALL replace the message with the form and the history without a reload.
7. WHEN a remote change updates a field the volunteer has not edited, THE Observation_Detail_Screen SHALL show the new value in that field without a reload and SHALL keep any field the volunteer has edited.
8. THE Observation_Detail_Screen SHALL display the Observation `title` in the Screen_Heading text, as "Observation details: <title>".
9. THE Survey_App SHALL offer no control to delete an Observation.

### Requirement 8: Sync Configuration and Network Independence

**User Story:** As a volunteer, I want every action to finish on my device and sync later, so that a missing connection never blocks me.

#### Acceptance Criteria

1. THE Survey_App SHALL default `serverUrl` to the empty string, so that the SyncClient posts to the same origin at `/api/sync/<space code>`.
2. THE Survey_App `vite.config.ts` SHALL proxy requests whose path starts with `/api` to `http://localhost:8787` for `npm run dev` and `npm run preview`.
3. THE Survey_App SHALL use the existing server at `POST /api/sync/:space` unchanged.
4. THE Survey_App SHALL make no App_Network_Call outside the SyncClient, and SHALL include no code that calls `fetch`, `XMLHttpRequest`, `WebSocket`, or `navigator.sendBeacon` directly.
5. WHILE the SyncClient request has not resolved, THE Survey_App SHALL keep creating, editing, restoring, searching, and navigation fully usable.
6. IF the sync server is unreachable or returns an HTTP error, THEN THE Survey_App SHALL continue to complete every local action and SHALL show the resulting status through the SyncGhost.
7. THE Survey_App SHALL display no loading spinner, blocking dialog, or disabled control that depends on a network response.
8. THE Survey_App SHALL include `apps/survey/README.md` with the commands to run the app, a note that production deployment is handled separately and later, and a "Working offline" note that offline reload is checked by hand in a browser.

### Requirement 9: Honest Sync Status and Airplane Mode

**User Story:** As a demo presenter or tester, I want the sync indicator to tell the truth and the airplane-mode switch to stop all network use, so that I can prove the app works with no signal.

#### Acceptance Criteria

1. THE SyncGhost in the App_Shell SHALL show exactly one of the five states synced, pending (with a count), syncing, offline, or error, and SHALL show synced only when the Pending_Count is 0.
2. WHEN an Observation is created or edited while the SyncClient has not pushed the change, THE SyncGhost SHALL show a pending state whose text includes the Pending_Count, with a count of at least 1.
3. WHEN the volunteer turns the OfflineToggle on, THE SyncClient SHALL make zero further calls to `fetch`.
4. WHILE Airplane_Mode is on, THE Survey_App SHALL complete a full flow of joining a space, creating an Observation with a location and a photo, editing the Observation, restoring a history entry, and searching, with zero calls to `fetch`.
5. WHILE Airplane_Mode is on, THE SyncGhost SHALL show the text that airplane mode is on.
6. WHEN the volunteer turns the OfflineToggle off, THE SyncClient SHALL resume syncing and THE SyncGhost SHALL show the pending count until the push succeeds.
7. THE Survey_App SHALL start with Airplane_Mode off unless the root component receives `initialAirplaneMode={true}`.

### Requirement 10: PWA Shell

**User Story:** As a volunteer, I want to install the app and reopen it with no signal, so that the app and my saved observations are there when the connection is gone.

#### Acceptance Criteria

1. THE PWA_Manifest SHALL set `name` to "Lantern Survey", a `short_name` of at most 12 characters, `display` to `standalone`, `start_url` and `scope` to `/`, and a non-empty `description`.
2. THE PWA_Manifest SHALL set `theme_color` and `background_color` to the value of the `--lk-bg` design token declared in `@lantern-kit/ui/theme.css`.
3. THE PWA_Manifest SHALL list icons of 192×192 and 512×512 pixels, and one 512×512 icon with the purpose `maskable`.
4. THE Survey_App SHALL generate the icon files with a script in `apps/survey/scripts` that uses only Node built-in modules and the lantern token colours, and SHALL add no image-processing dependency.
5. THE Service_Worker SHALL precache `index.html`, every emitted JavaScript and CSS file, the PWA_Manifest, and the icon files at build time.
6. THE Service_Worker SHALL serve the precached `index.html` for navigation requests whose path does not start with `/api/`.
7. THE Service_Worker SHALL add no runtime cache for requests whose path starts with `/api/`.
8. WHEN the Survey_App is reloaded with no network, THE Survey_App SHALL open the current space and display the Observations stored in IndexedDB.
9. THE Survey_App SHALL register the Service_Worker with `vite-plugin-pwa` and SHALL not poll for updates from application code.
10. THE Survey_App SHALL include a build smoke test in its own test file `apps/survey/src/build-smoke.test.ts`, with a timeout of 120 seconds, that runs a Vite build into a temporary directory, removes that directory afterwards, and asserts that the generated manifest and Service_Worker files exist, that the precache list contains `index.html` and every emitted JavaScript and CSS file, and that the manifest satisfies criteria 1 to 3.

### Requirement 11: Example-Based Tests

**User Story:** As a developer, I want focused example tests of the app flows, so that regressions in screens and wiring are caught fast.

#### Acceptance Criteria

1. THE Survey_App SHALL include tests that run with Vitest, `@testing-library/react`, a jsdom environment, `fake-indexeddb`, and a mocked `fetch`, using Fictional_Data only.
2. THE Survey_App SHALL include a schema test in `src/lantern.schema.test.ts` that the Observation_Schema satisfies Requirement 2: it is accepted by `parseSchema`, has the seven Observation_Fields with the stated types, required flags, labels, and options, and `title` is first.
3. THE Survey_App SHALL include, in the schema test, checks that `store.create` accepts a complete observation and rejects a missing `title`, a missing `category`, a `category` outside the Category_Options, a `photo` that is not a Photo_Value, and a `location` outside the Geo_Value range.
4. THE Survey_App SHALL include a create-flow test in `src/create-flow.test.tsx` that, with an injected `getPosition` returning a fictional position and a Fake_Photo_Encoder, fills the New_Observation_Screen, selects "Use my location", chooses a fictional image file, saves, and finds the Observation in the Observation_List_Screen with a mocked `fetch` that never resolves.
5. THE create-flow test SHALL assert that the stored Observation holds the Geo_Value from the injected position and a Photo_Value that passes Photo_Validation, and that focus is on the "Observations" Screen_Heading after the save.
6. THE Survey_App SHALL include an airplane-mode test in `src/airplane-mode.test.tsx` that, with `initialAirplaneMode={true}` and a mocked `fetch`, completes a flow of create, edit, restore, and search and asserts that `fetch` was called zero times.
7. THE Survey_App SHALL include a test of the Hash_Route behaviour of Requirement 4: each route, an unknown route, `hashchange`, the Back button, and focus on the Screen_Heading after each Screen change.
8. THE Survey_App SHALL include a test of the Observation_Detail_Screen that edits one field and asserts the history gains exactly one entry for that field, and that the "not on this device yet" message appears for an unknown id and is replaced when that Observation later appears in the store.
9. THE Survey_App SHALL include a static test that scans the `apps/survey/src` non-test files and finds no direct `fetch`, `XMLHttpRequest`, `WebSocket`, or `sendBeacon` call.
10. THE Survey_App SHALL include a test that the PWA configuration satisfies Requirement 10 criteria 1 to 3, including that `theme_color` equals the `--lk-bg` value read from `theme.css`.
11. THE Survey_App SHALL include exactly one property test, F1, and SHALL write every other test as an example-based test.

### Requirement 12: Property F1, Two Offline Devices Converge With Valid Photos

**User Story:** As a survey coordinator, I want observations from two devices that worked offline to merge into the same set with every photo intact, so that no field data is lost or corrupted.

#### Acceptance Criteria

1. THE Survey_App SHALL include a property F1 in `apps/survey/src/f1-offline-convergence.prop.test.ts`, written with fast-check, that runs at least 200 times with a fixed seed.
2. THE F1 property SHALL generate a programme of observation creations and edits applied to two Devices that exchange no updates while the programme runs, where each creation uses a generated fictional `title` and valid `category`, and optionally a generated Geo_Value, a generated Photo_Value, a generated `observedOn`, and a generated `count`.
3. THE F1 property SHALL generate edits that change a generated Observation_Field of an Observation that the acting Device currently holds, including replacing the `photo` with a different generated Photo_Value.
4. THE F1 property SHALL generate programmes in which the two Devices start empty or start from the same seed observations.
5. WHEN the programme ends and the Two_Device_Helper performs an Exchange with generated update order and duplicates, THE F1 property SHALL assert that both Devices hold the same set of Observation ids and identical values for every Observation_Field of every Observation.
6. THE F1 property SHALL assert that every Observation created on either Device appears exactly once on both Devices.
7. THE F1 property SHALL assert that every `photo` value present on either Device after the Exchange passes Photo_Validation.
