// Records real Overpass answers for the test tiles, so scoring tests run offline.
//   node packages/scoring/scripts/record-fixtures.ts [name ...]
// Re-run only when the tile query changes; then re-run the v1 reference script too.
// phuket-chalong and marche-jesi are the old-app comparison tiles: they were recorded with the
// first tile query, before relation outlines were fetched. hkt-airport (recorded with the current
// query) checks airports and military areas mapped as relations.
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { buildTileQuery, OVERPASS_SERVERS } from '../src/query.ts';
import { tileBox, tileOf } from '../src/tiles.ts';

export const FIXTURES = [
  { name: 'phuket-chalong', lat: 7.85, lon: 98.33 },
  { name: 'marche-jesi', lat: 43.52, lon: 13.24 },
  { name: 'hkt-airport', lat: 8.1, lon: 98.3 },
];
const only = process.argv.slice(2);

const out = join(import.meta.dirname, '..', 'fixtures');
for (const f of FIXTURES.filter((x) => !only.length || only.includes(x.name))) {
  const tile = tileOf(f.lat, f.lon);
  const q = buildTileQuery(tileBox(tile));
  console.log(f.name, tile, tileBox(tile));
  let text = '';
  for (let a = 0; a < 6 && !text; a++) {
    const url = OVERPASS_SERVERS[a % OVERPASS_SERVERS.length];
    try {
      const res = await fetch(url, {
        method: 'POST',
        body: 'data=' + encodeURIComponent(q),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'fpv-spot-finder-tests' },
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const t = await res.text();
      if (!t.startsWith('{')) throw new Error('not JSON');
      text = t;
    } catch (e) {
      console.log('  ', url, (e as Error).message);
      await new Promise((ok) => setTimeout(ok, 10000));
    }
  }
  if (!text) throw new Error(f.name + ' failed');
  const json = JSON.parse(text);
  json.fixture = { ...f, tile, recorded: new Date().toISOString().slice(0, 10) };
  const gz = gzipSync(JSON.stringify(json), { level: 9 });
  writeFileSync(join(out, f.name + '.overpass.json.gz'), gz);
  console.log(`  ${json.elements.length} elements, ${(text.length / 1e6).toFixed(2)} MB raw, ${(gz.length / 1e3).toFixed(0)} kB gzipped`);
  await new Promise((ok) => setTimeout(ok, 5000));
}
