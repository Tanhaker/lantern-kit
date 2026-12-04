# Design Document: Shelter Check-in

## Overview

This design covers `apps/shelter` (`@lantern-kit/app-shelter`): the thin React app that proves `@lantern-kit/core` and `@lantern-kit/ui` with a real disaster-shelter workflow. The app contributes a domain schema (`guests`, one collection, seven fields), a hash-based four-screen shell, a PWA manifest/service worker/icon script, and its own small two-device test helper. Every data, sync, status, and merge behaviour comes from Core (`LocalStore`, `SyncClient`, `SpaceManager`) and the UI_Library (`LanternProvider`, `JoinSpace`, `SyncGhost`, `OfflineToggle`, `RecordList`, `SchemaForm`, `RecordHistory`). The one accepted shared-code change — an additive `RecordList` prop for the optional "Possible match" badge (Requirement 15.8) — is its own task with its own tests in `packages/ui`, isolated from the rest of this design.

Every action completes on the device. The app never awaits a network response to finish a user-visible action (Req 8), shows only the five honest sync states through `SyncGhost` (Req 9), and ships the airplane-mode toggle through `OfflineToggle` unchanged from the UI_Library. Correctness is proven by Vitest example tests (Req 11), two fast-check properties S1 and S2 built on an app-local two-device helper modeled on `packages/core/src/test/harness.ts` (Req 12, 13), a scripted demo-scenario test (Req 14), and a build smoke test that actually runs Vite (Req 10.10).

### Design decisions and rationale

| Decision | Rationale |
|---|---|
| Title is "Lantern Shelter" (fixed), with Grouped_Space_Code and "Volunteer: `<displayName>`" below it | `SpaceInfo.displayName` is the volunteer's own name, not a shelter name (Identified Gap 5, resolved). Showing it as "Volunteer: …" is honest about what the field means; grouping the code in 4s makes it readable aloud for a volunteer reading it to a teammate on another device. No Core change needed. |
| Hash-based routing, no router dependency | Three flat routes (`#/`, `#/check-in`, `#/guest/<id>`) need no nested matching, no data loading, and no code-splitting; `location.hash` plus `hashchange` is enough and keeps the dependency set minimal (steering: "adding a dependency needs a stronger reason than convenient"). |
| Screen_Heading gets `tabIndex={-1}` and explicit `.focus()` on every route change | Req 4.8/4.9: a programmatic focus move is the cheapest way to give screen-reader and keyboard users an announcement of "where am I now" without a router's built-in focus management. |
| One root `App` component owns the Hash_Route state; screens are plain function components reading `useLantern`/`useRecords`/`useRecord` directly | Keeps the app "thin" per steering: no new shared state layer, no context beyond what `LanternProvider` already provides. |
| Two_Device_Helper is app-local, not exported, modeled on `packages/core/src/test/harness.ts` but far smaller (2 fixed replicas, no partition schedule) | Identified Gap 4: the Core harness is schema-specific and not exported. Reimplementing only what Requirements 12–14 need (create two `LocalStore`s over the Guest_Schema, exchange emitted Yjs updates with random order/duplication) avoids a Core change while reusing the same proven exchange technique. |
| Icon generation: a standalone Node script using only `node:zlib` (`deflateSync`) to hand-assemble PNG chunks | Req 10.4 / tech steering ("prefer platform APIs… over wrappers"; "adding a dependency needs a stronger reason than convenient"). A flat-colour lantern glyph at two fixed sizes does not need a general image codec — a minimal PNG encoder (IHDR + one IDAT of raw RGBA scanlines, deflate-compressed, + IEND, with correct CRC32s) is well-understood and self-contained. |
| PWA `theme_color` and `background_color` both read from `--lk-bg` | Req 10.2 (resolved): keeps the browser chrome and splash screen the same near-black as the app background, so there is only one colour decision to keep in sync with the theme, not two. |
| Build smoke test lives in its own file (`build-smoke.test.ts`) with its own 120s timeout | A real `vite build` takes longer than the rest of the suite; isolating it keeps the default Vitest timeout untouched for every other file and makes the one slow test easy to skip/filter in CI if ever needed. |
| `apps/shelter/README.md` notes production deployment as a separate, later concern | Out of scope (steering + Resolved Decision 4): the server's own route shape (`POST /api/sync/:space`) maps directly onto a future Vercel function at `/api/sync/[space]`, but wiring that up is a different spec. A short, accurate note avoids silence without scope creep. |

## Architecture

