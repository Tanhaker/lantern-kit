import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { ManifestOptions, VitePWAOptions } from 'vite-plugin-pwa';

/** Reads the `--lk-bg` token from `@lantern-kit/ui/theme.css`. */
export function readLkBg(cssPath?: string): string {
  const path = cssPath ?? createRequire(import.meta.url).resolve('@lantern-kit/ui/theme.css');
  const match = /--lk-bg\s*:\s*([^;]+);/.exec(readFileSync(path, 'utf8'));
  if (!match?.[1]) throw new Error('Token --lk-bg not found in theme.css');
  return match[1].trim();
}

const lkBg = readLkBg();

export const manifest: Partial<ManifestOptions> = {
  name: 'Lantern Survey',
  short_name: 'Survey',
  description: 'Offline-first field survey: record observations with no signal and sync later.',
  display: 'standalone',
  start_url: '/',
  scope: '/',
  theme_color: lkBg,
  background_color: lkBg,
  icons: [
    { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    { src: '/icons/icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
};

/** Workbox options: precache the app shell; never cache or intercept `/api/`. */
export const workbox: NonNullable<VitePWAOptions['workbox']> = {
  navigateFallback: 'index.html',
  navigateFallbackDenylist: [/^\/api\//],
  globPatterns: ['**/*.{js,css,html,png,webmanifest}'],
};

export const pwaOptions: Partial<VitePWAOptions> = {
  registerType: 'autoUpdate',
  manifest,
  workbox,
};
