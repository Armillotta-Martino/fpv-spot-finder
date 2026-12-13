// Build-time settings. Everything here is public by design: it ends up in the website's code.
// The Supabase publishable key only allows what the database's security rules allow.
const env = import.meta.env;

export const config = {
  supabaseUrl: (env.VITE_SUPABASE_URL as string) || 'https://xwxcsehuypcuoypvbqzp.supabase.co',
  supabaseKey: (env.VITE_SUPABASE_KEY as string) || 'sb_publishable__j_OwMZpSjc_W8VASjY_JA_-YUAIXUW',
  /** "supabase" (default) or "mock": an in-browser stand-in used by the tests and for offline work. */
  backend: ((env.VITE_BACKEND as string) || (env.MODE === 'mock' ? 'mock' : 'supabase')) as 'supabase' | 'mock',
  sentryDsn: (env.VITE_SENTRY_DSN as string) || '',
  openaipKey: (env.VITE_OPENAIP_KEY as string) || '',
  /** Set by the end-to-end tests: no outside map tiles, no service worker. */
  e2e: env.VITE_E2E === '1',
  streetStyle: (env.VITE_STREET_STYLE as string) || 'https://tiles.openfreemap.org/styles/positron',
  satelliteTiles: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
  photon: 'https://photon.komoot.io/api/',
  /** The site's own OpenStreetMap helper (functions/api/osm.ts). Empty turns it off. */
  osmHelper: ((env.VITE_OSM_HELPER as string | undefined) ?? '/api/osm') as string,
  /** Shared scan cache rows older than this are scanned again. */
  cacheDays: 30,
};
