// Cloudflare Pages Function at /api/osm: the app's own door to OpenStreetMap data.
//
// Why it exists: the free public Overpass servers ban busy addresses and the main one no longer
// wants apps. A hosted Overpass service with a key works, but the key must stay secret, so the
// browser asks this function and the function asks the service. The key lives only in Cloudflare
// (Pages project → Settings → Variables and Secrets → OVERPASS_URL), never in the code.
//
// It only answers the three questions the app asks (a map tile, a tile's no-fly hazards, and the
// details around up to 10 spots) and builds the Overpass query itself, so the key cannot be used
// for anything else. Only pages from the same site may call it. Tile answers are kept in
// Cloudflare's cache for a few days to save the monthly request allowance.
import { buildDetailQuery, buildHazardQuery, buildTileQuery } from '../../packages/scoring/src/query.ts';
import { MAX_TX, MAX_TY, tileBox } from '../../packages/scoring/src/tiles.ts';

export interface Env {
  /** Full interpreter URL with the key, e.g. https://api.overpass.ch/v1/KEY/interpreter */
  OVERPASS_URL?: string;
  /** Optional second provider, tried when the first is busy or out of requests. */
  OVERPASS_URL_2?: string;
}

export type OsmRequest =
  | { kind: 'tile' | 'hazard'; tx: number; ty: number }
  | { kind: 'detail'; targets: { lat: number; lon: number; area: number }[] };

const DAY = 86_400;
const isInt = (v: unknown, max: number): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max;
const isNum = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;

/** The Overpass query for a request, or null when the request is not one the app makes. */
export function queryFor(body: unknown): { q: string; cache: string | null; ttl: number } | null {
  const b = body as Record<string, unknown> | null;
  if (!b || typeof b !== 'object') return null;
  if (b.kind === 'tile' || b.kind === 'hazard') {
    if (!isInt(b.tx, MAX_TX) || !isInt(b.ty, MAX_TY)) return null;
    const box = tileBox({ tx: b.tx, ty: b.ty });
    const q = b.kind === 'tile' ? buildTileQuery(box) : buildHazardQuery(box);
    // the query's own hash is in the key, so a changed query never gets an old answer
    return { q, cache: `${b.kind}/${b.tx}/${b.ty}/${hash(q)}`, ttl: b.kind === 'tile' ? 3 * DAY : DAY };
  }
  if (b.kind === 'detail') {
    const t = b.targets;
    if (!Array.isArray(t) || t.length < 1 || t.length > 10) return null;
    const ok = t.every((x) => x && isNum(x.lat, -90, 90) && isNum(x.lon, -180, 180) && isNum(x.area, 0, 1e8));
    if (!ok) return null;
    return { q: buildDetailQuery(t.map((x) => ({ ll: { lat: x.lat, lon: x.lon }, area: x.area }))), cache: null, ttl: 0 };
  }
  return null;
}

/** A short FNV-1a hash, only to tell queries apart in cache keys. */
function hash(s: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

/** Overpass puts "remark" at the end of an answer that hit a timeout or an error: never cache those. */
function hasRemark(buf: ArrayBuffer) {
  const tail = new TextDecoder().decode(new Uint8Array(buf, Math.max(0, buf.byteLength - 4096)));
  return tail.includes('"remark"');
}

/** A real Overpass JSON answer, not an HTML error page or a JSON error from the provider. Only
 *  the start is read, so a multi-MB answer costs almost no CPU. */
function looksLikeData(buf: ArrayBuffer) {
  const head = new TextDecoder().decode(new Uint8Array(buf, 0, Math.min(buf.byteLength, 1024))).trimStart();
  return head.startsWith('{') && head.includes('"elements"');
}

/** Each provider gets this long; both together stay under the app's own 120 s limit. */
const PER_PROVIDER_MS = 55_000;

interface Ctx {
  request: Request;
  env: Env;
  waitUntil?: (p: Promise<unknown>) => void;
}

export async function handle({ request, env, waitUntil }: Ctx): Promise<Response> {
  const servers = [env.OVERPASS_URL, env.OVERPASS_URL_2].filter((u): u is string => !!u && /^https:\/\//.test(u));
  // Opening /api/osm in a browser says whether a key is set (never the key itself)
  if (request.method === 'GET') return json(200, { ready: servers.length > 0, providers: servers.length });
  if (request.method !== 'POST') return json(405, { error: 'POST only' });
  // only this site's own pages (a POST from a browser always carries Origin)
  const origin = request.headers.get('origin');
  let sameSite = false;
  try {
    sameSite = !!origin && new URL(origin).host === new URL(request.url).host;
  } catch {
    /* a malformed Origin */
  }
  if (!sameSite) return json(403, { error: 'not allowed' });

  if (!servers.length) return json(501, { error: 'not configured' });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json(400, { error: 'bad request' });
  }
  const job = queryFor(body);
  if (!job) return json(400, { error: 'bad request' });

  const cache = typeof caches !== 'undefined' ? (caches as unknown as { default?: Cache }).default : undefined;
  const key = job.cache ? new Request(`https://osm-cache.invalid/${job.cache}`) : null;
  if (cache && key) {
    const hit = await cache.match(key).catch(() => undefined);
    if (hit) return new Response(hit.body, { headers: { 'content-type': 'application/json', 'x-osm-cache': 'hit' } });
  }

  const codes: number[] = [];
  for (const url of servers) {
    try {
      const r = await fetch(url, {
        method: 'POST',
        body: 'data=' + encodeURIComponent(job.q),
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'FPV Spot Finder (Cloudflare Pages)' },
        signal: AbortSignal.timeout(PER_PROVIDER_MS),
      });
      codes.push(r.status);
      if (!r.ok) continue; // busy, out of requests or a bad key: try the next provider
      const buf = await r.arrayBuffer();
      if (!looksLikeData(buf)) {
        codes[codes.length - 1] = 502; // a 200 with an error page: not data, try the next provider
        continue;
      }
      if (cache && key && !hasRemark(buf)) {
        const keep = new Response(buf.slice(0), {
          headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${job.ttl}` },
        });
        const put = cache.put(key, keep).catch(() => {});
        if (waitUntil) waitUntil(put);
      }
      return new Response(buf, { headers: { 'content-type': 'application/json', 'x-osm-cache': 'miss' } });
    } catch {
      codes.push(504); // timed out or could not connect
    }
  }
  // Every provider refused the key or the address (wrong OVERPASS_URL): 501 tells the app to stop
  // asking the helper for this visit, instead of waiting on it for every tile.
  if (codes.every((c) => [400, 401, 403, 404].includes(c))) return json(501, { error: 'key or address refused', upstream: codes });
  // the app treats 503 as "busy": it waits, tries once more, then uses the public servers
  return json(503, { error: 'busy', upstream: codes });
}

export const onRequest = (ctx: Ctx) => handle(ctx);
