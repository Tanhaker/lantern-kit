// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = fileURLToPath(new URL('.', import.meta.url));

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...sourceFiles(p));
    else if (/\.(ts|tsx|css)$/.test(e.name)) out.push(p);
  }
  return out;
}

/** Non-test sources only; test files and test helpers are excluded. */
function appSources(): string[] {
  return sourceFiles(src).filter(
    (f) => !/\.test\.(ts|tsx)$/.test(f) && !/[\\/]test[\\/]/.test(f),
  );
}

function specifiers(text: string): string[] {
  const re = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(['"])([^'"]+)\1/g;
  return [...text.matchAll(re)].map((m) => m[2] ?? '');
}

describe('import direction', () => {
  it('imports Core and UI by package name only', () => {
    for (const file of appSources().filter((f) => !f.endsWith('.css'))) {
      for (const spec of specifiers(readFileSync(file, 'utf8'))) {
        if (/(^|\/)(core|ui)(\/|$)/.test(spec) && !spec.startsWith('@lantern-kit/')) {
          throw new Error(`${file} imports Core/UI by path: ${spec}`);
        }
        expect(spec, file).not.toMatch(/packages\//);
      }
    }
  });

  it('imports no other apps/* workspace', () => {
    for (const file of appSources().filter((f) => !f.endsWith('.css'))) {
      for (const spec of specifiers(readFileSync(file, 'utf8'))) {
        expect(spec, file).not.toMatch(/(^|\/)apps\//);
        expect(spec, file).not.toMatch(/@lantern-kit\/app-(?!shelter)/);
      }
    }
  });

  it('defines no colour literals outside the PWA configuration', () => {
    const colour = /#[0-9a-fA-F]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|oklch|oklab|lab|lch)\s*\(/;
    for (const file of appSources()) {
      if (/[\\/]pwa[^\\/]*$/.test(file)) continue;
      expect(readFileSync(file, 'utf8'), file).not.toMatch(colour);
    }
  });
});
