# Requirements Document

## Introduction

This spec defines `apps/shelter` (`@lantern-kit/app-shelter`), the Shelter Check-in demo app and the first app built on `@lantern-kit/core` and `@lantern-kit/ui`. Volunteers in a disaster shelter check guests in, record bed assignments and special needs, and edit those records from phones and tablets that may have no connection. Edits made on separate devices merge without losing anyone's work.

The app is thin by design. It contributes a domain schema (`src/lantern.schema.ts`, one collection `guests`), five small screens, a hash-based navigation state, and a PWA shell (manifest, icons, service worker). All data, sync, status, and history behaviour comes from Core (`LocalStore`, `SyncClient`, `SpaceManager`), and all components come from the UI_Library (`LanternProvider`, `JoinSpace` through the provider default fallback, `SyncGhost`, `OfflineToggle`, `RecordList`, `SchemaForm`, `RecordHistory`). This spec adds no shared code to Core or UI. Where a gap in Core or UI affects the app, the gap is listed under "Identified Gaps" and the app lives with it rather than patching around it.

Every action completes on the device. The app never waits on the network, shows only the five honest sync states, and ships the airplane-mode toggle. The server (port 8787, `POST /api/sync/:space`) is used unchanged. Correctness is proven by example-based tests (Requirement 11), two fast-check properties S1 and S2 (Requirements 12 and 13), and a scripted demo-scenario test that mirrors the demo video (Requirement 14). Requirement 15, the "Possible match" badge, is optional and comes last.

## Glossary

- **Shelter_App**: The `apps/shelter` workspace, named `@lantern-kit/app-shelter`.
- **Core**: The `@lantern-kit/core` package.
- **UI_Library**: The `@lantern-kit/ui` package.
- **LanternProvider**, **JoinSpace**, **SyncGhost**, **OfflineToggle**, **RecordList**, **SchemaForm**, **RecordHistory**: The UI_Library components of the same names.
- **LocalStore**, **SyncClient**, **SpaceManager**, **SpaceInfo**: The Core classes and types of the same names.
- **Guest_Schema**: The raw schema object exported from `apps/shelter/src/lantern.schema.ts`, containing the single collection `guests`.
- **Guest**: One record of the `guests` collection.
- **Guest_Field**: One of the seven fields of the Guest_Schema: `fullName`, `householdSize`, `bed`, `needs`, `arrivedOn`, `status`, `notes`.
- **Grouped_Space_Code**: The space code of the current SpaceInfo split into groups of four characters separated by one space (for example `ABCD EFGH`), so that a volunteer can read it aloud. A final group may hold fewer than four characters.
- **Need_Option**: One of the six `needs` options: `insulin`, `wheelchair`, `infant formula`, `oxygen`, `pet`, `dietary`.
- **Status_Option**: One of the three `status` options: `checked-in`, `moved`, `departed`.
- **App_Shell**: The always-visible header region of the Shelter_App, containing the title, the SyncGhost, and the OfflineToggle.
- **Screen**: One of the four views of the Shelter_App: Guest_List_Screen, Check_In_Screen, Guest_Detail_Screen, and (before a space is joined) the JoinSpace fallback.
- **Guest_List_Screen**: The Screen that shows the RecordList of guests.
- **Check_In_Screen**: The Screen that shows the SchemaForm in create mode.
- **Guest_Detail_Screen**: The Screen that shows the SchemaForm in update mode and the RecordHistory of one Guest.
- **Hash_Route**: The part of `location.hash` that selects a Screen: `#/` (Guest_List_Screen), `#/check-in` (Check_In_Screen), `#/guest/<id>` (Guest_Detail_Screen).
- **Screen_Heading**: The `h2` element that names the current Screen and receives keyboard focus when the Screen changes.
- **Device**: One LocalStore replica of the same logical space. In tests, a Device is a LocalStore over its own fake-indexeddb database.
- **Exchange**: Delivering every Yjs update that one Device holds to another Device, in both directions, applied with origin `'remote'`. An Exchange may deliver updates in any order and with duplicates.
- **Two_Device_Helper**: An app-local test helper in `apps/shelter/src` that creates Devices with the Guest_Schema and performs an Exchange. It is not exported from the Shelter_App and not added to Core or UI.
- **Merged_Fields**: The result of `LocalStore.getMergedFields(collection, id)`: the field names whose concurrent edits were merged.
- **Pending_Count**: `SyncClient.pendingCount`, the number of unsynced local changes.
- **Status_Label**: The result of the UI_Library `statusLabel(status, pendingCount)`.
- **Airplane_Mode**: The Core switch `SyncClient.setAirplaneMode` that stops all SyncClient network requests.
- **App_Network_Call**: Any `fetch`, `XMLHttpRequest`, `WebSocket`, or `navigator.sendBeacon` call made by Shelter_App code or by Core or UI code running inside it.
- **Demo_Scenario**: The scripted two-device story of Requirement 14, using the fictional guest "Wren Hollow".
- **PBT_Suite**: Property-based tests with fast-check, in files named `*.prop.test.ts`.
- **PWA_Manifest**: The web app manifest generated by `vite-plugin-pwa` from the Shelter_App configuration.
- **Service_Worker**: The service worker generated by `vite-plugin-pwa` that precaches the App_Shell assets.
- **Normalised_Name**: A `fullName` after trimming, collapsing internal runs of whitespace to one space, and lower-casing.
- **Possible_Match_Badge**: A text badge "Possible match" shown on a Guest whose Normalised_Name equals that of another Guest (optional, Requirement 15).
- **Fictional_Data**: Names, bed labels, and notes that are invented and identify no real person or place.

