import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  boxCentre, inBox, isShortMapLink, KIND_SHORT, linkLatLon, parseLatLon, pointSpot, safetyAt, STYLE_IDS, tileBox, type Kind,
} from '@fpv/scoring';
import { config } from './config';
import { t } from './strings';
import { Engine } from './lib/engine';
import { getBackend } from './lib/backend';
import { BackendError, type Flight, type Meetup, type Place, type SavedSpot, type SpotRef, type User } from './lib/backend/types';
import { pinKey } from './lib/backend/v1import';
import { readUrl, writeUrl } from './lib/links';
import { cleanSettings, loadSettings, saveSettings, type PilotSettings } from './lib/settings';
import { store } from './lib/store';
import type { MapApi, MapItem } from './map/MapView';

// The map library is most of the code: load it in its own file, in parallel with the first screen.
const MapView = lazy(() => import('./map/MapView').then((m) => ({ default: m.MapView })));
import { AppCtx, type Ctx, type Pending } from './ui/context';
import { Icon } from './ui/Icon';
import { Sheet, isDesktop, type Snap } from './ui/Sheet';
import { SpotCard, type CardData } from './ui/SpotCard';
import { Profile } from './ui/Profile';
import { SignInPrompt } from './ui/SignInPrompt';
import { MySpots } from './ui/MySpots';
import { ShareSpotForm } from './ui/ShareSpot';
import { Moderation } from './ui/Moderation';
import { MeetupForm, MeetupList, MeetupView } from './ui/Meetups';
import { fmtDay, today } from './ui/time';

type SheetState =
  | { kind: 'spot'; key: string; auto?: Pending['action'] }
  | { kind: 'profile' }
  | { kind: 'signin'; pending: Pending }
  | { kind: 'myspots' }
  | { kind: 'share'; spot: SpotRef }
  | { kind: 'meetups' }
  | { kind: 'meetup'; id: number }
  | { kind: 'newMeetup'; spot: SpotRef }
  | { kind: 'moderation' };

const PENDING = 'sf.pending';
const VIEW = 'sf.view';
const toEngine = (s: PilotSettings) => ({ style: s.style, airportKeepOut: s.airportKm * 1000 });

