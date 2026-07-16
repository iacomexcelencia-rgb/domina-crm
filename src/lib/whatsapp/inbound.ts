import { runAutomationsForTrigger } from '@/lib/automations/engine'
import { dispatchInboundToAiReply } from '@/lib/ai/auto-reply'
import { findExistingContact, isUniqueViolation } from '@/lib/contacts/dedupe'
import { dispatchInboundToFlows } from '@/lib/flows/engine'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { dispatchWebhookEvent } from '@/lib/webhooks/deliver'
import { normalizePhone } from '@/lib/whatsapp/phone-utils'
import type { WhatsAppProvider } from '@/lib/whatsapp/providers'

const ALLOWED_CONTENT_TYPES = new Set([
  'text',
  'image',
  'document',
  'audio',
  'video',
  'location',
  'template',
  'interactive',
])

export interface NormalizedInboundMessage {
  provider: Exclude<WhatsAppProvider, 'meta'> | 'meta'
  providerMode?: 'full' | 'mirror'
  direction?: 'customer_inbound' | 'phone_outbound' | 'crm_outbound'
  accountId: string
  configOwnerUserId: string
  providerMessageId: string
  from: string
  contactName?: string | null
  timestamp?: string | number | null
  type: string
  text?: string | null
  mediaUrl?: string | null
  interactiveReplyId?: string | null
  raw?: unknown
}

type ContactRow = {
  id: string
  name?: string | null
  phone?: string | null
}

interface ContactOutcome {
  contact: ContactRow
  wasCreated: boolean
}

export async function handleNormalizedInboundMessage(
  message: NormalizedInboundMessage,
): Promise<void> {
  const senderPhone = normalizePhone(message.from)
  if (!senderPhone) return

  const contactOutcome = await findOrCreateContact(
    message.accountId,
    message.configOwnerUserId,
    senderPhone,
    message.contactName || senderPhone,
  )
  if (!contactOutcome) return
  const contactRecord = contactOutcome.contact

  const convResult = await findOrCreateConversation(
    message.accountId,
    message.configOwnerUserId,
    contactRecord.id,
  )
  if (!convResult) return
  const conversation = convResult.conversation

  if (convResult.created) {
    await dispatchWebhookEvent(
      supabaseAdmin(),
      message.accountId,
      'conversation.created',
      {
        conversation_id: conversation.id,
        contact_id: contactRecord.id,
      },
    )
  }

  const contentType = ALLOWED_CONTENT_TYPES.has(message.type)
    ? message.type
    : message.mediaUrl
      ? 'document'
      : 'text'
  const createdAt = normalizeProviderTimestamp(message.timestamp)
  const contentText = message.text || null
  const direction = message.direction || 'customer_inbound'

  if (direction === 'phone_outbound') {
    await persistPhoneOutboundMessage({
      message,
      contactId: contactRecord.id,
      conversationId: conversation.id,
      contentType,
      contentText,
      createdAt,
    })
    return
  }

  const { count: priorCustomerMsgCount } = await supabaseAdmin()
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', conversation.id)
    .eq('sender_type', 'customer')
  const isFirstInboundMessage = (priorCustomerMsgCount ?? 0) === 0

  const { error: msgError } = await supabaseAdmin().from('messages').insert({
    conversation_id: conversation.id,
    sender_type: 'customer',
    content_type: contentType,
    content_text: contentText,
    media_url: message.mediaUrl || null,
    message_id: message.providerMessageId,
    status: 'delivered',
    created_at: createdAt,
    interactive_reply_id: message.interactiveReplyId || null,
    provider: message.provider,
    provider_direction: 'customer_inbound',
    provider_payload: message.raw || null,
  })

  if (msgError) {
    console.error('[whatsapp/inbound] error inserting message:', msgError)
    return
  }

  await supabaseAdmin()
    .from('conversations')
    .update({
      last_message_text: contentText || `[${contentType}]`,
      last_message_at: new Date().toISOString(),
      unread_count: (conversation.unread_count || 0) + 1,
      updated_at: new Date().toISOString(),
    })
    .eq('id', conversation.id)

  await flagBroadcastReplyIfAny(message.accountId, contactRecord.id)

  if (message.providerMode === 'mirror') {
    await dispatchWebhookEvent(
      supabaseAdmin(),
      message.accountId,
      'message.received',
      {
        conversation_id: conversation.id,
        contact_id: contactRecord.id,
        whatsapp_message_id: message.providerMessageId,
        provider: message.provider,
        provider_mode: 'mirror',
        content_type: contentType,
        text: contentText,
      },
    )
    return
  }

  const flowResult = await dispatchInboundToFlows({
    accountId: message.accountId,
    userId: message.configOwnerUserId,
    contactId: contactRecord.id,
    conversationId: conversation.id,
    message: message.interactiveReplyId
      ? {
          kind: 'interactive_reply',
          reply_id: message.interactiveReplyId,
          reply_title: contentText ?? '',
          meta_message_id: message.providerMessageId,
        }
      : {
          kind: 'text',
          text: contentText ?? '',
          meta_message_id: message.providerMessageId,
        },
    isFirstInboundMessage,
  })

  const flowConsumed = flowResult.consumed
  const inboundText = contentText ?? ''
  const automationTriggers: (
    | 'new_contact_created'
    | 'first_inbound_message'
    | 'new_message_received'
    | 'keyword_match'
  )[] = []

  if (!flowConsumed) {
    automationTriggers.push('new_message_received', 'keyword_match')
  }
  if (contactOutcome.wasCreated) automationTriggers.unshift('new_contact_created')
  if (isFirstInboundMessage) automationTriggers.unshift('first_inbound_message')

  for (const triggerType of automationTriggers) {
    runAutomationsForTrigger({
      accountId: message.accountId,
      triggerType,
      contactId: contactRecord.id,
      context: {
        message_text: inboundText,
        conversation_id: conversation.id,
      },
    }).catch((err) => console.error('[automations] dispatch failed:', err))
  }

  if (!flowConsumed && !message.interactiveReplyId && inboundText.trim()) {
    await dispatchInboundToAiReply({
      accountId: message.accountId,
      conversationId: conversation.id,
      contactId: contactRecord.id,
      configOwnerUserId: message.configOwnerUserId,
    })
  }

  await dispatchWebhookEvent(
    supabaseAdmin(),
    message.accountId,
    'message.received',
    {
      conversation_id: conversation.id,
      contact_id: contactRecord.id,
      whatsapp_message_id: message.providerMessageId,
      provider: message.provider,
      content_type: contentType,
      text: contentText,
    },
  )
}

