// @vitest-environment node
/**
 * PWA manifest and Workbox config checks (Req 10.1, 10.2, 10.3, 10.6, 10.7, 10.8, 11.11).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { manifest, readLkBg, workbox } from '../pwa-manifest';

// Read the token independently of readLkBg so a bug there cannot hide itself.
const themeCss = readFileSync(
  join(import.meta.dirname, '..', '..', '..', 'packages', 'ui', 'src', 'theme.css'),
  'utf8',
);
const lkBg = /--lk-bg\s*:\s*([^;]+);/.exec(themeCss)?.[1]?.trim();

describe('PWA manifest', () => {
  it('has the expected identity fields', () => {
    expect(manifest.name).toBe('Lantern Shelter');
    expect(manifest.short_name).toBe('Lantern');
    expect(manifest.short_name!.length).toBeLessThanOrEqual(12);
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.description).toBeTruthy();
  });

  it('uses the --lk-bg token for theme and background colors', () => {
    expect(lkBg).toBeTruthy();
    expect(readLkBg()).toBe(lkBg);
    expect(manifest.theme_color).toBe(lkBg);
    expect(manifest.background_color).toBe(lkBg);
  });

  it('declares 192, 512 and maskable 512 icons', () => {
    const icons = manifest.icons ?? [];
    expect(icons).toHaveLength(3);
    expect(icons.find((i) => i.sizes === '192x192')?.src).toBe('/icons/icon-192.png');
    const plain512 = icons.find((i) => i.sizes === '512x512' && i.purpose !== 'maskable');
    expect(plain512?.src).toBe('/icons/icon-512.png');
    const maskable = icons.find((i) => i.purpose === 'maskable');
    expect(maskable?.sizes).toBe('512x512');
    expect(maskable?.src).toBe('/icons/icon-512-maskable.png');
    for (const i of icons) expect(i.type).toBe('image/png');
  });
});

describe('Workbox config', () => {
  it('denies /api/ navigations from the navigation fallback', () => {
    const deny = workbox.navigateFallbackDenylist ?? [];
    expect(deny.some((re) => re.test('/api/x'))).toBe(true);
    expect(deny.some((re) => re.test('/guest/abc'))).toBe(false);
  });

  it('has no runtime cache for /api/', () => {
    const rules = workbox.runtimeCaching ?? [];
    for (const rule of rules) {
      const p = rule.urlPattern;
      const hit =
        p instanceof RegExp
          ? p.test('/api/x')
          : typeof p === 'string'
            ? p.includes('/api/')
            : false;
      expect(hit).toBe(false);
    }
  });
});
