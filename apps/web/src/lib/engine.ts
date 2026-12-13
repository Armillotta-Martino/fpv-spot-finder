// The scan engine: which tiles the map shows, where their data comes from (this browser, the
// shared cache, or Overpass), and the scored spots and no-fly shapes that come out.
// Kept outside React; the UI subscribes to it.
import {
  addAirspace, applyDetails, bldRadius, boxCentre, buildDetailQuery, buildHazardQuery, buildTileQuery, elevationPoints, elevationUrl, hazardShapes, inBox,
  isTileData, mergeTiles, openaipTiles, openaipUrl, parseOverpass, prepare, readDetails, readElevation, readOpenaipTile,
  scoreArea, SCORING_VERSION, tileBox, tileKey, tilesForBox, type Area, type Box, type HazardCollection, type RawAir,
  type RawZone, type Scored, type Settings, type Spot, type SpotDetails, type Tile, type TileData,
} from '@fpv/scoring';
import { config } from '../config';
import { t } from '../strings';
import type { Backend } from './backend/types';
import { pack, unpack } from './compress';
import { idbDel, idbGet, idbKeys, idbSet } from './idb';
import { BusyError, overpass } from './overpass';
import { store } from './store';

export interface ScanStatus {
  busy: boolean;
  message: string;
  error: boolean;
}

export interface EngineView {
  area: Area | null;
  scored: Map<string, Scored>;
  hazards: HazardCollection;
  status: ScanStatus;
  /** Tiles that have data (for the faint outline of what was scanned). */
  tiles: string[];
  version: number;
}

const DAY = 24 * 3600e3;
const MAX_SCAN_TILES = 6;
const MAX_ACTIVE_TILES = 12;
const DETAIL_BATCH = 10;
const DETAILS_KEY = 'sf.details';

interface LocalTile {
  at: number;
  data: TileData;
}

const keyOf = (t: Tile) => `t${SCORING_VERSION}:${tileKey(t)}`;
const parseKey = (k: string): Tile => {
  const [tx, ty] = k.split(':').slice(1).map(Number);
  return { tx, ty };
};
const fresh = (at: number) => Date.now() - at < config.cacheDays * DAY;

/** The square a scan covers: the scan size around the map centre, cut to what is on screen. */
export function scanBox(view: Box, centre: { lat: number; lon: number }, km: number): Box {
  const dLat = (km * 1000) / 110540,
    dLon = (km * 1000) / (111320 * Math.cos((centre.lat * Math.PI) / 180));
  return {
    s: Math.max(view.s, centre.lat - dLat), n: Math.min(view.n, centre.lat + dLat),
    w: Math.max(view.w, centre.lon - dLon), e: Math.min(view.e, centre.lon + dLon),
  };
}

export class Engine {
  private tiles = new Map<string, LocalTile>(); // active tiles, most recent last
  private details: Record<string, SpotDetails & { at: number }> = store.get(DETAILS_KEY, {});
  private airspace = new Map<string, { zones: RawZone[]; airports: RawAir[] }>();
  private listeners = new Set<() => void>();
  private settings: Settings;
  private checking = new Set<string>();
  private abort: AbortController | null = null;
  private centre = { lat: 0, lon: 0 };
  view: EngineView = {
    area: null, scored: new Map(), hazards: { type: 'FeatureCollection', features: [] },
    status: { busy: false, message: '', error: false }, tiles: [], version: 0,
  };
  /** Set by the app: whether this pilot may write to the shared cache (signed in, not banned). */
  canWrite = () => false;
  backend: () => Promise<Backend | null> = async () => null;

  constructor(settings: Settings) {
    this.settings = settings;
  }

  subscribe(f: () => void) {
    this.listeners.add(f);
    return () => {
      this.listeners.delete(f);
    };
  }
  private emit() {
    this.view = { ...this.view, version: this.view.version + 1 };
    this.listeners.forEach((f) => f());
  }
  private status(message: string, busy = false, error = false) {
    this.view.status = { message, busy, error };
    this.emit();
  }

