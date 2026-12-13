// More small hand-made cases, so every rule in docs/SCORING.md has at least one test
// (rules.test.ts has the first set). Plus checks on the real Phuket and Marche fixtures that a
// no-fly spot is never shown as OK.
import { describe, expect, it } from 'vitest';
import {
  addAirspace, hazardShapes, nameBando, openaipTiles, parseOverpass, pointSpot, prepare, readOpenaipTile, safetyAt, scoreArea,
  scoreSpot, STYLE_IDS, STYLES, styleMax, typeOf, type OsmElement, type Settings, type Spot, type StyleId,
} from '../src/index.ts';
import { FIXTURE_NAMES, loadFixture, loadV1 } from './helpers.ts';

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
const line = (from: number, to: number, tags: Record<string, string>) => way([at(from, 0), at((from + to) / 2, 0), at(to, 0)], tags);
const S: Settings = { style: 'all', airportKeepOut: 9000 };
const style = (id: StyleId): Settings => ({ ...S, style: id });

/** Score the first spot found in these elements. */
function run(elements: OsmElement[], settings = S, patch: Partial<Spot> = {}) {
  const area = prepare(parseOverpass({ elements }), C);
  const s = area.spots[0];
  expect(s, 'a spot was found').toBeDefined();
  Object.assign(s, patch);
  return { r: scoreSpot(s, area.H, settings, area), area, s };
}
/** The points of the first part whose label starts with this text, or undefined. */
const part = (r: { parts: [string, number][] }, label: string) => r.parts.find((p) => p[0].startsWith(label))?.[1];
const hasNo = (r: { flags: [string, string][] }) => r.flags.some((f) => f[0] === 'no');

const bando = () => node(at(0, 0), { 'abandoned:building': 'yes', name: 'Old mill' });
const view = (name = 'Khao Rang') => node(at(0, 0), { tourism: 'viewpoint', name });
const field = (half = 100) => way(square(0, 0, half), { landuse: 'meadow' });

// ------------------------------------------------------------------------------------------
describe('SCORING.md 1: what counts as a candidate spot (the rules not covered in rules.test.ts)', () => {
  it.each([
    [{ 'disused:man_made': 'works' }, 'works'],
    [{ landuse: 'industrial', disused: 'yes' }, 'works'],
    [{ waterway: 'dam' }, 'dam'],
    [{ man_made: 'dam' }, 'dam'],
    [{ tourism: 'viewpoint' }, 'view'],
    [{ landuse: 'reservoir' }, 'water'],
    [{ natural: 'cliff' }, 'cliff'],
    [{ landuse: 'brownfield' }, 'lot'],
    [{ landuse: 'landfill' }, 'lot'],
    [{ natural: 'beach' }, 'beach'],
    [{ natural: 'sand' }, 'beach'],
    [{ natural: 'heath' }, 'open'],
    [{ natural: 'bare_rock' }, 'open'],
    [{ landuse: 'greenfield' }, 'meadow'],
    [{ landuse: 'village_green' }, 'meadow'],
    [{ leisure: 'common' }, 'meadow'],
    [{ landuse: 'grass' }, 'grass'],
    [{ leisure: 'nature_reserve' }, 'reserve'],
    [{ building: 'construction' }, 'site'],
    [{ tourism: 'hotel', abandoned: 'yes' }, 'bando'], // rule 3: closed hotel
    [{ leisure: 'golf_course', disused: 'yes' }, 'bando'], // rule 3: closed golf course
    [{ 'disused:shop': 'mall', building: 'retail' }, 'bando'], // rule 3: closed mall building, not a "closed business"
    [{ 'abandoned:shop': 'supermarket' }, 'bando'], // rule 3
    [{ 'disused:shop': 'mall' }, 'closed'], // rule 1 first: no building tag, so no sign the building is abandoned
    [{ 'disused:amenity': 'bar', building: 'yes', abandoned: 'yes' }, 'bando'], // rule 1 needs no sign of an abandoned building
  ] as [Record<string, string>, string][])('%o is %s', (tags, kind) => {
    expect(typeOf(tags)?.[2]).toBe(kind);
  });

  it('the first rule that matches wins: a quarry named "abbandonata" is still a quarry', () => {
    expect(typeOf({ landuse: 'quarry', name: 'Cava abbandonata' })?.[2]).toBe('quarry');
    expect(typeOf({ name: 'Casa abbandonata' })?.[1]).toBe('Likely abandoned (from its name)');
  });

  it('finds every "abandoned" word in the list', () => {
    for (const name of ['Fabbrica abbandonata', 'Ruderi del castello', 'Casa diroccata', 'Palazzo fatiscente', 'Abandoned hotel',
      'Disused factory', 'Verlassenes Haus', 'Usine abandonnée', 'Fábrica abandonada'])
      expect(nameBando({ name }), name).toBe(true);
  });

  it('never counts roads, routes, places, boundaries, stops, waterways or active railways', () => {
    expect(nameBando({ name: 'Abandoned trail', route: 'hiking' })).toBe(false);
    expect(nameBando({ name: 'Borgo abbandonato', place: 'hamlet' })).toBe(false);
    expect(nameBando({ name: 'Derelict district', boundary: 'administrative' })).toBe(false);
    expect(nameBando({ name: 'Ex stazione', public_transport: 'stop_position' })).toBe(false);
    expect(nameBando({ name: 'Canale dismesso', waterway: 'canal' })).toBe(false);
    expect(nameBando({ name: 'Disused line', railway: 'rail' })).toBe(false);
    expect(nameBando({ name: 'Disused line', railway: 'abandoned' })).toBe(true);
  });

  it('"Ex …" counts only when nothing says it is an active business', () => {
    expect(nameBando({ name: 'Ex Cava' })).toBe(true);
    for (const k of ['amenity', 'office', 'tourism', 'craft', 'healthcare', 'club', 'leisure', 'sport'])
      expect(nameBando({ name: 'Ex Cava', [k]: 'yes' }), k).toBe(false);
  });

  it('keeps lakes from 2 ha', () => {
    const area = prepare(parseOverpass({ elements: [way(square(0, 0, 75), { natural: 'water' })] }), C); // 2.25 ha
    expect(area.spots.map((s) => s.kind)).toEqual(['water']);
  });

  it('a closed hotel is a bando, never private resort grounds; a working resort is private land', () => {
    const ghost = run([field(), way(square(0, 0, 400), { tourism: 'hotel', abandoned: 'yes', name: 'Ghost Resort' })]);
    expect(part(ghost.r, 'Private land')).toBeUndefined();
    expect(ghost.area.spots.map((s) => s.kind)).toContain('bando');
    const live = run([field(), way(square(0, 0, 400), { tourism: 'resort', name: 'Live Resort' })]).r;
    expect(part(live, 'Private land')).toBe(-25);
    expect(live.private).toBe('Resort / hotel grounds: Live Resort');
  });
});

