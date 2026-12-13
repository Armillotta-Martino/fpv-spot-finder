// Official airspace from openAIP (optional; needs a free API key, which stays out of the code).
// Reads openAIP's vector tiles into zones and airfields in latitude/longitude. Ported from v1.
import type { Box } from './tiles.ts';
import type { Flat, RawAir } from './parse.ts';

export const OAIP_Z = 10;

export interface RawZone {
  id: string;
  name: string;
  level: 'no' | 'warn';
  label: string;
  pen: number;
  lim: string;
  rings: Flat[];
}

interface MvtFeature {
  type: number;
  props: Record<string, unknown>;
  geom: [number, number][][];
}
type Mvt = Record<string, { extent: number; features: MvtFeature[] }>;

/** Minimal Mapbox Vector Tile decoder. */
export function mvt(buf: ArrayBuffer | Uint8Array): Mvt {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf),
    dv = new DataView(b.buffer, b.byteOffset, b.byteLength),
    td = new TextDecoder();
  const zz = (n: number) => (n % 2 ? -(n + 1) / 2 : n / 2);
  function rd(s: number, e: number, cb: (f: number, a: number, c?: number) => void) {
    let p = s;
    const vint = () => {
      let r = 0,
        m = 1,
        c: number;
      do {
        c = b[p++];
        r += (c & 127) * m;
        m *= 128;
      } while (c & 128);
      return r;
    };
    while (p < e) {
      const k = vint(),
        f = Math.floor(k / 8),
        w = k & 7;
      if (w === 0) cb(f, vint());
      else if (w === 2) {
        const l = vint();
        cb(f, p, p + l);
        p += l;
      } else if (w === 1) {
        cb(f, p);
        p += 8;
      } else if (w === 5) {
        cb(f, p);
        p += 4;
      } else throw Error('bad tile');
    }
  }
  const packed = (s: number, e: number) => {
    const o: number[] = [];
    let p = s;
    while (p < e) {
      let r = 0,
        m = 1,
        c: number;
      do {
        c = b[p++];
        r += (c & 127) * m;
        m *= 128;
      } while (c & 128);
      o.push(r);
    }
    return o;
  };
  const out: Mvt = {};
  rd(0, b.length, (f, s, e) => {
    if (f !== 3) return;
    const L = { name: '', extent: 4096, keys: [] as string[], vals: [] as unknown[], feats: [] as { type: number; tags: number[]; g: number[] }[] };
    rd(s, e!, (f, a, c) => {
      if (f === 1) L.name = td.decode(b.subarray(a, c));
      else if (f === 5) L.extent = a;
      else if (f === 3) L.keys.push(td.decode(b.subarray(a, c)));
      else if (f === 4) {
        let v: unknown = null;
        rd(a, c!, (g, x, y) => {
          v = g === 1 ? td.decode(b.subarray(x, y)) : g === 2 ? dv.getFloat32(x, true) : g === 3 ? dv.getFloat64(x, true) : g === 7 ? !!x : g === 6 ? zz(x) : x;
        });
        L.vals.push(v);
      } else if (f === 2) {
        const F = { type: 0, tags: [] as number[], g: [] as number[] };
        rd(a, c!, (g, x, y) => {
          if (g === 3) F.type = x;
          else if (g === 2) F.tags = packed(x, y!);
          else if (g === 4) F.g = packed(x, y!);
        });
        L.feats.push(F);
      }
    });
    out[L.name] = {
      extent: L.extent,
      features: L.feats.map((F) => {
        const props: Record<string, unknown> = {};
        for (let i = 0; i < F.tags.length; i += 2) props[L.keys[F.tags[i]]] = L.vals[F.tags[i + 1]];
        const geom: [number, number][][] = [];
        let x = 0,
          y = 0,
          cur: [number, number][] | null = null,
          i = 0;
        const g = F.g;
        while (i < g.length) {
          const ci = g[i++],
            cmd = ci & 7,
            n = ci >> 3;
          if (cmd === 7) {
            if (cur && cur.length) cur.push(cur[0]);
            continue;
          }
          for (let j = 0; j < n; j++) {
            x += zz(g[i++]);
            y += zz(g[i++]);
            if (cmd === 1) {
              cur = [];
              geom.push(cur);
            }
            cur!.push([x, y]);
          }
        }
        return { type: F.type, props, geom };
      }),
    };
  });
  return out;
}

/** Clip a ring to the tile square (Sutherland–Hodgman); tiles overlap a little, so pieces must be cut to fit. */
export function clipRing(ring: [number, number][], E: number) {
  let pts = ring;
  for (const [axis, keepLow, lim] of [[0, false, 0], [0, true, E], [1, false, 0], [1, true, E]] as [0 | 1, boolean, number][]) {
    const inside = (p: [number, number]) => (keepLow ? p[axis] <= lim : p[axis] >= lim),
      res: [number, number][] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i],
        b = pts[(i + 1) % pts.length],
        ia = inside(a),
        ib = inside(b);
      if (ia) res.push(a);
      if (ia !== ib) {
        const t = (lim - a[axis]) / (b[axis] - a[axis]);
        res.push(axis === 0 ? [lim, a[1] + t * (b[1] - a[1])] : [a[0] + t * (b[0] - a[0]), lim]);
      }
    }
    pts = res;
    if (!pts.length) break;
  }
  return pts;
}

