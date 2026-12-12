# FPV Spot Finder v2: build brief

This is the complete brief for rebuilding FPV Spot Finder as a product to ship. It records what the
owner decided on 12 December 2026. Where it says "decided", don't reopen it; where it says "your
call", choose and write down why in `docs/v2/DECISIONS.md`.

The current app (v1) is a single `index.html` of about 2,800 lines at the root of this repository,
live at https://armillotta-martino.github.io/fpv-spot-finder/. It does about 50 things and feels
buggy because of it. v2 does a few things very well.

---

## 1. The product

**One sentence:** open the app and see the best legal places to fly FPV near you, right now.

**Who it's for:** FPV pilots, freestyle first, looking for new spots near them or near a trip.

**Where:** worldwide from day one. The owner tests in **Thailand (Phuket)** and **Italy (Marche)**,
so those two must work very well; nothing may be hard-coded to them.

**Money:** 100% free for pilots, no ads, no paid tier. Running costs must stay as close to zero as
possible: free plans only. The one acceptable cost is an optional domain name (about 10 USD a year).

**Language:** English only at launch. Write plain, short words a pilot understands on a field; no
jargon. Keep every user-facing string in one place so other languages can come later.

## 2. Guests and signed-in pilots (decided)

Sign-in is **optional**, with Google only (Supabase Auth).

| | Guest (not signed in) | Signed-in pilot |
|---|---|---|
| See the map, shared spots, meetups | yes | yes |
| Search a place, scan an area, see scores and no-fly flags | yes | yes |
| Open a spot card, get directions, share a link | yes | yes |
| Save spots, mark "I flew here" | no: prompt to sign in | yes |
| Rate and review a spot, post photos | no: prompt to sign in | yes |
| Share a spot with the community, report a spot | no: prompt to sign in | yes |
| Create or join a meetup, comment on it | no: prompt to sign in | yes |

A guest who taps a signed-in action sees a short sheet: what signing in gives them, and a
**Sign in with Google** button. After sign-in they come back to the same place and the action
finishes. Guest settings (flying style, airport distance, radius) are kept in the browser and
moved to the account on first sign-in.

## 3. Screens

Map-first, phone-first. Everything must work one-handed on a 375 × 667 screen and still look
right on a desktop.