// ------------------------------------------------------------------------------------------
describe('SCORING.md 2.1 and 2.2: the style tables match the document', () => {
  // copied from SCORING.md: all-round, freestyle, cinematic, mountain, tiny whoop
  const BASE: Record<string, [number, number, number, number, number]> = {
    bando: [32, 42, 14, 6, 30], ruins: [28, 34, 22, 10, 24], works: [30, 38, 10, 6, 20], site: [24, 32, 6, 4, 16],
    rail: [18, 22, 16, 6, 12], quarry: [30, 30, 24, 30, 10], dam: [30, 30, 34, 30, 6], view: [22, 10, 32, 30, 6],
    water: [12, 6, 24, 10, 2], cliff: [24, 18, 30, 36, 6], peak: [22, 10, 32, 36, 8], lot: [24, 28, 8, 4, 20],
    beach: [20, 14, 32, 10, 16], open: [20, 14, 26, 22, 16], meadow: [20, 14, 22, 14, 22], farm: [12, 8, 16, 8, 8],
    grass: [9, 8, 6, 4, 18], park: [10, 10, 8, 6, 22], reserve: [4, 2, 6, 6, 2], closed: [3, 3, 3, 3, 3],
  };
  const ORDER: StyleId[] = ['all', 'freestyle', 'cinematic', 'mountain', 'whoop'];
  const WEIGHTS = {
    size: [1, 0.6, 1.2, 0.6, 0.3], relief: [1, 0.5, 1, 2, 0], crowd: [1, 0.8, 1, 0.8, 1.2], empty: [1, 0.4, 1, 1, 0.5],
    obs: [6, 16, 0, 0, 8], play: [24, 34, undefined, undefined, 26],
  };

  it.each(ORDER.map((id, i) => [id, i] as const))('%s: base points for every type', (id, i) => {
    const want = Object.fromEntries(Object.entries(BASE).map(([k, v]) => [k, v[i]]));
    expect(STYLES[id].base).toEqual(want);
  });

  it.each(ORDER.map((id, i) => [id, i] as const))('%s: weights', (id, i) => {
    const st = STYLES[id];
    expect([st.size, st.relief, st.crowd, st.empty, st.obs, st.play])
      .toEqual([WEIGHTS.size[i], WEIGHTS.relief[i], WEIGHTS.crowd[i], WEIGHTS.empty[i], WEIGHTS.obs[i], WEIGHTS.play[i]]);
  });

  it.each(ORDER)('%s: best possible points follow the formula in section 2', (id) => {
    const st = STYLES[id];
    const best = Math.max(...Object.values(st.base)) + 25 * st.size + 15 * st.relief + 16 - 14 * (1 - st.empty) + st.obs;
    expect(styleMax(st)).toBeCloseTo(best, 9);
  });

  it('all-round: 100 needs 80 points', () => {
    expect(Math.round((80 * 100) / (styleMax(STYLES.all) * 0.85))).toBe(100);
    expect(Math.round((79 * 100) / (styleMax(STYLES.all) * 0.85))).toBeLessThan(100);
  });

  it('keeps the score between 0 and 100', () => {
    // a closed shop on private land: negative points
    const low = run([node(at(0, 0), { 'disused:shop': 'yes' }), way(square(0, 0, 400), { leisure: 'golf_course' })]).r;
    expect(low.total).toBeLessThan(0);
    expect(low.score).toBe(0);
    // a huge quarry, checked: 30 + 25 + 15 + 4.2 + 8 = 82.2 points, more than 85 % of 94
    const high = run([way(square(0, 0, 900), { landuse: 'quarry' })], S, { relief: 80, bld: { n: 0, inside: 0, D: 400 } }).r;
    expect(high.total).toBeGreaterThan(styleMax(STYLES.all) * 0.85);
    expect(high.score).toBe(100);
  });
});