## Requirements

### Requirement 1: Workspace and Tooling

**User Story:** As a developer, I want `apps/shelter` set up as a small workspace wired into the repo tooling, so that I can run, build, typecheck, and test it from the repo root.

#### Acceptance Criteria

1. THE Shelter_App SHALL be an npm workspace at `apps/shelter` named `@lantern-kit/app-shelter`, and the root `package.json` `workspaces` array SHALL include `apps/*`.
2. THE Shelter_App SHALL be built with Vite, React 18, and `vite-plugin-pwa`, in TypeScript strict mode, with no `any` at trust boundaries without a justifying comment.
3. THE Shelter_App SHALL declare `@lantern-kit/core`, `@lantern-kit/ui`, `react`, and `react-dom` as runtime dependencies, and SHALL import Core and the UI_Library by package name only.
4. THE Shelter_App SHALL define the scripts `dev`, `build`, `preview`, and `typecheck` in its `package.json`.
5. THE Shelter_App SHALL keep its dependency set to the packages named in this requirement plus the test and type packages that the other workspaces already use (Vitest, `@testing-library/react`, `@testing-library/user-event`, `@testing-library/jest-dom`, jsdom, fast-check, fake-indexeddb, Yjs, and type definitions).
6. THE root `vitest.config.ts` SHALL list `apps/shelter/vitest.config.ts` as a project, so that `npm test` at the repository root runs the Shelter_App tests with the other projects.
7. THE Shelter_App `vitest.config.ts` SHALL configure a jsdom environment, a setup file that loads `@testing-library/jest-dom/vitest`, and test files matching `src/**/*.test.{ts,tsx}`.
8. THE root `package.json` `typecheck` script SHALL include `npm run typecheck -w @lantern-kit/app-shelter`.
9. THE Shelter_App SHALL import from no other `apps/*` workspace, and neither Core nor the UI_Library SHALL import from the Shelter_App.
10. THE Shelter_App SHALL organise its code as routes, screens, and the Guest_Schema, with one primary export per module, and SHALL hold no data-layer, sync, or reusable-component code that belongs in Core or the UI_Library.
11. THE Shelter_App SHALL import the lantern theme through `@lantern-kit/ui/theme.css` and SHALL define no colour values of its own other than the PWA colours in Requirement 10.

### Requirement 2: Domain Schema

**User Story:** As a developer, I want the shelter data described in one schema file, so that records are validated without hand-written validation code.

#### Acceptance Criteria

