// Turns raw tile data (latitude/longitude) into shapes in local metres around a centre point,
// ready for scoring. This is the geometry half of v1's parse(): areas, the minimum-area filter,
// runways joined to their airports, and the quick-lookup grids.
import { AVOID, KIND_LABEL, TYPES, type Avoid, type Kind, type Tags } from './classify.ts';
import { d2, grid, inPoly, nearBB, polyArea, Proj, shape, type BBox, type Grid, type LatLon, type Shape, type XY } from './geo.ts';
import type { Flat, RawAir, TileData } from './parse.ts';
import type { RawZone } from './openaip.ts';

export interface Spot {
  id: string;
  src: 'osm' | 'community' | 'saved' | 'pin';
  kind: Kind;
  label: string;
  isPoint: boolean;
  name: string;
  tags: Tags;
  ll: LatLon;
  p: XY;
  area: number;
  rings: LatLon[][];
  poly: XY[] | null;
  bb: BBox | null;
  // filled in by the detail checks (terrain, buildings, fences and roads); null until then
  relief: number | null;
  bld: { n: number; inside: number; D: number } | null;
  bldNone?: boolean;
  acc?: Access | null;
}
export interface Access {
  fence: 'full' | 'part' | 'none';
  road: 'public' | 'private' | 'none';
  gate: boolean;
  pubD: number | null;
}

export interface Airport {
  id: string;
  cls: 'major' | 'minor' | 'strip' | 'heli';
  c: XY;
  ll: LatLon;
  segs: Shape[];
  polys: Shape[];
  name: string;
  ext: number;
  src?: 'osm' | 'openaip';
}
export interface Sensitive {
  c: XY;
  ll: LatLon;
  av: Avoid;
  name: string;
}
export interface Zone {
  name: string;
  level: 'no' | 'warn';
  label: string;
  pen: number;
  lim: string;
  rings: Shape[];
  bb: BBox;
}
export interface Hazards {
  air: Airport[];
  sens: Sensitive[];
  res: Shape[];
  streets: XY[];
  parking: XY[];
  power: Shape[];
  road: Shape[];
  mil: (Shape & { name: string })[];
  rail: Shape[];
  parks: { ways: XY[][]; bb: BBox; name: string }[];
  priv: { ways: XY[][]; bb: BBox; what: string; name: string }[];
  privPts: { c: XY; r: number; what: string; name: string }[];
  privLines: (Shape & { what: string; name: string })[];
  zones: Zone[];
  sg: Grid;
  pg: Grid;
}

export interface Area {
  proj: Proj;
  spots: Spot[];
  H: Hazards;
}

export interface PrepareOptions {
  minArea?: number;
}

