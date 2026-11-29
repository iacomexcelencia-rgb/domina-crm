import type { SupabaseClient } from '@supabase/supabase-js'

import type { FirstInboundLeadResult } from './types'

interface ProcessFirstInboundLeadInput {
  accountId: string
  contactId: string
  conversationId: string
  messageText: string | null
  ownerUserId: string
  whatsappConfigId?: string | null
}

export async function processFirstInboundLead(
  client: Pick<SupabaseClient, 'rpc'>,
  input: ProcessFirstInboundLeadInput,
  options: { throwOnError?: boolean } = {},
): Promise<FirstInboundLeadResult | null> {
  const { data, error } = await client.rpc('process_first_inbound_lead', {
    p_account_id: input.accountId,
    p_contact_id: input.contactId,
    p_conversation_id: input.conversationId,
    p_message_text: input.messageText,
    p_owner_user_id: input.ownerUserId,
    p_whatsapp_config_id: input.whatsappConfigId || null,
  })

  if (error) {
    if (options.throwOnError) throw error
    console.error('[lead-intake] process_first_inbound_lead failed:', error)
    return null
  }

  return data as FirstInboundLeadResult
}
