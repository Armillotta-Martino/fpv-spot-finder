// Small hand-made cases for every rule in SCORING.md.
import { describe, expect, it } from 'vitest';
import {
  addAirspace, emptyTileData, hazardShapes, KIND_LABEL, mergeTiles, nameBando, parseOverpass, prepare, readDetails, readElevation,
  scoreSpot, STYLES, styleMax, typeOf, type OsmElement, type Settings, type Spot, type TileData,
} from '../src/index.ts';

const C = { lat: 8, lon: 98 }; // test centre
const M_LAT = 1 / 110540;
const M_LON = 1 / (111320 * Math.cos((8 * Math.PI) / 180));
/** A point some metres east and north of the centre. */
const at = (east: number, north: number) => ({ lat: C.lat + north * M_LAT, lon: C.lon + east * M_LON });
const square = (east: number, north: number, half: number) => {
  const pts = [at(east - half, north - half), at(east + half, north - half), at(east + half, north + half), at(east - half, north + half)];
  return [...pts, pts[0]];
};
let nextId = 1;
const node = (p: { lat: number; lon: number }, tags: Record<string, string>): OsmElement => ({ type: 'node', id: nextId++, lat: p.lat, lon: p.lon, tags });
const way = (geometry: { lat: number; lon: number }[], tags: Record<string, string>): OsmElement => {
  const lats = geometry.map((g) => g.lat),
    lons = geometry.map((g) => g.lon);
  return {
    type: 'way', id: nextId++, geometry, tags,
    bounds: { minlat: Math.min(...lats), minlon: Math.min(...lons), maxlat: Math.max(...lats), maxlon: Math.max(...lons) },
  };
};
const S: Settings = { style: 'all', airportKeepOut: 9000 };

/** Score the first spot found in these elements. */
function run(elements: OsmElement[], settings = S, patch: Partial<Spot> = {}) {
  const area = prepare(parseOverpass({ elements }), C);
  const s = area.spots[0];
  expect(s, 'a spot was found').toBeDefined();
  Object.assign(s, patch);
  return { r: scoreSpot(s, area.H, settings, area), area, s };
}
const bando = () => node(at(0, 0), { 'abandoned:building': 'yes', name: 'Old mill' });
const field = (half = 60) => way(square(0, 0, half), { landuse: 'meadow' });

describe('what a place is', () => {
  it.each([
    [{ 'abandoned:building': 'yes' }, 'bando'],
    [{ building: 'yes', disused: 'yes' }, 'bando'],
    [{ 'disused:tourism': 'hotel' }, 'bando'],
    [{ 'disused:shop': 'yes' }, 'closed'],
    [{ historic: 'ruins' }, 'ruins'],
    [{ landuse: 'construction' }, 'site'],
    [{ railway: 'abandoned' }, 'rail'],
    [{ landuse: 'quarry' }, 'quarry'],
    [{ natural: 'peak' }, 'peak'],
    [{ landuse: 'farmland' }, 'farm'],
    [{ natural: 'water' }, 'water'],
    [{ leisure: 'park' }, 'park'],
  ] as [Record<string, string>, string][])('%o is %s', (tags, kind) => {
    expect(typeOf(tags)?.[2]).toBe(kind);
  });

  it('finds bandos by their names', () => {
    expect(nameBando({ name: 'โรงแรมร้าง' })).toBe(true); // Thai "abandoned hotel"
    expect(nameBando({ name: 'สร้างใหม่' })).toBe(false); // Thai "newly built": สร้าง is not ร้าง
    expect(nameBando({ name: 'Ex Fornace' })).toBe(true);
    expect(nameBando({ name: 'Ex Fornace', shop: 'bakery' })).toBe(false); // a business today
    expect(nameBando({ name: 'Rudere' })).toBe(true);
    expect(nameBando({ name: 'Capannone dismesso' })).toBe(true);
    expect(nameBando({ name: 'Derelict farm' })).toBe(true);
    expect(nameBando({ name: 'Abandoned road', highway: 'track' })).toBe(false);
  });

  it('keeps small open land out, but small bandos in', () => {
    const area = prepare(parseOverpass({ elements: [way(square(0, 0, 20), { landuse: 'meadow' }), way(square(500, 0, 20), { building: 'ruins' })] }), C);
    expect(area.spots.map((s) => s.kind)).toEqual(['bando']);
  });

  it('skips ponds under 2 ha and land with access=no', () => {
    const area = prepare(parseOverpass({ elements: [way(square(0, 0, 60), { natural: 'water' }), way(square(900, 0, 60), { landuse: 'meadow', access: 'no' })] }), C);
    expect(area.spots).toHaveLength(0);
  });
});

