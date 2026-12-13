// The score out of 100 and its reasons. Ported from v1's score() line by line; every number is
// explained in docs/SCORING.md. Left out on purpose (see SCORING.md, "Differences from v1"):
// satellite land cover, learned taste, the own-list bonus, ignored airfields, busy times and
// the point-by-point table.
import { KIND_LABEL, URBAN, type Kind } from './classify.ts';
import { clamp, d2, fmtArea, fmtDist, inPoly, inSegs, lineDist, nearBB, nearPts, type XY } from './geo.ts';
import type { Airport, Area, Hazards, Spot, Zone } from './prepare.ts';
import { STYLES, styleMax, type Style, type StyleId } from './styles.ts';

export type Flag = ['no' | 'warn', string];
export type AccessVerdict = 'public' | 'nofence' | 'usual' | 'part' | 'fenced' | 'private' | 'unsure';

export interface Settings {
  style: StyleId;
  /** Keep-out distance around airports, in metres (v1 default 9000, the Thai rule). */
  airportKeepOut: number;
}
export const DEFAULT_SETTINGS: Settings = { style: 'all', airportKeepOut: 9000 };

export interface Scored {
  id: string;
  score: number;
  restricted: boolean;
  /** Good things, in plain words. */
  why: string[];
  /** Warnings and no-fly reasons. */
  flags: Flag[];
  access: AccessVerdict | null;
  private: string | null;
  park: { d: number; lat: number; lon: number } | null;
  /** Every bonus and penalty as [label, points]; the first is the base points for the type. */
  parts: [string, number][];
  total: number;
  max: number;
  /** True once terrain, buildings and access have been checked for this spot. */
  checked: boolean;
}

const PLAY_KINDS = new Set<Kind>(['open', 'meadow', 'farm', 'grass', 'lot']);
const KIND_OBS: Partial<Record<Kind, [number, string]>> = {
  bando: [1, 'structures'], ruins: [1, 'ruins'], works: [1, 'structures'], site: [0.9, 'structures'],
  rail: [0.8, 'old railway'], dam: [0.8, 'the dam wall'], quarry: [0.7, 'quarry walls'], lot: [0.5, 'rubble and edges'],
  cliff: [0.5, 'the cliff face'],
};

/** Keep-out radius for an airport: the setting for big airports; less for small fields and helipads. */
export function airRadius(a: Pick<Airport, 'cls'>, keepOut: number) {
  const buf = keepOut || 9000;
  return a.cls === 'heli' ? 800 : a.cls === 'major' ? buf : a.cls === 'strip' ? Math.min(1500, buf) : Math.min(3000, buf);
}

/** Distance from an airport's boundary or runways (0 inside its boundary); helipads and untraced airfields use their point. */
export function airDist(a: Airport, p: XY) {
  if (!a.segs.length) return d2(p, a.c);
  if (a.polys.some((q) => nearBB(p, q.bb, 0) && inPoly(p, q.pts))) return 0;
  let m = Infinity;
  for (const s of a.segs) m = Math.min(m, s.pts.length === 1 ? d2(p, s.pts[0]) : lineDist(p, s.pts));
  return m;
}

/** Inside an openAIP zone: an odd number of its rings contain the point (handles holes and pieces). */
export const inZone = (p: XY, z: Zone) =>
  nearBB(p, z.bb, 0) && z.rings.filter((s) => nearBB(p, s.bb, 0) && inPoly(p, s.pts)).length % 2 === 1;

/** The centre and the outline corners of a spot (an outline with many points is sampled to about 64). */
function outlinePts(s: Spot): XY[] {
  if (!s.poly || s.poly.length < 3) return [s.p];
  const step = Math.max(1, Math.floor(s.poly.length / 64));
  const out: XY[] = [s.p];
  for (let i = 0; i < s.poly.length; i += step) out.push(s.poly[i]);
  return out;
}

const dedupe = (f: Flag[]) => [...new Map(f.map((x) => [x[1], x])).values()];

