// Hazards mapped as OpenStreetMap relations (most big airports, many military bases), the 300 m
// military ring, and no-fly rules tested on a spot's whole outline (SCORING.md, "No-fly").
import { describe, expect, it } from 'vitest';
import { hazardShapes, isTileData, joinPieces, parseOverpass, prepare, scoreSpot, type OsmElement, type Settings } from '../src/index.ts';
import { loadFixture } from './helpers.ts';

const C = { lat: 8, lon: 98 };
const M_LAT = 1 / 110540;
const M_LON = 1 / (111320 * Math.cos((8 * Math.PI) / 180));
const at = (east: number, north: number) => ({ lat: C.lat + north * M_LAT, lon: C.lon + east * M_LON });
const S: Settings = { style: 'all', airportKeepOut: 9000 };
let nextId = 1;
const node = (p: { lat: number; lon: number }, tags: Record<string, string>): OsmElement => ({ type: 'node', id: nextId++, lat: p.lat, lon: p.lon, tags });
const bounds = (g: { lat: number; lon: number }[]) => ({
  minlat: Math.min(...g.map((p) => p.lat)), minlon: Math.min(...g.map((p) => p.lon)),
  maxlat: Math.max(...g.map((p) => p.lat)), maxlon: Math.max(...g.map((p) => p.lon)),
});
const way = (geometry: { lat: number; lon: number }[], tags: Record<string, string>): OsmElement =>
  ({ type: 'way', id: nextId++, geometry, tags, bounds: bounds(geometry) });
/** A relation whose outer boundary is a square drawn as three ways, the middle one backwards. */
const squareRelation = (east: number, north: number, half: number, tags: Record<string, string>): OsmElement => {
  const a = at(east - half, north - half), b = at(east + half, north - half), c = at(east + half, north + half), d = at(east - half, north + half);
  const geometry = [a, b, c, d];
  return {
    type: 'relation', id: nextId++, tags, bounds: bounds(geometry),
    members: [
      { type: 'way', ref: 1, role: 'outer', geometry: [a, b] },
      { type: 'way', ref: 2, role: 'outer', geometry: [d, c] }, // drawn the other way round
      { type: 'way', ref: 3, role: 'outer', geometry: [b, c] },
      { type: 'way', ref: 4, role: 'outer', geometry: [d, a] },
    ],
  } as unknown as OsmElement;
};
const bando = (east = 0, north = 0) => node(at(east, north), { 'abandoned:building': 'yes', name: 'Old mill' });
const field = (east: number, north: number, half: number) => {
  const g = [at(east - half, north - half), at(east + half, north - half), at(east + half, north + half), at(east - half, north + half)];
  return way([...g, g[0]], { landuse: 'meadow' });
};
function run(elements: OsmElement[]) {
  const area = prepare(parseOverpass({ elements }), C);
  const s = area.spots[0];
  expect(s, 'a spot was found').toBeDefined();
  return { r: scoreSpot(s, area.H, S, area), area };
}
const noFlags = (r: { flags: [string, string][] }) => r.flags.filter((f) => f[0] === 'no').map((f) => f[1]);
const airport = (half = 1500) => squareRelation(0, 20000, half, { aeroway: 'aerodrome', iata: 'TST', name: 'Test International' });

describe('joining a relation outline', () => {
  it('joins pieces end to end, turning reversed pieces round, into one closed ring', () => {
    const rings = joinPieces([[0, 0, 0, 1], [1, 1, 0, 1], [1, 1, 1, 0], [0, 0, 1, 0]]);
    expect(rings).toHaveLength(1);
    const r = rings[0];
    expect(r.length).toBe(10);
    expect([r[0], r[1]]).toEqual([r[8], r[9]]);
  });
  it('keeps separate rings apart', () => {
    expect(joinPieces([[0, 0, 0, 1, 1, 1, 0, 0], [5, 5, 5, 6, 6, 6, 5, 5]])).toHaveLength(2);
  });
});

