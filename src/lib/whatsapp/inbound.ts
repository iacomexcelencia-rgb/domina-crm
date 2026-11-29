import { runAutomationsForTrigger } from '@/lib/automations/engine';
import { dispatchInboundToAiReply } from '@/lib/ai/auto-reply';
import { handleEventSalesInbound } from '@/lib/event-sales/inbound';
import { findExistingContact, isUniqueViolation } from '@/lib/contacts/dedupe';
import {
  isPaidTrafficFirstInbound,
  PAID_TRAFFIC_TAG,
  tagContactOrigin,
} from '@/lib/contacts/origin-tags';
import { dispatchInboundToFlows } from '@/lib/flows/engine';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { processFirstInboundLead } from '@/lib/lead-intake/process-first-inbound';
import { dispatchWebhookEvent } from '@/lib/webhooks/deliver';
import { normalizePhone } from '@/lib/whatsapp/phone-utils';
import type { WhatsAppProvider } from '@/lib/whatsapp/providers';

const ALLOWED_CONTENT_TYPES = new Set([
  'text',
  'image',
  'document',
  'audio',
  'video',
  'location',
  'template',
  'interactive',
]);

export interface NormalizedInboundMessage {
  provider: Exclude<WhatsAppProvider, 'meta'> | 'meta';
  providerMode?: 'full' | 'mirror';
  direction?: 'customer_inbound' | 'phone_outbound' | 'crm_outbound';
  accountId: string;
  whatsappConfigId?: string | null;
  configOwnerUserId: string;
  providerMessageId: string;
  from: string;
  contactName?: string | null;
  contactNameSource?: 'peer_profile' | 'address_book' | null;
  providerAccountName?: string | null;
  timestamp?: string | number | null;
  type: string;
  text?: string | null;
  mediaUrl?: string | null;
  mediaStoragePath?: string | null;
  mediaMimeType?: string | null;
  mediaFilename?: string | null;
  mediaSizeBytes?: number | null;
  interactiveReplyId?: string | null;
  raw?: unknown;
}

export interface NormalizedContactNameUpdate {
  accountId: string;
  whatsappConfigId?: string | null;
  phone: string;
  contactName: string;
  contactNameSource: 'peer_profile' | 'address_book';
  providerAccountName?: string | null;
}

type ContactRow = {
  id: string;
  name?: string | null;
  phone?: string | null;
};

interface ContactOutcome {
  contact: ContactRow;
  wasCreated: boolean;
}

