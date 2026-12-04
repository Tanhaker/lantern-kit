# Offline Save Fix Bugfix Design

## Overview

Saving or editing fails while offline in both apps. Reading the code, the write path is local by design: `SchemaForm.submit` calls `LocalStore.create/update` synchronously, and `SyncClient` runs in the background and folds failures into `status`. No save path awaits the network, and creating or joining a space uses only `localStorage`. So a single root cause cannot be pinned by reading alone, and none of the candidate causes below has been observed in a browser yet.

The fix therefore proceeds in two steps. First, a real-browser exploration test (Playwright, Chromium) reproduces create and edit offline against the built PWA and the dev server, and records which outcome occurs (item missing, lost on reload, error swallowed, app does not load). Second, only the candidate(s) confirmed by that test are fixed, each with a property-based test where merge or persistence is touched.

## Glossary

- **Bug_Condition (C)**: A create or edit in either app, in a real browser, while offline by any path, where the record is not durably saved and visibly confirmed, or where the failure is silent.
- **Property (P)**: The record is persisted on the device first, shown at once, survives reload offline, and the sync indicator tells the truth.
- **Preservation**: Online sync, merge convergence, airplane-mode silence, validation errors, status vocabulary, on-device spaces.
- **Offline path A (airplane)**: the in-app `OfflineToggle`; `SyncClient.setAirplaneMode(true)`; `gatedFetch` rejects with `AirplaneModeError`.
- **Offline path B (network)**: browser/OS offline; `navigator.onLine === false` and `window` `offline` event; `fetch` rejects with `TypeError`.
- **Offline path C (unreachable)**: `navigator.onLine === true` but the server does not answer; `fetch` hangs. Not in the user's report, found during code reading.
- **LocalStore** (`packages/core/src/store.ts`): owns the `Y.Doc` and `y-indexeddb` persistence.
- **SyncClient** (`packages/core/src/sync-client.ts`): background push/pull, status, backoff.
- **LanternProvider** (`packages/ui/src/provider.tsx`): opens `LocalStore`, awaits `store.ready()`, then renders the app.
- **SchemaForm** (`packages/ui/src/SchemaForm.tsx`): form that calls `store.create/update`.

## Bug Details

### Bug Condition

The bug manifests in a real browser when a user saves a record while offline. The save either does not take effect, is not durable, or fails without telling the user.

**Formal Specification:**
```
FUNCTION isBugCondition(input)
  INPUT: input of type SaveAttempt
         { app: 'shelter' | 'survey',
           op: 'create' | 'edit',
           offlinePath: 'airplane' | 'network' | 'unreachable',
           runtime: 'real-browser' | 'jsdom',
           build: 'dev' | 'preview' | 'prod',
           values: fictional record values }
  OUTPUT: boolean

  RETURN input.runtime = 'real-browser'
         AND input.offlinePath IN ['airplane', 'network', 'unreachable']
         AND ( NOT visibleInListImmediately(input)
               OR NOT presentInIndexedDbAfterSave(input)
               OR NOT presentAfterOfflineReload(input)
               OR writeFailedWithoutUserMessage(input)
               OR syncStatusDishonest(input) )
END FUNCTION
```

### Examples

- Shelter, create, airplane on: guest "Moira Boglarka" saved. Expected: appears in list as pending(1). Actual: unconfirmed.
- Survey, edit, browser offline: observation edited. Expected: edit visible, one new history entry, survives reload. Actual: unconfirmed.
- Either app opened offline under `vite` dev: Expected: loads from device. Likely actual: browser offline page, because dev has no service worker.
- Wi-Fi up, no upstream (online=true, request hangs): save works, but the indicator stays "syncing" and retries stop.
- Edge case, invalid values offline: per-field error, nothing persisted (unchanged).

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**
- Online push/pull and `synced` only when nothing is unsynced
- Concurrent edits from two devices converge with no lost edit
- Airplane mode sends zero requests
- Validation errors per field; nothing persisted on rejection
- Status states limited to synced, pending(count), syncing, offline, error
- Spaces are created and joined on the device only

**Scope:**
All inputs where the bug condition does not hold are unaffected: online saves, jsdom unit tests, merge and history logic, server behavior.

## Hypothesized Root Cause

No single cause is confirmed. Candidates, in order of how much evidence the code gives:

1. **H1. App shell does not load offline under dev (matches 1.5).**
   - Evidence: `apps/*/vite.config.ts` use `VitePWA(pwaOptions)` with no `devOptions.enabled`, so `npm run dev` has no service worker. Only `vite build` produces `sw.js` (present in `apps/shelter/dist/sw.js`, precaching the JS/CSS/HTML).
   - Reload while offline under dev fails. The first visit must also be online to install the service worker.
2. **H2. Silent failure of a local write or open (matches 1.3).**
   - Evidence: `SchemaForm.submit` has no `try/catch` around `store.create/update`, so any throw is swallowed by React's event handler and the user sees nothing. `records.ts` uses `crypto.randomUUID()`, which is undefined on plain `http://` non-localhost (for example a phone on a LAN address); this affects create but not edit.
   - Evidence: `LanternProvider` awaits `store.ready()`, which awaits `y-indexeddb`'s `whenSynced`. That promise never settles if `indexedDB.open` rejects or is blocked, so the app stays on "Opening local data…" with no timeout.
