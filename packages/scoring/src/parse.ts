// Reads an Overpass answer into raw candidates and hazards, in latitude/longitude.
// This is what the shared scan cache stores per tile: no scores (they depend on the flying style
// and settings) and no local metres (they depend on where the map is centred).
// The rules follow v1's parse() exactly; prepare.ts does the geometry v1 did in the same pass.
import { AVOID, avoidIndex, closedVenue, privOf, typeOf, TYPES, type Tags } from './classify.ts';
import { polyArea, Proj, type XY } from './geo.ts';

export const TILE_DATA_VERSION = 2;

/** A line or ring as a flat list: [lat, lon, lat, lon, ...]. */
export type Flat = number[];
export type LL = [number, number];

export interface RawSpot {
  id: string; // OSM type + id, e.g. "way123"
  ty: number; // index into TYPES
  t: Tags; // the few tags the score reads
  c: LL; // representative point
  g?: Flat[]; // way: its ring or line; relation: its outer members
  b?: [number, number, number, number]; // relation bounds: minlat, minlon, maxlat, maxlon
}
export interface RawAir {
  id: string;
  cls: 'major' | 'minor' | 'strip' | 'heli';
  c: LL;
  name: string;
  g: Flat[]; // boundary pieces
}
export interface RawPriv {
  id: string;
  k: 'poly' | 'lines' | 'pt';
  what: string;
  name: string;
  g: Flat[];
  c?: LL;
  r?: number;
}
export interface RawSens {
  id: string;
  c: LL;
  a: number; // index into AVOID
  name: string;
}
export interface RawNamedLines {
  id: string;
  name: string;
  g: Flat[];
}
export interface TileData {
  v: number;
  spots: RawSpot[];
  air: RawAir[];
  runways: { id: string; g: Flat[] }[];
  sens: RawSens[];
  priv: RawPriv[];
  parks: RawNamedLines[];
  mil: RawNamedLines[];
  rail: { id: string; g: Flat }[];
  power: { id: string; g: Flat }[];
  road: { id: string; g: Flat }[];
  res: { id: string; g: Flat }[];
  streets: Flat; // points
  parking: Flat; // points
}

export const emptyTileData = (): TileData => ({
  v: TILE_DATA_VERSION, spots: [], air: [], runways: [], sens: [], priv: [], parks: [], mil: [],
  rail: [], power: [], road: [], res: [], streets: [], parking: [],
});

/** Tags the score and the spot card read; everything else is dropped to keep cache rows small. */
const KEEP_TAGS = ['name', 'name:en', 'access', 'leisure', 'landuse', 'ownership', 'boundary', 'natural', 'historic', 'tourism'];

interface OsmGeom {
  lat: number;
  lon: number;
}
export interface OsmElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: OsmGeom;
  bounds?: { minlat: number; minlon: number; maxlat: number; maxlon: number };
  geometry?: (OsmGeom | null)[];
  members?: { type: string; role: string; geometry?: (OsmGeom | null)[] }[];
  tags?: Tags;
}

export interface ParseOptions {
  /** Smallest area kept, in m². v1's default was 0.5 ha. */
  minArea?: number;
  /** Round coordinates to 6 decimals (about 10 cm) to keep cache rows small. Default true. */
  round?: boolean;
}

