# How spots are scored

This file explains, from start to finish, why a spot gets its score. You don't need to have seen the old app.
The code is `packages/scoring/src`; every number below is in it, and the tests in
`packages/scoring/test` check them.

**In one paragraph:** the app asks OpenStreetMap for every place in the area that could be good to
fly (abandoned buildings, open land, quarries, hills…) and every hazard (airports, prisons, power
lines…). Each place gets **base points for its type**, which depend on your flying style, plus
points for **size** and **terrain**, plus or minus points for what is **around it**. The total is
turned into a **score out of 100**. Separately, some hazards make a place **No-fly**, whatever its
score.

---

## 1. Where the data comes from

| Source | What it gives | Key? | When |
|---|---|---|---|
| **OpenStreetMap** through the **Overpass API**: the site's own helper `/api/osm` (a hosted Overpass service with the owner's key), with two free volunteer servers as a fallback | Candidate spots and hazards for a map tile | in Cloudflare only | On a scan, unless the shared cache already has the tile |
| **Overpass**, a second small query (same route) | Buildings, fences, gates and roads around up to 10 spots | in Cloudflare only | The "detail check" for the best spots, and for any spot you open |
| **Open-Meteo elevation** | Ground height at 5 points per spot | none | Same detail check |
| **openAIP** vector tiles | Official airspace (prohibited, restricted, danger, control zones) and airfields | the owner's free key | Only when a key is set at build time |

### The map tile

Scans work on a fixed grid of tiles, each **0.1° × 0.1°** of latitude and longitude (about
11 × 11 km at the equator, 8 × 11 km in Italy). For each tile the query asks for:

- **candidates and line hazards inside the tile;**
- **airports, airstrips and runways up to 30 km around it** (a keep-out ring can reach far);
- **places to avoid up to 2 km around it** (3 km for royal palaces found by name).

The answer, turned into raw candidates and hazards (no scores), is what the shared scan cache
stores for 30 days (see `ARCHITECTURE.md`).

### What counts as a candidate spot

The first rule that matches decides the type. "Point-like" types are kept even when they are
smaller than the minimum area (0.5 ha, about 70 × 70 m); the others must be at least that big.

| # | OpenStreetMap tags (in plain words) | Type | Point-like |
|---|---|---|---|
| 1 | A shop or bar marked `disused:amenity` / `disused:shop`, with no sign the building itself is abandoned | **Closed business (rarely a bando)** — the building is usually reused | yes |
| 2 | `abandoned:building`, `disused:building`, any building with `abandoned=*` or `disused=*`, `building=ruins/abandoned`, `abandoned:amenity`, `disused:amenity` | **Abandoned building (bando)** | yes |
| 3 | A closed hotel, resort, motel, hostel, guest house, chalet, apartments, attraction, zoo, theme park, museum, aquarium, camp site, water park, arcade, stadium, sports centre or hall, ice rink, bowling alley, riding school, track, park, garden or golf course (as `abandoned:tourism`, `disused:leisure`… or the normal tag plus `abandoned`/`disused`), or a closed mall, department store or supermarket | **Abandoned hotel, park or attraction** (a bando) | yes |
| 4 | `historic=ruins`, `ruins=yes` | **Ruins** | yes |
| 5 | `abandoned:man_made`, `disused:man_made`, `abandoned:landuse`, `disused:landuse`, or industrial land / works marked disused | **Disused industrial site** | yes |
| 6 | `landuse=construction`, `building=construction` | **Construction site (may be stalled)** | yes |
| 7 | `railway=abandoned/disused` | **Abandoned railway** | yes |
| 8 | `landuse=quarry` | **Quarry** | yes |
| 9 | `waterway=dam`, `man_made=dam` | **Dam** | yes |
| 10 | `tourism=viewpoint` | **Viewpoint** | yes |
| 11 | `natural=water` (lakes, reservoirs, lagoons — not rivers or canals), `landuse=reservoir/basin` | **Lake / reservoir** (only from 2 ha: ponds are skipped) | no |
| 12 | `natural=cliff` | **Cliff / ridge** | yes |
| 13 | `natural=peak` | **Hilltop / peak** | yes |
| 14 | `landuse=brownfield/landfill` | **Brownfield / empty lot** | yes |
| 15 | A **name** that says abandoned (see below) | **Likely abandoned (from its name)** (a bando) | yes |
| 16 | `natural=beach/sand` | **Beach / sand** | no |
| 17 | `natural=heath/grassland/scrub/bare_rock` | **Open heath / grassland** | no |
| 18 | `landuse=meadow/greenfield/village_green`, `leisure=common` | **Meadow / open field** | no |
| 19 | `landuse=farmland` | **Farmland** | no |
| 20 | `landuse=grass` | **Grass area** | no |
| 21 | `leisure=park` | **Park** | no |
| 22 | `leisure=nature_reserve` | **Nature reserve** | no |

