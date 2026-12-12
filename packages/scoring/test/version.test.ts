import { describe, expect, it } from 'vitest';
import { SCORING_VERSION } from '../src/index';

describe('scoring package', () => {
  it('has a version', () => {
    expect(SCORING_VERSION).toBeGreaterThan(0);
  });
});
