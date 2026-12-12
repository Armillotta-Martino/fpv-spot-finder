// Picks the backend once. Supabase's client is loaded only when first needed, so it does not slow
// down the first view of the map.
import { config } from '../../config';
import type { Backend } from './types';

let p: Promise<Backend> | null = null;

export function getBackend(): Promise<Backend> {
  p ??=
    config.backend === 'mock'
      ? import('./mock').then((m): Backend => new m.MockBackend())
      : import('./supabase').then((m): Backend => new m.SupabaseBackend(config.supabaseUrl, config.supabaseKey));
  return p;
}
