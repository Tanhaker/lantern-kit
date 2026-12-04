/**
 * SchemaForm: renders one CollectionSpec as an editable form (Req 7).
 *
 * State: `current` (what the controls show), `initial` (baseline for
 * buildValues; null in create mode), and `dirty` (fields the user edited).
 * In update mode the record may arrive after mount, so seeding is driven by
 * useRecord. A later record change refreshes every non-dirty field and never
 * overwrites one the user edited. Saves call the LocalStore synchronously and
 * never wait on the network.
 */
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { FieldSpec, RecordData, SchemaSpec } from '@lantern-kit/core';

import { buildValues, toFormInput, type FormInput } from './form-values.js';
import { GeoField, type GetPosition } from './GeoField.js';
import { PhotoField } from './PhotoField.js';
import type { PhotoEncoder } from './compress-photo.js';
import { useRecord } from './hooks.js';
import { useLantern, useLanternSchema } from './provider.js';

export interface SchemaFormProps {
  collection: string;
  /** Update mode: edit this record. Omit to create. */
  recordId?: string;
  onSaved?: (record: RecordData) => void;
  /** Injectable geolocation source, passed to geo fields. */
  getPosition?: GetPosition | undefined;
  /** Injectable photo encoder, passed to photo fields. */
  encoder?: PhotoEncoder | undefined;
}

type Inputs = Record<string, FormInput>;

function emptyInputs(fields: FieldSpec[]): Inputs {
  const out: Inputs = {};
  for (const f of fields) out[f.name] = toFormInput(f, null);
  return out;
}

function recordInputs(fields: FieldSpec[], record: RecordData): Inputs {
  const out: Inputs = {};
  for (const f of fields) out[f.name] = toFormInput(f, record.values[f.name] ?? null);
  return out;
}

function same(a: FormInput | undefined, b: FormInput | undefined): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function collectionFields(schema: SchemaSpec, collection: string): FieldSpec[] {
  return schema.collections.find((c) => c.name === collection)?.fields ?? [];
}