1. THE Guest_Schema SHALL define exactly one collection named `guests`.
2. THE Guest_Schema SHALL define `fullName` as a required `text` field with the label "Full name".
3. THE Guest_Schema SHALL define `householdSize` as an optional `number` field with the label "Household size".
4. THE Guest_Schema SHALL define `bed` as an optional `text` field with the label "Bed".
5. THE Guest_Schema SHALL define `needs` as an optional `multiselect` field with the label "Needs" and the options `insulin`, `wheelchair`, `infant formula`, `oxygen`, `pet`, `dietary`.
6. THE Guest_Schema SHALL define `arrivedOn` as an optional `date` field with the label "Arrived on".
7. THE Guest_Schema SHALL define `status` as a required `select` field with the label "Status" and the options `checked-in`, `moved`, `departed`.
8. THE Guest_Schema SHALL define `notes` as an optional `longtext` field with the label "Notes".
9. THE Guest_Schema SHALL contain no `photo` field and no `geo` field, so that no guest image or location is collected.
10. THE Guest_Schema SHALL declare `fullName` before every other field, so that the RecordList shows the guest's full name as the row title.
11. THE Guest_Schema SHALL be accepted by Core `parseSchema`.
12. WHEN a guest value set omits `fullName` or `status`, or holds an empty string for either, THE LocalStore SHALL reject the create with a `SchemaWriteError` naming that field and the constraint `required`.
13. WHEN a guest value set holds a `status` that is not a Status_Option, or a `needs` entry that is not a Need_Option, THE LocalStore SHALL reject the write with a `SchemaWriteError` naming that field and the constraint `select-option-unknown`.

### Requirement 3: Space Join, Provider, and Title

**User Story:** As a volunteer, I want to join my shelter's space with a code and my name, so that my device shares records with my team and records who made each edit.

#### Acceptance Criteria

1. THE Shelter_App root component SHALL render a LanternProvider with the Guest_Schema as `schema` and no custom `joinFallback`, so that the provider default JoinSpace is shown when the device has no current space.
2. THE Shelter_App root component SHALL accept optional props `serverUrl`, `spaceManager`, and `initialAirplaneMode`, and SHALL pass them to the LanternProvider, so that tests inject a SpaceManager and Airplane_Mode without changing production behaviour.
3. WHEN the device has a current space, THE Shelter_App SHALL open that space from local data without any network request being awaited.
4. WHEN the device has no current space, THE Shelter_App SHALL display JoinSpace and SHALL display no App_Shell, Guest list, or other Screen.
5. WHEN a volunteer joins a space through JoinSpace, THE Shelter_App SHALL display the Guest_List_Screen.
6. WHILE a space is open, THE Shelter_App SHALL display the page `h1` "Lantern Shelter" inside the App_Shell, followed by a line "Space " and the Grouped_Space_Code in a monospace font, and a line "Volunteer: " followed by the `displayName` of the current SpaceInfo.
7. THE Shelter_App SHALL set the document title to "Lantern Shelter".
8. WHEN a volunteer creates or edits a Guest, THE LocalStore SHALL record the SpaceInfo `displayName` as `updatedBy` and as the history `by` value.

### Requirement 4: App Shell and Navigation

**User Story:** As a volunteer working with gloves or a screen reader, I want large controls, a back button on every screen, and focus that follows the screen I open, so that I always know where I am.

#### Acceptance Criteria

1. WHILE a space is open, THE App_Shell SHALL display the SyncGhost and the OfflineToggle on every Screen.
2. THE Shelter_App SHALL select the Screen from the Hash_Route using in-app code and SHALL add no router dependency.
3. WHEN the Hash_Route is `#/` or empty, THE Shelter_App SHALL display the Guest_List_Screen.
4. WHEN the Hash_Route is `#/check-in`, THE Shelter_App SHALL display the Check_In_Screen.
5. WHEN the Hash_Route is `#/guest/<id>`, THE Shelter_App SHALL display the Guest_Detail_Screen for that `<id>`.
6. IF the Hash_Route matches none of the routes above, THEN THE Shelter_App SHALL display the Guest_List_Screen.
7. WHEN the `hashchange` event fires, THE Shelter_App SHALL display the Screen for the new Hash_Route, so that the browser Back button returns to the previous Screen.
8. WHEN the Screen changes, THE Shelter_App SHALL move keyboard focus to the Screen_Heading of the new Screen.
9. THE Shelter_App SHALL render the Screen_Heading with `tabIndex={-1}` so that it can receive programmatic focus without joining the tab order.
10. THE Check_In_Screen and the Guest_Detail_Screen SHALL each display a button labelled "Back to guest list" that sets the Hash_Route to `#/`.
11. THE Shelter_App SHALL render navigation buttons as native `button` elements styled with the `lk-button` classes from the UI_Library theme, each at least 48 px in height and width.
12. THE Shelter_App SHALL render the App_Shell as a `header` landmark and the current Screen inside a `main` landmark.
13. WHEN the Shelter_App first loads with a Hash_Route that is not `#/`, THE Shelter_App SHALL display that Screen without moving focus away from the document body before the first user input.