export function parseOverpass(data: { elements: OsmElement[] }, opts: ParseOptions = {}): TileData {
  const minArea = opts.minArea ?? 5000;
  const rd = opts.round === false ? (v: number) => v : (v: number) => Math.round(v * 1e6) / 1e6;
  const out = emptyTileData();
  const seen = new Set<string>();
  const ll = (g: OsmGeom): LL => [rd(g.lat), rd(g.lon)];
  const flat = (geo: (OsmGeom | null)[]): Flat => {
    const f: Flat = [];
    for (const g of geo) if (g) f.push(rd(g.lat), rd(g.lon));
    return f;
  };
  // all line pieces of a way or relation (outer members only)
  const lines = (el: OsmElement): Flat[] =>
    el.geometry
      ? [flat(el.geometry)]
      : el.members
        ? el.members.filter((m) => m.geometry && m.role !== 'inner').map((m) => flat(m.geometry!))
        : [];
  const closedFlat = (f: Flat) => f.length > 6 && f[0] === f[f.length - 2] && f[1] === f[f.length - 1];
  // outlines of a way or relation: a relation's outer pieces are joined end to end into rings, so a
  // boundary drawn as several ways (most airports and military bases) still has an inside
  const rings = (el: OsmElement, thin = 0): Flat[] => {
    const L = lines(el).filter((f) => f.length >= 4);
    const out = el.type === 'relation' ? joinPieces(L) : L;
    return thin ? out.map((f) => thinFlat(f, thin)) : out;
  };
  const geoOk = (geo: (OsmGeom | null)[] | undefined): geo is OsmGeom[] => !!geo && geo.every(Boolean);

  for (const el of data.elements || []) {
    const t = el.tags || {},
      key = el.type + el.id;
    const pt: OsmGeom | null =
      el.center || (el.lat != null ? { lat: el.lat, lon: el.lon! } : null) ||
      (el.bounds ? { lat: (el.bounds.minlat + el.bounds.maxlat) / 2, lon: (el.bounds.minlon + el.bounds.maxlon) / 2 } : null);
    if (t.aeroway === 'helipad' || t.aeroway === 'heliport') {
      if (pt) out.air.push({ id: key, cls: 'heli', c: ll(pt), g: [], name: t.name || 'Helipad' });
      continue;
    }
    if (t.aeroway === 'runway') {
      const L = lines(el);
      if (L.length) out.runways.push({ id: key, g: L });
      continue;
    }
    if (t.aeroway === 'aerodrome' || t.aeroway === 'airstrip') {
      if (!pt) continue;
      const big = t.icao || t.iata || t.military ||
        /international|regional|public|military/.test((t['aerodrome:type'] || '') + (t.aerodrome || ''));
      out.air.push({
        id: key, cls: big ? 'major' : t.aeroway === 'airstrip' ? 'strip' : 'minor', c: ll(pt), g: rings(el),
        // English name when the local one is in another script
        name: (/[a-z]/i.test(t.name || '') ? t.name : t['name:en'] || t.name) || (t.aeroway === 'airstrip' ? 'Airstrip' : 'Airfield'),
      });
      continue;
    }
    if (t.amenity === 'parking') {
      if (pt) out.parking.push(rd(pt.lat), rd(pt.lon));
      continue;
    }
    const pv = closedVenue(t) ? null : privOf(t); // an abandoned hotel is a bando, not resort grounds
    if (pv) {
      const name = t.name || t['name:en'] || '';
      if (el.type === 'node') {
        // a golf course mapped as a point only
        if (pt && t.leisure === 'golf_course') out.priv.push({ id: key, k: 'pt', what: pv, name, g: [], c: ll(pt), r: 500 });
      } else {
        const L = rings(el, 15);
        if (el.type === 'relation' || L.some(closedFlat)) out.priv.push({ id: key, k: 'poly', what: pv, name, g: L });
        else if (L.length) out.priv.push({ id: key, k: 'lines', what: pv, name, g: L }); // e.g. golf holes drawn as lines
      }
    }
    if (t.amenity === 'place_of_worship' || t.amenity === 'marketplace') continue;
    const av = avoidIndex(t);
    if (av >= 0 && pt) {
      out.sens.push({ id: key, c: ll(pt), a: av, name: t.name || t['name:en'] || AVOID[av][1] });
      continue;
    }
    // only a national park or a strictly protected area (IUCN class 1a, 1b, 2) costs points; other
    // reserves (class 4, 5, 97...) are spots of their own and get a warning when scored
    if (el.type !== 'node' && (t.boundary === 'national_park' || (t.boundary === 'protected_area' && /^(1a|1b|2)$/.test(t.protect_class || '')))) {
      const L = rings(el, 15);
      if (L.length) out.parks.push({ id: key, g: L, name: t.name || t['name:en'] || 'Protected area' });
      continue;
    }
    if (t.railway === 'rail' && el.geometry) {
      out.rail.push({ id: key, g: flat(el.geometry) });
      continue;
    }
    if (t.landuse === 'residential') {
      if (el.geometry) out.res.push({ id: key, g: flat(el.geometry) });
      else if (el.bounds) {
        const b = el.bounds;
        out.res.push({ id: key, g: [b.minlat, b.minlon, b.minlat, b.maxlon, b.maxlat, b.maxlon, b.maxlat, b.minlon, b.minlat, b.minlon].map(rd) });
      }
      continue;
    }
    if (/^(residential|living_street)$/.test(t.highway || '')) {
      if (pt) out.streets.push(rd(pt.lat), rd(pt.lon));
      continue;
    }
    if (t.power === 'line' && el.geometry) {
      out.power.push({ id: key, g: flat(el.geometry) });
      continue;
    }
    if (t.highway && el.geometry) {
      out.road.push({ id: key, g: flat(el.geometry) });
      continue;
    }
    if ((t.landuse === 'military' || t.military) && el.type !== 'node') {
      const L = rings(el);
      if (L.length) out.mil.push({ id: key, g: L, name: t.name || 'Military area' });
      continue;
    }
    if (seen.has(key)) continue;
    seen.add(key);
    const ty = typeOf(t);
    if (!ty) continue;
    const tyIdx = TYPES.indexOf(ty);
    const isPoint = ty[3];
    let c: OsmGeom,
      area = 0,
      g: Flat[] | undefined,
      b: RawSpot['b'];
    if (el.type === 'node') c = { lat: el.lat!, lon: el.lon! };
    else if (el.type === 'way' && geoOk(el.geometry)) {
      const geo = el.geometry;
      g = [flat(geo)];
      c = { lat: geo.reduce((s, p) => s + p.lat, 0) / geo.length, lon: geo.reduce((s, p) => s + p.lon, 0) / geo.length };
      if (closedGeo(geo)) area = areaOf(geo);
    } else if (el.type === 'relation' && el.members) {
      const outs = el.members.filter((m) => m.role !== 'inner' && geoOk(m.geometry));
      g = outs.map((m) => flat(m.geometry!));
      const bd = el.bounds;
      if (!bd) continue;
      b = [rd(bd.minlat), rd(bd.minlon), rd(bd.maxlat), rd(bd.maxlon)];
      c = { lat: (bd.minlat + bd.maxlat) / 2, lon: (bd.minlon + bd.maxlon) / 2 };
      for (const m of outs) area += closedGeo(m.geometry as OsmGeom[]) ? areaOf(m.geometry as OsmGeom[]) : 0;
      if (!area) area = boxArea(bd) * 0.5;
    } else continue;
    // the exact minimum-area filter runs again in prepare(); this one only drops what can never pass
    const slack = 0.98;
    if (area < minArea * slack && !(isPoint && el.type !== 'relation')) continue;
    if (ty[2] === 'water' && area < Math.max(minArea, 20000) * slack) continue; // skip ponds
    if (t.access === 'no' && !isPoint) continue;
    const kept: Tags = {};
    for (const k of KEEP_TAGS) if (t[k]) kept[k] = t[k];
    out.spots.push({ id: key, ty: tyIdx, t: kept, c: ll(c), ...(g ? { g } : {}), ...(b ? { b } : {}) });
  }
  return out;
}

