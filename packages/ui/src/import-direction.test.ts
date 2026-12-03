// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const uiSrc = fileURLToPath(new URL('.', import.meta.url));
const coreSrc = fileURLToPath(new URL('../../core/src', import.meta.url));

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...sourceFiles(p));
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}

/** Module specifiers from import/export-from/dynamic import/require. */
function specifiers(text: string): string[] {
  const re = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(['"])([^'"]+)\1/g;
  return [...text.matchAll(re)].map((m) => m[2] ?? '');
}

function allSpecifiers(dir: string): Array<{ file: string; spec: string }> {
  return sourceFiles(dir)
    .filter((f) => !/import-direction\.test\.ts$/.test(f))
    .flatMap((file) => specifiers(readFileSync(file, 'utf8')).map((spec) => ({ file, spec })));
}

describe('import direction', () => {
  it('UI imports Core only by package name and never apps/*', () => {
    for (const { file, spec } of allSpecifiers(uiSrc)) {
      expect(spec, file).not.toMatch(/(^|\/)apps(\/|$)/);
      if (/core/.test(spec) && spec.startsWith('.')) {
        throw new Error(`${file} imports Core by relative path: ${spec}`);
      }
      if (/core/.test(spec) && !spec.startsWith('@lantern-kit/core')) {
        throw new Error(`${file} imports Core unexpectedly: ${spec}`);
      }
    }
  });

  it('Core never imports @lantern-kit/ui or packages/ui', () => {
    for (const { file, spec } of allSpecifiers(coreSrc)) {
      expect(spec, file).not.toMatch(/@lantern-kit\/ui|(^|\/)ui\/src|packages\/ui/);
    }
  });
});
