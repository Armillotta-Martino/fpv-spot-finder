// Getting OpenStreetMap data. First the site's own helper (/api/osm, a Cloudflare Pages Function
// that holds a hosted Overpass key), then the free volunteer servers as a fallback. One query at a
// time per browser, retries with growing waits, and a clear "busy" error at the end.
import { buildDetailQuery, buildHazardQuery, buildTileQuery, OVERPASS_SERVERS, tileBox, type DetailTarget, type OsmElement, type Tile } from '@fpv/scoring';
import { config } from '../config';

export class BusyError extends Error {
  busy = true;
}

/** What the app asks: a whole tile, a tile's no-fly hazards, or the details around a few spots. */
export type OsmAsk = { kind: 'tile' | 'hazard'; tile: Tile } | { kind: 'detail'; targets: DetailTarget[] };

type Fail = Error & { busy?: boolean; slow?: boolean; off?: boolean; timeout?: boolean };
const fail = (msg: string, f: Partial<Fail> = {}) => Object.assign(new Error(msg), f) as Fail;

/** A wait that ends early, with AbortError, when the scan is cancelled. */
const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((ok, no) => {
    if (signal?.aborted) return no(new DOMException('cancelled', 'AbortError'));
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      ok();
    }, ms);
    const stop = () => {
      clearTimeout(t);
      no(new DOMException('cancelled', 'AbortError'));
    };
    signal?.addEventListener('abort', stop, { once: true });
  });

export function queryOf(a: OsmAsk) {
  if (a.kind === 'detail') return buildDetailQuery(a.targets);
  return a.kind === 'tile' ? buildTileQuery(tileBox(a.tile)) : buildHazardQuery(tileBox(a.tile));
}

/** The helper gets the question, not the query: it builds the query itself. */
export function helperBody(a: OsmAsk) {
  if (a.kind === 'detail')
    return { kind: a.kind, targets: a.targets.map((t) => ({ lat: t.ll.lat, lon: t.ll.lon, area: Math.min(1e8, Math.max(0, t.area || 0)) })) };
  return { kind: a.kind, tx: a.tile.tx, ty: a.tile.ty };
}

async function once(url: string, init: { body: string; type: string }, ms: number, signal?: AbortSignal, helper = false) {
  if (signal?.aborted) throw new DOMException('cancelled', 'AbortError');
  const ac = new AbortController();
  const to = setTimeout(() => ac.abort(), ms);
  const stop = () => ac.abort();
  signal?.addEventListener('abort', stop);
  try {
    const r = await fetch(url, { method: 'POST', body: init.body, headers: { 'Content-Type': init.type }, signal: ac.signal });
    if (!r.ok)
      throw fail('HTTP ' + r.status, {
        busy: [429, 502, 503, 504].includes(r.status),
        slow: r.status === 429,
        off: [404, 405, 501].includes(r.status), // the helper is not there, has no key, or its key is refused
      });
    let j: { elements?: unknown; remark?: string };
    try {
      j = JSON.parse(await r.text()); // mirrors sometimes answer 200 with an HTML error page
    } catch {
      // the helper only ever answers JSON: anything else means it is not really there
      throw fail('not JSON', helper ? { off: true } : { busy: true });
    }
    // A "remark" about an error or a timeout means the answer is cut short: Overpass sends each
    // part as it finishes, so the airports and military areas asked for last may be missing.
    // Never keep such an answer, even with elements in it: a no-fly place could show as OK.
    if (!Array.isArray(j.elements) || (j.remark && /error|timed out/i.test(j.remark))) throw fail('server error', { busy: true });
    return j as { elements: OsmElement[] };
  } catch (e) {
    if (signal?.aborted) throw new DOMException('cancelled', 'AbortError');
    if ((e as Error).name === 'AbortError') throw fail('timed out', { busy: true, timeout: true });
    throw e;
  } finally {
    clearTimeout(to);
    signal?.removeEventListener('abort', stop);
  }
}

/** The end-to-end tests shorten the waits. */
export const timing = { base: config.e2e ? 50 : 6000 };

/** The helper is skipped for the rest of the visit once it says it is missing or its key is
 *  missing or refused, and for 10 minutes after it was busy twice in a row (its monthly requests
 *  may be used up), so pilots don't wait on it for every tile. */
let helperOff = !config.osmHelper;
let helperRestUntil = 0;

async function run(a: OsmAsk, signal?: AbortSignal) {
  let last: unknown;
  // 1. the site's own helper: a second try after a short wait if it was busy (not if it timed out)
  if (!helperOff && Date.now() >= helperRestUntil) {
    const init = { body: JSON.stringify(helperBody(a)), type: 'application/json' };
    for (let i = 0; i < 2; i++) {
      try {
        return await once(config.osmHelper, init, 120_000, signal, true);
      } catch (e) {
        if ((e as Error).name === 'AbortError') throw e;
        last = e;
        const err = e as Fail;
        if (err.off) helperOff = true;
        if (!err.busy || err.timeout) break;
        if (i === 1) helperRestUntil = Date.now() + 10 * 60_000;
        else await wait(timing.base * (err.slow ? 2 : 1), signal);
      }
    }
  }
  // 2. the free volunteer servers, each once
  const init = { body: 'data=' + encodeURIComponent(queryOf(a)), type: 'application/x-www-form-urlencoded' };
  for (let i = 0; i < OVERPASS_SERVERS.length; i++) {
    try {
      return await once(OVERPASS_SERVERS[i], init, 120_000, signal);
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      last = e;
      const err = e as Fail;
      if (!err.busy && !(e instanceof TypeError)) break; // a real error: no point retrying
      if (i < OVERPASS_SERVERS.length - 1) await wait(timing.base * (i + 1) * (err.slow ? 2 : 1), signal);
    }
  }
  throw new BusyError((last as Error)?.message || 'busy');
}

let queue: Promise<unknown> = Promise.resolve();
let waiting = 0;
/** Number of queries waiting their turn. */
export const queued = () => waiting;

export function overpass(a: OsmAsk, signal?: AbortSignal): Promise<{ elements: OsmElement[] }> {
  waiting++;
  const p = queue.then(() => {
    waiting--;
    if (signal?.aborted) throw new DOMException('cancelled', 'AbortError');
    return run(a, signal);
  });
  queue = p.catch(() => {});
  return p;
}
