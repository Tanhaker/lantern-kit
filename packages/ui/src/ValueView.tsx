/**
 * Renders one field value through formatValue (Req 16). Photos become a
 * thumbnail with alt text, never the data URL as text. Values over 80
 * characters are cut with an ellipsis; the full text stays in `title`.
 */

import type { FieldSpec, FieldValue } from '@lantern-kit/core';

import { formatValue } from './format-value.js';

export const MAX_DISPLAY_CHARS = 80;

export interface ValueViewProps {
  field: FieldSpec;
  value: FieldValue | null | undefined;
}

export function ValueView({ field, value }: ValueViewProps): JSX.Element {
  const shown = formatValue(field, value);
  if (typeof shown !== 'string') {
    return typeof value === 'string' ? (
      <img className="lk-thumb" src={value} alt={shown.alt} />
    ) : (
      <span>empty</span>
    );
  }
  if (shown.length > MAX_DISPLAY_CHARS) {
    return <span title={shown}>{`${shown.slice(0, MAX_DISPLAY_CHARS)}…`}</span>;
  }
  return <span>{shown}</span>;
}

/** Fixed-format UTC time, so output does not depend on the device locale. */
export function formatTime(epochMs: number): string {
  return `${new Date(epochMs).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}
