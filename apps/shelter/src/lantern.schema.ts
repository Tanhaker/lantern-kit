import type { SchemaSpec } from '@lantern-kit/core';

/**
 * Guest_Schema: one `guests` collection, seven fields.
 * `fullName` stays first so RecordList picks it as the row title.
 * No photo or geo field (Req 2.9).
 *
 * Core's SchemaSpec uses mutable arrays, so `as const` (readonly tuples)
 * would not satisfy it; `satisfies` alone keeps the literal field types.
 */
export const guestSchema = {
  collections: [
    {
      name: 'guests',
      fields: [
        { name: 'fullName', type: 'text', label: 'Full name', required: true },
        {
          name: 'householdSize',
          type: 'number',
          label: 'Household size',
          required: false,
        },
        { name: 'bed', type: 'text', label: 'Bed', required: false },
        {
          name: 'needs',
          type: 'multiselect',
          label: 'Needs',
          required: false,
          options: [
            'insulin',
            'wheelchair',
            'infant formula',
            'oxygen',
            'pet',
            'dietary',
          ],
        },
        { name: 'arrivedOn', type: 'date', label: 'Arrived on', required: false },
        {
          name: 'status',
          type: 'select',
          label: 'Status',
          required: true,
          options: ['checked-in', 'moved', 'departed'],
        },
        { name: 'notes', type: 'longtext', label: 'Notes', required: false },
      ],
    },
  ],
} satisfies SchemaSpec;