```mermaid
flowchart TB
  subgraph ShelterApp["apps/shelter"]
    Main["main.tsx"]
    App["App.tsx (root: LanternProvider + Hash_Route state)"]
    Shell["AppShell.tsx (header: title, Grouped_Space_Code, Volunteer line, SyncGhost, OfflineToggle)"]
    Nav["route.ts (pure: parseHashRoute / routeToHash)"]
    Screens["GuestListScreen / CheckInScreen / GuestDetailScreen"]
    Schema["lantern.schema.ts (Guest_Schema)"]
    Match["possible-match.ts (normaliseName, possibleMatchIds — Req 15)"]
    Helper["test/two-device-helper.ts (test-only)"]
    Main --> App
    App --> Shell
    App --> Screens
    App --> Nav
    Screens --> Schema
    Screens --> Match
  end
  subgraph UI["@lantern-kit/ui"]
    Provider["LanternProvider"]
    Comp["JoinSpace, SyncGhost, OfflineToggle, RecordList, SchemaForm, RecordHistory"]
  end
  subgraph Core["@lantern-kit/core"]
    LS["LocalStore"]
    SC["SyncClient"]
    SM["SpaceManager"]
  end
  App -- "schema=Guest_Schema" --> Provider
  Shell --> Comp
  Screens --> Comp
  Provider --> LS
  Provider --> SC
  Provider --> SM
  Comp --> LS
  Comp --> SC
  Helper -- "test only" --> LS

  subgraph Dev["npm run dev / preview"]
    Vite["Vite dev server"]
    Proxy["/api/* proxy"]
  end
  Vite --> Proxy
  Proxy -- "http://localhost:8787" --> Server["server (unchanged)"]
  SC -- "POST /api/sync/:space" --> Proxy
```

Dependency direction (steering): `apps/shelter → @lantern-kit/ui → @lantern-kit/core → external deps`. The Shelter_App imports Core and the UI_Library by package name only (Req 1.3) and nothing imports the Shelter_App back.

### File layout, `apps/shelter`

| Path | Responsibility |
|---|---|
| `package.json` | Workspace manifest: `@lantern-kit/app-shelter`, scripts `dev`/`build`/`preview`/`typecheck` (Req 1.4). |
| `vite.config.ts` | React plugin, `vite-plugin-pwa`, `/api` dev/preview proxy to `http://localhost:8787` (Req 8.2). |
| `vitest.config.ts` | jsdom project, `src/test/setup.ts`, `src/**/*.test.{ts,tsx}` (Req 1.7). |
| `tsconfig.json` | Extends `tsconfig.base.json`, same shape as `packages/ui/tsconfig.json` (Bundler resolution, DOM libs, `react-jsx`). |
| `index.html` | Vite entry; mounts `#root`; linked manifest via `vite-plugin-pwa`. |
| `README.md` | Run/build/test commands; the production-deployment note (Req 8.8). |
| `src/main.tsx` | Mounts `<App />`, imports `@lantern-kit/ui/theme.css` (Req 1.11), sets `document.title` (Req 3.7). |
| `src/App.tsx` | Root component (design §3.1): `LanternProviderProps` passthrough, `Hash_Route` state, Screen_Heading focus management. |
| `src/AppShell.tsx` | Header landmark: `h1` "Lantern Shelter", Grouped_Space_Code line, Volunteer line, `SyncGhost`, `OfflineToggle` (Req 3.6, 4.1, 4.12). |
| `src/route.ts` | Pure: `parseHashRoute(hash): Route`, `routeToHash(route): string`, `groupSpaceCode(code): string` (design §3.3). |
| `src/lantern.schema.ts` | Guest_Schema (design §3.2). |
| `src/screens/GuestListScreen.tsx` | Req 5. |
| `src/screens/CheckInScreen.tsx` | Req 6. |
| `src/screens/GuestDetailScreen.tsx` | Req 7. |
| `src/possible-match.ts` | `normaliseName`, `possibleMatchIds` (Req 15.1–15.2), pure, no React. |
| `src/scripts/make-icons.mjs` | Node script, run at build/dev-setup time, writes `public/icons/*.png` (Req 10.4). |
| `public/icons/` | Generated PNG output of the script (checked in or generated on demand — see §3.6). |
| `src/test/two-device-helper.ts` | Test-only two-replica harness (design §3.5), not exported. |
| `src/*.test.ts(x)` | Example tests (Req 11). |
| `src/s1-no-lost-checkins.prop.test.ts` | Property S1 (Req 12). |
| `src/s2-concurrent-edits.prop.test.ts` | Property S2 (Req 13). |
| `src/demo-scenario.test.ts` | Req 14. |
| `src/build-smoke.test.ts` | Req 10.10, own file, own 120s timeout. |

