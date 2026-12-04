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