export function App() {
  const url = useMemo(readUrl, []);
  const [settings, setSettings] = useState<PilotSettings>(loadSettings);
  const [user, setUser] = useState<User | null>(null);
  const engine = useMemo(() => new Engine(toEngine(loadSettings())), []);
  const view = useSyncExternalStore(
    (f) => engine.subscribe(f),
    () => engine.view,
  );
  const mapApi = useRef<MapApi>(null);
  const [mapReady, setMapReady] = useState(false);
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const sheetNow = useRef<SheetState | null>(null);
  sheetNow.current = sheet;
  const [snap, setSnap] = useState<Snap>('peek');
  const [peek, setPeek] = useState(340);
  const cover = useRef({ bottom: 0, left: 0 });
  const [places, setPlaces] = useState<Place[]>([]);
  const [extraPlace, setExtraPlace] = useState<Place | null>(null);
  const [saved, setSaved] = useState<SavedSpot[]>([]);
  const [flights, setFlights] = useState<Flight[]>([]);
  const [meetups, setMeetups] = useState<Meetup[]>([]);
  const [pin, setPin] = useState<{ lat: number; lon: number; name?: string } | null>(null);
  const [toastMsg, setToastMsg] = useState('');
  const [hazInfo, setHazInfo] = useState<{ name: string; note: string } | null>(null);
  const [welcome, setWelcome] = useState(() => !store.get('sf.welcomed', false) && !url.spot);
  const [satellite, setSatellite] = useState(settings.map === 'satellite');
  const [query, setQuery] = useState('');
  const [searchMsg, setSearchMsg] = useState<{ text: string; error: boolean } | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [checking, setChecking] = useState<{ key: string; state: 'busy' | 'failed' } | null>(null);
  const [confirmState, setConfirmState] = useState<{ text: string; yes: string; done(v: boolean): void } | null>(null);
  const [dataTick, setDataTick] = useState(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // ---------- small helpers ----------
  const toast = useCallback((msg: string) => {
    setToastMsg(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(''), 3500);
  }, []);
  const errorText = useCallback((e: unknown) => {
    const c = e instanceof BackendError ? e.code : (e as { code?: string })?.code;
    return c === 'not_ready' ? t.notReady : c === 'banned' ? t.bannedNote : c === 'rate' ? t.tooMany : c === 'full' ? t.full : !navigator.onLine ? t.offline : t.error;
  }, []);
  const confirm = useCallback((text: string, yes: string) => new Promise<boolean>((done) => setConfirmState({ text, yes, done })), []);
  const open = useCallback((s: SheetState, sn: Snap = 'peek') => {
    setSheet(s);
    setSnap(isDesktop() ? 'full' : sn);
    setHazInfo(null);
  }, []);
  const close = useCallback(() => {
    setSheet(null);
    const c = mapApi.current?.centre();
    writeUrl(c ? { at: { ...c, zoom: mapApi.current!.zoom() } } : {});
  }, []);

  const startSignIn = useCallback(async (pending: Pending) => {
    setSigningIn(true);
    try {
      sessionStorage.setItem(PENDING, JSON.stringify(pending));
      await (await getBackend()).signIn(location.href);
    } catch {
      setSigningIn(false);
      toast(t.signInFailed);
    }
  }, [toast]);

  const needUser = useCallback(
    (p: Pending, fn: () => void) => {
      if (user) return fn();
      open({ kind: 'signin', pending: p }, 'half');
    },
    [user, open],
  );

  const ctx: Ctx = useMemo(() => ({ user, settings, backend: getBackend, toast, needUser, confirm, errorText }), [user, settings, toast, needUser, confirm, errorText]);

  // ---------- engine wiring ----------
  useEffect(() => {
    engine.backend = async () => getBackend().catch(() => null);
    engine.canWrite = () => !!user && !user.banned;
  }, [engine, user]);
  useEffect(() => {
    engine.setSettings(toEngine(settings));
    saveSettings(settings);
  }, [engine, settings]);
  useEffect(() => {
    void engine.tidy();
  }, [engine]);

  // ---------- accounts ----------
  const refreshMine = useCallback(async (u: User | null) => {
    if (!u) {
      setSaved([]);
      setFlights([]);
      return;
    }
    try {
      const be = await getBackend();
      const [s, f] = await Promise.all([be.saved(), be.flights()]);
      setSaved(s);
      setFlights(f);
    } catch {
      /* not ready yet: the app still works for browsing */
    }
  }, []);

  useEffect(() => {
    let stop = () => {};
    let live = true;
    getBackend()
      .then(async (be) => {
        stop = be.onUserChange((u) => live && setUser(u));
        const u = await be.user().catch(() => null);
        if (!live) return;
        setUser(u);
      })
      .catch(() => {});
    return () => {
      live = false;
      stop();
    };
  }, []);

  // on sign-in: settings to the account (or from it), my spots, and finish what the guest started
  const handled = useRef<string | null>(null);
  useEffect(() => {
    void refreshMine(user);
    if (!user || handled.current === user.id) return;
    handled.current = user.id;
    (async () => {
      try {
        const be = await getBackend();
        const remote = await be.loadSettings();
        if (remote) setSettings(cleanSettings(remote));
        else await be.saveSettings(loadSettings());
      } catch {
        /* keep the browser's settings */
      }
      const raw = sessionStorage.getItem(PENDING);
      sessionStorage.removeItem(PENDING);
      setSigningIn(false);
      if (!raw) return;
      try {
        await finishPending(JSON.parse(raw) as Pending);
      } catch (e) {
        toast(errorText(e));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  async function finishPending(p: Pending) {
    const be = await getBackend();
    if (p.action === 'save' && p.spot) {
      await be.save(p.spot);
      await refreshMine(user);
      open({ kind: 'spot', key: p.spot.key });
      toast(t.saved);
    } else if (p.action === 'flew' && p.spot) {
      await be.addFlight(p.spot, today());
      await refreshMine(user);
      open({ kind: 'spot', key: p.spot.key });
      toast(t.flewHereDone(fmtDay(today())));
    } else if (p.action === 'share' && p.spot) open({ kind: 'share', spot: p.spot }, 'full');
    else if (p.action === 'meetup' && p.spot) open({ kind: 'newMeetup', spot: p.spot }, 'full');
    else if ((p.action === 'going' || p.action === 'comment') && p.extra?.meetup) {
      if (p.action === 'going') await be.setGoing(Number(p.extra.meetup), true).catch((e) => toast(errorText(e)));
      setDataTick((x) => x + 1);
      open({ kind: 'meetup', id: Number(p.extra.meetup) }, 'full');
    } else if (p.spot) open({ kind: 'spot', key: p.spot.key, auto: p.action }, 'full');
    else if (p.action === 'signin') open({ kind: 'profile' }, 'full');
  }

  useEffect(() => {
    if (!user) return;
    const id = setTimeout(() => getBackend().then((be) => be.saveSettings(settings)).catch(() => {}), 800);
    return () => clearTimeout(id);
  }, [settings, user]);

  // ---------- map data for the view ----------
  const loadForView = useCallback(async () => {
    const b = mapApi.current?.bounds();
    if (!b) return;
    void engine.showCached(b);
    try {
      const be = await getBackend();
      const [p, m] = await Promise.all([be.places(b).catch(() => []), be.meetups(b).catch(() => [])]);
      setPlaces(p);
      setMeetups(m);
    } catch {
      /* browsing works without the community parts */
    }
  }, [engine]);

  const moveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const onMove = useCallback(() => {
    clearTimeout(moveTimer.current);
    moveTimer.current = setTimeout(() => {
      const c = mapApi.current?.centre();
      if (!c) return;
      const z = mapApi.current!.zoom();
      store.set(VIEW, { ...c, zoom: z });
      const cur = new URLSearchParams(location.search);
      writeUrl({ at: { ...c, zoom: z }, spot: cur.get('spot') || undefined, name: cur.get('n') || undefined, meetup: Number(cur.get('meetup')) || undefined });
      void loadForView();
    }, 350);
  }, [loadForView]);

  useEffect(() => {
    if (mapReady) void loadForView();
  }, [mapReady, loadForView, dataTick, user]);

  // first view: link, then location (asked once), then the last area, then the world
  const initial = useMemo(() => url.at || store.get<{ lat: number; lon: number; zoom: number } | null>(VIEW, null) || { lat: 20, lon: 10, zoom: 2 }, [url]);
  useEffect(() => {
    if (!mapReady || url.at || config.e2e) return;
    const asked = store.get('sf.geoAsked', false);
    const go = () =>
      navigator.geolocation?.getCurrentPosition(
        (p) => mapApi.current?.flyTo(p.coords.latitude, p.coords.longitude, 13),
        () => {},
        { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 },
      );
    if (!asked) {
      store.set('sf.geoAsked', true);
      go();
    } else
      navigator.permissions
        ?.query({ name: 'geolocation' as PermissionName })
        .then((r) => r.state === 'granted' && go())
        .catch(() => {});
  }, [mapReady, url.at]);

  // a shared link opens its spot (or meetup), unless something is already open: the map loads
  // after the rest, and by then the pilot may have opened another panel
  useEffect(() => {
    if (!mapReady) return;
    if (url.spot?.startsWith('pin:')) {
      const [lat, lon] = url.spot.slice(4).split(',').map(Number);
      setPin({ lat, lon, name: url.name });
    }
    if (sheetNow.current) return;
    if (url.spot) {
      open({ kind: 'spot', key: url.spot });
    } else if (url.meetup) open({ kind: 'meetup', id: url.meetup }, 'full');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapReady]);

  // ---------- what the card shows ----------
  const areaBox = useMemo(() => {
    if (!view.tiles.length) return null;
    const bs = view.tiles.map((k) => {
      const [tx, ty] = k.split(':').slice(1).map(Number);
      return tileBox({ tx, ty });
    });
    return { s: Math.min(...bs.map((b) => b.s)), w: Math.min(...bs.map((b) => b.w)), n: Math.max(...bs.map((b) => b.n)), e: Math.max(...bs.map((b) => b.e)) };
  }, [view.tiles]);

  const safetyFor = useCallback(
    (lat: number, lon: number, key: string, name: string) => {
      if (!view.area || !areaBox || !inBox(areaBox, lat, lon)) return null;
      return safetyAt(pointSpot(view.area, { id: key, src: 'pin', name, lat, lon }), view.area.H, toEngine(settings));
    },
    [view.area, areaBox, settings],
  );

  const sheetKey = sheet?.kind === 'spot' ? sheet.key : null;
  useEffect(() => {
    if (!sheetKey?.startsWith('place:')) return setExtraPlace(null);
    const id = Number(sheetKey.slice(6));
    if (places.some((p) => p.id === id)) return;
    getBackend()
      .then((be) => be.place(id))
      .then((p) => setExtraPlace(p))
      .catch(() => {});
  }, [sheetKey, places]);

  const card: CardData | null = useMemo(() => {
    if (!sheetKey) return null;
    const savedOne = saved.find((s) => s.spotKey === sheetKey);
    if (sheetKey.startsWith('osm:')) {
      const id = sheetKey.slice(4);
      const spot = engine.spot(id);
      const scored = view.scored.get(id);
      if (spot && scored) {
        const title = spot.name || KIND_SHORT[spot.kind];
        return {
          ref: { key: sheetKey, lat: spot.ll.lat, lon: spot.ll.lon, name: title, kind: spot.kind }, source: 'osm', title, typeText: spot.label, scored, spot,
          checking: checking?.key === sheetKey && checking.state === 'busy', checkFailed: checking?.key === sheetKey && checking.state === 'failed',
        };
      }
      const fallback = savedOne ? { lat: savedOne.lat, lon: savedOne.lon, name: savedOne.name } : url.spot === sheetKey && url.at ? { lat: url.at.lat, lon: url.at.lon, name: url.name || t.sharedLink } : null;
      if (!fallback) return null;
      return { ref: { key: sheetKey, ...fallback, kind: savedOne?.kind || 'pin' }, source: 'saved', title: fallback.name, typeText: t.sharedLink, safety: safetyFor(fallback.lat, fallback.lon, sheetKey, fallback.name) };
    }
    if (sheetKey.startsWith('place:')) {
      const id = Number(sheetKey.slice(6));
      const p = places.find((x) => x.id === id) || (extraPlace?.id === id ? extraPlace : null);
      if (!p) return null;
      return {
        ref: { key: sheetKey, lat: p.lat, lon: p.lon, name: p.name, kind: p.kind }, source: 'community', title: p.name,
        typeText: `${t.kinds[p.kind] || p.kind} · ${t.communitySpot}`, place: p, safety: safetyFor(p.lat, p.lon, sheetKey, p.name),
      };
    }
    const [lat, lon] = sheetKey.slice(4).split(',').map(Number);
    const name = savedOne?.name || (pin && pinKey(pin.lat, pin.lon) === sheetKey ? pin.name : '') || t.pinHere;
    return {
      ref: { key: sheetKey, lat, lon, name, kind: (savedOne?.kind as Kind) || 'pin' }, source: savedOne ? 'saved' : 'pin', title: name,
      typeText: savedOne ? `${KIND_SHORT[savedOne.kind as Kind] || t.pinHere} · ${t.saved}` : `${lat.toFixed(5)}, ${lon.toFixed(5)}`,
      safety: safetyFor(lat, lon, sheetKey, name),
    };
  }, [sheetKey, view, engine, places, extraPlace, saved, pin, url, safetyFor, checking]);

  // check buildings, fences and terrain when a scanned spot opens
  useEffect(() => {
    if (!sheetKey?.startsWith('osm:')) return;
    const id = sheetKey.slice(4);
    if (engine.isChecked(id) || !engine.spot(id)) return;
    setChecking({ key: sheetKey, state: 'busy' });
    engine.checkSpot(id).then((ok) => setChecking(ok ? null : { key: sheetKey, state: 'failed' }));
  }, [sheetKey, engine, view.area]);

  // keep the spot visible above the sheet
  const revealed = useRef<string | null>(null);
  const onCover = useCallback((c: { bottom: number; left: number }) => {
    cover.current = c;
  }, []);
  useEffect(() => {
    if (!card || snap === 'full' && !isDesktop()) return;
    // again when the sheet's height settles (the short card measures itself after the first paint)
    const sig = card.ref.key + snap + Math.round(cover.current.bottom / 16);
    if (revealed.current === sig) return;
    revealed.current = sig;
    const top = (document.querySelector('header.top')?.getBoundingClientRect().bottom ?? 60) + 8;
    const id = requestAnimationFrame(() => mapApi.current?.reveal(card.ref.lat, card.ref.lon, { ...cover.current, top: isDesktop() ? 70 : top }));
    const c = mapApi.current?.centre();
    if (c) writeUrl({ at: { lat: card.ref.lat, lon: card.ref.lon, zoom: Math.max(mapApi.current!.zoom(), 14) }, spot: card.ref.key, name: card.source === 'pin' ? card.title : undefined });
    return () => cancelAnimationFrame(id);
  }, [card, snap, peek]);
  useEffect(() => {
    if (!sheetKey) revealed.current = null;
  }, [sheetKey]);
  // an open meetup is in the address, so a shared link (or the return from sign-in) opens it
  const meetupId = sheet?.kind === 'meetup' ? sheet.id : null;
  useEffect(() => {
    if (meetupId == null) return;
    const c = mapApi.current?.centre();
    writeUrl({ at: c ? { ...c, zoom: mapApi.current!.zoom() } : undefined, meetup: meetupId });
  }, [meetupId]);

  // ---------- markers ----------
  const items: MapItem[] = useMemo(() => {
    const out: MapItem[] = [];
    const seen = new Set<string>();
    if (view.area)
      for (const s of view.area.spots) {
        const sc = view.scored.get(s.id);
        if (!sc) continue;
        const key = 'osm:' + s.id;
        seen.add(key);
        out.push({ key, type: 'scored', lat: s.ll.lat, lon: s.ll.lon, label: s.name || KIND_SHORT[s.kind], score: sc.score, restricted: sc.restricted });
      }
    for (const p of places) {
      const key = 'place:' + p.id;
      seen.add(key);
      out.push({ key, type: 'community', lat: p.lat, lon: p.lon, label: p.name });
    }
    for (const s of saved)
      if (!seen.has(s.spotKey)) {
        seen.add(s.spotKey);
        out.push({ key: s.spotKey, type: 'saved', lat: s.lat, lon: s.lon, label: s.name });
      }
    for (const m of meetups)
      if (m.status !== 'hidden') out.push({ key: 'meetup:' + m.id, type: 'meetup', lat: m.lat, lon: m.lon, label: `${t.meetupTitle}: ${m.spotName}` });
    if (pin) {
      const key = pinKey(pin.lat, pin.lon);
      if (!seen.has(key)) out.push({ key, type: 'pin', lat: pin.lat, lon: pin.lon, label: pin.name || t.pinHere });
    }
    return out;
  }, [view, places, saved, meetups, pin]);

  const onSelect = useCallback(
    (key: string) => {
      if (key.startsWith('meetup:')) return open({ kind: 'meetup', id: Number(key.slice(7)) }, 'half');
      open({ kind: 'spot', key });
    },
    [open],
  );
  const onPin = useCallback(
    (lat: number, lon: number) => {
      setPin({ lat, lon });
      open({ kind: 'spot', key: pinKey(lat, lon) });
    },
    [open],
  );

  // ---------- actions ----------
  const scan = () => {
    const b = mapApi.current?.bounds(),
      c = mapApi.current?.centre();
    if (!b || !c) return;
    setWelcome(false);
    store.set('sf.welcomed', true);
    void engine.scan(b, c, settings.scanKm);
  };

  const search = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (!q) return;
    setSearchMsg(null);
    const ll = parseLatLon(q) || (/^https?:\/\//i.test(q) ? linkLatLon(q) : null);
    if (ll) {
      setQuery('');
      mapApi.current?.flyTo(ll[0], ll[1], 16);
      onPin(ll[0], ll[1]);
      return;
    }
    if (/^https?:\/\//i.test(q)) return setSearchMsg({ text: isShortMapLink(q) ? t.searchShortLink : t.searchNoCoords, error: true });
    setSearchMsg({ text: t.searching, error: false });
    try {
      const r = await fetch(`${config.photon}?limit=1&q=${encodeURIComponent(q)}`);
      const j = await r.json();
      const f = j.features?.[0];
      if (!f) return setSearchMsg({ text: t.searchNone(q), error: true });
      const [lon, lat] = f.geometry.coordinates;
      const ext = f.properties?.extent as number[] | undefined;
      if (ext && ext.length === 4) mapApi.current?.fit([[ext[0], ext[3]], [ext[2], ext[1]]]);
      else mapApi.current?.flyTo(lat, lon, 14);
      setSearchMsg(null);
      (document.activeElement as HTMLElement)?.blur();
    } catch {
      setSearchMsg({ text: t.searchFailed, error: true });
    }
  };

  const locate = () =>
    navigator.geolocation?.getCurrentPosition(
      (p) => mapApi.current?.flyTo(p.coords.latitude, p.coords.longitude, 14),
      () => toast(t.locationDenied),
      { enableHighAccuracy: true, timeout: 15000 },
    );

  const isSaved = (key: string) => saved.some((s) => s.spotKey === key);
  const toggleSave = (spot: SpotRef) =>
    needUser({ action: 'save', spot }, async () => {
      try {
        const be = await getBackend();
        if (isSaved(spot.key)) await be.unsave(spot.key);
        else await be.save(spot);
        await refreshMine(user);
        toast(isSaved(spot.key) ? t.remove : t.saved);
      } catch (e) {
        toast(errorText(e));
      }
    });
  const flew = (spot: SpotRef) =>
    needUser({ action: 'flew', spot }, async () => {
      try {
        await (await getBackend()).addFlight(spot, today());
        await refreshMine(user);
        toast(t.flewHereDone(fmtDay(today())));
      } catch (e) {
        toast(errorText(e));
      }
    });

  const changeSettings = (s: PilotSettings) => {
    if (s.map !== settings.map) setSatellite(s.map === 'satellite');
    setSettings(s);
  };

  const signOut = async () => {
    await (await getBackend()).signOut();
    handled.current = null;
    setUser(null);
    close();
  };
  const deleteAccount = async () => {
    if (!(await confirm(t.deleteAccountConfirm, t.deleteAccountYes))) return;
    try {
      await (await getBackend()).deleteAccount();
      setUser(null);
      close();
      toast(t.deleted);
    } catch (e) {
      toast(errorText(e));
    }
  };

  const flownOn = card ? flights.find((f) => f.spotKey === card.ref.key)?.flownOn || null : null;
  const st = view.status;

  // ---------- render ----------
  return (
    <AppCtx.Provider value={ctx}>
      <main className="app">
        <Suspense fallback={<div className="map" aria-hidden="true" />}>
        <MapView
          ref={mapApi}
          items={items}
          hazards={view.hazards}
          satellite={satellite}
          selected={sheetKey}
          initial={initial}
          onSelect={onSelect}
          onPin={onPin}
          onMove={onMove}
          onReady={() => setMapReady(true)}
          onHazard={(note, name) => !sheet && setHazInfo({ note, name })}
        />
        </Suspense>

        <header className="top">
          <div className="searchrow">
            <form className="search" role="search" onSubmit={search}>
              <label htmlFor="q" className="sr">{t.searchLabel}</label>
              <input id="q" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.searchPlaceholder} autoComplete="off" enterKeyHint="search" />
              <button type="submit" aria-label={t.searchGo}><Icon name="search" /></button>
            </form>
            {user ? (
              <button type="button" className="avatar" onClick={() => open({ kind: 'profile' }, 'full')} aria-label={t.profile} data-testid="avatar">
                {user.name.slice(0, 1).toUpperCase()}
              </button>
            ) : (
              <button type="button" className="signin" onClick={() => open({ kind: 'profile' }, 'full')} data-testid="signin-button">{t.signIn}</button>
            )}
          </div>
          <div className="scanpanel" data-testid="scan-panel">
            <label htmlFor="style" className="sr">{t.style}</label>
            <select id="style" value={settings.style} onChange={(e) => changeSettings({ ...settings, style: e.target.value as PilotSettings['style'] })}>
              {STYLE_IDS.map((s) => <option key={s} value={s}>{t.styles[s]}</option>)}
            </select>
            <button type="button" className="scanbtn" onClick={scan} disabled={st.busy}>{st.busy ? t.scanning : t.scan}</button>
          </div>
          {(searchMsg || st.message) && (
            <div className={'status' + ((searchMsg ? searchMsg.error : st.error) ? ' err' : '')} role="status" aria-live="polite" data-testid="status">
              {(st.busy && !searchMsg) && <span className="spinner" aria-hidden="true" />}
              {searchMsg ? searchMsg.text : st.message}
            </div>
          )}
        </header>

        <div className="mapbtns" style={{ bottom: `calc(var(--bottom) + ${sheet && !isDesktop() ? Math.min(cover.current.bottom || peek, window.innerHeight * 0.6) + 12 : 24}px)` }} hidden={!!sheet && !isDesktop() && snap !== 'peek'}>
          <button type="button" className="pillbtn" onClick={() => open({ kind: 'meetups' }, 'half')} title={t.meetups}>
            <Icon name="calendar" /> {t.upcoming}
          </button>
          <button type="button" className={'iconbtn' + (satellite ? ' on' : '')} onClick={() => setSatellite((x) => !x)} aria-pressed={satellite} aria-label={satellite ? t.streetMap : t.satellite} title={satellite ? t.streetMap : t.satellite}>
            <Icon name="satellite" />
          </button>
          <button type="button" className="iconbtn" onClick={locate} aria-label={t.locateMe} title={t.locateMe}>
            <Icon name="locate" />
          </button>
        </div>

        {welcome && !sheet && (
          <div className="welcome" role="note" data-testid="welcome">
            <h3>{t.welcomeTitle}</h3>
            <p>{t.welcomeBody}</p>
            <button type="button" className="btn primary" onClick={() => (setWelcome(false), store.set('sf.welcomed', true))}>{t.welcomeOk}</button>
          </div>
        )}
        {hazInfo && !sheet && (
          <div className="hazinfo" role="note">
            <strong>{hazInfo.name}</strong>
            <div>{hazInfo.note}</div>
            <button type="button" className="iconbtn closex" style={{ boxShadow: 'none' }} onClick={() => setHazInfo(null)} aria-label={t.close}><Icon name="close" /></button>
          </div>
        )}

        {sheet && (sheet.kind !== 'spot' || card) && (
          <Sheet
            label={sheet.kind === 'spot' ? card!.title : sheet.kind}
            snap={snap}
            peek={sheet.kind === 'spot' ? peek : 420}
            onSnap={setSnap}
            onClose={close}
            onCover={onCover}
          >
            {sheet.kind === 'spot' && card && (
              <SpotCard
                key={card.ref.key}
                card={card}
                expanded={snap !== 'peek' || isDesktop()}
                saved={isSaved(card.ref.key)}
                flownOn={flownOn}
                refreshKey={dataTick}
                autoAction={sheet.auto}
                onPeek={setPeek}
                onExpand={() => setSnap('half')}
                onToggleSave={() => toggleSave(card.ref)}
                onFlew={() => flew(card.ref)}
                onPlanMeetup={() => needUser({ action: 'meetup', spot: card.ref }, () => open({ kind: 'newMeetup', spot: card.ref }, 'full'))}
                onOpenMeetup={(id) => open({ kind: 'meetup', id }, 'full')}
                onShareHere={() => needUser({ action: 'share', spot: card.ref }, () => open({ kind: 'share', spot: card.ref }, 'full'))}
              />
            )}
            {sheet.kind === 'profile' && (
              <Profile
                onSettings={changeSettings}
                onSignIn={() => startSignIn({ action: 'signin' })}
                onSignOut={signOut}
                onDelete={deleteAccount}
                onOpen={(v) => open({ kind: v }, 'full')}
                signingIn={signingIn}
              />
            )}
            {sheet.kind === 'signin' && <SignInPrompt busy={signingIn} onSignIn={() => startSignIn(sheet.pending)} onCancel={close} />}
            {sheet.kind === 'myspots' && (
              <MySpots
                saved={saved}
                flights={flights}
                onChanged={() => refreshMine(user)}
                onOpen={(s) => {
                  mapApi.current?.flyTo(s.lat, s.lon, 16);
                  if (s.spotKey.startsWith('pin:')) setPin({ lat: s.lat, lon: s.lon, name: s.name });
                  open({ kind: 'spot', key: s.spotKey });
                }}
              />
            )}
            {sheet.kind === 'share' && (
              <ShareSpotForm
                spot={sheet.spot}
                onDone={(p) => {
                  setPin(null);
                  setPlaces((ps) => [...ps, p]);
                  setDataTick((x) => x + 1);
                  open({ kind: 'spot', key: 'place:' + p.id });
                  toast(t.shareDone);
                }}
                onCancel={close}
              />
            )}
            {sheet.kind === 'moderation' && <Moderation onOpen={(lat, lon) => mapApi.current?.flyTo(lat, lon, 16)} onChanged={() => setDataTick((x) => x + 1)} />}
            {sheet.kind === 'meetups' && (
              <MeetupList
                box={mapApi.current?.bounds() || null}
                centre={mapApi.current?.centre() || (areaBox ? boxCentre(areaBox) : null)}
                onOpen={(m) => {
                  mapApi.current?.flyTo(m.lat, m.lon, 15);
                  open({ kind: 'meetup', id: m.id }, 'half');
                }}
              />
            )}
            {sheet.kind === 'meetup' && (
              <MeetupView
                id={sheet.id}
                refreshKey={dataTick}
                onSpot={(m) => {
                  if (m.spotKey.startsWith('pin:')) setPin({ lat: m.lat, lon: m.lon, name: m.spotName });
                  mapApi.current?.flyTo(m.lat, m.lon, 16);
                  open({ kind: 'spot', key: m.spotKey });
                }}
                onChanged={() => setDataTick((x) => x + 1)}
              />
            )}
            {sheet.kind === 'newMeetup' && (
              <MeetupForm
                spot={sheet.spot}
                onDone={(m) => {
                  setDataTick((x) => x + 1);
                  open({ kind: 'meetup', id: m.id }, 'full');
                  toast(t.meetupCreated);
                }}
                onCancel={close}
              />
            )}
          </Sheet>
        )}

        {toastMsg && <div className="toast" role="status" aria-live="polite" data-testid="toast">{toastMsg}</div>}
        {confirmState && (
          <div className="confirm" role="alertdialog" aria-modal="true" aria-label={confirmState.yes}>
            <div>
              <p style={{ marginTop: 0 }}>{confirmState.text}</p>
              <div className="row">
                <button type="button" className="btn" onClick={() => (confirmState.done(false), setConfirmState(null))}>{t.cancel}</button>
                <button type="button" className="btn primary" onClick={() => (confirmState.done(true), setConfirmState(null))}>{confirmState.yes}</button>
              </div>
            </div>
          </div>
        )}
      </main>
    </AppCtx.Provider>
  );
}
