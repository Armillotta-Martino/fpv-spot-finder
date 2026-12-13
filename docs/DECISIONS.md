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
- **`supabase/migrations/0001_v1_baseline.sql` is the old app's `supabase/schema.sql`, unchanged apart from one corrected comment.** It is
  already applied on the live project and is safe to run again. the old app's own `supabase/schema.sql`
  and test files stay where they are (the old app is left alone); the migrations folder is the source of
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
  browser around the current map centre, exactly as the old app did around its scan centre. A version
  number in each row lets a future query change ignore old rows.
- **The tile query is the old app's scan query** with the circle replaced by the tile (airports 30 km around,
  places to avoid 2 km around), minus the busy-times features, and always in the old app's "detailed" form.
- **Equivalence with the old app is tested by running the old app's own code**, sliced out of the old app's `index.html` at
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
  30 reports, 100 scan-cache tiles (and 20 MB). Saved spots up to 2000, flights up to 5000.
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

## Review fixes (phases 1 and 2)

- **Relations are fetched with their outlines.** `out tags` leaves a relation's members out, so the
  tile query now asks for hazard relations (airports, military, national parks, golf courses,
  resorts, hotels) in a second block with `out geom`, and parsing joins their outer ways into
  rings. Big park outlines are thinned to one point per 15 m to keep cache rows small.
- **No-fly is tested on the outline** (centre plus up to about 64 outline points, plus "the airport
  is inside the spot"). Testing every edge against every ring would be exact but slow on phones;
  sampling misses only shapes that cross a ring between two sampled points.
- **Moderation columns are refused, not silently kept**, when a pilot tries to change them, so the
  app and the tests see a clear error.
- **Who is a moderator or banned stays readable until launch day.** The old app reads its own flags
  straight from the table, so hiding them (`0004`) waits for the switch-over. The rebuilt app
  already reads its own flags through `my_profile()`.
- **The shared scan cache and trust.** Another pilot wrote a shared row, so its airports, runways
  and military areas are never trusted: each tile that comes from the shared cache is checked again
  with a small OpenStreetMap query (airports 30 km around, military 500 m around), and only the
  checked copy is kept in this browser. Until that answer arrives (a few seconds, or longer when
  Overpass is busy) the tile's own hazards are shown. openAIP zones (when a key is set) always
  come live. Writes are limited to 100 tiles and 20 MB a day per pilot, rows are at most 400,000
  characters, a row can only be replaced after a day, and the server stamps who wrote it and when.
- **The cache version is 2**: tiles from the first query (without relation outlines) are ignored.

## Ship

- **Street map style: OpenFreeMap Positron** instead of Liberty. Lighthouse's phone test measured
  about half the main-thread blocking time (920 ms against 1,770 ms), and the grey map makes the
  coloured spot markers and red no-fly zones stand out. Labels appear without fading in
  (`fadeDuration: 0`): the fade redraws the map for 300 ms.
- **The map code loads after the first screen** (a separate chunk), and `index.html` shows the app's
  name and a one-line description until React starts, so a phone shows text in under 2 seconds.
- **Lighthouse (phone): accessibility 100, best practices 100, performance about 75–78 on the map
  page, 100 on the legal pages.** The brief asks for 90. What is left is MapLibre drawing the map:
  with a blank map the same page measures a blocking time of 190 ms. Lighthouse estimates a slow
  phone by multiplying every short redraw as tiles arrive; a real 4× CPU slowdown measured only
  about 150 ms of blocking. Reaching 90 would need tricks like not showing the map until a tap,
  which would make the app worse, so it is left for the owner to decide.
- **Offline**: `public/sw.js` keeps the app's own files (network first for the page, cache first for
  the hashed files), so a pilot in the field with a weak signal can still reopen the app. Map tiles
  are not cached (they are big and change).
- **Sentry** loads only when a DSN is set and the browser is idle, sends no user details, cookies,
  headers or query strings, and ignores errors from browser extensions.