export async function handleNormalizedInboundMessage(
  message: NormalizedInboundMessage,
  receipt?: { eventId: string; workerId: string; step: (name: string, task: () => Promise<unknown>) => Promise<void> },
): Promise<void> {
  const senderPhone = normalizePhone(message.from);
  if (!senderPhone) return;

  const contactOutcome = await findOrCreateContact(
    message.accountId,
    message.configOwnerUserId,
    senderPhone,
    message.contactName,
    {
      contactNameSource: message.contactNameSource,
      providerAccountName: message.providerAccountName,
    }
  );
  if (!contactOutcome) {
    if (receipt) throw new Error('Contact persistence failed');
    return;
  }
  const contactRecord = contactOutcome.contact;

  const convResult = await findOrCreateConversation(
    message.accountId,
    message.configOwnerUserId,
    contactRecord.id,
    message.whatsappConfigId || null
  );
  if (!convResult) {
    if (receipt) throw new Error('Conversation persistence failed');
    return;
  }
  const conversation = convResult.conversation;

  if (convResult.created) {
    await dispatchWebhookEvent(
      supabaseAdmin(),
      message.accountId,
      'conversation.created',
      {
        conversation_id: conversation.id,
        contact_id: contactRecord.id,
      }
    );
  }

  const contentType = ALLOWED_CONTENT_TYPES.has(message.type)
    ? message.type
    : message.mediaUrl
      ? 'document'
      : 'text';
  const createdAt = normalizeProviderTimestamp(message.timestamp);
  const contentText = message.text || null;
  const direction = message.direction || 'customer_inbound';
  let isFirstInboundMessage = false;
  if (receipt) {
    const { data: stored, error } = await supabaseAdmin().rpc('persist_mirror_inbound_message', {
      p_event_id: receipt.eventId, p_worker_id: receipt.workerId,
      p_message: {
        conversation_id: conversation.id, content_type: contentType, content_text: contentText,
        media_url: message.mediaUrl || null, media_storage_path: message.mediaStoragePath || null,
        media_mime_type: message.mediaMimeType || null, media_filename: message.mediaFilename || null,
        media_size_bytes: message.mediaSizeBytes || null, created_at: createdAt,
        interactive_reply_id: message.interactiveReplyId || null,
      },
    });
    if (error || !stored) throw error ?? new Error('Message persistence failed');
    if (stored.legacy) return;
    isFirstInboundMessage = stored.first_inbound;
    if (direction === 'phone_outbound') {
      await receipt.step('outbound_webhook', () => dispatchWebhookEvent(supabaseAdmin(), message.accountId,
        'message.mirrored_outbound', { conversation_id:conversation.id,contact_id:contactRecord.id,
          whatsapp_message_id:message.providerMessageId,provider:message.provider,
          provider_mode:'mirror',content_type:contentType,text:contentText }));
      return;
    }
  }

  if (direction === 'phone_outbound') {
    await persistPhoneOutboundMessage({
      message,
      contactId: contactRecord.id,
      conversationId: conversation.id,
      contentType,
      contentText,
      createdAt,
    });
    return;
  }

  if (!receipt) {
  // A webhook may be retried after the database committed but Vercel timed
  // out. Never create a second customer turn for that same provider message.
  const { data: duplicateInbound, error: duplicateError } = await supabaseAdmin()
    .from('messages').select('id')
    .eq('conversation_id', conversation.id)
    .eq('message_id', message.providerMessageId)
    .eq('sender_type', 'customer').limit(1).maybeSingle();
  if (duplicateError) throw duplicateError;
  if (duplicateInbound) return;

  const { count: priorCustomerMsgCount } = await supabaseAdmin()
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', conversation.id)
    .eq('sender_type', 'customer');
  isFirstInboundMessage = (priorCustomerMsgCount ?? 0) === 0;

  const { error: msgError } = await supabaseAdmin()
    .from('messages')
    .insert({
      conversation_id: conversation.id,
      sender_type: 'customer',
      content_type: contentType,
      content_text: contentText,
      media_url: message.mediaUrl || null,
      media_storage_path: message.mediaStoragePath || null,
      media_mime_type: message.mediaMimeType || null,
      media_filename: message.mediaFilename || null,
      media_size_bytes: message.mediaSizeBytes || null,
      message_id: message.providerMessageId,
      status: 'delivered',
      created_at: createdAt,
      interactive_reply_id: message.interactiveReplyId || null,
      provider: message.provider,
      provider_direction: 'customer_inbound',
      provider_payload: message.raw || null,
    });

  if (msgError) {
    console.error('[whatsapp/inbound] error inserting message:', msgError);
    return;
  }

  await supabaseAdmin()
    .from('conversations')
    .update({
      last_message_text: contentText || `[${contentType}]`,
      last_message_at: new Date().toISOString(),
      unread_count: (conversation.unread_count || 0) + 1,
      updated_at: new Date().toISOString(),
    })
    .eq('id', conversation.id);
  }

  await flagBroadcastReplyIfAny(message.accountId, contactRecord.id);

  if (isPaidTrafficFirstInbound({
    isFirstInbound: isFirstInboundMessage,
    text: contentText,
    raw: message.raw,
  })) {
    try {
      await tagContactOrigin(supabaseAdmin(), {
        accountId: message.accountId,
        contactId: contactRecord.id,
        tagName: PAID_TRAFFIC_TAG,
      });
    } catch (error) {
      // Origin classification must never block the customer's message or Fabi.
      console.error('[whatsapp/inbound] paid traffic tag failed:', error);
    }
  }

  const eventSalesHandled = await handleEventSalesInbound({
    accountId: message.accountId,
    whatsappConfigId: message.whatsappConfigId || null,
    contactId: contactRecord.id,
    conversationId: conversation.id,
    ownerUserId: message.configOwnerUserId,
    text: contentText,
    contentType,
    inboundAt: createdAt,
  });

  if (eventSalesHandled) {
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
      }
    );
    return;
  }

  if (isFirstInboundMessage) {
    const intake = () => processFirstInboundLead(supabaseAdmin(), {
      accountId: message.accountId,
      contactId: contactRecord.id,
      conversationId: conversation.id,
      messageText: contentText,
      ownerUserId: message.configOwnerUserId,
      whatsappConfigId: message.whatsappConfigId || null,
    }, { throwOnError: Boolean(receipt) });
    if (receipt) await receipt.step('lead_intake', intake);
    else await intake();
  }

  if (message.providerMode === 'mirror') {
    if (receipt && direction === 'customer_inbound' && contentType === 'text' && contentText?.trim()) {
      await receipt.step('managed_ai_reply', () => dispatchInboundToAiReply({
        accountId: message.accountId, conversationId: conversation.id, contactId: contactRecord.id,
        configOwnerUserId: message.configOwnerUserId, mirrorReceipt: { id: receipt.eventId, workerId: receipt.workerId },
      }));
    }
    const webhook = () => dispatchWebhookEvent(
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
      }
    );
    if (receipt) await receipt.step('inbound_webhook', webhook);
    else await webhook();
    return;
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
  });

  const flowConsumed = flowResult.consumed;
  const inboundText = contentText ?? '';
  const automationTriggers: (
    | 'new_contact_created'
    | 'first_inbound_message'
    | 'new_message_received'
    | 'keyword_match'
  )[] = [];

  if (!flowConsumed) {
    automationTriggers.push('new_message_received', 'keyword_match');
  }
  if (contactOutcome.wasCreated)
    automationTriggers.unshift('new_contact_created');
  if (isFirstInboundMessage)
    automationTriggers.unshift('first_inbound_message');

  for (const triggerType of automationTriggers) {
    runAutomationsForTrigger({
      accountId: message.accountId,
      triggerType,
      contactId: contactRecord.id,
      context: {
        message_text: inboundText,
        conversation_id: conversation.id,
      },
    }).catch((err) => console.error('[automations] dispatch failed:', err));
  }

  if (!flowConsumed && !message.interactiveReplyId && inboundText.trim()) {
    await dispatchInboundToAiReply({
      accountId: message.accountId,
      conversationId: conversation.id,
      contactId: contactRecord.id,
      configOwnerUserId: message.configOwnerUserId,
    });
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
    }
  );
}