### Requirement 5: Guest List Screen

**User Story:** As a volunteer, I want to see every guest and search them, so that I can find a person quickly.

#### Acceptance Criteria

1. THE Guest_List_Screen SHALL display a Screen_Heading "Guests" and a RecordList for the collection `guests`.
2. THE Guest_List_Screen SHALL display a "New check-in" button that sets the Hash_Route to `#/check-in`.
3. WHEN the volunteer selects a guest row, THE Guest_List_Screen SHALL set the Hash_Route to `#/guest/<id>` with the id of that Guest.
4. WHEN the volunteer enters search text, THE RecordList SHALL show only Guests whose text, longtext, select, multiselect, or number values contain the text, case-insensitively, including `fullName`, `bed`, `needs`, and `notes`.
5. WHEN a Guest has Merged_Fields, THE RecordList SHALL display the "merged" badge on that Guest's row.
6. WHEN a Guest is created on this Device or arrives through an Exchange or a sync pull, THE Guest_List_Screen SHALL show that Guest without a reload.

### Requirement 6: Check-In Screen

**User Story:** As a volunteer, I want to check a person in with one short form that works with no signal, so that nobody waits on the network.

#### Acceptance Criteria

1. THE Check_In_Screen SHALL display a Screen_Heading "New check-in" and a SchemaForm for the collection `guests` in create mode.
2. WHEN the volunteer submits a valid form, THE SchemaForm SHALL create the Guest in the LocalStore and THE Check_In_Screen SHALL then display the Guest_List_Screen, including the new Guest.
3. IF the volunteer submits the form without a `fullName` or without a `status`, THEN THE SchemaForm SHALL display the field error next to the named field and THE Check_In_Screen SHALL stay open with the entered values kept.
4. WHEN the Check_In_Screen displays a SchemaForm in create mode, THE Check_In_Screen SHALL render one labelled control for each Guest_Field, with "required" shown on Full name and Status.
5. WHEN a Guest is created, THE Shelter_App SHALL make the created Guest visible in the Guest_List_Screen without awaiting any promise from the network and with no `fetch` call completing.
6. WHEN the volunteer saves a check-in, THE Shelter_App SHALL announce the result by moving focus to the Guest_List_Screen Screen_Heading.

### Requirement 7: Guest Detail Screen

**User Story:** As a volunteer, I want to update a guest's bed, needs, or status and see what changed and who changed it, so that no edit is silently lost.

#### Acceptance Criteria

1. THE Guest_Detail_Screen SHALL display a Screen_Heading "Guest details", a SchemaForm in update mode with the `recordId` from the Hash_Route, and a RecordHistory for the same collection and id.
2. WHEN the volunteer saves the form, THE SchemaForm SHALL write only the changed Guest_Fields to the LocalStore, and the unchanged Guest_Fields SHALL keep their stored values and add no history entry.
3. WHEN the volunteer selects "Restore" on a history entry, THE RecordHistory SHALL write the restored value as a new edit through the LocalStore, and THE Guest_Detail_Screen SHALL show the restored value in the form after the write.
4. WHEN the Guest has Merged_Fields, THE RecordHistory SHALL list the merged field labels and THE Guest_Detail_Screen SHALL show the "merged" badge on the affected history entries.
5. IF no Guest with the `<id>` of the Hash_Route exists on this Device, THEN THE Guest_Detail_Screen SHALL display the message "This guest is not on this device yet" and a "Back to guest list" button, and SHALL display no form.
6. WHEN a Guest that was missing arrives on the Device through sync, THE Guest_Detail_Screen SHALL replace the message with the form and the history without a reload.
7. WHEN a remote change updates a field the volunteer has not edited, THE Guest_Detail_Screen SHALL show the new value in that field without a reload and SHALL keep any field the volunteer has edited.
8. THE Guest_Detail_Screen SHALL display the Guest `fullName` in the Screen_Heading text, as "Guest details: <fullName>".
9. THE Shelter_App SHALL offer no control to delete a Guest.

### Requirement 8: Sync Configuration and Network Independence

**User Story:** As a volunteer, I want every action to finish on my device and sync later, so that a missing connection never blocks me.

#### Acceptance Criteria

