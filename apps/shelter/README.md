# Lantern Shelter

Shelter Check-in demo app for Lantern Kit. Guests are saved on the device first and synced later.

## Run the sync server

The app works without the server, but sync needs it. The server stores opaque Yjs updates in Postgres.

The server workspace has no `start` script. Its entry file `server/src/http.ts` starts the server when run directly. Node cannot run it as is, because the sources import `.js` specifiers that point at `.ts` files, so use a TypeScript runner such as `tsx`. `tsx` is not a dependency of this repo; `npx` fetches it on first use.

From the repository root (PowerShell):

```powershell
$env:DATABASE_URL = "postgres://user:password@localhost:5432/lantern"
npx tsx server/src/http.ts
```

`DATABASE_URL` is required. The server listens on port `8787` unless `PORT` is set. The app's dev and preview servers proxy `/api` to `http://localhost:8787`, so keep the default port.

## Run the app

From the repository root:

```sh
npm run dev -w @lantern-kit/app-shelter        # dev server with the /api proxy
npm run build -w @lantern-kit/app-shelter      # production build
npm run preview -w @lantern-kit/app-shelter    # serve the build, with the /api proxy
npm run typecheck -w @lantern-kit/app-shelter  # tsc --noEmit
npm test                                       # Vitest across all workspaces
```

To run only the shelter tests: `npx vitest --run --project shelter`.

## Working offline

After the first load, the app and the guests saved on the device reopen with no network. The service worker precaches the app shell, and guests live in the device's local storage.

Offline reload is checked by hand in a browser, not by automated tests: build and preview the app, load it once, then go offline (browser dev tools or system network off) and reload. The app and saved guests should still open.

**Dev server limit:** `npm run dev` has no service worker, so reloading offline fails there (the browser shows its offline page). Always check offline reload with `npm run build -w @lantern-kit/app-shelter` and `npm run preview -w @lantern-kit/app-shelter`. Also open the app on `localhost` or `https`: on a plain-`http://` LAN address some browser features are missing, though saving records still works.

The in-app Airplane_Mode toggle stops `SyncClient` requests only. It does not stop the browser from loading the app shell, and it is not persisted across reloads, so it starts off after each reload.

## Deployment

Production deployment is separate and comes later. The plan is a function at `/api/sync/[space]` that wraps the existing server handler (`serverlessHandler` in `server/src/http.ts`). `ShelterApp` defaults `serverUrl` to `''`, so the app calls same-origin `/api/sync/<space>` in development, preview, and production.
