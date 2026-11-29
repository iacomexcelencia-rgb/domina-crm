import type { SupabaseClient } from '@supabase/supabase-js';
import { FABRICA_ACCOUNT_ID } from '@/lib/contacts/origin-tags';
import { PAID_QUALIFICATION_OPERATION } from './paid-qualification';

type HandoffReason = 'team_support' | 'payment_review' | 'automation_failure';

export async function handoffEventSalesConversation(
  db: SupabaseClient,
  input: { accountId: string; conversationId: string; inboundAt: string },
  operation: { id: string; created_by: string },
  reason: HandoffReason,
) {
  if (input.accountId === FABRICA_ACCOUNT_ID && operation.id === PAID_QUALIFICATION_OPERATION) {
    const { data, error } = await db.rpc('record_fabi_handoff', {
      p_operation_id: operation.id,
      p_conversation_id: input.conversationId,
      p_source_at: input.inboundAt,
      p_reason: reason,
    });
    if (error) throw error;
    return data === true;
  }
  const { error } = await db.from('conversations').update({
    ai_autoreply_disabled: true,
    assigned_agent_id: operation.created_by,
  }).eq('id', input.conversationId).eq('account_id', input.accountId);
  if (error) throw error;
  return true;
}
