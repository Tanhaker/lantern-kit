// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { contrastRatio } from './contrast.js';
import { CONTRAST_PAIRS } from './tokens.js';

const css = readFileSync(fileURLToPath(new URL('./theme.css', import.meta.url)), 'utf8');

function declaredHex(): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of css.matchAll(/(--lk-[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    out.set(m[1] ?? '', m[2] ?? '');
  }
  return out;
}

describe('contrastRatio', () => {
  it('is 21 for black on white and 1 for identical colours', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 5);
    expect(contrastRatio('#336699', '#336699')).toBeCloseTo(1, 5);
  });

  it('throws on anything other than #rrggbb', () => {
    for (const bad of ['red', '#fff', '#12345', '#1234567', 'rgb(0,0,0)', '000000', '']) {
      expect(() => contrastRatio(bad, '#ffffff')).toThrow();
      expect(() => contrastRatio('#ffffff', bad)).toThrow();
    }
  });
});

describe('theme.css Contrast_Pairs', () => {
  const hex = declaredHex();

  it('declares at least one pair', () => {
    expect(CONTRAST_PAIRS.length).toBeGreaterThan(0);
  });

  for (const pair of CONTRAST_PAIRS) {
    it(`${pair.name} (${pair.fg} on ${pair.bg}) is defined and meets ${pair.min}:1`, () => {
      const fg = hex.get(pair.fg);
      const bg = hex.get(pair.bg);
      expect(fg, `${pair.fg} missing from theme.css`).toBeDefined();
      expect(bg, `${pair.bg} missing from theme.css`).toBeDefined();
      expect(contrastRatio(fg as string, bg as string)).toBeGreaterThanOrEqual(pair.min);
    });
  }
});

describe('theme.css baseline', () => {
  it('declares a 48px touch target and a focus ring of at least 3px', () => {
    expect(/--lk-touch-min\s*:\s*48px/.test(css)).toBe(true);
    const w = /--lk-focus-ring-width\s*:\s*(\d+)px/.exec(css);
    expect(Number(w?.[1])).toBeGreaterThanOrEqual(3);
  });

  it('disables animations and transitions under prefers-reduced-motion', () => {
    const block = /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*\}/.exec(css)?.[0] ?? '';
    expect(block).toMatch(/animation:\s*none/);
    expect(block).toMatch(/transition:\s*none/);
  });
});
