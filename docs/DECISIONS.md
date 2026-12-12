# Decisions

Choices the brief left to the builder ("your call"), and why. Newest at the bottom of each section.

## Setup

- **npm workspaces, not pnpm.** npm ships with Node, so the owner and CI need nothing extra, and
  one `npm ci` at the root installs everything into a single `node_modules`.
- **Vite 8 + React 19 + TypeScript + MapLibre GL 6.** Current stable versions in December 2026.
- **Vitest** for unit tests (same config style as Vite), **Playwright** for phone tests,
  **ESLint** (flat config, typescript-eslint) for lint, `tsc --noEmit` per workspace for types.
- **Fonts are self-hosted** (`@fontsource/barlow`, `@fontsource/barlow-condensed`, OFL licence)
  instead of loaded from Google Fonts: one less third-party request at start-up, nothing to
  declare in the privacy policy, and it works offline once installed.
- **Three pages from one Vite build:** the app (`/`), `/privacy/` and `/terms/`. The legal pages
  are plain HTML so they load without JavaScript (Google's consent screen fetches them).
- **Security tests run on stock `postgres:16-alpine`** with small stand-ins for Supabase's `auth`
  and `storage` schemas (`supabase/tests/stubs.sql`). Each test file gets a fresh database.
  The full Supabase local stack would be closer to production but needs several GB of images.
- **`supabase/migrations/0001_v1_baseline.sql` is v1's `supabase/schema.sql`, unchanged.** It is
  already applied on the live project and is safe to run again. v1's own `supabase/schema.sql`
  and test files stay where they are (v1 is left alone); the migrations folder is the source of
  truth for the rebuild.
- **Preview deploys come from Cloudflare Pages' own Git integration**, not from a GitHub Action:
  Cloudflare builds every pushed branch and gives it its own address, with no token to store in
  GitHub. A manual GitHub Pages workflow (`.github/workflows/pages.yml`) is the fallback.

## Scoring

- **Tiles of 0.1° × 0.1°** (about 11 × 8–11 km). Big enough that a phone screen at a useful zoom
  needs one to four of them; small enough that one Overpass query per tile answers in seconds and
  a cache row stays under about 400 kB compressed (the busiest test tiles, Phuket town and Jesi with
  its farmland, are 190 and 340 kB gzipped as raw Overpass answers, less once parsed).
- **The cache stores raw candidates and hazards in latitude/longitude**, with the few tags the
  score reads, coordinates rounded to 6 decimals. Areas, distances and scores are worked out in the
  browser around the current map centre, exactly as v1 did around its scan centre. A version
  number in each row lets a future query change ignore old rows.
- **The tile query is v1's scan query** with the circle replaced by the tile (airports 30 km around,
  places to avoid 2 km around), minus the busy-times features, and always in v1's "detailed" form.
- **Equivalence with v1 is tested by running v1's own code**, sliced out of v1's `index.html` at
  test-fixture time (`packages/scoring/scripts/v1-reference.mjs`), not by copying numbers by hand.
- **The detail check (buildings, fences, roads, terrain) stays per browser**, not in the shared
  cache: it is per spot, and merging many pilots' partial results into one row would race. It runs
  for the best 10 visible unchecked spots after a scan and for any spot whose card is opened.
- **Reason texts stay in the scoring package** (they are built with numbers inside them), in
  English, next to the rules; all other user-facing text is in `apps/web/src/strings.ts`.