// ------------------------------------------------------------------------------------------
describe('SCORING.md 2.3: bonuses', () => {
  it('size: point-like places with no outline get 0; 10 ha gives 20; the size weight scales it', () => {
    expect(part(run([bando()]).r, 'Size')).toBeUndefined();
    expect(part(run([way(square(0, 0, 158.1), { landuse: 'meadow' })]).r, 'Size')).toBeCloseTo(20, 1);
    expect(part(run([field(50)], style('cinematic')).r, 'Size')).toBeCloseTo(12, 1); // 1 ha × 1.2
    expect(part(run([field(50)], style('whoop')).r, 'Size')).toBeCloseTo(3, 1); // 1 ha × 0.3
  });

  it('terrain: height change ÷ 4, scaled by the terrain weight (mountain ×2, tiny whoop 0)', () => {
    expect(part(run([bando()], S, { relief: 20 }).r, 'Terrain')).toBe(5);
    expect(part(run([bando()], style('mountain'), { relief: 80 }).r, 'Terrain')).toBe(30);
    expect(part(run([bando()], style('mountain')).r, 'Terrain (not checked yet')).toBe(15);
    expect(part(run([bando()], style('whoop'), { relief: 80 }).r, 'Terrain')).toBeUndefined();
    expect(part(run([bando()], style('whoop')).r, 'Terrain')).toBeUndefined();
  });

  it('things to fly around: the share per type, times the style points', () => {
    const fs = style('freestyle');
    const obs = (els: OsmElement[], st = fs) => part(run(els, st).r, 'Things to fly around');
    expect(obs([bando()])).toBe(16);
    expect(obs([node(at(0, 0), { historic: 'ruins' })])).toBe(16);
    expect(obs([node(at(0, 0), { 'disused:man_made': 'works' })])).toBe(16);
    expect(obs([way(square(0, 0, 60), { landuse: 'construction' })])).toBeCloseTo(14.4, 9); // 90 %
    expect(obs([line(-300, 300, { railway: 'abandoned' })])).toBeCloseTo(12.8, 9); // 80 %
    expect(obs([line(-100, 100, { waterway: 'dam' })])).toBeCloseTo(12.8, 9); // 80 %
    expect(obs([way(square(0, 0, 60), { landuse: 'quarry' })])).toBeCloseTo(11.2, 9); // 70 %
    expect(obs([way(square(0, 0, 60), { landuse: 'brownfield' })])).toBe(8); // 50 %
    expect(obs([line(-100, 100, { natural: 'cliff' })])).toBe(8); // 50 %
    expect(obs([field()])).toBeUndefined(); // open land: nothing (land cover comes later)
    expect(obs([bando()], S)).toBe(6);
    expect(obs([bando()], style('whoop'))).toBe(8);
    expect(obs([bando()], style('cinematic'))).toBeUndefined();
    expect(obs([bando()], style('mountain'))).toBeUndefined();
  });

  it('playground: empty lots count closer to a bando (28 → 33.2 freestyle, 20 → 25.2 tiny whoop, all-round stays 24)', () => {
    const lot = () => way(square(0, 0, 60), { landuse: 'brownfield' });
    const fs = run([lot()], style('freestyle')).r.parts[0];
    expect(fs[0]).toBe('Base: Brownfield / empty lot with things to fly around');
    // SCORING.md 2.3: 33.2 and 25.2 (the bonus is rounded down to 0.1 after a floating-point step)
    expect.soft(fs[1], 'freestyle').toBeCloseTo(33.2, 9);
    expect.soft(run([lot()], style('whoop')).r.parts[0][1], 'tiny whoop').toBeCloseTo(25.2, 9);
    expect(run([lot()]).r.parts[0]).toEqual(['Base: Brownfield / empty lot', 24]);
    expect(run([lot()], style('cinematic')).r.parts[0]).toEqual(['Base: Brownfield / empty lot', 8]);
  });

  it('away from buildings (checked): +8 under 0.3 per ha, +3 under 1.5 per ha, times emptiness', () => {
    // D = 200 m: the circle is 12.57 ha
    expect(part(run([field()], S, { bld: { n: 1, inside: 0, D: 200 } }).r, 'Almost no buildings around')).toBe(8);
    expect(part(run([field()], S, { bld: { n: 10, inside: 0, D: 200 } }).r, 'Few buildings around')).toBe(3);
    expect(part(run([field()], style('freestyle'), { bld: { n: 1, inside: 0, D: 200 } }).r, 'Almost no buildings around')).toBeCloseTo(3.2, 9);
  });

  it('away from housing (not checked): +4; "none mapped here" when the area has no buildings mapped', () => {
    expect(part(run([view()]).r, 'Buildings around (not checked yet, half counted)')).toBe(4);
    expect(part(run([view()], S, { bldNone: true }).r, 'Buildings around (none mapped here, half counted)')).toBe(4);
    expect(part(run([view()], style('whoop')).r, 'Buildings around')).toBe(2); // × 0.5 emptiness
  });

  it('no fence mapped and a road reaches it: +3', () => {
    const { r } = run([field()], S, { acc: { fence: 'none', road: 'public', gate: false, pubD: 10 } });
    expect(r.access).toBe('nofence');
    expect(part(r, 'No fence mapped, road or track reaches it')).toBe(3);
  });

  it('open access (not checked): +2.5, but not for quarries, dams, works or building sites', () => {
    expect(part(run([field()]).r, 'Open access (not checked yet, half counted)')).toBe(2.5);
    const q = run([way(square(0, 0, 60), { landuse: 'quarry' })]).r;
    expect(part(q, 'Open access')).toBeUndefined();
    expect(q.access).toBe('usual');
    expect(part(run([line(-100, 100, { waterway: 'dam' })]).r, 'Open access')).toBeUndefined();
    expect(part(run([way(square(0, 0, 60), { landuse: 'construction' })]).r, 'Open access')).toBeUndefined();
  });
});