Also skipped: open land tagged `access=no`.

**Names that say "abandoned"** (rule 15): Thai **ร้าง** (but not **สร้าง**, "to build", which
contains the same letters), Italian **abbandonato**, **dismesso**, **rudere/ruderi**,
**diroccato**, **fatiscente**, English **abandoned**, **derelict**, **disused**, German
**verlassen**, French **abandonné**, Spanish **abandonado**. Italian names starting with
**"Ex "** (Ex Fornace, Ex Cava) count only when nothing says the place is an active business today
(no shop, amenity, office, tourism, craft, healthcare, club, leisure or sport tag). Roads, routes,
place names, boundaries, stops, waterways and active railways never count, whatever their name.

### What counts as a hazard

| Hazard | OpenStreetMap tags | Used for |
|---|---|---|
| Airports | `aeroway=aerodrome` with an ICAO or IATA code, or marked military, international, regional or public | No-fly ring (keep-out setting) |
| Small airfields | other `aeroway=aerodrome` | No-fly ring, at most 3 km |
| Airstrips | `aeroway=airstrip` | No-fly ring, at most 1.5 km |
| Runways | `aeroway=runway` | Joined to the airport around them (or the nearest within 5 km); a lone runway is a small airfield |
| Helipads | `aeroway=helipad/heliport` | Warning within 800 m, no-fly within 150 m |
| Military | `landuse=military`, `military=*` | No-fly inside and within 300 m |
| Places to avoid | see the table in section 3 | No-fly close by, warning further out |
| Parks and protected areas | `boundary=national_park`, `boundary=protected_area` with class 1a, 1b or 2 | Warning, −15 |
| Private land | golf courses (and golf holes), resorts, hotels, camp sites, theme parks, cemeteries, school / university / college / kindergarten / hospital grounds, land or leisure tagged `access=private/no` | −25 (bandos −8) |
| Railways | `railway=rail` | −6 within 60 m |
| Power lines | `power=line` | −10 within 100 m |
| Busy roads | `highway=motorway/trunk/primary` | −8 within 120 m |
| Housing | `landuse=residential`, residential streets | Guess of how built-up it is, until buildings are checked |
| Parking | `amenity=parking` | +3 within 400 m |

An abandoned hotel is a bando, not "resort grounds": closed venues never count as private land.

---

## 2. The score

The score adds up **points**, then scales them: **score = points × 100 ÷ (85 % of the best
possible points for the style)**, rounded and kept between 0 and 100. 85 % because almost no spot
gets every bonus; a spot that gets most of them deserves 100.

The best possible points for a style are: the highest base points in that style + 25 × size
weight + 15 × terrain weight + 16 − 14 × (1 − emptiness weight) + things-to-fly-around points.
For all-round that is 32 + 25 + 15 + 16 + 6 = 94, so 100 needs 80 points.

### 2.1 Base points for the type

| Type | All-round | Freestyle | Cinematic | Mountain | Tiny whoop |
|---|---|---|---|---|---|
| Abandoned building (bando) | 32 | **42** | 14 | 6 | **30** |
| Ruins | 28 | 34 | 22 | 10 | 24 |
| Disused industrial site | 30 | 38 | 10 | 6 | 20 |
| Construction site | 24 | 32 | 6 | 4 | 16 |
| Abandoned railway | 18 | 22 | 16 | 6 | 12 |
| Quarry | 30 | 30 | 24 | 30 | 10 |
| Dam | 30 | 30 | **34** | 30 | 6 |
| Viewpoint | 22 | 10 | 32 | 30 | 6 |
| Lake / reservoir | 12 | 6 | 24 | 10 | 2 |
| Cliff / ridge | 24 | 18 | 30 | **36** | 6 |
| Hilltop / peak | 22 | 10 | 32 | **36** | 8 |
| Brownfield / empty lot | 24 | 28 | 8 | 4 | 20 |
| Beach / sand | 20 | 14 | 32 | 10 | 16 |
| Open heath / grassland | 20 | 14 | 26 | 22 | 16 |
| Meadow / open field | 20 | 14 | 22 | 14 | 22 |
| Farmland | 12 | 8 | 16 | 8 | 8 |
| Grass area | 9 | 8 | 6 | 4 | 18 |
| Park | 10 | 10 | 8 | 6 | 22 |
| Nature reserve | 4 | 2 | 6 | 6 | 2 |
| Closed business | 3 | 3 | 3 | 3 | 3 |