describe('size, terrain and type', () => {
  it('gives full size points from about 300 ha', () => {
    const big = run([way(square(0, 0, 900), { landuse: 'meadow' })]).r;
    expect(big.parts.find((p) => p[0].startsWith('Size'))?.[1]).toBe(25);
    const small = run([field(50)]).r; // 1 ha → 10 points
    expect(small.parts.find((p) => p[0].startsWith('Size'))?.[1]).toBeCloseTo(10, 0);
  });

  it('counts unchecked terrain as half, and full points from 60 m', () => {
    expect(run([bando()]).r.parts).toContainEqual(['Terrain (not checked yet, half counted)', 7.5]);
    expect(run([bando()], S, { relief: 80 }).r.parts).toContainEqual(['Terrain: 80 m height change', 15]);
  });

  it('scales the raw points to 100 with 85 % of the best possible', () => {
    expect(styleMax(STYLES.all)).toBe(32 + 25 + 15 + 16 + 6);
    const { r } = run([bando()]);
    expect(r.score).toBe(Math.round((r.total * 100) / (styleMax(STYLES.all) * 0.85)));
  });

  it('ranks a bando higher in freestyle than in cinematic', () => {
    const fs = run([bando()], { ...S, style: 'freestyle' }).r.score;
    const cine = run([bando()], { ...S, style: 'cinematic' }).r.score;
    expect(fs).toBeGreaterThan(cine);
  });

  it('labels every kind', () => {
    for (const k of ['bando', 'ruins', 'farm', 'peak']) expect(KIND_LABEL[k]).toBeTruthy();
  });
});

describe('airports and no-fly', () => {
  const airport = (east: number, tags: Record<string, string> = { aeroway: 'aerodrome', iata: 'XXX', name: 'Test Airport' }) =>
    way(square(east, 0, 500), tags);

  it('makes a spot no-fly inside the keep-out, measured from the boundary', () => {
    const { r } = run([bando(), airport(5500)]); // boundary 5 km away
    expect(r.restricted).toBe(true);
    expect(r.flags).toContainEqual(['no', '5.0 km from Test Airport']);
  });

  it('follows the keep-out setting', () => {
    expect(run([bando(), airport(5500)], { ...S, airportKeepOut: 5000 }).r.restricted).toBe(false);
    expect(run([bando(), airport(5500)], { ...S, airportKeepOut: 8000 }).r.restricted).toBe(true);
  });

  it('uses at most 3 km for small airfields and 1.5 km for airstrips', () => {
    expect(run([bando(), airport(3000, { aeroway: 'aerodrome', name: 'Club field' })]).r.restricted).toBe(true); // 2.5 km
    expect(run([bando(), airport(4000, { aeroway: 'aerodrome', name: 'Club field' })]).r.restricted).toBe(false); // 3.5 km
    expect(run([bando(), airport(2200, { aeroway: 'airstrip' })]).r.restricted).toBe(false); // 1.7 km
  });

  it('warns near a helipad and forbids flying within 150 m', () => {
    const far = run([bando(), node(at(400, 0), { aeroway: 'helipad' })]).r;
    expect(far.restricted).toBe(false);
    expect(far.parts).toContainEqual(['Helipad nearby', -10]);
    expect(run([bando(), node(at(100, 0), { aeroway: 'helipad' })]).r.restricted).toBe(true);
  });

  it('forbids military areas, also 300 m around them', () => {
    expect(run([bando(), way(square(600, 0, 400), { landuse: 'military' })]).r.flags).toContainEqual(['no', 'Military area']);
    expect(run([bando(), way(square(1000, 0, 400), { landuse: 'military' })]).r.restricted).toBe(false);
  });

  it('forbids flying near prisons, palaces and embassies, and warns near schools', () => {
    expect(run([bando(), node(at(300, 0), { amenity: 'prison' })]).r.restricted).toBe(true);
    expect(run([bando(), node(at(1500, 0), { historic: 'palace' })]).r.restricted).toBe(false);
    expect(run([bando(), node(at(900, 0), { historic: 'palace' })]).r.restricted).toBe(true);
    const school = run([bando(), node(at(100, 0), { amenity: 'school' })]).r;
    expect(school.restricted).toBe(false);
    expect(school.parts).toContainEqual(['School close by', -15]);
    expect(run([bando(), node(at(200, 0), { amenity: 'school' })]).r.parts).toContainEqual(['School nearby', -7.5]);
  });

  it('adds openAIP zones: prohibited is no-fly, a control zone is a warning', () => {
    const area = prepare(parseOverpass({ elements: [bando()] }), C);
    const ring = square(0, 0, 1000).flatMap((p) => [p.lat, p.lon]);
    addAirspace(area, [{ id: 'z1', name: 'R-1', level: 'no', label: 'Restricted area', pen: 0, lim: 'GND – 1000 ft', rings: [ring] }], []);
    expect(scoreSpot(area.spots[0], area.H, S, area).restricted).toBe(true);
    const area2 = prepare(parseOverpass({ elements: [bando()] }), C);
    addAirspace(area2, [{ id: 'z2', name: 'CTR', level: 'warn', label: 'Controlled airspace (CTR): ask air traffic control', pen: 20, lim: 'GND – 2500 ft', rings: [ring] }], []);
    const r = scoreSpot(area2.spots[0], area2.H, S, area2);
    expect(r.restricted).toBe(false);
    expect(r.parts.find((p) => p[0].startsWith('Controlled'))?.[1]).toBe(-20);
  });

  it('draws airport rings and no-fly circles', () => {
    const area = prepare(parseOverpass({ elements: [bando(), way(square(5500, 0, 500), { aeroway: 'aerodrome', iata: 'XXX', name: 'A' }), node(at(300, 0), { amenity: 'prison' })] }), C);
    const fc = hazardShapes(area, S);
    expect(fc.features.map((f) => f.properties.kind).sort()).toEqual(['airport', 'sensitive']);
    expect(fc.features.every((f) => f.geometry.coordinates[0].length > 10)).toBe(true);
  });
});