/** Join line pieces that share end points into longer lines and rings (a relation's outer ways). */
export function joinPieces(pieces: Flat[]): Flat[] {
  const left = pieces.map((f) => f.slice());
  const out: Flat[] = [];
  const same = (f: Flat, i: number, g: Flat, j: number) => f[i] === g[j] && f[i + 1] === g[j + 1];
  const rev = (f: Flat) => {
    const r: Flat = [];
    for (let i = f.length - 2; i >= 0; i -= 2) r.push(f[i], f[i + 1]);
    return r;
  };
  while (left.length) {
    let cur = left.shift()!;
    for (let grew = true; grew && !(cur.length > 6 && same(cur, 0, cur, cur.length - 2)); ) {
      grew = false;
      for (let k = 0; k < left.length; k++) {
        const g = left[k],
          e = cur.length - 2,
          ge = g.length - 2;
        let add: Flat | null = null,
          front = false;
        if (same(cur, e, g, 0)) add = g;
        else if (same(cur, e, g, ge)) add = rev(g);
        else if (same(cur, 0, g, ge)) {
          add = g;
          front = true;
        } else if (same(cur, 0, g, 0)) {
          add = rev(g);
          front = true;
        }
        if (!add) continue;
        cur = front ? add.concat(cur.slice(2)) : cur.concat(add.slice(2));
        left.splice(k, 1);
        grew = true;
        break;
      }
    }
    out.push(cur);
  }
  return out;
}

/** Drop points closer than `m` metres to the last kept one (keeps the ends). Big park outlines
 *  have thousands of points; this keeps cache rows small without moving the edge much. */
function thinFlat(f: Flat, m: number): Flat {
  if (f.length < 400) return f;
  const k = 111320,
    cos = Math.cos((f[0] * Math.PI) / 180);
  const o: Flat = [f[0], f[1]];
  for (let i = 2; i < f.length - 2; i += 2) {
    const dy = (f[i] - o[o.length - 2]) * k,
      dx = (f[i + 1] - o[o.length - 1]) * k * cos;
    if (dx * dx + dy * dy >= m * m) o.push(f[i], f[i + 1]);
  }
  o.push(f[f.length - 2], f[f.length - 1]);
  return o;
}

