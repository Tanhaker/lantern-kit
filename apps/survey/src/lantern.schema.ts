import type { SchemaSpec } from '@lantern-kit/core';

/**
 * Observation_Schema: one `observations` collection, seven fields.
 * `title` stays first so RecordList picks it as the row title.
 *
 * `satisfies` alone keeps the literal field types; `as const` would make
 * the arrays readonly and fail core's mutable SchemaSpec.
 */
export const observationSchema = {
  collections: [
    {
      name: 'observations',
      fields: [
        { name: 'title', type: 'text', label: 'Title', required: true },
        {
          name: 'category',
          type: 'select',
          label: 'Category',
          required: true,
          options: ['wildlife', 'plant', 'water', 'damage', 'other'],
        },
        { name: 'notes', type: 'longtext', label: 'Notes', required: false },
        { name: 'location', type: 'geo', label: 'Location', required: false },
        { name: 'photo', type: 'photo', label: 'Photo', required: false },
        {
          name: 'observedOn',
          type: 'date',
          label: 'Observed on',
          required: false,
        },
        { name: 'count', type: 'number', label: 'Count', required: false },
      ],
    },
  ],
} satisfies SchemaSpec;
