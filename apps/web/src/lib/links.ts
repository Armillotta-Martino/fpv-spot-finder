// Links out of the app, and the app's own share links.
import type { SpotRef } from './backend/types';

export const directionsUrl = (lat: number, lon: number) =>
  `https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(6)},${lon.toFixed(6)}`;

/** Satellite photo of a spot (Esri World Imagery), half = metres from the centre to the top edge. */
export function satImageUrl(lat: number, lon: number, half: number, w = 640, h = 280) {
  const dy = half / 110540,
    dx = (half * (w / h)) / (111320 * Math.cos((lat * Math.PI) / 180));
  return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export?bbox=${(lon - dx).toFixed(6)},${(lat - dy).toFixed(6)},${(lon + dx).toFixed(6)},${(lat + dy).toFixed(6)}&bboxSR=4326&imageSR=3857&size=${w},${h}&format=jpg&f=image`;
}

export function shareUrl(spot: SpotRef) {
  const u = new URL(import.meta.env.BASE_URL || '/', location.origin);
  u.searchParams.set('spot', spot.key);
  u.searchParams.set('at', `${spot.lat.toFixed(5)},${spot.lon.toFixed(5)},16`);
  if (spot.name) u.searchParams.set('n', spot.name.slice(0, 60));
  return u.toString();
}

export interface UrlState {
  at?: { lat: number; lon: number; zoom: number };
  spot?: string;
  name?: string;
  meetup?: number;
}

export function readUrl(): UrlState {
  const q = new URLSearchParams(location.search);
  const out: UrlState = {};
  const at = q.get('at')?.split(',').map(Number);
  if (at && at.length >= 2 && at.every(Number.isFinite) && Math.abs(at[0]) <= 90 && Math.abs(at[1]) <= 180)
    out.at = { lat: at[0], lon: at[1], zoom: Math.min(19, Math.max(2, at[2] || 15)) };
  const spot = q.get('spot');
  if (spot && /^(osm:(node|way|relation)\d+|place:\d+|pin:-?\d+(\.\d+)?,-?\d+(\.\d+)?)$/.test(spot)) out.spot = spot;
  const n = q.get('n');
  if (n) out.name = n.slice(0, 80);
  const m = Number(q.get('meetup'));
  if (Number.isInteger(m) && m > 0) out.meetup = m;
  return out;
}

export function writeUrl(s: UrlState) {
  const u = new URL(location.href);
  for (const k of ['at', 'spot', 'n', 'meetup']) u.searchParams.delete(k);
  if (s.at) u.searchParams.set('at', `${s.at.lat.toFixed(5)},${s.at.lon.toFixed(5)},${s.at.zoom.toFixed(1)}`);
  if (s.spot) u.searchParams.set('spot', s.spot);
  if (s.name) u.searchParams.set('n', s.name);
  if (s.meetup) u.searchParams.set('meetup', String(s.meetup));
  history.replaceState(null, '', u.toString());
}

export async function shareLink(spot: SpotRef): Promise<'shared' | 'copied' | 'failed'> {
  const url = shareUrl(spot);
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      await navigator.share({ title: spot.name || 'FPV spot', url });
      return 'shared';
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') return 'shared';
  }
  try {
    await navigator.clipboard.writeText(url);
    return 'copied';
  } catch {
    return 'failed';
  }
}
