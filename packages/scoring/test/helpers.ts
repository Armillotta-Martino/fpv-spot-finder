import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import type { OsmElement } from '../src/parse.ts';

const dir = join(import.meta.dirname, '..', 'fixtures');

export interface Fixture {
  elements: OsmElement[];
  fixture: { name: string; lat: number; lon: number; tile: { tx: number; ty: number } };
}
export const loadFixture = (name: string): Fixture => JSON.parse(gunzipSync(readFileSync(join(dir, name + '.overpass.json.gz'))).toString());

export interface V1Result {
  score: number;
  restricted: boolean;
  access: string | null;
  private: string | null;
  flags: string[];
  why: string[];
  park: number | null;
  total: number;
}
export const loadV1 = (name: string): { centre: { lat: number; lon: number }; styles: Record<string, Record<string, V1Result>> } =>
  JSON.parse(gunzipSync(readFileSync(join(dir, name + '.v1.json.gz'))).toString());

export const FIXTURE_NAMES = ['phuket-chalong', 'marche-jesi'];
