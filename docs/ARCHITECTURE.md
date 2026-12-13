# Architecture

How the rebuilt FPV Spot Finder (version 1.0) is put together. For the decisions behind it see
`DECISIONS.md`; for putting it live see `DEPLOY.md`; for how spots are scored see `SCORING.md`.

## Parts

```
apps/web/            the website: Vite + React + TypeScript + MapLibre GL
packages/scoring/    pure TypeScript, no browser APIs: OpenStreetMap query, parsing,
                     candidate spots, scoring, no-fly checks
supabase/            migrations, security rules (RLS) and their tests
functions/api/osm.ts Cloudflare Pages Function: the app's own OpenStreetMap helper (holds the
                     hosted Overpass key, see DEPLOY section 1b)
e2e/                 Playwright tests at iPhone SE, Android and desktop sizes, and a Lighthouse runner
test/functions/      unit tests for the Pages Function
docs/                BRIEF, SCORING, ARCHITECTURE, DEPLOY, DECISIONS
```

The old app (the single `index.html` at the repository root, with its icons, `sw.js` and
`supabase/schema.sql`) is untouched and keeps running from `main` until the owner switches over.

## The website (`apps/web`)

- `src/main.tsx` starts React, then, when the browser is idle, the offline cache (`public/sw.js`)
  and Sentry (`src/lib/monitor.ts`, only if `VITE_SENTRY_DSN` is set).
- `src/App.tsx` holds the app's state: the bottom sheet (spot card, profile, meetups, sign-in…),
  the map items, the user, and the "pending action" a guest started before signing in (kept in
  `sessionStorage` across the Google round trip, then finished on return).
- `src/map/MapView.tsx` is the only file that touches MapLibre. It is loaded as a separate chunk
  (about 300 kB compressed) after the first screen shows. Markers are clustered with supercluster;
  meetups and the dropped pin are never clustered.
- `src/lib/engine.ts` runs scans: map tiles in view → this browser's cache (IndexedDB) → the shared
  cache (Supabase `scan_tiles`) → OpenStreetMap, one tile at a time. `src/lib/overpass.ts` asks
  the site's own helper `/api/osm` first, sending only the question (a tile number, or up to 10
  spots), never a query; the helper builds the query and asks a hosted Overpass service with the
  key. If the helper is missing or has no key it says so (404/501) and the app goes straight to
  the free volunteer servers for the rest of the visit; if it is busy, the app waits, retries once,
  then tries the volunteers. Then it scores everything with
  `packages/scoring` and runs the detail check for the best spots.
- `src/lib/backend/` is the only code that talks to Supabase. `index.ts` picks `supabase.ts` (the
  real one) or `mock.ts` (an in-browser stand-in kept in `localStorage`, used by the e2e tests and
  for working offline: `VITE_BACKEND=mock`). Both implement the same `Backend` interface, so the
  app never knows which one it has.
- `src/strings.ts` has every user-facing text (English only; reason texts live with the scoring
  rules).
- `privacy/index.html` and `terms/index.html` are plain pages built next to the app
  (`/privacy/`, `/terms/`).
- `public/_headers` sets caching and safety headers on Cloudflare Pages; `.env.production` holds the
  public Supabase address and publishable key.

## The database (`supabase/`)

- `migrations/0001_v1_baseline.sql` is the old app's schema as it runs live today.
- `0002` adds accounts, reviews, saved spots, flights, settings, the shared scan cache, reports for
  anything, moderation functions and the guards that stop pilots changing moderation columns.
- `0003` adds meetups. `0004` (launch day only) hides everyone's moderator and ban flags.
- `tests/run.mjs` starts a throwaway Postgres 16 in Docker, loads small stand-ins for Supabase's
  `auth` and `storage` schemas (`tests/stubs.sql`), applies every migration in order and runs each
  `tests/NN_*.sql` file. Each check prints `PASS …`; any failure stops the run.

## Running it

```
npm ci                    # once, at the repository root (one node_modules for everything)
npm run dev               # the site on http://localhost:5173 (the live database)
npm run dev -w apps/web -- --mode mock   # the same with the in-browser mock backend
npm run check             # lint + type-check + unit tests
npm run test:rls          # database security tests (needs Docker)
npm run e2e               # phone and desktop tests (builds the site with a mock backend)
npm run build             # the site in apps/web/dist
node e2e/lighthouse.mjs   # Lighthouse on a phone profile against apps/web/dist
```

**Adding an npm package**: after `npm install <name> -w <workspace>`, if the build then fails with a
missing `@rolldown/binding-…` module, delete `node_modules` **and** `package-lock.json` and run
`npm install` again. An npm bug drops Vite's platform-specific packages from the lock file, and CI
(Linux) then fails even when your computer works.

## Outside services

| Service | Used for | Key |
|---|---|---|
| Supabase (free plan) | sign-in with Google, database, photo storage | publishable key, public |
| Hosted Overpass (overpass.ch free plan; optional second one) | OpenStreetMap data for scans and detail checks, through `/api/osm` | `OVERPASS_URL` secret in Cloudflare only |
| Overpass volunteer servers (private.coffee, kumi.systems) | fallback when the helper is missing or busy | none |
| OpenFreeMap | street map tiles (Positron style) | none |
| Esri World Imagery | satellite tiles and the card's satellite photo | none |
| Open-Meteo | ground heights (terrain) | none |
| Photon (Komoot) | place search | none |
| openAIP (optional) | official airspace zones | `VITE_OPENAIP_KEY`, public |
| Sentry (optional) | crash reports | `VITE_SENTRY_DSN`, public |
| Cloudflare Pages (and Pages Functions) | hosting, and the `/api/osm` helper | none in the repo |
