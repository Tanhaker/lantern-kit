/**
 * Task 1 (offline-save-fix): bug condition exploration in a real browser.
 *
 * Property 1: an offline create or edit is durable, visible and honest.
 * Expected to FAIL on unfixed code for at least one scenario; the failures
 * identify which candidate cause (H1-H4 in design.md) is real.
 *
 * Validates: Requirements 1.1, 1.2, 1.3, 1.4, 1.5
 *
 * All data is fictional. fast-check only generates fictional values.
 * No sync server runs: `/api` requests fail fast through the Vite proxy.
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import fc from 'fast-check';

import { PORTS, lanAddress } from './servers';

type AppName = 'shelter' | 'survey';
type Op = 'create' | 'edit';
type OfflinePath = 'airplane' | 'network' | 'hung';

interface AppDef {
  name: AppName;
  previewUrl: string;
  devUrl: string;
  newButton: string;
  listHeading: string;
  /** Required text field that titles the list row. */
  titleLabel: string;
  /** Required select: label and an option value. */
  selectLabel: string;
  selectValue: string;
  /** Optional free-text field used for edits. */
  editLabel: string;
}

const APPS: Record<AppName, AppDef> = {
  shelter: {
    name: 'shelter',
    previewUrl: `http://127.0.0.1:${PORTS.shelterPreview}/`,
    devUrl: `http://127.0.0.1:${PORTS.shelterDev}/`,
    newButton: 'New check-in',
    listHeading: 'Guests',
    titleLabel: 'Full name',
    selectLabel: 'Status',
    selectValue: 'checked-in',
    editLabel: 'Bed',
  },
  survey: {
    name: 'survey',
    previewUrl: `http://127.0.0.1:${PORTS.surveyPreview}/`,
    devUrl: `http://127.0.0.1:${PORTS.surveyDev}/`,
    newButton: 'New observation',
    listHeading: 'Observations',
    titleLabel: 'Title',
    selectLabel: 'Category',
    selectValue: 'water',
    editLabel: 'Notes',
  },
};

// Fictional values only, drawn with a fixed seed so runs are repeatable.
const titles = [
  'Moira Boglarka',
  'Tove Lindqvist',
  'Ansel Okonkwo-Reyes',
  'Pilar Vandenberg',
  'Casimir Thornbury',
  'Odalys Wrenfield',
];
const edits = ['Cot A-12 by the window', 'Cot B-07 near the exit', 'Quiet corner north wall', 'Row 3 lantern side'];
const sample = fc.sample(
  fc.record({ title: fc.constantFrom(...titles), edit: fc.constantFrom(...edits) }),
  { numRuns: 16, seed: 20240131 },
);
let sampleIndex = 0;
function nextValues(): { title: string; edit: string } {
  const v = sample[sampleIndex++ % sample.length] as { title: string; edit: string };
  return v;
}

const VOLUNTEER = 'Test Volunteer';

interface Collected {
  pageErrors: string[];
  consoleErrors: string[];
}

function collect(page: Page): Collected {
  const c: Collected = { pageErrors: [], consoleErrors: [] };
  page.on('pageerror', (e) => c.pageErrors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') c.consoleErrors.push(m.text());
  });
  return c;
}

async function waitForServiceWorkerControl(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    const deadline = Date.now() + 15_000;
    while (!navigator.serviceWorker.controller && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100));
    }
  });
}

async function createSpace(page: Page, app: AppDef): Promise<void> {
  await page.getByRole('button', { name: 'Create a new space' }).click();
  await page.getByLabel('Display name').fill(VOLUNTEER);
  await page.getByRole('button', { name: 'Start this space' }).click();
  await expect(page.getByRole('heading', { name: app.listHeading })).toBeVisible();
}

async function fillAndSave(page: Page, app: AppDef, title: string): Promise<void> {
  await page.getByRole('button', { name: app.newButton }).click();
  await page.getByLabel(app.titleLabel).fill(title);
  await page.getByLabel(app.selectLabel).selectOption(app.selectValue);
  await page.getByRole('button', { name: 'Save' }).click();
}

function row(page: Page, title: string) {
  return page.locator('.lk-list__row', { hasText: title });
}

async function goOffline(
  page: Page,
  context: BrowserContext,
  path: OfflinePath,
): Promise<void> {
  if (path === 'airplane') {
    await page.getByRole('switch', { name: /airplane mode/i }).check();
  } else if (path === 'network') {
    await context.setOffline(true);
  }
  // 'hung': the route was installed before load; the browser stays online.
}

