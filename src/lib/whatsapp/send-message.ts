// ============================================================
// Outbound message send — the core that both the dashboard's
// `/api/whatsapp/send` route and the public `/api/v1/messages`
// endpoint call.
//
// Given a conversation and message params, this:
//   1. validates the params for the message type,
//   2. loads the conversation + contact + WhatsApp config,
//   3. sends to Meta (with phone-variant retry + contact auto-fix),
//   4. persists the message + updates the conversation,
//   5. pauses any active Flow run for the contact (agent stepped in).
//
// It is transport-agnostic: it takes a `SupabaseClient` and an
// `accountId` and throws `SendMessageError` on failure. The callers
// own auth, rate-limiting, body parsing, and mapping the error to
// their respective response shapes (internal `{ error }` vs the v1
// envelope). Behaviour is identical to the original inline route —
// this is a straight extraction so the public endpoint can reuse it
// without duplicating ~250 lines of Meta plumbing.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { mirrorMediaDeliveryUrl, providerMediaUrl } from '@/lib/storage/chat-media-server';

import {
  sendTextMessage,
  sendTemplateMessage,
  sendMediaMessage,
  type MediaKind,
} from '@/lib/whatsapp/meta-api';
import { decrypt, encrypt, isLegacyFormat } from '@/lib/whatsapp/encryption';
import {
  getActiveProvider,
  isProviderReadOnly,
  providerLabel,
  sendQrProviderText,
} from '@/lib/whatsapp/providers';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import {
  sanitizePhoneForMeta,
  isValidE164,
  phoneVariants,
  isRecipientNotAllowedError,
} from '@/lib/whatsapp/phone-utils';
import type { MessageTemplate } from '@/types';
import { isMessageTemplate } from '@/lib/whatsapp/template-row-guard';

export const MEDIA_KINDS = ['image', 'video', 'document', 'audio'] as const;
export const VALID_MESSAGE_TYPES = [
  'text',
  'template',
  ...MEDIA_KINDS,
] as const;

/**
 * Typed failure with a machine `code` and a suggested HTTP `status`.
 * Callers map it to their own response shape (`toErrorResponse` for
 * the dashboard route, the v1 envelope for the public endpoint).
 */
export class SendMessageError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'SendMessageError';
    this.code = code;
    this.status = status;
  }
}

export interface SendMessageParams {
  /** Set only by the authenticated CRM composer, never copied from request JSON. */
  humanInitiated?: boolean;
  eventSalesHandoffAck?: boolean;
  conversationId: string;
  messageType: string;
  contentText?: string | null;
  mediaUrl?: string | null;
  mediaMimeType?: string | null;
  filename?: string | null;
  templateName?: string | null;
  templateLanguage?: string | null;
  /** Legacy positional body params (only used if messageParams.body unset). */
  templateParams?: string[];
  /** Structured template params (header/body/buttons). */
  templateMessageParams?: unknown;
  replyToMessageId?: string | null;
  /** Internal-only durable outreach marker; never supplied by a public API. */
  eventSalesRecipientId?: string;
  eventSalesOperationId?: string;
  eventSalesExpiresAt?: string;
  eventSalesFollowupId?: string;
  eventSalesDealId?: string;
  eventSalesExpectedStageId?: string;
  eventSalesTargetStageId?: string;
  eventSalesSourceInboundAt?: string;
  eventSalesScheduleFollowups?: boolean;
  eventSalesInboundJobId?: string;
  eventSalesBubbleIndex?: number;
}

export interface SendMessageResult {
  /** Our `messages.id` (the persisted row). */
  messageId: string;
  /** Meta's `wamid` for the delivered message. */
  whatsappMessageId: string;
}

/**
 * Send a message in an existing conversation and persist it.
 *
 * `db` may be an RLS-scoped user client (dashboard) or the service-
 * role client (public API) — every query is filtered by `accountId`
 * either way, so tenancy holds regardless of which client is passed.
 */
/**
 * Validate the message-shape params (type, required content, caption
 * cap) independently of any DB state, throwing `SendMessageError` on a
 * bad payload. Exported so a caller can reject a malformed request
 * *before* it finds-or-creates a contact/conversation — otherwise an
 * invalid payload leaves an orphan empty conversation behind. The send
 * core calls this too, so validation can't be skipped.
 */