- **No SPA fallback rule** (`_redirects`): every view is in the address's `?…` part, so `/` is the
  only page the app needs, and on Cloudflare Pages a catch-all redirect would also rewrite real
  files.
- **Legal pages are plain HTML** (no React), so they load instantly and Google's consent screen can
  link to them. They name GitHub issues as the contact until the owner gives an email address.

## Code review fixes (phases 3 to 6)

- **Supabase opens every new table to everyone by default.** Each migration now takes those rights
  back (`revoke all … from anon, authenticated`) before granting only what the app needs, column by
  column where it matters. The test database copies Supabase's defaults, so the tests see the same.
- **The server sets `created_at`** on everything a pilot adds, so the daily limits can't be dodged
  with an old date.
- **"I'm going" counts only rows really added** (an AFTER INSERT trigger), so sending it again
  cannot fill a meetup.
- **Photo files**: at most 600 kB and 60 a day, only your own folder can be listed, and a photo row
  must point into your own folder. Deleting an account stops if its photos can't be removed.
- **Offline cache**: one cache per release (the build id is in the service worker's address), the
  page is kept once whatever its `?…` part, icons and styles refresh in the background.
- **Putting back a reported item** only un-hides it: a cancelled meetup stays cancelled.
- **Guests don't see the organiser's name** on a meetup (the brief: guests see only the count).
- **Later**: a pilot can delete their own hidden review or photo and post it again; the moderator
  can ban them. Other pilots' photos on a deleted shared spot lose their row but keep their file.

## Map data supply (13 December 2026)

- **Why:** overpass-api.de answered "Your queries are permanently banned" for the owner's home
  address, and its rules now discourage websites and apps that only show OpenStreetMap data. The
  two volunteer mirrors were down at the same time, so no scan worked, in this app or the old one.
- **Choice:** a Cloudflare Pages Function, `/api/osm`, that holds a key for a hosted Overpass
  service (overpass.ch free plan: 10,000 requests a month; an optional second provider such as
  MapLark). It ships with the website, costs nothing, and keeps the key out of the browser.
  A separate Worker or our own Overpass server were the alternatives: the Worker needs its own
  deploy, and an Overpass server needs a machine with a few hundred GB of disk, which is not free.
- **This overrides BRIEF 5.3's** "the browser queries Overpass itself": with a key, the browser
  can't. The browser still queries the volunteer servers itself when the helper is missing or busy.
- **Abuse:** the helper builds the query itself from a tile number or up to 10 spot positions, so
  the key can't run any other query, and it only answers this site's own pages (same Origin), so
  other websites can't use it from their visitors' browsers. But a script can fake the Origin:
  detail checks are never cached and accept any position, and there are millions of tiles, so one
  script could use up the 10,000-a-month free allowance in a few hours. Then scans fall back to the
  volunteer servers until the month resets; the key itself is never exposed and nothing is
  charged. The tile cache (3 days, per Cloudflare data centre) and the shared scan cache keep
  normal use low. A cap per address (Cloudflare rate-limiting rules need a custom domain) is
  **later**.
- **Safety fix found in review:** an Overpass answer that ends in a timeout remark is now never
  kept, even when it has elements. Overpass sends each part as it finishes, so a timed-out tile
  could miss the airports and military areas asked for last, and a no-fly place could have shown
  as OK (and been shared with other pilots for 30 days).
- **Off-switch:** the app stops asking the helper for the visit when it is missing or its key is
  missing or refused (404/405/501, or an answer that is not JSON), and for 10 minutes after it was
  busy twice in a row (for example when the month's requests are used up).
- **overpass-api.de is no longer used**, not even as a fallback, out of respect for its rules.
- **Tests never use the network:** browser tests fail on any request that leaves the machine,
  unit tests refuse `fetch`, and Lighthouse blocks Overpass.