// ------------------------------------------------------------------------------------------
describe('SCORING.md 2.4: penalties', () => {
  it('park or protected area: -15 points', () => {
    expect(part(run([bando(), way(square(0, 0, 500), { boundary: 'national_park', name: 'Big Park' })]).r, 'In a park or protected area')).toBe(-15);
    expect(part(run([bando(), way(square(0, 0, 500), { boundary: 'protected_area', protect_class: '2', name: 'Strict' })]).r, 'In a park or protected area')).toBe(-15);
  });

  it('only a national park or a class 1a/1b/2 protected area costs points: a class 4 nature reserve is a spot with a warning', () => {
    // Common OpenStreetMap tagging for a regional nature reserve (the Marche fixture has one: Ripa Bianca, class 97).
    // The tile query fetches it through leisure=nature_reserve.
    const reserve = way(square(0, 0, 600), { leisure: 'nature_reserve', boundary: 'protected_area', protect_class: '4', name: 'Riserva' });
    const { r, area } = run([bando(), reserve]);
    expect(part(r, 'In a park or protected area')).toBeUndefined();
    expect(area.spots.map((s) => s.kind)).toContain('reserve');
  });

  it('places to avoid: full penalty within half the warning distance, half further out; nearest of each kind only', () => {
    expect(part(run([bando(), node(at(600, 0), { amenity: 'prison' })]).r, 'Prison nearby')).toBe(-7.5);
    expect(part(run([bando(), node(at(120, 0), { amenity: 'townhall' })]).r, 'Government building close by')).toBe(-10);
    expect(part(run([bando(), node(at(200, 0), { power: 'substation' })]).r, 'Power station nearby')).toBe(-5);
    expect(part(run([bando(), node(at(200, 0), { amenity: 'embassy' })]).r, 'Embassy nearby')).toBe(-7.5);
    expect(part(run([bando(), node(at(1200, 0), { historic: 'palace' })]).r, 'Royal palace nearby')).toBe(-10);
    const two = run([bando(), node(at(50, 0), { amenity: 'school' }), node(at(100, 0), { amenity: 'school' })]).r;
    expect(two.parts.filter((p) => p[0].startsWith('School'))).toEqual([['School close by', -15]]);
  });

  it('built-up area (not checked): -14 inside housing or 10+ streets, -6 near houses or 4-9 streets, times crowding', () => {
    const street = (y: number) => way([at(100, y - 10), at(100, y + 10)], { highway: 'residential' });
    expect(part(run([view(), way(square(250, 0, 100), { landuse: 'residential' })]).r, 'Some houses nearby')).toBe(-6); // 150 m away
    expect(part(run([view(), ...[0, 1, 2, 3].map((i) => street(i * 20))]).r, 'Some houses nearby')).toBe(-6);
    expect(part(run([view(), ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => street(i * 20))]).r, 'In a built-up area')).toBe(-14);
    expect(part(run([view(), way(square(0, 0, 500), { landuse: 'residential' })], style('whoop')).r, 'In a built-up area')).toBeCloseTo(-16.8, 9);
  });

  it('built-up area (not checked) is not used for bandos, ruins, works and building sites', () => {
    const town = () => way(square(0, 0, 500), { landuse: 'residential' });
    for (const spot of [bando(), node(at(0, 0), { historic: 'ruins' }), node(at(0, 0), { 'disused:man_made': 'works' }), way(square(0, 0, 60), { landuse: 'construction' })]) {
      const { r, s } = run([spot, town()]);
      expect(part(r, 'In a built-up area'), s.kind).toBeUndefined();
      expect(part(r, 'Buildings around'), s.kind).toBeUndefined();
    }
  });

  it('buildings around (checked): -6 from 1.5 per ha, -16 from 5 per ha; bandos only over 12 per ha, -8', () => {
    const bld = (n: number) => ({ bld: { n, inside: 0, D: 200 } }); // 12.57 ha
    expect(part(run([field()], S, bld(30)).r, 'Some buildings around')).toBe(-6); // 2.4 per ha
    expect(part(run([field()], S, bld(100)).r, 'Dense buildings around')).toBe(-16); // 8 per ha
    expect(part(run([field()], style('whoop'), bld(30)).r, 'Some buildings around')).toBeCloseTo(-7.2, 9);
    expect(part(run([bando()], S, bld(100)).r, 'Dense buildings around')).toBeUndefined(); // 8 per ha
    expect(part(run([bando()], S, bld(200)).r, 'Dense buildings around')).toBe(-8); // 16 per ha
  });

  it('buildings inside: -8 for more than 3 inside the outline (not for point-like places)', () => {
    expect(part(run([field()], S, { bld: { n: 10, inside: 4, D: 200 } }).r, 'Buildings inside the area')).toBe(-8);
    expect(part(run([field()], S, { bld: { n: 10, inside: 3, D: 200 } }).r, 'Buildings inside the area')).toBeUndefined();
    expect(part(run([bando()], S, { bld: { n: 10, inside: 5, D: 200 } }).r, 'Buildings inside the area')).toBeUndefined();
  });

  it('private land: within 70 m of a golf hole, within 500 m of a golf course mapped as a point, or tagged access=private', () => {
    const hole = (east: number) => way([at(east, -200), at(east, 200)], { golf: 'hole' });
    expect(part(run([view(), hole(50)]).r, 'Private land')).toBe(-25);
    expect(part(run([view(), hole(90)]).r, 'Private land')).toBeUndefined();
    const golfPt = (east: number) => node(at(east, 0), { leisure: 'golf_course', name: 'Point Golf' });
    const near = run([view(), golfPt(400)]).r;
    expect(part(near, 'Private land')).toBe(-25);
    expect(near.private).toBe('Golf course: Point Golf');
    expect(part(run([view(), golfPt(600)]).r, 'Private land')).toBeUndefined();
    const own = run([way(square(0, 0, 100), { landuse: 'meadow', access: 'private' })]).r;
    expect(part(own, 'Private land')).toBe(-25);
    expect(own.access).toBe('private');
  });

  it('fenced -12 (-4 for bandos), private access -10 (-4 for bandos), partly fenced -4', () => {
    const acc = (fence: 'full' | 'part' | 'none', road: 'public' | 'private' | 'none', gate = false) => ({ acc: { fence, road, gate, pubD: null } });
    expect(part(run([bando()], S, acc('full', 'public')).r, 'Fenced')).toBe(-4);
    const gate = run([field()], S, acc('none', 'public', true)).r;
    expect(part(gate, 'Private access')).toBe(-10);
    expect(gate.flags).toContainEqual(['warn', 'Private gate nearby']);
    const road = run([field()], S, acc('none', 'private')).r;
    expect(part(road, 'Private access')).toBe(-10);
    expect(road.flags).toContainEqual(['warn', 'Only private roads lead here']);
    expect(part(run([bando()], S, acc('none', 'public', true)).r, 'Private access')).toBe(-4);
    const partly = run([field()], S, acc('part', 'none')).r;
    expect(partly.access).toBe('part');
    expect(part(partly, 'Partly fenced')).toBe(-4);
  });
});