/** Reads `lantern-<space>` from the page: update count and whether `needle` appears in any update. */
async function readIdb(
  page: Page,
  needle: string,
): Promise<{ db: string | null; count: number; found: boolean }> {
  return page.evaluate(async (text) => {
    const dbs = await indexedDB.databases();
    const info = dbs.find((d) => (d.name ?? '').startsWith('lantern-'));
    if (!info?.name) return { db: null, count: -1, found: false };
    const name = info.name;
    return await new Promise<{ db: string; count: number; found: boolean }>((resolve) => {
      const open = indexedDB.open(name);
      open.onerror = () => resolve({ db: name, count: -1, found: false });
      open.onsuccess = () => {
        const db = open.result;
        if (!db.objectStoreNames.contains('updates')) {
          db.close();
          resolve({ db: name, count: -1, found: false });
          return;
        }
        const req = db.transaction('updates', 'readonly').objectStore('updates').getAll();
        req.onerror = () => {
          db.close();
          resolve({ db: name, count: -1, found: false });
        };
        req.onsuccess = () => {
          const decoder = new TextDecoder('utf-8');
          const rows = req.result as unknown[];
          const found = rows.some((r) =>
            decoder.decode(new Uint8Array(r as ArrayBuffer)).includes(text),
          );
          db.close();
          resolve({ db: name, count: rows.length, found });
        };
      };
    });
  }, needle);
}

async function indicator(page: Page): Promise<{ state: string; text: string }> {
  const ghost = page.locator('.lk-sync-ghost');
  return {
    state: (await ghost.getAttribute('data-state')) ?? '',
    text: ((await page.getByTestId('sync-text').textContent()) ?? '').trim(),
  };
}

const OFFLINE_PATHS: OfflinePath[] = ['airplane', 'network', 'hung'];
const OPS: Op[] = ['create', 'edit'];

test.describe('Property 1: offline save is durable, visible and honest (preview, service worker active)', () => {
  test.use({ viewport: { width: 900, height: 1200 } });

  for (const appName of ['shelter', 'survey'] as const) {
    for (const op of OPS) {
      for (const path of OFFLINE_PATHS) {
        test(`${appName} / ${op} / ${path}`, async ({ page, context }) => {
          const app = APPS[appName];
          const values = nextValues();
          const seen = collect(page);
          if (path === 'hung') {
            // Online but the server never answers.
            await page.route('**/api/**', () => new Promise<void>(() => {}));
          }

          await page.goto(app.previewUrl);
          await createSpace(page, app);
          await waitForServiceWorkerControl(page);

          let marker = values.title;
          if (op === 'edit') {
            await fillAndSave(page, app, values.title);
            await expect(row(page, values.title)).toBeVisible();
          }

          await goOffline(page, context, path);

          if (op === 'create') {
            await fillAndSave(page, app, values.title);
            // Visible in the list at once.
            await expect.soft(row(page, values.title), 'record visible in list at once').toBeVisible();
          } else {
            marker = values.edit;
            await row(page, values.title).click();
            await page.getByLabel(app.editLabel).fill(values.edit);
            await page.getByRole('button', { name: 'Save' }).click();
            await expect
              .soft(
                page.locator('.lk-history__entries').getByText(values.edit),
                'edit visible in history at once',
              )
              .toBeVisible();
          }

          // Present in IndexedDB right after save.
          const idb = await readIdb(page, marker);
          expect.soft(idb.db, 'IndexedDB lantern-<space> exists').not.toBeNull();
          expect.soft(idb.found, `"${marker}" present in IndexedDB ${idb.db ?? ''} after save`).toBe(true);

          // Indicator shows a queued change and is never "synced".
          const ind = await indicator(page);
          expect.soft(ind.state, `indicator state (text: "${ind.text}")`).not.toBe('synced');
          expect.soft(ind.text, 'indicator mentions the queued change count').toMatch(/\b\d+ changes?\b/);

          // A hung request must not leave the indicator on "syncing".
          if (path === 'hung') {
            await expect
              .soft(page.locator('.lk-sync-ghost'), 'indicator leaves "syncing" within the timeout')
              .not.toHaveAttribute('data-state', 'syncing', { timeout: 20_000 });
          }

          // Reload while still offline (airplane mode is app state, so also cut the network).
          if (path === 'airplane') await context.setOffline(true);
          const reloadError = await page.reload().then(
            () => null,
            (e: unknown) => String(e),
          );
          expect.soft(reloadError, 'offline reload loads the app').toBeNull();
          if (reloadError === null) {
            if (op === 'create') {
              await expect
                .soft(row(page, values.title), 'record present in list after offline reload')
                .toBeVisible();
            } else {
              // The edit route (#/guest/<id>) survives reload, so the detail form is shown.
              await expect
                .soft(page.getByLabel(app.editLabel), 'edit present after offline reload')
                .toHaveValue(values.edit);
            }
          }

          expect.soft(seen.pageErrors, `pageerror output: ${JSON.stringify(seen.pageErrors)}`).toEqual([]);
          test.info().annotations.push({
            type: 'console-errors',
            description: JSON.stringify(seen.consoleErrors.slice(0, 5)),
          });
        });
      }
    }
  }
});