Root-level wiring changes (outside `apps/shelter`, each its own small edit):

- `package.json`: `workspaces` array gains `"apps/*"`; root `typecheck` script gains `&& npm run typecheck -w @lantern-kit/app-shelter` (Req 1.1, 1.8).
- `vitest.config.ts`: `projects` array gains `'apps/shelter/vitest.config.ts'` (Req 1.6).

## Components and Interfaces

### 3.1 Root component (`App.tsx`)

```ts
export interface ShelterAppProps {
  serverUrl?: string;              // default: '' (same-origin /api/sync/<space>)
  spaceManager?: SpaceManager;      // forwarded to LanternProvider
  initialAirplaneMode?: boolean;    // forwarded to LanternProvider
}

export function ShelterApp(props: ShelterAppProps): JSX.Element {
  // <LanternProvider schema={guestSchema} serverUrl={props.serverUrl ?? ''}
  //   spaceManager={props.spaceManager} initialAirplaneMode={props.initialAirplaneMode}>
  //   <ShelterShellAndRoutes />
  // </LanternProvider>
}
```

- Renders `LanternProvider` with no `joinFallback`, so the provider's own default `<JoinSpace />` is shown whenever `useLantern()` is not yet available (Req 3.1, 3.4) — `ShelterShellAndRoutes` lives entirely *inside* the provider and is therefore only mounted once a space is open, which is what makes Req 3.4 ("no App_Shell, Guest list, or other Screen" before a space exists) true by construction rather than by a manual check.
- `ShelterShellAndRoutes` owns the `Hash_Route` state:
  ```ts
  function ShelterShellAndRoutes(): JSX.Element {
    const [hash, setHash] = useState(() => window.location.hash);
    useEffect(() => {
      const onHashChange = () => setHash(window.location.hash);
      window.addEventListener('hashchange', onHashChange);
      return () => window.removeEventListener('hashchange', onHashChange);
    }, []);
    const route = parseHashRoute(hash);           // Req 4.3-4.6
    const headingRef = useRef<HTMLHeadingElement>(null);
    useEffect(() => {
      // Skip the very first mount so an initial deep link doesn't steal
      // focus from the document body before user input (Req 4.13).
      if (isFirstRender.current) { isFirstRender.current = false; return; }
      headingRef.current?.focus();
    }, [route.kind, route.id]);
    return (
      <>
        <AppShell />
        <main>{renderScreen(route, headingRef)}</main>
      </>
    );
  }
  ```
- Navigation is a plain `window.location.hash = routeToHash(route)` call, which fires `hashchange` and is picked up by the listener above — the same code path handles programmatic navigation (e.g. "New check-in" button) and the browser Back button (Req 4.7), satisfying Req 4.2 ("no router dependency").
- `document.title = 'Lantern Shelter'` is set once in `main.tsx` (Req 3.7), independent of the `h1`.

### 3.2 Guest_Schema (`lantern.schema.ts`)

```ts
export const guestSchema = {
  collections: [
    {
      name: 'guests',
      fields: [
        { name: 'fullName', type: 'text', label: 'Full name', required: true },
        { name: 'householdSize', type: 'number', label: 'Household size', required: false },
        { name: 'bed', type: 'text', label: 'Bed', required: false },
        {
          name: 'needs', type: 'multiselect', label: 'Needs', required: false,
          options: ['insulin', 'wheelchair', 'infant formula', 'oxygen', 'pet', 'dietary'],
        },
        { name: 'arrivedOn', type: 'date', label: 'Arrived on', required: false },
        {
          name: 'status', type: 'select', label: 'Status', required: true,
          options: ['checked-in', 'moved', 'departed'],
        },
        { name: 'notes', type: 'longtext', label: 'Notes', required: false },
      ],
    },
  ],
} as const satisfies SchemaSpec; // SchemaSpec from '@lantern-kit/core'
```

- `fullName` declared first, as required by Req 2.10 (RecordList's title-field heuristic picks the first non-empty `text` field — see `RecordList.tsx`'s `textFields.find(...)`).
- Passed to `LocalStore`/`LanternProvider` as the raw object; `parseSchema` (Core) validates it (Req 2.11) — covered by an example test, not reimplemented.
- No `photo`, no `geo` field (Req 2.9): the type system already prevents adding one by accident only if a developer checks the design, so Req 11.2's test is the actual enforcement.

### 3.3 Navigation (`route.ts`)

Pure, no React, no DOM except reading/writing `location.hash` from the caller:

