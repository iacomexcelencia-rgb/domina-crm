import { describe, expect, it } from 'vitest';
import {
  findQueueStage,
  humanAttendanceReason,
  indexQueueDeals,
  type QueueDeal,
  type QueueStage,
} from './conversation-badges';

const conversation = {
  id: 'thread',
  contact_id: 'lead',
  whatsapp_config_id: 'whatsapp',
};
const deal = (overrides: Partial<QueueDeal>): QueueDeal => ({
  id: 'deal',
  contact_id: 'lead',
  conversation_id: null,
  whatsapp_config_id: null,
  stage_id: 'new',
  status: 'open',
  ...overrides,
});
const stages = new Map([
  [
    'new',
    { id: 'new', name: 'Novo lead', color: '#365fff', pipeline: 'Vendas' },
  ],
  [
    'proposal',
    { id: 'proposal', name: 'Proposta', color: '#369055', pipeline: 'Vendas' },
  ],
] as [string, QueueStage][]);

describe('inbox badges', () => {
  it('shows an open deal linked to the conversation ahead of newer deals of the contact', () => {
    const deals = indexQueueDeals([
      deal({ id: 'newer', whatsapp_config_id: 'whatsapp' }),
      deal({ id: 'linked', conversation_id: 'thread', stage_id: 'proposal' }),
    ]);
    expect(findQueueStage(conversation, deals, stages)?.name).toBe('Proposta');
  });

  it('prefers an open deal on this WhatsApp over concluded or unrelated deals', () => {
    const deals = indexQueueDeals([
      deal({ id: 'closed', conversation_id: 'thread', status: 'won' }),
      deal({ id: 'different-channel', whatsapp_config_id: 'other' }),
      deal({
        id: 'same-channel',
        whatsapp_config_id: 'whatsapp',
        stage_id: 'proposal',
      }),
      deal({ id: 'foreign', contact_id: 'someone-else' }),
    ]);
    expect(findQueueStage(conversation, deals, stages)?.id).toBe('proposal');
    expect(
      findQueueStage(
        { ...conversation, id: 'another', contact_id: 'no-deal' },
        deals,
        stages
      )
    ).toBeNull();
  });

  it('respects actual agent activation and the conversation handoff or pause', () => {
    const now = Date.parse('2026-11-22T17:00:00Z');
    const assigned = { ...conversation, assigned_agent_id: 'person' };
    const paused = { ...conversation, ai_paused_until: '2026-11-22T17:05:00Z' };
    const event = {
      general: false,
      eventChannels: new Map([['whatsapp', true]]),
    };
    expect(
      humanAttendanceReason(
        assigned,
        { ...event, eventChannels: new Map() },
        now
      )
    ).toBeNull();
    expect(
      humanAttendanceReason(
        assigned,
        { general: true, eventChannels: new Map([['whatsapp', false]]) },
        now
      )
    ).toBeNull();
    expect(humanAttendanceReason(assigned, event, now)).toContain('atribuída');
    expect(
      humanAttendanceReason(
        { ...conversation, ai_autoreply_disabled: true },
        event,
        now
      )
    ).toContain('desativada');
    expect(humanAttendanceReason(paused, event, now)).toContain('pausada');
    expect(humanAttendanceReason(paused, event, now + 6 * 60_000)).toBeNull();
    expect(humanAttendanceReason(conversation, event, now)).toBeNull();
  });
});