### 3.1 First 10 seconds (decided)
The map, centred on the pilot's location (ask once; if refused, a sensible world view or the last
area), with spots on it. On top, only:
- a **search box** (place names, `lat, lon`, and pasted Google Maps links),
- a **Sign in** button (or the pilot's avatar once signed in),
- a small **scan panel**: flying style picker + **Scan this area** button.

Nothing else on screen. No settings, no long lists, no weather box.

### 3.2 Map
- MapLibre GL. Street map and satellite, switched by one button.
- Markers: scored spots (coloured badge with the score), community spots, saved spots, meetups
  (small calendar badge). Cluster them when zoomed out.
- No-fly areas (airport rings, military, prisons, palaces, official airspace when available) drawn
  as red shapes.
- The visible map area is what gets scanned. Results from the shared scan cache show
  straight away when they exist (see 5.3).

### 3.3 Spot card (bottom sheet, like Google Maps)
Tapping any spot opens a bottom sheet over the map (on desktop: a side card). It never covers the
spot it belongs to; the map moves so the spot stays visible above it.
- **Collapsed:** name, score badge, type, **No-fly** or **OK to fly** flag, satellite photo,
  average rating, and three buttons: **Save · Directions · Share**.
- **Expanded (drag up):** why it scores what it scores (a short list in plain words, not the full
  point table), access (public / fenced / private), photos from pilots, reviews, upcoming meetups
  here, **I flew here**, **Plan a meetup here**, **Report**.
- Wind now and best time today: **left out of v2** (decided). Design the card so they can come
  back later.

### 3.4 My spots (signed in)
- **Saved:** spots the pilot saved, with their own note.
- **Flown:** spots the pilot marked "I flew here", newest first, with the date.
- Tapping one opens it on the map.
- A one-time **Import from the old app** button that reads v1's "Export JSON" file
  (format: the `fpv.mine` array in v1's `index.html`; v1 keeps it in localStorage), so the owner
  and early users keep their spots.

### 3.5 Community
- **Share a spot:** from a pin or a spot card. Name, type, short note, 1 to 5 stars, up to 4 photos.
- **Report** a spot, photo, review or meetup with a reason. Three reports hide it until the
  moderator looks.
- **Moderator view** (only for `profiles.is_admin`): reported items, with **Put back**, **Delete**,
  **Ban pilot**.

### 3.6 Reviews
One review per pilot per spot: 1 to 5 stars and an optional short comment. The spot card shows
the average and the count. Pilots can edit or delete their own.

### 3.7 Meetups (new feature, decided)
For pilots to meet and fly together.
- **Create** (signed in): pick a spot (scored, community or saved), date and start time, a short
  note ("Freestyle session, bring spare props"). Optional maximum number of pilots.
- **See:** on the map as a calendar badge, on the spot card, and in an **Upcoming near you** list
  (from the Profile or a small button on the map).
- **Join:** **I'm going** / **Not going**. Who is going is visible to **anyone signed in**
  (decided), by first name and avatar initial only. Guests see only the count.
- **Talk:** a simple comment thread under each meetup. No real-time chat, no push notifications in
  v2: they cost money or add a lot of complexity.
- **Safety:** report like any other item; the organiser can cancel; meetups disappear from lists
  the day after they happen; nothing shows a pilot's email or full name.

### 3.8 Profile (the only settings screen)
Flying style, airport keep-out distance, scan radius, map style, sign out, **Delete my account**
(removes the profile, their spots, reviews, photos, meetups and comments; required for GDPR and
Google). Links to Privacy Policy and Terms.

## 4. What is not in v2 (decided)
Trip planner, video range, "then and now" old satellite photos, offline map areas, KML/GPX/CSV
import, GitHub Gist sync, the full point-by-point score table, busy times, the 3-day planner, wind
higher up, real sunrise behind hills, weather. Keep their logic out of the new code; v1 stays in
git history if they come back.

## 5. Architecture

### 5.1 Parts (decided)
Split into separate parts, all managed by the owner on free plans:

```
apps/web/            the website: Vite + React + TypeScript + MapLibre GL
packages/scoring/    pure TypeScript, no browser APIs: building the OpenStreetMap query,
                     reading the answer, finding candidate spots, scoring, no-fly checks
supabase/            migrations, security rules (RLS), Edge Functions if needed, tests
e2e/                 Playwright tests at phone sizes
docs/v2/             BRIEF.md (this), SCORING.md, ARCHITECTURE.md, DEPLOY.md, DECISIONS.md
```

- A workspace monorepo (pnpm or npm workspaces: your call). Node 24 and Docker are installed on
  the owner's machine.
- **Backend = Supabase** (project `https://xwxcsehuypcuoypvbqzp.supabase.co`, already set up with
  Google sign-in). Database, auth, photo storage, security rules, and Edge Functions only where
  the browser can't be trusted. No server of our own.
- **Hosting:** a free static host the owner controls. Recommended: **Cloudflare Pages** (a preview
  address for every branch, so v2 can be tried on a phone while v1 stays live). GitHub Pages is the
  fallback. Write the exact steps the owner must click in `docs/v2/DEPLOY.md`.
- **Scans run in the pilot's browser**, so they cost nothing.

### 5.2 Scoring and safety logic (carry over, decided)
Port v1's scoring and safety rules into `packages/scoring` and explain them in
**`docs/v2/SCORING.md`**: every source, tag, bonus, penalty, number and reason, in plain words,
with the flying-style differences in a table. Someone who never saw v1 must understand why a spot
got its score from that file alone.

What to carry over for v2:
- Candidates from OpenStreetMap through the Overpass API: bandos (abandoned and disused buildings,
  industrial sites, stalled construction, abandoned railways, by tags and by names: Thai ร้าง,
  Italian "Ex …", rudere, dismesso, abbandonato, English abandoned/derelict), open land, quarries,
  dams, viewpoints, hills.
- Hazards and no-fly: airports and airfields measured from their boundary and runways, with the
  keep-out distance from Profile (9 km default, the Thai rule); military, prisons, palaces,
  embassies, government, power stations, helipads; warnings near hospitals, schools, police,
  stadiums, ports, parks, railways, power lines, busy roads; water; private land, fences, access.
- Flying styles: all-round, freestyle, cinematic, mountain surfing, tiny whoop.
- The score out of 100 and its "why" list.
- Optional official airspace from openAIP when a key is set (the key stays out of the code).

Phase 2 sources, only after the rest ships: Esri Sentinel-2 land cover, recent Sentinel-2 passes,
Wikidata abandoned places. Note them in SCORING.md as "coming later".

**Tests for scoring:** record real Overpass answers for two areas (Phuket and Marche) as fixtures
and test against them, plus small hand-made cases for every rule. v1's numbers are the reference:
where v2 deliberately differs, say so in SCORING.md.

### 5.3 Shared scan cache (decided: this is what makes "worldwide and free" work)
The public Overpass servers slow down or refuse when many people scan at once. So:
- Results are stored per map tile (fixed grid, your call on size) in Supabase:
  the **raw candidates and hazards**, not scores (scores depend on the style and settings).
- Before querying Overpass, the browser asks the cache. A fresh tile (under 30 days old) loads
  instantly for everyone.
- The browser queries Overpass itself, so the load is spread over the pilots' own connections
  rather than one server address. Only **signed-in** pilots write to the cache. Writes are
  size-limited and rate-limited by the database rules, and each tile records who wrote it.
  Guests read only.
- Respect the Overpass usage policy: one query at a time per browser, retries with backoff, and a
  clear message when the servers are busy.

### 5.4 Database
Start from the existing `supabase/schema.sql` (profiles, places, place_photos, reports, the photo
bucket, rate limits, and three reports hide an item). Turn it into migrations and add the following:
saved spots, flights, reviews, meetups, meetup attendees, meetup comments, scan cache tiles,
account deletion. Every table has row-level security. Write SQL tests like
`supabase/test_security.sql` and run them against Postgres in Docker. A pilot must never be able
to change another pilot's data; a banned pilot cannot post; the moderator can fix everything.

**Never** put the service_role key in the repo or the website. The owner applies migrations to the
live project (SQL editor or Supabase CLI); write the exact steps in DEPLOY.md.

### 5.5 Free-plan limits to design for
- Supabase free: 500 MB database, 1 GB storage, 5 GB egress a month, pauses after a week without
  activity. Shrink photos in the browser to about 1600 px / 300 KB before upload; keep cache rows
  compact.
- Map tiles: OpenFreeMap (no key) for the street map; Esri World Imagery for satellite, with
  attribution shown.
- Errors: Sentry free plan, the browser SDK only. The owner creates the project and gives you the
  DSN (it's public by design).

## 6. Design
- Map-first, like a good maps app: a bottom sheet with three heights (peek, half, full) on phones,
  a side panel on desktop.
- Touch targets at least 44 × 44 px, light and dark themes, the prop-orange accent `#ff5a1f` and
  the Barlow / Barlow Condensed fonts from v1, scores green / amber / grey, no-fly red.
- Respect iPhone safe areas (notch, home bar) and the Safari address bar changing height.
- Clear empty, loading and error states for every list and the scan.

## 7. "Ready to ship" (decided)
- Works on **iPhone Safari** and **Android Chrome**. Playwright runs at an iPhone size on WebKit
  and an Android size on Chromium, plus desktop, before every release (in GitHub Actions).
- Unit tests for scoring; RLS tests for the database; end-to-end tests for: guest scan, open a spot
  card, the sign-in prompt, and (with a test account or mocked auth) save, review, share, report,
  create and join a meetup.
- Real **Privacy Policy** and **Terms** pages in the site (Google sign-in needs them; the URLs
  currently set in Google's consent screen give a 404 error). Write them plainly; the owner
  reviews them before launch.
- Error reporting with Sentry.
- Name **FPV Spot Finder** (decided), the existing icons in the repo root, a short landing text,
  installable to the home screen, a fast first load.
- Lighthouse on a phone profile: performance and accessibility of at least 90.

## 8. How to work
- Build on a branch, never on `main`. v1 on `main` stays live and untouched until the owner
  switches over.
- Phases, each one committed and working before the next:
  1. **Setup:** monorepo, lint, type-check, tests, CI, preview deploy, the docs skeleton.
  2. **Scoring:** port, SCORING.md, fixtures and tests.
  3. **Guest app:** map, search, scan panel, cache read, spot card, no-fly drawing, Profile
     settings in the browser.
  4. **Accounts:** sign-in, saved and flown spots, import from v1, community spots and photos,
     reviews, reports, moderation, account deletion, cache writes.
  5. **Meetups.**
  6. **Ship:** legal pages, Sentry, landing, performance, the full phone test run, DEPLOY.md.
- Things only the owner can do: connect Cloudflare (or GitHub Pages), create the Sentry project,
  apply migrations to the live Supabase, update Google's consent-screen links, buy a domain. List
  each one as a clear numbered step when you reach it. Don't wait on them: keep building and mock
  what's missing.
- After each phase, report what works, what was tested, and what the owner needs to do.
