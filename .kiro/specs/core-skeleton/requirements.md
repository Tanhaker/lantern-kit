# Requirements Document

## Introduction

This spec defines the Lantern Kit core skeleton: the offline-first data layer in `packages/core` and the stateless sync server in `server`. UI and the two demo apps are out of scope. The core provides schema-defined records, a Yjs/IndexedDB local-first store with full edit history, background sync over a stateless HTTP endpoint, honest sync status, and code-based shared spaces with no accounts. All merge and persistence behavior is proven by fast-check property-based tests.

## Glossary

- **Core**: The `packages/core` workspace: schema, local store, history, sync client, status, spaces. Depends on no app or UI code.
- **Sync_Server**: The `server` workspace: a stateless Node HTTP service persisting Yjs updates to Postgres.
- **Schema**: A single TypeScript file in which a developer describes data: collections, fields, field types, labels, required flags, and select options.
- **Field_Type**: One of text, longtext, number, select, multiselect, boolean, date, geo, photo.
- **Record**: An instance of a collection, carrying id, createdAt, createdBy, updatedAt, updatedBy, and field values.
- **Tombstone**: A soft-delete marker retained in the Yjs document; records are never hard-deleted.
- **History_Entry**: A log of one field change: field, old value, new value, who, when.
- **State_Vector**: The Yjs-encoded summary of the updates a document replica has seen.
- **Yjs_Update**: An opaque binary Yjs update. The Sync_Server treats updates as opaque at the value level.
- **Sync_Status**: Exactly one of: synced, pending (with count), syncing, offline, error.
- **Airplane_Mode**: A switch in Core that, while enabled, guarantees zero network requests.
- **Space**: A shared collaboration unit identified by a base32 code of at least 10 characters. Joining is local only: the code and display name are stored on the device; no server join step is required.
- **Merged_Flag**: A record marker set when concurrent edits to the same field were resolved by the CRDT, indicating a conflict was merged.
- **PBT**: Property-based testing with fast-check, in files named `*.prop.test.ts`.

## Requirements

### Requirement 1: Schema Definition

**User Story:** As a developer, I want to describe my data in one schema file, so that records are validated without hand-written validation code.

#### Acceptance Criteria

1. THE Core SHALL accept a schema file that defines collections, each with a name and a list of fields.
2. THE Core SHALL accept, for each field, a type restricted to the set text, longtext, number, select, multiselect, boolean, date, geo, photo, plus a label, a required flag, and, for select and multiselect fields, an options list.
3. WHEN a schema is invalid, THE Core SHALL fail at startup with an error message that names the invalid collection, field, or constraint.
4. WHEN a record is created or updated, THE Local_Store SHALL validate the record against its collection schema before persisting.
5. WHEN a record fails schema validation, THE Local_Store SHALL reject the write and return a descriptive error naming the failing field and the violated constraint.
6. WHEN a select field value is not among its options, THE Local_Store SHALL reject the record.
7. WHEN a multiselect field value contains any entry not among its options, THE Local_Store SHALL reject the record.
8. WHEN a required field is missing or empty at creation, THE Local_Store SHALL reject the record.
9. WHEN a boolean field value is not a boolean, THE Local_Store SHALL reject the record.
10. WHEN a number field value is not a finite number, THE Local_Store SHALL reject the record.
11. WHEN a date field value is not a valid date, THE Local_Store SHALL reject the record.
12. WHEN a geo field value is present, THE Local_Store SHALL reject the record if the latitude is not a finite number in the range −90 to 90 or the longitude is not a finite number in the range −180 to 180.
13. WHEN a photo field value is present, THE Local_Store SHALL reject the record if the value is not a JPEG data URL or if the encoded image data exceeds 150 KB.
14. THE PBT_Suite SHALL verify, for generated schemas and records, that the Local_Store accepts a record exactly when the record matches its schema (Requirement: Validation-acceptance property).

### Requirement 2: Local-First Store

