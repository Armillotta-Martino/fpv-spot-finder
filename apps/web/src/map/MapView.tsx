// The map: MapLibre GL with the OpenFreeMap street map or Esri satellite photos, red no-fly
// shapes, and spot markers as real buttons (tappable, readable by screen readers and tests),
// clustered when zoomed out.
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { Map as MlMap, Marker, AttributionControl, setWorkerUrl, type StyleSpecification, type LngLatBoundsLike } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// MapLibre finds its worker next to its own file, which a bundler moves: point it at the copied file.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import Supercluster from 'supercluster';
import type { HazardCollection } from '@fpv/scoring';
import { config } from '../config';
import { t } from '../strings';

setWorkerUrl(workerUrl);

export type ItemType = 'scored' | 'community' | 'saved' | 'meetup' | 'pin';
export interface MapItem {
  key: string;
  type: ItemType;
  lat: number;
  lon: number;
  label: string;
  score?: number;
  restricted?: boolean;
}

export interface MapApi {
  map: MlMap | null;
  bounds(): { s: number; w: number; n: number; e: number } | null;
  centre(): { lat: number; lon: number } | null;
  zoom(): number;
  flyTo(lat: number, lon: number, zoom?: number): void;
  /** Move so a point sits in the middle of the part of the map the sheet or side card does not cover. */
  reveal(lat: number, lon: number, pad: { bottom: number; left: number; top?: number }, zoom?: number): void;
  fit(b: LngLatBoundsLike): void;
}

interface Props {
  items: MapItem[];
  hazards: HazardCollection;
  satellite: boolean;
  selected: string | null;
  initial: { lat: number; lon: number; zoom: number };
  onSelect(key: string): void;
  onPin(lat: number, lon: number): void;
  onMove(): void;
  onReady(): void;
  onHazard?(note: string, name: string): void;
}

const blankStyle: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#dfe6e9' } }],
};

export const scoreClass = (i: Pick<MapItem, 'score' | 'restricted'>) =>
  i.restricted ? 'bad' : (i.score ?? 0) >= 70 ? 'good' : (i.score ?? 0) >= 45 ? 'ok' : 'meh';

