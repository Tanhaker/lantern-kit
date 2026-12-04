import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { join } from 'node:path';
import { drawLantern, crc32, encodePng, readThemeColors } from './make-icons.mjs';

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function readChunks(png: Buffer): { type: string; data: Buffer; crc: number; crcOk: boolean }[] {
  const chunks = [];
  let offset = 8;
  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.subarray(offset + 4, offset + 8).toString('ascii');
    const data = png.subarray(offset + 8, offset + 8 + length);
    const crc = png.readUInt32BE(offset + 8 + length);
    const crcOk = crc === crc32(png.subarray(offset + 4, offset + 8 + length));
    chunks.push({ type, data, crc, crcOk });
    offset += 12 + length;
  }
  return chunks;
}

describe('make-icons', () => {
  const colors = readThemeColors();

  it('computes the standard CRC-32 check value', () => {
    expect(crc32(Buffer.from('123456789', 'ascii'))).toBe(0xcbf43926);
  });

  it('reads token colours from theme.css', () => {
    expect(colors.bg).toEqual([0x14, 0x10, 0x0c]);
    expect(colors.body).toEqual([0xff, 0xb0, 0x00]);
  });

  for (const [size, extent] of [
    [192, 0.8],
    [512, 0.8],
    [512, 0.56],
  ] as const) {
    it(`encodes a valid ${size}x${size} PNG (extent ${extent})`, () => {
      const png = encodePng(size, size, drawLantern(size, colors, extent));
      expect([...png.subarray(0, 8)]).toEqual(SIGNATURE);

      const chunks = readChunks(png);
      expect(chunks.map((c) => c.type)).toEqual(['IHDR', 'IDAT', 'IEND']);
      expect(chunks.every((c) => c.crcOk)).toBe(true);

      const ihdr = chunks[0]!.data;
      expect(ihdr.readUInt32BE(0)).toBe(size);
      expect(ihdr.readUInt32BE(4)).toBe(size);

      const raw = inflateSync(chunks[1]!.data);
      expect(raw.length).toBe((size * 4 + 1) * size);
    });
  }

  it('keeps the maskable corners as plain background', () => {
    const size = 64;
    const rgba = drawLantern(size, colors, 0.56);
    expect([...rgba.subarray(0, 4)]).toEqual([...colors.bg, 255]);
  });

  it('adds no dependency and imports only node: built-ins', () => {
    const source = readFileSync(join(import.meta.dirname, 'make-icons.mjs'), 'utf8');
    const specifiers = [...source.matchAll(/^import\s[^;]*?from\s+'([^']+)'/gms)].map((m) => m[1]!);
    expect(specifiers.length).toBeGreaterThan(0);
    expect(specifiers.every((s) => s.startsWith('node:'))).toBe(true);

    const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    const all = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    expect(all.filter((n) => /png|canvas|sharp|jimp|pako/i.test(n))).toEqual([]);
  });
});
