// Flat geometry in local metres around a centre point. Over the 10–40 km a scan covers, an
// equirectangular projection is accurate to well under 1 %, which is all the scoring needs.

export type XY = [number, number];
export type BBox = [number, number, number, number]; // minX, minY, maxX, maxY
export interface Shape {
  pts: XY[];
  bb: BBox;
}
export interface LatLon {
  lat: number;
  lon: number;
}

export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export class Proj {
  readonly lat: number;
  readonly lon: number;
  readonly kx: number;
  readonly ky = 110540;
  constructor(lat: number, lon: number) {
    this.lat = lat;
    this.lon = lon;
    this.kx = 111320 * Math.cos((lat * Math.PI) / 180);
  }
  xy(lat: number, lon: number): XY {
    return [(lon - this.lon) * this.kx, (lat - this.lat) * this.ky];
  }
  ll(p: XY): LatLon {
    return { lat: this.lat + p[1] / this.ky, lon: this.lon + p[0] / this.kx };
  }
}

export const d2 = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function segDist(p: XY, a: XY, b: XY) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    l = dx * dx + dy * dy;
  let t = l ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l : 0;
  t = clamp(t, 0, 1);
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

export function lineDist(p: XY, pts: XY[]) {
  let m = Infinity;
  for (let i = 1; i < pts.length; i++) m = Math.min(m, segDist(p, pts[i - 1], pts[i]));
  return pts.length === 1 ? d2(p, pts[0]) : m;
}

export function polyArea(pts: XY[]) {
  let s = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) s += (pts[j][0] + pts[i][0]) * (pts[j][1] - pts[i][1]);
  return Math.abs(s / 2);
}

export function inPoly(p: XY, pts: XY[]) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i],
      b = pts[j];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

// point-in-area for multipolygon pieces that may not be joined into rings: count edge crossings over all pieces
export function inSegs(p: XY, ways: XY[][]) {
  let c = false;
  for (const w of ways)
    for (let i = 1; i < w.length; i++) {
      const a = w[i - 1],
        b = w[i];
      if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
    }
  return c;
}

export function shape(pts: XY[]): Shape {
  let a = Infinity,
    b = Infinity,
    c = -Infinity,
    d = -Infinity;
  for (const p of pts) {
    if (p[0] < a) a = p[0];
    if (p[1] < b) b = p[1];
    if (p[0] > c) c = p[0];
    if (p[1] > d) d = p[1];
  }
  return { pts, bb: [a, b, c, d] };
}

export const nearBB = (p: XY, bb: BBox, r: number) =>
  p[0] >= bb[0] - r && p[0] <= bb[2] + r && p[1] >= bb[1] - r && p[1] <= bb[3] + r;

export interface Grid {
  g: Map<string, XY[]>;
  cell: number;
}
export function grid(pts: XY[], cell = 300): Grid {
  const g = new Map<string, XY[]>();
  for (const p of pts) {
    const k = Math.floor(p[0] / cell) + ',' + Math.floor(p[1] / cell);
    let a = g.get(k);
    if (!a) g.set(k, (a = []));
    a.push(p);
  }
  return { g, cell };
}
export function nearPts(G: Grid, p: XY, r: number) {
  const c = G.cell,
    out: XY[] = [];
  for (let x = Math.floor((p[0] - r) / c); x <= Math.floor((p[0] + r) / c); x++)
    for (let y = Math.floor((p[1] - r) / c); y <= Math.floor((p[1] + r) / c); y++) {
      const a = G.g.get(x + ',' + y);
      if (a) for (const q of a) if (d2(p, q) <= r) out.push(q);
    }
  return out;
}

/** Distance in metres between two points on the ground (good to ~0.5 % up to 100 km). */
export const metres = (a: LatLon, b: LatLon) =>
  Math.hypot((a.lat - b.lat) * 110540, (a.lon - b.lon) * 111320 * Math.cos((a.lat * Math.PI) / 180));

export const fmtArea = (a: number) =>
  a >= 1e6 ? (a / 1e6).toFixed(1) + ' km²' : a >= 1e4 ? (a / 1e4).toFixed(1) + ' ha' : Math.round(a) + ' m²';
export const fmtDist = (m: number) => (m >= 1000 ? (m / 1000).toFixed(1) + ' km' : Math.round(m) + ' m');
