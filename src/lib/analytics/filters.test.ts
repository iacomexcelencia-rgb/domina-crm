import { describe, expect, it } from 'vitest';

import {
  analyticsRpcParams,
  defaultAnalyticsRange,
  InvalidAnalyticsFiltersError,
  parseAnalyticsFilters,
} from './filters';

describe('advanced analytics filters', () => {
  const now = new Date('2026-09-25T12:00:00.000Z');

  it('defaults to an inclusive 30-day range', () => {
    expect(defaultAnalyticsRange(now)).toEqual({
      from: '2026-08-27',
      to: '2026-09-25',
    });
    expect(parseAnalyticsFilters(new URLSearchParams(), now)).toMatchObject({
      from: '2026-08-27',
      to: '2026-09-25',
      pipelineId: null,
      assigneeId: null,
      origin: null,
      channel: null,
    });
  });

  it('accepts scoped filters and maps them to the RPC contract', () => {
    const filters = parseAnalyticsFilters(
      new URLSearchParams({
        from: '2026-09-01',
        to: '2026-09-25',
        pipelineId: '123e4567-e89b-42d3-a456-426614174000',
        assigneeId: '223e4567-e89b-42d3-a456-426614174000',
        origin: 'radar',
        channel: 'whatsapp:323e4567-e89b-42d3-a456-426614174000',
      }),
      now
    );

    expect(analyticsRpcParams('account-id', filters)).toEqual({
      target_account_id: 'account-id',
      target_date_from: '2026-09-01',
      target_date_to: '2026-09-25',
      target_pipeline_id: '123e4567-e89b-42d3-a456-426614174000',
      target_assignee_id: '223e4567-e89b-42d3-a456-426614174000',
      target_origin: 'radar',
      target_channel: 'whatsapp:323e4567-e89b-42d3-a456-426614174000',
    });
  });

  it.each([
    { from: '2026/09/01', to: '2026-09-25' },
    { from: '2026-09-25', to: '2026-09-01' },
    { from: '2024-01-01', to: '2026-09-25' },
    { origin: 'invented' },
    { pipelineId: 'not-a-uuid' },
  ])('rejects invalid filters: %o', (params) => {
    expect(() =>
      parseAnalyticsFilters(
        new URLSearchParams(params as unknown as Record<string, string>),
        now
      )
    ).toThrow(InvalidAnalyticsFiltersError);
  });
});
