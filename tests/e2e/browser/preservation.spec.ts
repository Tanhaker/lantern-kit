/**
 * Task 2 (offline-save-fix): preservation in a real browser.
 *
 * Property 2: online sync and offline-then-reconnect merge keep working.
 * Must PASS on the unfixed code and keep passing after the fix.
 *
 * Validates: Requirements 3.1, 3.2, 3.5, 3.6
 *
 * Runs the real sync HTTP handler (server/src) over an in-memory store on
 * port 8787, which the Vite preview proxy forwards `/api` to. Nothing touches
 * Postgres or any real data. Two browser contexts act as two devices. All
 * names are fictional; fast-check draws them with a fixed seed.
 */
import type http from 'node:http';

import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import fc from 'fast-check';

import { createHttpServer, DEFAULT_PORT } from '../../../server/src/http';
import { InMemorySyncStore } from '../../../server/src/sync-store';
import { PORTS } from './servers';

const APP_URL = `http://127.0.0.1:${PORTS.shelterPreview}/`;

const names = ['Moira Boglarka', 'Tove Lindqvist', 'Ansel Okonkwo-Reyes', 'Pilar Vandenberg'];
const beds = ['Cot A-12 by the window', 'Cot B-07 near the exit', 'Row 3 lantern side'];
const notes = ['Needs a quiet corner', 'Arrived with two lanterns', 'Prefers the north wall'];
const [values] = fc.sample(
  fc.record({
    name: fc.constantFrom(...names),
    bed: fc.constantFrom(...beds),
    note: fc.constantFrom(...notes),
  }),
  { numRuns: 1, seed: 20240131 },
) as [{ name: string; bed: string; note: string }];

let syncServer: http.Server;

test.beforeAll(async () => {
  syncServer = createHttpServer(new InMemorySyncStore());
  await new Promise<void>((resolve, reject) => {
    syncServer.once('error', reject);
    // No host: dual-stack, so the proxy's `localhost` resolves either way.
    syncServer.listen(DEFAULT_PORT, resolve);
  });
});

test.afterAll(async () => {
  await new Promise<void>((resolve) => syncServer.close(() => resolve()));
});

const ghost = (page: Page) => page.locator('.lk-sync-ghost');
const row = (page: Page, title: string) => page.locator('.lk-list__row', { hasText: title });

async function device(browser: Browser): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ viewport: { width: 900, height: 1200 } });
  return { context, page: await context.newPage() };
}

/** Creates a space on this device and returns its code. */
async function createSpace(page: Page, displayName: string): Promise<string> {
  await page.goto(APP_URL);
  await page.getByRole('button', { name: 'Create a new space' }).click();
  const code = await page.getByLabel('Your new space code').inputValue();
  await page.getByLabel('Display name').fill(displayName);
  await page.getByRole('button', { name: 'Start this space' }).click();
  await expect(page.getByRole('heading', { name: 'Guests' })).toBeVisible();
  return code;
}

async function joinSpace(page: Page, code: string, displayName: string): Promise<void> {
  await page.goto(APP_URL);
  await page.getByRole('button', { name: 'Join with a code' }).click();
  await page.getByLabel('Space code').fill(code);
  await page.getByLabel('Display name').fill(displayName);
  await page.getByRole('button', { name: 'Join space' }).click();
  await expect(page.getByRole('heading', { name: 'Guests' })).toBeVisible();
}

async function checkIn(page: Page, fullName: string): Promise<void> {
  await page.getByRole('button', { name: 'New check-in' }).click();
  await page.getByLabel('Full name').fill(fullName);
  await page.getByLabel('Status').selectOption('checked-in');
  await page.getByRole('button', { name: 'Save' }).click();
}

async function expectSynced(page: Page): Promise<void> {
  await expect(ghost(page)).toHaveAttribute('data-state', 'synced', { timeout: 45_000 });
}

test.describe('Property 2: preservation (preview, local sync server running)', () => {
  test('online: a checked-in guest syncs and appears on a second device', async ({ browser }) => {
    const a = await device(browser);
    const b = await device(browser);
    try {
      const code = await createSpace(a.page, 'Volunteer One');
      await checkIn(a.page, values.name);
      await expect(row(a.page, values.name)).toBeVisible();
      await expectSynced(a.page);

      await joinSpace(b.page, code, 'Volunteer Two');
      await expect(row(b.page, values.name)).toBeVisible({ timeout: 45_000 });
      await expectSynced(b.page);
    } finally {
      await a.context.close();
      await b.context.close();
    }
  });

  test('offline edits on two devices converge after reconnect with no lost edit', async ({ browser }) => {
    const a = await device(browser);
    const b = await device(browser);
    try {
      const code = await createSpace(a.page, 'Volunteer One');
      await checkIn(a.page, values.name);
      await expectSynced(a.page);
      await joinSpace(b.page, code, 'Volunteer Two');
      await expect(row(b.page, values.name)).toBeVisible({ timeout: 45_000 });
      await expectSynced(b.page);

      // Both devices open the guest, then lose the network.
      await row(a.page, values.name).click();
      await row(b.page, values.name).click();
      await expect(a.page.getByLabel('Bed')).toBeVisible();
      await expect(b.page.getByLabel('Notes')).toBeVisible();
      await a.context.setOffline(true);
      await b.context.setOffline(true);

      // Device A edits the bed, device B edits the notes, independently.
      await a.page.getByLabel('Bed').fill(values.bed);
      await a.page.getByRole('button', { name: 'Save' }).click();
      await b.page.getByLabel('Notes').fill(values.note);
      await b.page.getByRole('button', { name: 'Save' }).click();

      // Honest status while the edits are unsynced.
      await expect(a.page.locator('.lk-history__entries').getByText(values.bed)).toBeVisible();
      await expect(b.page.locator('.lk-history__entries').getByText(values.note)).toBeVisible();
      await expect(ghost(a.page)).not.toHaveAttribute('data-state', 'synced');
      await expect(ghost(b.page)).not.toHaveAttribute('data-state', 'synced');

      // Reconnect.
      await a.context.setOffline(false);
      await b.context.setOffline(false);
      await expectSynced(a.page);
      await expectSynced(b.page);

      // Both edits survive on both devices (the next pull delivers the other side).
      for (const { page } of [a, b]) {
        await expect(page.getByLabel('Bed')).toHaveValue(values.bed, { timeout: 45_000 });
        await expect(page.getByLabel('Notes')).toHaveValue(values.note, { timeout: 45_000 });
        const history = page.locator('.lk-history__entries');
        await expect(history.getByText(values.bed)).toBeVisible();
        await expect(history.getByText(values.note)).toBeVisible();
      }
    } finally {
      await a.context.close();
      await b.context.close();
    }
  });
});