  setSettings(s: Settings) {
    if (s.style === this.settings.style && s.airportKeepOut === this.settings.airportKeepOut) return;
    const ringChanged = s.airportKeepOut !== this.settings.airportKeepOut;
    this.settings = s;
    if (!this.view.area) return;
    this.view.scored = new Map(scoreArea(this.view.area, s).map((x) => [x.id, x]));
    if (ringChanged) this.view.hazards = hazardShapes(this.view.area, s);
    this.emit();
  }

  /** Spots from earlier scans for this view: this browser first, then the shared cache. No Overpass. */
  async showCached(view: Box) {
    const want = tilesForBox(view);
    if (want.length > MAX_SCAN_TILES * 2) return;
    let added = 0;
    const missing: Tile[] = [];
    for (const tl of want) {
      const k = keyOf(tl);
      if (this.tiles.has(k)) continue;
      const local = await idbGet<LocalTile>(k);
      if (local && isTileData(local.data)) {
        this.tiles.set(k, local);
        added++;
      } else missing.push(tl);
    }
    if (missing.length) added += await this.fromShared(missing);
    if (added) {
      this.rebuild(boxCentre(view));
      const n = this.countIn(view);
      if (n && !this.view.status.busy) this.status(t.fromCache(n));
    }
  }

  private async fromShared(list: Tile[]): Promise<number> {
    const be = await this.backend();
    if (!be || !navigator.onLine) return 0;
    let n = 0;
    try {
      const rows = await be.readTiles(SCORING_VERSION, list);
      for (const r of rows) {
        const at = new Date(r.writtenAt).getTime();
        if (!fresh(at)) continue;
        try {
          const data = await unpack(r.payload);
          if (!isTileData(data)) continue;
          const k = keyOf({ tx: r.tx, ty: r.ty });
          const lt = { at, data };
          this.tiles.set(k, lt);
          // another pilot wrote this row: its spots are fine to show, but its airports and military
          // areas are checked again from OpenStreetMap before it is kept in this browser
          void this.recheck({ tx: r.tx, ty: r.ty }, lt);
          n++;
        } catch {
          /* a bad row: scan it again instead */
        }
      }
    } catch {
      /* no shared cache (offline, or not set up): scanning still works */
    }
    return n;
  }

  /** Replace a shared tile's no-fly hazards with fresh ones from OpenStreetMap, then keep it. */
  private async recheck(tile: Tile, lt: LocalTile) {
    try {
      const live = parseOverpass(await overpass(buildHazardQuery(tileBox(tile))));
      const checked: LocalTile = { at: lt.at, data: { ...lt.data, air: live.air, runways: live.runways, mil: live.mil } };
      const k = keyOf(tile);
      if (this.tiles.get(k) === lt) this.tiles.set(k, checked);
      void idbSet(k, checked);
      this.rebuild(this.centre);
    } catch {
      /* Overpass busy or offline: the tile stays in memory only and is checked again next time */
    }
  }

