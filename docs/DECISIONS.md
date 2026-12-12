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

## Guest app

- **"Sign in" opens the Profile sheet**, which for a guest shows the Google button on top and the
  settings below. One screen for settings, as the brief asks, and guests can still change style,
  airport distance and scan size.
- **A scan covers the visible map, clipped to a square of the chosen scan size around the
  centre, at most 6 tiles.** Zoomed far out it asks you to zoom in instead of firing dozens of
  Overpass queries.
- **No-fly scored spots are red dots without a number**; lakes and private places stay on the map
  with their warnings in the card, so pilots see why they score low.
- **Place search uses Photon** (komoot's free OpenStreetMap geocoder, no key). Coordinates and
  Google Maps links are read in the browser without any request.
- **Markers are DOM buttons clustered with supercluster**, not a WebGL symbol layer: each marker is
  a real button (screen readers, keyboard, 44 px targets) and there are at most a few hundred.
- **End-to-end tests use a mock backend** in the browser (`VITE_BACKEND=mock`) and recorded
  Overpass answers, so they run offline, fast and the same every time. The mock's sign-in leaves
  and reloads the page like the real Google sign-in, so "finish what you started" is tested.
- **supabase-js is loaded only when first needed**, keeping it out of the first paint.
- **The collapsed card holds name, score, fly status, satellite photo, rating and Save ·
  Directions · Share**, sized to fit in 60% of a 667 px tall phone; the photo shrinks on short
  screens. The map moves so the selected spot sits in the clear part above the card.

## Accounts and community

- **The old tables are widened, not replaced.** `place_photos` gets a `spot_key` (photos of any
  spot) and `reports` gets `target`/`target_id` (reports on anything). Triggers fill the old
  columns, so the old app keeps working while both are live.
- **Two holes in the old rules are closed**: a pilot could set `is_admin`/`banned` on their own
  profile, and could un-hide their own reported spot. Triggers now keep those columns for admins.
- **Reports on OpenStreetMap spots link to OpenStreetMap** ("fix it at the source"); in-app
  reports are for what pilots post: shared spots, photos, reviews, meetups and comments.
- **Three reports hide anything** until a moderator puts it back or deletes it. Banning hides
  everything the pilot posted.
- **Rate limits, per pilot per day:** 30 shared spots, 60 photos (4 per spot), 50 reviews,
  30 reports, 300 scan-cache tiles. Saved spots up to 2000, flights up to 5000.
- **The shared scan cache**: anyone reads; signed-in pilots write; the server stamps who and when;
  a tile can be replaced only when it is more than a day old; rows are capped at 600 kB.
- **Saved spots, flights and settings are private**, even from the moderator.
- **"Delete my account"** deletes the photo files from the browser first (the database cannot),
  then one database call removes the sign-in and, by cascade, everything tied to it. Scan-cache
  tiles stay (no personal data) without the writer's id.
- **Pilots can still read each other's `is_admin`/`banned` flags**, because the old app reads its
  own flags from the same table. Close this after the switch-over (a later migration can limit
  reads of those two columns).

## Meetups

- **Pilots show by first name only**, with a round badge of its first letter, as the brief and
  the sign-in screen promise. No email or full name is stored in the app's tables.
- **The organiser is going to their own meetup**, and the database keeps the "going" count with
  triggers; the app cannot set it. Joining locks the meetup row, so two pilots cannot both take
  the last place.
- **Guests see the count and the comments; only signed-in pilots see who is going.**
- **A meetup can be planned up to 90 days ahead** and **disappears a day after it starts** (the
  organiser still sees their own). Old rows stay in the database; they are small, and a cleanup
  job can be added later if the free plan's 500 MB ever gets close.
- **Cancel keeps the meetup visible, marked Cancelled**, so pilots who were going find out.
- **Meetup badges and dropped pins are never folded into number clusters**; a meetup badge sits
  at the top right of its spot.
- **At most 10 new meetups and 100 comments a day per pilot.**
