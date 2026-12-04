import { defineConfig } from 'vitest/config';

/**
 * Root test entry (Req 7.1): `npm test` runs Vitest across all workspaces.
 * Each project is defined by its own vitest.config.ts.
 */
export default defineConfig({
  test: {
    projects: [
      'packages/core/vitest.config.ts',
      'packages/ui/vitest.config.ts',
      'server/vitest.config.ts',
      'apps/shelter/vitest.config.ts',
      'apps/survey/vitest.config.ts',
      'tests/e2e/vitest.config.ts',
    ],
  },
});