  /** Scan what is on screen (at most the scan size around the centre). */
  async scan(view: Box, centre: { lat: number; lon: number }, km: number) {
    const box = scanBox(view, centre, km);
    const want = tilesForBox(box);
    if (want.length > MAX_SCAN_TILES) return this.status(t.zoomIn, false, true);
    if (!navigator.onLine) return this.status(t.scanOffline, false, true);
    this.abort?.abort();
    const ac = (this.abort = new AbortController());
    this.status(t.scanning, true);
    // 1. this browser and the shared cache
    const need: Tile[] = [];
    for (const tl of want) {
      const k = keyOf(tl);
      const have = this.tiles.get(k) || (await idbGet<LocalTile>(k));
      if (have && fresh(have.at) && isTileData(have.data)) this.tiles.set(k, have);
      else need.push(tl);
    }
    if (need.length) {
      await this.fromShared(need);
      for (let i = need.length - 1; i >= 0; i--) {
        const k = keyOf(need[i]);
        const have = this.tiles.get(k);
        if (have && fresh(have.at)) need.splice(i, 1);
      }
    }
    this.rebuild(centre);
    // 2. Overpass for the rest, one tile at a time
    let failed = 0,
      busy = false;
    for (let i = 0; i < need.length; i++) {
      if (ac.signal.aborted) return;
      this.status(t.scanTiles(i + 1, need.length), true);
      try {
        const json = await overpass(buildTileQuery(tileBox(need[i])), ac.signal);
        const data = parseOverpass(json);
        const lt = { at: Date.now(), data };
        const k = keyOf(need[i]);
        this.tiles.set(k, lt);
        void idbSet(k, lt);
        void this.share(need[i], data);
        this.rebuild(centre);
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
        failed++;
        if (e instanceof BusyError) busy = true;
      }
    }
    if (ac.signal.aborted) return;
    void this.loadAirspace(box, centre);
    const n = this.countIn(box);
    if (failed === want.length) return this.status(busy ? t.scanBusy : t.scanFailed, false, true);
    if (failed) this.status(t.partialScan(failed), false, true);
    else this.status(t.scanDone(n));
    await this.checkTop(box, ac.signal);
  }

  private async share(tile: Tile, data: TileData) {
    if (!this.canWrite()) return;
    try {
      const be = await this.backend();
      if (!be) return;
      const payload = await pack(data);
      if (payload.length > 400_000) return; // the database refuses bigger rows anyway
      await be.writeTile(SCORING_VERSION, tile.tx, tile.ty, payload);
    } catch {
      /* the cache is a bonus: never fail a scan over it */
    }
  }

  private async loadAirspace(box: Box, centre: { lat: number; lon: number }) {
    const key = config.openaipKey;
    if (!key) return;
    let added = false;
    for (const { x, y } of openaipTiles(box)) {
      const k = `${x}/${y}`;
      if (this.airspace.has(k)) continue;
      try {
        const r = await fetch(openaipUrl(x, y, key));
        if (r.status === 204) this.airspace.set(k, { zones: [], airports: [] });
        else if (r.ok) this.airspace.set(k, readOpenaipTile(await r.arrayBuffer(), x, y));
        added = true;
      } catch {
        /* official airspace is optional */
      }
    }
    if (added) this.rebuild(centre);
  }

  /** Recompute the area from the active tiles around this centre. */
  private rebuild(centre: { lat: number; lon: number }) {
    this.centre = centre;
    // keep the tiles nearest the centre
    const entries = [...this.tiles.entries()];
    if (entries.length > MAX_ACTIVE_TILES) {
      const dist = (k: string) => {
        const b = tileBox(parseKey(k));
        const c = boxCentre(b);
        return Math.hypot(c.lat - centre.lat, (c.lon - centre.lon) * Math.cos((centre.lat * Math.PI) / 180));
      };
      entries.sort((a, b) => dist(a[0]) - dist(b[0]));
      this.tiles = new Map(entries.slice(0, MAX_ACTIVE_TILES));
    }
    if (!this.tiles.size) return;
    const keys = [...this.tiles.keys()];
    const boxes = keys.map((k) => tileBox(parseKey(k)));
    const all: Box = { s: Math.min(...boxes.map((b) => b.s)), w: Math.min(...boxes.map((b) => b.w)), n: Math.max(...boxes.map((b) => b.n)), e: Math.max(...boxes.map((b) => b.e)) };
    const area = prepare(mergeTiles([...this.tiles.values()].map((x) => x.data)), boxCentre(all));
    const zones: RawZone[] = [],
      airports: RawAir[] = [];
    for (const a of this.airspace.values()) {
      zones.push(...a.zones);
      airports.push(...a.airports);
    }
    if (zones.length || airports.length) addAirspace(area, zones, airports);
    applyDetails(area.spots, this.details);
    this.view.area = area;
    this.view.tiles = keys;
    this.view.scored = new Map(scoreArea(area, this.settings).map((x) => [x.id, x]));
    this.view.hazards = hazardShapes(area, this.settings);
    this.emit();
  }

