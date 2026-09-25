import { describe, expect, it, vi } from 'vitest'

import { processFirstInboundLead } from './process-first-inbound'

describe('processFirstInboundLead', () => {
  it('encaminha a primeira mensagem para a RPC idempotente', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: { action: 'queued', queue_id: 'queue-id' },
      error: null,
    })

    const result = await processFirstInboundLead(
      { rpc } as never,
      {
        accountId: 'account-id',
        contactId: 'contact-id',
        conversationId: 'conversation-id',
        messageText: 'Quero saber mais',
        ownerUserId: 'owner-id',
      },
    )

    expect(rpc).toHaveBeenCalledWith('process_first_inbound_lead', {
      p_account_id: 'account-id',
      p_contact_id: 'contact-id',
      p_conversation_id: 'conversation-id',
      p_message_text: 'Quero saber mais',
      p_owner_user_id: 'owner-id',
      p_whatsapp_config_id: null,
    })
    expect(result?.action).toBe('queued')
  })

  it('não interrompe o inbound quando a RPC falha', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const result = await processFirstInboundLead(
      {
        rpc: vi.fn().mockResolvedValue({
          data: null,
          error: { message: 'temporary error' },
        }),
      } as never,
      {
        accountId: 'account-id',
        contactId: 'contact-id',
        conversationId: 'conversation-id',
        messageText: null,
        ownerUserId: 'owner-id',
      },
    )

    expect(result).toBeNull()
  })
})
