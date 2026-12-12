// The fixed grid used for scanning and for the shared scan cache.
// A tile is 0.1° × 0.1°: about 11 × 11 km at the equator, 8 × 11 km in Italy.

export const TILE_DEG = 0.1;

export interface Tile {
  tx: number;
  ty: number;
}
export interface Box {
  s: number;
  w: number;
  n: number;
  e: number;
}

const r6 = (v: number) => Math.round(v * 1e6) / 1e6;

export const tileOf = (lat: number, lon: number): Tile => ({
  tx: Math.floor((lon + 180) / TILE_DEG + 1e-9),
  ty: Math.floor((lat + 90) / TILE_DEG + 1e-9),
});

export const tileBox = ({ tx, ty }: Tile): Box => ({
  s: r6(ty * TILE_DEG - 90),
  w: r6(tx * TILE_DEG - 180),
  n: r6((ty + 1) * TILE_DEG - 90),
  e: r6((tx + 1) * TILE_DEG - 180),
});

export const tileKey = ({ tx, ty }: Tile) => `${tx}:${ty}`;

export const MAX_TX = Math.round(360 / TILE_DEG) - 1;
export const MAX_TY = Math.round(180 / TILE_DEG) - 1;

/** Every tile that touches the box, west to east then south to north. */
export function tilesForBox(b: Box): Tile[] {
  const a = tileOf(Math.max(-89.99, b.s), Math.max(-180, b.w));
  const z = tileOf(Math.min(89.99, b.n), Math.min(179.99, b.e));
  const out: Tile[] = [];
  for (let ty = a.ty; ty <= z.ty; ty++) for (let tx = a.tx; tx <= z.tx; tx++) out.push({ tx, ty });
  return out;
}

/** Grow a box by some metres on every side. */
export function growBox(b: Box, m: number): Box {
  const mid = (b.s + b.n) / 2;
  const dLat = m / 110540,
    dLon = m / (111320 * Math.cos((mid * Math.PI) / 180));
  return { s: Math.max(-90, b.s - dLat), w: b.w - dLon, n: Math.min(90, b.n + dLat), e: b.e + dLon };
}

export const boxCentre = (b: Box) => ({ lat: (b.s + b.n) / 2, lon: (b.w + b.e) / 2 });

export const inBox = (b: Box, lat: number, lon: number) => lat >= b.s && lat <= b.n && lon >= b.w && lon <= b.e;