  private countIn(b: Box) {
    const a = this.view.area;
    if (!a) return 0;
    return a.spots.filter((s) => inBox(b, s.ll.lat, s.ll.lon)).length;
  }

  spot(id: string): Spot | undefined {
    return this.view.area?.spots.find((s) => s.id === id);
  }

  isChecked(id: string) {
    return !!this.details[id];
  }

  /** Check buildings, fences, roads and terrain for the best unchecked spots in the box. */
  private async checkTop(box: Box, signal: AbortSignal) {
    const a = this.view.area;
    if (!a) return;
    const top = a.spots
      .filter((s) => inBox(box, s.ll.lat, s.ll.lon) && !this.details[s.id] && !this.view.scored.get(s.id)?.restricted)
      .sort((x, y) => (this.view.scored.get(y.id)?.score || 0) - (this.view.scored.get(x.id)?.score || 0))
      .slice(0, DETAIL_BATCH);
    if (!top.length) return;
    const before = this.view.status.message;
    this.status(t.checking, true);
    await this.check(top, signal).catch(() => {});
    if (!signal.aborted) this.status(before);
  }

  /** Check one spot now (when its card opens). Returns false when it could not be checked. */
  async checkSpot(id: string): Promise<boolean> {
    if (this.details[id]) return true;
    const s = this.spot(id);
    if (!s || this.checking.has(id)) return false;
    try {
      await this.check([s]);
      return !!this.details[id];
    } catch {
      return false;
    }
  }

  private async check(list: Spot[], signal?: AbortSignal) {
    const a = this.view.area;
    if (!a) return;
    list.forEach((s) => this.checking.add(s.id));
    try {
      const targets = list.map((s) => ({ ll: s.ll, area: s.area }));
      const [osm, elev] = await Promise.allSettled([
        overpass(buildDetailQuery(targets), signal),
        fetch(elevationUrl(elevationPoints(targets)), { signal }).then((r) => (r.ok ? r.json() : Promise.reject(new Error('elevation')))),
      ]);
      if (osm.status === 'rejected') throw osm.reason;
      const got = readDetails(a, list, osm.value);
      // no building mapped around any of these, but buildings are mapped near other checked spots: the area is mapped, these really have none
      const othersHave = Object.values(this.details).some((d) => d.bld && d.bld.n > 0);
      const relief = elev.status === 'fulfilled' && Array.isArray(elev.value?.elevation) ? readElevation(list, elev.value.elevation) : {};
      const at = Date.now();
      for (const s of list) {
        const d = got[s.id];
        if (d.bldNone && othersHave) {
          d.bldNone = false;
          d.bld = { n: 0, inside: 0, D: bldRadius(s.area) };
        }
        if (s.id in relief) d.relief = relief[s.id];
        this.details[s.id] = { ...d, at };
      }
      this.saveDetails();
      applyDetails(a.spots, this.details);
      this.view.scored = new Map(scoreArea(a, this.settings).map((x) => [x.id, x]));
      this.emit();
    } finally {
      list.forEach((s) => this.checking.delete(s.id));
    }
  }

  private saveDetails() {
    const e = Object.entries(this.details);
    if (e.length > 1500) {
      e.sort((x, y) => y[1].at - x[1].at);
      this.details = Object.fromEntries(e.slice(0, 1200));
    }
    store.set(DETAILS_KEY, this.details);
  }

  /** Drop tiles older than the cache age from this browser. */
  async tidy() {
    for (const k of await idbKeys()) {
      if (!k.startsWith('t')) continue;
      if (!k.startsWith(`t${SCORING_VERSION}:`)) {
        await idbDel(k);
        continue;
      }
      const v = await idbGet<LocalTile>(k);
      if (!v || !fresh(v.at)) await idbDel(k);
    }
  }
}