describe('airports mapped as relations', () => {
  it('an airport relation keeps its boundary as a closed ring', () => {
    const d = parseOverpass({ elements: [airport()] });
    expect(d.air).toHaveLength(1);
    const g = d.air[0].g;
    expect(g).toHaveLength(1);
    expect(g[0].slice(0, 2)).toEqual(g[0].slice(-2));
  });
  it('distance counts from the boundary: 8.5 km south of the fence is no-fly with a 9 km keep-out, though 10 km from the middle', () => {
    // the boundary's south edge is at 18.5 km north; the spot at 10 km north is 8.5 km from it
    const { r } = run([bando(0, 10000), airport()]);
    expect(r.restricted).toBe(true);
    expect(noFlags(r)[0]).toMatch(/Test International/);
  });
  it('a spot inside the boundary is 0 m away', () => {
    const { r } = run([bando(0, 20000), airport()]);
    expect(noFlags(r)).toContain('Inside Test International');
  });
  it('a runway joins its airport: distance counts from the runway end too', () => {
    // a small airfield (3 km ring) with a runway sticking out south; the spot is 2.5 km from the runway end
    const small = squareRelation(0, 20000, 300, { aeroway: 'aerodrome', name: 'Little field' });
    const runway = way([at(0, 20000), at(0, 17500), at(0, 15000)], { aeroway: 'runway' });
    const { r } = run([bando(0, 12500), small, runway]);
    expect(noFlags(r)[0]).toMatch(/Little field/);
    // without the runway it is 7.2 km away: fine
    expect(run([bando(0, 12500), small]).r.restricted).toBe(false);
  });
  it('a runway with no airport mapped around it is still not ignored', () => {
    const runway = way([at(0, 20000), at(0, 18000)], { aeroway: 'runway' });
    const d = parseOverpass({ elements: [runway] });
    expect(d.runways).toHaveLength(1);
  });
});

describe('military areas', () => {
  it('a military relation is no-fly inside and within 300 m of its edge', () => {
    const base = () => squareRelation(0, 1000, 500, { landuse: 'military', name: 'Camp' });
    expect(run([bando(0, 1000), base()]).r.restricted).toBe(true); // inside
    expect(run([bando(0, 250), base()]).r.restricted).toBe(true); // 250 m south of the fence
    expect(run([bando(0, 100), base()]).r.restricted).toBe(false); // 400 m away
  });
  it('the map shows the 300 m ring, not just the fence', () => {
    const { area } = run([bando(0, 0), squareRelation(0, 1000, 500, { landuse: 'military', name: 'Camp' })]);
    const mil = hazardShapes(area, S).features.find((f) => f.properties.kind === 'military')!;
    const lats = mil.geometry.coordinates[0].map((c) => c[1]);
    // the fence's south edge is 500 m north of the centre; the ring reaches about 300 m further south
    expect((Math.min(...lats) - C.lat) / M_LAT).toBeCloseTo(200, -1);
  });
});

describe('no-fly tests the whole outline', () => {
  it('a field whose corner is inside a military ring is no-fly though its centre is outside', () => {
    // field 0..1000 m east, the base starts 1100 m east: the field's east edge is 100 m from it, its centre 600 m
    const { r } = run([field(500, 0, 500), squareRelation(1600, 0, 500, { landuse: 'military' })]);
    expect(r.restricted).toBe(true);
  });
  it('a field reaching into an airport ring is no-fly though its centre is outside', () => {
    // airport fence south edge at 18.5 km; field centre at 9.0 km north (9.5 km away), north edge at 9.6 km (8.9 km away)
    const { r } = run([field(0, 9000, 600), airport()]);
    expect(r.restricted).toBe(true);
  });
});

describe('the HKT fixture (recorded with the current query)', () => {
  const fx = loadFixture('hkt-airport');
  const d = parseOverpass(fx);
  it('Phuket International has its boundary', () => {
    const hkt = d.air.find((a) => /Phuket International/.test(a.name))!;
    expect(hkt).toBeDefined();
    expect(hkt.g.some((f) => f.length > 20 && f[0] === f[f.length - 2] && f[1] === f[f.length - 1])).toBe(true);
  });
  it('a spot 8.6 km south of its boundary is no-fly with a 9 km keep-out', () => {
    const hkt = d.air.find((a) => /Phuket International/.test(a.name))!;
    const ring = hkt.g.reduce((a, b) => (a.length > b.length ? a : b));
    let south = Infinity;
    for (let i = 0; i < ring.length; i += 2) south = Math.min(south, ring[i]);
    const lon = ring[ring.reduce((best, v, i) => (i % 2 === 0 && v === south ? i : best), 0) + 1];
    const spot = { type: 'node', id: 1, lat: south - 8600 / 110540, lon, tags: { 'abandoned:building': 'yes' } } as OsmElement;
    const area = prepare(parseOverpass({ elements: [...fx.elements, spot] }), { lat: 8.1, lon: 98.3 });
    const s = area.spots.find((x) => x.id === 'node1')!;
    const r = scoreSpot(s, area.H, S, area);
    expect(r.restricted).toBe(true);
    expect(r.flags.some((f) => f[0] === 'no' && /Phuket International/.test(f[1]))).toBe(true);
  });
  it('the cache check accepts it, and rejects a broken military outline', () => {
    const cached = JSON.parse(JSON.stringify(d));
    expect(isTileData(cached)).toBe(true);
    expect(isTileData({ ...cached, mil: [{ id: 'x', name: 'x', g: [['a', 1]] }] })).toBe(false);
  });
});
