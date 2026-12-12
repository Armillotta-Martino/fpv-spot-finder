// Flying styles: base points per spot type, plus weights for size, terrain, crowding,
// emptiness and "things to fly around". Ported from v1 unchanged; SCORING.md has them as a table.
import type { Kind } from './classify.ts';

export type StyleId = 'all' | 'freestyle' | 'cinematic' | 'mountain' | 'whoop';

export interface Style {
  id: StyleId;
  name: string;
  size: number;
  relief: number;
  crowd: number;
  obs: number;
  empty: number;
  play?: number;
  base: Partial<Record<Kind, number>>;
}

export const STYLES: Record<StyleId, Style> = {
  all: {
    id: 'all', name: 'All-round', size: 1, relief: 1, crowd: 1, obs: 6, empty: 1, play: 24,
    base: { closed: 3, dam: 30, view: 22, water: 12, bando: 32, ruins: 28, works: 30, site: 24, rail: 18, quarry: 30, cliff: 24, peak: 22, lot: 24, beach: 20, open: 20, meadow: 20, farm: 12, grass: 9, park: 10, reserve: 4 },
  },
  freestyle: {
    id: 'freestyle', name: 'Freestyle', size: 0.6, relief: 0.5, crowd: 0.8, obs: 16, empty: 0.4, play: 34,
    base: { closed: 3, dam: 30, view: 10, water: 6, bando: 42, ruins: 34, works: 38, site: 32, rail: 22, quarry: 30, cliff: 18, peak: 10, lot: 28, beach: 14, open: 14, meadow: 14, farm: 8, grass: 8, park: 10, reserve: 2 },
  },
  cinematic: {
    id: 'cinematic', name: 'Cinematic / cruising', size: 1.2, relief: 1, crowd: 1, obs: 0, empty: 1,
    base: { closed: 3, dam: 34, view: 32, water: 24, bando: 14, ruins: 22, works: 10, site: 6, rail: 16, quarry: 24, cliff: 30, peak: 32, lot: 8, beach: 32, open: 26, meadow: 22, farm: 16, grass: 6, park: 8, reserve: 6 },
  },
  mountain: {
    id: 'mountain', name: 'Mountain surfing / dives', size: 0.6, relief: 2, crowd: 0.8, obs: 0, empty: 1,
    base: { closed: 3, dam: 30, view: 30, water: 10, bando: 6, ruins: 10, works: 6, site: 4, rail: 6, quarry: 30, cliff: 36, peak: 36, lot: 4, beach: 10, open: 22, meadow: 14, farm: 8, grass: 4, park: 6, reserve: 6 },
  },
  whoop: {
    id: 'whoop', name: 'Tiny whoop', size: 0.3, relief: 0, crowd: 1.2, obs: 8, empty: 0.5, play: 26,
    base: { closed: 3, dam: 6, view: 6, water: 2, bando: 30, ruins: 24, works: 20, site: 16, rail: 12, quarry: 10, cliff: 6, peak: 8, lot: 20, beach: 16, open: 16, meadow: 22, farm: 8, grass: 18, park: 22, reserve: 2 },
  },
};

export const STYLE_IDS = Object.keys(STYLES) as StyleId[];

/** Rough best possible raw score for a style, used to scale scores to 0–100.
 *  +16: building, satellite and parking bonuses (the empty-land ones count less in some styles). */
export const styleMax = (st: Style) =>
  Math.max(...(Object.values(st.base) as number[])) + 25 * st.size + 15 * st.relief + 16 - 14 * (1 - st.empty) + st.obs;