3. **H3. Hung request on a "connected but unreachable" network (matches 1.4).**
   - Evidence: `SyncClient.cycle` sets `inFlight = true` and awaits `fetchGated` with no timeout or abort. While it hangs, `cycle` returns early for focus, online, pull and retry triggers. `navigator.onLine` stays true, so the `isOnline()` guard does not help.
   - Saves still work (existing `check-in-flow.test.tsx` shows this), so this explains a dishonest indicator rather than a lost save.
4. **H4. Pending count hidden while offline (honesty gap).**
   - Evidence: in `status.ts`, `LOCAL_CHANGE` returns the current state when it is `offline`, `error` or `syncing`, so the user sees "Offline" after a save with no sign that the edit is queued. The user may read this as "not saved". It is a candidate for the "nothing happening" symptom.
5. **H5. Service worker or Workbox interference (mostly refuted).**
   - Evidence against: `workbox.navigateFallbackDenylist` excludes `/api/`, Workbox only routes GET, and `sync` uses POST. `sw.js` calls `skipWaiting` and `clientsClaim`. Still to be checked in a real browser: a stale `sw.js` after rebuild.
6. **H6. Space creation needs the server (refuted).**
   - Evidence: `SpaceManager.join/generateCode` use `localStorage` and `crypto.getRandomValues` only; `JoinSpace` makes no request.

Also checked and not a cause: no save path awaits a network call; `SyncClient` listeners are wrapped in `try/catch`, so `onTransaction` errors do not reach the form; `y-indexeddb` writes each update synchronously once `db` is open, and the provider only renders the app after `ready()`.

### Why the existing tests miss it

- **No real browser APIs**: jsdom has no service worker, no Workbox, no `navigator.onLine` changes and no `offline` events (`onLine` stays true), so path B is never exercised.
- **Stubbed network**: tests stub `fetch` to reject at once or never resolve. Real offline timing, and a request that hangs while `onLine` is true, are not reproduced end to end.
- **Fake IndexedDB**: `fake-indexeddb` is in-memory, and tests "relaunch" with the same factory instance. Real durability across a page reload, blocked opens and storage errors are not tested.
- **No offline reload**: tests never load the built app, so the dev-versus-preview difference and service-worker precaching are never covered.
- **Test environment hides insecure-context limits**: Node and jsdom provide `crypto.randomUUID`; a plain-HTTP browser page does not.
- **The existing `tests/e2e` is Node-only**: it runs the real HTTP server but uses `fake-indexeddb` and Node `fetch`.

## Correctness Properties

Property 1: Bug Condition - Offline save is durable, visible and honest

_For any_ save attempt where the bug condition holds (isBugCondition returns true), the fixed system SHALL persist the record to IndexedDB before reporting success, show it in the UI at once, keep it after a reload while still offline, show it as pending with a count, and show an in-app message when the write or open fails.

**Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5**

Property 2: Preservation - Online sync, merge, airplane silence and validation

_For any_ input where the bug condition does NOT hold (isBugCondition returns false), the fixed system SHALL produce the same result as the original system, preserving online sync, convergence with no lost edit, zero requests under airplane mode, per-field validation, the five-state status vocabulary, on-device spaces, and the server's opaque handling of Yjs updates.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7**

## Fix Implementation

### Changes Required

Assuming the exploration test confirms the candidate; each item is applied only if confirmed.

**File**: `tests/e2e` (new Playwright browser test, task 1)

**Specific Changes**:
1. **Exploration harness**: add `@playwright/test` as a root devDependency (justified: a real browser is the only way to exercise service worker, real IndexedDB and real offline). Config `tests/e2e/playwright.config.ts`; spec `tests/e2e/browser/offline-save.spec.ts`. Named `*.spec.ts` so the root `vitest` run (`**/*.test.ts`) does not pick it up. Servers: `vite preview` on built `dist` (service worker active) and `vite` dev, with no sync server running.

**File**: `apps/shelter/pwa-manifest.ts`, `apps/survey/pwa-manifest.ts` and the two `vite.config.ts` (H1)
2. **Dev offline shell**: set `devOptions.enabled` for the PWA plugin, or document that offline checks use `npm run build && npm run preview`. Both apps stay identical in shape.

**File**: `packages/ui/src/SchemaForm.tsx` (H2)
3. **Never silent**: wrap `store.create/update` in `try/catch`; on a throw set `formError` to a plain-language message and do not call `onSaved`.

**File**: `packages/ui/src/provider.tsx`, `packages/core/src/store.ts` (H2)
4. **Open failure and timeout**: make `LocalStore.ready()` reject when the IndexedDB open rejects, and surface "Could not open local data" through the existing `ready-error` state; add a bounded wait so the app does not sit on "Opening local data…" forever.

**File**: `packages/core/src/records.ts` (H2, only if the insecure-context case is confirmed)
5. **Id generation without `randomUUID`**: fall back to `crypto.getRandomValues` for a v4 id when `randomUUID` is missing. Touches persistence, so it needs a property-based test (ids unique and well-formed).

