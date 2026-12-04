# Bugfix Requirements Document

## Introduction

The user reports that "the main offline is not working": saving or editing a record fails while the device is offline, in both Shelter Check-in (`apps/shelter`) and Field Survey (`apps/survey`). Because both apps fail, the cause is expected in shared code (`packages/core` or `packages/ui`).

Two facts are not yet known: what the user sees (an error, nothing happening, or data missing after reload), and how the device goes offline (the in-app airplane toggle, or the browser/OS network switched off). Both offline paths are in scope. Where the symptom is unconfirmed, the clauses below describe the observable failure by outcome and are narrowed once the exploration test (task 1) shows which outcome occurs.

The existing jsdom tests pass because they run against a stubbed `fetch`, an in-memory `fake-indexeddb`, no service worker and no real page reload. The defect is therefore expected to appear only in a real browser.

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN a user creates a record (guest check-in or observation) while the device is offline, by airplane toggle or by browser/OS network loss, THEN the system fails to complete the save: the record does not appear in the list, or is missing after reload, or the form gives no visible result.

1.2 WHEN a user edits an existing record while the device is offline, by airplane toggle or by browser/OS network loss, THEN the system fails to complete the save: the edit is not shown, or is missing after reload, or the form gives no visible result.

1.3 WHEN a local write throws, or the on-device store cannot be opened, THEN the system shows no error to the user: the form does nothing, or the app stays on "Opening local data…" indefinitely.

1.4 WHEN the browser reports online but the sync server cannot be reached (a request that hangs instead of failing), THEN the system keeps one request in flight with no timeout, so retries stop and the sync indicator stays on "syncing" instead of reflecting the real state.

1.5 WHEN the app is opened or reloaded while offline (including under the dev server), THEN the system fails to load the app, so no create or edit can be started.

### Expected Behavior (Correct)

2.1 WHEN a user creates a record while the device is offline, by airplane toggle or by browser/OS network loss, THEN the system SHALL save it on the device before anything else happens, show it in the list at once, keep it after reload (also offline), and show it as pending with a count.

2.2 WHEN a user edits an existing record while the device is offline, by airplane toggle or by browser/OS network loss, THEN the system SHALL save the edit on the device before anything else happens, show it at once, keep it after reload (also offline), and record it in the history.

2.3 WHEN a local write throws, or the on-device store cannot be opened, THEN the system SHALL tell the user in plain language that the data was not saved or cannot be opened, and SHALL NOT report success.

2.4 WHEN the browser reports online but a sync request does not complete within a bounded time, THEN the system SHALL abandon that request, show `offline` or `error` rather than `syncing` or `synced`, and retry with backoff, without blocking any user action.

2.5 WHEN the app is opened or reloaded while offline after it has been loaded once, THEN the system SHALL load the app from the device and allow create and edit to complete.

### Unchanged Behavior (Regression Prevention)

3.1 WHEN the device is online and the sync server is reachable THEN the system SHALL CONTINUE TO push local changes, pull remote changes, and show `synced` only when no local change is unsynced.

3.2 WHEN edits from two devices are merged THEN the system SHALL CONTINUE TO converge without losing any edit, with the same history and merged-field results.

3.3 WHEN airplane mode is on THEN the system SHALL CONTINUE TO send no network request, and local reads and writes SHALL CONTINUE TO work.

3.4 WHEN a record is saved with invalid values THEN the system SHALL CONTINUE TO show the per-field error and persist nothing.

3.5 WHEN the sync indicator is shown THEN the system SHALL CONTINUE TO use only the states synced, pending (with count), syncing, offline and error.

3.6 WHEN a space is created or joined THEN the system SHALL CONTINUE TO do so on the device with no network access.

3.7 WHEN the sync server is a stateless relay THEN the server SHALL CONTINUE TO treat Yjs updates as opaque and the dependency direction apps → ui → core SHALL CONTINUE TO hold.
