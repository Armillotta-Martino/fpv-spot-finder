// Error reports (Sentry) and the offline shell (service worker). Both start after the map is up,
// so they never slow down the first view. Sentry loads only when the build has a DSN.
import { config } from '../config';

export function startMonitoring() {
  if (!config.sentryDsn || config.e2e) return;
  void import('@sentry/browser').then((Sentry) => {
    Sentry.init({
      dsn: config.sentryDsn,
      release: `fpv-spot-finder@${__APP_VERSION__}`,
      environment: location.hostname.endsWith('.pages.dev') && location.hostname.split('.').length > 3 ? 'preview' : 'production',
      // no user details, cookies, headers, query strings or request bodies
      dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false },
      sampleRate: 1,
      tracesSampleRate: 0,
      // the free plan has 5,000 errors a month: drop the noise that is not ours to fix
      ignoreErrors: ['ResizeObserver loop', 'AbortError', 'Load failed', 'Failed to fetch', 'NetworkError'],
      denyUrls: [/extensions\//i, /^chrome:\/\//i, /^moz-extension:/i, /^safari-web-extension:/i],
      beforeSend(event) {
        // the address can hold a spot name a pilot typed; keep only the path
        if (event.request?.url) event.request.url = event.request.url.split('?')[0];
        return event;
      },
    });
  });
}

export function startOffline() {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD || config.e2e) return;
  navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js?v=${__BUILD_ID__}`).catch(() => {});
}