```ts
export type Route =
  | { kind: 'list' }
  | { kind: 'check-in' }
  | { kind: 'guest'; id: string };

const GUEST_RE = /^#\/guest\/(.+)$/;

export function parseHashRoute(hash: string): Route {
  if (hash === '' || hash === '#' || hash === '#/') return { kind: 'list' };
  if (hash === '#/check-in') return { kind: 'check-in' };
  const m = GUEST_RE.exec(hash);
  if (m) return { kind: 'guest', id: decodeURIComponent(m[1]!) };
  return { kind: 'list' };               // Req 4.6: unknown route -> list
}

export function routeToHash(route: Route): string {
  switch (route.kind) {
    case 'list': return '#/';
    case 'check-in': return '#/check-in';
    case 'guest': return `#/guest/${encodeURIComponent(route.id)}`;
  }
}

/** "ABCDEFGHIJKLMNOP" -> "ABCD EFGH IJKL MNOP" (Req: Grouped_Space_Code). */
export function groupSpaceCode(code: string): string {
  return code.replace(/(.{4})(?=.)/g, '$1 ');
}
```

`groupSpaceCode` is a pure regex grouping function (no trailing space, works for any length — the final group may be short, matching the Glossary definition).

### 3.4 Screens

**`AppShell.tsx`** — `header` landmark (Req 4.12), rendered once inside the provider:

```tsx
function AppShell(): JSX.Element {
  const { space } = useLantern(); // @lantern-kit/ui re-export, or useLantern from ui barrel
  return (
    <header>
      <h1>Lantern Shelter</h1>
      <p>
        Space <span className="lk-join__code">{groupSpaceCode(space.code)}</span>
      </p>
      <p>Volunteer: {space.displayName}</p>
      <SyncGhost />
      <OfflineToggle />
    </header>
  );
}
```

Satisfies Req 3.6 (title + space code + volunteer line), 4.1 (SyncGhost/OfflineToggle on every screen, since `AppShell` renders once above the route switch, not per-screen).

**`GuestListScreen.tsx`** (Req 5):

```tsx
function GuestListScreen({ headingRef }: { headingRef: Ref<HTMLHeadingElement> }): JSX.Element {
  return (
    <>
      <h2 ref={headingRef} tabIndex={-1}>Guests</h2>
      <button type="button" className="lk-button lk-button--primary"
        onClick={() => { window.location.hash = routeToHash({ kind: 'check-in' }); }}>
        New check-in
      </button>
      <RecordList collection="guests"
        onSelect={(rec) => { window.location.hash = routeToHash({ kind: 'guest', id: rec.id }); }} />
    </>
  );
}
```

- `RecordList`'s own search box already filters text/longtext/select/multiselect/number fields case-insensitively (Req 5.4 is satisfied by the existing `useRecords({ search })` behaviour in `hooks.ts` — `SEARCHABLE` includes exactly those five types — no new code needed here beyond passing `collection="guests"`).
- The "merged" badge (Req 5.5) is `RecordList`'s existing `rec.mergedFields.length > 0` badge — unchanged.
- Req 5.6 (no-reload updates) is `useRecords`'s `useSyncExternalStore` wiring — unchanged, verified by an example test that creates a record through a second `LocalStore` handle and asserts the mounted list updates.

**`CheckInScreen.tsx`** (Req 6):

```tsx
function CheckInScreen({ headingRef }: { headingRef: Ref<HTMLHeadingElement> }): JSX.Element {
  return (
    <>
      <h2 ref={headingRef} tabIndex={-1}>New check-in</h2>
      <button type="button" className="lk-button" onClick={backToList}>Back to guest list</button>
      <SchemaForm collection="guests"
        onSaved={() => { window.location.hash = routeToHash({ kind: 'list' }); }} />
    </>
  );
}
```

- `SchemaForm` in create mode (no `recordId`) already renders one labelled control per field with "required" markers and inline field errors (Req 6.3, 6.4) — unchanged.
- Req 6.2/6.5/6.6: `onSaved` fires synchronously after `store.create` succeeds (no promise awaited — `SchemaForm.submit` calls `store.create` directly), so navigating on `onSaved` and then focusing `GuestListScreen`'s heading (handled by the shared route-change effect in §3.1) satisfies "announce by moving focus" with no extra code in this screen.
- Identified Gap 2 (no `initialValues`) means Status starts unselected each time; accepted per Requirements.

**`GuestDetailScreen.tsx`** (Req 7):

```tsx
function GuestDetailScreen({ id, headingRef }: { id: string; headingRef: Ref<HTMLHeadingElement> }): JSX.Element {
  const record = useRecord('guests', id);   // null while absent/tombstoned
  return (
    <>
      <h2 ref={headingRef} tabIndex={-1}>
        Guest details{record !== null ? `: ${record.values.fullName as string}` : ''}
      </h2>
      <button type="button" className="lk-button" onClick={backToList}>Back to guest list</button>
      {record === null ? (
        <p>This guest is not on this device yet</p>
      ) : (
        <>
          <SchemaForm collection="guests" recordId={id} />
          <RecordHistory collection="guests" id={id} />
        </>
      )}
    </>
  );
}
```

- Req 7.2 (partial writes, no history for unchanged fields): `SchemaForm`'s `buildValues(fields, current, initial)` already sends only dirty fields; `LocalStore.update` already appends history per written field only — unchanged.
- Req 7.3 (Restore writes a new edit, form reflects it): `RecordHistory`'s existing Restore button calls `store.restoreEntry`, and `SchemaForm`'s `useRecord`-driven effect re-seeds non-dirty fields on the next store notification — unchanged, verified by an example test.
- Req 7.4 (merged badge in history + field labels): `RecordHistory`'s existing `mergedFields` summary and per-entry badge — unchanged.
- Req 7.5/7.6 (missing-then-arrives): `useRecord` returns `null` until the record exists, then re-renders with the form once `LocalStore.subscribe` fires after a remote update lands — this screen's conditional on `record === null` is the only new code; the reactivity comes from Core/UI unchanged.
- Req 7.7 (remote update to an unedited field while the volunteer is mid-edit): already covered by `SchemaForm`'s "late-record seeding and remote-change merging" effect (`dirty` set is preserved, non-dirty fields refresh) — unchanged, re-verified here with the Guest_Schema instead of a generic one.
- Req 7.9: no delete control is rendered anywhere in this screen or any other.

### 3.5 Two_Device_Helper (`src/test/two-device-helper.ts`, test-only)

A minimal analogue of `packages/core/src/test/harness.ts` (Identified Gap 4), scoped to exactly what Requirements 12–14 need: two fixed replicas, no partitions, seeded shuffle for delivery order/duplication.

```ts
export interface TwoDevices {
  a: LocalStore;
  b: LocalStore;
  /** Delivers every update either side emitted since the last call, to the
   *  other side, in a seeded-random order with seeded-random duplication. */
  exchange(): void;
  close(): Promise<void>;
}