export function scoreSpot(s: Spot, H: Hazards, settings: Settings = DEFAULT_SETTINGS, area?: Area): Scored {
  const st: Style = STYLES[settings.style] || STYLES.all;
  // things to fly around: structures (freestyle needs these; long range doesn't)
  let obs = 0,
    obsWhy: string[] = [];
  const ko = KIND_OBS[s.kind];
  if (ko) {
    obs = ko[0];
    obsWhy = [ko[1]];
  }
  // open land with trees or a few structures is a playground: in freestyle it counts closer to a bando
  // (v1 learned "trees" from satellite land cover, which comes later, so this needs obs > 0.15 from the type)
  let b0 = st.base[s.kind] ?? 10,
    play = 0;
  if (st.play && PLAY_KINDS.has(s.kind) && st.play > b0 && obs > 0.15) {
    play = Math.round((st.play - b0) * clamp((obs - 0.15) / 0.4, 0, 1) * 10) / 10;
    b0 += play;
  }
  const typeName = s.label + (play ? ' with things to fly around' : '');
  let pts = b0;
  const why: string[] = [],
    flags: Flag[] = [];
  let restricted = false;
  const parts: [string, number][] = [[`Base: ${typeName}`, pts]];
  const add = (v: number, label: string) => {
    if (!v) return;
    pts += v;
    parts.push([label, v]);
  };
  if (s.area) {
    const z = clamp(10 * Math.log10(s.area / 1000), 0, 25) * st.size;
    add(z, 'Size ' + fmtArea(s.area));
    why.push('Size ' + fmtArea(s.area));
  }
  if (s.relief != null) {
    const r = clamp(s.relief / 4, 0, 15) * st.relief;
    add(r, `Terrain: ${Math.round(s.relief)} m height change`);
    if (s.relief >= 10) why.push(Math.round(s.relief) + ' m of height change');
  } else if (st.relief) add(7.5 * st.relief, 'Terrain (not checked yet, half counted)');

  // airports: no-fly inside the ring (only the nearest one is listed); helipads: warning, no-fly only very close
  let air: { a: Airport; d: number } | null = null,
    heli: { a: Airport; d: number } | null = null;
  // no-fly rules test the spot's whole outline, not just its centre: a field whose far corner is
  // inside an airport ring is not "OK to fly"
  const opts = outlinePts(s);
  const reach = opts.reduce((m, q) => Math.max(m, d2(s.p, q)), 0);
  for (const a of H.air) {
    const R = airRadius(a, settings.airportKeepOut);
    if (d2(s.p, a.c) >= R + a.ext + reach) continue;
    let d = Infinity;
    for (const q of opts) d = Math.min(d, airDist(a, q));
    // the airport itself sits inside the spot (a big field next to a small airstrip)
    if (s.poly && inPoly(a.c, s.poly)) d = 0;
    if (d >= R) continue;
    if (a.cls === 'heli') {
      if (!heli || d < heli.d) heli = { a, d };
    } else if (!air || d < air.d) air = { a, d };
  }
  if (air) {
    restricted = true;
    flags.push(['no', air.d ? `${fmtDist(air.d)} from ${air.a.name}` : `Inside ${air.a.name}`]);
  }
  if (heli) {
    if (heli.d < 150) {
      restricted = true;
      flags.push(['no', `Helipad ${fmtDist(heli.d)} away`]);
    } else {
      add(-10, 'Helipad nearby');
      flags.push(['warn', `Helipad ${fmtDist(heli.d)} away: watch for helicopters`]);
    }
  }
  for (const m of H.mil)
    if (nearBB(s.p, m.bb, 300 + reach) && opts.some((q) => inPoly(q, m.pts) || lineDist(q, m.pts) < 300)) {
      restricted = true;
      flags.push(['no', 'Military area']);
    }
  for (const z of H.zones || [])
    if (nearBB(s.p, z.bb, reach) && (opts.some((q) => inZone(q, z)) || (s.poly && z.rings.some((r) => r.pts.length && inPoly(r.pts[0], s.poly!))))) {
      const t = `${z.label}: ${z.name} (${z.lim})`;
      if (z.level === 'no') {
        restricted = true;
        flags.push(['no', t]);
      } else {
        add(-z.pen, z.label);
        flags.push(['warn', t]);
      }
    }
  // places to avoid: nearest of each kind only
  const nearest = new Map<string, { x: Hazards['sens'][number]; d: number }>();
  for (const x of H.sens) {
    const d = d2(s.p, x.c);
    if (d >= x.av[3]) continue;
    const k = x.av[1];
    if (!nearest.has(k) || d < nearest.get(k)!.d) nearest.set(k, { x, d });
  }
  for (const { x, d } of nearest.values()) {
    const [, label, noFly, warn, pen] = x.av;
    if (d < noFly) {
      restricted = true;
      flags.push(['no', `${label} ${fmtDist(d)} away`]);
    } else {
      add(-(d < warn / 2 ? pen : pen / 2), label + (d < warn / 2 ? ' close by' : ' nearby'));
      flags.push(['warn', `${label} ${fmtDist(d)} away`]);
    }
  }
  for (const pk of H.parks)
    if (nearBB(s.p, pk.bb, 0) && inSegs(s.p, pk.ways)) {
      add(-15, 'In a park or protected area');
      flags.push(['warn', `In ${pk.name}: drones need a park permit`]);
      break;
    }
  if (H.rail.some((l) => nearBB(s.p, l.bb, 60) && lineDist(s.p, l.pts) < 60)) {
    add(-6, 'Railway line nearby');
    flags.push(['warn', 'Railway line nearby']);
  }
  const urban = URBAN.has(s.kind); // these are in towns by nature
  let park: Scored['park'] = null;
  if (H.pg) {
    let pd = Infinity,
      pq: XY | null = null;
    for (const q of nearPts(H.pg, s.p, 2000)) {
      const d = d2(s.p, q);
      if (d < pd) {
        pd = d;
        pq = q;
      }
    }
    if (pq && area) {
      const ll = area.proj.ll(pq);
      park = { d: Math.round(pd), lat: +ll.lat.toFixed(6), lon: +ll.lon.toFixed(6) };
    } else if (pq) park = { d: Math.round(pd), lat: 0, lon: 0 };
    if (pd <= 400) {
      add(3, 'Parking nearby');
      why.push(`Parking ${fmtDist(pd)} away`);
    }
  }
  if (s.bld) {
    // real building count from OpenStreetMap
    const dens = s.bld.n / ((Math.PI * s.bld.D ** 2) / 1e4); // buildings per hectare around the spot
    if (urban) {
      if (dens > 12) {
        add(-8 * st.crowd, 'Dense buildings around');
        flags.push(['warn', 'Dense buildings around']);
      }
    } else if (dens < 0.3) {
      add(8 * st.empty, 'Almost no buildings around');
      why.push('Almost no buildings around');
    } else if (dens < 1.5) {
      add(3 * st.empty, 'Few buildings around');
      why.push('Few buildings around');
    } else if (dens < 5) {
      add(-6 * st.crowd, 'Some buildings around');
      flags.push(['warn', 'Some buildings around']);
    } else {
      add(-16 * st.crowd, 'Dense buildings around');
      flags.push(['warn', 'Dense buildings around']);
    }
    if (!s.isPoint && s.bld.inside > 3) {
      add(-8, 'Buildings inside the area');
      flags.push(['warn', `${s.bld.inside} buildings inside the area`]);
    }
  } else if (!urban) {
    // fallback guess from residential areas and streets
    const inRes = H.res.some((r) => nearBB(s.p, r.bb, 0) && inPoly(s.p, r.pts));
    const nearRes = !inRes && H.res.some((r) => nearBB(s.p, r.bb, 200) && lineDist(s.p, r.pts) < 200);
    const streets = nearPts(H.sg, s.p, 300).length;
    const half = s.bldNone ? 'Buildings around (none mapped here, half counted)' : 'Buildings around (not checked yet, half counted)';
    if (inRes || streets >= 10) {
      add(-14 * st.crowd, 'In a built-up area');
      flags.push(['warn', 'In a built-up area']);
    } else if (nearRes || streets >= 4) {
      add(-6 * st.crowd, 'Some houses nearby');
      why.push('Some houses nearby');
    } else {
      why.push('Away from housing');
      add(4 * st.empty, half);
    }
  }
  if (st.obs && obs > 0.05) {
    add(obs * st.obs, 'Things to fly around');
    if (obs >= 0.4 && obsWhy.length) why.push('Things to fly around: ' + obsWhy.join(', '));
  }
  if (H.power.some((l) => nearBB(s.p, l.bb, 100) && lineDist(s.p, l.pts) < 100)) {
    add(-10, 'Power lines nearby');
    flags.push(['warn', 'Power lines nearby']);
  }
  if (H.road.some((l) => nearBB(s.p, l.bb, 120) && lineDist(s.p, l.pts) < 120)) {
    add(-8, 'Busy road nearby');
    flags.push(['warn', 'Busy road nearby']);
  }
  const t = s.tags;
  // private land (bandos are private by nature, so they lose fewer points)
  let pv: string | null = /^(private|no)$/.test(t.access || '') ? 'Private land' : null;
  const pvName = (q: { name: string; what: string }) => (q.name ? `${q.what}: ${q.name}` : q.what);
  if (!pv)
    for (const q of H.priv)
      if (nearBB(s.p, q.bb, 0) && inSegs(s.p, q.ways)) {
        pv = pvName(q);
        break;
      }
  if (!pv)
    for (const q of H.privPts)
      if (d2(s.p, q.c) < q.r) {
        pv = pvName(q);
        break;
      }
  if (!pv)
    for (const q of H.privLines)
      if (nearBB(s.p, q.bb, 70) && lineDist(s.p, q.pts) < 70) {
        pv = pvName(q);
        break;
      }
  let priv = pv && !urban ? pv : null;
  if (pv) {
    add(urban ? -8 : -25, 'Private land');
    flags.push(['warn', `${pv}: private, ask first`]);
  }
  // access verdict: open, fenced, private or unclear (fences and roads come from the detail check)
  const pubLand = ['park', 'beach', 'reserve'].includes(s.kind) || t.leisure === 'common' || t.landuse === 'village_green' ||
    /^(public|municipal|national|state|county)$/.test(t.ownership || '');
  // fences are rarely mapped, so "no fence on the map" is only a hint, never proof that a place is open
  const usual = ['quarry', 'dam', 'works', 'site'].includes(s.kind);
  let access: AccessVerdict | null = pv ? 'private' : null;
  if (!pv && s.acc) {
    const a = s.acc;
    if (a.fence === 'full') {
      access = 'fenced';
      add(urban ? -4 : -12, 'Fenced');
      flags.push(['warn', urban ? 'Fenced: only go in where it is allowed' : 'Fenced: you need permission to get in']);
    } else if (a.gate || a.road === 'private') {
      access = 'private';
      add(urban ? -4 : -10, 'Private access');
      flags.push(['warn', a.gate ? 'Private gate nearby' : 'Only private roads lead here']);
    } else if (pubLand) {
      access = 'public';
      add(5, 'Public land');
      why.push('Public land');
    } else if (a.fence === 'part') {
      access = 'part';
      add(-4, 'Partly fenced');
      flags.push(['warn', 'Partly fenced']);
    } else if (usual) access = 'usual';
    else if (a.road === 'public') {
      access = 'nofence';
      add(3, 'No fence mapped, road or track reaches it');
      why.push('No fence on the map and a public road or track reaches it');
    } else {
      access = 'unsure';
      why.push('No road or track on the map nearby');
    }
  } else if (!pv && pubLand) {
    access = 'public';
    add(2.5, 'Open access (not checked yet, half counted)');
  } else if (!pv && usual) access = 'usual';
  else if (!pv) add(2.5, 'Open access (not checked yet, half counted)');
  if (!priv && !urban && (access === 'fenced' || access === 'private')) priv = access === 'fenced' ? 'Fenced' : 'Private access';
  if (s.kind === 'farm') flags.push(['warn', 'Ask the landowner']);
  if (t.leisure === 'nature_reserve' || t.boundary === 'protected_area') flags.push(['warn', 'Reserves often ban drones']);
  if (t.leisure === 'park') flags.push(['warn', 'Check park rules']);
  if (s.kind === 'site') flags.push(['warn', 'Could be an active site: no entry']);
  if (s.kind === 'water') flags.push(['warn', 'Over water a crash means a lost quad; launch from the shore']);
  if (s.kind === 'dam') flags.push(['warn', 'Dams may be guarded: check signs and ask']);
  if (s.kind === 'bando' || s.kind === 'works') flags.push(['warn', 'Check it is safe and not fenced off']);
  if (/^(wat\b|วัด)|temple|church|mosque|shrine|pagoda|chedi/i.test(s.name)) flags.push(['warn', 'Religious site: be respectful, ask first']);
  const max = styleMax(st) * 0.85;
  return {
    id: s.id, score: clamp(Math.round((pts * 100) / max), 0, 100), restricted, why, flags: dedupe(flags), access, private: priv,
    park, parts, total: pts, max, checked: s.bld != null || !!s.bldNone || s.acc != null,
  };
}

/** Score every spot in an area. */
export function scoreArea(area: Area, settings: Settings = DEFAULT_SETTINGS): Scored[] {
  return area.spots.map((s) => scoreSpot(s, area.H, settings, area));
}

/** Only the safety part, for a point that is not an OpenStreetMap spot (community, saved, pin). */
export function safetyAt(s: Spot, H: Hazards, settings: Settings = DEFAULT_SETTINGS) {
  const r = scoreSpot(s, H, settings);
  return { restricted: r.restricted, flags: r.flags };
}

export { KIND_LABEL };