export function prepare(data: TileData, centre: LatLon, opts: PrepareOptions = {}): Area {
  const minArea = opts.minArea ?? 5000;
  const P = new Proj(centre.lat, centre.lon);
  const xy = (f: Flat): XY[] => {
    const o: XY[] = [];
    for (let i = 0; i < f.length; i += 2) o.push(P.xy(f[i], f[i + 1]));
    return o;
  };
  const lls = (f: Flat): LatLon[] => {
    const o: LatLon[] = [];
    for (let i = 0; i < f.length; i += 2) o.push({ lat: f[i], lon: f[i + 1] });
    return o;
  };
  const pts = (f: Flat): XY[] => xy(f);
  const closed = (f: Flat) => f.length > 6 && f[0] === f[f.length - 2] && f[1] === f[f.length - 1];

  const H: Hazards = {
    air: [], sens: [], res: [], streets: [], parking: [], power: [], road: [], mil: [], rail: [], parks: [],
    priv: [], privPts: [], privLines: [], zones: [], sg: grid([]), pg: grid([], 400),
  };
  for (const a of data.air) {
    const segs = a.g.map((f) => shape(xy(f)));
    H.air.push({
      id: a.id, cls: a.cls, c: P.xy(a.c[0], a.c[1]), ll: { lat: a.c[0], lon: a.c[1] }, segs,
      polys: segs.filter((s) => s.pts.length > 3 && d2(s.pts[0], s.pts[s.pts.length - 1]) < 1), name: a.name, ext: 0,
    });
  }
  for (const x of data.priv) {
    if (x.k === 'pt' && x.c) H.privPts.push({ c: P.xy(x.c[0], x.c[1]), r: x.r || 500, what: x.what, name: x.name });
    else if (x.k === 'poly') {
      const ways = x.g.map(xy);
      H.priv.push({ ways, bb: shape(ways.flat()).bb, what: x.what, name: x.name });
    } else for (const f of x.g) H.privLines.push({ ...shape(xy(f)), what: x.what, name: x.name });
  }
  for (const x of data.sens) H.sens.push({ c: P.xy(x.c[0], x.c[1]), ll: { lat: x.c[0], lon: x.c[1] }, av: AVOID[x.a], name: x.name });
  for (const x of data.parks) {
    const ways = x.g.map(xy);
    H.parks.push({ ways, bb: shape(ways.flat()).bb, name: x.name });
  }
  for (const x of data.rail) H.rail.push(shape(xy(x.g)));
  for (const x of data.res) H.res.push(shape(xy(x.g)));
  H.streets = pts(data.streets);
  H.parking = pts(data.parking);
  for (const x of data.power) H.power.push(shape(xy(x.g)));
  for (const x of data.road) H.road.push(shape(xy(x.g)));
  for (const x of data.mil) for (const f of x.g) if (f.length >= 4) H.mil.push({ ...shape(xy(f)), name: x.name });

  const spots: Spot[] = [];
  for (const r of data.spots) {
    const ty = TYPES[r.ty];
    if (!ty) continue;
    const isPoint = ty[3];
    let area = 0,
      poly: XY[] | null = null;
    const rings = (r.g || []).map(lls);
    const isRel = !!r.b;
    if (!isRel && r.g && r.g[0] && closed(r.g[0])) {
      poly = xy(r.g[0]);
      area = polyArea(poly);
    } else if (isRel) {
      for (const f of r.g || []) area += closed(f) ? polyArea(xy(f)) : 0;
      if (!area) {
        const b = r.b!,
          a = P.xy(b[0], b[1]),
          z = P.xy(b[2], b[3]);
        area = Math.abs((z[0] - a[0]) * (z[1] - a[1])) * 0.5;
      }
    }
    const isNodeOrWay = !isRel;
    if (area < minArea && !(isPoint && isNodeOrWay)) continue;
    if (ty[2] === 'water' && area < Math.max(minArea, 20000)) continue;
    spots.push({
      id: r.id, src: 'osm', tags: r.t, label: ty[1], kind: ty[2], isPoint, name: r.t.name || '',
      ll: { lat: r.c[0], lon: r.c[1] }, p: P.xy(r.c[0], r.c[1]), area, rings, poly, bb: poly ? shape(poly).bb : null,
      relief: null, bld: null,
    });
  }
  // runways belong to the airport around them (or the nearest within 5 km); a lone runway counts as an airfield
  for (const rw of data.runways) {
    const L = rw.g.map(xy);
    if (!L.length || !L[0].length) continue;
    const m = L[0][Math.floor(L[0].length / 2)];
    let host = H.air.find((a) => a.cls !== 'heli' && a.polys.some((p) => nearBB(m, p.bb, 0) && inPoly(m, p.pts)));
    if (!host) {
      let bd = 5000;
      for (const a of H.air)
        if (a.cls !== 'heli' && d2(a.c, m) < bd) {
          bd = d2(a.c, m);
          host = a;
        }
    }
    if (!host) {
      host = { id: rw.id, cls: 'minor', c: m, ll: P.ll(m), segs: [], polys: [], name: 'Runway', ext: 0 };
      H.air.push(host);
    }
    host.segs.push(...L.map(shape));
  }
  for (const a of H.air) a.ext = Math.max(0, ...a.segs.flatMap((s) => s.pts.map((p) => d2(p, a.c))));
  H.sg = grid(H.streets);
  H.pg = grid(H.parking, 400);
  return { proj: P, spots, H };
}

/** A spot that is not from OpenStreetMap (a community spot, a saved spot, a pin), so it can be
 *  checked against the same hazards. */
export function pointSpot(area: Area, o: { id: string; src: Spot['src']; kind?: Kind; name: string; lat: number; lon: number }): Spot {
  const kind = o.kind || 'pin';
  return {
    id: o.id, src: o.src, kind, label: KIND_LABEL[kind] || 'Place', isPoint: true, name: o.name, tags: {},
    ll: { lat: o.lat, lon: o.lon }, p: area.proj.xy(o.lat, o.lon), area: 0, rings: [], poly: null, bb: null,
    relief: null, bld: null,
  };
}

/** Add openAIP zones and airfields to a prepared area: airfields OpenStreetMap missed are added,
 *  and ones it under-rated become major airports (v1 mergeAirports). Zones with the same id merge. */
export function addAirspace(area: Area, zones: RawZone[], airports: RawAir[]) {
  const P = area.proj,
    H = area.H;
  const byId = new Map<string, Zone>();
  for (const z of zones) {
    let Z = byId.get(z.id);
    if (!Z) {
      Z = { name: z.name, level: z.level, label: z.label, pen: z.pen, lim: z.lim, rings: [], bb: [Infinity, Infinity, -Infinity, -Infinity] };
      byId.set(z.id, Z);
    }
    for (const f of z.rings) {
      const pts: XY[] = [];
      for (let i = 0; i < f.length; i += 2) pts.push(P.xy(f[i], f[i + 1]));
      Z.rings.push(shape(pts));
    }
  }
  for (const Z of byId.values()) {
    if (!Z.rings.length) continue;
    Z.bb = [Math.min(...Z.rings.map((s) => s.bb[0])), Math.min(...Z.rings.map((s) => s.bb[1])), Math.max(...Z.rings.map((s) => s.bb[2])), Math.max(...Z.rings.map((s) => s.bb[3]))];
    H.zones.push(Z);
  }
  for (const r of airports) {
    const a: Airport = { id: r.id, cls: r.cls, c: P.xy(r.c[0], r.c[1]), ll: { lat: r.c[0], lon: r.c[1] }, segs: [], polys: [], ext: 0, name: r.name, src: 'openaip' };
    const near = H.air.filter((b) => (b.cls === 'heli') === (a.cls === 'heli') && d2(b.c, a.c) < (a.cls === 'heli' ? 300 : 3000));
    if (!near.length) {
      H.air.push(a);
      continue;
    }
    if (a.cls === 'major') near.forEach((b) => (b.cls = 'major'));
  }
}
