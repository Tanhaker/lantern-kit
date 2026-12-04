// @vitest-environment node
// (esbuild, used by Vite's build, does not run under jsdom's TextEncoder.)
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readLkBg } from '../pwa-manifest';
import { ICON_SPECS, readThemeColors, writeIcons } from '../scripts/make-icons.mjs';

const BUILD_TIMEOUT_MS = 120_000;
const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Lists every file under `dir` as a forward-slash path relative to `dir`. */
function listFiles(dir: string, base: string = dir): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...listFiles(full, base));
    else out.push(relative(base, full).split('\\').join('/'));
  }
  return out;
}

interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
  purpose?: string;
}
interface EmittedManifest {
  name: string;
  short_name: string;
  description: string;
  display: string;
  start_url: string;
  scope: string;
  theme_color: string;
  background_color: string;
  icons: ManifestIcon[];
}

describe('shelter production build', () => {
  let outDir = '';
  let files: string[] = [];

  beforeAll(async () => {
    // Same job as the `prebuild` script: make sure the icons exist.
    const iconDir = join(appRoot, 'public', 'icons');
    if (!ICON_SPECS.every((spec) => existsSync(join(iconDir, spec.file)))) {
      writeIcons(iconDir, readThemeColors());
    }
    outDir = await mkdtemp(join(tmpdir(), 'lantern-shelter-build-'));
    await build({
      root: appRoot,
      logLevel: 'silent',
      build: { outDir, emptyOutDir: true },
    });
    files = listFiles(outDir);
  }, BUILD_TIMEOUT_MS);

  afterAll(async () => {
    if (outDir) {
      await rm(outDir, { recursive: true, force: true });
      expect(existsSync(outDir)).toBe(false);
    }
  }, BUILD_TIMEOUT_MS);

  it(
    'emits the manifest and service worker, and the service worker precaches the app shell',
    () => {
      expect(files).toContain('manifest.webmanifest');
      expect(files).toContain('sw.js');

      const sw = readFileSync(join(outDir, 'sw.js'), 'utf8');
      const precached = (url: string): boolean => sw.includes(`"${url}"`) || sw.includes(`'${url}'`);

      const emitted = files.filter((f) => f.endsWith('.js') || f.endsWith('.css'));
      const appAssets = emitted.filter((f) => f !== 'sw.js' && !/^workbox-.*\.js$/.test(f));
      expect(appAssets.some((f) => f.endsWith('.js'))).toBe(true);
      expect(appAssets.some((f) => f.endsWith('.css'))).toBe(true);

      const required = [
        'index.html',
        ...appAssets,
        'manifest.webmanifest',
        'icons/icon-192.png',
        'icons/icon-512.png',
        'icons/icon-512-maskable.png',
      ];
      for (const url of required) {
        expect(precached(url), `precache list should contain ${url}`).toBe(true);
      }
    },
    BUILD_TIMEOUT_MS,
  );

  it(
    'emits a manifest that meets the installability criteria',
    () => {
      const manifest = JSON.parse(
        readFileSync(join(outDir, 'manifest.webmanifest'), 'utf8'),
      ) as EmittedManifest;
      const bg = readLkBg();

      expect(manifest.name.length).toBeGreaterThan(0);
      expect(manifest.short_name.length).toBeGreaterThan(0);
      expect(manifest.short_name.length).toBeLessThanOrEqual(12);
      expect(manifest.display).toBe('standalone');
      expect(manifest.start_url).toBe('/');
      expect(manifest.scope).toBe('/');
      expect(manifest.description.length).toBeGreaterThan(0);
      expect(manifest.theme_color).toBe(bg);
      expect(manifest.background_color).toBe(bg);

      const sizes = (purpose?: string) =>
        manifest.icons.filter((i) => i.purpose === purpose).map((i) => i.sizes);
      expect(sizes(undefined)).toEqual(expect.arrayContaining(['192x192', '512x512']));
      expect(sizes('maskable')).toContain('512x512');
      for (const icon of manifest.icons) {
        expect(files).toContain(icon.src.replace(/^\//, ''));
      }
    },
    BUILD_TIMEOUT_MS,
  );
});