// ------------------------------------------------------------------------------------------
describe('SCORING.md 2.5: warnings with no points', () => {
  it.each([
    [way(square(0, 0, 100), { landuse: 'farmland' }), 'Ask the landowner'],
    [way(square(0, 0, 100), { leisure: 'nature_reserve' }), 'Reserves often ban drones'],
    [way(square(0, 0, 100), { leisure: 'park' }), 'Check park rules'],
    [way(square(0, 0, 60), { landuse: 'construction' }), 'Could be an active site: no entry'],
    [way(square(0, 0, 100), { natural: 'water' }), 'Over water a crash means a lost quad; launch from the shore'],
    [line(-100, 100, { waterway: 'dam' }), 'Dams may be guarded: check signs and ask'],
    [bando(), 'Check it is safe and not fenced off'],
    [node(at(0, 0), { 'disused:man_made': 'works' }), 'Check it is safe and not fenced off'],
  ] as [OsmElement, string][])('%#: %s', (el, text) => {
    const { r } = run([el]);
    expect(r.flags).toContainEqual(['warn', text]);
    expect(r.restricted).toBe(false);
  });

  it('religious sites: a warning, and the same points as without the name', () => {
    for (const name of ['Wat Khao Rang', 'Old church', 'Hill shrine', 'วัดฉลอง']) {
      const r = run([view(name)]).r;
      expect(r.flags, name).toContainEqual(['warn', 'Religious site: be respectful, ask first']);
      expect(r.total, name).toBe(run([view('Khao Rang')]).r.total);
    }
    expect(run([view('Watson hill')]).r.flags).not.toContainEqual(['warn', 'Religious site: be respectful, ask first']);
  });
});

