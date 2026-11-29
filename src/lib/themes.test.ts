import { describe, expect, it } from 'vitest';

import { DEFAULT_UI_EXPERIENCE, isUiExperience } from '@/lib/themes';

describe('UI experience', () => {
  it('uses the official interface by default', () => {
    expect(DEFAULT_UI_EXPERIENCE).toBe('nova');
  });

  it('rejects the retired classic preference', () => {
    expect(isUiExperience('classic')).toBe(false);
    expect(isUiExperience('nova')).toBe(true);
    expect(isUiExperience('modern')).toBe(false);
    expect(isUiExperience(null)).toBe(false);
  });
});
