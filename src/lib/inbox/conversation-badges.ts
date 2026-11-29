import type { Conversation } from '@/types';

export type QueueDeal = {
  id: string;
  contact_id: string | null;
  conversation_id: string | null;
  whatsapp_config_id: string | null;
  stage_id: string;
  status: string | null;
};

export type QueueStage = {
  id: string;
  name: string;
  color: string | null;
  pipeline: string | null;
};

export type QueueAgentConfig = {
  general: boolean;
  eventChannels: ReadonlyMap<string, boolean>;
};

export function indexQueueDeals(deals: QueueDeal[]) {
  const byContact = new Map<string, QueueDeal[]>();
  const byConversation = new Map<string, QueueDeal[]>();
  function add(
    index: Map<string, QueueDeal[]>,
    id: string | null,
    deal: QueueDeal
  ) {
    if (!id) return;
    const matches = index.get(id);
    if (matches) matches.push(deal);
    else index.set(id, [deal]);
  }
  for (const deal of deals) {
    add(byContact, deal.contact_id, deal);
    add(byConversation, deal.conversation_id, deal);
  }
  return { byContact, byConversation };
}

export function findQueueStage(
  conversation: Pick<Conversation, 'id' | 'contact_id' | 'whatsapp_config_id'>,
  deals: ReturnType<typeof indexQueueDeals>,
  stages: ReadonlyMap<string, QueueStage>
): QueueStage | null {
  const linked = deals.byConversation.get(conversation.id) ?? [];
  const contactDeals = deals.byContact.get(conversation.contact_id) ?? [];
  const onChannel = conversation.whatsapp_config_id
    ? contactDeals.filter(
        (deal) => deal.whatsapp_config_id === conversation.whatsapp_config_id
      )
    : [];
  // Lists are already ordered by creation date, newest first.
  for (const openOnly of [true, false]) {
    for (const matches of [linked, onChannel, contactDeals]) {
      const match = matches.find(
        (deal) =>
          (!openOnly || deal.status === null || deal.status === 'open') &&
          stages.has(deal.stage_id)
      );
      if (match) return stages.get(match.stage_id) ?? null;
    }
  }
  return null;
}

export function humanAttendanceReason(
  conversation: Pick<
    Conversation,
    | 'whatsapp_config_id'
    | 'assigned_agent_id'
    | 'ai_autoreply_disabled'
    | 'ai_paused_until'
  >,
  agents: QueueAgentConfig,
  now: number
): string | null {
  const eventAgent = conversation.whatsapp_config_id
    ? agents.eventChannels.get(conversation.whatsapp_config_id)
    : undefined;
  // A running event owns this channel even if its AI is paused globally.
  if (!(eventAgent ?? agents.general)) return null;
  if (conversation.assigned_agent_id)
    return 'Conversa atribuída a um atendente.';
  if (conversation.ai_autoreply_disabled)
    return 'IA desativada nesta conversa.';
  if (
    conversation.ai_paused_until &&
    Date.parse(conversation.ai_paused_until) > now
  ) {
    return 'IA pausada temporariamente nesta conversa.';
  }
  return null;
}
