# FPV Spot Finder

A map app that suggests places to fly FPV: open ground, abandoned buildings, quarries and hills near you, scored and checked against airfields and sensitive places.

- Flying styles (all-round, freestyle, cinematic, mountain surfing, tiny whoop) change what scores high
- The top spots are checked against real building counts and terrain relief
- Finds bandos from many tags: abandoned or disused buildings, industrial sites, stalled construction, abandoned railways
- Dams, lakes, reservoirs and viewpoints
- Satellite land cover (Esri Sentinel-2, 10 m) finds open land that is not on the map, and checks whether mapped spots are really open
- Abandoned places, ruins, ghost towns and unfinished buildings from Wikidata
- Import your own urbex or bando maps (KML from Google My Maps, GPX, GeoJSON, CSV); they show on the map and join the suggestions
- Search radius from 2 to 30 km
- Candidates and hazards come from OpenStreetMap (Overpass API)
- Wind, gusts and terrain relief come from Open-Meteo
- Place search uses Photon
- Your own spots are saved in your browser, with JSON export and import

Suggestions only. The airfield rings are rough distances, not official no-fly zones. Before flying, check your country's drone rules, the official airspace map and the landowner's permission.

Run locally with `python -m http.server 8765` and open http://localhost:8765.
