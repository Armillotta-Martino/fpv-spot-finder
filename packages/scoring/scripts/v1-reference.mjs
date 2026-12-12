// Runs v1's own parse() and score() (sliced out of the v1 index.html at the repository root) on
// the recorded fixtures and saves the results. The new tests compare against these numbers.
//   node packages/scoring/scripts/v1-reference.mjs
// v1 features that the rebuild leaves out are switched off here: learned taste, own-list bonus, ignored
// airfields, satellite land cover, busy times, openAIP zones.
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { join } from 'node:path';
import vm from 'node:vm';
import { syntheticDetails } from './synthetic-details.mjs';

const root = join(import.meta.dirname, '..', '..', '..');
const fx = join(import.meta.dirname, '..', 'fixtures');
const html = readFileSync(join(root, 'index.html'), 'utf8').split('\n');
const between = (from, to) => {
  const a = html.findIndex((l) => l.includes(from));
  const b = html.findIndex((l, i) => i > a && l.includes(to));
  if (a < 0 || b < 0) throw new Error('marker not found: ' + from);
  return html.slice(a, b).join('\n');
};
const code = [
  'const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));',
  between('/* ---------- geometry (local metres', 'const fmtDist='),
  'const fmtDist=m=>m>=1000?(m/1000).toFixed(1)+" km":Math.round(m)+" m";',
  between('/* ---------- classification', 'function buildQuery('),
  between('/* ---------- parse OSM into spots', '/* ---------- OpenAIP official airspace'),
  'const dedupe=f=>[...new Map(f.map(x=>[x[1],x])).values()];',
  'P0_SET=(a,b)=>setProj(a,b); EXPORT={parse,score,STYLES,get P0(){return P0}};',
].join('\n');

const settings = { '#style': 'all', '#airBuf': '9000' };
const ctx = {
  console, Math, JSON, Object, Array, Map, Set, Number, String, RegExp, Infinity, isFinite,
  $: (s) => ({ value: settings[s] }),
  store: { get: (_k, d) => d, set() {} },
  tasteMap: () => ({}),
  airIgn: () => false,
  zoneIgn: () => false,
  inZone: () => false,
  zoneLL: () => ({ lat: 0, lon: 0 }),
  busyOf: () => null,
  ruleLink: () => '',
  L: {},
};
vm.createContext(ctx);
vm.runInContext(code, ctx);
const { parse, score } = ctx.EXPORT;

for (const name of ['phuket-chalong', 'marche-jesi']) {
  const data = JSON.parse(gunzipSync(readFileSync(join(fx, name + '.overpass.json.gz'))).toString());
  const { s, w, n, e } = tileBoxOf(data.fixture.tile);
  const lat = (s + n) / 2, lon = (w + e) / 2;
  const out = { centre: { lat, lon }, styles: {} };
  for (const style of ['all', 'freestyle', 'cinematic', 'mountain', 'whoop']) {
    for (const withDetails of [false, true]) {
      settings['#style'] = style;
      ctx.P0_SET(lat, lon);
      const { spots, H } = parse(data, 5000);
      H.coarse = false;
      if (withDetails) spots.forEach((sp) => Object.assign(sp, syntheticDetails(sp)));
      const res = {};
      for (const sp of spots) {
        score(sp, H);
        res[sp.id] = { score: sp.score, restricted: sp.restricted, access: sp.access ?? null, private: sp.private ?? null,
          flags: sp.flags.map((f) => f[0] + ':' + f[1]), why: sp.why, park: sp.park ? sp.park.d : null, total: Math.round(sp.calc.total * 1000) / 1000 };
      }
      out.styles[style + (withDetails ? '+details' : '')] = res;
      if (style === 'all') console.log(name, withDetails ? 'with details' : 'no details', spots.length, 'spots,', spots.filter((x) => x.restricted).length, 'no-fly');
    }
  }
  writeFileSync(join(fx, name + '.v1.json.gz'), gzipSync(JSON.stringify(out), { level: 9 }));
}

function tileBoxOf({ tx, ty }) {
  const r6 = (v) => Math.round(v * 1e6) / 1e6;
  return { s: r6(ty * 0.1 - 90), w: r6(tx * 0.1 - 180), n: r6((ty + 1) * 0.1 - 90), e: r6((tx + 1) * 0.1 - 180) };
}
