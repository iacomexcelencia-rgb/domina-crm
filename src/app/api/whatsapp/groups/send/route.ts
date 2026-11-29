import { randomUUID } from 'node:crypto';

import { requireActiveAccount, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { mirrorMediaDeliveryUrl } from '@/lib/storage/chat-media-server';

export async function POST(request: Request) {
  try {
    const context = await requireActiveAccount('agent');
    const body = (await request.json()) as {
      group_id?: unknown;
      content_text?: unknown;
      content_type?: unknown;
      media_url?: unknown;
      media_mime_type?: unknown;
      media_filename?: unknown;
    };
    const groupId = typeof body.group_id === 'string' ? body.group_id : '';
    const contentText =
      typeof body.content_text === 'string' ? body.content_text.trim() : '';
    const contentType =
      body.content_type === 'image' ||
      body.content_type === 'document' ||
      body.content_type === 'audio'
        ? body.content_type
        : 'text';
    const mediaUrl = typeof body.media_url === 'string' ? body.media_url : '';
    const mediaMimeType =
      typeof body.media_mime_type === 'string' ? body.media_mime_type : null;
    const mediaFilename =
      typeof body.media_filename === 'string' ? body.media_filename : null;
    if (
      !groupId ||
      (contentType === 'text' ? !contentText : !/^https:\/\//i.test(mediaUrl))
    ) {
      return Response.json(
        { error: 'Grupo e conteúdo da mensagem são obrigatórios.' },
        { status: 400 }
      );
    }
    if (contentText.length > 4096) {
      return Response.json(
        { error: 'A mensagem deve ter no máximo 4096 caracteres.' },
        { status: 400 }
      );
    }

    const { data: account } = await supabaseAdmin()
      .from('accounts')
      .select('mirror_send_enabled')
      .eq('id', context.accountId)
      .maybeSingle();
    if (!account?.mirror_send_enabled) {
      return Response.json(
        {
          error:
            'O envio pelo WhatsApp conectado não está habilitado para esta conta.',
        },
        { status: 403 }
      );
    }

    const { data: group } = await supabaseAdmin()
      .from('whatsapp_groups')
      .select('id, account_id, whatsapp_config_id, group_jid, is_enabled')
      .eq('id', groupId)
      .eq('account_id', context.accountId)
      .eq('is_enabled', true)
      .maybeSingle();
    if (!group) {
      return Response.json(
        { error: 'Grupo indisponível ou não habilitado.' },
        { status: 404 }
      );
    }

    const jobId = randomUUID();
    const queuedProviderId = `mirror-group-job:${jobId}`;
    const deliveryUrl = mediaUrl ? mirrorMediaDeliveryUrl(mediaUrl, context.accountId, jobId, true) : null;
    const { data: message, error: messageError } = await supabaseAdmin()
      .from('whatsapp_group_messages')
      .insert({
        account_id: context.accountId,
        group_id: group.id,
        provider_message_id: queuedProviderId,
        sender_type: 'agent',
        sender_name: context.userId,
        content_type: contentType,
        content_text: contentText || null,
        media_url: mediaUrl || null,
        media_storage_path: null,
        media_mime_type: mediaMimeType,
        media_filename: mediaFilename,
        status: 'sending',
      })
      .select('*')
      .single();
    if (messageError || !message)
      throw messageError || new Error('Mensagem não criada.');

    const { error: jobError } = await supabaseAdmin()
      .from('mirror_group_outbound_jobs')
      .insert({
        id: jobId,
        account_id: context.accountId,
        whatsapp_config_id: group.whatsapp_config_id,
        group_id: group.id,
        message_id: message.id,
        group_jid: group.group_jid,
        content_type: contentType,
        content_text: contentText || null,
        media_url: deliveryUrl,
        media_mime_type: mediaMimeType,
        media_filename: mediaFilename,
      });
    if (jobError) {
      await supabaseAdmin()
        .from('whatsapp_group_messages')
        .update({ status: 'failed' })
        .eq('id', message.id);
      throw jobError;
    }

    return Response.json({ message });
  } catch (error) {
    return toErrorResponse(error);
  }
}