1. THE Shelter_App SHALL default `serverUrl` to the empty string, so that the SyncClient posts to the same origin at `/api/sync/<space code>`.
2. THE Shelter_App `vite.config.ts` SHALL proxy requests whose path starts with `/api` to `http://localhost:8787` for `npm run dev` and `npm run preview`.
3. THE Shelter_App SHALL use the existing server at `POST /api/sync/:space` unchanged.
4. THE Shelter_App SHALL make no App_Network_Call outside the SyncClient, and SHALL include no code that calls `fetch`, `XMLHttpRequest`, `WebSocket`, or `navigator.sendBeacon` directly.
5. WHILE the SyncClient request has not resolved, THE Shelter_App SHALL keep check-in, edit, restore, search, and navigation fully usable.
6. IF the sync server is unreachable or returns an HTTP error, THEN THE Shelter_App SHALL continue to complete every local action and SHALL show the resulting status through the SyncGhost.
7. THE Shelter_App SHALL display no loading spinner, blocking dialog, or disabled control that depends on a network response.
8. THE Shelter_App SHALL include `apps/shelter/README.md` with the commands to run the app and a short note that production deployment is handled separately and later, as a function at `/api/sync/[space]` that wraps the existing server handler.

### Requirement 9: Honest Sync Status and Airplane Mode

**User Story:** As a demo presenter or tester, I want the sync indicator to tell the truth and the airplane-mode switch to stop all network use, so that I can prove the app works with no signal.

#### Acceptance Criteria

1. THE SyncGhost in the App_Shell SHALL show exactly one of the five states synced, pending (with a count), syncing, offline, or error, and SHALL show synced only when the Pending_Count is 0.
2. WHEN a Guest is created or edited while the SyncClient has not pushed the change, THE SyncGhost SHALL show the pending state with a count of at least 1 or a state that includes the Pending_Count in its text.
3. WHEN the volunteer turns the OfflineToggle on, THE SyncClient SHALL make zero further calls to `fetch`.
4. WHILE Airplane_Mode is on, THE Shelter_App SHALL complete a full flow of joining a space, checking in a Guest, editing the Guest, restoring a history entry, and searching, with zero calls to `fetch`.
5. WHILE Airplane_Mode is on, THE SyncGhost SHALL show the text that airplane mode is on.
6. WHEN the volunteer turns the OfflineToggle off, THE SyncClient SHALL resume syncing and THE SyncGhost SHALL show the pending count until the push succeeds.
7. THE Shelter_App SHALL start with Airplane_Mode off unless the root component receives `initialAirplaneMode={true}`.

### Requirement 10: PWA Shell

**User Story:** As a volunteer, I want to install the app and reopen it with no signal, so that the app and my saved guests are there when the connection is gone.

#### Acceptance Criteria

1. THE PWA_Manifest SHALL set `name` to "Lantern Shelter", a `short_name` of at most 12 characters, `display` to `standalone`, `start_url` and `scope` to `/`, and a non-empty `description`.
2. THE PWA_Manifest SHALL set `theme_color` and `background_color` to the value of the `--lk-bg` design token declared in `@lantern-kit/ui/theme.css`.
3. THE PWA_Manifest SHALL list icons of 192Ã—192 and 512Ã—512 pixels, and one 512Ã—512 icon with the purpose `maskable`.
4. THE Shelter_App SHALL generate the icon files with a script in `apps/shelter/scripts` that uses only Node built-in modules and the lantern token colours, and SHALL add no image-processing dependency.
5. THE Service_Worker SHALL precache `index.html`, every emitted JavaScript and CSS file, the PWA_Manifest, and the icon files at build time.
6. THE Service_Worker SHALL serve the precached `index.html` for navigation requests whose path does not start with `/api/`, so that a reload with no network opens the app.
7. THE Service_Worker SHALL add no runtime cache for requests whose path starts with `/api/`.
8. WHEN the Shelter_App is reloaded with no network, THE Shelter_App SHALL open the current space and display the Guests stored in IndexedDB.
9. THE Shelter_App SHALL register the Service_Worker with `vite-plugin-pwa` and SHALL not poll for updates from application code.
10. THE Shelter_App SHALL include a build smoke test in its own test file `apps/shelter/src/build-smoke.test.ts`, with a timeout of 120 seconds, that runs a Vite build into a temporary directory, removes that directory afterwards, and asserts that the generated manifest and Service_Worker files exist, that the precache list contains `index.html` and every emitted JavaScript and CSS file, and that the manifest satisfies criteria 1 to 3.