export async function handleNormalizedContactNameUpdate(
  update: NormalizedContactNameUpdate
): Promise<'updated' | 'unchanged' | 'missing' | 'invalid'> {
  const phone = normalizePhone(update.phone);
  const contactName = update.contactName?.trim();
  if (!phone || !contactName) return 'invalid';

  const existingContact = await findExistingContact(
    supabaseAdmin(),
    update.accountId,
    phone,
    { throwOnError: true }
  );
  if (!existingContact) return 'missing';

  if (
    !shouldUpdateAutomaticContactName({
      currentName: existingContact.name,
      suggestedName: contactName,
      phone,
      contactNameSource: update.contactNameSource,
      providerAccountName: update.providerAccountName,
    })
  ) {
    return 'unchanged';
  }

  const { error } = await supabaseAdmin()
    .from('contacts')
    .update({ name: contactName, updated_at: new Date().toISOString() })
    .eq('id', existingContact.id);

  if (error) {
    console.error(
      '[whatsapp/inbound] error updating mirrored contact name:',
      error
    );
    throw error;
  }

  return 'updated';
}

async function persistPhoneOutboundMessage(args: {
  message: NormalizedInboundMessage;
  contactId: string;
  conversationId: string;
  contentType: string;
  contentText: string | null;
  createdAt: string;
}) {
  const {
    message,
    contactId,
    conversationId,
    contentType,
    contentText,
    createdAt,
  } = args;

  const { data: existing } = await supabaseAdmin()
    .from('messages')
    .select('id')
    .eq('conversation_id', conversationId)
    .eq('message_id', message.providerMessageId)
    .maybeSingle();

  if (existing) {
    await supabaseAdmin()
      .from('messages')
      .update({ status: 'delivered' })
      .eq('id', existing.id);
    return;
  }

  const { error: msgError } = await supabaseAdmin()
    .from('messages')
    .insert({
      conversation_id: conversationId,
      sender_type: 'agent',
      content_type: contentType,
      content_text: contentText,
      media_url: message.mediaUrl || null,
      media_storage_path: message.mediaStoragePath || null,
      media_mime_type: message.mediaMimeType || null,
      media_filename: message.mediaFilename || null,
      media_size_bytes: message.mediaSizeBytes || null,
      message_id: message.providerMessageId,
      status: 'delivered',
      created_at: createdAt,
      interactive_reply_id: message.interactiveReplyId || null,
      provider: message.provider,
      provider_direction: 'phone_outbound',
      provider_payload: message.raw || null,
    });

  if (msgError) {
    console.error(
      '[whatsapp/inbound] error inserting mirrored outbound:',
      msgError
    );
    return;
  }

  await supabaseAdmin()
    .from('conversations')
    .update({
      last_message_text: contentText || `[${contentType}]`,
      last_message_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', conversationId);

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
    }
  );
}

