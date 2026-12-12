// Reading what a pilot types or pastes into the search box.

export const okLL = (lat: number, lon: number) =>
  Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);

/** "7.85, 98.33" or "7.85 98.33" → [lat, lon]. */
export function parseLatLon(q: string): [number, number] | null {
  const m = q.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (!m) return null;
  const lat = +m[1],
    lon = +m[2];
  return okLL(lat, lon) ? [lat, lon] : null;
}

/** Coordinates inside a pasted map link (Google Maps, a shared spot, other map sites). */
export function linkLatLon(u: string): [number, number] | null {
  try {
    u = decodeURIComponent(u);
  } catch {
    /* keep it as it is */
  }
  const n = '(-?\\d{1,3}\\.\\d+)';
  const m =
    u.match(new RegExp(`!3d${n}!4d${n}`)) ||
    u.match(new RegExp(`[?&#](?:latlon|query|q|ll|spot|destination|daddr|center|viewpoint|at)=(?:loc:)?${n},\\s*\\+?${n}`, 'i')) ||
    u.match(new RegExp(`@${n},${n}`)) ||
    u.match(new RegExp(`/${n},\\s*\\+?${n}`));
  return m && okLL(+m[1], +m[2]) ? [+m[1], +m[2]] : null;
}

/** Short Google links (maps.app.goo.gl) hide the position until opened. */
export const isShortMapLink = (u: string) => /goo\.gl|maps\.app\.goo/i.test(u);
