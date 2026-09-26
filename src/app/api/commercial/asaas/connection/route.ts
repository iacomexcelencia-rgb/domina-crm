import { NextResponse } from 'next/server';

import { encrypt } from '@/lib/whatsapp/encryption';
import {
  provisionCommercialAsaasWebhook,
  validateCommercialAsaasKey,
  type AsaasEnvironment,
  CommercialAsaasError,
} from '@/lib/commercial/asaas-account';
import { commercialDatabaseError } from '@/lib/commercial/server';
import { requireAccountFeature } from '@/lib/product-access/server';
import { hashTokenSecret, randomTokenSecret } from '@/lib/signed-token';
import { supabaseAdmin } from '@/lib/supabase/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const context = await requireAccountFeature(
      'commercial_proposals',
      'admin'
    );
    const { data, error } = await supabaseAdmin()
      .from('asaas_connections')
      .select(
        'id,environment,status,external_account_id,webhook_id,last_error_code,last_error_at,created_at,updated_at'
      )
      .eq('account_id', context.accountId)
      .maybeSingle();
    if (error) throw error;
    return NextResponse.json({ connection: data ?? null });
  } catch (error) {
    return commercialDatabaseError(error);
  }
}

export async function PUT(request: Request) {
  try {
    const context = await requireAccountFeature(
      'commercial_proposals',
      'admin'
    );
    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    const apiKey = typeof body?.apiKey === 'string' ? body.apiKey.trim() : '';
    const environment: AsaasEnvironment =
      body?.environment === 'production' ? 'production' : 'sandbox';
    const notificationEmail =
      typeof body?.notificationEmail === 'string'
        ? body.notificationEmail.trim().toLowerCase()
        : '';
    if (
      !apiKey ||
      apiKey.length < 20 ||
      (notificationEmail && !/^\S+@\S+\.\S+$/.test(notificationEmail))
    ) {
      return NextResponse.json(
        { error: 'Chave ou e-mail de alerta inválido.' },
        { status: 400 }
      );
    }
    await validateCommercialAsaasKey({ apiKey, environment });
    const webhookToken = randomTokenSecret(48);
    const webhookUrl = `${new URL(request.url).origin}/api/public/asaas/${context.accountId}/webhook`;
    const webhook = await provisionCommercialAsaasWebhook({
      apiKey,
      environment,
      url: webhookUrl,
      authToken: webhookToken,
      notificationEmail: notificationEmail || null,
    });
    const admin = supabaseAdmin();
    const { data, error } = await admin
      .from('asaas_connections')
      .upsert(
        {
          account_id: context.accountId,
          connected_by: context.userId,
          environment,
          status: 'active',
          api_key_encrypted: encrypt(apiKey),
          webhook_token_hash: hashTokenSecret(webhookToken),
          webhook_id: webhook.id,
          last_error_code: null,
          last_error_at: null,
          revoked_at: null,
        },
        { onConflict: 'account_id' }
      )
      .select('id,environment,status,webhook_id,created_at,updated_at')
      .single();
    if (error) throw error;
    return NextResponse.json({ connection: data });
  } catch (error) {
    if (error instanceof CommercialAsaasError) {
      return NextResponse.json(
        { error: `O Asaas recusou a conexão: ${error.message}` },
        { status: error.status === 401 ? 400 : 502 }
      );
    }
    return commercialDatabaseError(error);
  }
}