### Requirement 11: Example-Based Tests

**User Story:** As a developer, I want focused example tests of the app flows, so that regressions in screens and wiring are caught fast.

#### Acceptance Criteria

1. THE Shelter_App SHALL include tests that run with Vitest, `@testing-library/react`, a jsdom environment, `fake-indexeddb`, and a mocked `fetch`, using Fictional_Data only.
2. THE Shelter_App SHALL include a test that the Guest_Schema satisfies Requirement 2: it is accepted by `parseSchema`, has the seven Guest_Fields with the stated types, required flags, and options, and has no `photo` or `geo` field.
3. THE Shelter_App SHALL include a test that `store.create` accepts a complete guest and rejects a guest with a missing `fullName`, a missing `status`, a `status` outside the Status_Options, or a `needs` entry outside the Need_Options.
4. THE Shelter_App SHALL include a test that checks in a Guest through the Check_In_Screen and finds that Guest in the Guest_List_Screen with a mocked `fetch` that never resolves.
5. THE Shelter_App SHALL include a test that edits one Guest_Field through the Guest_Detail_Screen and asserts that the history gains exactly one entry for that field and no entry for any unchanged field.
6. THE Shelter_App SHALL include a test of the Hash_Route behaviour of Requirement 4: each route, an unknown route, `hashchange`, the Back button, and focus on the Screen_Heading after each Screen change.
7. THE Shelter_App SHALL include a test that the Guest_Detail_Screen shows the "not on this device yet" message for an unknown id and replaces it when that Guest later appears in the store.
8. THE Shelter_App SHALL include a test that, with `initialAirplaneMode={true}` and a mocked `fetch`, a full flow of check-in, edit, restore, and search makes zero `fetch` calls.
9. THE Shelter_App SHALL include a test that, with Airplane_Mode off and a mocked `fetch` that rejects with a `TypeError`, check-in and edit still complete and the SyncGhost shows a state other than synced.
10. THE Shelter_App SHALL include a static test that scans the `apps/shelter/src` non-test files and finds no direct `fetch`, `XMLHttpRequest`, `WebSocket`, or `sendBeacon` call.
11. THE Shelter_App SHALL include a test that the PWA configuration satisfies Requirement 10 criteria 1 to 3, including that `theme_color` equals the `--lk-bg` value read from `theme.css`.
12. THE Shelter_App SHALL include a test of the root component that checks the default `serverUrl` produces the request path `/api/sync/<space code>` when Airplane_Mode is off and a mocked `fetch` records its call.

### Requirement 12: Property S1, No Lost Check-Ins

**User Story:** As a shelter coordinator, I want every check-in made on any device to survive, so that nobody is missing from the roster after devices reconnect.

#### Acceptance Criteria

1. THE PBT_Suite SHALL include a property S1 in `apps/shelter/src/s1-no-lost-checkins.prop.test.ts` that runs at least 200 times with a fixed seed.
2. THE S1 property SHALL generate a programme of check-ins and edits applied to two Devices that exchange no updates while the programme runs, where each check-in uses a generated fictional `fullName` and `status`, and each edit changes a generated Guest_Field of a Guest that the Device currently holds.
3. THE S1 property SHALL generate programmes in which the two Devices start empty or start from the same seed guests, and in which both Devices may check in guests with the same `fullName`.
4. WHEN the programme ends and the Two_Device_Helper performs an Exchange with generated update order and duplicates, THE S1 property SHALL assert that both Devices hold the same set of Guest ids.
5. THE S1 property SHALL assert that every Guest created on either Device appears exactly once on both Devices.
6. THE S1 property SHALL assert that no Guest holds a different count of history entries on the two Devices after the Exchange.

### Requirement 13: Property S2, Concurrent Edits Keep History

**User Story:** As a shelter coordinator, I want two volunteers' simultaneous edits to the same guest to both be kept in the history, so that I can see and restore either value.

#### Acceptance Criteria

