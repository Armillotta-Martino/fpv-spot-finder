// The /api/osm Pages Function: it must only build the app's own queries, only answer this site,
// fall back to the second provider, and never cache a failed answer. No network: fetch is faked.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { handle, queryFor, type Env } from '../../functions/api/osm.ts';
import { buildTileQuery, buildHazardQuery } from '../../packages/scoring/src/query.ts';
import { tileBox, MAX_TX, MAX_TY } from '../../packages/scoring/src/tiles.ts';

const SITE = 'https://fpv-spot-finder-2jb.pages.dev';
const env: Env = { OVERPASS_URL: 'https://one.example/KEY1/interpreter', OVERPASS_URL_2: 'https://two.example/interpreter?key=K2' };

function req(body: unknown, origin: string | null = SITE, method = 'POST') {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (origin) headers.origin = origin;
  return new Request(SITE + '/api/osm', { method, headers, body: method === 'POST' ? JSON.stringify(body) : undefined });
}

/** A fake cache like Cloudflare's caches.default. */
function fakeCache() {
  const store = new Map<string, Response>();
  return {
    store,
    match: async (k: Request) => store.get(k.url)?.clone(),
    put: async (k: Request, r: Response) => void store.set(k.url, r),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('queryFor', () => {
  it('builds the tile and hazard queries itself', () => {
    expect(queryFor({ kind: 'tile', tx: 2783, ty: 978 })?.q).toBe(buildTileQuery(tileBox({ tx: 2783, ty: 978 })));
    expect(queryFor({ kind: 'hazard', tx: 2783, ty: 978 })?.q).toBe(buildHazardQuery(tileBox({ tx: 2783, ty: 978 })));
  });

  it('refuses anything the app does not ask', () => {
    for (const bad of [
      null, 'x', {}, { kind: 'raw', q: 'node(1,2,3,4);out;' }, { kind: 'tile', tx: -1, ty: 1 }, { kind: 'tile', tx: MAX_TX + 1, ty: 1 },
      { kind: 'tile', tx: 1, ty: MAX_TY + 1 }, { kind: 'tile', tx: 1.5, ty: 1 }, { kind: 'tile', tx: '1', ty: 1 },
      { kind: 'detail', targets: [] }, { kind: 'detail', targets: Array(11).fill({ lat: 1, lon: 1, area: 1 }) },
      { kind: 'detail', targets: [{ lat: 91, lon: 1, area: 1 }] }, { kind: 'detail', targets: [{ lat: 1, lon: 1, area: -1 }] },
      { kind: 'detail', targets: [{ lat: 1, lon: 1 }] }, { kind: 'detail', targets: [null] },
    ]) expect(queryFor(bad), JSON.stringify(bad)).toBe(null);
  });

  it('accepts up to 10 detail targets and never caches them', () => {
    const job = queryFor({ kind: 'detail', targets: Array(10).fill({ lat: 7.85, lon: 98.35, area: 5000 }) });
    expect(job?.q).toContain('way["building"](around:');
    expect(job?.cache).toBe(null);
  });
});

describe('handle', () => {
  const tile = { kind: 'tile', tx: 2783, ty: 978 };

  it('answers only POST from this site', async () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    expect((await handle({ request: req(tile, 'https://evil.example'), env })).status).toBe(403);
    expect((await handle({ request: req(tile, null), env })).status).toBe(403);
    expect((await handle({ request: req(tile, SITE, 'PUT'), env })).status).toBe(405);
    expect(f).not.toHaveBeenCalled();
  });

  it('says "not configured" without a key, so the app uses the public servers', async () => {
    expect((await handle({ request: req(tile), env: {} })).status).toBe(501);
    expect((await handle({ request: req(tile), env: { OVERPASS_URL: 'http://plain.example' } })).status).toBe(501);
  });

  it('refuses a bad request before spending a query', async () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    expect((await handle({ request: req({ kind: 'raw', q: 'x' }), env })).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });

  it('sends the query with the key URL, and tries the second provider when the first is busy', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push(url);
      expect(String(init.body)).toBe('data=' + encodeURIComponent(buildTileQuery(tileBox({ tx: 2783, ty: 978 }))));
      return url.includes('one') ? new Response('busy', { status: 429 }) : new Response('{"elements":[]}');
    });
    const r = await handle({ request: req(tile), env });
    expect(r.status).toBe(200);
    expect(await r.text()).toBe('{"elements":[]}');
    expect(calls).toEqual([env.OVERPASS_URL, env.OVERPASS_URL_2]);
  });

  it('gives 503 when every provider fails', async () => {
    vi.stubGlobal('fetch', async () => new Response('nope', { status: 503 }));
    const r = await handle({ request: req(tile), env });
    expect(r.status).toBe(503);
    expect(await r.json()).toMatchObject({ error: 'busy', upstream: [503, 503] });
  });

  it('says the key was refused when every provider refuses it, so the app stops waiting on it', async () => {
    vi.stubGlobal('fetch', async (url: string) => new Response('no', { status: url.includes('one') ? 401 : 403 }));
    const r = await handle({ request: req(tile), env });
    expect(r.status).toBe(501);
    expect(await r.json()).toMatchObject({ upstream: [401, 403] });
  });

  it('skips a provider that answers 200 with an error page, and never caches it', async () => {
    const cache = fakeCache();
    vi.stubGlobal('caches', { default: cache });
    vi.stubGlobal('fetch', async (url: string) =>
      url.includes('one') ? new Response('<html>Error: runtime error</html>') : new Response('{"elements":[{"type":"node","id":7}]}'));
    const r = await handle({ request: req(tile), env });
    expect(await r.text()).toContain('"id":7');
    expect(cache.store.size).toBe(1);
    vi.stubGlobal('fetch', async () => new Response('{"error":"quota"}'));
    expect((await handle({ request: req({ kind: 'tile', tx: 1, ty: 1 }), env })).status).toBe(503);
    expect(cache.store.size).toBe(1);
  });

  it('a GET says whether a key is set, and never shows it', async () => {
    const yes = await handle({ request: req(null, null, 'GET'), env });
    const text = await yes.text();
    expect(JSON.parse(text)).toEqual({ ready: true, providers: 2 });
    expect(text).not.toContain('KEY1');
    expect(await (await handle({ request: req(null, null, 'GET'), env: {} })).json()).toEqual({ ready: false, providers: 0 });
  });

  it('keeps a good tile answer in the cache and serves it next time without a query', async () => {
    const cache = fakeCache();
    vi.stubGlobal('caches', { default: cache });
    const f = vi.fn(async () => new Response('{"elements":[{"type":"node","id":1}]}'));
    vi.stubGlobal('fetch', f);
    expect((await handle({ request: req(tile), env })).headers.get('x-osm-cache')).toBe('miss');
    const again = await handle({ request: req(tile), env });
    expect(again.headers.get('x-osm-cache')).toBe('hit');
    expect(await again.text()).toContain('"id":1');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('never caches an answer that ended in a timeout remark, nor detail answers', async () => {
    const cache = fakeCache();
    vi.stubGlobal('caches', { default: cache });
    vi.stubGlobal('fetch', async () => new Response('{"elements":[],"remark":"runtime error: Query timed out"}'));
    await handle({ request: req(tile), env });
    await handle({ request: req({ kind: 'detail', targets: [{ lat: 7.85, lon: 98.35, area: 5000 }] }), env });
    expect(cache.store.size).toBe(0);
  });
});