export function SchemaForm(props: SchemaFormProps): JSX.Element {
  const { collection, recordId, onSaved, getPosition, encoder } = props;
  const { store } = useLantern();
  const schema = useLanternSchema();
  const fields = collectionFields(schema, collection);
  const isUpdate = recordId !== undefined;
  const record = useRecord(collection, recordId ?? '');
  const formId = useId();

  const [current, setCurrent] = useState<Inputs>(() =>
    isUpdate && record !== null ? recordInputs(fields, record) : emptyInputs(fields),
  );
  const [initial, setInitial] = useState<Inputs | null>(() => {
    if (!isUpdate) return null;
    return record !== null ? recordInputs(fields, record) : null;
  });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const dirty = useRef<Set<string>>(new Set());
  const seeded = useRef(isUpdate && record !== null);
  const wrappers = useRef<Map<string, HTMLElement>>(new Map());
  const pendingFocus = useRef(false);

  // Late-record seeding and remote-change merging.
  useEffect(() => {
    if (!isUpdate || record === null) return;
    const next = recordInputs(fields, record);
    if (!seeded.current) {
      seeded.current = true;
      setInitial(next);
      setCurrent(next);
      return;
    }
    const keep = dirty.current;
    const refresh = (prev: Inputs): Inputs => {
      const out = { ...prev };
      for (const f of fields) if (!keep.has(f.name)) out[f.name] = next[f.name] as FormInput;
      return out;
    };
    setInitial((prev) => (prev === null ? next : refresh(prev)));
    setCurrent(refresh);
    // `fields` is derived from the schema, which is fixed for the provider's life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [record]);

  // After a failed save, move focus to the first errored field in schema order.
  useEffect(() => {
    if (!pendingFocus.current) return;
    pendingFocus.current = false;
    for (const f of fields) {
      if (fieldErrors[f.name] === undefined) continue;
      const el = wrappers.current.get(f.name)?.querySelector<HTMLElement>('input, select, textarea');
      el?.focus();
      return;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fieldErrors]);

  const edit = (field: FieldSpec, value: FormInput): void => {
    setCurrent((prev) => ({ ...prev, [field.name]: value }));
    if (isUpdate && initial !== null && same(value, initial[field.name])) {
      dirty.current.delete(field.name);
    } else {
      dirty.current.add(field.name);
    }
    setFieldErrors((prev) => {
      if (prev[field.name] === undefined) return prev;
      const { [field.name]: _removed, ...rest } = prev;
      return rest;
    });
  };

  const submit = (e: FormEvent): void => {
    e.preventDefault();
    if (isUpdate && initial === null) return;
    const values = buildValues(fields, current, initial);
    let result: ReturnType<typeof store.create> | ReturnType<typeof store.update>;
    try {
      result = isUpdate
        ? store.update(collection, recordId, values)
        : store.create(collection, values);
    } catch {
      // Never fail silently: keep what the user typed and say it was not saved.
      setFieldErrors({});
      setFormError(
        'Could not save on this device. Nothing was saved. Your entries are still here. Try Save again.',
      );
      return;
    }

    if ('kind' in result) {
      if (result.kind === 'SchemaWriteError') {
        if (fields.some((f) => f.name === result.field)) {
          setFormError(null);
          setFieldErrors({ [result.field]: result.message });
          pendingFocus.current = true;
        } else {
          setFieldErrors({});
          setFormError(result.message);
        }
      } else {
        setFieldErrors({});
        setFormError('This record could not be found. It may have been deleted.');
      }
      return;
    }

    setFieldErrors({});
    setFormError(null);
    dirty.current.clear();
    if (isUpdate) {
      const saved = recordInputs(fields, result);
      setInitial(saved);
      setCurrent(saved);
    } else {
      setCurrent(emptyInputs(fields));
    }
    onSaved?.(result);
  };

  const renderField = (field: FieldSpec): ReactNode => {
    const value = current[field.name] ?? toFormInput(field, null);
    const id = `${formId}-${field.name}`;
    const errorId = `${id}-error`;
    const message = fieldErrors[field.name];
    const describedBy = message !== undefined ? errorId : undefined;
    const invalid = message !== undefined ? true : undefined;
    const req = field.required;
    const required = req ? <span className="lk-field__required"> required</span> : null;
    const aria = {
      'aria-required': req ? true : undefined,
      'aria-invalid': invalid,
      'aria-describedby': describedBy,
    } as const;

    let control: ReactNode;
    switch (field.type) {
      case 'text':
        control = (
          <>
            <label htmlFor={id} className="lk-field__label">
              {field.label}
              {required}
            </label>
            <input
              id={id}
              className="lk-input"
              type="text"
              value={value as string}
              onChange={(e) => edit(field, e.target.value)}
              {...aria}
            />
          </>
        );
        break;
      case 'longtext':
        control = (
          <>
            <label htmlFor={id} className="lk-field__label">
              {field.label}
              {required}
            </label>
            <textarea
              id={id}
              className="lk-input lk-textarea"
              rows={4}
              value={value as string}
              onChange={(e) => edit(field, e.target.value)}
              {...aria}
            />
          </>
        );
        break;
      case 'number':
        control = (
          <>
            <label htmlFor={id} className="lk-field__label">
              {field.label}
              {required}
            </label>
            <input
              id={id}
              className="lk-input"
              type="number"
              step="any"
              inputMode="decimal"
              value={value as string}
              onChange={(e) => edit(field, e.target.value)}
              {...aria}
            />
          </>
        );
        break;
      case 'select':
        control = (
          <>
            <label htmlFor={id} className="lk-field__label">
              {field.label}
              {required}
            </label>
            <select
              id={id}
              className="lk-input"
              value={value as string}
              onChange={(e) => edit(field, e.target.value)}
              {...aria}
            >
              <option value="">Choose one</option>
              {(field.options ?? []).map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          </>
        );
        break;
      case 'multiselect': {
        const chosen = value as string[];
        control = (
          // aria-required is not formally defined for role=group; the visible
          // "required" text carries the meaning for assistive tech reading the legend.
          <fieldset className="lk-group" {...aria}>
            <legend className="lk-field__label">
              {field.label}
              {required}
            </legend>
            {(field.options ?? []).map((o) => (
              <label key={o} className="lk-check">
                <input
                  type="checkbox"
                  className="lk-check__input"
                  checked={chosen.includes(o)}
                  onChange={(e) =>
                    edit(
                      field,
                      e.target.checked ? [...chosen, o] : chosen.filter((x) => x !== o),
                    )
                  }
                />
                <span>{o}</span>
              </label>
            ))}
          </fieldset>
        );
        break;
      }
      case 'boolean':
        control = (
          <label className="lk-check">
            <input
              id={id}
              type="checkbox"
              className="lk-check__input"
              checked={value as boolean}
              onChange={(e) => edit(field, e.target.checked)}
              {...aria}
            />
            <span>
              {field.label}
              {required}
            </span>
          </label>
        );
        break;
      case 'date':
        control = (
          <>
            <label htmlFor={id} className="lk-field__label">
              {field.label}
              {required}
              <span className="lk-field__hint"> (YYYY-MM-DD)</span>
            </label>
            <input
              id={id}
              className="lk-input"
              type="date"
              value={value as string}
              onChange={(e) => edit(field, e.target.value)}
              {...aria}
            />
          </>
        );
        break;
      case 'geo':
        control = (
          <GeoField
            label={field.label}
            required={req}
            value={value as { lat: string; lng: string }}
            onChange={(v) => edit(field, v)}
            getPosition={getPosition}
            describedBy={describedBy}
            invalid={invalid}
          />
        );
        break;
      case 'photo':
        control = (
          <PhotoField
            label={field.label}
            required={req}
            value={value as string}
            onChange={(v) => edit(field, v)}
            encoder={encoder}
            describedBy={describedBy}
            invalid={invalid}
          />
        );
        break;
    }

    return (
      <div
        key={field.name}
        className="lk-field"
        data-field={field.name}
        ref={(el) => {
          if (el === null) wrappers.current.delete(field.name);
          else wrappers.current.set(field.name, el);
        }}
      >
        {control}
        {message !== undefined ? (
          <p id={errorId} className="lk-field__error">
            {message}
          </p>
        ) : null}
      </div>
    );
  };

  return (
    <form className="lk-form" onSubmit={submit} noValidate>
      {formError !== null ? (
        <p role="alert" className="lk-form__error">
          {formError}
        </p>
      ) : null}
      {fields.map(renderField)}
      <button
        type="submit"
        className="lk-button lk-button--primary"
        disabled={isUpdate && initial === null}
      >
        Save
      </button>
    </form>
  );
}
