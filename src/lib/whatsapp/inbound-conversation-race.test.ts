import { beforeEach, describe, expect, it, vi } from 'vitest'

const maybeSingle = vi.fn()
const single = vi.fn()
const from = vi.fn()

vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({ from }),
}))

vi.mock('@/lib/automations/engine', () => ({
  runAutomationsForTrigger: vi.fn(),
}))

vi.mock('@/lib/ai/auto-reply', () => ({
  dispatchInboundToAiReply: vi.fn(),
}))

vi.mock('@/lib/flows/engine', () => ({
  dispatchInboundToFlows: vi.fn(),
}))

vi.mock('@/lib/webhooks/deliver', () => ({
  dispatchWebhookEvent: vi.fn(),
}))

import { findOrCreateConversation } from './inbound'

describe('findOrCreateConversation', () => {
  beforeEach(() => {
    vi.clearAllMocks()

    const findBuilder = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      is: vi.fn().mockReturnThis(),
      maybeSingle,
    }
    const insertBuilder = {
      insert: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      single,
    }

    from
      .mockReturnValueOnce(findBuilder)
      .mockReturnValueOnce(insertBuilder)
      .mockReturnValueOnce(findBuilder)
  })

  it('reuses the winning conversation when a parallel insert loses the race', async () => {
    maybeSingle
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({
        data: { id: 'conversation-winner', unread_count: 0 },
        error: null,
      })
    single.mockResolvedValue({
      data: null,
      error: { code: '23505', message: 'duplicate key' },
    })

    await expect(
      findOrCreateConversation('account-1', 'user-1', 'contact-1'),
    ).resolves.toEqual({
      conversation: { id: 'conversation-winner', unread_count: 0 },
      created: false,
    })
  })

  it('creates a separate conversation for the selected WhatsApp channel', async () => {
    vi.clearAllMocks()
    from.mockReset()
    const findBuilder = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      is: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    }
    const insert = vi.fn().mockReturnThis()
    const insertBuilder = {
      insert,
      select: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({
        data: { id: 'conversation-channel-2', unread_count: 0 },
        error: null,
      }),
    }
    from.mockReturnValueOnce(findBuilder).mockReturnValueOnce(insertBuilder)

    const result = await findOrCreateConversation(
      'account-1',
      'user-1',
      'contact-1',
      'channel-2',
    )

    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({ whatsapp_config_id: 'channel-2' }),
    )
    expect(result?.created).toBe(true)
  })
})
