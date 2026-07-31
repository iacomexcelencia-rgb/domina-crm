import type { SupabaseClient } from '@supabase/supabase-js'

import type { FirstInboundLeadResult } from './types'

interface ProcessFirstInboundLeadInput {
  accountId: string
  contactId: string
  conversationId: string
  messageText: string | null
  ownerUserId: string
}

export async function processFirstInboundLead(
  client: Pick<SupabaseClient, 'rpc'>,
  input: ProcessFirstInboundLeadInput,
): Promise<FirstInboundLeadResult | null> {
  const { data, error } = await client.rpc('process_first_inbound_lead', {
    p_account_id: input.accountId,
    p_contact_id: input.contactId,
    p_conversation_id: input.conversationId,
    p_message_text: input.messageText,
    p_owner_user_id: input.ownerUserId,
  })

  if (error) {
    console.error('[lead-intake] process_first_inbound_lead failed:', error)
    return null
  }

  return data as FirstInboundLeadResult
}
