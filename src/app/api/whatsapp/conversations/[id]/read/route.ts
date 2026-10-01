import { NextResponse } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { extractBaileysReadReceiptKey } from '@/lib/whatsapp/read-receipts';

type Params = { params: Promise<{ id: string }> };

export async function POST(_request: Request, { params }: Params) {
  try {
    const ctx = await requireRole('agent');
    const { id } = await params;

    const { data: conversation, error: conversationError } = await ctx.supabase
      .from('conversations')
      .select('id, whatsapp_config_id')
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .maybeSingle();

    if (conversationError) throw conversationError;
    if (!conversation) {
      return NextResponse.json(
        { error: 'Conversa não encontrada.' },
        { status: 404 }
      );
    }

    const { error: unreadError } = await ctx.supabase
      .from('conversations')
      .update({ unread_count: 0 })
      .eq('id', conversation.id)
      .eq('account_id', ctx.accountId);
    if (unreadError) throw unreadError;

    if (!conversation.whatsapp_config_id) {
      return NextResponse.json({ success: true, receipt_queued: false });
    }

    const { data: config, error: configError } = await ctx.supabase
      .from('whatsapp_config')
      .select('id, provider, send_read_receipts')
      .eq('id', conversation.whatsapp_config_id)
      .eq('account_id', ctx.accountId)
      .maybeSingle();
    if (configError) throw configError;

    if (
      !config ||
      config.provider !== 'baileys' ||
      config.send_read_receipts !== true
    ) {
      return NextResponse.json({ success: true, receipt_queued: false });
    }

    const { data: message, error: messageError } = await ctx.supabase
      .from('messages')
      .select('id, message_id, provider_payload')
      .eq('conversation_id', conversation.id)
      .eq('sender_type', 'customer')
      .eq('provider', 'baileys')
      .not('message_id', 'is', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (messageError) throw messageError;

    const key = message
      ? extractBaileysReadReceiptKey(
          message.provider_payload,
          message.message_id
        )
      : null;
    if (!message || !key) {
      return NextResponse.json({ success: true, receipt_queued: false });
    }

    const { error: queueError } = await supabaseAdmin()
      .from('mirror_read_receipt_jobs')
      .upsert(
        {
          account_id: ctx.accountId,
          whatsapp_config_id: config.id,
          conversation_id: conversation.id,
          message_id: message.id,
          provider_message_id: key.id,
          remote_jid: key.remoteJid,
          participant: key.participant,
          status: 'queued',
        },
        { onConflict: 'message_id', ignoreDuplicates: true }
      );
    if (queueError) throw queueError;

    return NextResponse.json({ success: true, receipt_queued: true });
  } catch (error) {
    return toErrorResponse(error);
  }
}