async function persistPhoneOutboundMessage(args: {
  message: NormalizedInboundMessage
  contactId: string
  conversationId: string
  contentType: string
  contentText: string | null
  createdAt: string
}) {
  const { message, contactId, conversationId, contentType, contentText, createdAt } =
    args

  const { error: msgError } = await supabaseAdmin().from('messages').insert({
    conversation_id: conversationId,
    sender_type: 'agent',
    content_type: contentType,
    content_text: contentText,
    media_url: message.mediaUrl || null,
    message_id: message.providerMessageId,
    status: 'delivered',
    created_at: createdAt,
    interactive_reply_id: message.interactiveReplyId || null,
    provider: message.provider,
    provider_direction: 'phone_outbound',
    provider_payload: message.raw || null,
  })

  if (msgError) {
    console.error('[whatsapp/inbound] error inserting mirrored outbound:', msgError)
    return
  }

  await supabaseAdmin()
    .from('conversations')
    .update({
      last_message_text: contentText || `[${contentType}]`,
      last_message_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', conversationId)

  await dispatchWebhookEvent(
    supabaseAdmin(),
    message.accountId,
    'message.mirrored_outbound',
    {
      conversation_id: conversationId,
      contact_id: contactId,
      whatsapp_message_id: message.providerMessageId,
      provider: message.provider,
      provider_mode: message.providerMode || 'mirror',
      content_type: contentType,
      text: contentText,
    },
  )
}

export async function handleProviderStatusUpdate(args: {
  providerMessageId: string
  status: string
}): Promise<void> {
  await supabaseAdmin()
    .from('messages')
    .update({ status: args.status })
    .eq('message_id', args.providerMessageId)
}

function normalizeProviderTimestamp(value: string | number | null | undefined) {
  if (!value) return new Date().toISOString()
  if (typeof value === 'number') {
    return new Date(value > 9999999999 ? value : value * 1000).toISOString()
  }
  const asNumber = Number(value)
  if (Number.isFinite(asNumber)) {
    return new Date(asNumber > 9999999999 ? asNumber : asNumber * 1000).toISOString()
  }
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime())
    ? new Date().toISOString()
    : parsed.toISOString()
}

async function flagBroadcastReplyIfAny(accountId: string, contactId: string) {
  try {
    const { data: recs, error } = await supabaseAdmin()
      .from('broadcast_recipients')
      .select('id, status, broadcast_id, broadcasts!inner(account_id)')
      .eq('contact_id', contactId)
      .eq('broadcasts.account_id', accountId)
      .in('status', ['sent', 'delivered', 'read'])
      .order('created_at', { ascending: false })
      .limit(1)

    if (error || !recs || recs.length === 0) return

    await supabaseAdmin()
      .from('broadcast_recipients')
      .update({
        status: 'replied',
        replied_at: new Date().toISOString(),
      })
      .eq('id', recs[0].id)
  } catch (err) {
    console.error('[whatsapp/inbound] flagBroadcastReplyIfAny failed:', err)
  }
}

async function findOrCreateContact(
  accountId: string,
  configOwnerUserId: string,
  phone: string,
  name: string,
): Promise<ContactOutcome | null> {
  const existingContact = await findExistingContact(
    supabaseAdmin(),
    accountId,
    phone,
  )

  if (existingContact) {
    if (name && name !== existingContact.name) {
      await supabaseAdmin()
        .from('contacts')
        .update({ name, updated_at: new Date().toISOString() })
        .eq('id', existingContact.id)
    }
    return { contact: existingContact as ContactRow, wasCreated: false }
  }

  const { data: newContact, error: createError } = await supabaseAdmin()
    .from('contacts')
    .insert({
      account_id: accountId,
      user_id: configOwnerUserId,
      phone,
      name: name || phone,
    })
    .select()
    .single()

  if (createError) {
    if (isUniqueViolation(createError)) {
      const raced = await findExistingContact(supabaseAdmin(), accountId, phone)
      if (raced) return { contact: raced as ContactRow, wasCreated: false }
    }
    console.error('[whatsapp/inbound] error creating contact:', createError)
    return null
  }

  return { contact: newContact as ContactRow, wasCreated: true }
}

async function findOrCreateConversation(
  accountId: string,
  configOwnerUserId: string,
  contactId: string,
) {
  const { data: existing, error: findError } = await supabaseAdmin()
    .from('conversations')
    .select('*')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .single()

  if (!findError && existing) {
    return { conversation: existing, created: false }
  }

  const { data: newConv, error: createError } = await supabaseAdmin()
    .from('conversations')
    .insert({
      account_id: accountId,
      user_id: configOwnerUserId,
      contact_id: contactId,
    })
    .select()
    .single()

  if (createError) {
    console.error('[whatsapp/inbound] error creating conversation:', createError)
    return null
  }

  return { conversation: newConv, created: true }
}
