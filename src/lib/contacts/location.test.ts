import { describe, expect, it } from 'vitest';

import { normalizeCity, normalizeStateCode, validateStateCode } from './location';

describe('contact location normalization', () => {
  it('normalizes city whitespace and state casing', () => {
    expect(normalizeCity('  Nossa   Senhora do Socorro ')).toBe('Nossa Senhora do Socorro');
    expect(normalizeStateCode(' se ')).toBe('SE');
  });

  it('keeps blank values nullable and rejects invalid state codes', () => {
    expect(normalizeCity('  ')).toBeNull();
    expect(validateStateCode('')).toBeNull();
    expect(() => validateStateCode('XX')).toThrow(/UF/);
  });
});
