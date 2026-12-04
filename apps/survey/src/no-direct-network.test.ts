/**
 * Static and runtime checks that survey screens never talk to the network
 * directly and never block on it (Req 8.4, 8.7, 11.9).
 */
import 'fake-indexeddb/auto';

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SpaceManager, type SpaceStorage } from '@lantern-kit/core';

import { SurveyApp } from './App.js';

const src = import.meta.dirname;

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...sourceFiles(p));
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}

/** Non-test sources only; test files and src/test/ helpers are excluded. */
function appSources(): string[] {
  return sourceFiles(src).filter(
    (f) => !/\.test\.(ts|tsx)$/.test(f) && !/[\\/]test[\\/]/.test(f),
  );
}

const NETWORK_CALL =
  /(?<![\w$.])fetch\s*\(|\bnew\s+XMLHttpRequest\b|\bXMLHttpRequest\s*\(|\bnew\s+WebSocket\s*\(|\bWebSocket\s*\(|\bsendBeacon\s*\(/;

/** Returns the network call expressions found in the given text. */
function networkCalls(text: string): string[] {
  const re = new RegExp(NETWORK_CALL.source, 'g');
  return [...text.matchAll(re)].map((m) => m[0]);
}

describe('no direct network access in survey sources', () => {
  it('scanner finds planted violations', () => {
    expect(networkCalls('const r = await fetch("/x");')).toHaveLength(1);
    expect(networkCalls('window.fetch("/x")')).toHaveLength(0);
    expect(networkCalls('new XMLHttpRequest()')).not.toHaveLength(0);
    expect(networkCalls('const s = new WebSocket(url)')).not.toHaveLength(0);
    expect(networkCalls('navigator.sendBeacon(u, d)')).not.toHaveLength(0);
    expect(networkCalls('const x = 1; // nothing here')).toHaveLength(0);
  });

  it('contains no fetch, XMLHttpRequest, WebSocket or sendBeacon calls', () => {
    const files = appSources();
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      expect(networkCalls(readFileSync(file, 'utf8')), file).toEqual([]);
    }
  });
});

const CODE = 'WHISPERFEN234567A';

function memoryStorage(): SpaceStorage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

function joinedManager(): SpaceManager {
  const m = new SpaceManager({ storage: memoryStorage() });
  const r = m.join(CODE, 'Caspar Spectre');
  if ('kind' in r) throw new Error(`join failed: ${r.message}`);
  return m;
}

describe('screens never block on a hung network', () => {
  beforeEach(() => {
    (globalThis as { IDBKeyRange?: unknown }).IDBKeyRange = IDBKeyRange;
    (globalThis as { indexedDB?: unknown }).indexedDB = new IDBFactory();
    window.location.hash = '';
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    window.location.hash = '';
  });

  it.each([
    ['list', '#/', 'Observations'],
    ['new observation', '#/new', 'New observation'],
    ['observation detail', '#/observation/abc', 'Observation details'],
  ])('renders the %s screen without progressbar or dialog', async (_n, hash, heading) => {
    window.location.hash = hash;
    const { container } = render(createElement(SurveyApp, { spaceManager: joinedManager() }));
    await screen.findByRole('heading', { level: 2, name: heading });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(container.querySelector('[role="progressbar"]')).toBeNull();
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(document.body.querySelector('[role="progressbar"], [role="dialog"]')).toBeNull();
  });
});
