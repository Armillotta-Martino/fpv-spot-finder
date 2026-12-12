// Talking to the public Overpass servers politely: one query at a time per browser, retries with
// growing waits, the mirrors when the main server is busy, and a clear "busy" error at the end.
import { OVERPASS_SERVERS, type OsmElement } from '@fpv/scoring';
import { config } from '../config';

export class BusyError extends Error {
  busy = true;
}

const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

async function once(url: string, q: string, ms: number, signal?: AbortSignal) {
  const ac = new AbortController();
  const to = setTimeout(() => ac.abort(), ms);
  const stop = () => ac.abort();
  signal?.addEventListener('abort', stop);
  try {
    const r = await fetch(url, {
      method: 'POST',
      body: 'data=' + encodeURIComponent(q),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: ac.signal,
    });
    if (!r.ok) {
      const e = new Error('HTTP ' + r.status) as Error & { busy?: boolean; slow?: boolean };
      e.busy = [429, 502, 503, 504].includes(r.status);
      e.slow = r.status === 429;
      throw e;
    }
    const j = JSON.parse(await r.text()); // mirrors sometimes answer 200 with an HTML error page
    if (!Array.isArray(j.elements) || (j.remark && /error|timed out/i.test(j.remark) && !j.elements.length)) {
      const e = new Error('server error') as Error & { busy?: boolean };
      e.busy = true;
      throw e;
    }
    return j as { elements: OsmElement[] };
  } catch (e) {
    if (signal?.aborted) throw new DOMException('cancelled', 'AbortError');
    if ((e as Error).name === 'AbortError') {
      const t = new Error('timed out') as Error & { busy?: boolean };
      t.busy = true;
      throw t;
    }
    throw e;
  } finally {
    clearTimeout(to);
    signal?.removeEventListener('abort', stop);
  }
}

/** The end-to-end tests shorten the waits. */
export const timing = { base: config.e2e ? 50 : 6000 };

async function run(q: string, signal?: AbortSignal) {
  let last: unknown;
  // the main server twice with a growing wait, then each mirror once
  const plan = [OVERPASS_SERVERS[0], OVERPASS_SERVERS[0], ...OVERPASS_SERVERS.slice(1)];
  for (let i = 0; i < plan.length; i++) {
    try {
      return await once(plan[i], q, 120_000, signal);
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      last = e;
      const err = e as { busy?: boolean; slow?: boolean };
      if (!err.busy && !(e instanceof TypeError)) break; // a real error: no point retrying
      if (i < plan.length - 1) await wait(timing.base * (i + 1) * (err.slow ? 2 : 1));
    }
  }
  const busy = new BusyError((last as Error)?.message || 'busy');
  throw busy;
}

let queue: Promise<unknown> = Promise.resolve();
let waiting = 0;
/** Number of queries waiting their turn. */
export const queued = () => waiting;

export function overpass(q: string, signal?: AbortSignal): Promise<{ elements: OsmElement[] }> {
  waiting++;
  const p = queue.then(() => {
    waiting--;
    if (signal?.aborted) throw new DOMException('cancelled', 'AbortError');
    return run(q, signal);
  });
  queue = p.catch(() => {});
  return p;
}