1. THE PBT_Suite SHALL include a property S2 in `apps/shelter/src/s2-concurrent-edits.prop.test.ts` that runs at least 200 times with a fixed seed.
2. THE S2 property SHALL generate one Guest present on both Devices after an initial Exchange, and then one edit on each Device to that Guest, where the two edits touch the same field set, different field sets, or overlapping field sets, and each edit sets each of its fields to a value valid for that field.
3. WHEN the Two_Device_Helper performs an Exchange after both edits, THE S2 property SHALL assert that both Devices show identical values for every Guest_Field of that Guest.
4. THE S2 property SHALL assert that every value written by either edit appears as the `newValue` of an entry in the history of that Guest on both Devices.
5. WHEN both edits write the same Guest_Field with different values, THE S2 property SHALL assert that this Guest_Field is in the Merged_Fields of the Guest on both Devices.
6. WHEN both edits write the same Guest_Field with equal values, THE S2 property SHALL assert that both Devices show that value and SHALL make no assertion about Merged_Fields for that field.
7. WHEN the two edits write different Guest_Fields, THE S2 property SHALL assert that both written values are the current values on both Devices and that neither Guest_Field is in the Merged_Fields.

### Requirement 14: Demo Scenario Test

**User Story:** As a hackathon presenter, I want the demo video story proven by an automated test, so that the story I show is the behaviour the code has.

#### Acceptance Criteria

1. THE Shelter_App SHALL include a test in `apps/shelter/src/demo-scenario.test.ts` that uses the Two_Device_Helper to create Device A and Device B for the same logical space, each with a SyncClient whose mocked `fetch` records its calls and whose Airplane_Mode is on.
2. WHEN the test starts, THE test SHALL create the Guest "Wren Hollow" with a `householdSize` of 4 and a `status` of `checked-in` on Device A and perform an Exchange so that both Devices hold that Guest.
3. WHILE the Devices are offline, THE test SHALL set the `bed` of the Guest to "B-12" on Device A, and on Device B SHALL, in two separate `store.update` calls, add the `needs` entry `insulin` and then set the `bed` to "B-14".
4. THE test SHALL assert that the Pending_Count of Device B is 2 and that the Status_Label text of Device B contains the count 2 and is not the synced label.
5. WHEN the test performs an Exchange between the Devices, THE test SHALL assert that both Devices show the same `bed`, that `needs` on both Devices includes `insulin`, and that `householdSize` is still 4 on both Devices.
6. THE test SHALL assert that the history of the Guest on both Devices holds an entry with `newValue` "B-12" and an entry with `newValue` "B-14" for the field `bed`.
7. THE test SHALL assert that `bed` is in the Merged_Fields of the Guest on both Devices after the Exchange.
8. WHEN the test restores the history entry whose `newValue` is "B-12" on one Device and performs another Exchange, THE test SHALL assert that "B-12" is the current `bed` on both Devices and that `bed` is no longer in the Merged_Fields.
9. THE test SHALL assert that the mocked `fetch` of both SyncClients recorded zero calls.
10. THE test SHALL use only Fictional_Data, and SHALL use "Wren Hollow" as an invented name that identifies no real person.

### Requirement 15: Possible Match Badge (Optional, Last)

**User Story:** As a volunteer, I want to be warned when two guests share a name, so that I can spot a duplicate check-in made from two devices.

#### Acceptance Criteria

1. WHERE the Possible_Match_Badge is built, THE Shelter_App SHALL provide a pure helper `normaliseName(fullName)` that returns the Normalised_Name, and a pure helper `possibleMatchIds(guests)` that returns the set of Guest ids whose Normalised_Name equals that of at least one other Guest in `guests`.
2. WHERE the Possible_Match_Badge is built, THE `possibleMatchIds` helper SHALL return an empty set for any list in which all Normalised_Names are distinct, and SHALL ignore Guests whose Normalised_Name is empty.
3. WHERE the Possible_Match_Badge is built, THE Guest_List_Screen SHALL display the text badge "Possible match" on every row of a Guest in the `possibleMatchIds` result, and SHALL display no badge on other rows.
4. WHERE the Possible_Match_Badge is built, THE Possible_Match_Badge SHALL be shown in addition to the "merged" badge when both apply, and SHALL convey its meaning with text, not colour alone.
5. WHERE the Possible_Match_Badge is built, THE Shelter_App SHALL neither merge, hide, nor delete any Guest.
6. WHERE the Possible_Match_Badge is built, THE PBT_Suite SHALL verify, for all generated names, that `normaliseName` is idempotent and ignores case and the amount of whitespace, and SHALL verify, for all generated guest lists, that `possibleMatchIds` returns exactly the ids of Guests that share a Normalised_Name with another Guest.
7. WHERE the Possible_Match_Badge is built, THE Shelter_App SHALL include example tests of the badge on the Guest_List_Screen for a pair of Guests named "Wren Hollow" and " wren   HOLLOW ".
8. WHERE the Possible_Match_Badge is built and the UI_Library has no per-row extension point, THE UI_Library SHALL receive one additive optional `RecordList` prop (Identified Gap 1) in its own task with its own tests and with no change to existing UI behaviour; the Shelter_App SHALL otherwise add no shared code.