test.describe('Offline reload: dev vs preview (Req 1.5 / H1)', () => {
  for (const appName of ['shelter', 'survey'] as const) {
    for (const mode of ['preview', 'dev'] as const) {
      test(`${appName} / ${mode} / reload while offline`, async ({ page, context }) => {
        const app = APPS[appName];
        await page.goto(mode === 'preview' ? app.previewUrl : app.devUrl);
        await createSpace(page, app);
        if (mode === 'preview') await waitForServiceWorkerControl(page);
        await context.setOffline(true);
        const err = await page.reload().then(
          () => null,
          (e: unknown) => String(e),
        );
        expect(err, `${mode}: reload while offline`).toBeNull();
        await expect(page.getByRole('heading', { name: app.listHeading })).toBeVisible();
      });
    }
  }
});

test.describe('A throwing local write must show a message (Req 1.3 / H2)', () => {
  for (const appName of ['shelter', 'survey'] as const) {
    test(`${appName} / create with crypto.randomUUID unavailable`, async ({ page }) => {
      const app = APPS[appName];
      const seen = collect(page);
      await page.addInitScript(() => {
        Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
      });
      await page.goto(app.previewUrl);
      await createSpace(page, app);
      await fillAndSave(page, app, nextValues().title);
      await expect.soft(page.getByRole('alert'), 'form shows a message when the write throws').toBeVisible();
      expect.soft(seen.pageErrors, `pageerror output: ${JSON.stringify(seen.pageErrors)}`).toEqual([]);
    });

    test(`${appName} / IndexedDB open fails`, async ({ page }) => {
      const app = APPS[appName];
      await page.addInitScript(() => {
        const original = IDBFactory.prototype.open;
        IDBFactory.prototype.open = function (this: IDBFactory, name: string, version?: number) {
          if (!name.startsWith('lantern-')) return original.call(this, name, version);
          const req = new EventTarget() as unknown as IDBOpenDBRequest;
          Object.defineProperty(req, 'error', {
            value: new DOMException('Storage is blocked', 'InvalidStateError'),
          });
          setTimeout(() => {
            const ev = new Event('error');
            (req as unknown as { onerror?: (e: Event) => void }).onerror?.(ev);
            req.dispatchEvent(ev);
          }, 0);
          return req;
        };
      });
      await page.goto(app.previewUrl);
      // Join happens before the store opens, so create the space first.
      await page.getByRole('button', { name: 'Create a new space' }).click();
      await page.getByLabel('Display name').fill(VOLUNTEER);
      await page.getByRole('button', { name: 'Start this space' }).click();
      await page.waitForTimeout(8_000);
      const stuck = await page.getByText('Opening local data').isVisible();
      expect.soft(stuck, 'app is not stuck on "Opening local data…"').toBe(false);
      await expect.soft(page.getByRole('alert'), 'open failure is shown to the user').toBeVisible();
    });
  }
});

test.describe('Non-secure plain-HTTP origin (Req 1.1 / H2 randomUUID)', () => {
  const lan = lanAddress();
  test('shelter / create over http://<LAN address>', async ({ page }) => {
    test.skip(lan === null, 'No non-loopback IPv4 address on this machine; cannot form a non-secure origin.');
    const app = APPS.shelter;
    const seen = collect(page);
    await page.goto(`http://${lan}:${PORTS.shelterPreview}/`);
    const probe = await page.evaluate(() => ({
      secure: window.isSecureContext,
      randomUUID: typeof crypto.randomUUID,
    }));
    test.info().annotations.push({ type: 'origin-probe', description: JSON.stringify({ lan, ...probe }) });
    expect.soft(probe.secure, 'origin is non-secure').toBe(false);
    await createSpace(page, app);
    const title = nextValues().title;
    await fillAndSave(page, app, title);
    await expect.soft(row(page, title), 'record visible in list at once').toBeVisible();
    expect.soft(seen.pageErrors, `pageerror output: ${JSON.stringify(seen.pageErrors)}`).toEqual([]);
  });
});
