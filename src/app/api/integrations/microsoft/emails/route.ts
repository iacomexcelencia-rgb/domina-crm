import { NextResponse } from 'next/server';

import { toErrorResponse } from '@/lib/auth/account';
import {
  getMicrosoftAccessToken,
  sendMicrosoftMessage,
} from '@/lib/integrations/microsoft/client';
import { parseMicrosoftMessage } from '@/lib/integrations/microsoft/mail';
import { loadMicrosoftConnection } from '@/lib/integrations/microsoft/server';
import { requireAccountFeature } from '@/lib/product-access/server';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function validEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
}

export async function GET(request: Request) {
  try {
    const context = await requireAccountFeature('google_integrations');
    const limit = checkRateLimit(
      `microsoft-email-read:${context.userId}`,
      RATE_LIMITS.radarRead
    );
    if (!limit.success) return rateLimitResponse(limit);
    const url = new URL(request.url);
    const contactId = url.searchParams.get('contactId');
    const max = Math.min(
      100,
      Math.max(1, Number(url.searchParams.get('limit') || 50))
    );
    let query = context.supabase
      .from('microsoft_email_messages')
      .select(
        'id,external_message_id,external_thread_id,direction,from_email,from_name,to_emails,cc_emails,subject,snippet,body_text,sent_at,contact_id,sales_task_id,categories'
      )
      .eq('account_id', context.accountId)
      .order('sent_at', { ascending: false })
      .limit(max);
    if (contactId) query = query.eq('contact_id', contactId);
    const { data, error } = await query;
    if (error) throw error;
    return NextResponse.json({ messages: data ?? [] });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const context = await requireAccountFeature('google_integrations', 'agent');
    const limit = checkRateLimit(
      `microsoft-email-send:${context.userId}`,
      RATE_LIMITS.send
    );
    if (!limit.success) return rateLimitResponse(limit);
    const body = (await request.json().catch(() => null)) as {
      to?: string[];
      cc?: string[];
      subject?: string;
      text?: string;
      contactId?: string | null;
    } | null;
    const to = (body?.to ?? []).map((value) => value.trim().toLowerCase());
    const cc = (body?.cc ?? []).map((value) => value.trim().toLowerCase());
    if (
      to.length === 0 ||
      to.length > 20 ||
      [...to, ...cc].some((value) => !validEmail(value)) ||
      !body?.subject?.trim() ||
      body.subject.length > 500 ||
      !body.text?.trim() ||
      body.text.length > 100_000
    ) {
      return NextResponse.json(
        { error: 'E-mail inválido ou incompleto.' },
        { status: 400 }
      );
    }
    const admin = supabaseAdmin();
    const contactId = body.contactId || null;
    if (contactId) {
      const { data: contact } = await admin
        .from('contacts')
        .select('id')
        .eq('id', contactId)
        .eq('account_id', context.accountId)
        .maybeSingle();
      if (!contact) {
        return NextResponse.json(
          { error: 'Contato não encontrado nesta empresa.' },
          { status: 404 }
        );
      }
    }
    const connection = await loadMicrosoftConnection(
      admin,
      context.accountId,
      context.userId
    );
    if (!connection?.external_email || connection.status !== 'active') {
      return NextResponse.json(
        { error: 'Conecte sua conta Microsoft primeiro.' },
        { status: 409 }
      );
    }
    const accessToken = await getMicrosoftAccessToken(admin, connection);
    const sent = await sendMicrosoftMessage({
      accessToken,
      to,
      cc,
      subject: body.subject.trim(),
      text: body.text,
    });
    const parsed = parseMicrosoftMessage(sent, connection.external_email);
    const { data: stored, error } = await admin
      .from('microsoft_email_messages')
      .upsert(
        {
          account_id: context.accountId,
          connection_id: connection.id,
          ...parsed,
          direction: 'outbound',
          from_email: connection.external_email,
          from_name: connection.display_name,
          contact_id: contactId,
        },
        { onConflict: 'connection_id,external_message_id' }
      )
      .select('id')
      .single();
    if (error) throw error;
    await admin.from('external_connection_events').insert({
      account_id: context.accountId,
      connection_id: connection.id,
      actor_user_id: context.userId,
      event_type: 'email_sent',
      details: { provider: 'microsoft', messageId: sent.id, contactId },
    });
    return NextResponse.json({ messageId: stored.id }, { status: 201 });
  } catch (error) {
    return toErrorResponse(error);
  }
}
