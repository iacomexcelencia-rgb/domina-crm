import { describe, expect, it } from 'vitest';

import {
  AUTOMATIC_AI_ACTIONS,
  HUMAN_CONFIRMATION_AI_ACTIONS,
  canAiExecuteAutomatically,
  snapshotMessage,
} from './crm-intelligence';

describe('managed AI CRM safety', () => {
  it('allows only the four approved low-risk automatic actions', () => {
    expect(AUTOMATIC_AI_ACTIONS).toEqual([
      'fill_empty_fields',
      'create_task',
      'update_score',
      'assign_responsible',
    ]);
    for (const action of AUTOMATIC_AI_ACTIONS) {
      expect(canAiExecuteAutomatically(action)).toBe(true);
    }
    for (const action of HUMAN_CONFIRMATION_AI_ACTIONS) {
      expect(canAiExecuteAutomatically(action)).toBe(false);
    }
  });

  it('labels the CRM snapshot as read-only data', () => {
    const message = snapshotMessage({
      generatedAt: '2026-09-25T00:00:00.000Z',
      periodStart: '2026-08-26T00:00:00.000Z',
      totals: {
        contacts: 1,
        openDeals: 2,
        wonDealsInPeriod: 3,
        lostDealsInPeriod: 4,
        overdueTasks: 5,
        openConversations: 6,
      },
      pipeline: [],
      recentDeals: [],
    });
    expect(message).toContain('SOMENTE LEITURA');
    expect(message).toContain('"openDeals":2');
  });
});
