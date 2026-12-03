/**
 * Spaces (design §3.4): create/join a space by code, entirely on-device.
 * No accounts, logins, passwords, or network access (Req 6.1-6.4).
 */
import { fromBase64, toBase64 } from './codec.js';
import type { SpaceCodeError, SpaceInfo } from './types.js';

export const SPACES_KEY = 'lantern.spaces';
export const SPACE_CODE_PATTERN = /^[A-Z2-7]{10,}$/;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const CODE_LENGTH = 16;

/** Minimal Storage subset (localStorage). */
export interface SpaceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface SpaceManagerOptions {
  /** Defaults to `globalThis.localStorage` when present. */
  storage?: SpaceStorage | null;
  /** Defaults to `globalThis.crypto`. */
  crypto?: { getRandomValues(array: Uint8Array): unknown };
  now?: () => number;
}

/** Storage key for the last server state vector of a space (used by SyncClient). */
export function stateVectorKey(space: string): string {
  return `lantern.sync.sv.${space}`;
}

export function getLastServerStateVector(
  storage: SpaceStorage | null | undefined,
  space: string,
): Uint8Array | null {
  try {
    const raw = storage?.getItem(stateVectorKey(space)) ?? null;
    return raw === null ? null : fromBase64(raw);
  } catch {
    return null;
  }
}

export function setLastServerStateVector(
  storage: SpaceStorage | null | undefined,
  space: string,
  sv: Uint8Array,
): void {
  try {
    storage?.setItem(stateVectorKey(space), toBase64(sv));
  } catch {
    // Storage full or unavailable: next start re-downloads; no data lost.
  }
}

export function isValidSpaceCode(code: string): boolean {
  return SPACE_CODE_PATTERN.test(code);
}

function ambientStorage(): SpaceStorage | null {
  const s = (globalThis as { localStorage?: SpaceStorage }).localStorage;
  return s ?? null;
}

function isSpaceInfo(v: unknown): v is SpaceInfo {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.code === 'string' &&
    typeof o.displayName === 'string' &&
    typeof o.joinedAt === 'number'
  );
}

export class SpaceManager {
  private readonly storage: SpaceStorage | null;
  private readonly cryptoImpl: NonNullable<SpaceManagerOptions['crypto']>;
  private readonly now: () => number;

  constructor(opts: SpaceManagerOptions = {}) {
    this.storage = opts.storage !== undefined ? opts.storage : ambientStorage();
    this.cryptoImpl = opts.crypto ?? globalThis.crypto;
    this.now = opts.now ?? Date.now;
  }

  /** 16 random base32 chars. `byte & 31` is unbiased because 32 divides 256. */
  generateCode(): string {
    const bytes = new Uint8Array(CODE_LENGTH);
    this.cryptoImpl.getRandomValues(bytes);
    let out = '';
    for (const b of bytes) out += BASE32.charAt(b & 31);
    return out;
  }

  /** Validates and persists the space. Zero network. */
  join(code: string, displayName: string): SpaceInfo | SpaceCodeError {
    if (!isValidSpaceCode(code)) {
      return {
        kind: 'SpaceCodeError',
        field: 'code',
        message: 'Space code must be at least 10 characters: A-Z and 2-7 only.',
      };
    }
    const name = displayName.trim();
    if (name === '') {
      return {
        kind: 'SpaceCodeError',
        field: 'displayName',
        message: 'Display name must not be empty.',
      };
    }
    const info: SpaceInfo = { code, displayName: name, joinedAt: this.now() };
    const rest = this.list().filter((s) => s.code !== code);
    // Most recently joined goes last; current() returns it.
    this.save([...rest, info]);
    return info;
  }

  /** The most recently joined space, or null. Survives relaunch (Req 6.4). */
  current(): SpaceInfo | null {
    const all = this.list();
    return all.length > 0 ? (all[all.length - 1] ?? null) : null;
  }

  list(): SpaceInfo[] {
    try {
      const raw = this.storage?.getItem(SPACES_KEY) ?? null;
      if (raw === null) return [];
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter(isSpaceInfo) : [];
    } catch {
      return [];
    }
  }

  /** Removes the space entry. Local record data is not deleted. */
  leave(code: string): void {
    this.save(this.list().filter((s) => s.code !== code));
  }

  private save(spaces: SpaceInfo[]): void {
    this.storage?.setItem(SPACES_KEY, JSON.stringify(spaces));
  }
}
