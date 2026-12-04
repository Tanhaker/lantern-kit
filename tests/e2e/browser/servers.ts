import { networkInterfaces } from 'node:os';

/** Ports used by the Playwright `webServer` entries (see ../playwright.config.ts). */
export const PORTS = {
  shelterPreview: 4601,
  surveyPreview: 4602,
  shelterDev: 4611,
  surveyDev: 4612,
} as const;

/** First non-internal IPv4 address, used as a non-secure plain-HTTP origin. */
export function lanAddress(): string | null {
  for (const list of Object.values(networkInterfaces())) {
    for (const nic of list ?? []) {
      if (nic.family === 'IPv4' && !nic.internal) return nic.address;
    }
  }
  return null;
}
