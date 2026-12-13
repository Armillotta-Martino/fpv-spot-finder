// No-fly and warning shapes for the map, as GeoJSON in latitude/longitude.
import { d2, inPoly, lineDist, type XY } from './geo.ts';
import type { Area } from './prepare.ts';
import { airDist, airRadius, type Settings } from './score.ts';

export interface HazardProps {
  kind: 'airport' | 'helipad' | 'military' | 'sensitive' | 'zone';
  level: 'no' | 'warn';
  name: string;
  /** Short plain text for a tap on the shape. */
  note: string;
}
export interface HazardFeature {
  type: 'Feature';
  properties: HazardProps;
  geometry: { type: 'Polygon'; coordinates: [number, number][][] };
}
export interface HazardCollection {
  type: 'FeatureCollection';
  features: HazardFeature[];
}

const fmtKm = (m: number) => (m >= 1000 ? `${Math.round(m / 100) / 10} km` : `${Math.round(m)} m`);

/** The 300 m ring around a military area: walk out along 72 directions from the middle of its box. */
export function milOutline(m: Area['H']['mil'][number], R: number): XY[] {
  const [x0, y0, x1, y1] = m.bb;
  const c: XY = [(x0 + x1) / 2, (y0 + y1) / 2];
  const far = Math.hypot(x1 - x0, y1 - y0) / 2 + R + 10;
  const dist = (p: XY) => (inPoly(p, m.pts) ? 0 : lineDist(p, m.pts));
  const out: XY[] = [];
  for (let k = 0; k < 72; k++) {
    const u = [Math.cos((k * Math.PI) / 36), Math.sin((k * Math.PI) / 36)];
    let lo = 0,
      hi = far;
    for (let i = 0; i < 22; i++) {
      const r = (lo + hi) / 2;
      if (dist([c[0] + u[0] * r, c[1] + u[1] * r]) < R) lo = r;
      else hi = r;
    }
    out.push([c[0] + u[0] * hi, c[1] + u[1] * hi]);
  }
  return out;
}

/** Keep-out outline around an airport: walk out along 72 directions until the distance reaches the ring size. */
export function airOutline(a: Area['H']['air'][number], R: number): XY[] {
  const out: XY[] = [],
    hi0 = R + a.ext + 10;
  for (let k = 0; k < 72; k++) {
    const u = [Math.cos((k * Math.PI) / 36), Math.sin((k * Math.PI) / 36)];
    let lo = 0,
      hi = hi0;
    for (let i = 0; i < 22; i++) {
      const m = (lo + hi) / 2;
      if (airDist(a, [a.c[0] + u[0] * m, a.c[1] + u[1] * m]) < R) lo = m;
      else hi = m;
    }
    out.push([a.c[0] + u[0] * hi, a.c[1] + u[1] * hi]);
  }
  return out;
}

function circle(c: XY, r: number, n = 48): XY[] {
  const out: XY[] = [];
  for (let k = 0; k < n; k++) out.push([c[0] + Math.cos((k * 2 * Math.PI) / n) * r, c[1] + Math.sin((k * 2 * Math.PI) / n) * r]);
  return out;
}

export function hazardShapes(area: Area, settings: Settings): HazardCollection {
  const P = area.proj;
  const ring = (pts: XY[]): [number, number][] => {
    const r = pts.map((p) => {
      const l = P.ll(p);
      return [+l.lon.toFixed(6), +l.lat.toFixed(6)] as [number, number];
    });
    if (r.length && (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1])) r.push(r[0]);
    return r;
  };
  const features: HazardFeature[] = [];
  const add = (props: HazardProps, pts: XY[]) => {
    if (pts.length >= 3) features.push({ type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [ring(pts)] } });
  };
  for (const a of area.H.air) {
    const R = airRadius(a, settings.airportKeepOut);
    if (a.cls === 'heli') {
      add({ kind: 'helipad', level: 'warn', name: a.name, note: `Watch for helicopters within ${fmtKm(R)}. No flying within 150 m.` }, circle(a.c, R, 32));
      add({ kind: 'helipad', level: 'no', name: a.name, note: 'No flying within 150 m of a helipad.' }, circle(a.c, 150, 24));
      continue;
    }
    add({ kind: 'airport', level: 'no', name: a.name, note: `No flying within about ${fmtKm(R)} of its runways and boundary.` }, airOutline(a, R));
  }
  for (const m of area.H.mil) add({ kind: 'military', level: 'no', name: m.name, note: 'Military area: no flying within 300 m.' }, milOutline(m, 300));
  const seen = new Set<string>();
  for (const x of area.H.sens) {
    const [, label, noFly] = x.av;
    if (!noFly) continue;
    const k = label + Math.round(x.c[0] / 20) + ',' + Math.round(x.c[1] / 20);
    if (seen.has(k)) continue;
    seen.add(k);
    add({ kind: 'sensitive', level: 'no', name: x.name, note: `${label}: no flying within ${fmtKm(noFly)}.` }, circle(x.c, noFly, 32));
  }
  for (const z of area.H.zones)
    for (const r of z.rings) add({ kind: 'zone', level: z.level, name: z.name, note: `${z.label} (${z.lim}). Official airspace from openAIP.` }, r.pts);
  return { type: 'FeatureCollection', features };
}

/** The nearest airfield to a point, for "Nearest airfield: … 12 km away". */
export function nearestAirport(area: Area, p: XY) {
  let best: { name: string; d: number; cls: string } | null = null;
  for (const a of area.H.air) {
    if (a.cls === 'heli') continue;
    const d = a.segs.length ? airDist(a, p) : d2(p, a.c);
    if (!best || d < best.d) best = { name: a.name, d, cls: a.cls };
  }
  return best;
}