const closedGeo = (g: OsmGeom[]) => g.length > 3 && g[0].lat === g[g.length - 1].lat && g[0].lon === g[g.length - 1].lon;
function areaOf(g: OsmGeom[]) {
  const P = new Proj(g[0].lat, g[0].lon);
  return polyArea(g.map((p) => P.xy(p.lat, p.lon)));
}
function boxArea(b: { minlat: number; minlon: number; maxlat: number; maxlon: number }) {
  const P = new Proj(b.minlat, b.minlon);
  const a: XY = P.xy(b.minlat, b.minlon),
    z = P.xy(b.maxlat, b.maxlon);
  return Math.abs((z[0] - a[0]) * (z[1] - a[1]));
}

/** Join tiles into one, dropping features that sit in more than one tile. */
export function mergeTiles(tiles: TileData[]): TileData {
  if (tiles.length === 1) return tiles[0];
  const out = emptyTileData();
  const seen = new Set<string>();
  const once = (cat: string, id: string, extra = '') => {
    const k = cat + id + extra;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  };
  const pts = new Set<string>();
  for (const t of tiles) {
    for (const s of t.spots) if (once('s', s.id)) out.spots.push(s);
    for (const a of t.air) if (once('a', a.id)) out.air.push(a);
    for (const r of t.runways) if (once('rw', r.id)) out.runways.push(r);
    for (const x of t.sens) if (once('se', x.id, x.c.join())) out.sens.push(x);
    for (const x of t.priv) if (once('pv', x.id)) out.priv.push(x);
    for (const x of t.parks) if (once('pk', x.id)) out.parks.push(x);
    for (const x of t.mil) if (once('m', x.id)) out.mil.push(x);
    for (const x of t.rail) if (once('rl', x.id)) out.rail.push(x);
    for (const x of t.power) if (once('pw', x.id)) out.power.push(x);
    for (const x of t.road) if (once('rd', x.id)) out.road.push(x);
    for (const x of t.res) if (once('rs', x.id)) out.res.push(x);
    for (const [key, arr] of [['st', t.streets], ['pa', t.parking]] as const)
      for (let i = 0; i < arr.length; i += 2) {
        const k = key + arr[i] + ',' + arr[i + 1];
        if (pts.has(k)) continue;
        pts.add(k);
        (key === 'st' ? out.streets : out.parking).push(arr[i], arr[i + 1]);
      }
  }
  return out;
}

/** Check that something read from the cache looks like tile data, so a bad row can't break the app. */
export function isTileData(x: unknown): x is TileData {
  if (!x || typeof x !== 'object') return false;
  const d = x as TileData;
  return d.v === TILE_DATA_VERSION && Array.isArray(d.spots) && Array.isArray(d.air) && Array.isArray(d.runways) &&
    Array.isArray(d.sens) && Array.isArray(d.priv) && Array.isArray(d.parks) && Array.isArray(d.mil) &&
    Array.isArray(d.rail) && Array.isArray(d.power) && Array.isArray(d.road) && Array.isArray(d.res) &&
    Array.isArray(d.streets) && Array.isArray(d.parking) &&
    d.spots.every((s) => s && typeof s.id === 'string' && Number.isInteger(s.ty) && s.ty >= 0 && s.ty < TYPES.length &&
      Array.isArray(s.c) && Number.isFinite(s.c[0]) && Number.isFinite(s.c[1])) &&
    d.sens.every((s) => s && Number.isInteger(s.a) && s.a >= 0 && s.a < AVOID.length) &&
    d.air.every((a) => a && ['major', 'minor', 'strip', 'heli'].includes(a.cls) && isLL(a.c) && isFlats(a.g)) &&
    d.runways.every((r) => r && isFlats(r.g)) &&
    d.mil.every((m) => m && isFlats(m.g)) &&
    d.parks.every((x) => x && isFlats(x.g)) &&
    d.priv.every((x) => x && ['pt', 'poly', 'lines'].includes(x.k) && isFlats(x.g) && (x.k !== 'pt' || isLL(x.c))) &&
    [d.rail, d.power, d.road, d.res].every((arr) => arr.every((x) => x && isFlat(x.g))) &&
    d.spots.every((s) => (s.t == null || (typeof s.t === 'object' && !Array.isArray(s.t))) && (s.g == null || isFlats(s.g)));
}

const isNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const isLL = (v: unknown) => Array.isArray(v) && v.length === 2 && isNum(v[0]) && isNum(v[1]);
const isFlat = (v: unknown) => Array.isArray(v) && v.length % 2 === 0 && v.every(isNum);
const isFlats = (v: unknown) => Array.isArray(v) && v.every(isFlat);
