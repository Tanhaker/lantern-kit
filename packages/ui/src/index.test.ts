import { describe, expect, it } from 'vitest';
import * as ui from './index.js';

describe('@lantern-kit/ui barrel', () => {
  it('exports token constants and contrastRatio', () => {
    expect(ui.TOKEN_ACCENT).toBe('--lk-accent');
    expect(ui.TOKEN_TOUCH_MIN).toBe('--lk-touch-min');
    expect(ui.CONTRAST_PAIRS.length).toBeGreaterThan(0);
    expect(ui.contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
  });
});

describe('barrel completeness', () => {
  it('exports every component, hook, and pure helper', () => {
    const names = [
      'LanternProvider', 'useLantern',
      'SchemaForm', 'GeoField', 'PhotoField', 'RecordList', 'RecordHistory',
      'SyncGhost', 'OfflineToggle', 'JoinSpace',
      'useRecords', 'useRecord', 'useHistory', 'useSyncStatus',
      'statusLabel', 'toFormInput', 'fromFormInput', 'buildValues',
      'formatValue', 'compressPhoto', 'contrastRatio',
    ];
    for (const n of names) {
      expect(typeof (ui as Record<string, unknown>)[n], n).toBe('function');
    }
  });
});
