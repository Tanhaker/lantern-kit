/**
 * RecordHistory (Req 11, 16.2, 16.5, 16.6): newest-first timeline with a
 * Restore button per entry. Restores write locally and never wait on the network.
 */

import { useState } from 'react';
import type { FieldSpec } from '@lantern-kit/core';

import { useHistory } from './hooks.js';
import { useLantern, useLanternSchema } from './provider.js';
import { ValueView, formatTime } from './ValueView.js';

export interface RecordHistoryProps {
  collection: string;
  id: string;
  /** Which side of an entry "Restore" writes back. Defaults to 'newValue'. */
  restoreWhich?: 'newValue' | 'oldValue' | undefined;
}

export function RecordHistory({ collection, id, restoreWhich }: RecordHistoryProps): JSX.Element {
  const { store } = useLantern();
  const schema = useLanternSchema();
  const { entries, mergedFields } = useHistory(collection, id);
  const [announcement, setAnnouncement] = useState('');
  const [error, setError] = useState<string | null>(null);

  const fields: FieldSpec[] = schema.collections.find((c) => c.name === collection)?.fields ?? [];
  const specOf = (name: string): FieldSpec =>
    fields.find((f) => f.name === name) ?? { name, type: 'text', label: name, required: false };

  const restore = (index: number): void => {
    const result = store.restoreEntry(collection, id, index, { which: restoreWhich ?? 'newValue' });
    if ('kind' in result) {
      setAnnouncement('');
      switch (result.kind) {
        case 'SchemaWriteError':
          setError(`Restore failed: the value is not valid for ${result.field}. ${result.message}`);
          break;
        case 'NotFoundError':
          setError('Restore failed: this record was not found.');
          break;
        case 'HistoryIndexError':
          setError(`Restore failed: that history entry was not found. ${result.message}`);
          break;
      }
      return;
    }
    setError(null);
    setAnnouncement('Restored');
  };

  const mergedLabels = mergedFields.map((n) => specOf(n).label);
  // Newest first, but each entry keeps its index in getHistory order.
  const ordered = entries.map((entry, index) => ({ entry, index })).reverse();

  return (
    <div className="lk-history">
      <p className="lk-history__announce" role="status" aria-live="polite">
        {announcement}
      </p>
      {error !== null ? (
        <p role="alert" className="lk-form__error">
          {error}
        </p>
      ) : null}
      {mergedLabels.length > 0 ? (
        <p className="lk-history__summary">Merged fields: {mergedLabels.join(', ')}</p>
      ) : null}

      {entries.length === 0 ? (
        <p className="lk-list__empty">No changes recorded yet.</p>
      ) : (
        <ol className="lk-history__entries">
          {ordered.map(({ entry, index }) => {
            const spec = specOf(entry.field);
            return (
              <li key={index} className="lk-history__entry">
                <p className="lk-history__field">
                  <strong>{spec.label}</strong>
                  {mergedFields.includes(entry.field) ? (
                    <span className="lk-badge">merged</span>
                  ) : null}
                </p>
                <p>
                  From <ValueView field={spec} value={entry.oldValue} /> to{' '}
                  <ValueView field={spec} value={entry.newValue} />
                </p>
                <p className="lk-list__meta">
                  By {entry.by} at {formatTime(entry.at)}
                </p>
                <button
                  type="button"
                  className="lk-button"
                  onClick={() => restore(index)}
                >
                  Restore
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
