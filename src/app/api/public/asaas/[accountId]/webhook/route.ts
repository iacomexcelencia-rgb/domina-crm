import crypto from 'node:crypto';
import { NextResponse } from 'next/server';

import {
  mapAsaasPaymentStatus,
  safeWebhookTokenEqual,
} from '@/lib/commercial/asaas-account';
import { hashTokenSecret } from '@/lib/signed-token';
import { supabaseAdmin } from '@/lib/supabase/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface AsaasWebhookBody {
  id?: string;
  event?: string;
  payment?: {
    id?: string;
    status?: string;
    invoiceUrl?: string;
    bankSlipUrl?: string;
    value?: number;
  };
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ accountId: string }> }
) {
  const { accountId } = await params;
  const db = supabaseAdmin();
  const { data: connection } = await db
    .from('asaas_connections')
    .select('id,webhook_token_hash,status')
    .eq('account_id', accountId)
    .eq('status', 'active')
    .maybeSingle();
  if (!connection)
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const received = request.headers.get('asaas-access-token');
  const receivedHash = received ? hashTokenSecret(received) : null;
  if (!safeWebhookTokenEqual(receivedHash, connection.webhook_token_hash)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const raw = await request.text();
  let body: AsaasWebhookBody;
  try {
    body = JSON.parse(raw) as AsaasWebhookBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const eventType = typeof body.event === 'string' ? body.event : '';
  const providerPaymentId =
    typeof body.payment?.id === 'string' ? body.payment.id : null;
  if (!eventType || !providerPaymentId) {
    return NextResponse.json({ error: 'Invalid webhook' }, { status: 400 });
  }
  const payloadHash = crypto.createHash('sha256').update(raw).digest('hex');
  const externalEventId =
    typeof body.id === 'string' && body.id
      ? body.id
      : `${eventType}:${providerPaymentId}:${payloadHash}`;
  const { data: eventRow, error: eventError } = await db
    .from('asaas_webhook_events')
    .insert({
      account_id: accountId,
      connection_id: connection.id,
      external_event_id: externalEventId,
      event_type: eventType,
      payment_id: providerPaymentId,
      payload_hash: payloadHash,
    })
    .select('id')
    .maybeSingle();
  if (eventError?.code === '23505') {
    return NextResponse.json({ ok: true, duplicate: true });
  }
  if (eventError || !eventRow) {
    console.error(
      '[asaas-commercial-webhook] event insert failed:',
      eventError
    );
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
  const status = mapAsaasPaymentStatus(eventType, body.payment?.status);
  const paymentUpdates: Record<string, unknown> = {
    status,
    provider_payload: body.payment ?? {},
  };
  if (body.payment?.invoiceUrl) {
    paymentUpdates.invoice_url = body.payment.invoiceUrl;
  }
  if (body.payment?.bankSlipUrl) {
    paymentUpdates.bank_slip_url = body.payment.bankSlipUrl;
  }
  const timestamps = {
    ...(status === 'received' ? { paid_at: new Date().toISOString() } : {}),
    ...(status === 'refunded' ? { refunded_at: new Date().toISOString() } : {}),
  };
  const { data: payment, error: paymentError } = await db
    .from('commercial_payments')
    .update({
      ...paymentUpdates,
      ...timestamps,
    })
    .eq('account_id', accountId)
    .eq('provider_payment_id', providerPaymentId)
    .select('id,quote_id,quote_version_id')
    .maybeSingle();
  if (paymentError) {
    await db
      .from('asaas_webhook_events')
      .update({
        status: 'failed',
        error_code: paymentError.code || 'payment_update_failed',
      })
      .eq('id', eventRow.id);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
  if (!payment) {
    await db
      .from('asaas_webhook_events')
      .update({ status: 'ignored', processed_at: new Date().toISOString() })
      .eq('id', eventRow.id);
    return NextResponse.json({ ok: true, ignored: true });
  }
  await db.from('commercial_quote_events').insert({
    account_id: accountId,
    quote_id: payment.quote_id,
    quote_version_id: payment.quote_version_id,
    event_type: 'payment_updated',
    details: { paymentId: payment.id, event: eventType, status },
  });
  await db
    .from('asaas_webhook_events')
    .update({ status: 'processed', processed_at: new Date().toISOString() })
    .eq('id', eventRow.id);
  return NextResponse.json({ ok: true });
}