export async function createTwoDevices(opts: {
  schema: unknown;
  displayNames: readonly [string, string];
  seed?: number;
}): Promise<TwoDevices>;
```

- Implementation mirrors the harness's `outboxes` + `doc.on('update', ...)` + seeded `mulberry32` shuffle + `Y.applyUpdate(doc, update, 'remote')` pattern, but fixed at 2 replicas and with one `exchange()` method instead of `deliver`/`heal` (no partitions are needed for S1, S2, or the demo scenario — every scenario either keeps the two devices apart for a whole round or exchanges fully).
- Each replica gets its own `fake-indexeddb` `IDBFactory` instance and its own `LocalStore({ space, schema, displayName, indexedDbFactory })`, exactly as the Core harness does, so no global IndexedDB state leaks between tests.
- Not exported from `apps/shelter`'s public surface (there is none — it is a private workspace) and not added to Core, satisfying the Identified Gap 4 resolution.

### 3.6 PWA configuration and icon script

`vite.config.ts` (excerpt):

```ts
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',          // no app-code polling (Req 10.9)
      manifest: {
        name: 'Lantern Shelter',
        short_name: 'Lantern',             // <= 12 chars (Req 10.1)
        description: 'Offline-first shelter check-in for volunteers.',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        theme_color: LK_BG,                // read from theme.css at config time (Req 10.2)
        background_color: LK_BG,
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/^\/api\//],   // Req 10.6
        // Precaches index.html + every emitted JS/CSS + manifest + icons by default
        // (globPatterns covers the dist output; Req 10.5). No runtimeCaching entry
        // is added for /api/* (Req 10.7) — the default config adds none either.
      },
    }),
  ],
  server: { proxy: { '/api': 'http://localhost:8787' } },   // Req 8.2
  preview: { proxy: { '/api': 'http://localhost:8787' } },
});
```

- `LK_BG` is read once at config-load time by a tiny helper (`readLkBg(): string`) that does the same regex extraction the UI_Library's own contrast test already does on `theme.css` (`/--lk-bg\s*:\s*([^;]+);/`), so there is exactly one place in the repo that knows how to parse a token out of `theme.css`'s text, duplicated by necessity (build-config time vs. test time) but identical in approach.
- `vite-plugin-pwa`'s default Workbox `globPatterns` (`**/*.{js,css,html,ico,png,svg}`) already covers "every emitted JavaScript and CSS file" plus the manifest and icon PNGs placed under `public/icons/` (Vite copies `public/*` verbatim into `dist/`), so Req 10.5 needs no extra `globPatterns` override — verified directly by the build smoke test reading the generated `sw.js` precache manifest.

**`src/scripts/make-icons.mjs`** (Req 10.4):

- Node script (`node src/scripts/make-icons.mjs`, wired as a `predev`/`prebuild` step in `package.json`, or run once and checked in — the design leaves the choice to task execution, but either way the script itself ships and is tested).
- Draws a flat lantern glyph (amber `--lk-accent` lantern body on `--lk-bg` background, e.g. a simple rounded rectangle plus a flame triangle) directly into an RGBA byte buffer at 192×192 and 512×512 (and a third 512×512 "maskable" variant with extra safe-zone padding per the maskable icon spec), then encodes each buffer as a PNG using only `node:zlib`:
  1. Build the raw scanline buffer (each row prefixed with filter byte `0`).
  2. `zlib.deflateSync(rawScanlines)` for the IDAT payload.
  3. Hand-assemble the PNG byte stream: 8-byte signature, `IHDR` chunk (width, height, bit depth 8, color type 6 = RGBA), one `IDAT` chunk, `IEND` chunk — each chunk is `[length(4) | type(4) | data | crc32(4)]`, with a small self-contained CRC-32 implementation (standard polynomial table, no dependency).
- No image-processing dependency is added (Req 10.4); `sharp`, `canvas`, and `@vite-pwa/assets-generator` are all avoided per Resolved Decision 3.
- Unit-tested (Req 11, implicitly) by asserting the emitted bytes start with the PNG signature, that the `IHDR` chunk reports the requested width/height, and that re-decoding is not required — a byte-level structural check is enough since the script's only job is "produce a valid PNG of the right size with the right colours," which the PWA manifest test (Req 11.11) and build smoke test (Req 10.10) exercise end-to-end anyway.

## Data Models

`apps/shelter` introduces exactly one data model, the Guest_Schema's `guests` collection (§3.2), expressed entirely through Core's existing `FieldSpec`/`CollectionSpec`/`RecordValues`/`RecordData` types — no new persisted shape, no new Core or UI type. Its two UI-local, non-persisted shapes are:

```ts
// route.ts
type Route =
  | { kind: 'list' }
  | { kind: 'check-in' }
  | { kind: 'guest'; id: string };
```

```ts
// possible-match.ts (Req 15, optional)
// normaliseName(fullName: string): string
// possibleMatchIds(guests: readonly RecordData[]): ReadonlySet<string>
```

`normaliseName` trims, collapses internal whitespace runs to one space, and lower-cases (matching the Glossary's Normalised_Name definition exactly); `possibleMatchIds` groups guests by `normaliseName(guest.values.fullName as string)`, ignores the empty-string group (Req 15.2), and returns the union of every group with more than one member.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Both properties below reuse the Two_Device_Helper (§3.5) in place of the generic Core harness, because the property statements (Req 12, 13) are specific to the Guest_Schema's fields and to "no partitions, one final exchange" rather than the Core harness's general N-replica/partition-schedule model.

### Property 1: No lost check-ins (S1)

For all programmes of check-ins and field edits applied independently to two Devices sharing the Guest_Schema (each check-in using a generated fictional `fullName`/`status`, each edit targeting a Guest_Field the acting Device currently holds, including the case where both Devices check in guests sharing the same `fullName`), after the programme ends and the Two_Device_Helper performs one `exchange()` with a generated delivery order and duplicate deliveries, both Devices hold the identical set of Guest ids, every Guest created on either Device appears exactly once on both Devices, and no Guest holds a different count of history entries on the two Devices.

**Validates: Requirements 12.2, 12.3, 12.4, 12.5, 12.6**

### Property 2: Concurrent edits keep history and converge (S2)

For all Guests present on both Devices after an initial `exchange()`, and all pairs of edits — one per Device — to that Guest whose field sets are equal, disjoint, or overlapping, where each edit sets each of its fields to a value valid for that field: after a second `exchange()`, both Devices show identical values for every Guest_Field of that Guest; every value written by either edit appears as the `newValue` of a history entry for that Guest on both Devices; for every Guest_Field both edits wrote with different values, that field is in `getMergedFields` on both Devices; for every Guest_Field both edits wrote with equal values, both Devices show that value (no claim is made about `getMergedFields` for that field); and for every Guest_Field only one edit wrote, that edit's value is the current value on both Devices and that field is not in `getMergedFields` on either Device.

**Validates: Requirements 13.2, 13.3, 13.4, 13.5, 13.6, 13.7**

### Notes on scope (property reflection)

A third candidate property — "`groupSpaceCode` is a left-inverse-free but idempotent-on-already-grouped-input formatting function" — was considered and dropped: grouping a 16-character base32 code is a fixed-shape string transform with no merge/sync semantics, better covered by two or three unit examples (`"ABCDEFGHIJKLMNOP"` → `"ABCD EFGH IJKL MNOP"`, a 15-char code with a short final group) than by a property. The optional Req 15.6 properties for `normaliseName`/`possibleMatchIds` are not part of this section's numbering because Requirement 15 is implemented, tested, and reasoned about as its own optional, last-done unit (see Testing Strategy); their property statements are exactly Req 15.6's text and are written directly into `possible-match.prop.test.ts` when that task is done.

## Error Handling

- **Invalid schema at startup** — not expected to occur (the Guest_Schema is a fixed, tested literal), but if it ever did, `LanternProvider`'s existing schema-error boundary (an `role="alert"` element naming the invalid collection/field/constraint) handles it with no new code in this app.
- **`store.create`/`store.update` rejection (`SchemaWriteError`)** (Req 6.3) — `SchemaForm`'s existing field-error display and focus-to-first-error behaviour handles every rejection path; `CheckInScreen`/`GuestDetailScreen` add no error-handling code of their own.
- **Unknown Guest id in the Hash_Route** (Req 7.5) — `GuestDetailScreen`'s `record === null` branch renders the "not on this device yet" message and a "Back to guest list" button instead of throwing or rendering a blank form.
- **Unknown Hash_Route** (Req 4.6) — `parseHashRoute` returns `{ kind: 'list' }` for anything it does not recognise; there is no error state, only a safe default.
- **Sync failures (network down, non-2xx, timeout)** (Req 8.6) — entirely handled inside `SyncClient`/`SyncGhost`; this app adds no retry logic, no error dialog, and no blocking UI. The only app-level obligation is to never await a `SyncClient` call before completing a local action, which is true by construction since no screen calls into `SyncClient` directly at all (only `OfflineToggle` does, and only for the synchronous `setAirplaneMode`).
- **Icon script failure (e.g. disk write error)** — the script exits non-zero and leaves no partial files behind (it writes one file at a time after a successful `deflateSync`); a missing icon is caught by the PWA config test (Req 11.11) and the build smoke test (Req 10.10), not by runtime app code.
- **Clipboard/geolocation absence in `JoinSpace`** — out of scope for this app's error handling; those fallbacks live entirely in the UI_Library and are unchanged here.

## Testing Strategy

**Unit / example tests** (Vitest + `@testing-library/react` + jsdom + `fake-indexeddb` + mocked `fetch`, Fictional_Data only — Req 11.1):

- Schema shape and validation (Req 11.2, 11.3): `parseSchema` acceptance, the seven fields' types/required/options, `store.create` accept/reject cases.
- Check-in flow end to end against a `fetch` that never resolves (Req 11.4).
- Detail-screen single-field edit → exactly one new history entry for that field, none for others (Req 11.5).
- Route behaviour: each route, unknown route, `hashchange`, Back button, heading focus after each change (Req 11.6).
- "Not on this device yet" → replaced once the record arrives via a second `LocalStore` write applied as a Yjs update (Req 11.7).
- Airplane-mode-on full flow (check-in, edit, restore, search) asserting the mocked `fetch`'s call count stays 0 (Req 11.8).
- Airplane-mode-off with a rejecting `fetch` (`TypeError`): check-in/edit still complete; `SyncGhost` shows a non-synced state (Req 11.9).
- Static scan of `apps/shelter/src` non-test files for direct `fetch`/`XMLHttpRequest`/`WebSocket`/`sendBeacon` calls, same technique as `packages/ui/src/import-direction.test.ts`'s specifier-scanning approach but matching call expressions instead of import specifiers (Req 11.10).
- PWA config assertions: manifest fields from Req 10 criteria 1–3, including `theme_color === readLkBg()` (Req 11.11).
- Root component default `serverUrl` → request path `/api/sync/<space code>` (Req 11.12).
- `groupSpaceCode`, `parseHashRoute`/`routeToHash` round trip, and (when Req 15 is built) `normaliseName`/`possibleMatchIds` examples for "Wren Hollow" / " wren   HOLLOW " (Req 15.7).

**Property-based tests** (fast-check, `numRuns >= 200`, fixed seed, tagged with the property number — tech steering: "every data layer change that touches merge or persistence must be covered by a property-based test"):

- `src/s1-no-lost-checkins.prop.test.ts` — Property 1 (S1). Tag: `// Feature: shelter-checkin, Property 1: No lost check-ins`.
- `src/s2-concurrent-edits.prop.test.ts` — Property 2 (S2). Tag: `// Feature: shelter-checkin, Property 2: Concurrent edits keep history and converge`.
- `src/possible-match.prop.test.ts` (only if/when Req 15 is implemented) — `normaliseName` idempotence/case/whitespace-insensitivity and `possibleMatchIds` exactness, per Req 15.6.

**Demo scenario test** (Req 14): `src/demo-scenario.test.ts`, using the Two_Device_Helper with both `SyncClient`s' `fetchImpl` mocked and airplane mode on, scripting exactly the "Wren Hollow" story in Req 14.2–14.9 (create on Device A, offline edits on both sides, exchange, assert merge + pending count + history, restore, exchange again, assert final convergence, assert zero `fetch` calls throughout).

**Build smoke test** (Req 10.10): `src/build-smoke.test.ts`, its own file, `{ timeout: 120_000 }` on the test, running `vite build --outDir <os.tmpdir()/...>` via `execa`-free `node:child_process` (or the Vite JS API `build()` directly, pointed at a temp `outDir`), then asserting the manifest and service worker files exist, the precache manifest (read from the emitted `sw.js` or Workbox manifest) includes `index.html` and every emitted `.js`/`.css` file, and the manifest JSON satisfies Req 10 criteria 1–3 — followed by `fs.rm(tmpDir, { recursive: true, force: true })` in an `afterAll`/`finally` so no build artifact is left on disk (Resolved Decision: build-into-temp-dir-and-remove).

**Identified Gaps carried into this design** (from requirements.md, unchanged here, repeated for traceability):

1. **No per-row extension point in `RecordList`.** Accepted for Req 5/6 (no bed/status glance view). Requirement 15.8's additive `RecordList` prop is its own task in `packages/ui` (new optional prop, e.g. `rowBadges?: (record: RecordData) => ReactNode`, or equivalent), with its own unit tests, with zero change to `RecordList`'s existing rendering when the prop is omitted — not implemented as part of this app's own tasks, and not required for Requirements 1–14 to be complete.
2. **No `initialValues` in `SchemaForm`.** Accepted; `CheckInScreen` requires one extra Status selection per check-in.
3. **No numeric constraints in `FieldSpec`.** Accepted; `householdSize` has no `min`/`max`/integer enforcement.
4. **Core test harness not reusable.** Resolved by the app-local Two_Device_Helper (§3.5).
5. **Resolved: no shelter name in a space.** Resolved by the title design in §3.4 (`AppShell`) — no Core change.
6. **Airplane mode not persisted.** Accepted (`initialAirplaneMode` prop only).
7. **Airplane mode covers `SyncClient` only.** Accepted; documented limit.
8. **`LanternProvider` has no fetch injection.** Accepted; tests stub global `fetch`.

## Requirements Traceability

| Requirement | Design section |
|---|---|
| 1 (Workspace/Tooling) | File layout; root wiring changes |
| 2 (Domain Schema) | §3.2 |
| 3 (Join, Provider, Title) | §3.1 (root component), §3.4 (`AppShell`) |
| 4 (Shell/Navigation) | §3.1, §3.3, §3.4 |
| 5 (Guest List) | §3.4 `GuestListScreen` |
| 6 (Check-In) | §3.4 `CheckInScreen` |
| 7 (Guest Detail) | §3.4 `GuestDetailScreen` |
| 8 (Sync config/network independence) | Architecture (Vite proxy), Error Handling |
| 9 (Honest status/airplane mode) | §3.4 `AppShell` (unchanged `SyncGhost`/`OfflineToggle`) |
| 10 (PWA Shell) | §3.6 |
| 11 (Example tests) | Testing Strategy |
| 12 (Property S1) | §3.5, Correctness Properties §1 |
| 13 (Property S2) | §3.5, Correctness Properties §2 |
| 14 (Demo scenario) | §3.5, Testing Strategy |
| 15 (Possible Match Badge, optional) | Data Models, Correctness Properties (reflection), Testing Strategy, Identified Gap 1 |
