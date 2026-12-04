# Findings: bug condition exploration (task 1)

Test: `tests/e2e/browser/offline-save.spec.ts`, config `tests/e2e/playwright.config.ts`, run with `npm run test:e2e:browser`.
Browser: Playwright Chromium (headless). Servers: `vite build` + `vite preview` for each app (ports 4601/4602, service worker active) and `vite` dev (4611/4612). No sync server; `/api` fails fast through the Vite proxy. Data is fictional (fast-check draws from fixed fictional lists, seed 20240131).

Property 1 does NOT hold on unfixed code: 7 of 21 tests fail on every run, plus the hung-request symptom seen in the first run (see "Caveat" below).

## Result matrix

| Scenario | Result | Symptom |
|---|---|---|
| shelter/survey × create × airplane | pass | saved, visible at once, in IndexedDB, survives offline reload, indicator "Offline/pending, 1 change waiting" |
| shelter/survey × create × `context.setOffline` | pass | same |
| shelter/survey × edit × airplane | pass | edit visible in history, in IndexedDB, survives offline reload |
| shelter/survey × edit × `context.setOffline` | pass | same |
| shelter/survey × create/edit × hung `/api` (online) | **fail in run 1**, pass later | indicator stayed `syncing` ("Syncing, 1 change waiting") for over 20 s. Save itself worked. |
| shelter/survey × reload offline, **preview** | pass | loads from service worker precache |
| shelter/survey × reload offline, **dev** | **fail** | `page.reload: net::ERR_INTERNET_DISCONNECTED` (browser offline page) |
| shelter/survey × create with `crypto.randomUUID` unavailable | **fail** | no form message (no `role=alert`), pageerror `crypto.randomUUID is not a function` |
| shelter/survey × IndexedDB open fails | **fail** | app stays on "Opening local data…" after 8 s, no alert |
| shelter × create on `http://<LAN IPv4>:4601` (non-secure origin) | **fail** | record never appears; pageerror `crypto.randomUUID is not a function` |

Online/offline save, persistence and reload all work for every create and edit across the three offline paths. No `pageerror` occurred in those scenarios, and the indicator never showed `synced`.

## Counterexamples mapped to candidate causes

- **H1 confirmed (Req 1.5).** Dev server, both apps: after one online load, reload with the network offline fails with `net::ERR_INTERNET_DISCONNECTED`. Preview (service worker) reloads fine. No console output because no page loads.
- **H2 confirmed (Req 1.3), both variants.**
  - Write throws: removing `crypto.randomUUID` (as on a non-secure origin) makes Save do nothing visible. `SchemaForm.submit` has no try/catch, so the error reaches `window` as pageerror `crypto.randomUUID is not a function`; no `role=alert`, nothing persisted.
  - Real non-secure origin (`http://<LAN IPv4>:4601`, `isSecureContext === false`): same pageerror, the record is not created. The browser was served over the machine's LAN address, so this is reproduced for real, not simulated. This also means a phone on a LAN address cannot create records at all, with or without a network.
  - Store cannot open: a rejected `indexedDB.open('lantern-…')` leaves "Opening local data…" indefinitely with no message (`whenSynced` never settles).
- **H3 confirmed in run 1 (Req 1.4), with a caveat.** With the browser online and `**/api/**` hung, all four hung scenarios stayed in `syncing` past 20 s (one request in flight, no timeout). Saves still worked. During the later runs `packages/core/src/sync-client.ts` was modified in the working tree by something other than this task (uncommitted; adds `REQUEST_TIMEOUT_MS = 12_000` and a request timeout; file time 01:10, after the first full run). Against that code a probe showed `syncing` for about 11 s, then `offline`, then a retry, and the four hung scenarios passed. So H3 was real on the code as committed at the start of this task, and is already addressed by that uncommitted change. Re-check against a clean checkout before fixing.
- **H4 refuted as a missing count.** After an offline save the indicator reads "Offline, 1 change waiting" (state `offline`, never `synced`), so the queued change is visible. Only the state name hides "pending"; the text carries the count. The check `\b\d+ changes?\b` passed in every scenario.
- **H5 (service worker interference): not observed.** Preview with the service worker active showed no save or reload problem.
- **H6: refuted.** Creating a space made no request and worked in every run.

## Conclusion

The user's "can't save offline" report is not reproduced for ordinary secure origins (localhost / 127.0.0.1) with the built app. What reproduces is: (a) creates fail silently on any non-secure origin, because `crypto.randomUUID` is missing (H2); (b) offline reload fails under `vite` dev (H1); (c) store-open failure and write exceptions give no message (H2); (d) hung requests held `syncing` (H3, run 1). The most likely explanation of the report is (a) or (b).

## Notes and limits

- The airplane path keeps airplane mode as app state, so for the offline reload step the test also cuts the network with `context.setOffline(true)`. Whether airplane mode survives a reload was not asserted.
- Edit scenarios were first run with a test bug (they looked for the list row after reload while the route stays on the detail page). That was fixed; the failures listed above are not from that bug.
- Chromium treats `http://127.0.0.1` as secure; the non-secure case needs the LAN address. The LAN test skips itself when the machine has no non-loopback IPv4.
- Playwright output goes to `test-results/` (added to `.gitignore`).

## Task 3.1: what was fixed and what was left out

