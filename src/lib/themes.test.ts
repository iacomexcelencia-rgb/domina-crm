import { describe, expect, it } from 'vitest';

import { DEFAULT_UI_EXPERIENCE, isUiExperience } from '@/lib/themes';

describe('UI experience', () => {
  it('keeps classic as the safe default', () => {
    expect(DEFAULT_UI_EXPERIENCE).toBe('classic');
  });

  it('accepts only the two supported presentation values', () => {
    expect(isUiExperience('classic')).toBe(true);
    expect(isUiExperience('nova')).toBe(true);
    expect(isUiExperience('modern')).toBe(false);
    expect(isUiExperience(null)).toBe(false);
  });
});