export const MapView = forwardRef<MapApi, Props>(function MapView(props, ref) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const markers = useRef(new Map<string, { m: Marker; sig: string }>());
  const loose = useRef<MapItem[]>([]);
  const index = useRef<Supercluster<MapItem, { best: number; n: number }> | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const ready = useRef(false);

  useImperativeHandle(ref, () => ({
    get map() {
      return mapRef.current;
    },
    bounds() {
      const m = mapRef.current;
      if (!m) return null;
      const b = m.getBounds();
      return { s: b.getSouth(), w: b.getWest(), n: b.getNorth(), e: b.getEast() };
    },
    centre() {
      const c = mapRef.current?.getCenter();
      return c ? { lat: c.lat, lon: c.lng } : null;
    },
    zoom() {
      return mapRef.current?.getZoom() ?? 0;
    },
    flyTo(lat, lon, zoom) {
      mapRef.current?.flyTo({ center: [lon, lat], zoom: zoom ?? Math.max(mapRef.current.getZoom(), 13), maxDuration: 2000 });
    },
    reveal(lat, lon, pad, zoom) {
      const m = mapRef.current;
      if (!m) return;
      m.easeTo({ center: [lon, lat], zoom: zoom ?? Math.max(m.getZoom(), 14), padding: { top: pad.top ?? 70, right: 10, bottom: pad.bottom + 10, left: pad.left + 10 }, duration: 400 });
    },
    fit(b) {
      mapRef.current?.fitBounds(b, { padding: 40 });
    },
  }));

  // create the map once
  useEffect(() => {
    const { initial } = propsRef.current;
    const map = new MlMap({
      container: el.current!,
      style: config.e2e ? blankStyle : config.streetStyle,
      center: [initial.lon, initial.lat],
      zoom: initial.zoom,
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
      maxPitch: 0,
      // labels appear at once instead of fading in: the fade redraws the whole map for 300 ms,
      // which is slow on cheap phones
      fadeDuration: 0,
    });
    map.touchZoomRotate.disableRotation();
    map.addControl(new AttributionControl({ compact: true, customAttribution: '' }), 'bottom-right');
    mapRef.current = map;

    map.on('load', () => {
      const firstSymbol = map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
      map.addSource('sat', {
        type: 'raster',
        tiles: config.e2e ? [] : [config.satelliteTiles],
        tileSize: 256,
        maxzoom: 19,
        attribution: t.satelliteCredit,
      });
      map.addLayer({ id: 'sat', type: 'raster', source: 'sat', layout: { visibility: 'none' } }, firstSymbol);
      map.addSource('haz', { type: 'geojson', data: propsRef.current.hazards as GeoJSON.FeatureCollection });
      map.addLayer({ id: 'haz-fill', type: 'fill', source: 'haz', paint: { 'fill-color': ['case', ['==', ['get', 'level'], 'no'], '#d93025', '#d99a00'], 'fill-opacity': ['case', ['==', ['get', 'level'], 'no'], 0.14, 0.06] } });
      map.addLayer({ id: 'haz-line', type: 'line', source: 'haz', paint: { 'line-color': ['case', ['==', ['get', 'level'], 'no'], '#d93025', '#d99a00'], 'line-width': 1.5, 'line-dasharray': [3, 2] } });
      map.on('click', 'haz-fill', (e) => {
        const f = e.features?.[0];
        if (f && propsRef.current.onHazard) propsRef.current.onHazard(String(f.properties.note), String(f.properties.name));
      });
      ready.current = true;
      setSatellite(map, propsRef.current.satellite);
      draw();
      document.body.dataset.map = 'ready';
      propsRef.current.onReady();
    });
    map.on('error', (e) => console.warn('map', e.error?.message));
    map.on('moveend', () => {
      draw();
      propsRef.current.onMove();
    });
    // long-press (touch) or right-click (mouse) drops a pin
    let hold: ReturnType<typeof setTimeout> | null = null;
    const cancelHold = () => hold && (clearTimeout(hold), (hold = null));
    map.on('touchstart', (e) => {
      if (e.originalEvent.touches.length !== 1) return cancelHold();
      const ll = e.lngLat;
      hold = setTimeout(() => propsRef.current.onPin(ll.lat, ll.lng), 600);
    });
    map.on('touchend', cancelHold);
    map.on('touchmove', cancelHold);
    map.on('movestart', cancelHold);
    map.on('contextmenu', (e) => propsRef.current.onPin(e.lngLat.lat, e.lngLat.lng));
    const ro = new ResizeObserver(() => map.resize());
    ro.observe(el.current!);
    const live = markers.current;
    return () => {
      ro.disconnect();
      live.forEach((x) => x.m.remove());
      live.clear();
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function setSatellite(map: MlMap, on: boolean) {
    if (!map.getLayer('sat')) return;
    map.setLayoutProperty('sat', 'visibility', on ? 'visible' : 'none');
  }

  useEffect(() => {
    const m = mapRef.current;
    if (m && ready.current) setSatellite(m, props.satellite);
  }, [props.satellite]);

  useEffect(() => {
    const m = mapRef.current;
    const src = m && ready.current ? (m.getSource('haz') as { setData?(d: unknown): void } | undefined) : undefined;
    src?.setData?.(props.hazards);
    if (config.e2e) document.body.dataset.hazards = String(props.hazards.features.length);
  }, [props.hazards]);

  // rebuild the cluster index when the items change
  useEffect(() => {
    const sc = new Supercluster<MapItem, { best: number; n: number }>({
      radius: 46,
      maxZoom: 15,
      map: (p) => ({ best: p.restricted || p.type !== 'scored' ? -1 : p.score ?? 0, n: 1 }),
      reduce: (a, b) => {
        a.best = Math.max(a.best, b.best);
        a.n += b.n;
      },
    });
    // meetup badges and a dropped pin are never folded into a cluster
    const free = (i: MapItem) => i.type === 'meetup' || i.type === 'pin';
    loose.current = props.items.filter(free);
    sc.load(props.items.filter((i) => !free(i)).map((i) => ({ type: 'Feature', properties: i, geometry: { type: 'Point', coordinates: [i.lon, i.lat] } })));
    index.current = sc;
    draw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.items]);

  useEffect(() => {
    draw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.selected]);

  function draw() {
    const m = mapRef.current,
      sc = index.current;
    if (!m || !sc) return;
    const b = m.getBounds();
    const z = Math.round(m.getZoom());
    const pad = (b.getEast() - b.getWest()) * 0.1;
    const feats = sc.getClusters([b.getWest() - pad, Math.max(-85, b.getSouth() - pad), b.getEast() + pad, Math.min(85, b.getNorth() + pad)], z);
    const keep = new Set<string>();
    const sel = propsRef.current.selected;
    for (const f of feats) {
      const [lon, lat] = f.geometry.coordinates;
      const p = f.properties as MapItem & { cluster?: boolean; cluster_id?: number; best?: number; point_count?: number };
      if (p.cluster) {
        const key = 'c' + p.cluster_id;
        const best = p.best ?? -1;
        const sig = `c|${p.point_count}|${best}`;
        keep.add(key);
        upsert(key, sig, lat, lon, () => {
          const btn = document.createElement('button');
          btn.className = `mk cluster ${best >= 0 ? scoreClass({ score: best }) : 'plain'}`;
          btn.type = 'button';
          btn.textContent = String(p.point_count);
          btn.setAttribute('aria-label', `${p.point_count} spots here. Zoom in`);
          btn.onclick = (e) => {
            e.stopPropagation();
            const zz = Math.min(sc.getClusterExpansionZoom(p.cluster_id!), 17);
            m.easeTo({ center: [lon, lat], zoom: zz });
          };
          return btn;
        });
        continue;
      }
      const it = p as MapItem;
      const isSel = it.key === sel;
      const sig = `${it.type}|${it.score}|${it.restricted}|${isSel}|${it.label}`;
      keep.add(it.key);
      upsert(it.key, sig, lat, lon, () => markerEl(it, isSel, () => propsRef.current.onSelect(it.key)), isSel ? 10 : it.type === 'meetup' ? 5 : 0);
    }
    for (const it of loose.current) {
      if (it.lon < b.getWest() - pad || it.lon > b.getEast() + pad || it.lat < b.getSouth() - pad || it.lat > b.getNorth() + pad) continue;
      const isSel = it.key === sel;
      keep.add(it.key);
      upsert(it.key, `${it.type}|${isSel}|${it.label}`, it.lat, it.lon, () => markerEl(it, isSel, () => propsRef.current.onSelect(it.key)), isSel ? 10 : 5, it.type === 'meetup' ? [16, -16] : undefined);
    }
    for (const [k, v] of markers.current)
      if (!keep.has(k)) {
        v.m.remove();
        markers.current.delete(k);
      }
  }

  function upsert(key: string, sig: string, lat: number, lon: number, make: () => HTMLElement, z = 0, offset?: [number, number]) {
    const m = mapRef.current!;
    const have = markers.current.get(key);
    if (have && have.sig === sig) {
      have.m.setLngLat([lon, lat]);
      return;
    }
    have?.m.remove();
    const elx = make();
    elx.style.zIndex = String(z);
    const mk = new Marker({ element: elx, anchor: 'center', offset }).setLngLat([lon, lat]).addTo(m);
    markers.current.set(key, { m: mk, sig });
  }

  return <div ref={el} className="map" data-testid="map" />;
});

function markerEl(it: MapItem, selected: boolean, onClick: () => void) {
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.key = it.key;
  b.dataset.type = it.type;
  const sel = selected ? ' sel' : '';
  if (it.type === 'scored') {
    if (it.restricted) {
      b.className = 'mk dot bad' + sel;
      b.setAttribute('aria-label', `${it.label}: ${t.noFly}`);
    } else {
      b.className = `mk score ${scoreClass(it)}${sel}`;
      b.textContent = String(it.score);
      b.setAttribute('aria-label', `${it.label}, ${t.score.toLowerCase()} ${it.score}`);
    }
  } else {
    b.className = `mk ${it.type}${sel}`;
    b.innerHTML = ICON[it.type];
    b.setAttribute('aria-label', `${it.label}`);
  }
  b.onclick = (e) => {
    e.stopPropagation();
    onClick();
  };
  return b;
}

const ICON: Record<string, string> = {
  community: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z"/></svg>',
  saved: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M12 17.3 18.2 21l-1.6-7L22 9.2l-7.2-.6L12 2 9.2 8.6 2 9.2 7.4 14l-1.6 7z"/></svg>',
  meetup: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M7 2v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2V2h-2v2H9V2zm-2 8h14v10H5z"/></svg>',
  pin: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z"/></svg>',
};