**User Story:** As a responder, I want to create, update, and delete records instantly even with no network, so that my work is never blocked by connectivity.

#### Acceptance Criteria

1. THE Local_Store SHALL persist records as data in a Yjs document.
2. THE Local_Store SHALL persist the Yjs document to IndexedDB via y-indexeddb on every change.
3. THE Local_Store SHALL persist every create, update, and delete locally before returning, without any network access.
4. WHEN the network is unavailable, THE Local_Store SHALL complete create, update, and delete actions fully.
5. WHEN a record is deleted, THE Local_Store SHALL write a tombstone and SHALL retain the record's data and history.
6. THE Local_Store SHALL assign every record the fields id, createdAt, createdBy, updatedAt, updatedBy, plus its schema-defined fields.
7. WHEN a record is updated, THE Local_Store SHALL set updatedAt to the current time and updatedBy to the current display name.
8. WHEN a record is created, THE Local_Store SHALL set createdAt and createdBy.
9. THE Local_Store SHALL generate record ids that are unique across replicas.

### Requirement 3: Edit History

**User Story:** As a responder, I want every field change logged with who, when, old and new value, so that no edit is ever silently lost.

#### Acceptance Criteria

1. WHEN a field of a record changes, THE History_Log SHALL append one History_Entry containing field, old value, new value, who, and when.
2. THE History_Log SHALL preserve History_Entries for tombstoned records.
3. WHEN two devices concurrently change the same field of one record, THE Local_Store SHALL resolve to a single winning value on every device.
4. WHEN a concurrent same-field edit is resolved, THE Local_Store SHALL set the Merged_Flag on the record on every device.
5. WHEN a concurrent same-field edit is resolved, THE History_Log SHALL retain the losing value as a History_Entry on every device.
6. WHEN a user restores a History_Entry, THE Local_Store SHALL apply the restored value as a new edit, logged as a new History_Entry, rather than mutating the old entry.
7. THE PBT_Suite SHALL verify that every edit made on any device appears in the merged history (No-lost-edits property).
8. THE PBT_Suite SHALL verify that concurrent edits to different fields of one record both survive (Concurrent-different-fields property).
9. THE PBT_Suite SHALL verify that concurrent edits to the same field pick the same winner on all replicas and set the Merged_Flag (Concurrent-same-field property).

### Requirement 4: Sync

**User Story:** As a user, I want my local edits synced in the background and other devices' edits pulled in, so that all devices converge without losing edits.

#### Acceptance Criteria

1. WHEN THE Sync_Server receives a POST /api/sync/:space with a body of Yjs updates, THE Sync_Server SHALL append the updates to Postgres storage for that space.
2. THE Sync_Server SHALL respond with only the Yjs updates the client's state vector shows it is missing, computed with encodeStateVectorFromUpdate and diffUpdate over merged stored updates.
3. THE Sync_Server SHALL treat Yjs updates as opaque at the value level and SHALL NOT read, interpret, or modify record contents.
4. THE Sync_Server SHALL use only mergeUpdates, diffUpdate, and encodeStateVectorFromUpdate from Yjs binary utilities.
5. THE Sync_Server SHALL be stateless: any instance SHALL serve any request for any space.
6. WHEN local changes exist and the device is online, THE Sync_Client SHALL push pending changes within 5 seconds.
7. THE Sync_Client SHALL pull remote updates every 15 seconds and on window focus.
8. WHEN a sync request fails, THE Sync_Client SHALL retry with exponential backoff capped at 60 seconds.
9. WHEN a sync request fails, THE Sync_Client SHALL not throw into the UI; errors SHALL be captured and reflected in Sync_Status.
10. WHEN the Sync_Server receives updates for a space, THE Sync_Server SHALL store them append-only, without compacting away any update before it has been merged.
11. THE PBT_Suite SHALL verify that replicas exchanging all updates end with identical data whatever order the updates arrive in (Convergence property).
12. THE PBT_Suite SHALL verify that applying the same Yjs update twice equals applying it once (Idempotence property).
13. THE PBT_Suite SHALL verify that pushing updates through the sync endpoint in any order, with duplicates, yields the same merged result as merging the updates directly (Server round-trip property).
14. THE PBT_Suite SHALL verify that after a successful sync cycle with no new local writes, pendingCount is 0 and Sync_Status is synced (Pending-accounting property).

