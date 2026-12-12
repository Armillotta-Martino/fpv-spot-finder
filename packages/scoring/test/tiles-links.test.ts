import { describe, expect, it } from 'vitest';
import {
  buildDetailQuery, buildTileQuery, clipRing, isShortMapLink, isTileData, linkLatLon, openaipTiles, parseLatLon,
  parseOverpass, tileBox, tileKey, tileOf, tilesForBox, zoneKind,
} from '../src/index.ts';
import { loadFixture } from './helpers.ts';

describe('tile grid', () => {
  it('puts Phuket and Marche in the right tiles', () => {
    expect(tileOf(7.85, 98.33)).toEqual({ tx: 2783, ty: 978 });
    expect(tileBox({ tx: 2783, ty: 978 })).toEqual({ s: 7.8, w: 98.3, n: 7.9, e: 98.4 });
    expect(tileKey(tileOf(43.52, 13.24))).toBe('1932:1335');
  });
  it('works on both sides of 0° and 180°', () => {
    expect(tileBox(tileOf(-33.87, 151.21))).toEqual({ s: -33.9, w: 151.2, n: -33.8, e: 151.3 });
    expect(tileBox(tileOf(51.5, -0.12))).toEqual({ s: 51.5, w: -0.2, n: 51.6, e: -0.1 });
  });
  it('lists the tiles a view touches', () => {
    expect(tilesForBox({ s: 7.85, w: 98.35, n: 7.95, e: 98.45 })).toHaveLength(4);
    expect(tilesForBox({ s: 7.81, w: 98.31, n: 7.82, e: 98.32 })).toHaveLength(1);
  });
  it('builds queries with the tile box', () => {
    const q = buildTileQuery({ s: 7.8, w: 98.3, n: 7.9, e: 98.4 });
    expect(q).toContain('(7.80000,98.30000,7.90000,98.40000)');
    expect(q).toContain('aerodrome');
    expect(buildDetailQuery([{ ll: { lat: 7.85, lon: 98.33 }, area: 40000 }])).toContain('around:200,7.850000,98.330000');
  });
});

describe('search box', () => {
  it('reads coordinates', () => {
    expect(parseLatLon('7.85364, 98.33024')).toEqual([7.85364, 98.33024]);
    expect(parseLatLon('43.5 13.2')).toEqual([43.5, 13.2]);
    expect(parseLatLon('Chalong')).toBe(null);
    expect(parseLatLon('95, 10')).toBe(null);
  });
  it('reads Google Maps links', () => {
    expect(linkLatLon('https://www.google.com/maps/place/X/@7.8536,98.3302,17z/data=!3d7.85364!4d98.33024')).toEqual([7.85364, 98.33024]);
    expect(linkLatLon('https://www.google.com/maps/@43.5203,13.2401,15z')).toEqual([43.5203, 13.2401]);
    expect(linkLatLon('https://maps.google.com/?q=7.85,98.33')).toEqual([7.85, 98.33]);
    expect(linkLatLon('https://www.google.com/maps/dir/?api=1&destination=43.1,13.2')).toEqual([43.1, 13.2]);
    expect(linkLatLon('https://example.com/nothing')).toBe(null);
    expect(isShortMapLink('https://maps.app.goo.gl/abc')).toBe(true);
  });
});

describe('cache rows', () => {
  it('accepts real tile data and rejects junk', () => {
    const d = JSON.parse(JSON.stringify(parseOverpass(loadFixture('phuket-chalong'))));
    expect(isTileData(d)).toBe(true);
    expect(isTileData({ ...d, v: 99 })).toBe(false);
    expect(isTileData({ ...d, spots: [{ id: 1 }] })).toBe(false);
    expect(isTileData('hello')).toBe(false);
    expect(isTileData(null)).toBe(false);
  });
  it('keeps cache rows small: a busy tile is well under the 600 kB row limit once compressed', async () => {
    for (const name of ['phuket-chalong', 'marche-jesi']) {
      const json = JSON.stringify(parseOverpass(loadFixture(name)));
      const { gzipSync } = await import('node:zlib');
      expect(gzipSync(json).length).toBeLessThan(450_000);
    }
  });
});

describe('openAIP', () => {
  it('knows which airspace matters below 120 m', () => {
    expect(zoneKind('PROHIBITED')?.[0]).toBe('no');
    expect(zoneKind('CTR')?.[0]).toBe('warn');
    expect(zoneKind('ATZ')?.[0]).toBe('no');
    expect(zoneKind('FIR')).toBe(null);
  });
  it('cuts rings to the tile', () => {
    const r = clipRing([[-10, -10], [50, -10], [50, 50], [-10, 50]], 40);
    expect(r.every(([x, y]) => x >= 0 && x <= 40 && y >= 0 && y <= 40)).toBe(true);
  });
  it('lists at most 30 tiles', () => {
    expect(openaipTiles({ s: 40, w: 10, n: 45, e: 15 }).length).toBe(30);
    expect(openaipTiles({ s: 7.8, w: 98.3, n: 7.9, e: 98.4 }).length).toBeGreaterThan(0);
  });
});
