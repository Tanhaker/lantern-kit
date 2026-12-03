/**
 * @lantern-kit/core — shared types.
 *
 * Type-only module (Req 1.1, 1.2, 5.1) with a single runtime exception:
 * the `AirplaneModeError` class, which the airplane-mode fetch gate throws
 * (design §3.5). Everything else is types and interfaces only.
 */

// ---------------------------------------------------------------------------
// Schema (Req 1.1)
// ---------------------------------------------------------------------------

/** Field types a schema may declare (design §3.1). */
export type FieldType =
  | 'text'
  | 'longtext'
  | 'number'
  | 'select'
  | 'multiselect'
  | 'boolean'
  | 'date'
  | 'geo'
  | 'photo';

/**
 * A single field definition.
 *
 * `options` is required (>= 1 entry) for `select` / `multiselect` fields.
 */
export interface FieldSpec {
  /** Field key inside `RecordValues`; unique within its collection. */
  name: string;
  type: FieldType;
  /** Human-readable label shown by `@lantern-kit/ui` form components. */
  label: string;
  required: boolean;
  /** Choice list; must be present with >= 1 entry when type is select/multiselect. */
  options?: string[];
}

/** A named collection of fields. */
export interface CollectionSpec {
  name: string;
  fields: FieldSpec[];
}

/** The full app schema: a set of collections. */
export interface SchemaSpec {
  collections: CollectionSpec[];
}

// ---------------------------------------------------------------------------
// Values and records (Req 1.2)
// ---------------------------------------------------------------------------

/**
 * Value of a single field, keyed by field type:
 * - `text`, `longtext`, `select`, `photo` (data URL), `date` (ISO 8601 string)
 * - `number` for number fields
 * - `boolean` for boolean fields
 * - `string[]` for multiselect fields
 * - `{ lat, lng }` for geo fields
 * - `null` for "cleared / never set" on optional fields
 */
export type FieldValue =
  | string
  | number
  | boolean
  | string[]
  | { lat: number; lng: number }
  | null;

/** Schema fields keyed by field name. */
export type RecordValues = Record<string, FieldValue | undefined>;

/**
 * A record as read from the store.
 *
 * `mergedFields` is derived at read time: the list of field names whose values
 * came out of a merge (both sides edited) and should be surfaced to the user.
 */
export interface RecordData {
  id: string;
  createdAt: number;
  createdBy: string;
  updatedAt: number;
  updatedBy: string;
  /** Soft-delete flag; deleted records are hidden from normal reads. */
  deleted: boolean;
  /** Owning collection name. */
  collection: string;
  /** Raw values keyed by field name. */
  values: Record<string, FieldValue>;
  /** Field names whose values were merged from concurrent edits (read-time derived). */
  mergedFields: string[];
}

/** One entry in a field's edit history. */
export interface HistoryEntry {
  field: string;
  oldValue: FieldValue | null;
  newValue: FieldValue | null;
  /** Actor identifier (device/user). */
  by: string;
  /** Epoch millis. */
  at: number;
  /** Document revision the change was based on. */
  baseRev: number;
}

// ---------------------------------------------------------------------------
// Sync status (Req 5.1)
// ---------------------------------------------------------------------------

/**
 * Honest sync status shown to the user. Exactly these five states;
 * `pending` always carries a count of unsynced changes.
 */
export type SyncStatus =
  | { state: 'synced' }
  | { state: 'pending'; count: number }
  | { state: 'syncing' }
  | { state: 'offline' }
  | { state: 'error'; reason: string };

// ---------------------------------------------------------------------------
// Spaces (design §3.4)
// ---------------------------------------------------------------------------

/** A space (shelter / survey deployment) this device has joined. */
export interface SpaceInfo {
  /** Short join code, e.g. "SHELTER-42". */
  code: string;
  displayName: string;
  /** Epoch millis when this device joined the space. */
  joinedAt: number;
}

/** Rejected join: invalid space code or empty display name (Req 6.2). */
export interface SpaceCodeError {
  kind: 'SpaceCodeError';
  /** 'code' for a malformed space code, 'displayName' for an empty name. */
  field: 'code' | 'displayName';
  message: string;
}

// ---------------------------------------------------------------------------
// Errors (Req 1.3, 1.5)
// ---------------------------------------------------------------------------

/**
 * Schema parse failure. Names the invalid collection, field, and/or the
 * violated constraint so the developer can fix the schema definition.
 */
export interface SchemaError {
  kind: 'SchemaError';
  /** Collection containing the invalid definition, when known. */
  collection?: string;
  /** Field containing the invalid definition, when known. */
  field?: string;
  /** Machine-readable constraint id, e.g. 'select-needs-options'. */
  constraint: string;
  message: string;
}

/**
 * Record validation rejection on write. Names the failing field and the
 * violated constraint (e.g. 'required', 'type-mismatch', 'unknown-field').
 */
export interface SchemaWriteError {
  kind: 'SchemaWriteError';
  field: string;
  constraint: string;
  message: string;
}

/** Requested record (or collection) does not exist. */
export interface NotFoundError {
  kind: 'NotFoundError';
  collection: string;
  id: string;
}

/**
 * Thrown by the airplane-mode fetch gate when a network call is attempted
 * while airplane mode is on (design §3.5). The only runtime value in this
 * module; everything else is type-only.
 */
export class AirplaneModeError extends Error {
  readonly kind = 'AirplaneModeError' as const;

  constructor(message = 'Network calls are blocked: airplane mode is on.') {
    super(message);
    this.name = 'AirplaneModeError';
  }
}

/** Result of validating a record against a collection's field specs. */
export type ValidationResult =
  | { ok: true }
  | { ok: false; field: string; constraint: string };