export function validateSendMessageParams(params: {
  messageType: string;
  contentText?: string | null;
  mediaUrl?: string | null;
  templateName?: string | null;
}): void {
  const { messageType, contentText, mediaUrl, templateName } = params;

  if (!messageType) {
    throw new SendMessageError('bad_request', 'message_type is required', 400);
  }

  const isMediaKind = (MEDIA_KINDS as readonly string[]).includes(messageType);

  if (!(VALID_MESSAGE_TYPES as readonly string[]).includes(messageType)) {
    throw new SendMessageError(
      'bad_request',
      `Unsupported message_type "${messageType}"`,
      400
    );
  }

  if (messageType === 'text' && !contentText) {
    throw new SendMessageError(
      'bad_request',
      'content_text is required for text messages',
      400
    );
  }

  if (messageType === 'template' && !templateName) {
    throw new SendMessageError(
      'bad_request',
      'template_name is required for template messages',
      400
    );
  }

  if (isMediaKind && !mediaUrl) {
    throw new SendMessageError(
      'bad_request',
      `media_url is required for ${messageType} messages`,
      400
    );
  }

  // Meta caps media captions at 1024 chars (audio carries none).
  if (
    isMediaKind &&
    messageType !== 'audio' &&
    typeof contentText === 'string' &&
    contentText.length > 1024
  ) {
    throw new SendMessageError(
      'bad_request',
      'Caption exceeds the 1024-character limit',
      400
    );
  }
}