### Requirement 5: Sync Status

**User Story:** As a responder, I want a truthful indicator of sync state, so that I always know whether my edits are saved and synced.

#### Acceptance Criteria

1. THE Sync_Client SHALL expose exactly one Sync_Status at any time: synced, pending (with count), syncing, offline, or error.
2. WHEN local changes exist that have not been pushed, THE Sync_Client SHALL report pending with the count of unsynced changes.
3. WHILE a push or pull is in flight, THE Sync_Client SHALL report syncing.
4. WHEN a sync attempt receives no response or navigator.onLine is false, THE Sync_Client SHALL transition to offline and SHALL continue retrying with exponential backoff.
5. WHEN a sync attempt receives an HTTP 4xx or 5xx response, THE Sync_Client SHALL transition to error and SHALL make the error reason available to the caller.
6. THE Sync_Client SHALL report synced only when no unsynced local changes exist.
7. THE Sync_Client SHALL expose an Airplane_Mode switch.
8. WHILE Airplane_Mode is enabled, THE Sync_Client SHALL make zero network requests.
9. WHEN Airplane_Mode is disabled, THE Sync_Client SHALL resume syncing within 5 seconds.
10. WHILE Airplane_Mode is enabled, THE Local_Store SHALL continue to complete all user actions fully offline.

### Requirement 6: Spaces

**User Story:** As a volunteer, I want to join a shared space with just a code and a display name, so that my team can sync without creating accounts.

#### Acceptance Criteria

1. THE Space_Manager SHALL let a developer define a space by generating a cryptographically random base32 code of at least 10 characters.
2. THE Space_Manager SHALL let a user join a space by entering a base32 code of at least 10 characters and a display name, storing both on the device only, with no server round-trip.
3. THE Space_Manager SHALL require no account, login, or password.
4. THE Space_Manager SHALL store the space code and display name in local storage so that the space is available on relaunch without re-entry.
5. THE Sync_Client SHALL scope all sync traffic for a space to POST /api/sync/:space, where :space is the space code.
6. WHEN the Sync_Server receives a POST /api/sync/:space where :space is shorter than 10 characters or contains characters outside the base32 alphabet, THE Sync_Server SHALL respond with HTTP 400.
7. WHEN the Sync_Server receives a POST /api/sync/:space where :space is a valid base32 code of at least 10 characters, THE Sync_Server SHALL process the request normally.

### Requirement 7: Testing and Data Hygiene

**User Story:** As a maintainer, I want merge and persistence behavior proven by property-based tests and fictional fixtures, so that the core is trustworthy and contains no real user data.

#### Acceptance Criteria

1. THE Core SHALL ship Vitest tests colocated with the code they test, named `*.test.ts`.
2. THE Core SHALL ship property-based tests named `*.prop.test.ts` using fast-check.
3. THE PBT_Suite SHALL cover, at minimum, the properties named in Requirements 1, 3, and 4: validation-acceptance, no-lost-edits, concurrent-different-fields, concurrent-same-field, convergence, idempotence, server round-trip, and pending-accounting.
4. THE Core SHALL include all fixtures and generators with clearly fictional data, using no real names, locations, or identifiers.
5. THE PBT_Suite SHALL verify round-trip persistence: a Yjs document saved to and reloaded from IndexedDB equals the in-memory document (Persistence round-trip property).
6. NOTE: Persistence round-trip tests run in Node using fake-indexeddb as a drop-in IndexedDB substitute.
7. THE Core SHALL compile under TypeScript strict mode with no `any` at trust boundaries without a justifying comment.
