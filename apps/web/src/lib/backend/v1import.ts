// Reads v1's "Export JSON" file (the fpv.mine array v1 kept in localStorage) into saved spots and
// flights. v1 items look like:
//   { id, name, notes, rating, lat, lon, added, type?, snap?: { kind, label, ... }, flights?: [{ id, d: "2026-05-01", r, n }] }
import type { SpotRef, V1Spot } from './types';

export const pinKey = (lat: number, lon: number) => `pin:${lat.toFixed(5)},${lon.toFixed(5)}`;

const KINDS = new Set(['bando', 'ruins', 'works', 'site', 'lot', 'open', 'quarry', 'beach', 'closed', 'rail', 'dam', 'view', 'water', 'cliff', 'peak', 'meadow', 'farm', 'grass', 'park', 'reserve']);

export function parseV1File(text: string): V1Spot[] {
  const arr = JSON.parse(text);
  if (!Array.isArray(arr)) throw new Error('not a list');
  const ok = arr.filter((m) => m && typeof m.lat === 'number' && typeof m.lon === 'number' && Math.abs(m.lat) <= 90 && Math.abs(m.lon) <= 180);
  if (!ok.length && arr.length) throw new Error('no spots');
  return ok;
}

export function importItems(items: V1Spot[]) {
  const saved: { spot: SpotRef; note: string }[] = [];
  const flights: { spot: SpotRef; flownOn: string }[] = [];
  const seen = new Set<string>();
  for (const m of items) {
    const kind = KINDS.has(String(m.type)) ? String(m.type) : KINDS.has(String(m.snap?.kind)) ? String(m.snap!.kind) : 'pin';
    const spot: SpotRef = { key: pinKey(m.lat, m.lon), lat: m.lat, lon: m.lon, name: String(m.name || 'Spot').slice(0, 80), kind };
    if (!seen.has(spot.key)) {
      seen.add(spot.key);
      saved.push({ spot, note: String(m.notes || '').slice(0, 500) });
    }
    for (const f of Array.isArray(m.flights) ? m.flights : []) {
      const d = String(f?.d || '').slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(d)) flights.push({ spot, flownOn: d });
    }
  }
  return { saved, flights };
}
