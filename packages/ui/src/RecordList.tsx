/**
 * RecordList (Req 10, 16.2, 16.5, 16.7): searchable list of one collection.
 * Reads through useRecords, so it updates on store change with no reload.
 */

import { useId, useState } from 'react';
import type { FieldSpec, RecordData } from '@lantern-kit/core';

import { useRecords } from './hooks.js';
import { useLanternSchema } from './provider.js';
import { ValueView, formatTime } from './ValueView.js';

export interface RecordListProps {
  collection: string;
  onSelect?: ((record: RecordData) => void) | undefined;
}

function isEmptyText(v: unknown): boolean {
  return v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
}

export function RecordList({ collection, onSelect }: RecordListProps): JSX.Element {
  const schema = useLanternSchema();
  const [search, setSearch] = useState('');
  const records = useRecords(collection, { search });
  const searchId = useId();

  const fields: FieldSpec[] = schema.collections.find((c) => c.name === collection)?.fields ?? [];
  const textFields = fields.filter((f) => f.type === 'text');
  const photoFields = fields.filter((f) => f.type === 'photo');

  return (
    <div className="lk-list">
      <div className="lk-field">
        <label className="lk-field__label" htmlFor={searchId}>
          Search
        </label>
        <input
          id={searchId}
          className="lk-input"
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {records.length === 0 && search === '' ? (
        <p className="lk-list__empty">No records yet. Saved records will appear here.</p>
      ) : null}

      {records.length === 0 && search !== '' ? (
        <div className="lk-list__empty">
          <p>No records match “{search}”.</p>
          <button type="button" className="lk-button" onClick={() => setSearch('')}>
            Clear search
          </button>
        </div>
      ) : null}

      {records.length > 0 ? (
        <ul className="lk-list__rows">
          {records.map((rec) => {
            const titleField = textFields.find((f) => !isEmptyText(rec.values[f.name]));
            return (
              <li key={rec.id} className="lk-list__item">
                <button
                  type="button"
                  className="lk-list__row"
                  onClick={() => onSelect?.(rec)}
                >
                  <span className="lk-list__title">
                    {titleField !== undefined ? (
                      <ValueView field={titleField} value={rec.values[titleField.name]} />
                    ) : (
                      'Untitled record'
                    )}
                  </span>
                  {photoFields.map((f) =>
                    isEmptyText(rec.values[f.name]) ? null : (
                      <ValueView key={f.name} field={f} value={rec.values[f.name]} />
                    ),
                  )}
                  <span className="lk-list__meta">
                    Updated by {rec.updatedBy} at {formatTime(rec.updatedAt)}
                  </span>
                  {rec.mergedFields.length > 0 ? (
                    <span className="lk-badge">merged</span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
