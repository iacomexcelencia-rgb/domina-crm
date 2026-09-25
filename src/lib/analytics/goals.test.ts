import { describe, expect, it } from 'vitest';

import { InvalidAnalyticsGoalError, parseAnalyticsGoalInput } from './goals';

describe('analytics goal validation', () => {
  it('normalizes a monthly goal', () => {
    expect(
      parseAnalyticsGoalInput({
        month: '2026-09',
        pipelineId: '',
        assigneeId: '123e4567-e89b-42d3-a456-426614174000',
        revenueTarget: '12000.459',
        wonDealsTarget: 8,
      })
    ).toEqual({
      month: '2026-09-01',
      pipelineId: null,
      assigneeId: '123e4567-e89b-42d3-a456-426614174000',
      revenueTarget: 12000.46,
      wonDealsTarget: 8,
    });
  });

  it.each([
    null,
    { month: '2026-13', revenueTarget: 1, wonDealsTarget: 1 },
    { month: '2026-09', revenueTarget: -1, wonDealsTarget: 1 },
    { month: '2026-09', revenueTarget: 1, wonDealsTarget: 1.5 },
    {
      month: '2026-09',
      revenueTarget: 1,
      wonDealsTarget: 1,
      pipelineId: 'invalid',
    },
  ])('rejects invalid goal input: %o', (input) => {
    expect(() => parseAnalyticsGoalInput(input)).toThrow(
      InvalidAnalyticsGoalError
    );
  });
});
