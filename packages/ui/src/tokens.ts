/** Design token names (CSS custom properties declared in theme.css). */
export const TOKEN_BG = '--lk-bg';
export const TOKEN_SURFACE = '--lk-surface';
export const TOKEN_TEXT = '--lk-text';
export const TOKEN_TEXT_MUTED = '--lk-text-muted';
export const TOKEN_ACCENT = '--lk-accent';
export const TOKEN_ACCENT_TEXT = '--lk-accent-text';
export const TOKEN_BORDER = '--lk-border';
export const TOKEN_FOCUS_RING_COLOR = '--lk-focus-ring-color';
export const TOKEN_DANGER = '--lk-danger';
export const TOKEN_SUCCESS = '--lk-success';

export const TOKEN_TOUCH_MIN = '--lk-touch-min';
export const TOKEN_FOCUS_RING_WIDTH = '--lk-focus-ring-width';

/** WCAG thresholds. */
export const CONTRAST_NORMAL_TEXT = 4.5;
export const CONTRAST_LARGE_TEXT_AND_UI = 3;

export interface ContrastPair {
  /** Human-readable purpose. */
  readonly name: string;
  readonly fg: string;
  readonly bg: string;
  readonly min: number;
}

/** The intended foreground/background pairs. Only these are tested. */
export const CONTRAST_PAIRS: readonly ContrastPair[] = [
  { name: 'body text on background', fg: TOKEN_TEXT, bg: TOKEN_BG, min: CONTRAST_NORMAL_TEXT },
  { name: 'body text on surface', fg: TOKEN_TEXT, bg: TOKEN_SURFACE, min: CONTRAST_NORMAL_TEXT },
  { name: 'muted text on background', fg: TOKEN_TEXT_MUTED, bg: TOKEN_BG, min: CONTRAST_NORMAL_TEXT },
  { name: 'muted text on surface', fg: TOKEN_TEXT_MUTED, bg: TOKEN_SURFACE, min: CONTRAST_NORMAL_TEXT },
  { name: 'accent text on background', fg: TOKEN_ACCENT, bg: TOKEN_BG, min: CONTRAST_NORMAL_TEXT },
  { name: 'accent text on surface', fg: TOKEN_ACCENT, bg: TOKEN_SURFACE, min: CONTRAST_NORMAL_TEXT },
  { name: 'text on accent button', fg: TOKEN_ACCENT_TEXT, bg: TOKEN_ACCENT, min: CONTRAST_NORMAL_TEXT },
  { name: 'danger text on background', fg: TOKEN_DANGER, bg: TOKEN_BG, min: CONTRAST_NORMAL_TEXT },
  { name: 'danger text on surface', fg: TOKEN_DANGER, bg: TOKEN_SURFACE, min: CONTRAST_NORMAL_TEXT },
  { name: 'success text on background', fg: TOKEN_SUCCESS, bg: TOKEN_BG, min: CONTRAST_NORMAL_TEXT },
  { name: 'success text on surface', fg: TOKEN_SUCCESS, bg: TOKEN_SURFACE, min: CONTRAST_NORMAL_TEXT },
  { name: 'control border on background', fg: TOKEN_BORDER, bg: TOKEN_BG, min: CONTRAST_LARGE_TEXT_AND_UI },
  { name: 'control border on surface', fg: TOKEN_BORDER, bg: TOKEN_SURFACE, min: CONTRAST_LARGE_TEXT_AND_UI },
  { name: 'focus ring on background', fg: TOKEN_FOCUS_RING_COLOR, bg: TOKEN_BG, min: CONTRAST_LARGE_TEXT_AND_UI },
  { name: 'focus ring on surface', fg: TOKEN_FOCUS_RING_COLOR, bg: TOKEN_SURFACE, min: CONTRAST_LARGE_TEXT_AND_UI },
  { name: 'badge text on badge', fg: '--lk-badge-text', bg: '--lk-badge-bg', min: CONTRAST_NORMAL_TEXT },
  // The focus ring is drawn outside the control (outline-offset), so its adjacent
  // background is the page or surface, never the accent fill of a button.
];
