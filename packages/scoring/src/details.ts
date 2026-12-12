// The detail check for a few spots: real building counts, fences, gates and roads (from the
// small Overpass query in query.ts) and terrain height change (from Open-Meteo). Ported from
// v1's addBuildings(), addAccess() and addRelief(). Until a spot is checked, those parts of its
// score count as half.
import { d2, grid, inPoly, lineDist, nearBB, nearPts, polyArea, shape, type XY } from './geo.ts';
import type { OsmElement } from './parse.ts';
import type { Access, Area, Spot } from './prepare.ts';
import { accRadius, bldRadius } from './query.ts';

export interface SpotDetails {
  relief?: number | null;
  bld?: Spot['bld'];
  bldNone?: boolean;
  acc?: Access | null;
}

/** Read the detail-query answer for these spots. Returns one entry per spot id. */
export function readDetails(area: Area, list: Spot[], data: { elements: OsmElement[] }): Record<string, SpotDetails> {
  const P = area.proj;
  const out: Record<string, SpotDetails> = {};
  const els = data.elements || [];
  // buildings: the answer's first group has a centre point and a "building" tag
  const B: XY[] = els.filter((e) => e.center && e.tags?.building).map((e) => P.xy(e.center!.lat, e.center!.lon));
  const anyBuildings = B.length > 0;
  const G = grid(B, 200);
  for (const s of list) {
    const D = bldRadius(s.area);
    if (!anyBuildings) out[s.id] = { bldNone: true, bld: null };
    else {
      const near = nearPts(G, s.p, D);
      out[s.id] = { bld: { n: near.length, inside: s.poly ? near.filter((b) => inPoly(b, s.poly!)).length : 0, D } };
    }
  }
  // fences, gates and roads
  const fences: (ReturnType<typeof shape> & { closed: boolean })[] = [],
    roads: (ReturnType<typeof shape> & { priv: boolean })[] = [],
    gates: XY[] = [];
  for (const el of els) {
    const t = el.tags || {};
    if (el.type === 'node') {
      if (t.barrier && (/^(private|no)$/.test(t.access || '') || t.locked === 'yes')) gates.push(P.xy(el.lat!, el.lon!));
      continue;
    }
    if (!el.geometry || t.building) continue;
    const pts = el.geometry.filter(Boolean).map((g) => P.xy(g!.lat, g!.lon));
    if (pts.length < 2) continue;
    if (t.barrier) fences.push({ ...shape(pts), closed: pts.length > 3 && d2(pts[0], pts[pts.length - 1]) < 1 });
    else if (t.highway && !/^(motorway|motorway_link|trunk|trunk_link|construction|proposed|steps|platform|corridor|elevator)$/.test(t.highway))
      roads.push({ ...shape(pts), priv: /^(private|no)$/.test(t.access || '') && !/^(yes|permissive|designated)$/.test(t.foot || '') });
  }
  // fences as points every 8 m, so "how much fence is near here" is a quick lookup
  const fp: XY[] = [];
  for (const f of fences)
    for (let i = 1; i < f.pts.length; i++) {
      const a = f.pts[i - 1],
        b = f.pts[i],
        n = Math.max(1, Math.ceil(d2(a, b) / 8));
      for (let k = 0; k <= n; k++) fp.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
    }
  const FG = grid(fp, 100);
  for (const s of list) {
    const R = accRadius(s.area);
    const encl = fences.some((f) => f.closed && nearBB(s.p, f.bb, 0) && inPoly(s.p, f.pts) && polyArea(f.pts) < 4e6);
    let cover: number;
    if (s.poly) {
      // share of the area's edge with a fence or wall within 20 m
      const per: XY[] = [];
      for (let i = 1; i < s.poly.length; i++) {
        const a = s.poly[i - 1],
          b = s.poly[i],
          n = Math.max(1, Math.ceil(d2(a, b) / 15));
        for (let k = 0; k < n; k++) per.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
      }
      cover = per.length ? per.filter((p) => nearPts(FG, p, 20).length).length / per.length : 0;
    } else cover = Math.min(1, (nearPts(FG, s.p, R).length * 8) / (2 * Math.PI * R)); // metres of fence nearby against the spot's edge
    let pub = Infinity,
      prv = Infinity;
    for (const r of roads) {
      if (!nearBB(s.p, r.bb, R + 100)) continue;
      const d = s.poly && r.pts.some((q) => nearBB(q, s.bb!, 0) && inPoly(q, s.poly!)) ? 0 : Math.max(0, lineDist(s.p, r.pts) - R);
      if (r.priv) prv = Math.min(prv, d);
      else pub = Math.min(pub, d);
    }
    out[s.id].acc = {
      fence: encl || cover >= 0.5 ? 'full' : cover >= 0.2 ? 'part' : 'none',
      road: pub <= 100 ? 'public' : prv <= 100 ? 'private' : 'none',
      gate: gates.some((g) => d2(g, s.p) <= R + 30),
      pubD: isFinite(pub) ? Math.round(pub) : null,
    };
  }
  return out;
}

/** Height change per spot from the five heights each (see elevationPoints in query.ts). */
export function readElevation(list: Spot[], heights: (number | null)[]): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  list.forEach((s, i) => {
    const e = heights.slice(i * 5, i * 5 + 5).filter((v): v is number => v != null);
    out[s.id] = e.length ? Math.max(...e) - Math.min(...e) : null;
  });
  return out;
}

/** Put detail results onto spots (also used to restore results kept in the browser). */
export function applyDetails(spots: Spot[], details: Record<string, SpotDetails>) {
  for (const s of spots) {
    const d = details[s.id];
    if (!d) continue;
    if (d.relief !== undefined) s.relief = d.relief;
    if (d.bld !== undefined) s.bld = d.bld;
    if (d.bldNone !== undefined) s.bldNone = d.bldNone;
    if (d.acc !== undefined) s.acc = d.acc;
  }
}
