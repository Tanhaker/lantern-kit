# Lantern Kit

**An open-source skeleton for apps that keep working when the internet goes down, and never lose an edit.**

When a storm takes out the cell towers, most apps stop working and shelters go back to paper. Lantern Kit is a starter template where "works offline" and "two people can edit the same thing offline without losing anything" are the default, not a rewrite.

Two different apps are built on the same skeleton:

| App | What it does | Try it |
| --- | --- | --- |
| **Shelter Check-in** (`apps/shelter`) | Check in guests at a disaster shelter: household, bed, needs, status, notes | https://lantern-shelter.vercel.app |
| **Field Survey** (`apps/survey`) | Record field observations with GPS location and a photo | https://lantern-survey.vercel.app |

## Try it in one minute

1. Open https://lantern-shelter.vercel.app and tap **Create a new space** (a space is a shared team; its 16-character code is how a second phone joins).
2. Tap **New check-in** and add a guest.
3. Switch **Airplane mode** on in the app (or turn off your phone's internet). The lantern at the top says **Offline**.
4. Open the guest and change the bed. It saves at once, and the lantern shows **Offline, 1 change waiting**.
5. Reload the page while still offline. The app and your data are still there.
6. Go back online. The lantern says **All changes synced**. Open **History** on the guest: every edit is kept, and any of them can be restored.

To see two devices merge: open the same space on a second phone (**Join with a code**), take both offline, edit the same guest on both, then reconnect. Both edits survive: the record shows one, History shows both, and the field is marked **merged**.

## How it works

```
 apps/shelter   apps/survey         <- a schema + a few screens each
        \         /
     @lantern-kit/ui                 <- schema-driven React components
            |
     @lantern-kit/core               <- local-first data layer + sync client
            |
   POST /api/sync/:space             <- stateless relay (server/), Postgres
```

- **Saved on the device first.** Every write goes into a [Yjs](https://yjs.dev) CRDT document stored in IndexedDB. Nothing waits for the network.
- **No lost edits.** Concurrent edits from different devices merge automatically. Every field change is kept in an edit history; a **merged** flag shows when two values met, and any history entry can be restored.
- **Honest sync status.** The Sync Ghost (the lantern) only ever shows one of five true states: synced, pending (with a count), syncing, offline, error. It switches to offline the moment the connection drops, and a request that hangs on Wi-Fi with no internet is abandoned after 12 seconds instead of showing "syncing" forever.
- **Real airplane mode.** A switch that stops all sync traffic, proven by tests to make zero network calls.
- **Opens with no connection at all.** The app shell is a PWA precached by a service worker, so after the first visit it loads offline.
- **The server never reads your data.** It stores and relays opaque Yjs updates per space; it does not parse records.

## Build your own app

An app is a schema plus a few screens. This is the data definition of the Shelter app (`apps/shelter/src/lantern.schema.ts`, shortened):

```ts
export const guestSchema = {
  collections: [
    {
      name: 'guests',
      fields: [
        { name: 'fullName', type: 'text', label: 'Full name', required: true },
        { name: 'bed', type: 'text', label: 'Bed', required: false },
        { name: 'needs', type: 'multiselect', label: 'Needs', required: false,
          options: ['insulin', 'wheelchair', 'infant formula', 'oxygen', 'pet', 'dietary'] },
        { name: 'status', type: 'select', label: 'Status', required: true,
          options: ['checked-in', 'moved', 'departed'] },
        // ...
      ],
    },
  ],
} satisfies SchemaSpec;
```

Wrap the app in `<LanternProvider schema={...}>` and use the components: `SchemaForm`, `RecordList`, `RecordHistory`, `SyncGhost`, `OfflineToggle`, `JoinSpace`, `GeoField` and `PhotoField`. Field types: text, longtext, number, date, select, multiselect, geo, photo.

## Run it locally

Requires Node 20+ and a Postgres database for the sync server.

```bash
npm install
DATABASE_URL=postgres://... npx tsx server/src/http.ts   # sync server on :8787
npm run dev -w @lantern-kit/app-shelter                   # Shelter app (proxies /api to :8787)
npm run dev -w @lantern-kit/app-survey                    # Field Survey app
```

The apps work without the sync server too: everything is saved on the device and the lantern shows Offline.

The service worker only runs in a production build. To try offline reload locally, run `npm run build -w @lantern-kit/app-shelter`, then `npx vite preview` in `apps/shelter`.

## Tests

```bash
npm test                  # ~500 Vitest tests, incl. 22 fast-check property tests
npm run typecheck         # strict TypeScript across all packages
npm run test:e2e:browser  # Playwright: offline save in a real browser
```

Every merge and persistence rule is a property-based test with at least 200 runs and a fixed seed: convergence under any delivery order with duplicates, persistence round-trip, no lost edits, history only grows, honest status labels, and for the apps, no lost check-ins across two offline devices and concurrent edits keeping both values in history. The demo story (two offline phones, bed B-12 vs B-14, merge, Restore) is itself an automated test.

## Built with Kiro

The project was built spec-first in [Kiro](https://kiro.dev). Everything is in [`.kiro/`](.kiro):

- **Steering** (`.kiro/steering/`): product, tech and structure rules every spec follows (dependencies flow apps → ui → core, the status never lies, the server never reads record contents, no real personal data, a property test for any merge or persistence change).
- **Specs** (`.kiro/specs/`): `core-skeleton`, `ui-library`, `shelter-checkin` and `field-survey` (requirements → design → tasks), plus `offline-save-fix`, a bugfix spec whose first task is a real-browser Playwright exploration test.

## Repository layout

```
packages/core     local-first store, schema, history, sync client, spaces
packages/ui       React components, hooks, theme (contrast-tested tokens)
server            sync handler, memory and Postgres stores
apps/shelter      Shelter Check-in app
apps/survey       Field Survey app
deploy            Vercel function wrapper and build script
tests/e2e         end-to-end tests (Node and Playwright)
```

## License

[MIT](LICENSE). All names and data in tests and demos are fictional.
