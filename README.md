# FPV Spot Finder

A map app that suggests places to fly FPV: open ground, abandoned buildings, quarries and hills near you, scored and checked against airfields and sensitive places.

**Try it:** [armillotta-martino.github.io/fpv-spot-finder](https://armillotta-martino.github.io/fpv-spot-finder/)

![Spots found and scored around Jesi, Italy](https://armillottamartino.com/RESULT/portfolio/fpv-spot-finder/map.webp)

<img src="https://armillottamartino.com/RESULT/portfolio/fpv-spot-finder/spot.webp" width="62%" alt="A spot with its score worked out"> <img src="https://armillottamartino.com/RESULT/portfolio/fpv-spot-finder/phone.webp" width="25%" alt="The app on a phone">

- Flying styles (all-round, freestyle, cinematic, mountain surfing, tiny whoop) change what scores high
- "Things to fly around": bandos and structures, or open land with trees in it or tree lines along its edges, score higher for freestyle and tiny whoop; empty fields count less there (they still score well in all-round, for testing and long range)
- Open land with trees or a few structures to fly around counts almost like a bando in freestyle (up to 34 of 42 for its type)
- Water next to a spot costs points (a crash or failsafe there can lose the quad), and lakes count less as spots
- "How scores work" at the top of the suggestions lists every bonus and penalty with the real numbers for the chosen flying style
- Shops and bars that are only marked as closed are listed as "Closed business", not as bandos
- After a scan every spot is checked against real building counts, terrain relief, fences and access roads, best spots first; until a spot is checked those parts count as half, so unchecked spots are not pushed down. "Check this spot now" in a bubble checks one spot straight away
- Each spot's popup shows how its score is worked out, point by point
- Finds bandos from many tags: abandoned or disused buildings, industrial sites, stalled construction, abandoned railways
- Dams, lakes, reservoirs and viewpoints
- Satellite land cover (Esri Sentinel-2, 10 m) finds open land that is not on the map, and checks whether mapped spots are really open
- Abandoned places, ruins, ghost towns and unfinished buildings from Wikidata
- Community map (optional): pilots sign in with Google and share spots, notes, a rating and photos with each other. Reports hide a bad spot after three of them, one person looks after the map and can restore, delete or ban. Everything lives in a free Supabase project (Postgres + storage) that you own; see [SETUP.md](SETUP.md). With no project connected, the app simply runs without it
- Bandos anywhere in the world: a map layer (layers button, top right) that loads abandoned buildings, ruins and disused sites from OpenStreetMap for the part of the map you are looking at, keeps them on the device for a month so they also show with no signal, and lets you save one as your own, hide it ("Not a bando"), or add photos and a video link to it
- Import your own urbex or bando maps (KML from Google My Maps, GPX, GeoJSON, CSV); they show on the map and join the suggestions
- Pick a point: drop a pin on the map (the "Pick a point" button, or a long-press), drag it, see the search circle and scan around it
- Search radius from 2 to 30 km
- Skips lakes and reservoirs, and private land that looks open from above: golf courses, resorts and hotel grounds, school and hospital grounds, cemeteries and land tagged private (both can be switched off)
- Airports and airfields up to 30 km beyond the search area; the keep-out (9 km by default, the Thai rule) is measured from the airport boundary and runways, not just its centre point
- Places to avoid: royal palaces, prisons, embassies, government buildings, power stations, military areas, helipads, plus warnings near hospitals, schools, police, stadiums, ports, national parks and railways
- Candidates and hazards come from OpenStreetMap (Overpass API)
- Official airspace from openAIP (optional): paste your free openaip.net API key in the settings. Prohibited, restricted and danger areas and aerodrome traffic zones that reach down to drone height make a spot no-fly; control zones (CTR) give a warning. It also adds airfields that OpenStreetMap is missing, and an airspace chart layer. The key is saved only in your browser, never in this code. Airspace data © openAIP (CC BY-NC 4.0).
- Access badge on each checked spot: Public land, No fence mapped, Partly fenced, Fenced, Private (private road or gate), Usually private (quarries, dams, works) or Access unclear. Fences are often missing from the map, so "No fence mapped" is a hint, not a promise: look at the satellite photo
- Satellite photo of each spot in the list and in its popup
- "Not a good spot" hides a spot from future scans too; hidden spots are listed under My spots and can be shown again
- Thorough scans: every data source is retried, and the slow checks (buildings, terrain, fences) run until the top spots are all checked
- Your last scan is kept and shown again when you reopen the app
- Saved spots are linked to the matching spot in each new scan, so their score, access and date update; scans never change or delete your saved spots
- 3-day planner: the best times to fly from the hourly wind, gusts and rain forecast, with golden hour marked
- Sort the list by score, distance from the scan centre, distance from you, or type
- Share a spot as a link; the link opens it on the map with "Scan around it" and "Save"
- Installable app (Add to Home Screen): opens offline with your saved spots, last scan and the map tiles you have already viewed. Live searches and weather need a connection
- Each spot shows its score out of 100, every bonus as points got out of the most possible (for example 0/4 next to water), and the points it lost
- Flight log: "Flew here" with a date, a 1–5 rating and notes. Your ratings, and the spots you hide, nudge the scores of that type of spot up or down (up to 10 points)
- Sync between devices: saved spots, flights, hidden spots and place lists are kept in a secret Gist on your GitHub account (paste a token with only the "gist" permission on each device; it is stored only in that browser)
- Offline map areas: save the satellite photos of the area on screen before going somewhere with no signal
- Drone rules card for the scanned country (Thailand, Italy, other EU countries) with links to CAAT, D-Flight, ENAC and EASA, plus a D-Flight map link on Italian spots
- Sun direction: a small compass and lines on the map show where the sun rises and sets for each spot
- Getting there: nearest parking with walking time, whether a public road reaches the spot, and directions links
- Finds bandos by their names too: Thai ร้าง, Italian "Ex …" (Ex Fornace, Ex Cava), rudere, dismesso, abbandonato, and English abandoned / derelict
- Finds cleared land the yearly land cover map still calls "trees": compares 5 to 8 clear Sentinel-2 passes from the last year, drops passes that are shifted or hazy, and goes with the majority (contains modified Copernicus Sentinel data, served by Microsoft Planetary Computer, no key)
- Then and now: older satellite photos of a spot from Esri's World Imagery archive (back to about 2010), with the date each photo was taken, to see whether a building site is stalled or a bando is still there
- Busy times: schools, temples, churches, mosques, markets, stadiums, beaches and parks near a spot, with the hours they are usually busy; each spot shows its best calm, quiet time in the next 3 days
- Video range: from a pin or a spot, shades where hills block the line of sight to the quad (10 to 120 m high, 1.5 to 10 km); terrain only, from AWS Terrain Tiles
- Trip tab: 1 to 5 spots put in a good order with drive times (OSRM), the best spot at evening golden hour or sunrise, and a Google Maps route link
- Photos in the flight log: full size kept on the device, a small preview synced with the rest
- Where to fly: My spots ranks your saved spots near the map for today and tomorrow, from each spot's own forecast, its quiet hours and its real golden hour; tap one to open it on the map
- Real sunrise and sunset behind hills: from the terrain up to 40 km away, each spot shows when the sun goes behind the hills (and comes over them in the morning), and golden hour follows it
- Wind higher up: the wind at 80 and 120 m is shown and counts in the flying rating; spot bubbles warn about rough air when the wind comes over a hill just upwind, or swirls around buildings
- Cleaner layout: less-used settings fold under "More settings", the 3-day planner folds to one line with the best time, the tabs stay at the top while scrolling, and spot bubbles have a score badge, short chips, folded sections and a compact button grid; bubbles follow the light or dark theme
- Mark a bando the map doesn't know: "There's a bando here" on a pin, "It's a bando" on any spot, or "What is it?" when saving. It gets its own score and shows up in every scan
- Finds abandoned hotels, resorts, zoos, water parks, stadiums and malls, not only abandoned buildings
- Paste a Google Maps or Urbexology link in the search box to drop a pin there; spots link to the Urbexology map (a link only: their terms do not allow copying the places)
- Ignore a no-fly zone you know is useless (a closed airfield, or one where you have permission): tap its ✈ or red area, or "Ignore …" on a no-fly spot. Ignored ones show grey, spots near them keep a warning chip, and More settings lists them with "Use again". Synced between devices.
- Settings explained in plain words, grouped (which spots to look for, leave out, on the map, official airspace), and remembered between visits
- On phones the map buttons step aside while a spot bubble is open, so they never cover its text
- Wind, gusts and terrain relief come from Open-Meteo
- Sunrise, sunset, golden hour and first/last light for the scanned place, in its local time (calculated in the app, no extra service)
- Place search uses Photon
- Your own spots are saved in your browser, with JSON export and import

Suggestions only. The airfield rings are rough distances, not official no-fly zones. Before flying, check your country's drone rules, the official airspace map and the landowner's permission.

Live: https://armillotta-martino.github.io/fpv-spot-finder/

Run locally with `python -m http.server 8765` and open http://localhost:8765.
- Tidier screens: on phones the map fills the screen and the panel is a sheet you drag up and down (or tap its bar); "Sign in" and the settings gear sit at the top; settings, sync, offline areas, place lists and backups live in the Settings window; spot bubbles show four buttons (Save, Directions, Share, More) with the rest under More, and the wind, sun and score details folded
