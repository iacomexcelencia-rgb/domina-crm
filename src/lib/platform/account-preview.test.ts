import { describe, expect, it } from 'vitest';

import {
  parseSupportPreviewPage,
  parseSupportPreviewSection,
  sanitizeSupportPreviewSearch,
} from './account-preview';

describe('platform account preview query parsing', () => {
  it('accepts only known read-only sections', () => {
    expect(parseSupportPreviewSection('contacts')).toBe('contacts');
    expect(parseSupportPreviewSection('pipeline')).toBe('pipeline');
    expect(parseSupportPreviewSection('settings')).toBe('overview');
    expect(parseSupportPreviewSection(undefined)).toBe('overview');
  });

  it('keeps pagination positive and finite', () => {
    expect(parseSupportPreviewPage('3')).toBe(3);
    expect(parseSupportPreviewPage('0')).toBe(1);
    expect(parseSupportPreviewPage('-2')).toBe(1);
    expect(parseSupportPreviewPage('not-a-number')).toBe(1);
  });

  it('neutralizes PostgREST filter punctuation and caps search length', () => {
    expect(sanitizeSupportPreviewSearch(' Ana,(admin)% ')).toBe('Ana admin');
    expect(sanitizeSupportPreviewSearch('x'.repeat(120))).toHaveLength(80);
  });
});
