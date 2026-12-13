// The app's OpenStreetMap client: never keep an answer cut short by a timeout, fall back from the
// helper to the volunteer servers, and stop asking a helper that has no key. Fetch is faked.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const tile = { kind: 'tile' as const, tile: { tx: 2783, ty: 978 } };
const DATA = '{"elements":[{"type":"node","id":1,"lat":7.85,"lon":98.35,"tags":{"leisure":"park"}}]}';
const CUT = '{"elements":[{"type":"node","id":1,"lat":7.85,"lon":98.35}],"remark":"runtime error: Query timed out in \\"query\\" at line 12 after 120 seconds."}';

async function load() {
  vi.resetModules(); // a fresh client each time: the helper's on/off state is per page load
  const m = await import('./overpass');
  m.timing.base = 0;
  return m;
}

beforeEach(() => vi.useRealTimers());
afterEach(() => vi.unstubAllGlobals());

describe('overpass client', () => {
  it('never keeps an answer that was cut short by a timeout, even with elements in it', async () => {
    const { overpass, BusyError } = await load();
    vi.stubGlobal('fetch', async () => new Response(CUT));
    await expect(overpass(tile)).rejects.toBeInstanceOf(BusyError);
  });

  it('asks the helper first with the question only, not a query', async () => {
    const { overpass } = await load();
    const calls: { url: string; body: string }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, body: String(init.body) });
      return new Response(DATA);
    });
    expect((await overpass(tile)).elements).toHaveLength(1);
    expect(calls).toEqual([{ url: '/api/osm', body: JSON.stringify({ kind: 'tile', tx: 2783, ty: 978 }) }]);
  });

  it('stops asking a helper with no key, and uses the volunteer servers', async () => {
    const { overpass } = await load();
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(url);
      return url === '/api/osm' ? new Response('{"error":"not configured"}', { status: 501 }) : new Response(DATA);
    });
    await overpass(tile);
    await overpass(tile);
    expect(urls.filter((u) => u === '/api/osm')).toHaveLength(1);
    expect(urls.filter((u) => u.includes('interpreter'))).toHaveLength(2);
    expect(urls.some((u) => u.includes('overpass-api.de'))).toBe(false);
  });

  it('rests a helper that was busy twice, then uses the volunteer servers', async () => {
    const { overpass } = await load();
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(url);
      return url === '/api/osm' ? new Response('{"error":"busy"}', { status: 503 }) : new Response(DATA);
    });
    await overpass(tile);
    await overpass(tile);
    expect(urls.filter((u) => u === '/api/osm')).toHaveLength(2); // two tries on the first tile, none on the second
  });

  it('a cancelled scan stops at once, without asking anything', async () => {
    const { overpass } = await load();
    const f = vi.fn(async () => new Response(DATA));
    vi.stubGlobal('fetch', f);
    const ac = new AbortController();
    ac.abort();
    await expect(overpass(tile, ac.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(f).not.toHaveBeenCalled();
  });
});
