// The OpenStreetMap (Overpass API) queries. One query per map tile finds every candidate spot and
// hazard; a second, small query checks buildings, fences and roads around a few spots.
import { growBox, type Box } from './tiles.ts';
import type { LatLon } from './geo.ts';

/** Free volunteer servers, the fallback when the site's own helper (/api/osm) is not there or is
 *  busy. overpass-api.de is left out on purpose: its rules now ask websites and apps not to use it,
 *  and it bans busy addresses. */
export const OVERPASS_SERVERS = [
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

const bb = (b: Box) => [b.s, b.w, b.n, b.e].map((v) => v.toFixed(5)).join(',');

/** The tile query. Same features as the old app's scan query, but for a square tile instead of a
 *  circle: candidates inside the tile, line hazards up to 500 m around it (so distance rules work at
 *  the tile edge), airports up to 30 km around it, and places to avoid up to 2 km around it.
 *  Hazards mapped as relations (most airports, military bases, national parks, resorts) are asked
 *  for separately with their member outlines, which `out tags` leaves out. */
export function buildTileQuery(tile: Box): string {
  const b = bb(tile),
    w = bb(growBox(tile, 30000)),
    e = bb(growBox(tile, 2000)),
    p = bb(growBox(tile, 3000)),
    m = bb(growBox(tile, 500));
  return `[out:json][timeout:120];
(
 way["leisure"~"^(park|nature_reserve|common)$"](${b});
 relation["leisure"~"^(park|nature_reserve|common)$"](${b});
 way["landuse"~"^(meadow|grass|quarry|brownfield|greenfield|farmland|village_green|landfill)$"](${b});
 relation["landuse"~"^(meadow|quarry|brownfield|greenfield|farmland)$"](${b});
 way["natural"~"^(beach|heath|scrub|grassland|bare_rock|sand|cliff)$"](${b});
 relation["natural"~"^(beach|heath|grassland|bare_rock|sand)$"](${b});
 nwr["historic"="ruins"](${b});
 nwr["ruins"="yes"](${b});
 nwr["abandoned:building"](${b});
 nwr["building"]["abandoned"](${b});
 nwr["building"]["disused"](${b});
 nwr["building"~"^(ruins|abandoned)$"](${b});
 nwr["abandoned:tourism"](${b});
 nwr["disused:tourism"](${b});
 nwr["abandoned:leisure"](${b});
 nwr["disused:leisure"](${b});
 way["abandoned:shop"](${b});
 way["disused:shop"~"^(mall|department_store|supermarket)$"](${b});
 nwr["tourism"]["abandoned"](${b});
 nwr["tourism"]["disused"](${b});
 nwr["leisure"]["abandoned"](${b});
 nwr["leisure"]["disused"](${b});
 nwr["disused:building"](${b});
 nwr["abandoned:amenity"](${b});
 nwr["disused:amenity"](${b});
 nwr["abandoned:man_made"](${b});
 nwr["disused:man_made"](${b});
 nwr["abandoned:landuse"](${b});
 nwr["disused:landuse"](${b});
 way["landuse"="industrial"]["disused"="yes"](${b});
 nwr["man_made"="works"]["disused"="yes"](${b});
 way["landuse"="construction"](${b});
 way["building"="construction"](${b});
 way["railway"~"^(abandoned|disused)$"](${b});
 nwr["name"~"ร้าง|abbandonat|dismess|rudere|ruderi|diroccat|fatiscent|^ex[ -]|abandoned|derelict|disused|verlassen|abandonn|abandonad",i](${b});
 node["natural"="peak"](${b});
 way["waterway"="dam"](${b});
 way["man_made"="dam"](${b});
 node["tourism"="viewpoint"](${b});
 way["natural"="water"]["water"~"^(reservoir|lake|lagoon|basin)$"](${b});
 way["natural"="water"][!"water"](${b});
 relation["natural"="water"]["water"!~"^(river|canal|stream|ditch|drain|wastewater)$"](${b});
 way["landuse"~"^(reservoir|basin)$"](${b});
 way["power"="line"](${m});
 way["highway"~"^(motorway|trunk|primary)$"](${m});
 way["landuse"="military"](${m});
 way["military"](${m});
 way["landuse"="residential"](${m});
 way["railway"="rail"](${m});
 way["boundary"="national_park"](${b});
 way["boundary"="protected_area"]["protect_class"~"^(1a|1b|2)$"](${b});
 way["leisure"~"^(golf_course|resort)$"](${m});
 node["leisure"="golf_course"](${m});
 way["golf"~"^(hole|fairway|green|tee|rough|driving_range)$"](${m});
 way["tourism"~"^(resort|hotel|camp_site|theme_park)$"](${m});
 way["landuse"="cemetery"](${m});
 way["amenity"~"^(grave_yard|school|university|college|kindergarten|hospital)$"](${m});
 way["access"~"^(private|no)$"]["landuse"](${m});
 way["access"~"^(private|no)$"]["leisure"](${m});
 node["aeroway"~"^(aerodrome|airstrip)$"](${w});
 way["aeroway"~"^(aerodrome|airstrip)$"](${w});
 way["aeroway"="runway"](${w});
);
out tags geom qt;
(
 relation["aeroway"~"^(aerodrome|airstrip)$"](${w});
 relation["landuse"="military"](${m});
 relation["military"](${m});
 relation["boundary"="national_park"](${b});
 relation["boundary"="protected_area"]["protect_class"~"^(1a|1b|2)$"](${b});
 relation["leisure"~"^(golf_course|resort)$"](${m});
 relation["tourism"~"^(resort|hotel|theme_park)$"](${m});
);
out geom qt;
(
 nwr["aeroway"~"^(helipad|heliport)$"](${e});
 nwr["amenity"~"^(school|kindergarten|hospital|prison|police|townhall|courthouse|embassy)$"](${e});
 nwr["office"~"^(government|diplomatic)$"](${e});
 nwr["historic"="palace"](${e});
 nwr["building"="palace"](${e});
 nwr["name"~"Royal Palace|พระราชวัง|พระตำหนัก",i](${p});
 nwr["power"~"^(plant|substation)$"](${e});
 nwr["leisure"="stadium"](${e});
 nwr["landuse"="port"](${e});
 nwr["amenity"="parking"](${e});
 way["highway"~"^(residential|living_street)$"](${b});
);
out tags center qt;`;
}

/** Only what makes a place no-fly from OpenStreetMap: airports (30 km around), runways and
 *  military areas (500 m around). Used to re-check a tile that came from the shared cache, which
 *  another pilot wrote and so cannot be trusted for safety. */
export function buildHazardQuery(tile: Box): string {
  const w = bb(growBox(tile, 30000)),
    m = bb(growBox(tile, 500));
  return `[out:json][timeout:60];
(
 node["aeroway"~"^(aerodrome|airstrip)$"](${w});
 way["aeroway"~"^(aerodrome|airstrip)$"](${w});
 way["aeroway"="runway"](${w});
 way["landuse"="military"](${m});
 way["military"](${m});
);
out tags geom qt;
(
 relation["aeroway"~"^(aerodrome|airstrip)$"](${w});
 relation["landuse"="military"](${m});
 relation["military"](${m});
);
out geom qt;`;
}

export interface DetailTarget {
  ll: LatLon;
  area: number;
}

const r = (v: number) => Math.round(v);
const ll6 = (p: LatLon) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;
const clampN = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const bldRadius = (area: number) => clampN(Math.sqrt(area || 0) / 2, 60, 300) + 100;
export const accRadius = (area: number) => clampN(Math.sqrt(area || 0) / 2, 60, 400);

/** One query for up to 10 spots: buildings around each (v1 "building density") and fences,
 *  gates and roads around each (v1 "access"). Answers come back as two groups. */
export function buildDetailQuery(list: DetailTarget[]): string {
  const bld = list.map((s) => `way["building"](around:${r(bldRadius(s.area))},${ll6(s.ll)});`).join('');
  const acc = list
    .map((s) => {
      const A = accRadius(s.area),
        c = ll6(s.ll);
      return `way["barrier"~"^(fence|wall)$"](around:${r(A + 30)},${c});node["barrier"~"^(gate|lift_gate)$"](around:${r(A + 30)},${c});way["highway"](around:${r(A + 150)},${c});`;
    })
    .join('');
  return `[out:json][timeout:90];(${bld});out center qt;(${acc});out tags geom qt;`;
}

/** Five ground heights per spot (centre and four points around it) from Open-Meteo, no key. */
export function elevationPoints(list: DetailTarget[]): [number, number][] {
  const pts: [number, number][] = [];
  for (const s of list) {
    const off = clampN(Math.sqrt(s.area || 40000) / 2, 60, 400);
    const dy = off / 110540,
      dx = off / (111320 * Math.cos((s.ll.lat * Math.PI) / 180));
    const { lat, lon } = s.ll;
    pts.push([lat, lon], [lat + dy, lon], [lat - dy, lon], [lat, lon + dx], [lat, lon - dx]);
  }
  return pts;
}

export const elevationUrl = (pts: [number, number][]) =>
  `https://api.open-meteo.com/v1/elevation?latitude=${pts.map((p) => p[0].toFixed(5)).join(',')}&longitude=${pts.map((p) => p[1].toFixed(5)).join(',')}`;
