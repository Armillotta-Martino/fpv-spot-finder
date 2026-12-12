// Pilot settings. Kept in the browser for guests and moved to the account on first sign-in.
import type { StyleId } from '@fpv/scoring';
import { store } from './store';

export interface PilotSettings {
  style: StyleId;
  /** Airport keep-out, km. */
  airportKm: 5 | 8 | 9;
  /** How far from the map centre a scan reaches, km. */
  scanKm: 2 | 4 | 7 | 10;
  map: 'street' | 'satellite';
}

export const DEFAULTS: PilotSettings = { style: 'all', airportKm: 9, scanKm: 4, map: 'street' };
export const AIRPORT_KM = [5, 8, 9] as const;
export const SCAN_KM = [2, 4, 7, 10] as const;
const KEY = 'fpv2.settings';

export function cleanSettings(x: unknown): PilotSettings {
  const o = (x && typeof x === 'object' ? x : {}) as Partial<PilotSettings>;
  return {
    style: ['all', 'freestyle', 'cinematic', 'mountain', 'whoop'].includes(o.style as string) ? (o.style as StyleId) : DEFAULTS.style,
    airportKm: AIRPORT_KM.includes(o.airportKm as 9) ? (o.airportKm as 9) : DEFAULTS.airportKm,
    scanKm: SCAN_KM.includes(o.scanKm as 4) ? (o.scanKm as 4) : DEFAULTS.scanKm,
    map: o.map === 'satellite' ? 'satellite' : 'street',
  };
}

export const loadSettings = () => cleanSettings(store.get(KEY, DEFAULTS));
export const saveSettings = (s: PilotSettings) => store.set(KEY, s);