describe('warnings that cost points', () => {
  it('parks and protected areas: -15', () => {
    expect(run([bando(), way(square(0, 0, 500), { boundary: 'national_park', name: 'Big Park' })]).r.flags).toContainEqual(['warn', 'In Big Park: drones need a park permit']);
  });
  it('railway within 60 m: -6, power line within 100 m: -10, busy road within 120 m: -8', () => {
    const line = (east: number, tags: Record<string, string>) => way([at(east, -500), at(east, 500)], tags);
    expect(run([bando(), line(50, { railway: 'rail' })]).r.parts).toContainEqual(['Railway line nearby', -6]);
    expect(run([bando(), line(90, { power: 'line' })]).r.parts).toContainEqual(['Power lines nearby', -10]);
    expect(run([bando(), line(110, { highway: 'primary' })]).r.parts).toContainEqual(['Busy road nearby', -8]);
    expect(run([bando(), line(130, { highway: 'primary' })]).r.parts.some((p) => p[0] === 'Busy road nearby')).toBe(false);
  });
  it('private land: -25 for open land, -8 for a bando', () => {
    const golf = way(square(0, 0, 400), { leisure: 'golf_course', name: 'Green Hills' });
    const open = run([field(), golf]).r;
    expect(open.parts).toContainEqual(['Private land', -25]);
    expect(open.private).toBe('Golf course: Green Hills');
    const b = run([bando(), golf]).r;
    expect(b.parts).toContainEqual(['Private land', -8]);
    expect(b.private).toBe(null);
  });
  it('built-up areas count against open land until buildings are checked', () => {
    expect(run([field(), way(square(0, 0, 500), { landuse: 'residential' })]).r.parts).toContainEqual(['In a built-up area', -14]);
    expect(run([field()]).r.parts).toContainEqual(['Buildings around (not checked yet, half counted)', 4]);
  });
  it('parking within 400 m: +3', () => {
    expect(run([bando(), node(at(300, 0), { amenity: 'parking' })]).r.parts).toContainEqual(['Parking nearby', 3]);
  });
});

describe('detail checks', () => {
  it('reads buildings, fences, gates and roads from the detail query answer', () => {
    const area = prepare(parseOverpass({ elements: [field(100)] }), C);
    const s = area.spots[0];
    const answer = {
      elements: [
        { type: 'way', id: 1, center: at(0, 0), tags: { building: 'yes' } },
        { type: 'way', id: 2, center: at(30, 30), tags: { building: 'yes' } },
        { type: 'way', id: 3, geometry: square(0, 0, 100), tags: { barrier: 'fence' } },
        { type: 'way', id: 4, geometry: [at(-300, 120), at(300, 120)], tags: { highway: 'track' } },
      ] as OsmElement[],
    };
    const d = readDetails(area, [s], answer)[s.id];
    expect(d.bld).toMatchObject({ n: 2, inside: 2 });
    expect(d.bld!.D).toBeCloseTo(200, 1);
    expect(d.acc).toMatchObject({ fence: 'full', road: 'public', gate: false });
    Object.assign(s, d);
    const r = scoreSpot(s, area.H, S, area);
    expect(r.access).toBe('fenced');
    expect(r.parts).toContainEqual(['Fenced', -12]);
  });
  it('marks spots with no mapped buildings at all', () => {
    const area = prepare(parseOverpass({ elements: [field()] }), C);
    expect(readDetails(area, area.spots, { elements: [] })[area.spots[0].id].bldNone).toBe(true);
  });
  it('turns five heights into the height change', () => {
    const area = prepare(parseOverpass({ elements: [bando()] }), C);
    expect(readElevation(area.spots, [10, 40, 12, null, 25])[area.spots[0].id]).toBe(30);
  });
  it('public land with a road: +5 and "Public land"', () => {
    const { r } = run([way(square(0, 0, 100), { leisure: 'park' })], S, { acc: { fence: 'none', road: 'public', gate: false, pubD: 0 } });
    expect(r.access).toBe('public');
    expect(r.parts).toContainEqual(['Public land', 5]);
  });
});

describe('tiles and the cache format', () => {
  it('merges tiles without counting shared features twice', () => {
    const a = parseOverpass({ elements: [bando()] });
    const merged = mergeTiles([a, JSON.parse(JSON.stringify(a)) as TileData]);
    expect(merged.spots).toHaveLength(1);
  });
  it('an empty tile scores nothing and breaks nothing', () => {
    const area = prepare(emptyTileData(), C);
    expect(area.spots).toEqual([]);
    expect(hazardShapes(area, S).features).toEqual([]);
  });
});