export async function handleProviderStatusUpdate(args: {
  providerMessageId: string;
  status: string;
}): Promise<void> {
  await supabaseAdmin()
    .from('messages')
    .update({ status: args.status })
    .eq('message_id', args.providerMessageId);
}

function normalizeProviderTimestamp(value: string | number | null | undefined) {
  if (!value) return new Date().toISOString();
  if (typeof value === 'number') {
    return new Date(value > 9999999999 ? value : value * 1000).toISOString();
  }
  const asNumber = Number(value);
  if (Number.isFinite(asNumber)) {
    return new Date(
      asNumber > 9999999999 ? asNumber : asNumber * 1000
    ).toISOString();
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? new Date().toISOString()
    : parsed.toISOString();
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
      .limit(1);

    if (error || !recs || recs.length === 0) return;

    await supabaseAdmin()
      .from('broadcast_recipients')
      .update({
        status: 'replied',
        replied_at: new Date().toISOString(),
      })
      .eq('id', recs[0].id);
  } catch (err) {
    console.error('[whatsapp/inbound] flagBroadcastReplyIfAny failed:', err);
  }
}

async function findOrCreateContact(
  accountId: string,
  configOwnerUserId: string,
  phone: string,
  name: string | null | undefined,
  options: {
    contactNameSource?: NormalizedInboundMessage['contactNameSource'];
    providerAccountName?: string | null;
  } = {}
): Promise<ContactOutcome | null> {
  const existingContact = await findExistingContact(
    supabaseAdmin(),
    accountId,
    phone,
    { throwOnError: true }
  );

  if (existingContact) {
    if (
      shouldUpdateAutomaticContactName({
        currentName: existingContact.name,
        suggestedName: name,
        phone,
        contactNameSource: options.contactNameSource,
        providerAccountName: options.providerAccountName,
      })
    ) {
      const { error: nameError } = await supabaseAdmin()
        .from('contacts')
        .update({ name: name!.trim(), updated_at: new Date().toISOString() })
        .eq('id', existingContact.id);
      if (nameError) throw nameError;
      existingContact.name = name!.trim();
    }
    return { contact: existingContact as ContactRow, wasCreated: false };
  }

  const { data: newContact, error: createError } = await supabaseAdmin()
    .from('contacts')
    .insert({
      account_id: accountId,
      user_id: configOwnerUserId,
      phone,
      name: name?.trim() || phone,
    })
    .select()
    .single();

  if (createError) {
    if (isUniqueViolation(createError)) {
      const raced = await findExistingContact(
        supabaseAdmin(),
        accountId,
        phone,
        { throwOnError: true }
      );
      if (raced) return { contact: raced as ContactRow, wasCreated: false };
    }
    console.error('[whatsapp/inbound] error creating contact:', createError);
    return null;
  }

  return { contact: newContact as ContactRow, wasCreated: true };
}