## Out of Scope

- Authentication, accounts, roles, and any access control beyond knowing the space code.
- Photos, maps, geolocation, and any image or location field (guest privacy).
- QR codes for joining or sharing a space.
- CSV, PDF, or any other export or import.
- Deleting or merging Guests. Departed guests are marked with `status` set to `departed`.
- Any change to `server`, including serving the built app. The Shelter_App uses the server unchanged and relies on the Vite proxy in development.
- Production deployment and the production origin. A later, separate spec covers deployment (planned: a Vercel function at `/api/sync/[space]` that wraps the existing server handler). This spec requires only a short note about it in `apps/shelter/README.md` (Requirement 8.8).
- Automated real-browser end-to-end tests. The reload-with-no-network behaviour is covered by the build smoke test (Requirement 10.10) and is checked by hand in a browser.
- Changes to Core or the UI_Library, except the one optional UI addition named in Requirement 15.8.

## Identified Gaps in Core and UI

The study of the current Core and UI code found the gaps below. The app does not patch around any of them. Each is either accepted as stated or covered by a named requirement.

1. **No per-row extension point in RecordList.** `RecordList` shows the first non-empty `text` field as the title, the "Updated by" line, and the "merged" badge. It has no prop to add a badge or extra text per row, and it does not show `bed` or `status` on the row. Effect: the list cannot show bed or status at a glance, and Requirement 15 needs an additive prop. Resolution: accepted for Requirements 5 and 6; additive UI task named in Requirement 15.8.
2. **No initial values in SchemaForm.** `SchemaForm` in create mode starts every field empty and offers no `initialValues` prop, so `status` cannot be pre-set to `checked-in`. Effect: each check-in needs one extra selection of Status. Resolution: accepted. A future UI spec may add the prop.
3. **No numeric constraints in the Core schema.** `FieldSpec` has no `min`, `max`, or integer flag, so `householdSize` accepts 0, negative numbers, and fractions. Resolution: accepted; Requirement 2 states only type and optionality.
4. **Core test harness is not reusable by apps.** `packages/core/src/test/harness.ts` hard-codes its own schema and is not exported from the package. Resolution: the Shelter_App defines its own small Two_Device_Helper (a few functions over `LocalStore` and `Y.applyUpdate`) used only by its tests.
5. **Resolved: no shelter name in a space.** `SpaceInfo.displayName` is the volunteer's own display name entered in JoinSpace, and Core has no separate shelter name. Resolution: the title is "Lantern Shelter", with the Grouped_Space_Code and "Volunteer: <displayName>" below it (Requirement 3.6). No new field is needed in Core.
6. **Airplane mode is not persisted.** `LanternProvider` takes `initialAirplaneMode` only as a prop, so a reload turns Airplane_Mode off. Resolution: accepted (Requirement 9.7).
7. **Airplane mode covers SyncClient requests only.** Core's gate wraps the SyncClient `fetch`. Requests the browser makes itself, such as loading the app files and checking for a new Service_Worker, are outside it. Resolution: Requirements 8.4 and 10.9 keep application code from adding any other request; the browser-level traffic is documented as a known limit.
8. **LanternProvider has no fetch injection.** Tests must stub the global `fetch` (`vi.stubGlobal`) as the UI tests do. Resolution: accepted; no change needed.

## Resolved Decisions

1. **Title.** The `h1` is "Lantern Shelter", with the Grouped_Space_Code and "Volunteer: <displayName>" below it (Requirement 3.6).
2. **PWA colours.** `theme_color` and `background_color` both use the `--lk-bg` value (Requirement 10.2).
3. **Icons.** A dependency-free Node script that encodes PNGs with `node:zlib` is accepted (Requirement 10.4).
4. **Production origin.** Deployment is out of scope and handled by a later spec; a short note in `apps/shelter/README.md` is enough (Requirement 8.8).