Fixed:
- **H1 (offline reload under dev): documented, not coded.** The PWA dev service worker (`devOptions.enabled`) only precaches `dev-dist` files; the Vite dev modules (`/src/*.tsx`, `/@vite/*`, `/node_modules/.vite/*`) are not precached, so it cannot reliably reload the app offline. Chosen: both app READMEs (`apps/shelter/README.md`, `apps/survey/README.md`) now say offline checks use `build` + `preview`. The task 1 "reload offline under dev" scenario will therefore still fail by design; it should be retargeted to preview or dropped in task 3.2.
- **H2a (`crypto.randomUUID` missing on non-secure origins):** `newRecordId()` in `packages/core/src/records.ts` falls back to a `crypto.getRandomValues` v4 UUID. Test: `records.id.prop.test.ts`.
- **H2b (silent write failure):** `SchemaForm.tsx` wraps `store.create/update` in try/catch, shows a plain-language `role=alert` message, keeps the entered values and does not call `onSaved`. Test added to `SchemaForm.test.tsx`.
- **H2c (store open failure / hang):** `LocalStore.ready()` (`packages/core/src/store.ts`) now rejects when the IndexedDB open rejects (it races `whenSynced` against the open promise). `LanternProvider` (`packages/ui/src/provider.tsx`) bounds the wait with `openTimeoutMs` (default `OPEN_TIMEOUT_MS` = 10 s) and shows "Could not open local data: …" via the existing `ready-error` state. Tests: `store.open-failure.test.ts`, `provider.test.tsx`.
- **H3 (hung request):** the user's uncommitted 12 s `REQUEST_TIMEOUT_MS` change in `sync-client.ts` was kept unchanged. It was already injectable (`requestTimeoutMs`, `timers`). Added `sync-client.timeout.prop.test.ts`: a hung request leaves `syncing`, goes to `offline`, clears `inFlight`, schedules a retry, and loses no pending change.

Left out:
- **H4: refuted, status labels unchanged.** The offline label already carries the pending count ("Offline, 1 change waiting"), so no change to `status.ts` or `status-label.ts`.
- **H5, H6:** not observed, nothing to fix.

Note: `y-indexeddb` chains internal `.then` calls on the failed open promise, so a failing open also logs an unhandled rejection in the browser console. It cannot be handled from outside the library; the user-visible behavior is the message above.

Verification: `npm test` (84 files passed, 517 tests) and `npm run typecheck` pass. The Playwright exploration test was not re-run (task 3.2).

## Task 3.2 results

Re-ran the same suite with `npm run test:e2e:browser` (no test or source changes). Previews were rebuilt before the run (dist newer than the task 3.1 sources; the built shelter bundle contains "Could not open local data"). Result: **17 passed, 6 failed** (23 tests including the 2 preservation cases from task 2, both pass).

| Scenario | Result |
|---|---|
| shelter/survey × create/edit × airplane | pass |
| shelter/survey × create/edit × `context.setOffline` | pass |
| shelter/survey × create/edit × hung `/api` (H3) | pass (the 12 s request timeout works) |
| shelter/survey × reload offline, preview | pass |
| shelter/survey × reload offline, **dev** (H1) | **fail (expected, documented)** |
| shelter/survey × create with `crypto.randomUUID` unavailable (H2) | **fail** |
| shelter/survey × IndexedDB open fails (H2) | **fail** |
| shelter × create on LAN `http://<IPv4>:4601` (non-secure origin) | pass (id fallback works; the record is created, no pageerror) |
| Preservation: online sync; two-device offline convergence | pass |

### Failure output

- **Dev reload (both apps), known exception for H1:** `Error: page.reload: net::ERR_INTERNET_DISCONNECTED`. Not fixed in code by design; the READMEs direct offline checks to build + preview. The scenario should be retargeted to preview or dropped (a spec decision; the test was not edited).
- **`crypto.randomUUID` unavailable (both apps):** `expect(getByRole('alert')).toBeVisible()` failed, "element(s) not found" after 5 s. No pageerror was recorded (the second soft assertion did not fail). The cause is the test premise, not a bug: the H2a fix (`newRecordId()` falls back to `crypto.getRandomValues`) means Save no longer throws, so the record is saved and no error message is shown. The test asserts a message for a write that now succeeds. It needs a different way to force a write exception (decision for the spec owner; the real non-secure-origin test above confirms the user outcome is fixed).
- **IndexedDB open fails (both apps):** `app is not stuck on "Opening local data…"`: expected false, received true after the 8 s wait. The second assertion (`role=alert` visible) is the one that decides whether the message appears; it did not appear before the 5 s expect timeout ended, and the run reported only the "stuck" soft failure as the first assertion error. Likely cause for the timing: the provider's `OPEN_TIMEOUT_MS` is 10 s, longer than the test's 8 s wait, and `LocalStore.ready()` did not reject early against the test's stubbed `IDBFactory.open` (a fake `EventTarget` request). I did not verify which of the two applies, because that needs a probe or a test change, both out of scope here. The test does not log pageerrors in this scenario, so the unhandled rejection from y-indexeddb you asked about was not captured; whether it appears is unknown from this run. The user-visible "Could not open local data" message was not seen within 8 s.

### Status

Property 1 now holds for H3 (hung request) and the non-secure-origin create (H2a). It does not yet hold for: dev reload (H1, documented exception), the randomUUID test (test premise outdated), and IndexedDB open failure (H2c, message not shown within 8 s). Follow-up needed before task 4: decide the test changes for the first two, and investigate H2c (check whether `ready()` rejects with the stubbed open, and the 10 s vs 8 s timing).