export function shouldUpdateAutomaticContactName(args: {
  currentName: string | null | undefined;
  suggestedName: string | null | undefined;
  phone: string;
  contactNameSource?: NormalizedInboundMessage['contactNameSource'];
  providerAccountName?: string | null;
}) {
  const currentName = args.currentName?.trim() || '';
  const suggestedName = args.suggestedName?.trim() || '';
  if (!suggestedName || suggestedName === currentName) return false;

  const normalizedPhone = normalizePhone(args.phone);
  const currentAsPhone = normalizePhone(currentName);
  // Legacy imports can store a privacy-masked phone as the contact name
  // (for example "+55∙∙∙∙∙∙∙∙38"). That is not a manually chosen name.
  const maskedPhone = currentName.replace(/[\s()+.-]/g, '');
  const maskParts = maskedPhone.match(/^(\d{1,4})[∙·•⋅…*xX]{2,}(\d{2,4})$/);
  const isMaskedPhonePlaceholder = Boolean(
    normalizedPhone &&
      maskParts &&
      normalizedPhone.startsWith(maskParts[1]) &&
      normalizedPhone.endsWith(maskParts[2])
  );
  const isPhonePlaceholder =
    !currentName ||
    isMaskedPhonePlaceholder ||
    Boolean(
      normalizedPhone && currentAsPhone && normalizedPhone === currentAsPhone
    );

  if (isPhonePlaceholder) return true;

  const providerAccountName = args.providerAccountName?.trim();
  const currentIsProviderAccount =
    Boolean(providerAccountName) &&
    currentName.localeCompare(providerAccountName!, undefined, {
      sensitivity: 'accent',
    }) === 0;

  const hasTrustedPeerName =
    args.contactNameSource === 'address_book' ||
    args.contactNameSource === 'peer_profile';

  return hasTrustedPeerName && currentIsProviderAccount;
}

export async function findOrCreateConversation(
  accountId: string,
  configOwnerUserId: string,
  contactId: string,
  whatsappConfigId: string | null = null
) {
  const findExisting = async () => {
    let query = supabaseAdmin()
      .from('conversations')
      .select('*')
      .eq('account_id', accountId)
      .eq('contact_id', contactId);
    query = whatsappConfigId
      ? query.eq('whatsapp_config_id', whatsappConfigId)
      : query.is('whatsapp_config_id', null);
    return query.maybeSingle();
  };

  const { data: existing, error: findError } = await findExisting();
  if (findError) {
    console.error('[whatsapp/inbound] error finding conversation:', findError);
    return null;
  }
  if (existing) {
    return { conversation: existing, created: false };
  }

  const { data: newConv, error: createError } = await supabaseAdmin()
    .from('conversations')
    .insert({
      account_id: accountId,
      user_id: configOwnerUserId,
      contact_id: contactId,
      whatsapp_config_id: whatsappConfigId,
    })
    .select()
    .single();

  if (createError) {
    // Text and media events from the same WhatsApp sync can arrive in
    // parallel. The database unique key elects one creator; every racing
    // request reuses the conversation that won instead of fragmenting chat.
    if (isUniqueViolation(createError)) {
      const { data: raced, error: raceFindError } = await findExisting();
      if (!raceFindError && raced) {
        return { conversation: raced, created: false };
      }
    }
    console.error(
      '[whatsapp/inbound] error creating conversation:',
      createError
    );
    return null;
  }

  return { conversation: newConv, created: true };
}
