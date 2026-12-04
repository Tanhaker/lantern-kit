export interface LanternColors {
  bg: [number, number, number];
  body: [number, number, number];
  trim: [number, number, number];
  glow: [number, number, number];
}
export interface IconSpec {
  file: string;
  size: number;
  extent: number;
}
export function crc32(bytes: Uint8Array): number;
export function encodeChunk(type: string, data: Uint8Array): Buffer;
export function encodePng(width: number, height: number, rgba: Uint8Array): Buffer;
export function readThemeColors(cssPath?: string): LanternColors;
export function drawLantern(size: number, colors: LanternColors, extent: number): Uint8Array;
export const ICON_SPECS: IconSpec[];
export function writeIcons(outDir: string, colors: LanternColors): void;
