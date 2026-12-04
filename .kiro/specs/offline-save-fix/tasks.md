# Implementation Plan

- [x] 1. Write bug condition exploration test (real browser)
  - **Property 1: Bug Condition** - Offline save is durable, visible and honest
  - **CRITICAL**: This test MUST FAIL on unfixed code for at least one scenario. Failure confirms the bug and shows which candidate cause (H1-H4) is real.
  - **DO NOT attempt to fix the test or the code when it fails**
  - **NOTE**: The test encodes the expected behavior and validates the fix when it passes after implementation
  - **GOAL**: Reproduce the failure in a real browser. The repo has no browser test yet: `tests/e2e` is Node-only (Vitest, `fake-indexeddb`, Node `fetch`), so add Playwright (Chromium) as a root devDependency, justified because service worker, real IndexedDB and real offline cannot be exercised in jsdom
  - Create `tests/e2e/playwright.config.ts` and `tests/e2e/browser/offline-save.spec.ts` (`*.spec.ts`, so the root `vitest --run` does not pick it up); add script `test:e2e:browser`
  - Servers: `vite build` + `vite preview` for each app (service worker active) and `vite` dev. Do not start the sync server
  - Scope the property to the failing inputs from isBugCondition: for app in {shelter, survey}, op in {create, edit}, offlinePath in {airplane toggle, `context.setOffline(true)`, hung `**/api/**` request while online}
  - Use fast-check only to generate fictional guest/observation values (small `numRuns`); fixed fictional names such as "Moira Boglarka"
  - Assert per scenario: record visible in the list at once; present in IndexedDB `lantern-<space>` after save; present after `page.reload()` while still offline; indicator shows a queued change (never `synced`); no `pageerror`; a thrown write shows a form message; hung request leaves `syncing` within the timeout
  - Also run: offline reload under dev vs preview, and a create on a non-localhost plain-HTTP origin
  - Run on UNFIXED code. **EXPECTED OUTCOME**: at least one scenario FAILS (this is correct)
  - Document counterexamples (scenario, observed symptom, console/pageerror output) in `.kiro/specs/offline-save-fix/findings.md` and map them to H1-H4 in design.md
  - Mark task complete when the test is written, run, and failures are documented
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5_

- [x] 2. Write preservation property tests (BEFORE implementing fix)
  - **Property 2: Preservation** - Online sync, merge, airplane silence and validation
  - **IMPORTANT**: Follow observation-first methodology
  - Observe on UNFIXED code: the existing suites pass (`npm test`): `sync.prop.test.ts`, `store.prop.test.ts`, `history.prop.test.ts`, `spaces.prop.test.ts`, `status-label.prop.test.ts`, shelter `s1`/`s2` and survey `f1` property tests
  - Add property-based tests for behavior not yet pinned: `packages/core/src/status.prop.test.ts` (for random event sequences, the state is always one of synced, pending, syncing, offline, error, and `synced` never occurs while `pendingCount > 0`)
  - Add `packages/core/src/sync-client.airplane.prop.test.ts` (for random local edits and toggles with airplane on, the injected fetch is called zero times and the store stays writable)
  - Add a Playwright preservation case: online with the local sync server, a record syncs; offline edits on two devices then reconnect converge with no lost edit
  - Run tests on UNFIXED code. **EXPECTED OUTCOME**: Tests PASS
  - Mark task complete when tests are written, run, and passing on unfixed code
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7_

- [ ] 3. Fix for offline save failure

  - [x] 3.1 Implement the fix
    - Apply only the changes whose candidate was confirmed in task 1; leave the others out and record that in `findings.md`
    - H1: enable the PWA dev service worker in both apps' `pwa-manifest.ts` / `vite.config.ts`, or document `build` + `preview` for offline checks
    - H2: `try/catch` around `store.create/update` in `SchemaForm.tsx` with a plain-language form error; make `LocalStore.ready()` reject on open failure and bound the wait in `provider.tsx`; if confirmed, add a `crypto.getRandomValues` id fallback in `records.ts` with `records.id.prop.test.ts`
    - H3: bounded request time in `SyncClient.cycle` (injectable timeout), set `offline`, clear `inFlight`, `scheduleRetry`; add `sync-client.timeout.prop.test.ts`
    - H4: offline label includes the pending count; state names unchanged
    - Keep dependency direction apps → ui → core; no domain code in shared packages; fictional data only
    - Every change touching merge or persistence gets a `*.prop.test.ts` (Vitest + fast-check)
    - _Bug_Condition: isBugCondition(input) from design (real-browser save while offline by airplane, network or unreachable path)_
    - _Expected_Behavior: expectedBehavior(result) from design_
    - _Preservation: Preservation Requirements from design_
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7_

  - [-] 3.2 Verify bug condition exploration test now passes
    - **Property 1: Expected Behavior** - Offline save is durable, visible and honest
    - **IMPORTANT**: Re-run the SAME test from task 1 - do NOT write a new test
    - The test from task 1 encodes the expected behavior
    - **EXPECTED OUTCOME**: Test PASSES (confirms bug is fixed)
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5_

  - [~] 3.3 Verify preservation tests still pass
    - **Property 2: Preservation** - Online sync, merge, airplane silence and validation
    - **IMPORTANT**: Re-run the SAME tests from task 2 - do NOT write new tests
    - Run `npm test` and the Playwright preservation case
    - **EXPECTED OUTCOME**: Tests PASS (confirms no regressions)
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7_

- [~] 4. Checkpoint - Ensure all tests pass
  - Ensure all tests pass (`npm test`, `npm run typecheck`, `npm run test:e2e:browser`), ask the user if questions arise.
