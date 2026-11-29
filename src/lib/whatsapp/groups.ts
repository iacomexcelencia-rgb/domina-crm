import { supabaseAdmin } from '@/lib/flows/admin-client';
import { isWhatsAppGroupJid } from '@/lib/whatsapp/group-safety';

export interface NormalizedWhatsAppGroup {
  accountId: string;
  whatsappConfigId: string;
  groupJid: string;
  subject: string;
  description?: string | null;
  participantCount?: number | null;
  isAnnouncement?: boolean;
}

export interface NormalizedWhatsAppGroupMessage extends NormalizedWhatsAppGroup {
  providerMessageId: string;
  direction: 'participant_inbound' | 'phone_outbound';
  senderJid?: string | null;
  senderPhone?: string | null;
  senderName?: string | null;
  timestamp?: string | number | null;
  type: string;
  text?: string | null;
  mediaStoragePath?: string | null;
  mediaMimeType?: string | null;
  mediaFilename?: string | null;
  mediaSizeBytes?: number | null;
  raw?: unknown;
}

const GROUP_CONTENT_TYPES = new Set([
  'text',
  'image',
  'document',
  'audio',
  'video',
  'location',
]);

export async function upsertWhatsAppGroup(group: NormalizedWhatsAppGroup) {
  if (!isWhatsAppGroupJid(group.groupJid)) {
    throw new Error('Identificador de grupo do WhatsApp invalido.');
  }

  const { data, error } = await supabaseAdmin()
    .from('whatsapp_groups')
    .upsert(
      {
        account_id: group.accountId,
        whatsapp_config_id: group.whatsappConfigId,
        group_jid: group.groupJid,
        subject: group.subject?.trim() || 'Grupo sem nome',
        description: group.description?.trim() || null,
        participant_count: Math.max(0, Number(group.participantCount || 0)),
        is_announcement: Boolean(group.isAnnouncement),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'whatsapp_config_id,group_jid' }
    )
    .select('id, is_enabled')
    .single();

  if (error || !data) {
    throw new Error(
      `Falha ao registrar grupo: ${error?.message || 'erro desconhecido'}`
    );
  }

  return data as { id: string; is_enabled: boolean };
}

export async function upsertWhatsAppGroups(groups: NormalizedWhatsAppGroup[]) {
  if (groups.length === 0) return [];
  for (const group of groups) {
    if (!isWhatsAppGroupJid(group.groupJid)) {
      throw new Error('Identificador de grupo do WhatsApp invalido.');
    }
  }

  const updatedAt = new Date().toISOString();
  const { data, error } = await supabaseAdmin()
    .from('whatsapp_groups')
    .upsert(
      groups.map((group) => ({
        account_id: group.accountId,
        whatsapp_config_id: group.whatsappConfigId,
        group_jid: group.groupJid,
        subject: group.subject?.trim() || 'Grupo sem nome',
        description: group.description?.trim() || null,
        participant_count: Math.max(0, Number(group.participantCount || 0)),
        is_announcement: Boolean(group.isAnnouncement),
        updated_at: updatedAt,
      })),
      { onConflict: 'whatsapp_config_id,group_jid' }
    )
    .select('id, group_jid, is_enabled');

  if (error) {
    throw new Error(`Falha ao registrar grupos: ${error.message}`);
  }
  return data || [];
}

export async function handleNormalizedGroupMessage(
  message: NormalizedWhatsAppGroupMessage,
  receipt?: { eventId: string; workerId: string },
): Promise<'stored' | 'disabled' | 'duplicate'> {
  const group = await upsertWhatsAppGroup(message);
  if (!group.is_enabled) return 'disabled';

  const contentType = GROUP_CONTENT_TYPES.has(message.type)
    ? message.type
    : message.mediaStoragePath
      ? 'document'
      : 'text';
  const createdAt = normalizeProviderTimestamp(message.timestamp);
  const senderType =
    message.direction === 'phone_outbound' ? 'agent' : 'participant';
  if (receipt) {
    const { data, error } = await supabaseAdmin().rpc('persist_mirror_group_message', {
      p_event_id:receipt.eventId,p_worker_id:receipt.workerId,p_group_id:group.id,
      p_message:{ sender_type:senderType,content_type:contentType,content_text:message.text?.trim() || null,created_at:createdAt },
    });
    if (error || !data) throw error ?? new Error('Group persistence failed');
    return data as 'stored' | 'disabled' | 'duplicate';
  }

  const { error } = await supabaseAdmin()
    .from('whatsapp_group_messages')
    .insert({
      account_id: message.accountId,
      group_id: group.id,
      provider_message_id: message.providerMessageId,
      sender_type: senderType,
      sender_jid: message.senderJid || null,
      sender_phone: message.senderPhone || null,
      sender_name: message.senderName?.trim() || null,
      content_type: contentType,
      content_text: message.text?.trim() || null,
      media_url: null,
      media_storage_path: message.mediaStoragePath || null,
      media_mime_type: message.mediaMimeType || null,
      media_filename: message.mediaFilename || null,
      media_size_bytes: message.mediaSizeBytes || null,
      status: 'delivered',
      provider_payload: message.raw || null,
      created_at: createdAt,
    });

  if (error?.code === '23505') return 'duplicate';
  if (error) {
    throw new Error(`Falha ao salvar mensagem do grupo: ${error.message}`);
  }

  const lastMessageText =
    message.text?.trim() ||
    (contentType === 'audio'
      ? '[Audio]'
      : contentType === 'document'
        ? `[Documento${message.mediaFilename ? `: ${message.mediaFilename}` : ''}]`
        : `[${contentType}]`);

  if (senderType === 'participant') {
    await supabaseAdmin().rpc('increment_whatsapp_group_unread', {
      p_group_id: group.id,
      p_last_message_text: lastMessageText,
      p_last_message_at: createdAt,
    });
  } else {
    await supabaseAdmin()
      .from('whatsapp_groups')
      .update({
        last_message_text: lastMessageText,
        last_message_at: createdAt,
        updated_at: new Date().toISOString(),
      })
      .eq('id', group.id);
  }

  return 'stored';
}

function normalizeProviderTimestamp(value: string | number | null | undefined) {
  if (!value) return new Date().toISOString();
  const numeric = Number(value);
  if (Number.isFinite(numeric)) {
    return new Date(
      numeric > 9_999_999_999 ? numeric : numeric * 1000
    ).toISOString();
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? new Date().toISOString()
    : parsed.toISOString();
}