export async function sendMessageToConversation(
  db: SupabaseClient,
  accountId: string,
  params: SendMessageParams
): Promise<SendMessageResult> {
  const {
    conversationId,
    messageType,
    contentText,
    mediaUrl,
    mediaMimeType,
    filename,
    templateName,
    templateLanguage,
    templateParams,
    templateMessageParams,
    replyToMessageId,
  } = params;

  if (!conversationId) {
    throw new SendMessageError(
      'bad_request',
      'conversation_id is required',
      400
    );
  }

  validateSendMessageParams({
    messageType,
    contentText,
    mediaUrl,
    templateName,
  });

  const isMediaKind = (MEDIA_KINDS as readonly string[]).includes(messageType);

  // Conversation + contact, account-scoped.
  const { data: conversation, error: convError } = await db
    .from('conversations')
    .select('*, contact:contacts(*)')
    .eq('id', conversationId)
    .eq('account_id', accountId)
    .single();

  if (convError || !conversation) {
    throw new SendMessageError('not_found', 'Conversation not found', 404);
  }

  const contact = conversation.contact;
  if (!contact?.phone) {
    throw new SendMessageError(
      'bad_request',
      'Contact phone number not found',
      400
    );
  }

  const sanitizedPhone = sanitizePhoneForMeta(contact.phone);
  if (!isValidE164(sanitizedPhone)) {
    throw new SendMessageError(
      'bad_request',
      'Invalid phone number format',
      400
    );
  }

  // WhatsApp config, account-scoped.
  let configQuery = db
    .from('whatsapp_config')
    .select('*')
    .eq('account_id', accountId);
  configQuery = conversation.whatsapp_config_id
    ? configQuery.eq('id', conversation.whatsapp_config_id)
    : configQuery.eq('is_primary', true);
  const { data: config, error: configError } = await configQuery.maybeSingle();

  if (configError || !config) {
    throw new SendMessageError(
      'whatsapp_not_configured',
      'WhatsApp not configured. Please set up your WhatsApp integration first.',
      400
    );
  }

  const provider = getActiveProvider(config as Record<string, unknown>);

  if (provider === 'baileys') {
    return queueMirrorMessage(db, accountId, {
      conversationId,
      whatsappConfigId: config.id,
      contactId: contact.id,
      recipientPhone: sanitizedPhone,
      contentText,
      messageType,
      mediaUrl,
      mediaMimeType,
      filename,
      replyToMessageId,
      eventSalesRecipientId: params.eventSalesRecipientId,
      eventSalesOperationId: params.eventSalesOperationId,
      eventSalesExpiresAt: params.eventSalesExpiresAt,
      eventSalesFollowupId: params.eventSalesFollowupId,
      eventSalesDealId: params.eventSalesDealId,
      eventSalesExpectedStageId: params.eventSalesExpectedStageId,
      eventSalesTargetStageId: params.eventSalesTargetStageId,
      eventSalesSourceInboundAt: params.eventSalesSourceInboundAt,
      eventSalesScheduleFollowups: params.eventSalesScheduleFollowups,
      eventSalesInboundJobId: params.eventSalesInboundJobId,
      eventSalesBubbleIndex: params.eventSalesBubbleIndex,
      humanInitiated: params.humanInitiated,
      eventSalesHandoffAck: params.eventSalesHandoffAck,
    });
  }

  if (isProviderReadOnly(config as Record<string, unknown>)) {
    throw new SendMessageError(
      'provider_read_only',
      'Esta conexao esta em modo espelhamento. O envio pelo CRM esta desativado.',
      403
    );
  }

  let accessToken = '';

  if (provider === 'meta') {
    if (!config.access_token || !config.phone_number_id) {
      throw new SendMessageError(
        'whatsapp_not_configured',
        'A API oficial da Meta nao esta configurada para esta conta.',
        400
      );
    }

    accessToken = decrypt(config.access_token);

    // Self-heal legacy CBC ciphertexts. Fire-and-forget; idempotent.
    if (isLegacyFormat(config.access_token)) {
      void db
        .from('whatsapp_config')
        .update({ access_token: encrypt(accessToken) })
        .eq('id', config.id)
        .then(({ error }: { error: { message: string } | null }) => {
          if (error) {
            console.warn(
              '[send-message] access_token GCM upgrade failed:',
              error.message
            );
          }
        });
    }
  } else if (messageType !== 'text') {
    throw new SendMessageError(
      'provider_feature_unavailable',
      `${providerLabel(provider)} envia respostas 1:1 em texto nesta versao. Modelos oficiais, campanhas e midias continuam na API oficial da Meta.`,
      400
    );
  }

  // Resolve the reply target to its Meta message_id. The parent must
  // belong to this same conversation — otherwise a caller could quote
  // messages they can't see by guessing UUIDs.
  let contextMessageId: string | undefined;
  if (replyToMessageId) {
    const { data: parent, error: parentError } = await db
      .from('messages')
      .select('message_id, conversation_id')
      .eq('id', replyToMessageId)
      .eq('conversation_id', conversationId)
      .maybeSingle();

    if (parentError || !parent) {
      throw new SendMessageError(
        'bad_request',
        'reply_to_message_id not found in this conversation',
        400
      );
    }
    if (!parent.message_id) {
      console.warn(
        '[send-message] reply target has no Meta message_id; sending without context'
      );
    } else {
      contextMessageId = parent.message_id;
    }
  }

  // Template row (for header + button components). isMessageTemplate
  // guards against a malformed local row crashing the send-builder.
  let templateRow: MessageTemplate | null = null;
  if (messageType === 'template' && templateName) {
    const { data } = await db
      .from('message_templates')
      .select('*')
      .eq('account_id', accountId)
      .eq('name', templateName)
      .eq('language', templateLanguage || 'en_US')
      .maybeSingle();
    if (data && !isMessageTemplate(data)) {
      throw new SendMessageError(
        'template_malformed',
        'Template row is malformed locally — run "Sync from Meta" in Settings to repair it.',
        500
      );
    }
    templateRow = data ?? null;
  }

  const attempt = async (phone: string): Promise<string> => {
    if (provider !== 'meta') {
      const result = await sendQrProviderText(
        config as Record<string, unknown>,
        {
          to: phone,
          text: contentText!,
        }
      );
      return result.messageId;
    }
    if (messageType === 'template') {
      const result = await sendTemplateMessage({
        phoneNumberId: config.phone_number_id,
        accessToken,
        to: phone,
        templateName: templateName!,
        language: templateLanguage || 'en_US',
        template: templateRow ?? undefined,
        messageParams: templateMessageParams ?? undefined,
        params: templateParams || [],
        contextMessageId,
      });
      return result.messageId;
    }
    if (isMediaKind) {
      const result = await sendMediaMessage({
        phoneNumberId: config.phone_number_id,
        accessToken,
        to: phone,
        kind: messageType as MediaKind,
        link: await providerMediaUrl(mediaUrl!, accountId),
        caption: contentText || undefined,
        filename: filename || undefined,
        contextMessageId,
      });
      return result.messageId;
    }
    const result = await sendTextMessage({
      phoneNumberId: config.phone_number_id,
      accessToken,
      to: phone,
      text: contentText!,
      contextMessageId,
    });
    return result.messageId;
  };

  // Send via Meta — retry across phone-number variants if Meta rejects
  // with "recipient not in allowed list"; persist a working variant
  // back to the contact so the next send goes straight through.
  let waMessageId = '';
  let workingPhone = sanitizedPhone;
  try {
    const variants = phoneVariants(sanitizedPhone);
    let lastError: unknown = null;

    for (const variant of variants) {
      try {
        waMessageId = await attempt(variant);
        workingPhone = variant;
        lastError = null;
        break;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (!isRecipientNotAllowedError(message)) {
          throw err;
        }
        lastError = err;
        console.warn(
          `[send-message] variant "${variant}" rejected by Meta, trying next…`
        );
      }
    }

    if (lastError) throw lastError;
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Unknown WhatsApp provider error';
    console.error('[send-message] provider send failed:', message);
    throw new SendMessageError(
      'provider_error',
      `${providerLabel(provider)}: ${message}`,
      502
    );
  }

  if (workingPhone !== sanitizedPhone) {
    console.log(
      `[send-message] Auto-corrected contact phone: ${sanitizedPhone} → ${workingPhone}`
    );
    await db
      .from('contacts')
      .update({ phone: workingPhone })
      .eq('id', contact.id);
  }

  // Persist the sent message. Field names MUST match the messages
  // schema (see 001_initial_schema.sql).
  const { data: messageRecord, error: msgError } = await db
    .from('messages')
    .insert({
      conversation_id: conversationId,
      sender_type: 'agent',
      content_type: messageType,
      content_text: contentText || null,
      media_url: mediaUrl || null,
      template_name: templateName || null,
      message_id: waMessageId,
      status: 'sent',
      reply_to_message_id: replyToMessageId || null,
      provider,
      provider_direction: 'crm_outbound',
      human_intervention: params.humanInitiated === true,
    })
    .select()
    .single();

  if (msgError) {
    console.error('[send-message] error inserting sent message:', msgError);
    throw new SendMessageError(
      'db_error',
      `Message sent to Meta but failed to save to DB: ${msgError.message}`,
      500
    );
  }

  await db
    .from('conversations')
    .update({
      last_message_text: contentText || `[${messageType}]`,
      last_message_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', conversationId);

  await pauseActiveFlowRuns(accountId, contact.id);

  return { messageId: messageRecord.id, whatsappMessageId: waMessageId };
}

async function queueMirrorMessage(
  db: SupabaseClient,
  accountId: string,
  input: {
    humanInitiated?: boolean;
    eventSalesHandoffAck?: boolean;
    conversationId: string;
    whatsappConfigId: string;
    contactId: string;
    recipientPhone: string;
    contentText?: string | null;
    messageType: string;
    mediaUrl?: string | null;
    mediaMimeType?: string | null;
    filename?: string | null;
    replyToMessageId?: string | null;
    eventSalesRecipientId?: string;
    eventSalesOperationId?: string;
    eventSalesExpiresAt?: string;
    eventSalesFollowupId?: string;
    eventSalesDealId?: string;
    eventSalesExpectedStageId?: string;
    eventSalesTargetStageId?: string;
    eventSalesSourceInboundAt?: string;
    eventSalesScheduleFollowups?: boolean;
    eventSalesInboundJobId?: string;
    eventSalesBubbleIndex?: number;
  }
): Promise<SendMessageResult> {
  const supportedTypes = new Set(['text', 'image', 'document', 'audio']);
  if (!supportedTypes.has(input.messageType)) {
    throw new SendMessageError(
      'provider_feature_unavailable',
      'O DOMINA Mirror envia textos, imagens, documentos e áudios. Vídeos e modelos oficiais exigem a API oficial da Meta.',
      400
    );
  }

  const { data: account, error: accountError } = await db
    .from('accounts')
    .select('mirror_send_enabled')
    .eq('id', accountId)
    .maybeSingle();

  if (accountError || !account) {
    throw new SendMessageError(
      'account_not_found',
      'Não foi possível validar a assinatura desta conta.',
      403
    );
  }

  if (account.mirror_send_enabled !== true) {
    throw new SendMessageError(
      'mirror_send_unavailable',
      'O envio pelo DOMINA Mirror não está liberado para esta conta.',
      403
    );
  }

  const jobId = randomUUID();
  const deliveryUrl = input.mediaUrl ? mirrorMediaDeliveryUrl(input.mediaUrl, accountId, jobId) : null;
  const { data: messageRecord, error: messageError } = await db
    .from('messages')
    .insert({
      conversation_id: input.conversationId,
      sender_type: 'agent',
      content_type: input.messageType,
      content_text: input.contentText || null,
      media_url: input.mediaUrl || null,
      message_id: null,
      status: 'sending',
      reply_to_message_id: input.replyToMessageId || null,
      provider: 'baileys',
      provider_direction: 'crm_outbound',
      human_intervention: input.humanInitiated === true,
    })
    .select('id')
    .single();

  if (messageError || !messageRecord) {
    throw new SendMessageError(
      'db_error',
      `Não foi possível registrar a mensagem do DOMINA Mirror: ${messageError?.message || 'erro desconhecido'}`,
      500
    );
  }

  const { data: job, error: jobError } = await supabaseAdmin()
    .from('mirror_outbound_jobs')
    .insert({
      id: jobId,
      account_id: accountId,
      whatsapp_config_id: input.whatsappConfigId,
      conversation_id: input.conversationId,
      message_id: messageRecord.id,
      contact_id: input.contactId,
      recipient_phone: input.recipientPhone,
      event_sales_recipient_id: input.eventSalesRecipientId || null,
      event_sales_operation_id: input.eventSalesOperationId || null,
      event_sales_expires_at: input.eventSalesExpiresAt || null,
      event_sales_followup_id: input.eventSalesFollowupId || null,
      event_sales_deal_id: input.eventSalesDealId || null,
      event_sales_expected_stage_id: input.eventSalesExpectedStageId || null,
      event_sales_target_stage_id: input.eventSalesTargetStageId || null,
      event_sales_source_inbound_at: input.eventSalesSourceInboundAt || null,
      event_sales_schedule_followups: input.eventSalesScheduleFollowups === true,
      event_sales_inbound_job_id: input.eventSalesInboundJobId || null,
      event_sales_bubble_index: input.eventSalesBubbleIndex ?? null,
      event_sales_handoff_ack: input.eventSalesHandoffAck === true,
      content_type: input.messageType,
      content_text: input.contentText || null,
      media_url: deliveryUrl,
      media_mime_type:
        input.mediaMimeType ||
        inferMirrorMimeType(input.messageType, input.filename),
      media_filename: input.filename || null,
      status: 'queued',
    })
    .select('id')
    .single();

  if (jobError || !job) {
    await db
      .from('messages')
      .update({ status: 'failed' })
      .eq('id', messageRecord.id);
    throw new SendMessageError(
      'mirror_queue_error',
      'Não foi possível encaminhar a mensagem ao DOMINA Mirror. Tente novamente.',
      503
    );
  }

  await db
    .from('conversations')
    .update({
      last_message_text:
        input.contentText ||
        (input.messageType === 'audio'
          ? '[Audio]'
          : input.messageType === 'document'
            ? `[Documento${input.filename ? `: ${input.filename}` : ''}]`
            : '[Imagem]'),
      last_message_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', input.conversationId);

  await pauseActiveFlowRuns(accountId, input.contactId);

  return {
    messageId: messageRecord.id,
    whatsappMessageId: `mirror-job:${job.id}`,
  };
}

function inferMirrorMimeType(messageType: string, filename?: string | null) {
  if (messageType === 'audio') return 'audio/ogg; codecs=opus';
  if (messageType === 'image') {
    const extension = filename?.split('.').pop()?.toLowerCase();
    if (extension === 'png') return 'image/png';
    if (extension === 'webp') return 'image/webp';
    return 'image/jpeg';
  }
  const extension = filename?.split('.').pop()?.toLowerCase();
  const documentMimeTypes: Record<string, string> = {
    pdf: 'application/pdf',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ppt: 'application/vnd.ms-powerpoint',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    txt: 'text/plain',
  };
  return (
    (extension && documentMimeTypes[extension]) || 'application/octet-stream'
  );
}

async function pauseActiveFlowRuns(accountId: string, contactId: string) {
  // Pause any active Flow run for this contact — the agent stepping in
  // is the strongest "yield, human is here" signal. Best-effort.
  try {
    const { error: pauseErr } = await supabaseAdmin()
      .from('flow_runs')
      .update({
        status: 'paused_by_agent',
        ended_at: new Date().toISOString(),
        end_reason: 'agent_replied',
      })
      .eq('account_id', accountId)
      .eq('contact_id', contactId)
      .eq('status', 'active');
    if (pauseErr) {
      console.error('[flows] pause-on-agent-send failed:', pauseErr.message);
    }
  } catch (err) {
    console.error(
      '[flows] pause-on-agent-send threw:',
      err instanceof Error ? err.message : err
    );
  }
}
