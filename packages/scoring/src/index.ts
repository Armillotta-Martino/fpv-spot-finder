// @fpv/scoring: everything about finding and scoring FPV spots, with no browser APIs.
export * from './geo.ts';
export * from './tiles.ts';
export * from './classify.ts';
export * from './styles.ts';
export * from './query.ts';
export * from './parse.ts';
export * from './prepare.ts';
export * from './score.ts';
export * from './details.ts';
export * from './nofly.ts';
export * from './openaip.ts';
export * from './links.ts';

/** Bump when the tile query or the tile data format changes: old cache rows are then ignored. */
export const SCORING_VERSION = 1;