// ------------------------------------------------------------------------------------------
describe('SCORING.md 3: no-fly (the reasons not covered in rules.test.ts)', () => {
  const airport = (sq: { lat: number; lon: number }[]) => way(sq, { aeroway: 'aerodrome', iata: 'XXX', name: 'Test Airport' });

  it('inside the airport boundary is 0 m', () => {
    const { r } = run([bando(), airport(square(0, 0, 500))]);
    expect(r.restricted).toBe(true);
    expect(r.flags).toContainEqual(['no', 'Inside Test Airport']);
  });

  it('measures from the runways, not the airport centre', () => {
    const ap = () => node(at(7000, 0), { aeroway: 'aerodrome', iata: 'RWY', name: 'Runway Airport' });
    const k5 = { ...S, airportKeepOut: 5000 };
    expect(run([bando(), ap()], k5).r.restricted).toBe(false); // centre 7 km away
    const withRunway = run([bando(), ap(), line(4000, 10000, { aeroway: 'runway' })], k5).r; // runway end 4 km away
    expect(withRunway.restricted).toBe(true);
    expect(withRunway.flags).toContainEqual(['no', '4.0 km from Runway Airport']);
  });

  it('a lone runway is a small airfield: at most 3 km', () => {
    expect(run([bando(), line(2000, 2600, { aeroway: 'runway' })]).r.flags).toContainEqual(['no', '2.0 km from Runway']);
    expect(run([bando(), line(3500, 4100, { aeroway: 'runway' })]).r.restricted).toBe(false);
  });

  it('an airstrip is no-fly within 1.5 km', () => {
    expect(run([bando(), way(square(1800, 0, 500), { aeroway: 'airstrip' })]).r.restricted).toBe(true); // 1.3 km
  });

  it('embassy 150 m, government building 100 m, power station 100 m, royal palace by name 1 km', () => {
    expect(run([bando(), node(at(100, 0), { amenity: 'embassy' })]).r.restricted).toBe(true);
    expect(run([bando(), node(at(100, 0), { office: 'diplomatic' })]).r.restricted).toBe(true);
    expect(run([bando(), node(at(80, 0), { amenity: 'townhall' })]).r.restricted).toBe(true);
    expect(run([bando(), node(at(80, 0), { amenity: 'courthouse' })]).r.restricted).toBe(true);
    expect(run([bando(), node(at(80, 0), { office: 'government' })]).r.restricted).toBe(true);
    expect(run([bando(), node(at(80, 0), { power: 'substation' })]).r.restricted).toBe(true);
    expect(run([bando(), node(at(80, 0), { power: 'plant' })]).r.restricted).toBe(true);
    expect(run([bando(), node(at(500, 0), { name: 'Royal Palace of Test' })]).r.flags).toContainEqual(['no', 'Royal palace 500 m away']);
  });

  it('hospital, school, kindergarten, police, stadium and port are warnings only, never no-fly, even next door', () => {
    const cases: [Record<string, string>, string, number][] = [
      [{ amenity: 'hospital' }, 'Hospital close by', -15],
      [{ amenity: 'school' }, 'School close by', -15],
      [{ amenity: 'kindergarten' }, 'School close by', -15],
      [{ amenity: 'police' }, 'Police station close by', -6],
      [{ leisure: 'stadium' }, 'Stadium (crowds on event days) close by', -8],
      [{ landuse: 'port' }, 'Port close by', -6],
    ];
    for (const [tags, label, pts] of cases) {
      const r = run([bando(), node(at(10, 0), tags)]).r;
      expect(r.restricted, label).toBe(false);
      expect(hasNo(r), label).toBe(false);
      expect(part(r, label), label).toBe(pts);
    }
  });

  it('draws helipads as an amber ring with a red centre, and military areas in red', () => {
    const area = prepare(parseOverpass({ elements: [bando(), node(at(400, 0), { aeroway: 'helipad' }), way(square(2000, 0, 300), { landuse: 'military' })] }), C);
    const props = hazardShapes(area, S).features.map((f) => `${f.properties.kind}:${f.properties.level}`).sort();
    expect(props).toEqual(['helipad:no', 'helipad:warn', 'military:no']);
  });
});

