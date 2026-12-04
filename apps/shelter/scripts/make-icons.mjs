// Generates the Lantern Shelter PWA icons using only Node built-in modules.
// Run: node scripts/make-icons.mjs  (wired to predev and prebuild).
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32 (PNG / zlib polynomial) of a byte array. */
export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Encodes one PNG chunk: length, type, data, CRC over type + data. */
export function encodeChunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii');
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  typeBytes.copy(out, 4);
  Buffer.from(data).copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** Encodes RGBA pixels (width * height * 4 bytes) as an 8-bit RGBA PNG. */
export function encodePng(width, height, rgba) {
  if (rgba.length !== width * height * 4) {
    throw new Error('encodePng: pixel buffer size does not match dimensions');
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter method
  ihdr[12] = 0; // no interlace
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter type: None
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  return Buffer.concat([
    PNG_SIGNATURE,
    encodeChunk('IHDR', ihdr),
    encodeChunk('IDAT', deflateSync(raw)),
    encodeChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Parses "#rrggbb" into [r, g, b]. */
function parseHex(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`Unsupported colour value: ${hex}`);
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Reads the lantern colour tokens from @lantern-kit/ui/theme.css. */
export function readThemeColors(cssPath) {
  const path = cssPath ?? createRequire(import.meta.url).resolve('@lantern-kit/ui/theme.css');
  const css = readFileSync(path, 'utf8');
  const read = (name) => {
    const m = new RegExp(`--${name}\\s*:\\s*([^;]+);`).exec(css);
    if (!m) throw new Error(`Token --${name} not found in theme.css`);
    return parseHex(m[1]);
  };
  return {
    bg: read('lk-bg'),
    body: read('lk-accent'),
    trim: read('lk-border'),
    glow: read('lk-focus-ring-color'),
  };
}

/** Returns the palette entry for a point in glyph space (u, v in about -1..1), or null. */
function glyphColor(u, v, colors) {
  const superEllipse = (x, y, rx, ry) => (Math.abs(x / rx) ** 4 + Math.abs(y / ry) ** 4 <= 1);
  // Inner glow window sits on top of the body.
  if ((u / 0.36) ** 2 + ((v - 0.05) / 0.4) ** 2 <= 1) return colors.glow;
  if (superEllipse(u, v - 0.05, 0.7, 0.6)) return colors.body;
  // Cap and base.
  if (Math.abs(u) <= 0.5 && v >= -0.72 && v <= -0.5) return colors.trim;
  if (Math.abs(u) <= 0.55 && v >= 0.62 && v <= 0.8) return colors.trim;
  // Handle ring above the cap.
  const r2 = u * u + (v + 0.72) ** 2;
  if (v <= -0.72 && r2 <= 0.3 ** 2 && r2 >= 0.2 ** 2) return colors.trim;
  return null;
}

/**
 * Draws the lantern into an RGBA buffer. `extent` is the fraction of the canvas
 * the glyph's -1..1 box spans; the maskable variant uses a smaller value so the
 * glyph stays inside the central safe zone.
 */
export function drawLantern(size, colors, extent) {
  const rgba = new Uint8Array(size * size * 4);
  const samples = [0.25, 0.75];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (const sy of samples) {
        for (const sx of samples) {
          const u = ((x + sx) / size - 0.5) / (extent / 2);
          const v = ((y + sy) / size - 0.5) / (extent / 2) + 0.0;
          const c = glyphColor(u, v, colors) ?? colors.bg;
          r += c[0];
          g += c[1];
          b += c[2];
        }
      }
      const i = (y * size + x) * 4;
      rgba[i] = Math.round(r / 4);
      rgba[i + 1] = Math.round(g / 4);
      rgba[i + 2] = Math.round(b / 4);
      rgba[i + 3] = 255;
    }
  }
  return rgba;
}

export const ICON_SPECS = [
  { file: 'icon-192.png', size: 192, extent: 0.8 },
  { file: 'icon-512.png', size: 512, extent: 0.8 },
  // Maskable: the glyph stays well inside the central 80% safe-zone circle.
  { file: 'icon-512-maskable.png', size: 512, extent: 0.56 },
];

/** Generates and writes every icon, one file at a time. */
export function writeIcons(outDir, colors) {
  mkdirSync(outDir, { recursive: true });
  for (const spec of ICON_SPECS) {
    const png = encodePng(spec.size, spec.size, drawLantern(spec.size, colors, spec.extent));
    writeFileSync(join(outDir, spec.file), png);
  }
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    writeIcons(join(here, '..', 'public', 'icons'), readThemeColors());
  } catch (err) {
    console.error('make-icons failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
