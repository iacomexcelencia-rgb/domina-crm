import type { SupabaseClient } from '@supabase/supabase-js';

import { renderCampaignMessage, warmIntroduction } from '../../src/lib/event-sales/policy';
import { sendMessageToConversation } from '../../src/lib/whatsapp/send-message';
import { getActiveProvider } from '../../src/lib/whatsapp/providers';

interface ClaimedRecipient {
  recipient_id: string;
  operation_id: string;
  account_id: string;
  contact_id: string;
  contact_name: string | null;
  contact_phone: string;
  channel_id: string;
  owner_user_id: string;
}

/** One claim per invocation; SQL enforces consent, business hours and spacing. */
export async function drainEventSalesOutreach(db: SupabaseClient): Promise<void> {
  const { data, error } = await db.rpc('claim_event_sales_recipient');
  if (error) throw error;
  const claimed = (data as ClaimedRecipient[] | null)?.[0];
  if (!claimed) return;

  try {
    const [{ data: operation }, { data: recipient }, { data: channel }, { data: optOut }] =
      await Promise.all([
        db.from('event_sales_operations').select('status, outreach_enabled, whatsapp_config_id, message_template, campaign_mode')
          .eq('id', claimed.operation_id).eq('account_id', claimed.account_id).single(),
        db.from('event_sales_recipients').select('status, consent_at, consent_source')
          .eq('id', claimed.recipient_id).single(),
        db.from('whatsapp_config').select('*')
          .eq('id', claimed.channel_id).eq('account_id', claimed.account_id).single(),
        db.from('event_sales_opt_outs').select('contact_id')
          .eq('account_id', claimed.account_id).eq('contact_id', claimed.contact_id).maybeSingle(),
      ]);
    if (
      !operation || operation.status !== 'running' || !operation.outreach_enabled ||
      !recipient || recipient.status !== 'sending' || !recipient.consent_at ||
      !recipient.consent_source || optOut || !channel ||
      channel.status !== 'connected' ||
      getActiveProvider(channel as Record<string, unknown>) !== 'baileys'
    ) {
      throw new Error('Outreach eligibility or DOMINA Mirror channel changed after claim');
    }

    const { data: existing, error: lookupError } = await db.from('conversations')
      .select('id')
      .eq('account_id', claimed.account_id)
      .eq('whatsapp_config_id', claimed.channel_id)
      .eq('contact_id', claimed.contact_id)
      .maybeSingle();
    if (lookupError) throw lookupError;
    let conversationId = existing?.id as string | undefined;
    if (!conversationId) {
      const { data: created, error: createError } = await db.from('conversations')
        .insert({
          account_id: claimed.account_id,
          user_id: claimed.owner_user_id,
          contact_id: claimed.contact_id,
          whatsapp_config_id: claimed.channel_id,
          status: 'open',
        }).select('id').single();
      if (createError) throw createError;
      conversationId = created.id;
    }

    if (!conversationId) throw new Error('Could not resolve outreach conversation');
    const sent = await sendMessageToConversation(db, claimed.account_id, {
      conversationId,
      messageType: 'text',
      contentText: ['manual', 'all', 'tags'].includes(operation.campaign_mode)
        ? renderCampaignMessage(operation.message_template, claimed.contact_name)
        : warmIntroduction(claimed.contact_name),
      eventSalesRecipientId: claimed.recipient_id,
    });
    const { error: updateError } = await db.from('event_sales_recipients')
      .update({ status: 'queued', queued_message_id: sent.messageId, error_message: null })
      .eq('id', claimed.recipient_id).eq('status', 'sending');
    if (updateError) throw updateError;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    // Never retry automatically: the external send could have succeeded.
    await db.from('event_sales_recipients')
      .update({ status: 'failed', error_message: reason.slice(0, 500) })
      .eq('id', claimed.recipient_id).eq('status', 'sending');
    console.error('[event-sales] outreach failed', {
      recipientId: claimed.recipient_id,
      reason,
    });
  }
}

export { drainEventSalesFollowUps } from '../../src/lib/event-sales/followups';