/** Which airspace types matter for a drone below 120 m: [level, label, penalty when a warning]. */
export function zoneKind(type: unknown): ['no' | 'warn', string, number] | null {
  const t = String(type || '').toLowerCase();
  if (/prohib/.test(t)) return ['no', 'Prohibited area', 0];
  if (/restrict|tfr/.test(t)) return ['no', 'Restricted area', 0];
  if (/danger/.test(t)) return ['no', 'Danger area', 0];
  if (/^(m?atz|htz)$/.test(t)) return ['no', 'Aerodrome traffic zone', 0];
  if (/^m?ctr$/.test(t)) return ['warn', 'Controlled airspace (CTR): ask air traffic control', 20];
  if (/warn|alert|protect|overflight|sport|tra|tsa/.test(t)) return ['warn', 'Special-use airspace', 8];
  return null;
}
const ftOf = (v: unknown, u: unknown, ref: unknown) => (ref === 'STD' || u === 'FL' ? Number(v) * 100 : u === 'M' ? Number(v) * 3.28 : +String(v) || 0);
const limTxt = (v: unknown, u: unknown, ref: unknown) =>
  ref === 'GND' && !+String(v) ? 'GND' : u === 'FL' ? 'FL' + v : `${v} ${u === 'M' ? 'm' : 'ft'} ${ref || ''}`.trim();

/** The openAIP tiles (zoom 10) covering a box, at most 30. */
export function openaipTiles(b: Box) {
  const n = 2 ** OAIP_Z;
  const tx = (lo: number) => Math.floor(((lo + 180) / 360) * n),
    ty = (la: number) => Math.floor(((1 - Math.asinh(Math.tan((la * Math.PI) / 180)) / Math.PI) / 2) * n);
  const out: { x: number; y: number }[] = [];
  for (let x = tx(b.w); x <= tx(b.e); x++) for (let y = ty(b.n); y <= ty(b.s); y++) out.push({ x, y });
  return out.slice(0, 30);
}
export const openaipUrl = (x: number, y: number, key: string) =>
  `https://api.tiles.openaip.net/api/data/openaip/${OAIP_Z}/${x}/${y}.pbf?apiKey=${encodeURIComponent(key)}`;

/** Read one openAIP tile. Zones are cut to the tile; pieces of the same zone share an id. */
export function readOpenaipTile(buf: ArrayBuffer | Uint8Array, x: number, y: number): { zones: RawZone[]; airports: RawAir[] } {
  const t = mvt(buf),
    n = 2 ** OAIP_Z;
  const toLL = (px: number, py: number, E: number): [number, number] => {
    const lo = ((x + px / E) / n) * 360 - 180,
      la = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + py / E)) / n))) * 180) / Math.PI;
    return [Math.round(la * 1e6) / 1e6, Math.round(lo * 1e6) / 1e6];
  };
  const zones = new Map<string, RawZone>();
  const as = t.airspaces;
  if (as)
    for (const f of as.features) {
      const p = f.props,
        k = zoneKind(p.type);
      if (!k || f.type !== 3) continue;
      if (ftOf(p.lower_limit_value, p.lower_limit_unit, p.lower_limit_reference_datum) > 500) continue; // starts above drone height
      const E = as.extent,
        id = String(p.source_id || p.name);
      let z = zones.get(id);
      if (!z) {
        let [level, label, pen] = k;
        // a zone active only at times warns instead; a prohibited area stays no-fly whatever its schedule
        if ((p.by_notam || p.on_request || p.on_demand) && label !== 'Prohibited area') {
          level = 'warn';
          pen = Math.max(pen, 15);
          label += ' (active at times: check NOTAMs)';
        }
        z = {
          id, name: String(p.name || label), level, label, pen,
          lim: `${limTxt(p.lower_limit_value, p.lower_limit_unit, p.lower_limit_reference_datum)} – ${limTxt(p.upper_limit_value, p.upper_limit_unit, p.upper_limit_reference_datum)}`,
          rings: [],
        };
        zones.set(id, z);
      }
      for (const ring of f.geom) {
        const c = clipRing(ring, E);
        if (c.length < 3) continue;
        z.rings.push(c.flatMap((q) => toLL(q[0], q[1], E)));
      }
    }
  const airports: RawAir[] = [];
  const ap = t.airports;
  if (ap)
    for (const f of ap.features) {
      const p = f.props,
        q = f.geom[0] && f.geom[0][0];
      if (!q) continue;
      const typ = String(p.type || '');
      if (/closed/.test(typ)) continue;
      airports.push({
        id: 'oaip' + String(p.source_id || p.name), name: String(p.name || 'Airfield'), g: [], c: toLL(q[0], q[1], ap.extent),
        cls: /heli/.test(typ) ? 'heli' : p.icao_code || /intl|apt|mil/.test(typ) ? 'major' : /glid|ultra|light/.test(typ) ? 'minor' : 'strip',
      });
    }
  return { zones: [...zones.values()].filter((z) => z.rings.length), airports };
}