// ------------------------------------------------------------------------------------------
// A tiny vector-tile writer, so openAIP tiles can be made by hand (only what readOpenaipTile reads).
const varint = (n: number): number[] => {
  const o: number[] = [];
  do {
    let b = n % 128;
    n = Math.floor(n / 128);
    if (n) b |= 128;
    o.push(b);
  } while (n);
  return o;
};
const key = (field: number, wire: number) => varint(field * 8 + wire);
const bytes = (field: number, b: number[]) => [...key(field, 2), ...varint(b.length), ...b];
const str = (field: number, s: string) => bytes(field, [...new TextEncoder().encode(s)]);
const zz = (n: number) => (n < 0 ? -2 * n - 1 : 2 * n);
type Prop = string | number | boolean;
function airspaceTile(zones: Record<string, Prop>[]): Uint8Array {
  const keys: string[] = [],
    vals: Prop[] = [];
  const idx = <T,>(list: T[], v: T) => (list.includes(v) ? list.indexOf(v) : list.push(v) - 1);
  // one ring around the whole tile: move to (0,0), lines to (4096,0), (4096,4096), (0,4096), close
  const geom = [9, zz(0), zz(0), 26, zz(4096), zz(0), zz(0), zz(4096), zz(-4096), zz(0), 15];
  const feats = zones.map((z) => {
    const tags = Object.entries(z).flatMap(([k, v]) => [idx(keys, k), idx(vals, v)]);
    return bytes(2, [...bytes(2, tags.flatMap(varint)), ...key(3, 0), 3, ...bytes(4, geom.flatMap(varint))]);
  });
  const value = (v: Prop) =>
    bytes(4, typeof v === 'string' ? str(1, v) : typeof v === 'boolean' ? [...key(7, 0), v ? 1 : 0] : [...key(5, 0), ...varint(v)]);
  const layer = [...key(15, 0), 2, ...str(1, 'airspaces'), ...feats.flat(), ...keys.flatMap((k) => str(3, k)), ...vals.flatMap(value), ...key(5, 0), ...varint(4096)];
  return new Uint8Array(bytes(3, layer));
}

describe('SCORING.md 2.4 and 3: openAIP zones from a vector tile', () => {
  const { x, y } = openaipTiles({ s: C.lat, w: C.lon, n: C.lat, e: C.lon })[0];
  const zone = (over: Record<string, Prop>) => ({
    type: 'RESTRICTED', name: 'R-TEST', source_id: 'z' + nextId++, lower_limit_value: 0, lower_limit_unit: 'FT', lower_limit_reference_datum: 'GND',
    upper_limit_value: 1000, upper_limit_unit: 'FT', upper_limit_reference_datum: 'MSL', ...over,
  });
  const scoreWith = (z: Record<string, Prop>) => {
    const { zones, airports } = readOpenaipTile(airspaceTile([z]), x, y);
    const area = prepare(parseOverpass({ elements: [bando()] }), C);
    addAirspace(area, zones, airports);
    return { r: scoreSpot(area.spots[0], area.H, S, area), zones };
  };

  it('a restricted area from the ground is no-fly', () => {
    const { r } = scoreWith(zone({}));
    expect(r.restricted).toBe(true);
    expect(r.flags.some((f) => f[0] === 'no' && f[1].startsWith('Restricted area: R-TEST'))).toBe(true);
  });

  it('only zones that reach below about 500 ft count', () => {
    expect(scoreWith(zone({ lower_limit_value: 500 })).r.restricted).toBe(true);
    expect(scoreWith(zone({ lower_limit_value: 100, lower_limit_unit: 'M', lower_limit_reference_datum: 'MSL' })).r.restricted).toBe(true); // 328 ft
    const high = scoreWith(zone({ lower_limit_value: 1000, lower_limit_reference_datum: 'MSL' }));
    expect(high.zones).toEqual([]);
    expect(high.r.restricted).toBe(false);
    expect(scoreWith(zone({ lower_limit_value: 10, lower_limit_unit: 'FL', lower_limit_reference_datum: 'STD' })).r.restricted).toBe(false);
  });

  it('zones active only at times: a warning, -15', () => {
    const { r } = scoreWith(zone({ by_notam: true }));
    expect(r.restricted).toBe(false);
    expect(part(r, 'Restricted area (active at times')).toBe(-15);
  });

  it('control zone -20, other special-use airspace -8', () => {
    expect(part(scoreWith(zone({ type: 'CTR' })).r, 'Controlled airspace')).toBe(-20);
    const sua = scoreWith(zone({ type: 'WARNING' })).r;
    expect(sua.restricted).toBe(false);
    expect(part(sua, 'Special-use airspace')).toBe(-8);
  });
});

