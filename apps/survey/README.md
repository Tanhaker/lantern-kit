# Lantern Survey

Field Survey demo app for Lantern Kit. Observations are saved on the device first and synced later.

## Run the app

The sync server setup is the same as for the shelter app; see `apps/shelter/README.md`. The app works without the server, but sync needs it. The dev and preview servers proxy `/api` to `http://localhost:8787`.

From the repository root:

```sh
npm run dev -w @lantern-kit/app-survey        # dev server with the /api proxy
npm run build -w @lantern-kit/app-survey      # production build
npm run preview -w @lantern-kit/app-survey    # serve the build, with the /api proxy
npm run typecheck -w @lantern-kit/app-survey  # tsc --noEmit
npm test                                      # Vitest across all workspaces
```

To run only the survey tests: `npx vitest --run --project survey`.

## Working offline

After the first load, the app and the observations saved on the device reopen with no network. The service worker precaches the app shell.

Offline reload is checked by hand in a browser, not by automated tests: build and preview the app, load it once, then go offline and reload.

**Dev server limit:** `npm run dev` has no service worker, so reloading offline fails there (the browser shows its offline page). Always check offline reload with `npm run build -w @lantern-kit/app-survey` and `npm run preview -w @lantern-kit/app-survey`. Also open the app on `localhost` or `https`: on a plain-`http://` LAN address some browser features are missing, though saving records still works.

The in-app Airplane_Mode toggle stops `SyncClient` requests only. It does not stop the browser from loading the app shell.

## Deployment

Production deployment is separate and comes later.