### 2.2 How much each part counts, per style

| Weight | All-round | Freestyle | Cinematic | Mountain | Tiny whoop | What it scales |
|---|---|---|---|---|---|---|
| Size | 1 | 0.6 | 1.2 | 0.6 | 0.3 | the size bonus (up to 25) |
| Terrain | 1 | 0.5 | 1 | **2** | 0 | the terrain bonus (up to 15) |
| Crowding | 1 | 0.8 | 1 | 0.8 | 1.2 | penalties for buildings around |
| Emptiness | 1 | 0.4 | 1 | 1 | 0.5 | bonuses for empty land around |
| Things to fly around | 6 | **16** | 0 | 0 | 8 | points for structures to fly around |
| Playground | 24 | 34 | — | — | 26 | open land with structures counts up to this as its type |

### 2.3 Bonuses

| Bonus | Points | Rule |
|---|---|---|
| **Size** | 0 to 25 × size weight | 10 × log10(area in m² ÷ 1000): 1 ha gives 10, 10 ha gives 20, about 32 ha or more gives the full 25. Point-like places with no outline get 0. |
| **Terrain** | 0 to 15 × terrain weight | Height change across the spot (highest minus lowest of 5 ground heights: the centre and four points around it, half the spot's width away, between 60 and 400 m) ÷ 4: 60 m or more gives the full 15. **Not checked yet: half (7.5 × weight).** |
| **Things to fly around** | up to the style's points | Bandos, ruins, industrial sites: all of it. Building sites 90 %, old railways and dams 80 %, quarries 70 %, empty lots and cliffs 50 %. Open land: nothing (see "coming later"). |
| **Playground** | raises the base | Open land (heath, meadow, farmland, grass, empty lots) that has things to fly around counts closer to a bando in freestyle, all-round and tiny whoop. Today only empty lots qualify (50 % from their type): 28 becomes 33.2 in freestyle, 20 becomes 25.2 in tiny whoop (the bonus is rounded to 0.1 and lands just under .3) (all-round already gives lots its playground value of 24). |
| **Away from buildings** | +8 × emptiness | Detail check: under 0.3 buildings per hectare around the spot. +3 × emptiness under 1.5 per hectare. |
| **Away from housing (not checked yet)** | +4 × emptiness | Before the detail check: not in a residential area, none within 200 m, fewer than 4 residential streets within 300 m. Counted as half of the full 8. |
| **Parking** | +3 | A car park within 400 m. |
| **Public land** | +5 | Detail check done, no fence, gate or private road, and it is a park, beach, nature reserve, common, village green, or marked public, municipal, national, state or county land. |
| **No fence, and a road reaches it** | +3 | Detail check done, no fence mapped, and a public road or track comes within 100 m. |
| **Open access (not checked yet)** | +2.5 | Before the detail check, for places that are not private, quarries, dams, works or building sites. Half of the 5. |

### 2.4 Penalties

| Penalty | Points | Rule |
|---|---|---|
| **Helipad** | −10 | Within 800 m (and further than 150 m, which is no-fly). |
| **Places to avoid** | see section 3 | Full penalty within half the warning distance, half the penalty further out. Only the nearest of each kind counts. |
| **Park or protected area** | −15 | Inside a national park or a strictly protected area (IUCN class 1a, 1b or 2): drones need a permit. Other reserves (class 4, 5, 97…) are spots of their own and get the "reserves often ban drones" warning instead. |
| **Railway** | −6 | A railway line within 60 m. |
| **Built-up area (not checked yet)** | −14 × crowding | Inside a residential area, or 10 or more residential streets within 300 m. −6 × crowding for houses within 200 m or 4 to 9 streets. Not used for bandos, ruins, works and building sites (they are in towns by nature). |
| **Buildings around (checked)** | −6 or −16 × crowding | 1.5 to 5 buildings per hectare: −6; more: −16. For bandos, ruins, works and building sites only over 12 per hectare, −8 × crowding. |
| **Buildings inside** | −8 | More than 3 buildings inside the spot's outline. |
| **Power lines** | −10 | Within 100 m. |
| **Busy road** | −8 | A motorway, trunk or primary road within 120 m. |
| **Private land** | −25 | Inside private grounds (golf course, resort, cemetery, school…), within 70 m of a golf hole, within 500 m of a golf course mapped as a point, or tagged `access=private`. **−8 for bandos, ruins, works and building sites**: they are private by nature, which the card says. |
| **Fenced** | −12 | Detail check: a fence or wall around it (an enclosing fence under 4 km², or fence along half its edge). −4 for bandos and similar. |
| **Private access** | −10 | Detail check: a private or locked gate near it, or only private roads reach it. −4 for bandos and similar. |
| **Partly fenced** | −4 | Detail check: fence along 20 % to 50 % of its edge. |
| **openAIP warning zone** | −20, −15 or −8 | Inside a control zone (CTR: ask air traffic control) −20, other special-use airspace −8. A restricted or danger area or traffic zone that is active only at times (by NOTAM, on request or on demand) warns with −15 instead of being no-fly. |

### 2.5 Warnings with no points

Shown on the card so the pilot knows: farmland (ask the landowner), nature reserves (often ban
drones), parks (check park rules), building sites (could be active: no entry), lakes (a crash means
a lost quad: launch from the shore), dams (may be guarded), bandos and works (check it is safe and
not fenced off), and places named like temples, churches, mosques, shrines, pagodas, chedis or
"Wat …" (religious site: be respectful, ask first).

---

## 3. No-fly

A spot is **No-fly** when any of these is true. Its score is still worked out, but the map shows it
red and the card says why.

The rules are tested on the **whole spot**: its centre and the points of its outline (up to about 64
of them). A field whose far corner reaches into an airport ring is no-fly, even when its centre is
outside. An airport that sits inside a big spot also makes it no-fly. Points and pins have no
outline, so only their position counts.

| Reason | Distance |
|---|---|
| **Airport** | Within the keep-out distance from Profile (**9 km by default, the Thai rule**; 5 or 8 km can be chosen), measured from the airport's **boundary and runways**, not its centre. Inside the boundary is 0 m. Boundaries drawn as several pieces (an OpenStreetMap relation, like Phuket International) are joined into one outline. A runway counts with the airport around it, or the nearest one within 5 km; a runway with no airport counts as a small airfield. An airfield with no outline and no runway is measured from its point. |
| **Small airfield** | The keep-out distance, but at most **3 km**. |
| **Airstrip** | At most **1.5 km**. |
| **Helipad** | Within **150 m** (a warning out to 800 m). |
| **Military area** | Inside, or within **300 m** of its edge (the map draws the 300 m ring). Areas up to 500 m outside the tile are fetched, so the ring works at tile edges. |
| **Royal palace** | Within **1 km** (warning to 2 km, −20). |
| **Prison** | Within **500 m** (warning to 800 m, −15). |
| **Embassy** | Within **150 m** (warning to 300 m, −15). |
| **Government building** (offices, town hall, courthouse) | Within **100 m** (warning to 300 m, −10). |
| **Power station or substation** | Within **100 m** (warning to 250 m, −10). |
| **openAIP**: prohibited, restricted or danger area, aerodrome traffic zone | Inside, when the zone reaches below about 150 m (500 ft). Prohibited areas are always no-fly; the others only warn when they are active at times (see 2.4). |

Warning only (never no-fly): **hospital** (300 m, −15), **school or kindergarten** (300 m, −15),
**police station** (200 m, −6), **stadium** (300 m, −8: crowds on event days), **port** (300 m, −6).

These distances are rough rules of thumb from the old app, **not official zones**. Local law always wins;
the card says so.

On the map, airports get a red outline at the keep-out distance from their runways and boundary,
helipads an amber ring with a small red centre, military areas and no-fly circles around palaces,
prisons, embassies, government buildings and power stations are red.

---

## 4. The detail check

Some things need more data than the tile query brings: real building counts, fences, gates, roads
and terrain. The app checks them for the best few spots on screen after a scan (10 at a time, one
request at a time) and for any spot you open. Until a spot is checked, those parts count as
**half**, so unchecked spots are not pushed down:

- **Buildings**: every building within the spot's half-width (60–300 m) + 100 m. If no building at
  all is mapped around any spot in the batch, the area is probably just not mapped: the half value
  stays ("none mapped here"). If buildings are mapped near other checked spots, "none" is real.
- **Fences and gates**: fences and walls within the spot's half-width (60–400 m) + 30 m; gates that
  are private, closed to the public or locked.
- **Roads**: any road or track within half-width + 150 m, except motorways, trunk roads, steps and
  the like; private unless foot access is allowed.
- **Terrain**: five heights from Open-Meteo (see 2.3).

Results are kept in the browser, not in the shared cache.

---

## 5. Differences from the old app (on purpose)

The new scoring code is a line-by-line port of the old app's (the single `index.html`). The test `v1-equivalence.test.ts` runs the old app's own
code (sliced out of the old `index.html`) and the new code on the same real OpenStreetMap answers for a
Phuket tile and a Marche tile, for all five styles, before and after the detail checks, and
requires the same score, no-fly flag, warnings, reasons, access verdict and parking distance for
every spot (1,622 spots × 10 runs), once the deliberate rule changes below are undone in the test
(no-fly tested at the centre only, every protected area counted as a park). After the cache round-trip (coordinates rounded to 6 decimals,
about 10 cm) scores may move by at most 1 point, on under 1 % of spots.

What the rebuild changes or leaves out, and why:

| Old app | Rebuild | Why |
|---|---|---|
| No-fly tested at the spot's centre only | Tested on the centre and outline | A field reaching into an airport ring was shown as OK to fly (37 spots in the Marche test tile). |
| Airports, military bases, national parks and resorts mapped as relations came back without their outline | Their outlines are fetched and joined | Phuket International is a relation: distances were measured from its runway, so places 8–9 km from its fence showed as OK with a 9 km keep-out. |
| Military areas and line hazards only inside the scan area | Fetched up to 500 m around each tile | The 300 m military ring and the rail, power, road, housing and golf distances stopped at the tile edge. |
| Every protected area cost −15 | Only national parks and IUCN class 1a, 1b, 2 | Matches what the rule says; other reserves are spots with a warning. |
| A prohibited openAIP area active "by NOTAM" only warned | Always no-fly | Safer: a prohibited area is never fine to fly in. |
| Minimum spot size was a setting (0.2, 0.5, 2 or 10 ha) | Fixed at 0.5 ha (the old default) | Every pilot's tiles are scanned the same way, so the shared cache works for everyone. |
| Scan a circle (2–30 km) around a point | Scan the map tiles in view (at most the scan size from Profile around the map centre) | Fixed tiles are what makes the shared cache possible. |
| Large scans (over 10 km) used rough boxes for housing and skipped small grass areas | Always the detailed version | Each tile query is small enough. |
| Satellite land cover (Esri Sentinel-2) found open land and "trees in it / tree lines" | Not yet: **coming later** | The brief keeps it for after launch. Without it, open land gets no "things to fly around" points and no "satellite: open ground" bonus (+6), and the playground rule only lifts empty lots. The best possible points are unchanged, so open land scores a little lower than in an old-app scan that had land cover. |
| Wikidata abandoned places | **Coming later** | Brief. |
| Recent Sentinel-2 passes (cleared land) | **Coming later** | Brief. |
| Learned taste from flight ratings (±10) | Left out | Flights now have no rating; one score for everyone is easier to trust and explain. |
| +10 for spots on your own list or imported lists | Left out | Saved spots are shown as saved, not scored higher. Importing urbex lists is cut. |
| "Ignore this airfield" | Left out | Not in the brief; a no-fly ring stays a no-fly ring. |
| Busy times (temples, markets, schools by hour) | Left out | Cut by the brief. |
| Point-by-point score table | A short list of reasons in plain words | Cut by the brief. The code still keeps every part (`Scored.parts`) for tests. |
| Lakes and private land hidden by default | Shown with their warnings; no-fly spots shown as red dots | The pilot sees why a place is not good instead of wondering where it went. |
| "Weather", "wind higher up", "real sunrise", "3-day planner" | Left out | Cut by the brief. |

## 6. Coming later

- **Esri Sentinel-2 land cover** (10 m): find open land that is not on the map, check mapped open
  land is really open (+6 × emptiness when 60 % or more is open ground, −12 when under 25 %),
  "things to fly around" for open land with trees in it or tree lines along its edges, and −4 for
  water next to a spot.
- **Recent Sentinel-2 passes**: spot land cleared since the yearly map.
- **Wikidata**: abandoned places, ruins, ghost towns and unfinished buildings that are not tagged in
  OpenStreetMap.
- Wind now and best time today on the spot card (the card has room for them).