// ------------------------------------------------------------------------------------------
describe('no-fly is never shown as OK (real Phuket and Marche data)', () => {
  const KEEP_OUTS = [5000, 8000, 9000];

  describe.each(FIXTURE_NAMES)('%s', (name) => {
    const fx = loadFixture(name);
    const v1 = loadV1(name);
    const area = prepare(parseOverpass(fx), v1.centre);
    const noFly = (style: StyleId, keepOut: number) =>
      new Set(scoreArea(area, { style, airportKeepOut: keepOut }).filter((s) => s.restricted).map((s) => s.id));

    it('every no-fly spot says why, and every "no" reason makes the spot no-fly, in every style and keep-out', () => {
      for (const style of STYLE_IDS)
        for (const airportKeepOut of KEEP_OUTS)
          for (const s of scoreArea(area, { style, airportKeepOut })) {
            if (s.restricted !== hasNo(s)) throw new Error(`${name} ${style} ${airportKeepOut}: spot ${s.id} restricted=${s.restricted} flags=${JSON.stringify(s.flags)}`);
          }
    });

    it('the flying style never changes which spots are no-fly', () => {
      for (const k of KEEP_OUTS) {
        const ref = [...noFly('all', k)].sort();
        expect(ref.length, 'the fixture has no-fly spots').toBeGreaterThan(0);
        for (const style of STYLE_IDS) expect([...noFly(style, k)].sort(), `${style} ${k}`).toEqual(ref);
      }
    });

    it('a larger keep-out never makes a no-fly spot OK', () => {
      const [a, b, c] = KEEP_OUTS.map((k) => noFly('all', k));
      for (const id of a) expect(b.has(id), id).toBe(true);
      for (const id of b) expect(c.has(id), id).toBe(true);
    });

    it('a no-fly spot stays no-fly however good its score is', () => {
      const high = scoreArea(area, S).filter((s) => s.restricted).sort((p, q) => q.score - p.score)[0];
      expect(high).toBeDefined();
      expect(hasNo(high)).toBe(true);
    });
  });

  it('Marche: Ancona airport puts more spots in no-fly at 9 km than at 5 km', () => {
    const v1 = loadV1('marche-jesi');
    const area = prepare(parseOverpass(loadFixture('marche-jesi')), v1.centre);
    const count = (k: number) => scoreArea(area, { ...S, airportKeepOut: k }).filter((s) => s.restricted).length;
    expect(count(9000)).toBeGreaterThan(count(5000));
  });

  it('community spots and pins get the same no-fly check', () => {
    const area = prepare(parseOverpass({ elements: [bando(), way(square(3000, 0, 500), { aeroway: 'aerodrome', iata: 'XXX', name: 'Test Airport' })] }), C);
    const pin = pointSpot(area, { id: 'c1', src: 'community', name: 'Shared spot', lat: C.lat, lon: C.lon });
    const near = safetyAt(pin, area.H, S);
    expect(near.restricted).toBe(true);
    expect(near.flags).toContainEqual(['no', '2.5 km from Test Airport']);
    const far = pointSpot(area, { id: 'c2', src: 'saved', name: 'Far', ...at(-20000, 0) });
    expect(safetyAt(far, area.H, S).restricted).toBe(false);
  });

  it('a spot with every bonus is still no-fly next to a prison', () => {
    const { r } = run([bando(), node(at(100, 0), { amenity: 'prison' }), node(at(50, 0), { amenity: 'parking' })], style('freestyle'), { relief: 80 });
    expect(r.score).toBeGreaterThan(50);
    expect(r.restricted).toBe(true);
    expect(r.flags).toContainEqual(['no', 'Prison 100 m away']);
  });
});
