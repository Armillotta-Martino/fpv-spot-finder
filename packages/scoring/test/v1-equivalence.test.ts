// The new scoring must give the same results as v1 on real OpenStreetMap data (Phuket and Marche),
// for every flying style, before and after the detail checks.
import { describe, expect, it } from 'vitest';
import { applyDetails, parseOverpass, prepare, scoreArea, STYLE_IDS, type SpotDetails, type StyleId } from '../src/index.ts';
import { syntheticDetails } from '../scripts/synthetic-details.mjs';
import { FIXTURE_NAMES, loadFixture, loadV1 } from './helpers.ts';

describe.each(FIXTURE_NAMES)('%s matches v1', (name) => {
  const fx = loadFixture(name);
  const v1 = loadV1(name);

  for (const style of STYLE_IDS)
    for (const details of [false, true]) {
      it(`${style}${details ? ' with detail checks' : ''}`, () => {
        const area = prepare(parseOverpass(fx, { round: false }), v1.centre);
        if (details) {
          const d: Record<string, SpotDetails> = {};
          for (const s of area.spots) d[s.id] = syntheticDetails(s) as SpotDetails;
          applyDetails(area.spots, d);
        }
        const got = scoreArea(area, { style: style as StyleId, airportKeepOut: 9000 });
        const ref = v1.styles[style + (details ? '+details' : '')];
        expect(got.map((s) => s.id).sort()).toEqual(Object.keys(ref).sort());
        for (const s of got) {
          const r = ref[s.id];
          expect({ id: s.id, score: s.score, restricted: s.restricted, access: s.access, private: s.private, flags: s.flags.map((f) => f[0] + ':' + f[1]), why: s.why, park: s.park ? s.park.d : null })
            .toEqual({ id: s.id, score: r.score, restricted: r.restricted, access: r.access, private: r.private, flags: r.flags, why: r.why, park: r.park });
        }
      });
    }

  it('stays within one point of v1 after the cache round-trip (rounded coordinates)', () => {
    const cached = JSON.parse(JSON.stringify(parseOverpass(fx)));
    const area = prepare(cached, v1.centre);
    const got = scoreArea(area, { style: 'all', airportKeepOut: 9000 });
    const ref = v1.styles.all;
    expect(got.length).toBe(Object.keys(ref).length);
    let off = 0;
    for (const s of got) {
      const r = ref[s.id];
      expect(r).toBeDefined();
      expect(s.restricted).toBe(r.restricted);
      expect(Math.abs(s.score - r.score)).toBeLessThanOrEqual(1);
      if (s.score !== r.score) off++;
    }
    expect(off / got.length).toBeLessThan(0.01);
  });
});
