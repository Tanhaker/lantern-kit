const HEX_RE = /^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/;

function channel(hex: string): number {
  const c = parseInt(hex, 16) / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(color: string): number {
  const m = HEX_RE.exec(color);
  if (m === null) {
    throw new Error(`Expected a #rrggbb colour, got: ${JSON.stringify(color)}`);
  }
  return 0.2126 * channel(m[1] ?? '') + 0.7152 * channel(m[2] ?? '') + 0.0722 * channel(m[3] ?? '');
}

/** WCAG 2.x contrast ratio between two `#rrggbb` colours (1 to 21). Throws on any other format. */
export function contrastRatio(fgHex: string, bgHex: string): number {
  const a = luminance(fgHex);
  const b = luminance(bgHex);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