**File**: `packages/core/src/sync-client.ts` (H3)
6. **Request timeout**: bound every request inside `cycle` with an injectable timeout (`AbortController` or a timer race through `gatedFetch`); on timeout set `offline`, clear `inFlight`, and call `scheduleRetry`. Pending accounting must not change on timeout.

**File**: `packages/core/src/status.ts`, `packages/ui/src/status-label.ts` (H4)
7. **Show queued edits while offline**: keep the state names unchanged, but make the offline label include the pending count (for example "Offline, 2 changes saved on this device"). Never show `synced` while `pendingCount > 0`.

## Testing Strategy

### Validation Approach

First surface counterexamples on unfixed code in a real browser, then fix only what is confirmed, then re-run the same test and the preservation tests.

### Exploratory Bug Condition Checking

**Goal**: Surface counterexamples that demonstrate the bug BEFORE implementing the fix. Confirm or refute the hypotheses; if all are refuted, re-hypothesize.

**Test Plan**: Playwright (Chromium) against the built apps via `vite preview` and against `vite` dev. No sync server is started. For each app, create a record and edit one, under each offline path: (A) click the airplane toggle; (B) `context.setOffline(true)`; (C) `page.route('**/api/**', () => new Promise(() => {}))` while online. After each save, assert list/detail shows it, read IndexedDB (`lantern-<space>`) from the page, reload while offline, and assert it is still there. Collect `pageerror`, console errors and the sync indicator text. Use fictional data only (for example guest "Moira Boglarka").

**Test Cases**:
1. **Shelter create, airplane**: record visible, in IndexedDB, survives reload (will show result on unfixed code)
2. **Shelter edit, network offline**: edit visible, one history entry, survives reload
3. **Survey create and edit, network offline**: same assertions
4. **Offline reload, dev vs preview**: app loads from device (expected to fail under dev if H1 holds)
5. **Unreachable (hung request)**: save works; indicator leaves `syncing` within the timeout (expected to fail if H3 holds)
6. **Plain-HTTP origin (non-localhost)**: create works (fails if H2's `randomUUID` case holds)
7. **Indicator after save offline**: shows that a change is queued (fails if H4 holds)

**Expected Counterexamples**:
- Offline reload under dev shows the browser offline page (H1).
- Create throws `crypto.randomUUID is not a function` with no message in the form (H2).
- Indicator reads "syncing" for longer than the timeout with a hung request (H3).
- Possible causes: no dev service worker, uncaught write error, no request timeout, status hides count.

### Fix Checking

**Goal**: Verify that for all inputs where the bug condition holds, the fixed system behaves as expected.

**Pseudocode:**
```
FOR ALL input WHERE isBugCondition(input) DO
  result := saveFlow_fixed(input)
  ASSERT expectedBehavior(result)
END FOR

FUNCTION expectedBehavior(result)
  RETURN result.visibleInListImmediately
         AND result.presentInIndexedDbAfterSave
         AND result.presentAfterOfflineReload
         AND (result.writeFailed IMPLIES result.userMessageShown)
         AND NOT result.statusShowsSyncedWhilePending
         AND result.requestsSentWhileAirplane = 0
END FUNCTION
```

### Preservation Checking

**Goal**: Verify that for all inputs where the bug condition does NOT hold, the fixed system produces the same result as the original.

**Pseudocode:**
```
FOR ALL input WHERE NOT isBugCondition(input) DO
  ASSERT original(input) = fixed(input)
END FOR
```

**Testing Approach**: Property-based testing, because it covers many generated edit sequences and sync interleavings that hand-written cases would miss.

**Test Plan**: Observe on unfixed code: existing `*.prop.test.ts` results for convergence, no lost edits, and idempotent merge; the status machine for random event sequences; airplane mode sending zero requests.

**Test Cases**:
1. **Convergence and no lost edit**: existing `sync.prop.test.ts`, `store.prop.test.ts`, `history.prop.test.ts` stay green
2. **Status honesty**: for random event sequences, `synced` never appears while `pendingCount > 0`
3. **Airplane silence**: for random actions with airplane on, the fetch stub is never called
4. **Validation**: invalid values never persist

### Unit Tests

- `SchemaForm` shows an error and does not call `onSaved` when `store.create` throws
- `LocalStore.ready()` rejects when the IndexedDB open rejects
- `SyncClient` times out a hung request, sets `offline`, and schedules a retry
- Offline status label includes the pending count

### Property-Based Tests

- Hung-request timeout: for random push/pull/timeout interleavings, pending count never drops without a successful response (`sync-client.timeout.prop.test.ts`)
- Id generation: generated ids are unique and v4-shaped with and without `randomUUID` (`records.id.prop.test.ts`)
- Status vocabulary and honesty for random event sequences (extend `status` tests as `status.prop.test.ts`)

### Integration Tests

- Playwright: both apps, create and edit, three offline paths, reload offline (task 1 test, re-run after the fix)
- Playwright: reconnect after offline saves; record syncs with no lost edit (preservation, with the local sync server running)
